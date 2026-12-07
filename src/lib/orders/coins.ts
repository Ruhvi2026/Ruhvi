import { getServiceClient } from '@/lib/supabase/service';
import { logAuditEvent } from '@/lib/audit';

// 10 coins = ₹1 (i.e. 1 coin = ₹0.10)
// Standard customers earn 1% value in coins (0.1 coins per ₹1 eligible spend; e.g. ₹1,000 -> 100 coins)
// VIP customers earn 2% value in coins (0.2 coins per ₹1 eligible spend = 2X; e.g. ₹1,000 -> 200 coins)
export const COINS_PER_RUPEE_REDEMPTION = 10;
export const MIN_ORDER_FOR_COIN_REDEMPTION = 250;
export const STANDARD_COIN_RATE = 0.1;
export const VIP_COIN_RATE = 0.2;

export class CoinRedemptionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'CoinRedemptionError';
    this.status = status;
  }
}

/**
 * Validates that a user has enough Reward Coins and meets the ₹250 minimum
 * eligible product subtotal to redeem `requestedRupeeDiscount` (10 Coins = ₹1).
 * Returns the exact canonical coin count and rupee discount.
 */
export async function assertCoinRedemptionEligibility(
  userId: string,
  requestedRupeeDiscount: number,
  eligibleProductSubtotalAfterCoupon: number
): Promise<{ coinsToRedeem: number; rupeeDiscount: number }> {
  const safeRequested = Math.max(0, Number(requestedRupeeDiscount) || 0);
  if (safeRequested <= 0) {
    return { coinsToRedeem: 0, rupeeDiscount: 0 };
  }

  const safeEligible = Math.max(
    0,
    Number(eligibleProductSubtotalAfterCoupon) || 0
  );
  if (safeEligible < MIN_ORDER_FOR_COIN_REDEMPTION) {
    throw new CoinRedemptionError(
      `Minimum eligible product order of ₹${MIN_ORDER_FOR_COIN_REDEMPTION} is required to redeem Reward Coins.`,
      400
    );
  }

  const supabase = getServiceClient();
  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('reward_coins')
    .eq('id', userId)
    .maybeSingle();

  if (userErr || !userRow) {
    throw new CoinRedemptionError(
      'Failed to verify Reward Coins balance.',
      500
    );
  }

  const availableCoins = Math.max(0, Number(userRow.reward_coins) || 0);
  const maxRupeeFromCoins =
    Math.round((availableCoins / COINS_PER_RUPEE_REDEMPTION) * 100) / 100;
  const clampedRupeeDiscount = Math.min(safeRequested, safeEligible);

  if (clampedRupeeDiscount > maxRupeeFromCoins + 0.001) {
    throw new CoinRedemptionError(
      `Insufficient Reward Coins balance. Available: ${availableCoins} coins.`,
      400
    );
  }

  const finalRupeeDiscount =
    Math.round(Math.min(clampedRupeeDiscount, maxRupeeFromCoins) * 100) / 100;
  const coinsToRedeem =
    Math.round(finalRupeeDiscount * COINS_PER_RUPEE_REDEMPTION * 100) / 100;

  return { coinsToRedeem, rupeeDiscount: finalRupeeDiscount };
}

/**
 * Idempotently debits Reward Coins from `reward_coin_ledger` for an order.
 * Guarded by both pre-check and DB partial unique index on (order_id) WHERE type='redeemed'.
 */
export async function redeemCoinsForOrder(
  userId: string,
  rupeeDiscount: number,
  orderId: string,
  orderNumber?: string
): Promise<{ debited: boolean; coinsDebited: number }> {
  const safeRupee = Math.max(0, Number(rupeeDiscount) || 0);
  if (safeRupee <= 0) {
    return { debited: false, coinsDebited: 0 };
  }

  const coinsToDebit =
    Math.round(safeRupee * COINS_PER_RUPEE_REDEMPTION * 100) / 100;
  if (coinsToDebit <= 0) {
    return { debited: false, coinsDebited: 0 };
  }

  const supabase = getServiceClient();
  const description = orderNumber
    ? `Redeemed for Order #${orderNumber}`
    : `Redeemed for Order ${orderId}`;

  // Prefer atomic DB RPC with row-level FOR UPDATE lock when available
  if (typeof (supabase as any).rpc === 'function') {
    const { data: rpcDebited, error: rpcErr } = await (supabase as any).rpc(
      'redeem_reward_coins_atomic',
      {
        p_user_id: userId,
        p_order_id: orderId,
        p_amount: coinsToDebit,
        p_description: description,
      }
    );

    if (!rpcErr) {
      if (!rpcDebited) {
        return { debited: false, coinsDebited: 0 };
      }
      await logAuditEvent({
        portal: 'storefront',
        action: 'REWARD_COINS_REDEEMED',
        entityType: 'reward_coin',
        entityId: userId,
        changes: {
          orderId,
          orderNumber: orderNumber || null,
          coinsDebited: coinsToDebit,
          rupeeDiscount: safeRupee,
        },
      });
      return { debited: true, coinsDebited: coinsToDebit };
    }

    if (rpcErr.message && rpcErr.message.includes('INSUFFICIENT_COINS')) {
      throw new CoinRedemptionError(
        `Insufficient Reward Coins balance to redeem ${coinsToDebit} coins.`,
        400
      );
    }
    // If function is not deployed yet (42883 / PGRST202), fall back safely
    if (
      rpcErr.code !== '42883' &&
      rpcErr.code !== 'PGRST202' &&
      !String(rpcErr.message || '').includes('redeem_reward_coins_atomic')
    ) {
      throw new CoinRedemptionError(
        `Failed to debit Reward Coins: ${rpcErr.message}`,
        500
      );
    }
  }

  // 1. Idempotency pre-check
  const { data: existing } = await supabase
    .from('reward_coin_ledger')
    .select('id')
    .eq('order_id', orderId)
    .eq('type', 'redeemed')
    .maybeSingle();

  if (existing) {
    return { debited: false, coinsDebited: 0 };
  }

  // 2. Balance check
  const { data: userRow, error: userErr } = await supabase
    .from('users')
    .select('reward_coins')
    .eq('id', userId)
    .maybeSingle();

  if (userErr || !userRow) {
    throw new CoinRedemptionError('Failed to check Reward Coins balance.', 500);
  }

  const availableCoins = Math.max(0, Number(userRow.reward_coins) || 0);
  if (availableCoins + 0.001 < coinsToDebit) {
    throw new CoinRedemptionError(
      `Insufficient Reward Coins balance. Available: ${availableCoins} coins, required: ${coinsToDebit} coins.`,
      400
    );
  }

  // 3. Atomic ledger insert
  const { error: insertErr } = await supabase
    .from('reward_coin_ledger')
    .insert({
      user_id: userId,
      order_id: orderId,
      amount: coinsToDebit,
      type: 'redeemed',
      description,
    });

  if (insertErr) {
    if (insertErr.code === '23505') {
      return { debited: false, coinsDebited: 0 };
    }
    throw new CoinRedemptionError(
      `Failed to debit Reward Coins: ${insertErr.message}`,
      500
    );
  }

  await logAuditEvent({
    portal: 'storefront',
    action: 'REWARD_COINS_REDEEMED',
    entityType: 'reward_coin',
    entityId: userId,
    changes: {
      orderId,
      orderNumber: orderNumber || null,
      coinsDebited: coinsToDebit,
      rupeeDiscount: safeRupee,
    },
  });

  return { debited: true, coinsDebited: coinsToDebit };
}

/**
 * Computes earned reward coins for eligible product spend with 2-decimal precision
 * (e.g., ₹1,562 -> 156.2 coins for Standard, 312.4 coins for VIP) while avoiding
 * IEEE-754 floating-point drift.
 */
export function calculateEarnedCoins(
  eligibleSpend: number,
  isVip: boolean
): number {
  const safeSpend = Math.max(0, Number(eligibleSpend) || 0);
  const rate = isVip ? VIP_COIN_RATE : STANDARD_COIN_RATE;
  // Convert spend to integer paise first to avoid binary float rounding errors
  const spendPaise = Math.round(safeSpend * 100);
  const rateTenths = isVip ? 2 : 1; // 0.2 or 0.1
  // (spendPaise / 100) * (rateTenths / 10) = (spendPaise * rateTenths) / 1000
  return Math.round((spendPaise * rateTenths) / 10) / 100;
}

/**
 * Authoritatively award reward coins upon order delivery.
 * Applies 2X accelerated coins (2%) for active Ruhvi Privé VIP members.
 */
export async function awardCoinsForDeliveredOrder(orderId: string): Promise<{
  awarded: boolean;
  coins: number;
  isVip: boolean;
}> {
  try {
    const supabase = getServiceClient();

    // 1. Fetch order details (subtotal is physical product subtotal; excludes shipping, COD fee, gift wrap, VIP membership)
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select(
        'id, user_id, order_number, subtotal, coupon_discount, status, delivered_at'
      )
      .eq('id', orderId)
      .maybeSingle();

    if (orderErr || !order || !order.user_id) {
      return { awarded: false, coins: 0, isVip: false };
    }

    // Hold / forfeit check: order must be delivered and not in return/cancel states
    const orderStatus = (order as any).status;
    if (orderStatus && orderStatus !== 'delivered') {
      return { awarded: false, coins: 0, isVip: false };
    }

    // 7-day post-delivery return window check when delivered_at is tracked
    const deliveredAt = (order as any).delivered_at;
    if (deliveredAt) {
      const windowMs = 7 * 24 * 60 * 60 * 1000;
      if (Date.now() - new Date(deliveredAt).getTime() < windowMs) {
        return { awarded: false, coins: 0, isVip: false };
      }
    }

    // 2. Check if coins were already awarded for this order to prevent duplicate grants
    const { data: existingGrant } = await supabase
      .from('reward_coin_ledger')
      .select('id')
      .eq('user_id', order.user_id)
      .eq('type', 'earned')
      .ilike('description', `%${order.order_number}%`)
      .maybeSingle();

    if (existingGrant) {
      return { awarded: false, coins: 0, isVip: false };
    }

    // 3. Check customer VIP status
    const { data: userProfile } = await supabase
      .from('users')
      .select('id, is_vip, vip_expires_at')
      .eq('id', order.user_id)
      .maybeSingle();

    const isVip =
      Boolean(userProfile?.is_vip) &&
      Boolean(
        !userProfile?.vip_expires_at ||
        new Date(userProfile.vip_expires_at).getTime() > Date.now()
      );

    const eligibleSpend = Math.max(
      0,
      Number(order.subtotal || 0) - Number((order as any).coupon_discount || 0)
    );
    const coinsToAward = calculateEarnedCoins(eligibleSpend, isVip);

    if (coinsToAward <= 0) {
      return { awarded: false, coins: 0, isVip };
    }

    // Expiry date for earned coins (100 days)
    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + 100);

    const description = isVip
      ? `2X Reward Coins (Ruhvi Privé) for Order #${order.order_number}`
      : `Reward Coins for Order #${order.order_number}`;

    const { error: insertErr } = await supabase
      .from('reward_coin_ledger')
      .insert({
        user_id: order.user_id,
        amount: coinsToAward,
        type: 'earned',
        expiry_date: expiryDate.toISOString(),
        description,
      });

    if (insertErr) {
      console.error(
        `[Coins] Failed to credit coins for order ${order.order_number}:`,
        insertErr
      );
      return { awarded: false, coins: 0, isVip };
    }

    await logAuditEvent({
      portal: 'storefront',
      action: isVip ? 'REWARD_COINS_2X_AWARDED' : 'REWARD_COINS_AWARDED',
      entityType: 'reward_coin',
      entityId: order.user_id,
      changes: {
        orderId: order.id,
        orderNumber: order.order_number,
        coinsAwarded: coinsToAward,
        isVip,
      },
    });

    return { awarded: true, coins: coinsToAward, isVip };
  } catch (err) {
    console.error(
      `[Coins] Unexpected error awarding coins for order ${orderId}:`,
      err
    );
    return { awarded: false, coins: 0, isVip: false };
  }
}

/**
 * Authoritatively claw back (reverse) reward coins when an order is cancelled or returned.
 * Prevents exploitation where customers place orders, receive 2X coins, and return products.
 */
export async function clawbackCoinsForCancelledOrReturnedOrder(
  orderId: string,
  reason: 'cancelled' | 'returned'
): Promise<{ reversed: boolean; coins: number }> {
  try {
    const supabase = getServiceClient();

    // 1. Fetch order details
    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, user_id, order_number')
      .eq('id', orderId)
      .maybeSingle();

    if (orderErr || !order || !order.user_id) {
      return { reversed: false, coins: 0 };
    }

    // 2. Find any earned coins previously credited for this specific order
    const { data: grants } = await supabase
      .from('reward_coin_ledger')
      .select('id, amount')
      .eq('user_id', order.user_id)
      .eq('type', 'earned')
      .ilike('description', `%${order.order_number}%`);

    if (!grants || grants.length === 0) {
      return { reversed: false, coins: 0 };
    }

    const totalCoinsToReverse = grants.reduce(
      (sum, g) => sum + Number(g.amount || 0),
      0
    );
    if (totalCoinsToReverse <= 0) {
      return { reversed: false, coins: 0 };
    }

    // 3. Check if already reversed
    const { data: existingReversal } = await supabase
      .from('reward_coin_ledger')
      .select('id')
      .eq('user_id', order.user_id)
      .eq('type', 'redeemed')
      .ilike('description', `%Reversal for Order #${order.order_number}%`)
      .maybeSingle();

    if (existingReversal) {
      return { reversed: false, coins: 0 };
    }

    // 4. Insert clawback reversal ledger entry
    const { error: reverseErr } = await supabase
      .from('reward_coin_ledger')
      .insert({
        user_id: order.user_id,
        amount: totalCoinsToReverse,
        type: 'redeemed',
        description: `Reward Coins Clawback Reversal for Order #${order.order_number} (${reason})`,
      });

    if (reverseErr) {
      console.error(
        `[Coins] Failed to clawback coins for order ${order.order_number}:`,
        reverseErr
      );
      return { reversed: false, coins: 0 };
    }

    await logAuditEvent({
      portal: 'storefront',
      action: 'REWARD_COINS_CLAWBACK_REVERSAL',
      entityType: 'reward_coin',
      entityId: order.user_id,
      changes: {
        orderId: order.id,
        orderNumber: order.order_number,
        coinsReversed: totalCoinsToReverse,
        reason,
      },
    });

    return { reversed: true, coins: totalCoinsToReverse };
  } catch (err) {
    console.error(
      `[Coins] Unexpected error reversing coins for order ${orderId}:`,
      err
    );
    return { reversed: false, coins: 0 };
  }
}

/**
 * Refund previously redeemed (spent) Reward Coins back to the customer when an
 * order is cancelled or returned. Strictly separates spent-coin refunds from
 * earned-coin clawbacks and only refunds coins that were actually debited.
 */
export async function refundRedeemedCoinsForCancelledOrReturnedOrder(
  orderId: string,
  reason: 'cancelled' | 'returned' | 'rto_received'
): Promise<{ refunded: boolean; coins: number }> {
  try {
    const supabase = getServiceClient();

    const { data: order, error: orderErr } = await supabase
      .from('orders')
      .select('id, user_id, order_number')
      .eq('id', orderId)
      .maybeSingle();

    if (orderErr || !order || !order.user_id) {
      return { refunded: false, coins: 0 };
    }

    // Only refund coins that were actually debited for this order
    const { data: debits } = await supabase
      .from('reward_coin_ledger')
      .select('id, amount')
      .eq('order_id', order.id)
      .eq('type', 'redeemed');

    if (!debits || debits.length === 0) {
      return { refunded: false, coins: 0 };
    }

    const totalCoinsToRefund =
      Math.round(
        debits.reduce((sum, d) => sum + Number(d.amount || 0), 0) * 100
      ) / 100;

    if (totalCoinsToRefund <= 0) {
      return { refunded: false, coins: 0 };
    }

    // Idempotency check
    const { data: existingRefund } = await supabase
      .from('reward_coin_ledger')
      .select('id')
      .eq('order_id', order.id)
      .eq('type', 'earned')
      .ilike(
        'description',
        `%Spent Coins Refund for Order #${order.order_number}%`
      )
      .maybeSingle();

    if (existingRefund) {
      return { refunded: false, coins: 0 };
    }

    const expiryDate = new Date();
    expiryDate.setDate(expiryDate.getDate() + 100);

    const { error: refundErr } = await supabase
      .from('reward_coin_ledger')
      .insert({
        user_id: order.user_id,
        order_id: order.id,
        amount: totalCoinsToRefund,
        type: 'earned',
        expiry_date: expiryDate.toISOString(),
        description: `Spent Coins Refund for Order #${order.order_number} (${reason})`,
      });

    if (refundErr) {
      console.error(
        `[Coins] Failed to refund redeemed coins for order ${order.order_number}:`,
        refundErr
      );
      return { refunded: false, coins: 0 };
    }

    await logAuditEvent({
      portal: 'storefront',
      action: 'REWARD_COINS_SPENT_REFUND',
      entityType: 'reward_coin',
      entityId: order.user_id,
      changes: {
        orderId: order.id,
        orderNumber: order.order_number,
        coinsRefunded: totalCoinsToRefund,
        reason,
      },
    });

    return { refunded: true, coins: totalCoinsToRefund };
  } catch (err) {
    console.error(
      `[Coins] Unexpected error refunding spent coins for order ${orderId}:`,
      err
    );
    return { refunded: false, coins: 0 };
  }
}

/**
 * Scheduled job helper: finds delivered orders whose 7-day return window has
 * elapsed, verifies there is no active/approved/completed return request, and
 * credits both order Reward Coins and pending referral 500-coin rewards idempotently.
 */
export async function processEligiblePostDeliveryRewards(): Promise<{
  checked: number;
  awarded: number;
  referralsAwarded: number;
  heldForReturn: number;
}> {
  const supabase = getServiceClient();
  const sevenDaysAgo = new Date(
    Date.now() - 7 * 24 * 60 * 60 * 1000
  ).toISOString();

  const { data: orders, error } = await supabase
    .from('orders')
    .select('id, user_id, order_number')
    .eq('status', 'delivered')
    .not('delivered_at', 'is', null)
    .lte('delivered_at', sevenDaysAgo)
    .limit(200);

  if (error || !orders || orders.length === 0) {
    return { checked: 0, awarded: 0, referralsAwarded: 0, heldForReturn: 0 };
  }

  let awarded = 0;
  let referralsAwarded = 0;
  let heldForReturn = 0;

  for (const ord of orders) {
    // Hold if any non-rejected return request exists for this order
    const { data: activeReturn } = await supabase
      .from('returns')
      .select('id, status')
      .eq('order_id', ord.id)
      .in('status', ['requested', 'approved', 'received', 'completed'])
      .maybeSingle();

    if (activeReturn) {
      heldForReturn++;
      continue;
    }

    const res = await awardCoinsForDeliveredOrder(ord.id);
    if (res.awarded) {
      awarded++;
    }

    // Settle any pending referral for the referred buyer after the 7-day window
    if (ord.user_id) {
      try {
        const { data: pendingReferral } = await supabase
          .from('referrals')
          .select('id, referrer_user_id')
          .eq('referred_user_id', ord.user_id)
          .eq('status', 'pending')
          .maybeSingle();

        if (pendingReferral) {
          const { data: existingRefCredit } = await supabase
            .from('reward_coin_ledger')
            .select('id')
            .eq('user_id', pendingReferral.referrer_user_id)
            .eq('order_id', ord.id)
            .eq('type', 'earned')
            .maybeSingle();

          if (!existingRefCredit) {
            const { data: updatedRef } = await supabase
              .from('referrals')
              .update({
                status: 'completed',
                coins_awarded: 500,
                order_id: ord.id,
              })
              .eq('id', pendingReferral.id)
              .eq('status', 'pending')
              .select('id')
              .maybeSingle();

            if (updatedRef) {
              const expiryDate = new Date();
              expiryDate.setDate(expiryDate.getDate() + 100);
              const { error: refCoinErr } = await supabase
                .from('reward_coin_ledger')
                .insert({
                  user_id: pendingReferral.referrer_user_id,
                  order_id: ord.id,
                  amount: 500,
                  type: 'earned',
                  expiry_date: expiryDate.toISOString(),
                  description: `Referral Reward Coins for Order #${ord.order_number || ord.id}`,
                });
              if (!refCoinErr) {
                referralsAwarded++;
              }
            }
          }
        }
      } catch (refErr) {
        console.error(
          `[Coins] Failed to settle referral reward for order ${ord.id}:`,
          refErr
        );
      }
    }
  }

  return { checked: orders.length, awarded, referralsAwarded, heldForReturn };
}

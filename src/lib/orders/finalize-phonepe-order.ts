import { createClient as createJSClient } from '@supabase/supabase-js';
import { sendOrderConfirmation } from '@/lib/whatsapp';
import { sendOrderConfirmationEmail } from '@/lib/resend';
import { debitWalletForOrder } from '@/lib/wallet/debit';
import { redeemCoinsForOrder } from '@/lib/orders/coins';
import { activateVipMembershipForPaidOrder } from '@/lib/orders/vip';
import { PostHogClient } from '@/lib/posthog';
import { createAndSendNotification } from '@/lib/notifications/service';

export interface FinalizePhonePeResult {
  status: 'paid' | 'failed' | 'pending' | 'not_found';
  order?: any;
  error?: string;
}

export interface FinalizePhonePeDetails {
  phonepeTransactionId?: string;
  phonepePaymentState?: string;
  amountPaise?: number;
}

export const PAYED_STATES = [
  'COMPLETED',
  'SUCCESS',
  'PAYMENT_SUCCESS',
  'AUTHORIZATION_SUCCESSFUL',
];
export const FAILED_STATES = [
  'FAILED',
  'REJECTED',
  'TIMED_OUT',
  'PAYMENT_ERROR',
  'PAYMENT_FAILED',
  'CANCELLED',
];

export async function finalizePhonePeOrder(
  merchantTransactionId: string,
  details: FinalizePhonePeDetails = {}
): Promise<FinalizePhonePeResult> {
  const supabase = createJSClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  const { data: order, error: lookupError } = await supabase
    .from('orders')
    .select('*')
    .eq('phonepe_merchant_transaction_id', merchantTransactionId)
    .maybeSingle();

  if (lookupError) {
    console.error('Failed to look up PhonePe order:', lookupError);
    return { status: 'pending', error: 'Failed to look up order' };
  }

  if (!order) {
    return { status: 'not_found' };
  }

  // Idempotency guard — don't re-process an already finalized order
  if (order.payment_status === 'paid') {
    return { status: 'paid', order };
  }

  const state = (
    details.phonepePaymentState ||
    order.phonepe_payment_state ||
    ''
  ).toUpperCase();

  if (PAYED_STATES.includes(state)) {
    // Verify paid amount matches expected payable amount (prepaid_amount or total)
    const expectedAmount = Number(
      order.prepaid_amount && Number(order.prepaid_amount) > 0
        ? order.prepaid_amount
        : order.total
    );
    const expectedPaise = Math.round(expectedAmount * 100);
    if (
      typeof details.amountPaise === 'number' &&
      details.amountPaise > 0 &&
      Math.abs(details.amountPaise - expectedPaise) > 100
    ) {
      console.error(
        `[PhonePe] Amount mismatch for ${merchantTransactionId}: expected ${expectedPaise} paise, got ${details.amountPaise} paise`
      );
      await supabase
        .from('orders')
        .update({
          payment_status: 'failed',
          phonepe_payment_state: 'AMOUNT_MISMATCH',
          updated_at: new Date().toISOString(),
        })
        .eq('id', order.id);
      return { status: 'failed', error: 'Payment amount mismatch' };
    }

    const update: Record<string, any> = {
      status: 'confirmed',
      payment_status: 'paid',
      updated_at: new Date().toISOString(),
    };
    if (details.phonepeTransactionId) {
      update.phonepe_transaction_id = details.phonepeTransactionId;
    }
    if (details.phonepePaymentState) {
      update.phonepe_payment_state = details.phonepePaymentState;
    }

    const { error: updateError } = await supabase
      .from('orders')
      .update(update)
      .eq('id', order.id);

    if (updateError) {
      console.error('Failed to mark PhonePe order as paid:', updateError);
      return { status: 'pending', error: 'Failed to update order' };
    }

    // PostHog purchase_completed (server-side, gateway-agnostic). Fires in the
    // same path that marks the order paid in Supabase, so it captures exactly
    // once per real order regardless of the payment gateway underneath.
    try {
      const { data: orderItems } = await supabase
        .from('order_items')
        .select('product:products(name)')
        .eq('order_id', order.id);
      PostHogClient()?.capture({
        distinctId: order.user_id || order.id,
        event: 'purchase_completed',
        properties: {
          revenue: Number(order.total) || 0,
          currency: 'INR',
          order_id: order.order_number,
          product: (orderItems || [])
            .map((item: any) => item.product?.name)
            .filter(Boolean)
            .join(', '),
          coupon: Number(order.coupon_discount) > 0 ? 'APPLIED' : undefined,
        },
      });
    } catch (phErr) {
      console.error('Failed to capture purchase_completed:', phErr);
    }

    // Redeem wallet balance used on this order (PhonePe & partial-COD orders
    // that were pre-created as pending). Idempotent per order_id.
    const walletUsed = Number(order.wallet_used) || 0;
    if (walletUsed > 0) {
      try {
        await debitWalletForOrder(order.user_id, walletUsed, order.id);
      } catch (walletErr: any) {
        console.error(
          `Failed to redeem wallet for order ${order.order_number}:`,
          walletErr
        );
      }
    }

    // Redeem Reward Coins used on this order (idempotent per order_id).
    const coinsRedeemedRupees = Number(order.coins_redeemed) || 0;
    if (coinsRedeemedRupees > 0 && order.user_id) {
      try {
        await redeemCoinsForOrder(
          order.user_id,
          coinsRedeemedRupees,
          order.id,
          order.order_number
        );
      } catch (coinErr: any) {
        console.error(
          `Failed to redeem reward coins for order ${order.order_number}:`,
          coinErr
        );
      }
    }

    // Activate VIP membership ONLY after verified payment if purchased in checkout
    if (order.vip_membership_purchased && order.user_id) {
      try {
        await activateVipMembershipForPaidOrder(order.user_id, order.id);
      } catch (vipErr: any) {
        console.error(
          `Failed to activate VIP membership for order ${order.order_number}:`,
          vipErr
        );
      }
    }

    // Shared Intelligence Canonical Event Observation (Track B)
    try {
      const { observePaymentOutcome } =
        await import('@/lib/intelligence/payment-events');
      const { observeOrderLifecycleTransition } =
        await import('@/lib/intelligence/order-lifecycle');
      await observePaymentOutcome({
        orderId: order.id,
        orderNumber: order.order_number,
        gateway: 'phonepe',
        merchantTransactionId,
        gatewayTransactionId: details.phonepeTransactionId,
        amount: Number(order.total) || 0,
        outcome: 'CONFIRMED',
        isPartialCod: Boolean(
          order.cod_balance && Number(order.cod_balance) > 0
        ),
        prepaidAmount: Number(order.prepaid_amount) || undefined,
        codBalance: Number(order.cod_balance) || undefined,
        origin: 'webhook',
      });
      await observeOrderLifecycleTransition({
        orderId: order.id,
        orderNumber: order.order_number,
        fromStatus: order.status,
        toStatus: 'confirmed',
        actor: { type: 'webhook', id: 'phonepe' },
        source: 'webhook_phonepe',
      });
    } catch (obsErr) {
      console.error(
        '[Shared Intelligence] Failed to observe PhonePe payment confirmation:',
        obsErr
      );
    }

    // Fire confirmation notifications (WhatsApp + email + push) asynchronously
    sendOrderNotifications(supabase, { ...order, ...update }).catch((err) =>
      console.error('Failed to send order notifications:', err)
    );

    return { status: 'paid', order: { ...order, ...update } };
  }

  if (FAILED_STATES.includes(state)) {
    const { error: updateError } = await supabase
      .from('orders')
      .update({
        payment_status: 'failed',
        phonepe_payment_state: details.phonepePaymentState || state,
        phonepe_transaction_id: details.phonepeTransactionId || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    if (updateError) {
      console.error('Failed to mark PhonePe order as failed:', updateError);
    }

    // Activate VIP membership ONLY after verified payment if purchased in checkout
    if (order.vip_membership_purchased && order.user_id) {
      try {
        await activateVipMembershipForPaidOrder(order.user_id, order.id);
      } catch (vipErr: any) {
        console.error(
          `Failed to activate VIP membership for order ${order.order_number}:`,
          vipErr
        );
      }
    }

    // Shared Intelligence Canonical Event Observation (Track B)
    try {
      const { observePaymentOutcome } =
        await import('@/lib/intelligence/payment-events');
      await observePaymentOutcome({
        orderId: order.id,
        orderNumber: order.order_number,
        gateway: 'phonepe',
        merchantTransactionId,
        gatewayTransactionId: details.phonepeTransactionId,
        amount: Number(order.total) || 0,
        outcome: 'FAILED',
        failureReason: state,
        origin: 'webhook',
      });
    } catch (obsErr) {
      console.error(
        '[Shared Intelligence] Failed to observe PhonePe payment failure:',
        obsErr
      );
    }

    return { status: 'failed', order };
  }

  // PENDING / unknown — leave the order as pending; webhook or status check will complete it
  return { status: 'pending', order };
}

async function sendOrderNotifications(supabase: any, order: any) {
  const [userResult, addressResult, itemsResult] = await Promise.all([
    supabase
      .from('users')
      .select('email, phone, full_name, is_vip')
      .eq('id', order.user_id)
      .maybeSingle(),
    order.shipping_address_id
      ? supabase
          .from('addresses')
          .select('*')
          .eq('id', order.shipping_address_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase
      .from('order_items')
      .select(
        'quantity, price_at_purchase, sku, product_id, product:products(id, name, sku, images:product_images(url, type, sort_order))'
      )
      .eq('order_id', order.id),
  ]);

  const user = userResult.data || {};
  const address = addressResult?.data || null;
  const items = itemsResult.data || [];

  const orderNumber = order.order_number;
  const total = Number(order.total) || 0;
  const isVipOrder = Boolean(order.is_vip || user.is_vip);
  const customerName =
    address?.full_name || user.full_name || 'Valued Customer';

  if (address?.phone) {
    sendOrderConfirmation(
      orderNumber,
      address.phone,
      customerName,
      total,
      isVipOrder
    ).catch((err) =>
      console.error('Failed to send WhatsApp confirmation:', err)
    );
  }

  if (user.email) {
    const gstAmount = Math.round((Number(order.subtotal) || 0) * 0.03);
    const emailData = {
      order: {
        number: orderNumber,
        date: new Date(order.created_at || Date.now()).toLocaleDateString(),
        items: items.map((item: any) => {
          const image =
            item.product?.images?.find((img: any) => img.type === 'model')
              ?.url ||
            item.product?.images?.[0]?.url ||
            'https://ruhvi.in/placeholder.png';
          return {
            product: {
              name: item.product?.name || 'Product',
              image,
              variant: item.product?.variant || '',
              quantity: item.quantity,
              unit_price: `₹${Number(item.price_at_purchase).toLocaleString('en-IN')}`,
              total_price: `₹${(
                Number(item.price_at_purchase) * item.quantity
              ).toLocaleString('en-IN')}`,
            },
          };
        }),
      },
      subtotal: `₹${Number(order.subtotal || 0).toLocaleString('en-IN')}`,
      discount: `₹${Number(order.coupon_discount || 0).toLocaleString('en-IN')}`,
      shipping_cost: `₹${Number(order.shipping_charge || 0).toLocaleString('en-IN')}`,
      tax: `₹${gstAmount.toLocaleString('en-IN')}`,
      total: `₹${total.toLocaleString('en-IN')}`,
      shipping: {
        name: customerName,
        address: address?.line1 || '',
        city: address?.city || '',
        state: address?.state || '',
        postal_code: address?.pincode || '',
        country: 'India',
        phone: address?.phone || '',
      },
      payment: {
        method:
          order.payment_method === 'cod'
            ? 'Cash on Delivery'
            : 'Online Payment (PhonePe)',
        status:
          order.payment_method === 'cod' && Number(order.cod_balance) > 0
            ? 'Partially Paid — balance payable on delivery'
            : order.payment_status === 'paid'
              ? 'Paid'
              : 'Pending (COD)',
        transaction_id: order.phonepe_transaction_id || orderNumber,
      },
      order_url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://ruhvi.in'}/orders`,
      support_url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://ruhvi.in'}/contact`,
    };

    sendOrderConfirmationEmail(user.email, emailData).catch((err) =>
      console.error('Failed to send Email confirmation:', err)
    );
  }

  if (order.user_id) {
    createAndSendNotification({
      userId: order.user_id,
      title: 'Order Confirmed 🎉',
      message: `Your order ${orderNumber} has been successfully placed. Thank you for shopping with us!`,
      category: 'ORDERS',
      referenceType: 'order',
      referenceId: order.id,
      idempotencyKey: `order_confirmed_${order.id}`,
    }).catch((err) =>
      console.error('Failed to send in-app notification:', err)
    );
  }
}

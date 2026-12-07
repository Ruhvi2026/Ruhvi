import { getServiceClient } from '@/lib/supabase/service';
import { logAuditEvent } from '@/lib/audit';

/**
 * Idempotently activates Ruhvi Privé VIP membership for a user ONLY after
 * verified successful payment on an order that included VIP membership.
 */
export async function activateVipMembershipForPaidOrder(
  userId: string,
  orderId: string
): Promise<{ activated: boolean; alreadyActive?: boolean }> {
  if (!userId || !orderId) {
    return { activated: false };
  }

  const supabase = getServiceClient();

  // Check if this specific order already triggered VIP activation via audit_logs or order flag
  const { data: userRow } = await supabase
    .from('users')
    .select('id, is_vip, vip_expires_at')
    .eq('id', userId)
    .maybeSingle();

  const isCurrentlyActive =
    Boolean(userRow?.is_vip) &&
    Boolean(
      !userRow?.vip_expires_at ||
      new Date(userRow.vip_expires_at).getTime() > Date.now()
    );

  // Check if this order was already processed for VIP activation
  const { data: existingAudit } = await supabase
    .from('audit_logs')
    .select('id')
    .eq('action', 'VIP_MEMBERSHIP_ACTIVATED_ON_PAYMENT')
    .eq('entity_id', orderId)
    .maybeSingle();

  if (existingAudit) {
    return { activated: false, alreadyActive: true };
  }

  if (isCurrentlyActive) {
    return { activated: false, alreadyActive: true };
  }

  const now = new Date();
  const oneYearFromNow = new Date(
    now.getTime() + 365 * 24 * 60 * 60 * 1000
  ).toISOString();

  const { error: updateErr } = await supabase
    .from('users')
    .update({
      is_vip: true,
      vip_joined_at: now.toISOString(),
      vip_expires_at: oneYearFromNow,
      vip_source: 'checkout_upsell',
      updated_at: now.toISOString(),
    })
    .eq('id', userId);

  if (updateErr) {
    console.error(
      `[VIP] Failed to activate VIP membership for user ${userId} on order ${orderId}:`,
      updateErr
    );
    return { activated: false };
  }

  await logAuditEvent({
    portal: 'storefront',
    action: 'VIP_MEMBERSHIP_ACTIVATED_ON_PAYMENT',
    entityType: 'order',
    entityId: orderId,
    changes: {
      userId,
      vip_expires_at: oneYearFromNow,
      vip_source: 'checkout_upsell',
    },
  });

  return { activated: true };
}

export async function finalizeStandaloneVipPurchase(
  merchantTransactionId: string,
  details: {
    phonepeTransactionId?: string;
    phonepePaymentState?: string;
    amountPaise?: number;
  } = {}
): Promise<{
  status: 'paid' | 'failed' | 'pending' | 'not_found';
  error?: string;
}> {
  const supabase = getServiceClient();

  const { data: purchase, error: lookupErr } = await supabase
    .from('vip_purchases')
    .select('*')
    .eq('merchant_transaction_id', merchantTransactionId)
    .maybeSingle();

  if (lookupErr) {
    return { status: 'pending', error: 'Failed to verify VIP purchase' };
  }
  if (!purchase) {
    return { status: 'not_found' };
  }
  if (purchase.status === 'paid') {
    return { status: 'paid' };
  }

  const state = (details.phonepePaymentState || '').toUpperCase();
  const paidStates = [
    'COMPLETED',
    'SUCCESS',
    'PAYMENT_SUCCESS',
    'AUTHORIZATION_SUCCESSFUL',
  ];
  const failedStates = [
    'FAILED',
    'REJECTED',
    'TIMED_OUT',
    'PAYMENT_ERROR',
    'PAYMENT_FAILED',
    'CANCELLED',
  ];

  if (paidStates.includes(state)) {
    // Verify paid amount matches expected ₹500 when gateway returns amount in paise
    const expectedPaise = Math.round(Number(purchase.amount || 500) * 100);
    if (
      typeof details.amountPaise === 'number' &&
      details.amountPaise > 0 &&
      Math.abs(details.amountPaise - expectedPaise) > 1
    ) {
      console.error(
        `[VIP] Amount mismatch for ${merchantTransactionId}: expected ${expectedPaise}, got ${details.amountPaise}`
      );
      return { status: 'failed', error: 'Payment amount mismatch' };
    }

    const now = new Date();
    const { data: claimed, error: claimErr } = await supabase
      .from('vip_purchases')
      .update({
        status: 'paid',
        gateway_transaction_id: details.phonepeTransactionId || null,
        gateway_state: state,
        updated_at: now.toISOString(),
      })
      .eq('id', purchase.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle();

    if (claimErr) {
      return { status: 'pending', error: claimErr.message };
    }
    if (!claimed) {
      return { status: 'paid' };
    }

    const newExpiresAt = new Date(
      now.getTime() + 365 * 24 * 60 * 60 * 1000
    ).toISOString();

    await supabase
      .from('users')
      .update({
        is_vip: true,
        vip_joined_at: now.toISOString(),
        vip_expires_at: newExpiresAt,
        vip_source: 'gateway',
        updated_at: now.toISOString(),
      })
      .eq('id', purchase.user_id);

    await logAuditEvent({
      portal: 'storefront',
      action: 'VIP_MEMBERSHIP_ACTIVATED_GATEWAY',
      entityType: 'vip_membership',
      entityId: purchase.user_id,
      changes: {
        amount_paid: Number(purchase.amount || 500),
        merchant_transaction_id: merchantTransactionId,
        transaction_id: details.phonepeTransactionId || null,
        source: 'gateway',
        expires_at: newExpiresAt,
      },
    });

    return { status: 'paid' };
  }

  if (failedStates.includes(state)) {
    await supabase
      .from('vip_purchases')
      .update({
        status: 'failed',
        gateway_transaction_id: details.phonepeTransactionId || null,
        gateway_state: state,
        updated_at: new Date().toISOString(),
      })
      .eq('id', purchase.id)
      .eq('status', 'pending');
    return { status: 'failed' };
  }

  return { status: 'pending' };
}

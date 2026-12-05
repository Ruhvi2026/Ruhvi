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

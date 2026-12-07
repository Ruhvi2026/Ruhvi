import { NextResponse } from 'next/server';
import { getSiteUrl } from '@/lib/utils/url';
import {
  PAYED_STATES,
  FAILED_STATES,
} from '@/lib/orders/finalize-phonepe-order';
import { checkWalletPhonePeStatus, getPhonePeConfig } from '@/lib/wallet/topup';
import { finalizeStandaloneVipPurchase } from '@/lib/orders/vip';
import { getServiceClient } from '@/lib/supabase/service';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const merchantTransactionId = searchParams.get('merchantTransactionId');
  const siteUrl = getSiteUrl();

  if (!merchantTransactionId) {
    return NextResponse.redirect(
      `${siteUrl}/account/prive?payment=pending`,
      303
    );
  }

  const supabase = getServiceClient();
  const { data: purchase } = await supabase
    .from('vip_purchases')
    .select('*')
    .eq('merchant_transaction_id', merchantTransactionId)
    .maybeSingle();

  if (!purchase) {
    return NextResponse.redirect(
      `${siteUrl}/account/prive?payment=failed`,
      303
    );
  }

  // Simulated mode when gateway salt key is absent
  if (
    !process.env.PHONEPE_SALT_KEY &&
    process.env.PHONEPE_SIMULATED !== 'false'
  ) {
    const res = await finalizeStandaloneVipPurchase(merchantTransactionId, {
      phonepeTransactionId: `T_SIM_${Date.now()}`,
      phonepePaymentState: 'COMPLETED',
    });
    return NextResponse.redirect(
      `${siteUrl}/account/prive?payment=${res.status === 'paid' ? 'success' : 'failed'}`,
      303
    );
  }

  const { saltKey } = getPhonePeConfig();
  if (saltKey) {
    try {
      const status = await checkWalletPhonePeStatus(merchantTransactionId);
      if (PAYED_STATES.includes(status.state)) {
        const res = await finalizeStandaloneVipPurchase(merchantTransactionId, {
          phonepeTransactionId: status.transactionId,
          phonepePaymentState: status.state,
          amountPaise: status.amount,
        });
        return NextResponse.redirect(
          `${siteUrl}/account/prive?payment=${res.status === 'paid' ? 'success' : 'failed'}`,
          303
        );
      }

      if (FAILED_STATES.includes(status.state)) {
        await finalizeStandaloneVipPurchase(merchantTransactionId, {
          phonepeTransactionId: status.transactionId,
          phonepePaymentState: status.state,
        });
        return NextResponse.redirect(
          `${siteUrl}/account/prive?payment=failed`,
          303
        );
      }
    } catch (err) {
      console.error('[VIP Verify] Status check failed:', err);
    }
  }

  if (purchase.status === 'paid') {
    return NextResponse.redirect(
      `${siteUrl}/account/prive?payment=success`,
      303
    );
  }
  if (purchase.status === 'failed') {
    return NextResponse.redirect(
      `${siteUrl}/account/prive?payment=failed`,
      303
    );
  }
  return NextResponse.redirect(`${siteUrl}/account/prive?payment=pending`, 303);
}

import { NextResponse } from 'next/server';
import { verifyWalletWebhook, getPhonePeConfig } from '@/lib/wallet/topup';
import { finalizeStandaloneVipPurchase } from '@/lib/orders/vip';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { response, checksum } = body || {};

    if (!response || !checksum) {
      return NextResponse.json(
        { success: false, error: 'Missing response or checksum' },
        { status: 400 }
      );
    }

    const { saltKey, saltIndex } = getPhonePeConfig();
    if (!verifyWalletWebhook(response, checksum, saltKey, saltIndex)) {
      return NextResponse.json(
        { success: false, error: 'Invalid checksum' },
        { status: 401 }
      );
    }

    const decoded = JSON.parse(
      Buffer.from(response, 'base64').toString('utf8')
    );
    const merchantTransactionId = decoded?.merchantTransactionId;
    if (!merchantTransactionId) {
      return NextResponse.json(
        { success: false, error: 'Missing merchantTransactionId' },
        { status: 400 }
      );
    }

    await finalizeStandaloneVipPurchase(merchantTransactionId, {
      phonepeTransactionId: decoded?.transactionId,
      phonepePaymentState: decoded?.state || decoded?.code || 'PENDING',
      amountPaise: decoded?.amount,
    });

    return NextResponse.json({ success: true }, { status: 200 });
  } catch (err) {
    console.error('[PhonePe VIP Webhook Error]:', err);
    return NextResponse.json({ success: false }, { status: 200 });
  }
}

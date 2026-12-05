import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySessionToken } from '@/lib/auth/verify-session';
import { getServiceClient } from '@/lib/supabase/service';
import { processEligiblePostDeliveryRewards } from '@/lib/orders/coins';

async function verifyAuth(req: Request) {
  const authHeader = req.headers.get('authorization');
  const cronSecret = process.env.CRON_SECRET;

  if (cronSecret && authHeader === `Bearer ${cronSecret}`) {
    return true;
  }

  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get('__session')?.value;
    const decoded = await verifySessionToken(sessionCookie);
    if (!decoded) return false;

    const supabase = getServiceClient();
    const { data: user } = await supabase
      .from('users')
      .select('id, role, account_status')
      .eq('id', decoded.sub as string)
      .maybeSingle();

    return (
      !!user && user.account_status === 'active' && user.role !== 'customer'
    );
  } catch {
    return false;
  }
}

export async function GET(req: Request) {
  try {
    const isAuthorized = await verifyAuth(req);
    if (!isAuthorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const summary = await processEligiblePostDeliveryRewards();
    return NextResponse.json({ success: true, ...summary });
  } catch (error: any) {
    console.error('[Cron] post-delivery-rewards error:', error);
    return NextResponse.json(
      { error: error?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

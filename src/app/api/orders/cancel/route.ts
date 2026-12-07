import { NextResponse } from 'next/server';
import { getServerUser } from '@/lib/auth/server';
import { getServiceClient } from '@/lib/supabase/service';
import { transitionOrder } from '@/lib/orders/status-engine';

export async function POST(req: Request) {
  try {
    const { user } = await getServerUser();
    if (!user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { orderId } = await req.json();
    if (!orderId) {
      return NextResponse.json(
        { error: 'orderId is required' },
        { status: 400 }
      );
    }

    const supabase = getServiceClient();

    // Resolve authoritative customer UUID
    let customerId = user.id as string;
    const { data: userById } = await supabase
      .from('users')
      .select('id')
      .eq('id', customerId)
      .maybeSingle();

    if (!userById) {
      const { data: ident } = await supabase
        .from('customer_identities')
        .select('customer_id')
        .eq('firebase_uid', customerId)
        .maybeSingle();
      if (ident?.customer_id) {
        customerId = ident.customer_id;
      }
    }

    const { data: order, error: lookupErr } = await supabase
      .from('orders')
      .select('id, user_id, status')
      .eq('id', orderId)
      .maybeSingle();

    if (lookupErr || !order) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    if (order.user_id !== customerId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (!['pending', 'confirmed'].includes(order.status)) {
      return NextResponse.json(
        {
          error:
            'This order has already been processed or shipped and cannot be cancelled directly.',
        },
        { status: 400 }
      );
    }

    const result = await transitionOrder({
      orderId: order.id,
      newStatus: 'cancelled',
      performedBy: customerId,
      notes: 'Cancelled by customer',
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || 'Failed to cancel order' },
        { status: 400 }
      );
    }

    return NextResponse.json({ success: true, status: result.status });
  } catch (err: any) {
    console.error('[Customer Cancel Order] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Internal Server Error' },
      { status: 500 }
    );
  }
}

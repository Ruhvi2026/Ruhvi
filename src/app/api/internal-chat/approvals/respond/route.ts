import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySessionToken } from '@/lib/auth/verify-session';
import { getServiceClient } from '@/lib/supabase/service';
import { processRuhChatApprovalDecision } from '@/lib/ai/co-founder/ruhchat-approval';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const cookieStore = await cookies();
    let token = cookieStore.get('__session')?.value;
    if (!token) {
      const authHeader = req.headers.get('authorization');
      if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
        token = authHeader.substring(7).trim();
      }
    }

    const decoded = await verifySessionToken(token);
    if (!decoded?.sub) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const supabase = getServiceClient();
    const { data: user } = await supabase
      .from('users')
      .select('id, role, account_status')
      .eq('id', decoded.sub as string)
      .maybeSingle();

    if (
      !user ||
      user.account_status !== 'active' ||
      !['super_admin', 'admin', 'founder'].includes(
        String(user.role || '').toLowerCase()
      )
    ) {
      return NextResponse.json(
        { error: 'Forbidden: Founder or admin privileges required' },
        { status: 403 }
      );
    }

    const body = await req.json();
    const approvalId =
      typeof body?.approvalId === 'string' ? body.approvalId.trim() : '';
    const decision = body?.decision;
    const conversationId =
      typeof body?.conversationId === 'string'
        ? body.conversationId.trim()
        : undefined;
    const replyToMessageId =
      typeof body?.messageId === 'string' ? body.messageId.trim() : undefined;
    const reason =
      typeof body?.reason === 'string' ? body.reason.trim() : undefined;

    if (
      !approvalId ||
      (decision !== 'approved' &&
        decision !== 'rejected' &&
        decision !== 'rollback')
    ) {
      return NextResponse.json(
        {
          error:
            'approvalId and decision ("approved" | "rejected" | "rollback") are required',
        },
        { status: 400 }
      );
    }

    const result = await processRuhChatApprovalDecision({
      approvalId,
      decision,
      reviewerId: user.id,
      reviewerRole: user.role,
      conversationId,
      replyToMessageId,
      reason,
    });

    return NextResponse.json(result, {
      status: result.success ? 200 : 400,
    });
  } catch (err: any) {
    console.error('[RuhChat Approval Respond Error]', err);
    return NextResponse.json(
      { error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}

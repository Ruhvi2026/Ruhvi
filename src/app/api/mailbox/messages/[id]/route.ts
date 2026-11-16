import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import { queryMailflareD1 } from '@/lib/mailbox/d1-client';
import { mapD1MessageToEmailMessage } from '@/lib/mailbox/formatters';

export const dynamic = 'force-dynamic';

interface RouteParams {
  params: Promise<{ id: string }>;
}

async function verifyMessageAccess(
  staffUid: string,
  role: string | null | undefined,
  mailboxId: string | null | undefined
): Promise<boolean> {
  if (role === 'super_admin' || role === 'admin') return true;
  if (!mailboxId) return false;

  const access = await queryMailflareD1<{ id: string }>(
    `SELECT m.id FROM ruhmail_mailboxes m
     LEFT JOIN ruhmail_members mem ON mem.mailbox_id = m.id AND mem.staff_uid = ?
     WHERE (m.id = ? OR m.local_part = ?)
       AND m.is_active = 1
       AND (m.mailbox_type = 'shared' OR mem.staff_uid IS NOT NULL)
     LIMIT 1;`,
    [staffUid, mailboxId, mailboxId]
  );
  return access.length > 0;
}

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok || !auth.uid) {
      return NextResponse.json(
        { error: auth.error || 'Unauthorized: Staff authentication required' },
        { status: auth.status || 401 }
      );
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: 'Message ID is required' },
        { status: 400 }
      );
    }

    const rows = await queryMailflareD1<Record<string, unknown>>(
      `SELECT * FROM messages WHERE id = ? LIMIT 1;`,
      [id]
    );

    if (!rows.length) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }

    const rawMsg = rows[0];
    const mailboxId =
      (rawMsg.mailbox_id as string) || (rawMsg.mailbox as string);
    const hasAccess = await verifyMessageAccess(auth.uid, auth.role, mailboxId);
    if (!hasAccess) {
      return NextResponse.json(
        { error: 'Forbidden: You do not have permission to view this message' },
        { status: 403 }
      );
    }

    const message = mapD1MessageToEmailMessage(rawMsg);
    return NextResponse.json({ success: true, message });
  } catch (error) {
    console.error('[API /api/mailbox/messages/[id]] GET error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok || !auth.uid) {
      return NextResponse.json(
        { error: auth.error || 'Unauthorized: Staff authentication required' },
        { status: auth.status || 401 }
      );
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { error: 'Message ID is required' },
        { status: 400 }
      );
    }

    const checkMsg = await queryMailflareD1<Record<string, unknown>>(
      `SELECT mailbox_id FROM messages WHERE id = ? LIMIT 1;`,
      [id]
    );
    if (!checkMsg.length) {
      return NextResponse.json({ error: 'Message not found' }, { status: 404 });
    }

    const hasAccess = await verifyMessageAccess(
      auth.uid,
      auth.role,
      checkMsg[0].mailbox_id as string
    );
    if (!hasAccess) {
      return NextResponse.json(
        {
          error: 'Forbidden: You do not have permission to modify this message',
        },
        { status: 403 }
      );
    }

    const body = await req.json();
    const updates: string[] = [];
    const queryParams: unknown[] = [];

    if (typeof body.read === 'boolean') {
      updates.push(`read = ?`);
      queryParams.push(body.read ? 1 : 0);
    }

    if (typeof body.starred === 'boolean') {
      updates.push(`starred = ?`);
      queryParams.push(body.starred ? 1 : 0);
    }

    if (updates.length === 0) {
      return NextResponse.json(
        { error: 'No valid update fields provided' },
        { status: 400 }
      );
    }

    queryParams.push(id);
    await queryMailflareD1(
      `UPDATE messages SET ${updates.join(', ')} WHERE id = ?;`,
      queryParams
    );

    return NextResponse.json({ success: true, id, ...body });
  } catch (error) {
    console.error('[API /api/mailbox/messages/[id]] PATCH error:', error);
    return NextResponse.json(
      { error: 'Failed to update message' },
      { status: 500 }
    );
  }
}

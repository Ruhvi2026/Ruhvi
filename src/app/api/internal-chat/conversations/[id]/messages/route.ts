// src/app/api/internal-chat/conversations/[id]/messages/route.ts
//
// GET  /api/internal-chat/conversations/[id]/messages  → Paginated message history
// POST /api/internal-chat/conversations/[id]/messages  → Send a new message
//
// Security: Caller must be an active staff member AND a member of the conversation.

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifySessionToken } from '@/lib/auth/verify-session';
import { getServiceClient } from '@/lib/supabase/service';

async function getAuthenticatedStaff(req?: Request) {
  const cookieStore = await cookies();
  let token = cookieStore.get('__session')?.value;
  if (!token && req) {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      token = authHeader.substring(7).trim();
    }
  }
  const decoded = await verifySessionToken(token);
  if (!decoded) return null;
  const supabase = getServiceClient();
  const { data: user } = await supabase
    .from('users')
    .select('id, role, full_name, email, account_status')
    .eq('id', decoded.sub as string)
    .maybeSingle();
  if (!user || user.account_status !== 'active' || user.role === 'customer')
    return null;
  return user;
}

async function assertMembership(
  supabase: any,
  conversationId: string,
  userId: string
) {
  const { data } = await supabase
    .from('chat_conversation_members')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('user_id', userId)
    .is('left_at', null)
    .maybeSingle();
  return !!data;
}

// GET — paginated message history (newest first, client reverses for display)
export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: conversationId } = await context.params;
    const staffUser = await getAuthenticatedStaff(_req);
    if (!staffUser)
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const supabase = getServiceClient();

    // Check membership (super_admin bypasses)
    if (staffUser.role !== 'super_admin') {
      const isMember = await assertMembership(
        supabase,
        conversationId,
        staffUser.id
      );
      if (!isMember)
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const url = new URL(_req.url);
    const limit = Math.min(
      parseInt(url.searchParams.get('limit') || '50', 10),
      100
    );
    const before = url.searchParams.get('before'); // cursor: created_at ISO string

    let query = supabase
      .from('chat_messages')
      .select('*')
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (before) {
      query = query.lt('created_at', before);
    }

    const { data: messages, error } = await query;
    if (error) throw error;

    // Batch-fetch live approval statuses for any AI Co-Founder proposal cards
    const approvalIds = Array.from(
      new Set(
        (messages || [])
          .map((m: any) => {
            const match =
              typeof m.text_content === 'string'
                ? m.text_content.match(/\[APPROVAL_ID:([0-9a-f-]{36})\]/i)
                : null;
            return match ? match[1] : null;
          })
          .filter((id: string | null): id is string => Boolean(id))
      )
    );

    const approvalMap = new Map<
      string,
      {
        approvalId: string;
        status: string;
        actionType?: string;
        canRollback: boolean;
      }
    >();

    if (approvalIds.length > 0) {
      const { data: approvals } = await supabase
        .from('co_founder_approvals')
        .select('id, status, action_type, execution_result')
        .in('id', approvalIds);
      for (const app of approvals || []) {
        approvalMap.set(app.id, {
          approvalId: app.id,
          status: app.status,
          actionType: app.action_type,
          canRollback:
            app.status === 'executed' &&
            Boolean((app.execution_result as any)?.rollbackSnapshot),
        });
      }
    }

    // Enrich with sender profiles, attachments, mentions, entity refs, and voice notes
    const enriched = await Promise.all(
      (messages || []).map(async (msg: any) => {
        const match =
          typeof msg.text_content === 'string'
            ? msg.text_content.match(/\[APPROVAL_ID:([0-9a-f-]{36})\]/i)
            : null;
        const msgApprovalId = match ? match[1] : null;
        const approvalMeta = msgApprovalId
          ? approvalMap.get(msgApprovalId) || {
              approvalId: msgApprovalId,
              status: 'pending',
              canRollback: false,
            }
          : null;

        const [
          senderRes,
          attachRes,
          mentionRes,
          entityRes,
          reactionRes,
          voiceNoteRes,
        ] = await Promise.all([
          supabase
            .from('users')
            .select('id, full_name, email, role, department')
            .eq('id', msg.sender_id)
            .maybeSingle(),
          supabase
            .from('chat_attachments')
            .select('*')
            .eq('message_id', msg.id),
          supabase
            .from('chat_message_mentions')
            .select('*, user:users(id, full_name, email)')
            .eq('message_id', msg.id),
          supabase
            .from('chat_entity_references')
            .select('*')
            .eq('message_id', msg.id),
          supabase
            .from('chat_message_reactions')
            .select('*, user:users(id, full_name, email)')
            .eq('message_id', msg.id),
          msg.voice_note_id
            ? supabase
                .from('chat_voice_notes')
                .select('*')
                .eq('id', msg.voice_note_id)
                .maybeSingle()
            : Promise.resolve({ data: null }),
        ]);

        return {
          ...msg,
          sender: senderRes.data || null,
          attachments: attachRes.data || [],
          mentions: mentionRes.data || [],
          entity_refs: entityRes.data || [],
          reactions: reactionRes.data || [],
          voice_note: voiceNoteRes?.data || null,
          ...(approvalMeta ? { approval_meta: approvalMeta } : {}),
        };
      })
    );

    return NextResponse.json({ messages: enriched });
  } catch (err: any) {
    console.error('[Chat GET /messages]', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// POST — send a message
export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: conversationId } = await context.params;
    const staffUser = await getAuthenticatedStaff(req);
    if (!staffUser)
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const supabase = getServiceClient();

    // Must be member
    const isMember = await assertMembership(
      supabase,
      conversationId,
      staffUser.id
    );
    if (!isMember)
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const body = await req.json();
    const {
      message_type = 'text',
      text_content,
      reply_to_id,
      voice_note_id,
      attachments,
      mentions, // array of user_ids
      entity_refs, // array of { entity_type, entity_id, display_label }
    } = body;

    // Validate
    if (message_type === 'text' && (!text_content || !text_content.trim())) {
      return NextResponse.json(
        { error: 'text_content is required for text messages' },
        { status: 400 }
      );
    }
    if (
      message_type === 'attachment' &&
      (!attachments || !Array.isArray(attachments) || attachments.length === 0)
    ) {
      return NextResponse.json(
        { error: 'attachments are required for attachment messages' },
        { status: 400 }
      );
    }

    // Insert message
    const { data: message, error: msgErr } = await supabase
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        sender_id: staffUser.id,
        message_type,
        text_content: text_content?.trim() || null,
        reply_to_id: reply_to_id || null,
        voice_note_id: voice_note_id || null,
      })
      .select()
      .single();

    if (msgErr) throw msgErr;

    // Link voice note record to message if voice_note_id was provided
    if (voice_note_id && message?.id) {
      await supabase
        .from('chat_voice_notes')
        .update({ message_id: message.id })
        .eq('id', voice_note_id);
    }

    // Insert attachments
    if (attachments && attachments.length > 0) {
      const attachRows = attachments.map((a: any) => ({
        message_id: message.id,
        cloudinary_public_id: a.cloudinary_public_id,
        cloudinary_url: a.cloudinary_url,
        resource_type: a.resource_type || 'image',
        file_name: a.file_name,
        mime_type: a.mime_type || null,
        file_size: a.file_size || null,
        width: a.width || null,
        height: a.height || null,
        duration: a.duration || null,
      }));
      await supabase.from('chat_attachments').insert(attachRows);
    }

    // Insert mentions
    if (mentions && Array.isArray(mentions) && mentions.length > 0) {
      const mentionRows = mentions.map((uid: string) => ({
        message_id: message.id,
        mentioned_user_id: uid,
      }));
      await supabase
        .from('chat_message_mentions')
        .insert(mentionRows)
        .throwOnError();

      // Insert notifications for mentioned users
      const notifRows = mentions.map((uid: string) => ({
        user_id: uid,
        title: 'You were mentioned in a message',
        message: text_content
          ? `${staffUser.full_name || staffUser.email}: ${text_content.slice(0, 80)}`
          : 'You were mentioned in a chat message',
        category: 'CHAT',
        reference_type: 'chat_message',
        reference_id: message.id,
        actor_id: staffUser.id,
        idempotency_key: `chat_mention_${message.id}_${uid}`,
      }));
      await supabase.from('notifications').insert(notifRows).throwOnError();
    }

    // Insert entity refs
    if (entity_refs && Array.isArray(entity_refs) && entity_refs.length > 0) {
      const refRows = entity_refs.map((ref: any) => ({
        message_id: message.id,
        entity_type: ref.entity_type,
        entity_id: ref.entity_id,
        display_label: ref.display_label || null,
      }));
      await supabase.from('chat_entity_references').insert(refRows);
    }

    // Dispatch push notifications to mobile devices (Expo + FCM)
    try {
      const { data: members } = await supabase
        .from('chat_conversation_members')
        .select('user_id')
        .eq('conversation_id', conversationId)
        .neq('user_id', staffUser.id)
        .is('left_at', null);

      if (members && members.length > 0) {
        const recipientIds = members.map((m: any) => m.user_id);
        const { getTokensForUsers, sendFcmToTokens } =
          await import('@/lib/fcm-admin');
        const tokens = await getTokensForUsers(recipientIds);
        if (tokens.length > 0) {
          const expoTokens = tokens.filter(
            (t) =>
              t.startsWith('ExponentPushToken[') ||
              t.startsWith('ExpoPushToken[')
          );
          const fcmTokens = tokens.filter(
            (t) =>
              !t.startsWith('ExponentPushToken[') &&
              !t.startsWith('ExpoPushToken[')
          );
          const senderName =
            staffUser.full_name || staffUser.email || 'Staff Member';
          const preview =
            message_type === 'attachment'
              ? '📎 Sent an attachment'
              : text_content?.slice(0, 100) || 'Sent a message';

          // Insert in-app notifications for conversation members if not already mentioned
          try {
            const unmentionedRecipientIds = recipientIds.filter(
              (uid: string) => !mentions?.includes(uid)
            );
            if (unmentionedRecipientIds.length > 0) {
              const notifRows = unmentionedRecipientIds.map((uid: string) => ({
                user_id: uid,
                title: senderName,
                message: preview,
                category: 'CHAT',
                reference_type: 'chat_conversation',
                reference_id: conversationId,
                actor_id: staffUser.id,
              }));
              await supabase.from('notifications').insert(notifRows);
            }
          } catch (_) {}

          if (expoTokens.length > 0) {
            fetch('https://exp.host/--/api/v2/push/send', {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Accept-Encoding': 'gzip, deflate',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(
                expoTokens.map((token) => ({
                  to: token,
                  sound: 'default',
                  priority: 'high',
                  title: senderName,
                  body: preview,
                  channelId: 'chat_messages',
                  data: { conversationId, type: 'chat' },
                }))
              ),
            }).catch(() => {});
          }

          if (fcmTokens.length > 0) {
            sendFcmToTokens(fcmTokens, {
              title: senderName,
              body: preview,
              data: { conversationId, category: 'CHAT' },
            }).catch(() => {});
          }
        }
      }
    } catch (pushErr) {
      console.error('[Chat POST /messages] Push dispatch error:', pushErr);
    }

    // Intercept Founder Yes/No replies for AI Co-Founder & OpenJarvis proposals
    let approvalOutcome: any = null;
    if (
      message_type === 'text' &&
      text_content &&
      ['super_admin', 'admin', 'founder'].includes(
        String(staffUser.role || '').toLowerCase()
      )
    ) {
      try {
        const {
          parseApprovalReplyDecision,
          extractApprovalIdFromText,
          processRuhChatApprovalDecision,
        } = await import('@/lib/ai/co-founder/ruhchat-approval');
        const { COFOUNDER_PROPOSALS_GROUP_NAME } =
          await import('@/lib/ai/co-founder/autonomous-council');

        const decision = parseApprovalReplyDecision(text_content);
        if (decision) {
          let targetApprovalId: string | null = null;
          let targetProposalMessageId: string | null = null;

          if (reply_to_id) {
            const { data: repliedMsg } = await supabase
              .from('chat_messages')
              .select('id, text_content')
              .eq('id', reply_to_id)
              .eq('conversation_id', conversationId)
              .maybeSingle();
            targetApprovalId = extractApprovalIdFromText(
              repliedMsg?.text_content
            );
            if (targetApprovalId)
              targetProposalMessageId = repliedMsg?.id || null;
          } else {
            const { data: convMeta } = await supabase
              .from('chat_conversations')
              .select('group_name')
              .eq('id', conversationId)
              .maybeSingle();

            if (convMeta?.group_name === COFOUNDER_PROPOSALS_GROUP_NAME) {
              const { data: recentMsgs } = await supabase
                .from('chat_messages')
                .select('id, text_content')
                .eq('conversation_id', conversationId)
                .ilike('text_content', '%[APPROVAL_ID:%')
                .order('created_at', { ascending: false })
                .limit(1);
              if (recentMsgs?.[0]) {
                targetApprovalId = extractApprovalIdFromText(
                  recentMsgs[0].text_content
                );
                if (targetApprovalId)
                  targetProposalMessageId = recentMsgs[0].id;
              }
            }
          }

          if (targetApprovalId) {
            approvalOutcome = await processRuhChatApprovalDecision({
              approvalId: targetApprovalId,
              decision,
              reviewerId: staffUser.id,
              reviewerRole: staffUser.role,
              conversationId,
              replyToMessageId: targetProposalMessageId || message.id,
              reason: text_content.trim(),
            });
          }
        }
      } catch (appErr) {
        console.warn(
          '[Chat POST /messages] Approval reply handler skipped:',
          appErr
        );
      }
    }

    return NextResponse.json(
      approvalOutcome ? { message, approvalOutcome } : { message },
      { status: 201 }
    );
  } catch (err: any) {
    console.error('[Chat POST /messages]', err);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

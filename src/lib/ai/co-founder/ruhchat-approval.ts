import 'server-only';

import { getServiceClient } from '@/lib/supabase/service';
import { getUserScopes } from '@/lib/auth/rbac';
import { reviewApproval } from './approvals';
import {
  executeApprovedBusinessAction,
  rollbackApprovedBusinessAction,
} from './action-engine';
import {
  APPROVAL_MARKER_REGEX,
  getOrCreateCoFounderProposalsConversation,
} from './autonomous-council';

export type ApprovalReplyDecision = 'approved' | 'rejected' | 'rollback';

const YES_PATTERNS =
  /^(yes|yep|yeah|ok|okay|approve|approved|confirm|confirmed|live|go\s+ahead|do\s+it|হ্যাঁ|হ্যা|হাঁ|ha|haan|haa|hm|হুম|করো|করে\s*দাও|লাইভ\s*করো|লাইভ\s*করে\s*দাও|ঠিক\s*আছে)[.!?\s🙏👍✅]*$/i;

const NO_PATTERNS =
  /^(no|nope|nah|cancel|cancelled|reject|rejected|decline|declined|stop|abort|না|নাহ|bad\s*dao|বাদ\s*দাও|ক্যানসেল|ক্যান্সেল|বাতিল|করো\s*না|করবে\s*না|দরকার\s*নেই)[.!?\s❌👎]*$/i;

const ROLLBACK_PATTERNS =
  /^(rollback|revert|undo|রোলব্যাক|আগের\s*অবস্থায়\s*ফেরত|ফেরত\s*নাও|আনডু)[.!?\s↩️🔄]*$/i;

/**
 * Parses explicit Founder Yes / No / Rollback text replies inside RuhChat.
 */
export function parseApprovalReplyDecision(
  text?: string | null
): ApprovalReplyDecision | null {
  if (!text) return null;
  const normalized = text.trim();
  if (!normalized || normalized.length > 80) return null;
  if (ROLLBACK_PATTERNS.test(normalized)) return 'rollback';
  if (YES_PATTERNS.test(normalized)) return 'approved';
  if (NO_PATTERNS.test(normalized)) return 'rejected';
  return null;
}

/**
 * Extracts a UUID from a RuhChat message containing `[APPROVAL_ID:<uuid>]`.
 */
export function extractApprovalIdFromText(text?: string | null): string | null {
  if (!text) return null;
  const match = text.match(APPROVAL_MARKER_REGEX);
  return match ? match[1] : null;
}

async function postRuhChatDecisionMessage(params: {
  conversationId?: string;
  replyToMessageId?: string | null;
  text: string;
}) {
  try {
    const supabase = getServiceClient();
    const convInfo = await getOrCreateCoFounderProposalsConversation(supabase);
    const targetConvId = params.conversationId || convInfo.conversationId;
    await supabase.from('chat_messages').insert({
      conversation_id: targetConvId,
      sender_id: convInfo.senderId,
      message_type: 'text',
      text_content: params.text,
      reply_to_id: params.replyToMessageId || null,
    });
    await supabase
      .from('chat_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', targetConvId);
  } catch (err) {
    console.warn('[RuhChatApproval] Failed to post confirmation message:', err);
  }
}

export interface ProcessRuhChatApprovalInput {
  approvalId: string;
  decision: ApprovalReplyDecision;
  reviewerId: string;
  reviewerRole: string;
  conversationId?: string;
  replyToMessageId?: string | null;
  reason?: string;
}

export interface ProcessRuhChatApprovalResult {
  success: boolean;
  approvalId: string;
  status?: string;
  message: string;
  execution?: any;
  error?: string;
}

/**
 * Atomically transitions an AI Co-Founder / OpenJarvis approval from RuhChat,
 * executes the staged live mutation if approved, and posts the outcome in RuhChat.
 */
export async function processRuhChatApprovalDecision(
  input: ProcessRuhChatApprovalInput
): Promise<ProcessRuhChatApprovalResult> {
  const supabase = getServiceClient();

  const { data: approvalRow, error: fetchErr } = await supabase
    .from('co_founder_approvals')
    .select('id, action_type, action_payload, scope_description, status')
    .eq('id', input.approvalId)
    .maybeSingle();

  if (fetchErr || !approvalRow) {
    return {
      success: false,
      approvalId: input.approvalId,
      message: 'Approval request not found.',
      error: 'Approval request not found',
    };
  }

  if (input.decision === 'rollback') {
    const rbRes = await rollbackApprovedBusinessAction({
      approvalId: input.approvalId,
      userId: input.reviewerId,
      reason: input.reason,
    });
    if (rbRes.success) {
      const rbMsg = `↩️ **লাইভ পরিবর্তন রোলব্যাক করা হয়েছে!** (\`${approvalRow.action_type}\`)\n${rbRes.summary}`;
      await postRuhChatDecisionMessage({
        conversationId: input.conversationId,
        replyToMessageId: input.replyToMessageId,
        text: rbMsg,
      });
      return {
        success: true,
        approvalId: input.approvalId,
        status: 'revoked',
        message: rbMsg,
        execution: rbRes,
      };
    }
    const rbFailMsg = `⚠️ **রোলব্যাক করা যায়নি:** ${rbRes.error || rbRes.summary}`;
    await postRuhChatDecisionMessage({
      conversationId: input.conversationId,
      replyToMessageId: input.replyToMessageId,
      text: rbFailMsg,
    });
    return {
      success: false,
      approvalId: input.approvalId,
      status: approvalRow.status,
      message: rbFailMsg,
      error: rbRes.error || rbRes.summary,
    };
  }

  const reviewRes = await reviewApproval({
    approvalId: input.approvalId,
    decision: input.decision,
    reviewedBy: input.reviewerId,
    reviewerRole: input.reviewerRole,
    rejectionReason: input.reason,
  });

  if (!reviewRes.success) {
    const errText = reviewRes.error || 'Approval transition failed';
    await postRuhChatDecisionMessage({
      conversationId: input.conversationId,
      replyToMessageId: input.replyToMessageId,
      text: `⚠️ **অ্যাপ্রুভাল আপডেট করা যায়নি:** ${errText}`,
    });
    return {
      success: false,
      approvalId: input.approvalId,
      status: reviewRes.status,
      message: errText,
      error: errText,
    };
  }

  if (input.decision === 'rejected') {
    const cancelMsg = `❌ **প্রস্তাবটি ক্যানসেল করা হয়েছে।** (\`${approvalRow.action_type}\`)\nকোনো পরিবর্তন লাইভ করা হয়নি।`;
    await postRuhChatDecisionMessage({
      conversationId: input.conversationId,
      replyToMessageId: input.replyToMessageId,
      text: cancelMsg,
    });
    return {
      success: true,
      approvalId: input.approvalId,
      status: 'rejected',
      message: cancelMsg,
    };
  }

  const userScopes = await getUserScopes(input.reviewerId);
  const execRes = await executeApprovedBusinessAction({
    actionType: approvalRow.action_type,
    actionPayload: (approvalRow.action_payload as Record<string, any>) || {},
    approvalId: input.approvalId,
    userId: input.reviewerId,
    userScopes,
    idempotencyKey: `ruhchat_${input.approvalId}`,
  });

  if (execRes.success) {
    const okMsg = `✅ **অ্যাপ্রুভড ও লাইভ করা হয়েছে!** (\`${approvalRow.action_type}\`)\n${execRes.voiceSummary}`;
    await postRuhChatDecisionMessage({
      conversationId: input.conversationId,
      replyToMessageId: input.replyToMessageId,
      text: okMsg,
    });
    return {
      success: true,
      approvalId: input.approvalId,
      status: 'executed',
      message: okMsg,
      execution: execRes,
    };
  }

  const failMsg = `⚠️ **অ্যাপ্রুভাল গৃহীত হয়েছে, কিন্তু লাইভ এক্সিকিউশনে সমস্যা হয়েছে:** ${execRes.error || execRes.voiceSummary}`;
  await postRuhChatDecisionMessage({
    conversationId: input.conversationId,
    replyToMessageId: input.replyToMessageId,
    text: failMsg,
  });
  return {
    success: false,
    approvalId: input.approvalId,
    status: 'failed',
    message: failMsg,
    execution: execRes,
    error: execRes.error,
  };
}

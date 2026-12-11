import 'server-only';

import { GoogleGenerativeAI } from '@google/generative-ai';
import { getServiceClient } from '@/lib/supabase/service';
import { resolveEffectiveApiKey } from '@/lib/ai/keys';
import { chatWithOpenJarvis } from '@/lib/openjarvis/client';
import { executeMultiWorkerPlan } from './workers';
import {
  createApprovalRequest,
  createRecommendation,
  type RecommendationCategory,
  type RiskLevel,
} from './approvals';
import { validateActionPayloadSanity } from './security';
import {
  FOUNDER_BUSINESS_CHARTER_PROMPT,
  evaluateBusinessHealthSnapshot,
  evaluateCommercialProposal,
  formatBusinessHealthForPrompt,
  type BusinessHealthSnapshot,
  type BusinessViabilityAssessment,
} from './business-governance';

export const COFOUNDER_PROPOSALS_GROUP_NAME =
  '👑 AI Co-Founder & OpenJarvis Proposals';

export const APPROVAL_MARKER_REGEX = /\[APPROVAL_ID:([0-9a-f-]{36})\]/i;

export interface ProposedLiveAction {
  actionType: string;
  actionPayload: Record<string, any>;
  scopeDescription: string;
  riskLevel?: RiskLevel;
  targetEntity?: string;
}

export interface DispatchProposalInput {
  approvalId: string;
  recommendationId?: string;
  title: string;
  summary: string;
  workerInsights?: string;
  openJarvisInsights?: string;
  draftDetails?: string;
  businessAssessment?: string;
  proposedAction: ProposedLiveAction;
}

export interface DispatchProposalResult {
  success: boolean;
  conversationId?: string;
  messageId?: string;
  notifiedUsersCount: number;
  error?: string;
}

export interface RunAutonomousCouncilInput {
  goal: string;
  domain?: RecommendationCategory;
  timeframe?: string;
  autoStageProposal?: boolean;
  proposedAction?: ProposedLiveAction;
  requestedBy?: string;
  forceOverrideLossGuard?: boolean;
  draftBlog?: {
    title: string;
    slug?: string;
    content: string;
    excerpt?: string;
    meta_title?: string;
    meta_description?: string;
    seo_keywords?: string[];
    category?: string;
  };
  draftPromotion?: {
    name: string;
    discount_type: 'percentage' | 'fixed';
    discount_value: number;
    start_date?: string;
    end_date?: string;
    applicable_to?: string;
  };
}

export interface AutonomousCouncilResult {
  success: boolean;
  goal: string;
  workersConsulted: string[];
  workersSummary: string;
  openJarvisStatus: 'online' | 'offline_fallback';
  openJarvisResponse: string;
  consensusSummary: string;
  stagedDrafts: Record<string, any>;
  approvalId?: string;
  recommendationId?: string;
  ruhChatNotification?: DispatchProposalResult;
  businessReadinessMode?: string;
  viabilityAssessment?: BusinessViabilityAssessment;
}

async function resolveAdminActors(
  supabase: ReturnType<typeof getServiceClient>
) {
  const { data: admins } = await supabase
    .from('users')
    .select('id, role, full_name, email')
    .in('role', ['super_admin', 'admin', 'manager'])
    .eq('account_status', 'active')
    .order('created_at', { ascending: true });

  const list = admins || [];
  const primary =
    list.find((u: any) => u.role === 'super_admin') ||
    list.find((u: any) => u.role === 'admin') ||
    list[0];

  return {
    admins: list,
    senderId: primary?.id || '00000000-0000-0000-0000-000000000000',
  };
}

/**
 * Ensures the dedicated RuhChat channel for AI Co-Founder + OpenJarvis
 * autonomous proposals exists and includes all active founders/admins.
 */
export async function getOrCreateCoFounderProposalsConversation(
  client?: ReturnType<typeof getServiceClient>
): Promise<{ conversationId: string; senderId: string; adminIds: string[] }> {
  const supabase = client || getServiceClient();
  const { admins, senderId } = await resolveAdminActors(supabase);
  const adminIds = admins.map((a: any) => a.id as string);

  const { data: existing } = await supabase
    .from('chat_conversations')
    .select('id')
    .eq('group_name', COFOUNDER_PROPOSALS_GROUP_NAME)
    .is('deleted_at', null)
    .limit(1)
    .maybeSingle();

  let conversationId = existing?.id as string | undefined;

  if (!conversationId) {
    const { data: created, error } = await supabase
      .from('chat_conversations')
      .insert({
        type: 'group',
        group_name: COFOUNDER_PROPOSALS_GROUP_NAME,
        group_topic:
          'Autonomous research, drafts, SEO, banners, offers & campaign proposals from AI Co-Founder, 16 AI Workers & OpenJarvis awaiting Founder Yes/No approval.',
        created_by: senderId,
      })
      .select('id')
      .single();

    if (error || !created?.id) {
      throw new Error(
        `Failed to create RuhChat proposals channel: ${error?.message}`
      );
    }
    conversationId = created.id;

    await supabase.from('chat_messages').insert({
      conversation_id: conversationId,
      sender_id: senderId,
      message_type: 'system',
      system_action: 'group_created',
      text_content:
        '👑 **AI Co-Founder & OpenJarvis Autonomous Proposals** চ্যানেল চালু হয়েছে। লাইভ সাইটে কোনো পরিবর্তন করার আগে এখান থেকেই Yes / No অনুমোদন চাওয়া হবে।',
    });
  }

  if (admins.length > 0 && conversationId) {
    const memberRows = admins.map((u: any) => ({
      conversation_id: conversationId,
      user_id: u.id,
      is_admin: ['super_admin', 'admin'].includes(u.role),
    }));
    await supabase
      .from('chat_conversation_members')
      .upsert(memberRows, { onConflict: 'conversation_id,user_id' });
  }

  return {
    conversationId: conversationId!,
    senderId,
    adminIds,
  };
}

/**
 * Posts an interactive Yes/No approval request in RuhChat + Notifications + Push.
 */
export async function dispatchRuhChatApprovalProposal(
  input: DispatchProposalInput
): Promise<DispatchProposalResult> {
  try {
    const supabase = getServiceClient();
    const { conversationId, senderId, adminIds } =
      await getOrCreateCoFounderProposalsConversation(supabase);

    const marker = `[APPROVAL_ID:${input.approvalId}]`;
    const { data: existingMsg } = await supabase
      .from('chat_messages')
      .select('id')
      .eq('conversation_id', conversationId)
      .ilike('text_content', `%${marker}%`)
      .limit(1)
      .maybeSingle();

    if (existingMsg?.id) {
      return {
        success: true,
        conversationId,
        messageId: existingMsg.id,
        notifiedUsersCount: 0,
      };
    }

    const riskBadge = (
      input.proposedAction.riskLevel || 'medium'
    ).toUpperCase();
    const lines = [
      `👑 **নতুন অটোনোমাস প্রস্তাব: ${input.title}**`,
      '',
      input.summary.trim(),
    ];

    if (input.workerInsights) {
      lines.push(
        '',
        `**🤖 AI Workers বিশ্লেষণ:** ${input.workerInsights.trim()}`
      );
    }
    if (input.openJarvisInsights) {
      lines.push(
        '',
        `**🧠 OpenJarvis মতামত:** ${input.openJarvisInsights.trim()}`
      );
    }
    if (input.draftDetails) {
      lines.push(
        '',
        `**📝 প্রস্তুতকৃত ড্রাফট/পরিবর্তন:** ${input.draftDetails.trim()}`
      );
    }
    if (input.businessAssessment) {
      lines.push(
        '',
        `**📊 বিজনেস ও ইউনিট ইকোনমিক্স যাচাই:** ${input.businessAssessment.trim()}`
      );
    }

    lines.push(
      '',
      `**Action:** \`${input.proposedAction.actionType}\` (${riskBadge})`,
      `**প্রভাব:** ${input.proposedAction.scopeDescription}`,
      '',
      `👉 **এটা কি লাইভ করবো? নিচের Yes / No বাটনে ক্লিক করুন অথবা এখানেই "Yes" বা "No" লিখে রিপ্লাই দিন।**`,
      `[APPROVAL_ID:${input.approvalId}]`
    );

    const markdownContent = lines.join('\n');

    const { data: msg, error: msgErr } = await supabase
      .from('chat_messages')
      .insert({
        conversation_id: conversationId,
        sender_id: senderId,
        message_type: 'text',
        text_content: markdownContent,
      })
      .select('id')
      .single();

    if (msgErr || !msg) {
      throw new Error(
        `Failed to insert RuhChat proposal message: ${msgErr?.message}`
      );
    }

    await supabase
      .from('chat_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', conversationId);

    // Insert in-app notifications & dispatch mobile/FCM push directly
    let notifiedUsersCount = 0;
    if (adminIds.length > 0) {
      const notifRows = adminIds.map((uid) => ({
        user_id: uid,
        title: `[AI Co-Founder & Jarvis] ${input.title}`,
        message: `${input.proposedAction.scopeDescription} — লাইভ করব? (Yes / No)`,
        category: 'UPDATES',
        type: 'approval',
        link: '/admin/chat',
        reference_type: 'co_founder_approval',
        reference_id: input.approvalId,
        idempotency_key: `ruhchat_approval_${input.approvalId}_${uid}`,
      }));
      await supabase.from('notifications').insert(notifRows);
      notifiedUsersCount = adminIds.length;

      try {
        const { getTokensForUsers, sendFcmToTokens } =
          await import('@/lib/fcm-admin');
        const tokens = await getTokensForUsers(adminIds);
        if (tokens.length > 0) {
          const preview = `${input.title}: ${input.proposedAction.scopeDescription} (Yes / No)`;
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
          if (expoTokens.length > 0) {
            fetch('https://exp.host/--/api/v2/push/send', {
              method: 'POST',
              headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(
                expoTokens.map((token) => ({
                  to: token,
                  sound: 'default',
                  priority: 'high',
                  title: '👑 AI Co-Founder Approval Needed',
                  body: preview.slice(0, 140),
                  channelId: 'chat_messages',
                  data: {
                    conversationId,
                    approvalId: input.approvalId,
                    type: 'co_founder_approval',
                  },
                }))
              ),
            }).catch(() => {});
          }
          if (fcmTokens.length > 0) {
            sendFcmToTokens(fcmTokens, {
              title: '👑 AI Co-Founder Approval Needed',
              body: preview.slice(0, 140),
              data: {
                conversationId,
                approvalId: input.approvalId,
                category: 'UPDATES',
              },
            }).catch(() => {});
          }
        }
      } catch (pushErr) {
        console.warn('[AutonomousCouncil] Push notification skipped:', pushErr);
      }
    }

    return {
      success: true,
      conversationId,
      messageId: msg.id,
      notifiedUsersCount,
    };
  } catch (err: any) {
    console.error('[AutonomousCouncil] RuhChat dispatch error:', err);
    return {
      success: false,
      notifiedUsersCount: 0,
      error: err?.message || 'Failed to dispatch RuhChat approval',
    };
  }
}

/**
 * Stages safe non-live drafts (blog/promotion), creates a recommendation +
 * pending approval, and sends the interactive notification to RuhChat.
 */
export async function stageDraftAndProposeApproval(params: {
  title: string;
  category: RecommendationCategory;
  fact: string;
  interpretation: string;
  recommendation: string;
  proposedAction: ProposedLiveAction;
  workerInsights?: string;
  openJarvisInsights?: string;
  requestedBy?: string;
  forceOverrideLossGuard?: boolean;
  businessSnapshot?: BusinessHealthSnapshot;
  draftBlog?: RunAutonomousCouncilInput['draftBlog'];
  draftPromotion?: RunAutonomousCouncilInput['draftPromotion'];
}): Promise<{
  success: boolean;
  approvalId?: string;
  recommendationId?: string;
  stagedDrafts: Record<string, any>;
  ruhChatNotification?: DispatchProposalResult;
  viabilityAssessment?: BusinessViabilityAssessment;
  error?: string;
}> {
  const supabase = getServiceClient();
  const stagedDrafts: Record<string, any> = {};
  const effectivePayload = { ...params.proposedAction.actionPayload };

  // Pre-flight Founder Business & Unit Economics Gate (All 8 Business Pillars)
  const commercialActionTypes = new Set([
    'activate_promotion_offer',
    'create_coupon',
    'publish_marketing_campaign',
    'update_homepage_banner',
    'update_website_banners',
    'update_product',
  ]);

  let viabilityAssessment: BusinessViabilityAssessment | undefined;
  if (commercialActionTypes.has(params.proposedAction.actionType)) {
    const rawDiscountVal =
      effectivePayload.discount_value ??
      params.draftPromotion?.discount_value ??
      effectivePayload.discount_percent;
    viabilityAssessment = await evaluateCommercialProposal(
      {
        actionType: params.proposedAction.actionType,
        title: params.title,
        discountType:
          effectivePayload.discount_type ??
          params.draftPromotion?.discount_type,
        discountValue:
          rawDiscountVal !== undefined ? Number(rawDiscountVal) : undefined,
        minOrderAmount:
          effectivePayload.min_order_amount ?? effectivePayload.min_order_value,
        couponCode: effectivePayload.coupon_code ?? effectivePayload.code,
        applicableTo:
          effectivePayload.applicable_to ??
          params.draftPromotion?.applicable_to,
        targetProductIds: effectivePayload.product_id
          ? [String(effectivePayload.product_id)]
          : Array.isArray(effectivePayload.target_product_ids)
            ? effectivePayload.target_product_ids
            : undefined,
        targetProductSlugs: effectivePayload.slug
          ? [String(effectivePayload.slug)]
          : undefined,
        endDate: effectivePayload.end_date ?? params.draftPromotion?.end_date,
        expiresAt: effectivePayload.expires_at,
        usageLimit: effectivePayload.usage_limit,
        bannerText: [effectivePayload.banner_text, effectivePayload.hero_title]
          .filter(Boolean)
          .join(' '),
        proposedPrice:
          effectivePayload.price !== undefined
            ? Number(effectivePayload.price)
            : undefined,
        dailyAdBudgetInr:
          effectivePayload.daily_budget ?? effectivePayload.budget,
        expectedRoas: effectivePayload.expected_roas,
        expectedConversionLiftPercent:
          effectivePayload.expected_conversion_lift_percent,
        isClearance: Boolean(effectivePayload.is_clearance),
        prepaidOnly: Boolean(effectivePayload.prepaid_only),
        forceOverrideLossGuard: Boolean(
          params.forceOverrideLossGuard ||
          effectivePayload.force_override_loss_guard
        ),
      },
      params.businessSnapshot
    );

    if (!viabilityAssessment.approvedForStaging) {
      const blockedRec = await createRecommendation({
        title: `[BLOCKED BY BUSINESS GATE] ${params.title}`,
        category: params.category,
        fact: params.fact,
        interpretation: viabilityAssessment.executiveBriefEn,
        recommendation:
          viabilityAssessment.requiredGuardrails.join(' ') ||
          'Adjust pricing/minimum-order/stock constraints before proposing live activation.',
        confidence: 'high',
        alternatives: viabilityAssessment.recommendedMinOrderAmountInr
          ? [
              {
                title: `Set Minimum Order >= ₹${viabilityAssessment.recommendedMinOrderAmountInr}`,
                description:
                  'Protects >= 20% net contribution margin after COGS, GST, shipping, packaging, and RTO drag.',
                tradeoff:
                  'Higher basket threshold per order, positive net profit.',
              },
            ]
          : [],
        impactAnalysis: {
          expectedBenefit: 'Prevented unprofitable or out-of-stock live offer.',
          potentialDownside: viabilityAssessment.blockingReasons.join(' '),
          financialImpact: viabilityAssessment.executiveBriefEn,
          operationalRisk: 'high',
          isReversible: true,
        },
      });

      return {
        success: false,
        stagedDrafts,
        recommendationId: blockedRec.recommendationId,
        viabilityAssessment,
        error:
          `Business Gate Blocked: ${viabilityAssessment.blockingReasons.join(' ')} ${viabilityAssessment.requiredGuardrails.join(' ')}`.trim(),
      };
    }
  }

  // Safely persist draft blog post (never published until approved)
  if (params.draftBlog?.title && params.draftBlog?.content) {
    const slug =
      params.draftBlog.slug ||
      `${params.draftBlog.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')}-${Date.now().toString().slice(-4)}`;
    const { data: blogRow, error: blogErr } = await supabase
      .from('blog_posts')
      .insert({
        title: params.draftBlog.title,
        slug,
        content: params.draftBlog.content,
        excerpt: params.draftBlog.excerpt || null,
        meta_title: params.draftBlog.meta_title || null,
        meta_description: params.draftBlog.meta_description || null,
        seo_keywords: params.draftBlog.seo_keywords || [],
        category: params.draftBlog.category || 'Jewellery Guide',
        status: 'draft',
        is_published: false,
      })
      .select('id, title, slug, status')
      .single();

    if (!blogErr && blogRow) {
      stagedDrafts.draftBlog = blogRow;
      if (params.proposedAction.actionType === 'publish_blog_post') {
        effectivePayload.blog_id = blogRow.id;
        effectivePayload.slug = blogRow.slug;
      }
    }
  }

  // Safely persist inactive promotion draft (never active until approved)
  if (params.draftPromotion?.name && params.draftPromotion?.discount_value) {
    const { data: promoRow, error: promoErr } = await supabase
      .from('promotions')
      .insert({
        name: params.draftPromotion.name,
        discount_type: params.draftPromotion.discount_type || 'percentage',
        discount_value: params.draftPromotion.discount_value,
        start_date: params.draftPromotion.start_date || null,
        end_date: params.draftPromotion.end_date || null,
        active: false,
        applicable_to: params.draftPromotion.applicable_to || 'all',
      })
      .select('id, name, discount_type, discount_value, active')
      .single();

    if (!promoErr && promoRow) {
      stagedDrafts.draftPromotion = promoRow;
      if (params.proposedAction.actionType === 'activate_promotion_offer') {
        effectivePayload.promotion_id = promoRow.id;
      }
    }
  }

  const sanity = validateActionPayloadSanity(
    params.proposedAction.actionType,
    effectivePayload
  );
  if (!sanity.valid) {
    return {
      success: false,
      stagedDrafts,
      error: sanity.error,
    };
  }

  const riskOrder: Record<RiskLevel, number> = {
    low: 1,
    medium: 2,
    high: 3,
    critical: 4,
  };
  const requestedRisk: RiskLevel = params.proposedAction.riskLevel || 'medium';
  const gatedRisk: RiskLevel = viabilityAssessment
    ? riskOrder[viabilityAssessment.recommendedRiskLevel] >
      riskOrder[requestedRisk]
      ? viabilityAssessment.recommendedRiskLevel
      : requestedRisk
    : requestedRisk;

  const recRes = await createRecommendation({
    title: params.title,
    category: params.category,
    fact: params.fact,
    interpretation: params.interpretation,
    recommendation: params.recommendation,
    confidence: 'high',
    alternatives: [],
    impactAnalysis: {
      expectedBenefit: viabilityAssessment
        ? `${params.recommendation} | Target KPI: ${viabilityAssessment.targetKpi}`
        : params.recommendation,
      potentialDownside: viabilityAssessment
        ? [
            ...viabilityAssessment.cautions,
            ...viabilityAssessment.requiredGuardrails,
            `Rollback Trigger: ${viabilityAssessment.rollbackTrigger}`,
          ]
            .filter(Boolean)
            .join(' | ') ||
          'Gated behind explicit Founder Yes/No approval in RuhChat.'
        : 'Gated behind explicit Founder Yes/No approval in RuhChat.',
      financialImpact: viabilityAssessment?.executiveBriefEn,
      operationalRisk:
        gatedRisk === 'high' || gatedRisk === 'critical' ? 'high' : 'medium',
      isReversible: true,
    },
    suggestedAction: {
      actionType: params.proposedAction.actionType,
      targetEntity: params.proposedAction.targetEntity || 'ruhvi_storefront',
      payload: effectivePayload,
      requiredScope: 'admin',
      scopeDescription: params.proposedAction.scopeDescription,
    },
  });

  const appRes = await createApprovalRequest({
    recommendationId: recRes.recommendationId,
    actionType: params.proposedAction.actionType,
    actionPayload: effectivePayload,
    scopeDescription: params.proposedAction.scopeDescription,
    riskLevel: gatedRisk,
    requestedBy: params.requestedBy,
    expirationHours: 48,
  });

  if (!appRes.success || !appRes.approvalId) {
    return {
      success: false,
      stagedDrafts,
      recommendationId: recRes.recommendationId,
      viabilityAssessment,
      error: appRes.error || 'Failed to create approval request',
    };
  }

  const draftSummaryParts: string[] = [];
  if (stagedDrafts.draftBlog) {
    draftSummaryParts.push(
      `Blog draft "${stagedDrafts.draftBlog.title}" (status: draft)`
    );
  }
  if (stagedDrafts.draftPromotion) {
    draftSummaryParts.push(
      `Offer draft "${stagedDrafts.draftPromotion.name}" (inactive until Yes)`
    );
  }
  if (draftSummaryParts.length === 0) {
    draftSummaryParts.push(
      `Staged payload ready for \`${params.proposedAction.actionType}\``
    );
  }

  const businessAssessmentText = viabilityAssessment
    ? [
        viabilityAssessment.executiveBriefBn,
        `• **Target KPI:** ${viabilityAssessment.targetKpi}`,
        `• **Rollback Trigger:** ${viabilityAssessment.rollbackTrigger}`,
        ...(viabilityAssessment.requiredGuardrails.length > 0
          ? [
              `• **Guardrails:** ${viabilityAssessment.requiredGuardrails.join(' | ')}`,
            ]
          : []),
      ].join('\n')
    : undefined;

  const ruhChatNotification = await dispatchRuhChatApprovalProposal({
    approvalId: appRes.approvalId,
    recommendationId: recRes.recommendationId,
    title: params.title,
    summary: params.recommendation,
    workerInsights: params.workerInsights,
    openJarvisInsights: params.openJarvisInsights,
    draftDetails: draftSummaryParts.join(' | '),
    businessAssessment: businessAssessmentText,
    proposedAction: {
      ...params.proposedAction,
      riskLevel: gatedRisk,
      actionPayload: effectivePayload,
    },
  });

  return {
    success: true,
    approvalId: appRes.approvalId,
    recommendationId: recRes.recommendationId,
    stagedDrafts,
    ruhChatNotification,
    viabilityAssessment,
  };
}

/**
 * Parses a structured JSON block emitted by LLM deliberation if present.
 */
function extractJsonBlock(text: string): Record<string, any> | null {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * Runs a two-way autonomous deliberation between Ruhvi's 16 AI Workers,
 * OpenJarvis (personal laptop AI + Ruhvi MCP), and the Executive AI Co-Founder,
 * stages drafts cleanly, and optionally sends the RuhChat Yes/No approval request.
 */
export async function runAutonomousCouncil(
  input: RunAutonomousCouncilInput
): Promise<AutonomousCouncilResult> {
  const goal = input.goal.trim();
  const domain = input.domain || 'BUSINESS';

  // 1. Gather Ruhvi internal AI Worker analysis + Live 360° Business Health Snapshot
  const supabase = getServiceClient();
  let workersConsulted: string[] = [];
  let workersSummary = 'No specialist workers completed.';
  let liveContextNote = '';

  const [
    workerPlanRes,
    businessHealthRes,
    topProductsRes,
    pendingApprovalsRes,
  ] = await Promise.allSettled([
    executeMultiWorkerPlan(goal, {
      timeframe: input.timeframe || '30d',
    }),
    evaluateBusinessHealthSnapshot(),
    supabase
      .from('products')
      .select(
        'id, name, slug, price, mrp, cost_price, stock_quantity, seo_metadata'
      )
      .neq('status', 'hidden')
      .order('created_at', { ascending: false })
      .limit(8),
    supabase
      .from('co_founder_approvals')
      .select('id, action_type, scope_description, status')
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(5),
  ]);

  const businessHealth =
    businessHealthRes.status === 'fulfilled'
      ? businessHealthRes.value
      : undefined;

  if (workerPlanRes.status === 'fulfilled') {
    const workerPlan = workerPlanRes.value;
    workersConsulted = Array.from(
      new Set((workerPlan.stepsExecuted || []).map((s) => s.workerId))
    );
    workersSummary = workerPlan.executiveSummary || workerPlan.summaryForVoice;
  } else {
    workersSummary = `Workers fallback note: ${workerPlanRes.reason?.message || 'unavailable'}`;
  }

  const productSnapshot =
    topProductsRes.status === 'fulfilled'
      ? (topProductsRes.value.data || []).map((p: any) => {
          const price = Number(p.price) || 0;
          const costPrice =
            Number(p.cost_price) > 0 ? Number(p.cost_price) : null;
          const estMarginPct =
            price > 0
              ? Math.round(
                  ((price - (costPrice ?? price * 0.38)) / price) * 100
                )
              : null;
          return {
            id: p.id,
            slug: p.slug,
            name: p.name,
            price,
            costPrice,
            estMarginPct,
            stock: p.stock_quantity,
            hasSeoMeta: Boolean(p.seo_metadata?.meta_title),
          };
        })
      : [];
  const pendingList =
    pendingApprovalsRes.status === 'fulfilled'
      ? pendingApprovalsRes.value.data || []
      : [];
  const healthBlock = businessHealth
    ? `\n${formatBusinessHealthForPrompt(businessHealth)}`
    : '';
  if (productSnapshot.length > 0 || pendingList.length > 0 || healthBlock) {
    liveContextNote = `${healthBlock}\nLive Catalog Sample (use real slugs/IDs & check stock/margin before proposing offers/SEO): ${JSON.stringify(productSnapshot)}\nAlready Pending Approvals (do not duplicate): ${JSON.stringify(pendingList)}`;
  }

  // 2. Deliberate with OpenJarvis across the Cloudflare Tunnel bridge
  let openJarvisStatus: 'online' | 'offline_fallback' = 'online';
  let openJarvisResponse = '';
  try {
    const ojPrompt = [
      `You are OpenJarvis, deliberating jointly as a Business Co-Founder with Ruhvi Jewels' AI Co-Founder & 16 AI Workers.`,
      `Founder/System Goal: "${goal}"`,
      '',
      FOUNDER_BUSINESS_CHARTER_PROMPT,
      '',
      `AI Workers Internal Findings (${workersConsulted.join(', ') || 'general'}):`,
      workersSummary.slice(0, 2000),
      liveContextNote,
      '',
      `INSTRUCTIONS (STRICT BUSINESS GOVERNANCE):`,
      `1. Cross-check all 8 Business Pillars above (Unit Economics/Net Profit after 3% GST + COGS + ₹85 shipping + ₹120 pkg + 2% PG + RTO drag, Cash Flow, Stock Readiness/14-day artisan lead time, Ops/RTO capacity, LTV/Privé, Brand luxury <=25% cap, GST/Policy accuracy, Opportunity Cost).`,
      `2. If the store Readiness Mode is "fix_operations_first" or "protect_inventory", do NOT propose a blanket discount—recommend fixing the operational/stock bottleneck or targeting overstock/bundles first.`,
      `3. Never propose an offer/coupon without min_order_amount, end_date/expires_at, and verifying no overlapping active offer exists.`,
      `4. Reply with a concise joint business recommendation in Bengali + English (explicitly stating profit/margin impact & opportunity cost), AND if a concrete site action should be staged for Founder approval, include a small \`\`\`json block with {"actionType": "...", "scopeDescription": "...", "riskLevel": "low|medium|high", "businessRationale": "...", "targetKpi": "...", "rollbackTrigger": "...", "actionPayload": {...}} using supported action types (update_homepage_banner, publish_blog_post, activate_promotion_offer [include coupon_code, min_order_amount, end_date], update_seo_metadata, publish_marketing_campaign, create_coupon, execute_action_plan).`,
    ].join('\n');

    const ojRes = await chatWithOpenJarvis({
      messages: [{ role: 'user', content: ojPrompt }],
      agent: 'orchestrator',
      model: 'gemini-3.5-flash-lite',
      maxTokens: 1400,
    });
    openJarvisResponse = ojRes.content;
  } catch (ojErr: any) {
    openJarvisStatus = 'offline_fallback';
    openJarvisResponse = `OpenJarvis unreachable (${ojErr?.message || 'offline'}); proceeding with Co-Founder + AI Workers consensus.`;
  }

  // 3. Co-Founder final consensus synthesis
  let consensusSummary = `${workersSummary}\n\nOpenJarvis Input: ${openJarvisResponse.slice(0, 600)}`;
  let synthesizedAction: ProposedLiveAction | undefined = input.proposedAction;

  if (!synthesizedAction) {
    const parsedFromOj = extractJsonBlock(openJarvisResponse);
    if (
      parsedFromOj?.actionType &&
      parsedFromOj?.actionPayload &&
      parsedFromOj?.scopeDescription
    ) {
      synthesizedAction = {
        actionType: String(parsedFromOj.actionType),
        actionPayload: parsedFromOj.actionPayload,
        scopeDescription: String(parsedFromOj.scopeDescription),
        riskLevel: parsedFromOj.riskLevel || 'medium',
      };
    }
  }

  try {
    const geminiKey =
      resolveEffectiveApiKey('gemini').apiKey || process.env.GEMINI_API_KEY;
    if (geminiKey) {
      const genAI = new GoogleGenerativeAI(geminiKey);
      const model = genAI.getGenerativeModel({
        model: 'gemini-3.5-flash-lite',
      });
      const synthPrompt = `You are the Executive AI Co-Founder of Ruhvi Jewels.
Synthesize the internal AI Workers report, live Business Health/Unit Economics, and OpenJarvis's input into ONE crisp Bengali (বাংলা) executive consensus summary (3-5 lines) explaining:
1. Why this decision makes business & profit sense (margin, stock, RTO/ops, brand positioning).
2. What both agreed works best and what KPI/rollback guard protects the business.

Goal: ${goal}
Business Health: ${businessHealth?.readinessSummary || 'Check live KPIs'}
AI Workers: ${workersSummary.slice(0, 1500)}
OpenJarvis: ${openJarvisResponse.slice(0, 1500)}`;
      const synthRes = await model.generateContent(synthPrompt);
      const synthText = synthRes.response.text()?.trim();
      if (synthText) {
        consensusSummary = synthText;
      }
    }
  } catch {
    // Keep structured fallback summary cleanly
  }

  // 4. Optionally stage draft & send Yes/No notification in RuhChat (gated by Business Viability Engine)
  let stagedDrafts: Record<string, any> = {};
  let approvalId: string | undefined;
  let recommendationId: string | undefined;
  let ruhChatNotification: DispatchProposalResult | undefined;
  let viabilityAssessment: BusinessViabilityAssessment | undefined;

  if (input.autoStageProposal && synthesizedAction) {
    const staged = await stageDraftAndProposeApproval({
      title: goal.slice(0, 90),
      category: domain,
      fact: workersSummary.slice(0, 600),
      interpretation: openJarvisResponse.slice(0, 600),
      recommendation: consensusSummary,
      proposedAction: synthesizedAction,
      workerInsights: workersSummary.slice(0, 350),
      openJarvisInsights: openJarvisResponse.slice(0, 350),
      requestedBy: input.requestedBy,
      forceOverrideLossGuard: input.forceOverrideLossGuard,
      businessSnapshot: businessHealth,
      draftBlog: input.draftBlog,
      draftPromotion: input.draftPromotion,
    });
    stagedDrafts = staged.stagedDrafts;
    approvalId = staged.approvalId;
    recommendationId = staged.recommendationId;
    ruhChatNotification = staged.ruhChatNotification;
    viabilityAssessment = staged.viabilityAssessment;
    if (!staged.success && staged.error) {
      consensusSummary = `${consensusSummary}\n\n⛔ **Business Gate Alert:** ${staged.error}`;
    }
  }

  return {
    success: true,
    goal,
    workersConsulted,
    workersSummary,
    openJarvisStatus,
    openJarvisResponse,
    consensusSummary,
    stagedDrafts,
    approvalId,
    recommendationId,
    ruhChatNotification,
    businessReadinessMode: businessHealth?.readinessMode,
    viabilityAssessment,
  };
}

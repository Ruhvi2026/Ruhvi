import 'server-only';

import { getServiceClient } from '@/lib/supabase/service';
import { chatWithOpenJarvis } from '@/lib/openjarvis/client';
import { getOpenJarvisConfig } from '@/lib/openjarvis/client';

export interface DailyHealthSnapshot {
  checkedAt: string;
  website: {
    url: string;
    ok: boolean;
    status: number | null;
    latencyMs: number | null;
    error?: string;
  };
  abandonedCarts24h: {
    distinctCarts: number;
    remindersSentToday: number;
  };
  orders7d: {
    total: number;
    cod: number;
    prepaid: number;
    rtoOrReturned: number;
    cancelled: number;
    paymentFailed: number;
    rtoRatePct: number | null;
  };
  proactiveSignals: Array<{
    severity: string;
    title: string;
    recommendedAction?: string;
  }>;
  triggers: string[];
}

export interface DailyUltronCouncilResult {
  ran: boolean;
  mode: 'autonomous_council' | 'direct_ultron_fallback' | 'skipped';
  reason?: string;
  snapshot: DailyHealthSnapshot;
  openJarvisStatus?: 'online' | 'offline_fallback' | 'skipped';
  approvalId?: string;
  summary?: string;
  durationMs: number;
}

const DEFAULT_SITE_URL = 'https://ruhvi.in';
const WEBSITE_PROBE_TIMEOUT_MS = 8_000;
const PROPOSALS_GROUP_NAME = '👑 AI Co-Founder & OpenJarvis Proposals';

async function checkWebsiteHealth(
  url: string
): Promise<DailyHealthSnapshot['website']> {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(WEBSITE_PROBE_TIMEOUT_MS),
      headers: { 'User-Agent': 'Ruhvi-Daily-Analyst-Cron/1.0' },
    });
    return {
      url,
      ok: res.ok,
      status: res.status,
      latencyMs: Date.now() - start,
    };
  } catch (err: any) {
    return {
      url,
      ok: false,
      status: null,
      latencyMs: Date.now() - start,
      error: err?.message || 'Website probe failed',
    };
  }
}

export async function collectDailyBusinessHealthSnapshot(params: {
  remindersSentToday?: number;
  proactiveSignals?: Array<{
    severity: string;
    title: string;
    recommendedAction?: string;
  }>;
  supabaseClient?: ReturnType<typeof getServiceClient>;
  siteUrl?: string;
}): Promise<DailyHealthSnapshot> {
  const supabase = params.supabaseClient || getServiceClient();
  const siteUrl = (
    params.siteUrl ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    DEFAULT_SITE_URL
  ).replace(/\/+$/, '');
  const now = Date.now();
  const since24h = new Date(now - 24 * 60 * 60 * 1000).toISOString();
  const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [website, cartsRes, ordersRes] = await Promise.all([
    checkWebsiteHealth(siteUrl),
    supabase
      .from('carts')
      .select('id, user_id, updated_at')
      .gte('updated_at', since24h)
      .limit(200),
    supabase
      .from('orders')
      .select('id, user_id, status, payment_method, payment_status, created_at')
      .gte('created_at', since7d)
      .limit(500),
  ]);

  const orders7dRows = Array.isArray(ordersRes?.data) ? ordersRes.data : [];
  const recentOrderUsers24h = new Set<string>();
  let cod = 0;
  let prepaid = 0;
  let rtoOrReturned = 0;
  let cancelled = 0;
  let paymentFailed = 0;

  for (const row of orders7dRows as any[]) {
    const createdAt = row.created_at ? new Date(row.created_at).getTime() : 0;
    if (row.user_id && createdAt >= now - 24 * 60 * 60 * 1000) {
      recentOrderUsers24h.add(String(row.user_id));
    }
    const method = String(row.payment_method || '').toLowerCase();
    if (method.includes('cod') || method.includes('cash')) cod++;
    else if (method) prepaid++;

    const status = String(row.status || '').toLowerCase();
    if (status.includes('rto') || status.includes('return')) rtoOrReturned++;
    if (status.includes('cancel')) cancelled++;

    const payStatus = String(row.payment_status || '').toLowerCase();
    if (payStatus === 'failed' || payStatus === 'payment_failed') {
      paymentFailed++;
    }
  }

  const cartRows = Array.isArray(cartsRes?.data) ? cartsRes.data : [];
  const unconvertedCartIds = new Set<string>();
  for (const c of cartRows as any[]) {
    if (!c.user_id || !recentOrderUsers24h.has(String(c.user_id))) {
      unconvertedCartIds.add(String(c.id));
    }
  }

  const totalOrders = orders7dRows.length;
  const rtoRatePct =
    totalOrders > 0
      ? Math.round((rtoOrReturned / totalOrders) * 1000) / 10
      : null;

  const proactiveSignals = params.proactiveSignals || [];
  const triggers: string[] = [];

  if (!website.ok) {
    triggers.push('website_health_issue');
  } else if (website.latencyMs !== null && website.latencyMs > 4000) {
    triggers.push('website_slow_response');
  }
  if (unconvertedCartIds.size >= 3) {
    triggers.push('abandoned_cart_spike');
  }
  if (totalOrders >= 5 && rtoRatePct !== null && rtoRatePct >= 20) {
    triggers.push('rto_spike');
  }
  if (paymentFailed >= 3) {
    triggers.push('payment_failure_spike');
  }
  if (
    proactiveSignals.some(
      (s) => s.severity === 'critical' || s.severity === 'high'
    )
  ) {
    triggers.push('high_severity_signal');
  }

  return {
    checkedAt: new Date().toISOString(),
    website,
    abandonedCarts24h: {
      distinctCarts: unconvertedCartIds.size,
      remindersSentToday: params.remindersSentToday || 0,
    },
    orders7d: {
      total: totalOrders,
      cod,
      prepaid,
      rtoOrReturned,
      cancelled,
      paymentFailed,
      rtoRatePct,
    },
    proactiveSignals: proactiveSignals.slice(0, 8),
    triggers,
  };
}

function buildDailyCouncilGoal(snapshot: DailyHealthSnapshot): string {
  const topSignals = snapshot.proactiveSignals
    .filter((s) => s.severity === 'critical' || s.severity === 'high')
    .slice(0, 3)
    .map((s) => `${s.title} (${s.recommendedAction || 'investigate'})`)
    .join('; ');

  return [
    'Daily Business Analyst Checkup & Strategy Research for Ruhvi Jewels (ruhvi.in):',
    `Website Health: ${snapshot.website.ok ? 'OK' : 'ISSUE'} (HTTP ${snapshot.website.status ?? 'err'}, ${snapshot.website.latencyMs ?? '?'}ms${snapshot.website.error ? `, ${snapshot.website.error}` : ''}).`,
    `Abandoned Carts (24h unconverted): ${snapshot.abandonedCarts24h.distinctCarts} (reminders sent today: ${snapshot.abandonedCarts24h.remindersSentToday}).`,
    `Orders (7d): total=${snapshot.orders7d.total}, COD=${snapshot.orders7d.cod}, Prepaid=${snapshot.orders7d.prepaid}, RTO/Returned=${snapshot.orders7d.rtoOrReturned} (${snapshot.orders7d.rtoRatePct ?? 'n/a'}%), Cancelled=${snapshot.orders7d.cancelled}, FailedPayments=${snapshot.orders7d.paymentFailed}.`,
    `Detected Triggers: ${snapshot.triggers.length > 0 ? snapshot.triggers.join(', ') : 'none (routine daily health review)'}.`,
    topSignals ? `Priority Signals: ${topSignals}.` : '',
    'Analyze root causes like a data analyst using business logic, research the highest-ROI fix (protecting margin, COD/RTO health, and luxury brand positioning), and suggest ONE best action for Founder Yes/No approval in RuhChat. Never auto-modify live data.',
  ]
    .filter(Boolean)
    .join(' ');
}

async function postBriefToProposalsChannel(
  supabase: ReturnType<typeof getServiceClient>,
  title: string,
  body: string
): Promise<void> {
  try {
    const { data: admins } = await supabase
      .from('users')
      .select('id, role')
      .in('role', ['super_admin', 'admin', 'manager'])
      .eq('account_status', 'active')
      .order('created_at', { ascending: true });

    const list = admins || [];
    if (list.length === 0) return;

    const senderId =
      list.find((u: any) => u.role === 'super_admin')?.id ||
      list.find((u: any) => u.role === 'admin')?.id ||
      list[0].id;

    let { data: convo } = await supabase
      .from('chat_conversations')
      .select('id')
      .eq('group_name', PROPOSALS_GROUP_NAME)
      .is('deleted_at', null)
      .limit(1)
      .maybeSingle();

    if (!convo?.id) {
      const created = await supabase
        .from('chat_conversations')
        .insert({
          type: 'group',
          group_name: PROPOSALS_GROUP_NAME,
          group_topic:
            'Autonomous research, drafts, SEO, banners, offers & campaign proposals awaiting Founder Yes/No approval.',
          created_by: senderId,
        })
        .select('id')
        .single();
      convo = created.data;
    }

    if (!convo?.id) return;

    await supabase.from('chat_messages').insert({
      conversation_id: convo.id,
      sender_id: senderId,
      message_type: 'text',
      text_content: `📊 **${title}**\n\n${body}\n\n_Reply or approve inside the Co-Founder portal before any live change is applied._`,
    });
  } catch (err: any) {
    console.warn(
      '[daily-ultron-council] RuhChat briefing fallback skipped:',
      err?.message
    );
  }
}

export async function runDailyUltronCouncil(params: {
  remindersSentToday?: number;
  proactiveSignals?: Array<{
    severity: string;
    title: string;
    recommendedAction?: string;
  }>;
}): Promise<DailyUltronCouncilResult> {
  const start = Date.now();
  const supabase = getServiceClient();

  const snapshot = await collectDailyBusinessHealthSnapshot({
    remindersSentToday: params.remindersSentToday,
    proactiveSignals: params.proactiveSignals,
    supabaseClient: supabase,
  });

  const cfg = getOpenJarvisConfig();
  if (!cfg.baseUrl || !cfg.apiKey) {
    return {
      ran: false,
      mode: 'skipped',
      reason:
        'OpenUltron credentials (OPENJARVIS_URL / OPENJARVIS_API_KEY) not configured',
      snapshot,
      openJarvisStatus: 'skipped',
      durationMs: Date.now() - start,
    };
  }

  const goal = buildDailyCouncilGoal(snapshot);
  const domain =
    snapshot.triggers.includes('rto_spike') ||
    snapshot.triggers.includes('website_health_issue') ||
    snapshot.triggers.includes('payment_failure_spike')
      ? 'OPERATIONS'
      : 'BUSINESS';

  // Primary path: full Autonomous Council deliberation + RuhChat Yes/No approval card.
  try {
    const { runAutonomousCouncil } =
      await import('@/lib/ai/co-founder/autonomous-council');
    const councilRes = await runAutonomousCouncil({
      goal,
      domain,
      timeframe: '7d',
      autoStageProposal: snapshot.triggers.length > 0,
    });
    return {
      ran: true,
      mode: 'autonomous_council',
      snapshot,
      openJarvisStatus: councilRes.openJarvisStatus,
      approvalId: councilRes.approvalId,
      summary: councilRes.consensusSummary?.slice(0, 600),
      durationMs: Date.now() - start,
    };
  } catch (councilErr: any) {
    console.warn(
      '[daily-ultron-council] Full Autonomous Council unavailable, falling back to direct OpenUltron call:',
      councilErr?.message
    );
  }

  // Fallback path: call OpenUltron directly (wakes lazy-proxy on demand; sleeps after 5 min idle).
  try {
    const ojRes = await chatWithOpenJarvis({
      agent: 'orchestrator',
      model: 'gemini-3.5-flash-lite',
      maxTokens: 900,
      messages: [
        {
          role: 'system',
          content:
            'You are OpenUltron, Ruhvi Jewels (ruhvi.in) Business Analyst & Growth Scout. Respond concisely in Bengali + English with: (1) Root-cause analysis, (2) Best researched recommendation protecting net profit & brand trust, (3) Suggested action awaiting Founder Yes/No approval. Never invent metrics.',
        },
        { role: 'user', content: goal },
      ],
    });

    if (snapshot.triggers.length > 0 && ojRes.content) {
      await postBriefToProposalsChannel(
        supabase,
        `Daily Health & OpenUltron Review (${snapshot.triggers.join(', ')})`,
        ojRes.content
      );
    }

    return {
      ran: true,
      mode: 'direct_ultron_fallback',
      snapshot,
      openJarvisStatus: 'online',
      summary: ojRes.content.slice(0, 600),
      durationMs: Date.now() - start,
    };
  } catch (ojErr: any) {
    return {
      ran: false,
      mode: 'direct_ultron_fallback',
      reason: ojErr?.message || 'OpenUltron unreachable',
      snapshot,
      openJarvisStatus: 'offline_fallback',
      durationMs: Date.now() - start,
    };
  }
}

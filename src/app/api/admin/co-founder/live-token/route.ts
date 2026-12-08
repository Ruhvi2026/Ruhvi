import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import {
  getCoFounderSystemPrompt,
  CO_FOUNDER_TOOL_DECLARATIONS,
} from '@/lib/ai/co-founder/brain';
import { formatGeminiFunctionDeclarations } from '@/lib/ai/co-founder/orchestrator';
import {
  enforceCoFounderRateLimit,
  createRateLimitHeaders,
} from '@/lib/ai/co-founder/rate-limiter';
import { resolveEffectiveApiKey } from '@/lib/ai/keys';
import { getHealthyCredentials, getCredentialKey } from '@/lib/ai/credentials';
import { DEFAULT_GEMINI_LIVE_MODEL } from '@/lib/livekit/gemini-live';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_VOICES = new Set(['Aoede', 'Kore', 'Puck', 'Charon', 'Fenrir']);
const EPHEMERAL_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

function normalizeLiveModelName(requestedModel?: string): string {
  const trimmed = requestedModel?.trim();
  if (trimmed && /live|native-audio/i.test(trimmed)) {
    return trimmed.startsWith('models/') ? trimmed : `models/${trimmed}`;
  }
  const envModel = process.env.GEMINI_LIVE_MODEL?.trim();
  if (envModel) {
    return envModel.startsWith('models/') ? envModel : `models/${envModel}`;
  }
  return DEFAULT_GEMINI_LIVE_MODEL;
}

async function resolveGeminiLiveServerKey(): Promise<string> {
  const envLive = process.env.GEMINI_LIVE_API_KEY?.trim();
  if (envLive) return envLive;

  try {
    const healthy = await getHealthyCredentials('gemini');
    if (healthy.length > 0 && healthy[0].id) {
      const dbKey = await getCredentialKey(healthy[0].id);
      if (dbKey) {
        return dbKey;
      }
    }
  } catch {
    // Fall back to standard key lookup below when DB credentials are unavailable.
  }

  return (
    resolveEffectiveApiKey('gemini', null).apiKey ||
    process.env.GEMINI_API_KEY?.trim() ||
    ''
  );
}

/**
 * Mints a short-lived Google Gemini Ephemeral Token so the browser can open
 * a direct low-latency WebSocket to Gemini Multimodal Live API without ever
 * exposing the permanent server API key.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdmin();
    if (!auth.ok || !auth.uid) {
      return NextResponse.json(
        { error: auth.error || 'Unauthorized' },
        { status: auth.status || 401 }
      );
    }

    const rateLimitCheck = enforceCoFounderRateLimit(auth.uid, {
      tier: 'voice',
      role: auth.role || 'founder',
    });
    if (!rateLimitCheck.success) {
      return rateLimitCheck.response!;
    }
    const rateHeaders = createRateLimitHeaders(rateLimitCheck.result);

    const apiKey = await resolveGeminiLiveServerKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Gemini Live API key is not configured on the server.' },
        { status: 503, headers: rateHeaders }
      );
    }

    const body = await req.json().catch(() => ({}));
    const language =
      typeof body?.language === 'string' ? body.language : 'en-IN';
    const voiceStyle =
      body?.voiceStyle === 'spoken_bengali' ||
      body?.voiceStyle === 'banglish' ||
      body?.voiceStyle === 'standard'
        ? body.voiceStyle
        : 'spoken_bengali';
    const voiceName = ALLOWED_VOICES.has(body?.voiceName)
      ? (body.voiceName as string)
      : 'Aoede';
    const model = normalizeLiveModelName(
      typeof body?.model === 'string' ? body.model : undefined
    );

    const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(
      Date.now() + 2 * 60 * 1000
    ).toISOString();

    const tokenResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/auth_tokens?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uses: 1,
          expireTime,
          newSessionExpireTime,
        }),
      }
    );

    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData?.name) {
      const msg =
        tokenData?.error?.message ||
        `Failed to mint Gemini Live ephemeral token (${tokenResp.status})`;
      return NextResponse.json(
        { error: msg },
        { status: 502, headers: rateHeaders }
      );
    }

    const systemPrompt = await getCoFounderSystemPrompt({
      userId: auth.uid,
      userRole: auth.role || 'super_admin',
      adminName: 'Founder',
      channel: 'voice',
      language,
      voiceStyle,
    });

    const formattedTools = formatGeminiFunctionDeclarations(
      CO_FOUNDER_TOOL_DECLARATIONS
    );

    return NextResponse.json(
      {
        ok: true,
        ephemeralToken: tokenData.name,
        wsUrl: `${EPHEMERAL_WS_BASE}?access_token=${encodeURIComponent(tokenData.name)}`,
        model,
        voiceName,
        systemPrompt,
        tools: [{ functionDeclarations: formattedTools }],
        expiresAt: expireTime,
      },
      { headers: rateHeaders }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to initialize Gemini Live session';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

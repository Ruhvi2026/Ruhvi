import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/require-admin';
import {
  enforceCoFounderRateLimit,
  createRateLimitHeaders,
} from '@/lib/ai/co-founder/rate-limiter';
import {
  chatWithOpenJarvis,
  type OpenJarvisChatMessage,
} from '@/lib/openjarvis/client';
import {
  FOUNDER_BUSINESS_CHARTER_PROMPT,
  evaluateBusinessHealthSnapshot,
  formatBusinessHealthForPrompt,
} from '@/lib/ai/co-founder/business-governance';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Ruhvi-authenticated server-to-server proxy to the Founder's OpenJarvis node.
 * Translates Ruhvi Firebase/Supabase/2FA admin auth into Cloudflare Service Auth
 * + OpenJarvis Bearer authentication on the backend.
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
      tier: 'chat',
      role: auth.role || 'founder',
    });
    if (!rateLimitCheck.success) {
      return rateLimitCheck.response!;
    }
    const rateHeaders = createRateLimitHeaders(rateLimitCheck.result);

    const body = await req.json().catch(() => ({}));
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const messages: OpenJarvisChatMessage[] = rawMessages
      .filter(
        (m: any) =>
          m &&
          typeof m.content === 'string' &&
          m.content.trim().length > 0 &&
          (m.role === 'user' || m.role === 'assistant' || m.role === 'system')
      )
      .map((m: any) => ({
        role: m.role,
        content: m.content.trim(),
      }));

    if (messages.length === 0) {
      return NextResponse.json(
        { error: 'At least one non-empty message is required.' },
        { status: 400, headers: rateHeaders }
      );
    }

    const hasCharter = messages.some(
      (m) =>
        m.role === 'system' &&
        m.content.includes(
          'RUHVI FOUNDER & EMPLOYEE BUSINESS OPERATING CHARTER'
        )
    );

    let enrichedMessages = messages;
    if (!hasCharter) {
      let liveHealthText = '';
      try {
        const snapshot = await Promise.race([
          evaluateBusinessHealthSnapshot(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
        ]);
        if (snapshot) {
          liveHealthText = `\n\n${formatBusinessHealthForPrompt(snapshot)}`;
        }
      } catch {
        // Non-blocking fallback when offline or in unit tests
      }

      enrichedMessages = [
        {
          role: 'system',
          content: `You are OpenJarvis, acting as a disciplined Business Co-Founder for Ruhvi Jewels (ruhvi.in).\n\n${FOUNDER_BUSINESS_CHARTER_PROMPT}${liveHealthText}`,
        },
        ...messages,
      ];
    }

    const result = await chatWithOpenJarvis({
      messages: enrichedMessages,
      model: typeof body?.model === 'string' ? body.model : 'gemini-3.5-flash',
      agent: typeof body?.agent === 'string' ? body.agent : undefined,
      temperature:
        typeof body?.temperature === 'number' ? body.temperature : undefined,
      maxTokens:
        typeof body?.maxTokens === 'number' ? body.maxTokens : undefined,
    });

    return NextResponse.json(
      {
        ok: true,
        ...result,
      },
      { headers: rateHeaders }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'OpenJarvis request failed';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

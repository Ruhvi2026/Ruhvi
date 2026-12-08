jest.mock('server-only', () => ({}));

import { NextRequest } from 'next/server';
import { POST } from '../route';
import { requireAdmin } from '@/lib/auth/require-admin';
import { enforceCoFounderRateLimit } from '@/lib/ai/co-founder/rate-limiter';

jest.mock('@/lib/auth/require-admin', () => ({
  requireAdmin: jest.fn(),
}));

jest.mock('@/lib/ai/co-founder/brain', () => ({
  getCoFounderSystemPrompt: jest.fn(
    async () => 'Voice system prompt for Ruhvi Co-Founder'
  ),
  CO_FOUNDER_TOOL_DECLARATIONS: [
    {
      name: 'get_accounts_summary',
      description: 'Get summary',
      parameters: { type: 'OBJECT', properties: {} },
    },
  ],
}));

jest.mock('@/lib/ai/co-founder/orchestrator', () => ({
  formatGeminiFunctionDeclarations: jest.fn((decls) => decls),
}));

jest.mock('@/lib/ai/co-founder/rate-limiter', () => ({
  enforceCoFounderRateLimit: jest.fn(() => ({
    success: true,
    result: { allowed: true, retryAfterSeconds: 0, remaining: 9, limit: 10 },
  })),
  createRateLimitHeaders: jest.fn(() => ({
    'X-RateLimit-Remaining': '9',
  })),
}));

jest.mock('@/lib/ai/credentials', () => ({
  getHealthyCredentials: jest.fn(async () => []),
  getCredentialKey: jest.fn(async () => ''),
}));

jest.mock('@/lib/ai/keys', () => ({
  resolveEffectiveApiKey: jest.fn(() => ({ apiKey: '' })),
}));

describe('POST /api/admin/co-founder/live-token', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('rejects unauthenticated requests with 401', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 401,
      error: 'Unauthorized',
    });

    const req = new NextRequest(
      'http://localhost/api/admin/co-founder/live-token',
      {
        method: 'POST',
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it('returns 503 when no Gemini API key is configured', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: true,
      uid: 'admin-1',
      role: 'super_admin',
    });
    delete process.env.GEMINI_LIVE_API_KEY;
    delete process.env.GEMINI_API_KEY;

    const req = new NextRequest(
      'http://localhost/api/admin/co-founder/live-token',
      {
        method: 'POST',
        body: JSON.stringify({ language: 'bn-IN' }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(503);
  });

  it('mints ephemeral token and returns wsUrl without leaking master key', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: true,
      uid: 'admin-1',
      role: 'super_admin',
    });
    process.env.GEMINI_LIVE_API_KEY = 'AIza_SUPER_SECRET_MASTER_KEY';

    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ name: 'auth_tokens/ephemeral_abc_123' }),
    }) as any;

    const req = new NextRequest(
      'http://localhost/api/admin/co-founder/live-token',
      {
        method: 'POST',
        body: JSON.stringify({
          language: 'bn-IN',
          voiceStyle: 'spoken_bengali',
        }),
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.ephemeralToken).toBe('auth_tokens/ephemeral_abc_123');
    expect(data.wsUrl).toContain('BidiGenerateContentConstrained');
    expect(data.wsUrl).toContain(
      'access_token=auth_tokens%2Fephemeral_abc_123'
    );
    expect(data.model).toBe('models/gemini-3.1-flash-live-preview');
    expect(data.tools[0].functionDeclarations).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain('AIza_SUPER_SECRET_MASTER_KEY');
    expect(enforceCoFounderRateLimit).toHaveBeenCalled();
  });

  it('returns 502 if Google auth_tokens endpoint rejects the request', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: true,
      uid: 'admin-1',
      role: 'super_admin',
    });
    process.env.GEMINI_LIVE_API_KEY = 'AIza_TEST';

    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ error: { message: 'API key restricted' } }),
    }) as any;

    const req = new NextRequest(
      'http://localhost/api/admin/co-founder/live-token',
      {
        method: 'POST',
      }
    );
    const res = await POST(req);
    expect(res.status).toBe(502);
    const data = await res.json();
    expect(data.error).toContain('API key restricted');
  });
});

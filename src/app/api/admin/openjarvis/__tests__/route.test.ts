jest.mock('server-only', () => ({}));

import { NextRequest } from 'next/server';
import { GET as healthGET } from '../health/route';
import { POST as chatPOST } from '../chat/route';
import { requireAdmin } from '@/lib/auth/require-admin';
import {
  checkOpenJarvisHealth,
  chatWithOpenJarvis,
} from '@/lib/openjarvis/client';

jest.mock('@/lib/auth/require-admin', () => ({
  requireAdmin: jest.fn(),
}));

jest.mock('@/lib/ai/co-founder/rate-limiter', () => ({
  enforceCoFounderRateLimit: jest.fn(() => ({
    success: true,
    result: { allowed: true, retryAfterSeconds: 0, remaining: 9, limit: 10 },
  })),
  createRateLimitHeaders: jest.fn(() => ({})),
}));

jest.mock('@/lib/openjarvis/client', () => ({
  checkOpenJarvisHealth: jest.fn(),
  chatWithOpenJarvis: jest.fn(),
}));

describe('/api/admin/openjarvis routes (Ruhvi DB Auth)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects unauthenticated health checks with 401', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 401,
      error: 'Unauthorized',
    });
    const res = await healthGET();
    expect(res.status).toBe(401);
  });

  it('returns 200 health when authenticated admin and node is online', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: true,
      uid: 'founder-1',
      role: 'super_admin',
    });
    (checkOpenJarvisHealth as jest.Mock).mockResolvedValueOnce({
      online: true,
      url: 'https://jarvis.ruhvi.in',
      status: 'ok',
    });

    const res = await healthGET();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.online).toBe(true);
  });

  it('forwards authenticated admin chat request to OpenJarvis', async () => {
    (requireAdmin as jest.Mock).mockResolvedValueOnce({
      ok: true,
      uid: 'founder-1',
      role: 'super_admin',
    });
    (chatWithOpenJarvis as jest.Mock).mockResolvedValueOnce({
      content: 'OpenJarvis response',
      model: 'gemini-3.5-flash',
    });

    const req = new NextRequest('http://localhost/api/admin/openjarvis/chat', {
      method: 'POST',
      body: JSON.stringify({
        agent: 'orchestrator',
        messages: [{ role: 'user', content: 'Hello Jarvis' }],
      }),
    });

    const res = await chatPOST(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.content).toBe('OpenJarvis response');
  });
});

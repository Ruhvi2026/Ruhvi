jest.mock('server-only', () => ({}));

import {
  buildOpenJarvisHeaders,
  checkOpenJarvisHealth,
  chatWithOpenJarvis,
  getOpenJarvisConfig,
} from '../client';

describe('OpenJarvis Server-to-Server Client', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      OPENJARVIS_URL: 'https://jarvis.ruhvi.in/',
      OPENJARVIS_API_KEY: 'oj_sk_test_123',
      COFOUNDER_DATA_API_CLIENT_ID: 'cf_id_123',
      COFOUNDER_DATA_API_CLIENT_SECRET: 'cf_sec_456',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('normalizes trailing slash and builds both Cloudflare Access and Bearer headers', () => {
    const cfg = getOpenJarvisConfig();
    expect(cfg.baseUrl).toBe('https://jarvis.ruhvi.in');

    const headers = buildOpenJarvisHeaders(cfg, {
      'Content-Type': 'application/json',
    });
    expect(headers.Authorization).toBe('Bearer oj_sk_test_123');
    expect(headers['CF-Access-Client-Id']).toBe('cf_id_123');
    expect(headers['CF-Access-Client-Secret']).toBe('cf_sec_456');
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('detects Cloudflare Access redirect as access_denied', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: false,
      status: 302,
      headers: {
        get: (h: string) =>
          h.toLowerCase() === 'location'
            ? 'https://floral-recipe-5dfd.cloudflareaccess.com/cdn-cgi/access/login'
            : null,
      },
    }) as any;

    const health = await checkOpenJarvisHealth();
    expect(health.online).toBe(false);
    expect(health.status).toBe('access_denied');
  });

  it('returns online status and models when OpenJarvis responds 200', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ status: 'ok' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({ data: [{ id: 'gemini-3.5-flash' }] }),
      }) as any;

    const health = await checkOpenJarvisHealth();
    expect(health.online).toBe(true);
    expect(health.models).toEqual(['gemini-3.5-flash']);
  });

  it('forwards chat completion payload and returns assistant content', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({
        model: 'gemini-3.5-flash',
        choices: [{ message: { content: 'Order audit complete.' } }],
        usage: { total_tokens: 42 },
      }),
    }) as any;

    const res = await chatWithOpenJarvis({
      messages: [{ role: 'user', content: 'Check tasks' }],
      agent: 'orchestrator',
    });
    expect(res.content).toBe('Order audit complete.');
    expect(res.model).toBe('gemini-3.5-flash');
  });
});

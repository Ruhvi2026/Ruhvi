jest.mock('server-only', () => ({}));

const mockChatWithOpenJarvis = jest.fn();
jest.mock('@/lib/openjarvis/client', () => ({
  getOpenJarvisConfig: jest.fn(() => ({
    baseUrl: 'https://ultron.ruhvi.in',
    apiKey: 'oj_test_key',
    cfClientId: '',
    cfClientSecret: '',
  })),
  chatWithOpenJarvis: (...args: any[]) => mockChatWithOpenJarvis(...args),
}));

const mockGetServiceClient = jest.fn();
jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => mockGetServiceClient(),
}));

import {
  collectDailyBusinessHealthSnapshot,
  runDailyUltronCouncil,
} from '../daily-ultron-council';

function makeSupabaseMock(opts: {
  carts?: any[];
  orders?: any[];
  admins?: any[];
  existingConvo?: { id: string } | null;
}) {
  const insertedMessages: any[] = [];
  const client = {
    from(table: string) {
      const chain: any = {
        select: () => chain,
        gte: () => chain,
        eq: () => chain,
        in: () => chain,
        is: () => chain,
        order: () => chain,
        limit: () => {
          if (table === 'carts') {
            return Promise.resolve({ data: opts.carts || [], error: null });
          }
          if (table === 'orders') {
            return Promise.resolve({ data: opts.orders || [], error: null });
          }
          return chain;
        },
        maybeSingle: () =>
          Promise.resolve({ data: opts.existingConvo ?? null, error: null }),
        single: () =>
          Promise.resolve({ data: { id: 'convo-new' }, error: null }),
        insert: (row: any) => {
          if (table === 'chat_messages') {
            insertedMessages.push(row);
            return Promise.resolve({ data: row, error: null });
          }
          return chain;
        },
        then: (resolve: any) => {
          if (table === 'users') {
            return resolve({ data: opts.admins || [], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return chain;
    },
    _insertedMessages: insertedMessages,
  };
  return client;
}

describe('daily-ultron-council', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
    }) as any;
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('detects abandoned_cart_spike, rto_spike, and payment_failure_spike from real rows', async () => {
    const nowIso = new Date().toISOString();
    const sb = makeSupabaseMock({
      carts: [
        { id: 'c1', user_id: 'u1', updated_at: nowIso },
        { id: 'c2', user_id: 'u2', updated_at: nowIso },
        { id: 'c3', user_id: 'u3', updated_at: nowIso },
        { id: 'c4', user_id: 'u4', updated_at: nowIso }, // converted below
      ],
      orders: [
        {
          id: 'o1',
          user_id: 'u4',
          status: 'delivered',
          payment_method: 'prepaid',
          payment_status: 'paid',
          created_at: nowIso,
        },
        {
          id: 'o2',
          user_id: 'u5',
          status: 'rto_delivered',
          payment_method: 'cod',
          payment_status: 'failed',
          created_at: nowIso,
        },
        {
          id: 'o3',
          user_id: 'u6',
          status: 'returned',
          payment_method: 'cod',
          payment_status: 'failed',
          created_at: nowIso,
        },
        {
          id: 'o4',
          user_id: 'u7',
          status: 'confirmed',
          payment_method: 'cod',
          payment_status: 'pending',
          created_at: nowIso,
        },
        {
          id: 'o5',
          user_id: 'u8',
          status: 'cancelled',
          payment_method: 'prepaid',
          payment_status: 'failed',
          created_at: nowIso,
        },
      ],
    });

    const snap = await collectDailyBusinessHealthSnapshot({
      remindersSentToday: 2,
      supabaseClient: sb as any,
      siteUrl: 'https://ruhvi.in',
    });

    expect(snap.website.ok).toBe(true);
    expect(snap.abandonedCarts24h).toEqual({
      distinctCarts: 3,
      remindersSentToday: 2,
    });
    expect(snap.orders7d.total).toBe(5);
    expect(snap.orders7d.rtoOrReturned).toBe(2);
    expect(snap.orders7d.rtoRatePct).toBe(40);
    expect(snap.orders7d.paymentFailed).toBe(3);
    expect(snap.triggers).toEqual(
      expect.arrayContaining([
        'abandoned_cart_spike',
        'rto_spike',
        'payment_failure_spike',
      ])
    );
  });

  it('falls back cleanly to direct OpenUltron call and posts RuhChat brief when triggers exist', async () => {
    const nowIso = new Date().toISOString();
    const sb = makeSupabaseMock({
      carts: [
        { id: 'c1', user_id: 'u1', updated_at: nowIso },
        { id: 'c2', user_id: 'u2', updated_at: nowIso },
        { id: 'c3', user_id: 'u3', updated_at: nowIso },
      ],
      orders: [],
      admins: [{ id: 'admin-1', role: 'super_admin' }],
      existingConvo: { id: 'convo-1' },
    });
    mockGetServiceClient.mockReturnValue(sb);
    mockChatWithOpenJarvis.mockResolvedValueOnce({
      content:
        'Root cause: checkout friction. Suggested action: offer WhatsApp assist.',
      model: 'gemini-3.5-flash-lite',
    });

    const res = await runDailyUltronCouncil({ remindersSentToday: 1 });

    expect(res.ran).toBe(true);
    expect(res.mode).toBe('direct_ultron_fallback');
    expect(res.openJarvisStatus).toBe('online');
    expect(mockChatWithOpenJarvis).toHaveBeenCalledTimes(1);
    expect(sb._insertedMessages).toHaveLength(1);
    expect(sb._insertedMessages[0].conversation_id).toBe('convo-1');
    expect(sb._insertedMessages[0].text_content).toContain('checkout friction');
  });
});

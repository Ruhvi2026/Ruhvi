jest.mock('server-only', () => ({}));

const mockState: Record<string, any[]> = {
  co_founder_approvals: [],
  promotions: [],
  coupons: [],
  store_settings: [],
  settings: [],
  products: [],
  blog_posts: [],
};

function createChain(table: string) {
  const filters: Array<(row: any) => boolean> = [];
  let mode: 'select' | 'insert' | 'update' | 'upsert' = 'select';
  let payload: any = null;

  const applyFilters = (rows: any[]) =>
    rows.filter((r) => filters.every((fn) => fn(r)));

  const execute = async (singleMode?: 'single' | 'maybeSingle') => {
    const tableRows = mockState[table] || [];

    if (mode === 'insert') {
      const inserted = {
        id: payload.id || `${table}_${tableRows.length + 1}`,
        ...payload,
      };
      tableRows.push(inserted);
      return { data: singleMode ? inserted : [inserted], error: null };
    }

    if (mode === 'upsert') {
      const idx = tableRows.findIndex((r) => r.key === payload.key);
      if (idx >= 0) {
        tableRows[idx] = { ...tableRows[idx], ...payload };
        return {
          data: singleMode ? tableRows[idx] : [tableRows[idx]],
          error: null,
        };
      }
      const created = { id: `${table}_${tableRows.length + 1}`, ...payload };
      tableRows.push(created);
      return { data: singleMode ? created : [created], error: null };
    }

    if (mode === 'update') {
      const updated: any[] = [];
      for (let i = 0; i < tableRows.length; i++) {
        if (filters.every((fn) => fn(tableRows[i]))) {
          tableRows[i] = { ...tableRows[i], ...payload };
          updated.push(tableRows[i]);
        }
      }
      if (singleMode === 'single') {
        return updated[0]
          ? { data: updated[0], error: null }
          : { data: null, error: { message: 'Not found' } };
      }
      if (singleMode === 'maybeSingle') {
        return { data: updated[0] || null, error: null };
      }
      return { data: updated, error: null };
    }

    const matched = applyFilters(tableRows);
    if (singleMode === 'single') {
      return matched[0]
        ? { data: matched[0], error: null }
        : { data: null, error: { message: 'Not found' } };
    }
    if (singleMode === 'maybeSingle') {
      return { data: matched[0] || null, error: null };
    }
    return { data: matched, error: null };
  };

  const chain: any = {
    select: () => chain,
    insert: (p: any) => {
      mode = 'insert';
      payload = p;
      return chain;
    },
    update: (p: any) => {
      mode = 'update';
      payload = p;
      return chain;
    },
    upsert: (p: any) => {
      mode = 'upsert';
      payload = p;
      return chain;
    },
    eq: (col: string, val: any) => {
      filters.push((r) => r?.[col] === val);
      return chain;
    },
    gt: (col: string, val: any) => {
      filters.push((r) => String(r?.[col] || '') > String(val));
      return chain;
    },
    single: () => execute('single'),
    maybeSingle: () => execute('maybeSingle'),
    then: (resolve: any, reject: any) => execute().then(resolve, reject),
  };
  return chain;
}

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => createChain(table),
  }),
}));

jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn(async () => {}),
}));

jest.mock('@/lib/ai/co-founder/proactive', () => ({
  acknowledgeSignal: jest.fn(async () => {}),
}));

jest.mock('@/lib/ai/co-founder/action-planner', () => ({
  executeActionPlanToTaskManager: jest.fn(async () => ({})),
}));

jest.mock('@/lib/ai/co-founder/closed-loop', () => ({
  recordActionExecutionResult: jest.fn(async () => {}),
}));

jest.mock('@/lib/ai/co-founder/cache', () => ({
  invalidateCoFounderCacheTag: jest.fn(),
}));

jest.mock('next/cache', () => ({
  revalidatePath: jest.fn(),
  revalidateTag: jest.fn(),
}));

jest.mock('@/lib/redis', () => ({
  cacheDelete: jest.fn(async () => {}),
}));

import {
  executeApprovedBusinessAction,
  rollbackApprovedBusinessAction,
} from '@/lib/ai/co-founder/action-engine';

describe('Action Engine Checkout Coupon Linking & Reversible Rollback', () => {
  beforeEach(() => {
    for (const key of Object.keys(mockState)) {
      mockState[key] = [];
    }
  });

  it('activates promotion + checkout coupon + banner and cleanly rolls back all 3 entities', async () => {
    const approvalId = '11111111-1111-4111-8111-111111111111';
    const promoId = '22222222-2222-4222-8222-222222222222';

    mockState.store_settings.push({
      id: 'global',
      banner_enabled: false,
      banner_text: 'Old announcement',
      banner_color: '#000000',
      banner_link: '/products',
    });
    mockState.promotions.push({
      id: promoId,
      name: 'Akshaya Festive 15',
      discount_type: 'percentage',
      discount_value: 15,
      active: false,
      start_date: null,
      end_date: null,
    });
    mockState.co_founder_approvals.push({
      id: approvalId,
      status: 'approved',
      action_type: 'activate_promotion_offer',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      action_payload: {
        promotion_id: promoId,
        discount_value: 15,
        coupon_code: 'AKSHAYA15',
        min_order_amount: 1499,
        banner_enabled: true,
        banner_text: 'Use AKSHAYA15 for 15% Off!',
      },
    });

    const execRes = await executeApprovedBusinessAction({
      actionType: 'activate_promotion_offer',
      actionPayload: {
        promotion_id: promoId,
        discount_value: 15,
        coupon_code: 'AKSHAYA15',
        min_order_amount: 1499,
        banner_enabled: true,
        banner_text: 'Use AKSHAYA15 for 15% Off!',
      },
      approvalId,
      userId: 'admin_1',
      userScopes: ['offers:write', 'website_management:write', 'coupons:write'],
      idempotencyKey: 'rb_test_promo_1',
    });

    expect(execRes.success).toBe(true);
    expect(mockState.promotions[0].active).toBe(true);
    expect(mockState.coupons).toHaveLength(1);
    expect(mockState.coupons[0].code).toBe('AKSHAYA15');
    expect(mockState.coupons[0].is_active).toBe(true);
    expect(mockState.store_settings[0].banner_enabled).toBe(true);
    expect(mockState.store_settings[0].banner_text).toBe(
      'Use AKSHAYA15 for 15% Off!'
    );

    const savedApproval = mockState.co_founder_approvals[0];
    expect(savedApproval.status).toBe('executed');
    expect(savedApproval.execution_result.rollbackSnapshot).toBeDefined();

    // Now execute 1-click Rollback
    const rbRes = await rollbackApprovedBusinessAction({
      approvalId,
      userId: 'admin_1',
      reason: 'Revert test promo',
    });

    expect(rbRes.success).toBe(true);
    expect(mockState.promotions[0].active).toBe(false);
    expect(mockState.coupons[0].is_active).toBe(false);
    expect(mockState.store_settings[0].banner_enabled).toBe(false);
    expect(mockState.store_settings[0].banner_text).toBe('Old announcement');
    expect(mockState.co_founder_approvals[0].status).toBe('revoked');
  });

  it('snapshots and rolls back product SEO metadata updates', async () => {
    const approvalId = '33333333-3333-4333-8333-333333333333';
    const prodId = '44444444-4444-4444-8444-444444444444';

    mockState.products.push({
      id: prodId,
      name: 'Kundan Choker',
      slug: 'kundan-choker',
      seo_metadata: {
        meta_title: 'Original Choker Title',
        meta_description: 'Original Description',
      },
    });
    mockState.co_founder_approvals.push({
      id: approvalId,
      status: 'approved',
      action_type: 'update_seo_metadata',
      expires_at: new Date(Date.now() + 3600_000).toISOString(),
      action_payload: {
        entity_type: 'product',
        slug: 'kundan-choker',
        meta_title:
          '22K Gold Plated Kundan Choker Necklace — Buy Online | Ruhvi',
        meta_description:
          'Shop anti-tarnish waterproof 22K gold-plated Kundan choker with 6-month warranty.',
        seo_keywords: ['kundan choker', '22k gold plated choker'],
      },
    });

    const execRes = await executeApprovedBusinessAction({
      actionType: 'update_seo_metadata',
      actionPayload: {
        entity_type: 'product',
        slug: 'kundan-choker',
      },
      approvalId,
      userId: 'admin_1',
      userScopes: ['analytics:write'],
      idempotencyKey: 'rb_test_seo_1',
    });

    expect(execRes.success).toBe(true);
    expect(mockState.products[0].seo_metadata.meta_title).toContain(
      '22K Gold Plated Kundan Choker'
    );

    const rbRes = await rollbackApprovedBusinessAction({
      approvalId,
      userId: 'admin_1',
    });

    expect(rbRes.success).toBe(true);
    expect(mockState.products[0].seo_metadata).toEqual({
      meta_title: 'Original Choker Title',
      meta_description: 'Original Description',
    });
    expect(mockState.co_founder_approvals[0].status).toBe('revoked');
  });
});

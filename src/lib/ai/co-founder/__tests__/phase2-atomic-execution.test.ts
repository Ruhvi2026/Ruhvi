jest.mock('server-only', () => ({}));

import { executeApprovedBusinessAction } from '../action-engine';

// Mock Supabase
let testApprovalsTable: any[] = [];
let testCouponsTable: any[] = [];

jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn(async () => {}),
}));

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      if (table === 'co_founder_approvals') {
        return {
          select: () => ({
            eq: (col: string, val: string) => ({
              maybeSingle: () => {
                const found = testApprovalsTable.find((r) => r[col] === val);
                return Promise.resolve({ data: found || null, error: null });
              },
              single: () => {
                const found = testApprovalsTable.find((r) => r[col] === val);
                return Promise.resolve({ data: found || null, error: null });
              },
            }),
          }),
          update: (fields: any) => {
            const filters: Record<string, any> = {};
            const builder: any = {
              eq: (col: string, val: any) => {
                filters[col] = val;
                return builder;
              },
              gt: (col: string, val: any) => {
                filters[`${col}_gt`] = val;
                return builder;
              },
              select: () => builder,
              maybeSingle: () => {
                const match = testApprovalsTable.find((a) => {
                  for (const [k, v] of Object.entries(filters)) {
                    if (k.endsWith('_gt')) {
                      const actualCol = k.replace('_gt', '');
                      if (new Date(a[actualCol]) <= new Date(v)) return false;
                    } else if (a[k] !== v) {
                      return false;
                    }
                  }
                  return true;
                });
                if (match) {
                  Object.assign(match, fields);
                  return Promise.resolve({ data: match, error: null });
                }
                return Promise.resolve({ data: null, error: null });
              },
              then: (resolve: any, reject?: any) => {
                const updated: any[] = [];
                testApprovalsTable.forEach((a) => {
                  let match = true;
                  for (const [k, v] of Object.entries(filters)) {
                    if (k.endsWith('_gt')) {
                      const actualCol = k.replace('_gt', '');
                      if (new Date(a[actualCol]) <= new Date(v)) match = false;
                    } else if (a[k] !== v) {
                      match = false;
                    }
                  }
                  if (match) {
                    Object.assign(a, fields);
                    updated.push(a);
                  }
                });
                return Promise.resolve({ data: updated, error: null }).then(
                  resolve,
                  reject
                );
              },
            };
            return builder;
          },
        };
      }

      if (table === 'coupons') {
        return {
          insert: (data: any) => {
            const row = { id: `cpn_${Date.now()}_${Math.random()}`, ...data };
            testCouponsTable.push(row);
            return {
              select: () => ({
                single: () => Promise.resolve({ data: row, error: null }),
              }),
            };
          },
        };
      }

      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () => Promise.resolve({ data: null, error: null }),
          }),
        }),
      };
    },
  }),
}));

describe('Phase 2 (F-05B): Atomic Approval Execution, Payload Integrity & Idempotency', () => {
  beforeEach(() => {
    testApprovalsTable = [];
    testCouponsTable = [];
    jest.clearAllMocks();
  });

  it('guarantees atomic claim under concurrent execution: only one request mutates state', async () => {
    const approvalId = 'app_concurrent_test_1';
    const futureExpiry = new Date(Date.now() + 3600000).toISOString();

    // Setup approved record in database
    testApprovalsTable.push({
      id: approvalId,
      action_type: 'create_coupon',
      action_payload: {
        code: 'GOLDEN20',
        discount_type: 'percentage',
        discount_value: 20,
      },
      status: 'approved',
      expires_at: futureExpiry,
    });

    // Fire two simultaneous execution requests
    const [res1, res2] = await Promise.all([
      executeApprovedBusinessAction({
        actionType: 'create_coupon',
        approvalId,
        actionPayload: { code: 'GOLDEN20', discount_value: 20 },
        userId: 'founder_admin',
        userScopes: ['coupons:write'],
      }),
      executeApprovedBusinessAction({
        actionType: 'create_coupon',
        approvalId,
        actionPayload: { code: 'GOLDEN20', discount_value: 20 },
        userId: 'founder_admin',
        userScopes: ['coupons:write'],
      }),
    ]);

    // Exactly one should succeed, the other should be rejected
    const successCount = [res1, res2].filter((r) => r.success).length;
    const failedCount = [res1, res2].filter((r) => !r.success).length;

    expect(successCount).toBe(1);
    expect(failedCount).toBe(1);

    // Coupon table should have exactly 1 coupon inserted, not 2!
    expect(testCouponsTable.length).toBe(1);
  });

  it('binds execution strictly to the stored approved payload and rejects tampered caller payload', async () => {
    const approvalId = 'app_tamper_test_1';
    const futureExpiry = new Date(Date.now() + 3600000).toISOString();

    // Owner approved 10% discount
    testApprovalsTable.push({
      id: approvalId,
      action_type: 'create_coupon',
      action_payload: {
        code: 'SAFE10',
        discount_type: 'percentage',
        discount_value: 10,
      },
      status: 'approved',
      expires_at: futureExpiry,
    });

    // Caller attempts to execute with tampered 50% discount
    const res = await executeApprovedBusinessAction({
      actionType: 'create_coupon',
      approvalId,
      actionPayload: { code: 'SAFE10', discount_value: 50 }, // TAMPERED!
      userId: 'founder_admin',
      userScopes: ['coupons:write'],
    });

    // The execution engine must reject the tampered payload, or execute the approved payload (10%), NEVER the tampered 50%!
    if (res.success) {
      expect(testCouponsTable[0].discount_value).toBe(10); // Executed approved value
    } else {
      expect(res.error).toMatch(/mismatch|tampered|payload/i);
      expect(testCouponsTable.length).toBe(0);
    }
  });

  it('safely handles replay execution: already executed approval returns recorded outcome without re-mutating', async () => {
    const approvalId = 'app_replay_test_1';
    const futureExpiry = new Date(Date.now() + 3600000).toISOString();

    testApprovalsTable.push({
      id: approvalId,
      action_type: 'create_coupon',
      action_payload: {
        code: 'REPLAY1',
        discount_type: 'percentage',
        discount_value: 15,
      },
      status: 'executed',
      execution_result: {
        couponId: 'cpn_existing_99',
        code: 'REPLAY1',
        completedAt: new Date().toISOString(),
      },
      expires_at: futureExpiry,
    });

    const res = await executeApprovedBusinessAction({
      actionType: 'create_coupon',
      approvalId,
      actionPayload: { code: 'REPLAY1', discount_value: 15 },
      userId: 'founder_admin',
      userScopes: ['coupons:write'],
    });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/already.*executed/i);
    expect(testCouponsTable.length).toBe(0); // Zero additional mutations
  });
});

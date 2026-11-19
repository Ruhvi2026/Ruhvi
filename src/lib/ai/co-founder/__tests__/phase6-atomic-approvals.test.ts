import {
  createApprovalRequest,
  reviewApproval,
  canonicalizePayload,
  generateApprovalIdempotencyKey,
  type ApprovalRequest,
} from '../approvals';

jest.mock('server-only', () => ({}));

// In-memory test store simulating Supabase table
let testApprovalsTable: any[] = [];

// Mock audit
jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn(async () => {}),
}));

// Mock Supabase
jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      if (table === 'co_founder_approvals') {
        return {
          select: jest.fn(function (this: any) {
            this._filters = this._filters || {};
            return this;
          }),
          eq: jest.fn(function (this: any, col: string, val: any) {
            this._filters = this._filters || {};
            this._filters[col] = val;
            return this;
          }),
          gt: jest.fn(function (this: any, col: string, val: any) {
            this._filters = this._filters || {};
            this._filters[`${col}_gt`] = val;
            return this;
          }),
          order: jest.fn().mockReturnThis(),
          maybeSingle: jest.fn(function (this: any) {
            const row = testApprovalsTable.find((a) => {
              if (this._filters?.id && a.id !== this._filters.id) return false;
              if (
                this._filters?.idempotency_key &&
                a.idempotency_key !== this._filters.idempotency_key
              )
                return false;
              if (this._filters?.status && a.status !== this._filters.status)
                return false;
              if (
                this._filters?.expires_at_gt &&
                new Date(a.expires_at) <= new Date(this._filters.expires_at_gt)
              )
                return false;
              return true;
            });
            return Promise.resolve({
              data: row ? { ...row } : null,
              error: null,
            });
          }),
          insert: jest.fn((row: any) => {
            const inserted = {
              id: `app_${testApprovalsTable.length + 1}`,
              ...row,
              created_at: new Date().toISOString(),
            };
            testApprovalsTable.push(inserted);
            return {
              select: () => ({
                single: () =>
                  Promise.resolve({ data: { ...inserted }, error: null }),
              }),
            };
          }),
          update: jest.fn((fields: any) => {
            const updateFilters: Record<string, any> = {};
            const updateBuilder: any = {
              eq: jest.fn((col: string, val: any) => {
                updateFilters[col] = val;
                return updateBuilder;
              }),
              gt: jest.fn((col: string, val: any) => {
                updateFilters[`${col}_gt`] = val;
                return updateBuilder;
              }),
              select: jest.fn(() => updateBuilder),
              then: jest.fn((resolve: any) => {
                const matched = testApprovalsTable.filter((a) => {
                  for (const [k, v] of Object.entries(updateFilters)) {
                    if (k.endsWith('_gt')) {
                      const prop = k.replace('_gt', '');
                      if (new Date(a[prop]) <= new Date(v)) return false;
                    } else if (a[k] !== v) {
                      return false;
                    }
                  }
                  return true;
                });
                matched.forEach((a) => Object.assign(a, fields));
                return resolve({
                  data: matched.map((m) => ({ ...m })),
                  error: null,
                });
              }),
            };
            return updateBuilder;
          }),
        };
      }
      return {
        select: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue({ data: [], error: null }),
        then: jest.fn((resolve: any) => resolve({ data: [], error: null })),
      };
    }),
  })),
}));

describe('Phase 6: Atomic and Replay-Safe Approval State Transitions (F-05)', () => {
  beforeEach(() => {
    testApprovalsTable = [];
    jest.clearAllMocks();
  });

  describe('1. Canonical Idempotency Key & Sensitive Data Protection', () => {
    it('produces identical idempotency keys regardless of JSON object key ordering', () => {
      const payload1 = {
        coupon_code: 'VALENTINE25',
        discount_percent: 25,
        target_category: 'necklaces',
        details: { max_discount: 5000, min_order: 10000 },
      };
      const payload2 = {
        details: { min_order: 10000, max_discount: 5000 },
        target_category: 'necklaces',
        discount_percent: 25,
        coupon_code: 'VALENTINE25',
      };

      const key1 = generateApprovalIdempotencyKey('create_coupon', payload1);
      const key2 = generateApprovalIdempotencyKey('create_coupon', payload2);

      expect(key1).toBe(key2);
      expect(key1.startsWith('create_coupon:')).toBe(true);
      // Digest must be a 32-char hex hash, NOT raw plaintext JSON
      expect(key1).not.toContain('VALENTINE25');
      expect(key1).not.toContain('necklaces');
    });

    it('reuses existing pending approval when duplicate approval request is submitted', async () => {
      const payload = { product_id: 'prod_99', new_stock: 50 };

      const first = await createApprovalRequest({
        actionType: 'update_inventory_stock',
        actionPayload: payload,
        scopeDescription: 'Restock product 99 by 50 units',
      });
      expect(first.success).toBe(true);

      const second = await createApprovalRequest({
        actionType: 'update_inventory_stock',
        actionPayload: { new_stock: 50, product_id: 'prod_99' }, // different key order
        scopeDescription: 'Restock product 99 by 50 units',
      });
      expect(second.success).toBe(true);
      expect(second.approvalId).toBe(first.approvalId);
      expect(testApprovalsTable.length).toBe(1);
    });
  });

  describe('2. Atomic CAS State Transitions & Concurrent Review Races', () => {
    it('allows only ONE reviewer to succeed when two reviewers race to approve simultaneously', async () => {
      const created = await createApprovalRequest({
        actionType: 'refund_order',
        actionPayload: { order_id: 'ord_101', amount: 12500 },
        scopeDescription: 'Refund order ord_101 ₹12,500',
      });
      const approvalId = created.approvalId!;

      // Simulate simultaneous concurrent reviews
      const [reviewA, reviewB] = await Promise.all([
        reviewApproval({
          approvalId,
          decision: 'approved',
          reviewedBy: 'founder_alice',
          reviewerRole: 'founder',
        }),
        reviewApproval({
          approvalId,
          decision: 'approved',
          reviewedBy: 'founder_bob',
          reviewerRole: 'founder',
        }),
      ]);

      // Exactly one must succeed, and one must fail with a conflict
      const successCount = [reviewA.success, reviewB.success].filter(
        Boolean
      ).length;
      expect(successCount).toBe(1);

      const loser = reviewA.success ? reviewB : reviewA;
      expect(loser.success).toBe(false);
      expect(loser.error).toContain('Conflict');
      expect(loser.error).toContain('already processed');
    });

    it('resolves approve-versus-reject race deterministically with only one winning transition', async () => {
      const created = await createApprovalRequest({
        actionType: 'create_coupon',
        actionPayload: { code: 'SUMMER50', discount: 50 },
        scopeDescription: 'Create 50% coupon',
      });
      const approvalId = created.approvalId!;

      const [approveRes, rejectRes] = await Promise.all([
        reviewApproval({
          approvalId,
          decision: 'approved',
          reviewedBy: 'founder_alice',
          reviewerRole: 'admin',
        }),
        reviewApproval({
          approvalId,
          decision: 'rejected',
          reviewedBy: 'founder_bob',
          reviewerRole: 'admin',
          rejectionReason: 'Discount is too high',
        }),
      ]);

      const successCount = [approveRes.success, rejectRes.success].filter(
        Boolean
      ).length;
      expect(successCount).toBe(1);

      const winningStatus = approveRes.success ? 'approved' : 'rejected';
      const stored = testApprovalsTable.find((a) => a.id === approvalId);
      expect(stored.status).toBe(winningStatus);
    });
  });

  describe('3. Expiration & Authorization Safeguards', () => {
    it('rejects approval transition for an expired approval request and transitions status to expired', async () => {
      // Create an already-expired approval record
      const pastDate = new Date(Date.now() - 3600000).toISOString();
      testApprovalsTable.push({
        id: 'app_expired_1',
        action_type: 'update_price',
        action_payload: { price: 999 },
        status: 'pending',
        expires_at: pastDate,
        idempotency_key: 'update_price:abc',
        created_at: new Date(Date.now() - 7200000).toISOString(),
      });

      const res = await reviewApproval({
        approvalId: 'app_expired_1',
        decision: 'approved',
        reviewedBy: 'founder',
        reviewerRole: 'super_admin',
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('expired');
      expect(res.error).toContain('expired and cannot be processed');

      const record = testApprovalsTable.find((a) => a.id === 'app_expired_1');
      expect(record.status).toBe('expired');
    });

    it('denies approval transition if reviewer has an unauthorized role', async () => {
      const created = await createApprovalRequest({
        actionType: 'refund_order',
        actionPayload: { order_id: 'ord_202' },
        scopeDescription: 'Refund ord_202',
      });

      const res = await reviewApproval({
        approvalId: created.approvalId!,
        decision: 'approved',
        reviewedBy: 'intern_user',
        reviewerRole: 'viewer', // Unauthorized role
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain('Unauthorized');
      expect(res.error).toContain("Role 'viewer' is not authorized");

      // Approval record must still be pending
      const record = testApprovalsTable.find(
        (a) => a.id === created.approvalId
      );
      expect(record.status).toBe('pending');
    });

    it('rejects reviewing a non-existent approval record', async () => {
      const res = await reviewApproval({
        approvalId: 'non_existent_approval_id',
        decision: 'approved',
        reviewedBy: 'founder',
        reviewerRole: 'founder',
      });

      expect(res.success).toBe(false);
      expect(res.error).toBe('Approval record not found');
    });
  });
});

jest.mock('server-only', () => ({}));

import { reviewApproval } from '@/lib/ai/co-founder/approvals';
import { executeCoFounderTool } from '@/lib/ai/co-founder/tool-bridge';

// Mock Supabase service client
const mockUpdate = jest.fn();
const mockEq = jest.fn();
const mockGt = jest.fn();
const mockSelect = jest.fn();

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      if (table === 'co_founder_approvals') {
        return {
          update: (...args: any[]) => {
            mockUpdate(...args);
            return {
              eq: (...eqArgs: any[]) => {
                mockEq(...eqArgs);
                return {
                  eq: (...eqArgs2: any[]) => {
                    mockEq(...eqArgs2);
                    return {
                      gt: (...gtArgs: any[]) => {
                        mockGt(...gtArgs);
                        return {
                          select: (...selArgs: any[]) => {
                            mockSelect(...selArgs);
                            return Promise.resolve({
                              data: [
                                {
                                  id: 'app_123',
                                  status: 'approved',
                                  action_type: 'create_coupon',
                                },
                              ],
                              error: null,
                            });
                          },
                        };
                      },
                    };
                  },
                };
              },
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

// Mock Audit Log
jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn().mockResolvedValue({ success: true }),
}));

describe('Phase 1 (F-05A): Approval Reviewer Identity and Server-Side Authorization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('reviewApproval() direct contract', () => {
    it('rejects approval when reviewerRole is missing (fails closed)', async () => {
      const res = await (reviewApproval as any)({
        approvalId: 'app_123',
        decision: 'approved',
        reviewedBy: 'usr_founder_001',
        // reviewerRole omitted!
      });

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/unauthorized.*role/i);
    });

    it('rejects approval when reviewedBy is missing or empty', async () => {
      const res = await reviewApproval({
        approvalId: 'app_123',
        decision: 'approved',
        reviewedBy: '',
        reviewerRole: 'founder',
      });

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/unauthorized.*reviewer identity/i);
    });

    it('rejects approval when reviewerRole is an unauthorized role (e.g. customer, staff, viewer)', async () => {
      const res = await reviewApproval({
        approvalId: 'app_123',
        decision: 'approved',
        reviewedBy: 'usr_staff_001',
        reviewerRole: 'staff',
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("Role 'staff' is not authorized");
    });

    it('allows approval when reviewerRole is verified founder or admin', async () => {
      const res = await reviewApproval({
        approvalId: 'app_123',
        decision: 'approved',
        reviewedBy: 'usr_admin_001',
        reviewerRole: 'admin',
      });

      expect(res.success).toBe(true);
      expect(res.status).toBe('approved');
    });
  });

  describe('tool-bridge submit_approval_decision security contract', () => {
    it('rejects submit_approval_decision when called without verified callerContext (model argument spoofing blocked)', async () => {
      const res = await executeCoFounderTool(
        'submit_approval_decision',
        {
          approval_id: 'app_123',
          decision: 'approved',
          user_id: 'spoofed_founder_id',
          role: 'founder',
        },
        ['analytics:write']
      );

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/unauthorized.*caller context|session/i);
    });

    it('rejects submit_approval_decision when callerContext role is unauthorized', async () => {
      const res = await executeCoFounderTool(
        'submit_approval_decision',
        {
          approval_id: 'app_123',
          decision: 'approved',
        },
        ['analytics:write'],
        {
          userId: 'usr_customer_123',
          role: 'customer',
          isMcp: false,
        }
      );

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/unauthorized/i);
    });

    it('rejects submit_approval_decision when invoked via an MCP API key', async () => {
      const res = await executeCoFounderTool(
        'submit_approval_decision',
        {
          approval_id: 'app_123',
          decision: 'approved',
        },
        ['analytics:write'],
        {
          userId: 'key_mcp_123',
          role: 'founder',
          isMcp: true, // MCP key cannot approve!
        }
      );

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/mcp/i);
    });

    it('allows submit_approval_decision when invoked with a verified human founder/admin callerContext', async () => {
      const res = await executeCoFounderTool(
        'submit_approval_decision',
        {
          approval_id: 'app_123',
          decision: 'approved',
        },
        ['analytics:write'],
        {
          userId: 'usr_founder_real',
          role: 'founder',
          isMcp: false,
        }
      );

      expect(res.success).toBe(true);
    });
  });
});

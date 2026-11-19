jest.mock('server-only', () => ({}));

import { executeCoFounderTool } from '../tool-bridge';
import { assertToolPermission } from '@/lib/ai/mcp-auth';
import { getCoFounderSystemPrompt } from '../brain';

// Mock Knowledge Context
jest.mock('@/lib/ai/knowledge', () => ({
  ...jest.requireActual('@/lib/ai/knowledge'),
  buildKnowledgeContext: jest
    .fn()
    .mockResolvedValue('MOCK LIVE STORE SNAPSHOT'),
}));

// Mock Supabase service
jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      ilike: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      single: jest.fn().mockResolvedValue({ data: null, error: null }),
      insert: jest.fn().mockResolvedValue({ data: null, error: null }),
    })),
  })),
}));

// Mock Analytics to isolate from external database calls
jest.mock('../analytics', () => ({
  getStoreAnalytics: jest.fn().mockResolvedValue({
    kpis: { grossRevenue: 100000 },
    insights: { executiveVoiceSummary: 'Store metrics operational.' },
  }),
}));

describe('Phase 2: Fix Tool Authorization & Privileged Defaults (F-01)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      SUPABASE_SERVICE_ROLE_KEY: 'test_service_key_for_testing_purposes',
      NEXT_PUBLIC_SUPABASE_URL: 'https://test.supabase.co',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('1. No Privileged Defaults (Fail-Closed)', () => {
    it('denies tool execution when caller passes no scopes at all (default empty)', async () => {
      const result = await executeCoFounderTool('get_store_metrics', {});
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Forbidden|permission/i);
      expect(result.summaryForVoice).toContain("I don't have permission");
    });

    it('denies write tool execution when userScopes is an empty array', async () => {
      const result = await executeCoFounderTool(
        'create_product',
        { name: 'Gold Bangle' },
        []
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Forbidden|permission/i);
    });

    it('denies execution for unknown or unmapped tools even with admin:full', async () => {
      const result = await executeCoFounderTool(
        'malicious_unmapped_tool_xyz',
        {},
        ['admin:full']
      );
      expect(result.success).toBe(false);
      expect(result.error).toContain('not mapped in the permission matrix');
    });
  });

  describe('2. Role & Scope Boundary Enforcement', () => {
    it('customer scope (customer:read) cannot call admin or write tools', async () => {
      const result = await executeCoFounderTool(
        'update_inventory_stock',
        { product_id: 'p1', new_stock_quantity: 10 },
        ['customer:read']
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Forbidden|permission/i);
    });

    it('read-only scope (mcp_tools:read) permits read tool but denies write tool', async () => {
      // Read tool allowed with mcp_tools:read
      const readResult = await executeCoFounderTool(
        'get_repository_architecture',
        {},
        ['mcp_tools:read']
      );
      expect(readResult.success).toBe(true);
      expect(readResult.data).toBeDefined();

      // Write tool denied with mcp_tools:read
      const writeResult = await executeCoFounderTool(
        'create_product',
        { name: 'Gold Pendant' },
        ['mcp_tools:read']
      );
      expect(writeResult.success).toBe(false);
      expect(writeResult.error).toMatch(/Forbidden|permission/i);
    });

    it('authorized admin scope permits legitimate admin tools', async () => {
      const result = await executeCoFounderTool('get_store_metrics', {}, [
        'analytics:read',
      ]);
      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
    });

    it('super admin scope (admin:full) permits authorized admin tools', async () => {
      const result = await executeCoFounderTool('get_store_metrics', {}, [
        'admin:full',
      ]);
      expect(result.success).toBe(true);
      expect(result.data).toBeDefined();
    });
  });

  describe('3. Model & Untrusted Client Parameter Tampering Resistance', () => {
    it('ignores client-supplied userScopes, role, or userId inside args', async () => {
      const tamperedArgs = {
        userScopes: ['admin:full', 'products:write'],
        role: 'super_admin',
        userRole: 'super_admin',
        userId: 'admin_user',
        name: 'Tampered Ring',
      };

      // Caller passed no verified server scopes
      const result = await executeCoFounderTool(
        'create_product',
        tamperedArgs,
        []
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/Forbidden|permission/i);
    });
  });

  describe('4. Brain userRole Defaulting', () => {
    it('does not default unprovided userRole to super_admin in getCoFounderSystemPrompt', async () => {
      const prompt = await getCoFounderSystemPrompt({
        adminName: 'TestUser',
        // userRole omitted
      });

      expect(prompt).not.toContain('(super_admin)');
      expect(prompt).toContain('(unassigned)');
    });

    it('respects explicitly verified userRole when provided', async () => {
      const prompt = await getCoFounderSystemPrompt({
        adminName: 'VerifiedAdmin',
        userRole: 'finance_manager',
      });

      expect(prompt).toContain('(finance_manager)');
    });
  });

  describe('5. High-Impact Actions Require Approval', () => {
    it('execute_approved_action fails closed without required approval_id and action_type', async () => {
      const result = await executeCoFounderTool('execute_approved_action', {}, [
        'admin:full',
      ]);
      expect(result.success).toBe(false);
      expect(result.error).toContain('required');
    });
  });
});

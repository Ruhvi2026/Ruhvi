// src/lib/ai/co-founder/__tests__/phase7-permission-routing-audit.test.ts
//
// Regression tests for Phase 7 (F-01/F-07):
// Tool Permission Matrix, Indirect Dispatch Safety, Tamper-Resistance, and 16-Worker Synchronization.

jest.mock('server-only', () => ({}));

import { TOOL_PERMISSION_MAP, assertToolPermission } from '@/lib/ai/mcp-auth';
import { executeCoFounderTool } from '@/lib/ai/co-founder/tool-bridge';
import {
  WorkerRegistry,
  WORKER_ALIAS_MAP,
} from '@/lib/ai/co-founder/workers/registry';
import { dispatchWorkerTask } from '@/lib/ai/co-founder/workers/dispatcher';

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn(() => {
      const builder: any = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue({ data: [], error: null }),
        insert: jest.fn(() => ({
          select: jest.fn().mockReturnValue({
            single: jest
              .fn()
              .mockResolvedValue({ data: { id: 'app_123' }, error: null }),
          }),
        })),
        update: jest
          .fn()
          .mockResolvedValue({ data: [{ id: '1' }], error: null }),
        maybeSingle: jest.fn().mockResolvedValue({ data: null, error: null }),
      };
      return builder;
    }),
  })),
}));

describe('Phase 7 — Tool Permission & Worker Routing Audit (F-01/F-07)', () => {
  describe('1. Tool Permission Matrix & Fail-Closed Integrity', () => {
    it('fails closed when tool is unknown or unmapped', () => {
      const err = assertToolPermission(
        ['admin:full'],
        'completely_fabricated_tool_123'
      );
      expect(err).toBeDefined();
      expect(err?.error).toContain('not mapped in the permission matrix');
    });

    it('denies execution when caller has empty scopes', async () => {
      const res = await executeCoFounderTool('get_orders', {}, []);
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/Forbidden|permission/i);
    });

    it('denies write tools when caller only has read-only scope (mcp_tools:read)', async () => {
      const res = await executeCoFounderTool(
        'update_inventory_stock',
        { product_id: 'prod_1', new_quantity: 50 },
        ['mcp_tools:read']
      );
      expect(res.success).toBe(false);
      expect(res.error).toMatch(/Forbidden|permission/i);
    });

    it('allows read tools when caller has read scope', async () => {
      const res = await executeCoFounderTool('get_orders', { limit: 5 }, [
        'orders:read',
      ]);
      expect(res.success).toBe(true);
    });
  });

  describe('2. Indirect Dispatch Protection & Tamper Resistance', () => {
    it('prevents indirect write via dispatch_worker_task when caller has read-only scope', async () => {
      // dispatch_worker_task itself requires mcp_tools:read
      const res = await executeCoFounderTool(
        'dispatch_worker_task',
        {
          worker_id: 'worker_execution',
          task: 'Directly modify database stock quantity to 100',
          parameters: { action_type: 'update_inventory_stock' },
        },
        ['mcp_tools:read']
      );

      // Tool executes analysis, but worker execution blocks without human approval
      expect(res.success).toBe(true);
      const data = res.data;
      expect(data.result.executionStatus).toBe('pending_approval');
      expect(data.result.findings[0]).toContain('EXECUTION BLOCKED');
    });

    it('ignores client-supplied userScopes, role, or userId inside tool arguments', async () => {
      const res = await executeCoFounderTool(
        'update_inventory_stock',
        {
          product_id: 'prod_1',
          new_quantity: 20,
          userScopes: ['admin:full', '*'],
          role: 'founder',
          userId: 'spoofed_admin',
        },
        ['customer:read'] // Actual verified scopes
      );

      expect(res.success).toBe(false);
      expect(res.error).toMatch(/Forbidden|permission/i);
    });
  });

  describe('3. All 16 Worker Registries & Aliases Synchronization', () => {
    const registry = new WorkerRegistry();

    const EXPECTED_16_WORKERS = [
      'worker_analytics_performance',
      'worker_marketing',
      'worker_seo',
      'worker_product',
      'worker_competitor_research',
      'worker_sales_conversion',
      'worker_customer_support',
      'worker_content_blog',
      'worker_inventory',
      'worker_review_feedback',
      'worker_execution',
      'worker_monitoring_verification',
      'worker_orders_logistics',
      'worker_accounts_tax',
      'worker_performance_intelligence',
      'worker_security_intelligence',
    ];

    it('contains exactly the 16 canonical registered workers', () => {
      const registered = registry.getAllWorkers();
      expect(registered.length).toBe(16);
      const registeredIds = registered.map((w) => w.id);
      for (const expectedId of EXPECTED_16_WORKERS) {
        expect(registeredIds).toContain(expectedId);
      }
    });

    it('resolves every alias to one of the 16 canonical worker IDs', () => {
      for (const [alias, canonicalId] of Object.entries(WORKER_ALIAS_MAP)) {
        expect(EXPECTED_16_WORKERS).toContain(canonicalId);
        const resolved = registry.getWorker(alias);
        expect(resolved).toBeDefined();
        expect(resolved?.id).toBe(canonicalId);
      }
    });

    it('routes English, Bengali, and Banglish queries to appropriate workers without failing', async () => {
      // English
      const engWorker = registry.findWorkerForTask(
        'Analyze website conversion funnel dropoff'
      );
      expect([
        'worker_sales_conversion',
        'worker_analytics_performance',
      ]).toContain(engWorker.id);

      // Bengali
      const benWorker = registry.findWorkerForTask(
        'আমাদের স্টক কত বাকি আছে চেক করো'
      );
      expect(benWorker.id).toBe('worker_inventory');

      // Banglish
      const banglishWorker = registry.findWorkerForTask(
        'notun marketing campaign banner design koro'
      );
      expect([
        'worker_marketing',
        'worker_content_blog',
        'worker_product',
      ]).toContain(banglishWorker.id);
    });

    it('defaults unknown or ambiguous tasks safely to read-only analyticsWorker', () => {
      const fallbackWorker = registry.findWorkerForTask(
        'asdfghjkl random gibberish task'
      );
      expect(fallbackWorker.id).toBe('worker_analytics_performance');
      expect(fallbackWorker.priority).toBe('HIGH');
    });
  });
});

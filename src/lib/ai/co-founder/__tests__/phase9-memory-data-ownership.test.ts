jest.mock('server-only', () => ({}));

import {
  DATA_OWNERSHIP_CATALOG,
  TRUTH_PRECEDENCE_RANKS,
  resolveMemoryPrecedence,
  formatMemoryContextBlock,
  propagateMemoryForget,
  type UnifiedMemoryCandidate,
} from '../memory-ownership';

import {
  getRelevantMemories,
  writeCoFounderMemory,
  deleteCoFounderMemory,
  purgeUserMemories,
} from '../memory';

import { getCoFounderSystemPrompt } from '../brain';

// Mock Supabase service client
const mockDbRows: any[] = [];
let idCounter = 1;

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      let activeFilter: boolean | undefined = undefined;
      let userFilter: string | undefined = undefined;
      let idFilter: string | undefined = undefined;
      let keyFilter: string | undefined = undefined;

      const builder: any = {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn((col: string, val: any) => {
          if (col === 'is_active') activeFilter = val;
          if (col === 'user_id') userFilter = val;
          if (col === 'id') idFilter = val;
          if (col === 'key') keyFilter = val;
          return builder;
        }),
        order: jest.fn().mockReturnThis(),
        limit: jest.fn((_l: number) => {
          const matched = mockDbRows.filter((r) => {
            if (activeFilter !== undefined && r.is_active !== activeFilter)
              return false;
            if (userFilter && r.user_id !== userFilter) return false;
            if (idFilter && r.id !== idFilter) return false;
            if (keyFilter && r.key !== keyFilter) return false;
            return true;
          });
          return Promise.resolve({ data: matched, error: null });
        }),
        maybeSingle: jest.fn(async () => {
          const matched = mockDbRows.find((r) => {
            if (activeFilter !== undefined && r.is_active !== activeFilter)
              return false;
            if (userFilter && r.user_id !== userFilter) return false;
            if (idFilter && r.id !== idFilter) return false;
            if (keyFilter && r.key !== keyFilter) return false;
            return true;
          });
          return { data: matched || null, error: null };
        }),
        single: jest.fn(async () => {
          const matched = mockDbRows.find((r) => {
            if (activeFilter !== undefined && r.is_active !== activeFilter)
              return false;
            if (userFilter && r.user_id !== userFilter) return false;
            if (idFilter && r.id !== idFilter) return false;
            if (keyFilter && r.key !== keyFilter) return false;
            return true;
          });
          return {
            data: matched || null,
            error: matched ? null : new Error('Not found'),
          };
        }),
        insert: jest.fn((rec: any) => {
          const newRow = {
            id: `mem_${idCounter++}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_active: true,
            ...rec,
          };
          mockDbRows.push(newRow);
          return {
            select: jest.fn().mockReturnValue({
              single: jest.fn(async () => ({ data: newRow, error: null })),
            }),
          };
        }),
        update: jest.fn((updates: any) => {
          const updateBuilder: any = {
            eq: jest.fn((col: string, val: any) => {
              for (const row of mockDbRows) {
                if (row[col] === val) {
                  Object.assign(row, updates);
                }
              }
              return updateBuilder;
            }),
            select: jest.fn((_c?: string) => {
              const matched = mockDbRows.filter(
                (r) => !userFilter || r.user_id === userFilter
              );
              return Promise.resolve({ data: matched, error: null });
            }),
            then: jest.fn((resolve: any) => resolve({ error: null })),
          };
          return updateBuilder;
        }),
      };
      return builder;
    }),
  })),
}));

// Mock knowledge context
jest.mock('@/lib/ai/knowledge', () => ({
  buildKnowledgeContext: jest.fn(
    async () => 'LIVE STORE KNOWLEDGE: Products active, inventory verified.'
  ),
  RUHVI_BUSINESS_KNOWLEDGE: {
    brand: { name: 'Ruhvi' },
  },
}));

// Mock proactive signals
jest.mock('../proactive', () => ({
  getActiveProactiveSignals: jest.fn(async () => []),
}));

// Mock data-client
const mockD1SearchMemories = jest.fn();
const mockD1ForgetMemory = jest.fn();
const mockD1SaveExplicit = jest.fn();

jest.mock('../data-client', () => ({
  getCofounderDataClient: jest.fn(() => ({
    searchMemories: mockD1SearchMemories,
    forgetMemory: mockD1ForgetMemory,
    saveExplicitMemory: mockD1SaveExplicit,
  })),
}));

describe('Phase 9 — Memory and Data Ownership Across Supabase & Cloudflare (F-08)', () => {
  beforeEach(() => {
    mockDbRows.length = 0;
    idCounter = 1;
    jest.clearAllMocks();
    delete process.env.COFOUNDER_DATA_API_CLIENT_ID;
    delete process.env.COFOUNDER_DATA_API_ENABLED;
  });

  describe('Requirement 1: User-specific instruction beats unrelated global memory', () => {
    it('selects tenant/user-scoped instruction over an unrelated global instruction with matching key', () => {
      const globalInstruction: UnifiedMemoryCandidate = {
        id: 'mem_global_carrier',
        key: 'primary_carrier',
        value: 'Delhivery Standard Surface',
        scope: 'global',
        tier: 'OWNER_INSTRUCTION_GLOBAL',
        source: 'cloudflare_d1',
        status: 'active',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      };

      const userInstruction: UnifiedMemoryCandidate = {
        id: 'mem_user_carrier',
        key: 'primary_carrier',
        value: 'Blue Dart Express Air with priority transit',
        scope: 'user_founder_01',
        tier: 'OWNER_INSTRUCTION_USER_SCOPED',
        source: 'user_explicit',
        status: 'active',
        createdAt: '2026-11-05T00:00:00.000Z',
        updatedAt: '2026-11-05T00:00:00.000Z',
      };

      const result = resolveMemoryPrecedence(
        [globalInstruction, userInstruction],
        {
          userId: 'user_founder_01',
        }
      );

      expect(result.activeMemories).toHaveLength(1);
      expect(result.activeMemories[0].id).toBe('mem_user_carrier');
      expect(result.activeMemories[0].value).toContain('Blue Dart Express Air');
      expect(result.suppressedMemories).toHaveLength(1);
      expect(result.suppressedMemories[0].candidate.id).toBe(
        'mem_global_carrier'
      );
    });
  });

  describe('Requirement 2: Newer valid instruction is selected over an older conflicting one', () => {
    it('selects the newer instruction by updated timestamp when scopes are identical', () => {
      const olderPolicy: UnifiedMemoryCandidate = {
        id: 'rule_old_buffer',
        key: 'choker_inventory_buffer',
        value: 'Keep minimum 5 units in buffer',
        scope: 'user_founder_01',
        tier: 'OPERATIONAL_RULE',
        source: 'user_explicit',
        status: 'active',
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-01T10:00:00.000Z',
      };

      const newerPolicy: UnifiedMemoryCandidate = {
        id: 'rule_new_buffer',
        key: 'choker_inventory_buffer',
        value: 'Keep minimum 25 units in buffer for festive surge',
        scope: 'user_founder_01',
        tier: 'OPERATIONAL_RULE',
        source: 'user_explicit',
        status: 'active',
        createdAt: '2026-11-15T15:00:00.000Z',
        updatedAt: '2026-11-15T15:00:00.000Z',
      };

      const result = resolveMemoryPrecedence([olderPolicy, newerPolicy], {
        userId: 'user_founder_01',
      });

      expect(result.activeMemories).toHaveLength(1);
      expect(result.activeMemories[0].id).toBe('rule_new_buffer');
      expect(result.activeMemories[0].value).toContain('25 units in buffer');
      expect(result.suppressedMemories).toHaveLength(1);
      expect(result.suppressedMemories[0].candidate.id).toBe('rule_old_buffer');
    });
  });

  describe('Requirement 3: Deleted/forgotten instruction is not reintroduced from secondary cache', () => {
    it('excludes tombstoned or archived instruction even if returned by a secondary store', () => {
      const tombstones = new Set<string>(['choker_inventory_buffer']);

      const resurrectedFromCache: UnifiedMemoryCandidate = {
        id: 'stale_d1_cached_item',
        key: 'choker_inventory_buffer',
        value: 'Keep minimum 5 units in buffer',
        scope: 'user_founder_01',
        tier: 'OWNER_INSTRUCTION_USER_SCOPED',
        source: 'cloudflare_d1',
        status: 'active', // Stale cache claims active
        createdAt: '2026-10-01T10:00:00.000Z',
        updatedAt: '2026-10-01T10:00:00.000Z',
      };

      const result = resolveMemoryPrecedence([resurrectedFromCache], {
        userId: 'user_founder_01',
        tombstones,
      });

      expect(result.activeMemories).toHaveLength(0);
      expect(result.suppressedMemories).toHaveLength(1);
      expect(result.suppressedMemories[0].reason).toBe('tombstoned_or_deleted');
    });

    it('propagates forget across Cloudflare D1 when memory is deleted', async () => {
      process.env.COFOUNDER_DATA_API_CLIENT_ID = 'test-client-id';
      mockD1ForgetMemory.mockResolvedValue({ success: true });
      mockD1SearchMemories.mockResolvedValue({
        success: true,
        data: [{ id: 'd1_item_99', normalized_key: 'festive_discount_cap' }],
      });

      // Insert item into mock Supabase
      mockDbRows.push({
        id: 'mem_to_delete_01',
        user_id: 'user_founder_01',
        key: 'festive_discount_cap',
        value: 'Max discount 15%',
        is_active: true,
      });

      const delRes = await deleteCoFounderMemory(
        'user_founder_01',
        'mem_to_delete_01'
      );
      expect(delRes.success).toBe(true);

      // Verify row marked inactive in Supabase
      const deletedRow = mockDbRows.find((r) => r.id === 'mem_to_delete_01');
      expect(deletedRow?.is_active).toBe(false);
      expect(deletedRow?.metadata?.deleted_at).toBeDefined();

      // Give microtask queue time to invoke propagateMemoryForget
      await new Promise((r) => setTimeout(r, 50));

      expect(mockD1ForgetMemory).toHaveBeenCalledWith('mem_to_delete_01');
    });
  });

  describe('Requirement 4: D1 unavailable is reported as unavailable/degraded, not empty memory', () => {
    it('returns degraded warning banner instead of "None recorded yet" when D1 fails and no local memories exist', () => {
      const formatted = formatMemoryContextBlock([], {
        d1Status: 'unavailable',
      });

      expect(formatted).toContain('LONG-TERM MEMORIES & CONTEXT (DEGRADED)');
      expect(formatted).toContain(
        'Cloudflare D1 Persistent Instruction Store is UNAVAILABLE / DEGRADED'
      );
      expect(formatted).not.toContain('None recorded yet');
    });

    it('injects degraded warning in system prompt when D1 fails during brain prompt synthesis', async () => {
      process.env.COFOUNDER_DATA_API_CLIENT_ID = 'test-client-id';
      mockD1SearchMemories.mockResolvedValue({
        success: false,
        error: 'Cloudflare D1 network timeout (HTTP 504)',
      });

      const prompt = await getCoFounderSystemPrompt({
        userId: 'user_founder_01',
        adminName: 'Aayush',
      });

      expect(prompt).toContain(
        'Cloudflare D1 Persistent Instruction Store is UNAVAILABLE / DEGRADED'
      );
      expect(prompt).toContain(
        'Instruction state cannot be fully verified. Do not assume absence of instructions'
      );
      expect(prompt).not.toContain(
        'LONG-TERM MEMORIES & CONTEXT: None recorded yet.'
      );
    });
  });

  describe('Requirement 5: Supabase remains authoritative for live E-commerce facts', () => {
    it('verifies DATA_OWNERSHIP_CATALOG strictly marks Supabase as authoritative for products, orders, customers, and financials', () => {
      expect(
        DATA_OWNERSHIP_CATALOG.ecommerce_products.isEcommerceAuthoritative
      ).toBe(true);
      expect(DATA_OWNERSHIP_CATALOG.ecommerce_products.canonicalStore).toBe(
        'supabase_postgres'
      );

      expect(
        DATA_OWNERSHIP_CATALOG.ecommerce_orders.isEcommerceAuthoritative
      ).toBe(true);
      expect(DATA_OWNERSHIP_CATALOG.ecommerce_orders.canonicalStore).toBe(
        'supabase_postgres'
      );

      expect(
        DATA_OWNERSHIP_CATALOG.ecommerce_customers.isEcommerceAuthoritative
      ).toBe(true);
      expect(DATA_OWNERSHIP_CATALOG.ecommerce_customers.canonicalStore).toBe(
        'supabase_postgres'
      );

      expect(
        DATA_OWNERSHIP_CATALOG.ecommerce_financials.isEcommerceAuthoritative
      ).toBe(true);
      expect(DATA_OWNERSHIP_CATALOG.ecommerce_financials.canonicalStore).toBe(
        'supabase_postgres'
      );

      // Instructions and memory are non-authoritative for core e-commerce data
      expect(
        DATA_OWNERSHIP_CATALOG.owner_instructions.isEcommerceAuthoritative
      ).toBe(false);
      expect(
        DATA_OWNERSHIP_CATALOG.co_founder_memories.isEcommerceAuthoritative
      ).toBe(false);
    });

    it('ensures TRUTH_PRECEDENCE_RANKS gives LIVE_STORE_DATA highest priority (rank 100)', () => {
      expect(TRUTH_PRECEDENCE_RANKS.LIVE_STORE_DATA).toBe(100);
      expect(TRUTH_PRECEDENCE_RANKS.LIVE_STORE_DATA).toBeGreaterThan(
        TRUTH_PRECEDENCE_RANKS.OWNER_INSTRUCTION_USER_SCOPED
      );
      expect(TRUTH_PRECEDENCE_RANKS.LIVE_STORE_DATA).toBeGreaterThan(
        TRUTH_PRECEDENCE_RANKS.OPERATIONAL_RULE
      );
    });

    it('suppresses memory candidates that contradict live store facts', () => {
      const contradictoryMemory: UnifiedMemoryCandidate = {
        id: 'mem_stale_stock',
        key: 'inventory_choker',
        value: 'Royal Kundan Choker stock: 0 units remaining',
        scope: 'user_founder_01',
        tier: 'OPERATIONAL_RULE',
        source: 'inference',
        status: 'active',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      };

      const result = resolveMemoryPrecedence([contradictoryMemory], {
        userId: 'user_founder_01',
        liveStoreFacts: {
          inventory_choker: 12, // Live store fact: 12 units available
        },
      });

      expect(result.activeMemories).toHaveLength(0);
      expect(result.suppressedMemories).toHaveLength(1);
      expect(result.suppressedMemories[0].reason).toContain(
        'contradicts_live_ecommerce_fact'
      );
    });
  });

  describe('Requirement 6: Existing user memory remains readable after the change', () => {
    it('writes and reads existing memory structure without schema breakage', async () => {
      const writeResult = await writeCoFounderMemory({
        userId: 'user_existing_test',
        category: 'strategic_goal',
        key: 'quarterly_revenue_goal',
        value: 'Target ₹75 Lakhs for Q4 FY27',
        confidence: 0.95,
      });

      expect(writeResult.success).toBe(true);
      expect(writeResult.memoryId).toBeDefined();

      const memories = await getRelevantMemories('user_existing_test');
      expect(memories).toHaveLength(1);
      expect(memories[0].key).toBe('quarterly_revenue_goal');
      expect(memories[0].value).toBe('Target ₹75 Lakhs for Q4 FY27');
      expect(memories[0].category).toBe('strategic_goal');
      expect(memories[0].isActive).toBe(true);
    });
  });
});

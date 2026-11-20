jest.mock('server-only', () => ({}));

import {
  resolveMemoryPrecedence,
  type UnifiedMemoryCandidate,
} from '../memory-ownership';

describe('Phase 5 (F-08): Memory Tombstones, Forget Propagation & Precedence', () => {
  it('allows newer active record with same key when an older record was superseded (superseded does not blacklist key)', () => {
    const olderSuperseded: UnifiedMemoryCandidate = {
      id: 'mem_old_1',
      key: 'shipping_policy',
      value: 'Free shipping above 2000',
      scope: 'global',
      tier: 'OPERATIONAL_RULE',
      source: 'supabase_postgres',
      status: 'superseded',
      metadata: { superseded_by: 'mem_new_2' },
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    };

    const newerActive: UnifiedMemoryCandidate = {
      id: 'mem_new_2',
      key: 'shipping_policy',
      value: 'Free shipping above 1500',
      scope: 'global',
      tier: 'OPERATIONAL_RULE',
      source: 'supabase_postgres',
      status: 'active',
      createdAt: '2026-11-15T00:00:00Z',
      updatedAt: '2026-11-15T00:00:00Z',
    };

    const result = resolveMemoryPrecedence([olderSuperseded, newerActive]);

    // Newer active memory MUST be retrievable and winning!
    expect(result.activeMemories.length).toBe(1);
    expect(result.activeMemories[0].id).toBe('mem_new_2');
    expect(result.activeMemories[0].value).toBe('Free shipping above 1500');

    // Older superseded record is suppressed
    expect(
      result.suppressedMemories.some((s) => s.candidate.id === 'mem_old_1')
    ).toBe(true);
  });

  it('suppresses stale D1 copy when an explicit forget tombstone exists for that key', () => {
    const deletedRecord: UnifiedMemoryCandidate = {
      id: 'mem_deleted_1',
      key: 'return_window',
      value: '14 days return policy',
      scope: 'global',
      tier: 'OPERATIONAL_RULE',
      source: 'supabase_postgres',
      status: 'deleted',
      metadata: { deleted_at: '2026-11-18T12:00:00Z' },
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-18T12:00:00Z',
    };

    const staleD1Copy: UnifiedMemoryCandidate = {
      id: 'd1_stale_1',
      key: 'return_window',
      value: '14 days return policy',
      scope: 'global',
      tier: 'OPERATIONAL_RULE',
      source: 'cloudflare_d1',
      status: 'active',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z', // older than deleted_at
    };

    const result = resolveMemoryPrecedence([deletedRecord, staleD1Copy]);

    // Stale D1 copy MUST be suppressed to prevent resurrecting forgotten instruction
    expect(result.activeMemories.length).toBe(0);
    expect(
      result.suppressedMemories.some((s) => s.candidate.id === 'd1_stale_1')
    ).toBe(true);
  });

  it('allows deliberate re-creation of a forgotten instruction if created AFTER the deletion', () => {
    const deletedRecord: UnifiedMemoryCandidate = {
      id: 'mem_deleted_1',
      key: 'return_window',
      value: '14 days return policy',
      scope: 'global',
      tier: 'OPERATIONAL_RULE',
      source: 'supabase_postgres',
      status: 'deleted',
      metadata: { deleted_at: '2026-11-18T12:00:00Z' },
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-18T12:00:00Z',
    };

    const newlyCreatedByOwner: UnifiedMemoryCandidate = {
      id: 'mem_new_recreated',
      key: 'return_window',
      value: '7 days return policy',
      scope: 'global',
      tier: 'OWNER_INSTRUCTION_GLOBAL',
      source: 'user_explicit',
      status: 'active',
      createdAt: '2026-11-20T10:00:00Z', // Created AFTER deletion!
      updatedAt: '2026-11-20T10:00:00Z',
    };

    const result = resolveMemoryPrecedence([
      deletedRecord,
      newlyCreatedByOwner,
    ]);

    expect(result.activeMemories.length).toBe(1);
    expect(result.activeMemories[0].id).toBe('mem_new_recreated');
    expect(result.activeMemories[0].value).toBe('7 days return policy');
  });
});

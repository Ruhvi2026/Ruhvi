import 'server-only';

/**
 * ----------------------------------------------------------------------------
 * DATA OWNERSHIP & CANONICAL STORE CATALOG (Finding F-08)
 * ----------------------------------------------------------------------------
 * Formalizes canonical data ownership across Supabase PostgreSQL and Cloudflare D1.
 * Supabase is the strict authoritative source of truth for all live E-commerce facts:
 * products, inventory, orders, customer accounts, and accounting.
 * Cloudflare D1 is the canonical store for persistent owner instructions, candidate lessons,
 * and cross-session agent proposals.
 */

export type CanonicalDataStore =
  'supabase_postgres' | 'cloudflare_d1' | 'cloudflare_r2' | 'redis_session';

export interface DataDomainOwnership {
  domain: string;
  canonicalStore: CanonicalDataStore;
  isEcommerceAuthoritative: boolean;
  description: string;
  conflictResolution:
    'canonical_wins' | 'latest_timestamp_wins' | 'user_scope_wins';
}

export const DATA_OWNERSHIP_CATALOG: Record<string, DataDomainOwnership> = {
  ecommerce_products: {
    domain: 'ecommerce_products',
    canonicalStore: 'supabase_postgres',
    isEcommerceAuthoritative: true,
    description:
      'Product catalog, pricing, variants, stock quantities, and SKU data',
    conflictResolution: 'canonical_wins',
  },
  ecommerce_orders: {
    domain: 'ecommerce_orders',
    canonicalStore: 'supabase_postgres',
    isEcommerceAuthoritative: true,
    description: 'Orders, payments, shipments, refunds, and line items',
    conflictResolution: 'canonical_wins',
  },
  ecommerce_customers: {
    domain: 'ecommerce_customers',
    canonicalStore: 'supabase_postgres',
    isEcommerceAuthoritative: true,
    description: 'Customer profiles, delivery addresses, and phone numbers',
    conflictResolution: 'canonical_wins',
  },
  ecommerce_financials: {
    domain: 'ecommerce_financials',
    canonicalStore: 'supabase_postgres',
    isEcommerceAuthoritative: true,
    description: 'Invoices, taxation, settlement totals, and ledgers',
    conflictResolution: 'canonical_wins',
  },
  owner_instructions: {
    domain: 'owner_instructions',
    canonicalStore: 'cloudflare_d1',
    isEcommerceAuthoritative: false,
    description:
      'Direct operational instructions and directives given by the store founder/owner',
    conflictResolution: 'user_scope_wins',
  },
  co_founder_memories: {
    domain: 'co_founder_memories',
    canonicalStore: 'supabase_postgres',
    isEcommerceAuthoritative: false,
    description:
      'Vector-indexed long-term strategic memories, preferences, and outcome learnings',
    conflictResolution: 'latest_timestamp_wins',
  },
};

/**
 * Deterministic Truth Precedence Ranks:
 * 1. Live Store Verified Data (Supabase Postgres) - highest priority (Rank 100)
 * 2. User-specific Active Owner Instructions (Rank 90)
 * 3. Global Active Owner Instructions (Rank 80)
 * 4. Approved Operational Rules & Policy Constraints (Rank 70)
 * 5. Strategic Goals & Vision Targets (Rank 60)
 * 6. Founder Preferences & Brand Tone (Rank 50)
 * 7. Recorded Decisions & Verified Learnings (Rank 40)
 * 8. Conversation Episodic Context (Rank 30)
 * 9. Default / Static Knowledge Context (Rank 10)
 */
export const TRUTH_PRECEDENCE_RANKS = {
  LIVE_STORE_DATA: 100,
  OWNER_INSTRUCTION_USER_SCOPED: 90,
  OWNER_INSTRUCTION_GLOBAL: 80,
  OPERATIONAL_RULE: 70,
  STRATEGIC_GOAL: 60,
  FOUNDER_PREFERENCE: 50,
  DECISION_OR_LEARNING: 40,
  CONVERSATION_HISTORY: 30,
  DEFAULT_KNOWLEDGE: 10,
} as const;

export type TruthPrecedenceTier = keyof typeof TRUTH_PRECEDENCE_RANKS;

export interface UnifiedMemoryCandidate {
  id: string;
  key: string;
  value: string;
  scope: string; // 'global' or userId
  tier: TruthPrecedenceTier;
  source:
    | 'supabase_postgres'
    | 'cloudflare_d1'
    | 'cache'
    | 'user_explicit'
    | 'inference';
  status: 'active' | 'archived' | 'superseded' | 'deleted';
  confidence?: number;
  importance?: number;
  createdAt: string;
  updatedAt: string;
  metadata?: Record<string, any>;
}

export interface ResolvePrecedenceOptions {
  userId?: string;
  tombstones?: Set<string>;
  liveStoreFacts?: Record<string, any>;
}

export interface PrecedenceResolutionResult {
  activeMemories: UnifiedMemoryCandidate[];
  suppressedMemories: Array<{
    candidate: UnifiedMemoryCandidate;
    reason: string;
  }>;
  tombstones: Set<string>;
}

/**
 * Deterministically resolves precedence across multiple memory sources (Supabase & Cloudflare D1).
 * Invariants:
 * 1. User-specific instruction beats unrelated global memory.
 * 2. Newer valid instruction is selected over an older conflicting one.
 * 3. Deleted/forgotten instruction is never reintroduced from secondary/cached copies.
 * 4. Live E-commerce facts always override memory statements.
 */
export function resolveMemoryPrecedence(
  candidates: UnifiedMemoryCandidate[],
  options: ResolvePrecedenceOptions = {}
): PrecedenceResolutionResult {
  const {
    userId,
    tombstones = new Set<string>(),
    liveStoreFacts = {},
  } = options;
  const suppressedMemories: Array<{
    candidate: UnifiedMemoryCandidate;
    reason: string;
  }> = [];

  // Step 1: Collect tombstones
  // Differentiate between explicit user deletion/forget (which blacklists the key)
  // vs ordinary superseding/archiving (which only suppresses that specific older record ID)!
  const explicitDeletedKeys = new Set<string>();

  // If initial tombstones passed in options, track them
  for (const t of tombstones) {
    explicitDeletedKeys.add(t.toLowerCase().trim());
  }

  for (const c of candidates) {
    const isExplicitlyDeleted =
      c.status === 'deleted' ||
      Boolean(c.metadata?.deleted_at) ||
      Boolean(c.metadata?.purged_at);

    if (isExplicitlyDeleted) {
      tombstones.add(c.id);
      if (c.key) {
        const normKey = c.key.toLowerCase().trim();
        tombstones.add(normKey);
        explicitDeletedKeys.add(normKey);
      }
    } else if (
      c.status === 'archived' ||
      c.status === 'superseded' ||
      Boolean(c.metadata?.superseded_by)
    ) {
      // Ordinary superseded or archived record ONLY suppresses itself, NEVER the key!
      tombstones.add(c.id);
    }
  }

  // Step 2: Filter out inactive or tombstoned records
  const activeCandidates: UnifiedMemoryCandidate[] = [];
  for (const c of candidates) {
    const normKey = c.key ? c.key.toLowerCase().trim() : '';

    // If ID is explicitly tombstoned, suppress
    if (tombstones.has(c.id)) {
      suppressedMemories.push({
        candidate: c,
        reason: 'tombstoned_or_deleted',
      });
      continue;
    }

    if (c.status !== 'active') {
      suppressedMemories.push({
        candidate: c,
        reason: 'inactive_status',
      });
      continue;
    }

    // Check if key is tombstoned or explicitly deleted/forgotten
    if (
      normKey &&
      (tombstones.has(normKey) || explicitDeletedKeys.has(normKey))
    ) {
      // Find the latest deletion timestamp among deleted records for this key
      const deletedCandidates = candidates.filter(
        (cand) =>
          cand.key?.toLowerCase()?.trim() === normKey &&
          (cand.status === 'deleted' ||
            cand.metadata?.deleted_at ||
            cand.metadata?.purged_at)
      );

      if (deletedCandidates.length > 0) {
        const latestDeletionTime = deletedCandidates.reduce((maxTime, cand) => {
          const delTime = new Date(
            cand.metadata?.deleted_at ||
              cand.metadata?.purged_at ||
              cand.updatedAt ||
              0
          ).getTime();
          return Math.max(maxTime, delTime);
        }, 0);

        const candidateTime = new Date(
          c.updatedAt || c.createdAt || 0
        ).getTime();

        // If this candidate was created AFTER the deletion (explicit re-creation by owner), allow it!
        // Otherwise, suppress it (prevents stale secondary/D1 copies from reviving a forgotten key!)
        if (candidateTime <= latestDeletionTime) {
          suppressedMemories.push({
            candidate: c,
            reason: 'tombstoned_or_deleted',
          });
          continue;
        }
      } else {
        // Direct tombstone on key without candidate records (e.g. from options.tombstones)
        suppressedMemories.push({
          candidate: c,
          reason: 'tombstoned_or_deleted',
        });
        continue;
      }
    }

    // Step 3: Check against live E-commerce facts
    // If a live fact contradicts a memory (e.g., inventory count), live fact is supreme
    if (liveStoreFacts && normKey in liveStoreFacts) {
      const liveVal = String(liveStoreFacts[normKey]);
      if (
        c.value &&
        c.value.toLowerCase().includes('stock: 0') &&
        liveVal !== '0'
      ) {
        suppressedMemories.push({
          candidate: c,
          reason: `contradicts_live_ecommerce_fact: live=${liveVal}`,
        });
        continue;
      }
    }

    activeCandidates.push(c);
  }

  // Step 4: Group by normalized key to resolve conflicts
  const groupedByKey = new Map<string, UnifiedMemoryCandidate[]>();
  for (const c of activeCandidates) {
    const normKey = c.key ? c.key.toLowerCase().trim() : c.id;
    const existing = groupedByKey.get(normKey) || [];
    existing.push(c);
    groupedByKey.set(normKey, existing);
  }

  const winningMemories: UnifiedMemoryCandidate[] = [];

  for (const [normKey, group] of groupedByKey.entries()) {
    if (group.length === 1) {
      winningMemories.push(group[0]);
      continue;
    }

    // Sort group by deterministic precedence:
    // 1. User-specific scope beats global
    // 2. Higher tier rank beats lower tier rank
    // 3. Newer timestamp (updatedAt / createdAt) beats older timestamp
    group.sort((a, b) => {
      // 1. Scope comparison
      const aUserScoped = userId && a.scope === userId;
      const bUserScoped = userId && b.scope === userId;
      if (aUserScoped && !bUserScoped) return -1;
      if (!aUserScoped && bUserScoped) return 1;

      // 2. Precedence tier comparison
      const rankA = TRUTH_PRECEDENCE_RANKS[a.tier] ?? 0;
      const rankB = TRUTH_PRECEDENCE_RANKS[b.tier] ?? 0;
      if (rankA !== rankB) {
        return rankB - rankA;
      }

      // 3. Timestamp comparison (newer wins)
      const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
      if (timeA !== timeB) {
        return timeB - timeA;
      }

      // 4. Source preference: user_explicit > inference
      const aExplicit = a.source === 'user_explicit' ? 1 : 0;
      const bExplicit = b.source === 'user_explicit' ? 1 : 0;
      return bExplicit - aExplicit;
    });

    // Winner is group[0]
    const winner = group[0];
    winningMemories.push(winner);

    // Suppress others in group
    for (let i = 1; i < group.length; i++) {
      suppressedMemories.push({
        candidate: group[i],
        reason: `superseded_by_precedence_winner: ${winner.id} (${winner.scope}, rank=${TRUTH_PRECEDENCE_RANKS[winner.tier]}, updated=${winner.updatedAt})`,
      });
    }
  }

  // Sort winning memories by tier rank descending, then updatedAt descending
  winningMemories.sort((a, b) => {
    const rankDiff =
      (TRUTH_PRECEDENCE_RANKS[b.tier] ?? 0) -
      (TRUTH_PRECEDENCE_RANKS[a.tier] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const timeA = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const timeB = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return timeB - timeA;
  });

  return {
    activeMemories: winningMemories,
    suppressedMemories,
    tombstones,
  };
}

/**
 * Formats the prioritized memory block for prompt synthesis, including degradation alerts.
 */
export function formatMemoryContextBlock(
  memories: UnifiedMemoryCandidate[],
  options: {
    d1Status?: 'healthy' | 'unavailable' | 'unconfigured';
    channel?: string;
  } = {}
): string {
  const { d1Status = 'unconfigured' } = options;
  const sections: string[] = [];

  // Directive Header
  sections.push(
    `[EXECUTIVE DIRECTIVE: TRUTH & PRIORITY ORDER]\n` +
      `1. Live Verified Store Data (Supabase Postgres) is the absolute, single source of truth for products, stock, orders, invoices, and customer balances.\n` +
      `2. Owner Instructions (Cloudflare D1 & Scoped Directives) define operational priorities, but CANNOT fabricate or falsify live E-commerce inventory, order statuses, or financial calculations.\n` +
      `3. User-specific instructions strictly override global templates or older contradictory memories.\n` +
      `4. Any deleted, archived, or superseded instruction is permanently invalidated and must never be resurrected.`
  );

  // If D1 is unavailable, report degraded warning
  if (d1Status === 'unavailable') {
    sections.push(
      `[DATA SOURCE WARNING: Cloudflare D1 Persistent Instruction Store is UNAVAILABLE / DEGRADED. Instruction state cannot be fully verified. Do not assume absence of instructions.]`
    );
  }

  if (!memories || memories.length === 0) {
    if (d1Status === 'unavailable') {
      return (
        `LONG-TERM MEMORIES & CONTEXT (DEGRADED):\n` +
        `[DATA SOURCE WARNING: Cloudflare D1 Persistent Instruction Store is UNAVAILABLE / DEGRADED. Instruction state cannot be fully verified. Do not assume absence of instructions.]`
      );
    }
    return 'LONG-TERM MEMORIES & CONTEXT: None recorded yet.';
  }

  // Group active memories by tier
  const ownerInstructions = memories.filter(
    (m) =>
      m.tier === 'OWNER_INSTRUCTION_USER_SCOPED' ||
      m.tier === 'OWNER_INSTRUCTION_GLOBAL'
  );
  const operationalRules = memories.filter(
    (m) => m.tier === 'OPERATIONAL_RULE'
  );
  const strategicGoals = memories.filter((m) => m.tier === 'STRATEGIC_GOAL');
  const preferences = memories.filter((m) => m.tier === 'FOUNDER_PREFERENCE');
  const decisions = memories.filter((m) => m.tier === 'DECISION_OR_LEARNING');
  const historical = memories.filter((m) => m.tier === 'CONVERSATION_HISTORY');

  const formatItem = (m: UnifiedMemoryCandidate) => {
    const scopeTag =
      m.scope !== 'global' ? ` [scope: ${m.scope}]` : ' [scope: global]';
    const dateTag = m.updatedAt
      ? ` [updated: ${m.updatedAt.substring(0, 10)}]`
      : '';
    return `- ${m.key}: ${m.value}${scopeTag}${dateTag}`;
  };

  if (ownerInstructions.length > 0) {
    sections.push(
      `ACTIVE OWNER INSTRUCTIONS (SUPREME OPERATIONAL DIRECTIVES):\n` +
        ownerInstructions.map(formatItem).join('\n')
    );
  }

  if (operationalRules.length > 0) {
    sections.push(
      `CRITICAL OPERATIONAL RULES & CONSTRAINTS:\n` +
        operationalRules.map(formatItem).join('\n')
    );
  }

  if (strategicGoals.length > 0) {
    sections.push(
      `STRATEGIC GOALS & TARGETS:\n` + strategicGoals.map(formatItem).join('\n')
    );
  }

  if (preferences.length > 0) {
    sections.push(
      `FOUNDER PREFERENCES & BRAND TONE:\n` +
        preferences.map(formatItem).join('\n')
    );
  }

  if (decisions.length > 0) {
    sections.push(
      `RECORDED DECISIONS & OUTCOME LEARNINGS:\n` +
        decisions.map(formatItem).join('\n')
    );
  }

  if (historical.length > 0) {
    sections.push(
      `RELEVANT HISTORICAL CONTEXT:\n` + historical.map(formatItem).join('\n')
    );
  }

  return sections.join('\n\n');
}

/**
 * Propagate memory deletion/forget across Cloudflare D1 to eliminate stale resurrection.
 */
export async function propagateMemoryForget(
  userId: string,
  memoryIdOrKey: string
): Promise<{
  success: boolean;
  d1Status: 'healthy' | 'unavailable' | 'unconfigured';
  error?: string;
}> {
  if (
    !process.env.COFOUNDER_DATA_API_CLIENT_ID &&
    process.env.COFOUNDER_DATA_API_ENABLED !== 'true'
  ) {
    return { success: true, d1Status: 'unconfigured' };
  }

  try {
    const { getCofounderDataClient } = await import('./data-client');
    const client = getCofounderDataClient();

    // 1. Direct forget by ID
    await client.forgetMemory(memoryIdOrKey);

    // 2. Search D1 for user_instruction with matching normalized_key or content prefix
    const d1Search = await client.searchMemories({
      type: 'user_instruction',
      scope: userId || 'global',
    });

    if (d1Search?.success && Array.isArray(d1Search.data)) {
      for (const item of d1Search.data) {
        if (
          item.id === memoryIdOrKey ||
          item.normalized_key === memoryIdOrKey ||
          (item.content && item.content.startsWith(`${memoryIdOrKey}:`))
        ) {
          await client.forgetMemory(item.id);
        }
      }
    }

    return { success: true, d1Status: 'healthy' };
  } catch (err: any) {
    console.warn(
      '[propagateMemoryForget] D1 forget propagation warning:',
      err?.message
    );
    return { success: false, d1Status: 'unavailable', error: err?.message };
  }
}

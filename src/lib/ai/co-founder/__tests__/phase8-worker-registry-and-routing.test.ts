// src/lib/ai/co-founder/__tests__/phase8-worker-registry-and-routing.test.ts
//
// Phase 8 Contract & Regression Test Suite:
// Synchronize Worker Registry, Prompt Roster, and Routing Contracts (F-07).

jest.mock('server-only', () => ({}));

import {
  WorkerRegistry,
  workerRegistry,
  WORKER_ALIAS_MAP,
  resolveCanonicalWorkerId,
  getWorkerRosterPromptText,
} from '../workers/registry';
import { WorkerId } from '../workers/types';
import {
  getWorkerRegistryStatus,
  dispatchWorkerTask,
} from '../workers/dispatcher';
import { getCoFounderSystemPrompt } from '../brain';

// Mock Supabase service for prompt generation and telemetry
jest.mock('@/lib/ai/knowledge', () => ({
  buildKnowledgeContext: jest.fn(
    async () => 'LIVE STORE TELEMETRY: Normal operations'
  ),
  RUHVI_BUSINESS_KNOWLEDGE: {
    brand: {
      tagline: 'Modern luxury handcrafted jewellery',
    },
  },
}));

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: [], error: null }),
      insert: jest.fn().mockResolvedValue({ data: null, error: null }),
    })),
  })),
}));

describe('Phase 8 — Worker Registry, Prompt Synchronization, and Routing Contracts (F-07)', () => {
  const CANONICAL_16_WORKER_IDS: WorkerId[] = [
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

  // 1. All 16 workers are registered and resolve correctly
  it('registers all 16 canonical workers and resolves each to a valid worker instance', () => {
    const registry = new WorkerRegistry();
    const allWorkers = registry.getAllWorkers();

    expect(allWorkers).toHaveLength(16);

    CANONICAL_16_WORKER_IDS.forEach((id) => {
      const worker = registry.getWorker(id);
      expect(worker).toBeDefined();
      expect(worker?.id).toBe(id);
      expect(worker?.name).toBeTruthy();
      expect(worker?.priority).toBeTruthy();

      const def = worker?.getDefinition();
      expect(def).toBeDefined();
      expect(def?.id).toBe(id);
      expect(def?.role).toBeTruthy();
      expect(def?.responsibilities.length).toBeGreaterThan(0);
    });
  });

  // 2. All aliases map to valid canonical IDs
  it('maps all defined aliases to one of the 16 canonical worker IDs', () => {
    Object.entries(WORKER_ALIAS_MAP).forEach(([alias, targetId]) => {
      expect(CANONICAL_16_WORKER_IDS).toContain(targetId);
      const resolved = resolveCanonicalWorkerId(alias);
      expect(resolved).toBe(targetId);
    });
  });

  // 3. Operational status reports exactly 16 workers
  it('reports totalWorkers: 16 in getWorkerRegistryStatus() with registered statuses', () => {
    const status = getWorkerRegistryStatus();
    expect(status.totalWorkers).toBe(16);
    expect(status.workers).toHaveLength(16);

    const registeredIds = status.workers.map((w) => w.id);
    CANONICAL_16_WORKER_IDS.forEach((id) => {
      expect(registeredIds).toContain(id);
    });
  });

  // 4. getWorkerRosterPromptText generates all 16 workers
  it('generates 16-worker roster text from WorkerRegistry definitions', () => {
    const rosterText = getWorkerRosterPromptText();
    expect(rosterText).toContain('THE 16 SPECIALIZED AI AGENT WORKERS');
    expect(rosterText).toContain('worker_analytics_performance');
    expect(rosterText).toContain('worker_accounts_tax');
    expect(rosterText).toContain('worker_performance_intelligence');
    expect(rosterText).toContain('worker_security_intelligence');

    CANONICAL_16_WORKER_IDS.forEach((id) => {
      expect(rosterText).toContain(`'${id}'`);
    });
  });

  // 5. Co-Founder system prompt includes all 16 workers
  it('injects 16-worker roster into the live Co-Founder system prompt', async () => {
    const prompt = await getCoFounderSystemPrompt();
    expect(prompt).toContain('THE 16 SPECIALIZED AI AGENT WORKERS');
    expect(prompt).toContain('worker_performance_intelligence');
    expect(prompt).toContain('worker_security_intelligence');
  });

  // 6. Language & keyword routing tests: English, Bengali, Banglish
  it('routes English, Bengali, and Banglish representative tasks to the intended worker', () => {
    // Accounts / Tax
    expect(
      workerRegistry.findWorkerForTask(
        'আমাদের জিএসটি এবং ট্যাক্স হিসাব চেক করুন'
      ).id
    ).toBe('worker_accounts_tax');
    expect(
      workerRegistry.findWorkerForTask(
        'Calculate advance tax and input tax credit for FY26'
      ).id
    ).toBe('worker_accounts_tax');

    // Orders & Logistics
    expect(
      workerRegistry.findWorkerForTask(
        'অর্ডার ডেলিভারি ফেইল্ড এবং রিটার্ন স্ট্যাটাস'
      ).id
    ).toBe('worker_orders_logistics');
    expect(
      workerRegistry.findWorkerForTask('Track Shiprocket courier transit delay')
        .id
    ).toBe('worker_orders_logistics');

    // Inventory
    expect(
      workerRegistry.findWorkerForTask(
        'গহনার স্টক চেক করুন এবং রিরর্ডার প্ল্যান তৈরি করুন'
      ).id
    ).toBe('worker_inventory');
    expect(
      workerRegistry.findWorkerForTask(
        'Check low inventory stock levels in warehouse'
      ).id
    ).toBe('worker_inventory');

    // Support
    expect(
      workerRegistry.findWorkerForTask('গ্রাহকের অভিযোগ ও সাপোর্ট টিকেট').id
    ).toBe('worker_customer_support');

    // Security Intelligence
    expect(
      workerRegistry.findWorkerForTask('সাইবার সিকিউরিটি ও নিরাপত্তা অডিট').id
    ).toBe('worker_security_intelligence');
    expect(
      workerRegistry.findWorkerForTask(
        'Run vulnerability scan using trivy and check CVEs'
      ).id
    ).toBe('worker_security_intelligence');

    // Performance Intelligence
    expect(
      workerRegistry.findWorkerForTask(
        'ওয়ার্কার পারফরম্যান্স এবং স্টাফ অডিট স্কোর'
      ).id
    ).toBe('worker_performance_intelligence');
    expect(
      workerRegistry.findWorkerForTask(
        'Audit workforce performance and staff KPI scores'
      ).id
    ).toBe('worker_performance_intelligence');

    // SEO
    expect(
      workerRegistry.findWorkerForTask('রূহভি জুয়েলারি এসইও ও সার্চ র‍্যাংক')
        .id
    ).toBe('worker_seo');
  });

  // 7. Unknown or ambiguous tasks route to safe read-only analyticsWorker
  it('safely defaults ambiguous or unknown tasks to read-only analyticsWorker', () => {
    const worker = workerRegistry.findWorkerForTask(
      'xyz completely arbitrary non-existent inquiry'
    );
    expect(worker.id).toBe('worker_analytics_performance');
    expect(worker.getDefinition().isSystemWorker).toBe(false);
    expect(worker.getDefinition().permissionScope).not.toContain(
      'mcp_tools:write'
    );
  });

  // 8. Dispatcher telemetry records routing details
  it('records routing reason and confidence in dispatchTelemetry', async () => {
    // 1. Explicit ID
    const explicitRes = await dispatchWorkerTask('worker_seo', {
      task: 'Audit title tags',
    });
    expect(explicitRes.dispatchTelemetry?.routingReason).toBe('explicit_id');
    expect(explicitRes.dispatchTelemetry?.routingConfidence).toBe('high');

    // 2. Alias
    const aliasRes = await dispatchWorkerTask('seo', {
      task: 'Audit title tags',
    });
    expect(aliasRes.dispatchTelemetry?.routingReason).toBe('alias');
    expect(aliasRes.dispatchTelemetry?.routingConfidence).toBe('high');

    // 3. Dynamic semantic auto route
    const autoRes = await dispatchWorkerTask('auto', {
      task: 'Check GST returns for GSTR-3B',
    });
    expect(autoRes.dispatchTelemetry?.selectedWorkerId).toBe(
      'worker_accounts_tax'
    );
    expect(autoRes.dispatchTelemetry?.routingReason).toBe('semantic_keyword');

    // 4. Default fallback
    const fallbackRes = await dispatchWorkerTask('auto', {
      task: 'Tell me a story about ancient jewelry',
    });
    expect(fallbackRes.dispatchTelemetry?.selectedWorkerId).toBe(
      'worker_analytics_performance'
    );
    expect(fallbackRes.dispatchTelemetry?.routingReason).toBe(
      'default_fallback'
    );
    expect(fallbackRes.dispatchTelemetry?.routingConfidence).toBe('fallback');
  });
});

// src/lib/ai/co-founder/__tests__/phase6-worker-audit-cancellation.test.ts
//
// Regression tests for Phase 6 (F-06):
// Worker Audit Reliability, Cancellation Accuracy, Listener Cleanup, and Race Prevention.

jest.mock('server-only', () => ({}));

import { WorkerCollaborationGateway } from '../workers/collaboration-gateway';
import { WorkerRegistry } from '../workers/registry';
import {
  AIWorkerInterface,
  WorkerStructuredOutput,
  WorkerTaskInput,
} from '../workers/types';

const mockCollaborations: any[] = [];
let insertShouldThrow = false;
let insertError: { message: string } | null = null;

const mockUpdate = jest.fn(function (this: any, fields: any) {
  const filters: Record<string, any> = {};
  const builder: any = {
    eq: (col: string, val: any) => {
      filters[col] = val;
      return builder;
    },
    then: (resolve: any, reject?: any) => {
      let updatedCount = 0;
      mockCollaborations.forEach((record) => {
        const matches = Object.entries(filters).every(
          ([k, v]) => record[k] === v
        );
        if (matches) {
          Object.assign(record, fields);
          updatedCount++;
        }
      });
      return Promise.resolve({
        data: updatedCount > 0 ? [{ id: '1' }] : [],
        error: null,
      }).then(resolve, reject);
    },
  };
  return builder;
});

const mockInsert = jest.fn(async (row: any) => {
  if (insertShouldThrow) {
    throw new Error('Supabase network connection terminated');
  }
  if (insertError) {
    return { data: null, error: insertError };
  }
  mockCollaborations.push({
    ...row,
    id: `collab_${mockCollaborations.length + 1}`,
  });
  return { data: [{ id: `collab_${mockCollaborations.length}` }], error: null };
});

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      if (table === 'co_founder_worker_collaborations') {
        return {
          insert: mockInsert,
          update: mockUpdate,
        };
      }
      return {
        select: jest.fn().mockReturnThis(),
        limit: jest.fn().mockResolvedValue({ data: [], error: null }),
      };
    }),
  })),
}));

describe('Phase 6 — Worker Audit Reliability & Cancellation Accuracy (F-06)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCollaborations.length = 0;
    insertShouldThrow = false;
    insertError = null;
  });

  it('reports auditStatus = "persisted" when audit write succeeds', async () => {
    const res = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-audit-success',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check meta keywords',
      timeoutMs: 5000,
    });

    expect(res.status).toBe('success');
    expect(res.auditStatus).toBe('persisted');
    expect(mockInsert).toHaveBeenCalledTimes(1);
    expect(
      mockCollaborations.find((c) => c.correlation_id === 'corr-audit-success')
    ).toBeDefined();
  });

  it('reports auditStatus = "unavailable" when Supabase returns an error without throwing', async () => {
    insertError = { message: 'Database RLS policy rejected insert' };

    const res = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-audit-error',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check meta keywords',
      timeoutMs: 5000,
    });

    // Worker task itself still completes successfully
    expect(res.status).toBe('success');
    // But auditStatus truthfully surfaces degradation
    expect(res.auditStatus).toBe('unavailable');
  });

  it('reports auditStatus = "unavailable" when Supabase throws an exception', async () => {
    insertShouldThrow = true;

    const res = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-audit-throw',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check meta keywords',
      timeoutMs: 5000,
    });

    expect(res.status).toBe('success');
    expect(res.auditStatus).toBe('unavailable');
  });

  it('preserves distinct "cancelled" status when signal aborts before or during execution', async () => {
    // 1. Pre-aborted signal
    const preAbortedController = new AbortController();
    preAbortedController.abort('Pre-aborted by user');

    const preRes = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-cancelled-pre',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check meta keywords',
      timeoutMs: 5000,
      signal: preAbortedController.signal,
    });

    expect(preRes.status).toBe('cancelled');
    expect(preRes.status).not.toBe('failed');

    // 2. In-flight abort
    const slowWorker: AIWorkerInterface = {
      id: 'worker_inventory',
      name: 'Slow Mock Worker',
      priority: 'HIGH',
      getDefinition: () => ({ id: 'worker_inventory' }) as any,
      execute: async (input: WorkerTaskInput) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return {
          workerId: 'worker_inventory',
          workerName: 'Slow Mock Worker',
          task: input.task,
          findings: ['Finished'],
          evidence: [],
          problems: [],
          opportunities: [],
          recommendations: [],
          priority: 'low',
          expectedImpact: 'None',
          requiredAction: 'None',
          requiredApproval: false,
          executionStatus: 'executed',
          verification: 'Verified',
          missingCapabilities: [],
          executiveVoiceSummary: 'Done',
          timestamp: new Date().toISOString(),
        };
      },
    };

    const spy = jest
      .spyOn(WorkerRegistry.prototype, 'getWorker')
      .mockImplementation((id: string) => {
        if (id === 'worker_inventory') return slowWorker;
        return undefined;
      });

    const inFlightController = new AbortController();
    const inFlightPromise = WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-cancelled-inflight',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_inventory',
      task: 'Generate inventory report',
      timeoutMs: 5000,
      signal: inFlightController.signal,
    });

    // Abort after 50ms while worker is in-flight
    await new Promise((r) => setTimeout(r, 50));
    inFlightController.abort('User stopped generation');

    const inFlightRes = await inFlightPromise;
    expect(inFlightRes.status).toBe('cancelled');
    expect(inFlightRes.status).not.toBe('failed');

    spy.mockRestore();
  });

  it('cleans up parent abort listener in finally block upon completion', async () => {
    const controller = new AbortController();
    const addListenerSpy = jest.spyOn(controller.signal, 'addEventListener');
    const removeListenerSpy = jest.spyOn(
      controller.signal,
      'removeEventListener'
    );

    await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-listener-cleanup',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Audit category description',
      timeoutMs: 5000,
      signal: controller.signal,
    });

    expect(addListenerSpy).toHaveBeenCalledWith('abort', expect.any(Function), {
      once: true,
    });
    expect(removeListenerSpy).toHaveBeenCalledWith(
      'abort',
      expect.any(Function)
    );
  });

  it('redacts sensitive PII and API keys from task, findings, and errors before audit logging', async () => {
    await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-redaction-test',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Analyze user 4111 2222 3333 4444 with key AIzaSyA12345678901234567890',
      timeoutMs: 5000,
    });

    const recorded = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-redaction-test'
    );
    expect(recorded).toBeDefined();
    expect(recorded.task).not.toContain('4111 2222 3333 4444');
    expect(recorded.task).toContain('[REDACTED_CARD]');
    expect(recorded.task).not.toContain('AIzaSyA12345678901234567890');
    expect(recorded.task).toContain('[REDACTED_SECRET]');
  });
});

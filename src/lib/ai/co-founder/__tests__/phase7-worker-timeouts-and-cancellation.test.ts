// src/lib/ai/co-founder/__tests__/phase7-worker-timeouts-and-cancellation.test.ts
//
// Phase 7 Contract & Regression Test Suite:
// Worker Cancellation, Timeouts, Idempotency, and Durable Audit Logging (F-06).

jest.mock('server-only', () => ({}));

import { WorkerCollaborationGateway } from '../workers/collaboration-gateway';
import { ExecutionWorker } from '../workers/worker-11-execution';
import { WorkerRegistry } from '../workers/registry';
import {
  AIWorkerInterface,
  WorkerStructuredOutput,
  WorkerTaskInput,
} from '../workers/types';

// In-memory audit storage for testing
const mockCollaborations: any[] = [];
const mockUpdate = jest.fn(function (this: any, fields: any) {
  const filters: Record<string, any> = {};
  const builder: any = {
    eq: (col: string, val: any) => {
      filters[col] = val;
      return builder;
    },
    then: (resolve: any, reject?: any) => {
      mockCollaborations.forEach((record) => {
        const matches = Object.entries(filters).every(
          ([k, v]) => record[k] === v
        );
        if (matches) Object.assign(record, fields);
      });
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    },
  };
  return builder;
});

const mockInsert = jest.fn(async (row: any) => {
  mockCollaborations.push({
    ...row,
    id: `collab_${mockCollaborations.length + 1}`,
  });
  return { data: null, error: null };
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

// Mock action-engine and action-planner to observe whether mutations happen
const mockExecuteApprovedBusinessAction = jest.fn();
jest.mock('@/lib/ai/co-founder/action-engine', () => ({
  executeApprovedBusinessAction: (params: any) =>
    mockExecuteApprovedBusinessAction(params),
}));

const mockExecuteActionPlanToTaskManager = jest.fn();
jest.mock('@/lib/ai/co-founder/action-planner', () => ({
  executeActionPlanToTaskManager: (planId: string, userId: string) =>
    mockExecuteActionPlanToTaskManager(planId, userId),
}));

describe('Phase 7 — Worker Cancellation, Timeouts, and Audit Reliability (F-06)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCollaborations.length = 0;
  });

  // 1. Worker completes before timeout
  it('returns success and creates durable audit record when worker finishes before timeout', async () => {
    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-success',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Audit category meta tags',
      timeoutMs: 5000,
    });

    expect(result.status).toBe('success');
    expect(result.findings.length).toBeGreaterThan(0);
    expect(result.trace.durationMs).toBeGreaterThanOrEqual(0);

    // Verify durable audit log record
    expect(mockInsert).toHaveBeenCalledTimes(1);
    const auditRecord = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-p7-success'
    );
    expect(auditRecord).toBeDefined();
    expect(auditRecord.status).toBe('completed');
    expect(auditRecord.requester_id).toBe('co_founder');
    expect(auditRecord.target_worker_id).toBe('worker_seo');
  });

  // 2. Worker exceeds timeout
  it('records timeout status and triggers cancellation signal when timeout is exceeded', async () => {
    let observedSignal: AbortSignal | undefined;

    // Register a mock slow worker in registry
    const slowWorker: AIWorkerInterface = {
      id: 'worker_inventory',
      name: 'Slow Mock Worker',
      priority: 'HIGH',
      getDefinition: () => ({
        id: 'worker_inventory',
        name: 'Slow Mock Worker',
        role: 'Tester',
        objective: 'Test timeouts',
        priority: 'HIGH',
        responsibilities: [],
        requiredSkills: [],
        requiredTools: [],
        permissionScope: [],
        isSystemWorker: false,
      }),
      execute: async (input: WorkerTaskInput) => {
        observedSignal = input.signal;
        // Wait longer than timeoutMs
        await new Promise((resolve) => setTimeout(resolve, 300));
        return {
          workerId: 'worker_inventory',
          workerName: 'Slow Mock Worker',
          task: input.task,
          findings: ['Finished after delay'],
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
          executiveVoiceSummary: 'Slow worker voice summary',
          timestamp: new Date().toISOString(),
        };
      },
    };

    // Temporarily spy on registry.getWorker
    const origGetWorker = (WorkerRegistry.prototype as any).getWorker;
    jest
      .spyOn(WorkerRegistry.prototype, 'getWorker')
      .mockImplementation((id: string) => {
        if (id === 'worker_inventory') return slowWorker;
        return origGetWorker.call(this, id);
      });

    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-timeout',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_inventory',
      task: 'Inspect slow inventory batch',
      timeoutMs: 50, // Short timeout to trigger quickly
    });

    expect(result.status).toBe('timeout');
    expect(result.error).toContain('timed out');
    expect(observedSignal).toBeDefined();
    expect(observedSignal?.aborted).toBe(true);

    const auditRecord = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-p7-timeout'
    );
    expect(auditRecord).toBeDefined();
    expect(auditRecord.status).toBe('timeout');

    (WorkerRegistry.prototype.getWorker as jest.Mock).mockRestore();
  });

  // 3. Worker ignores cancellation -> post-timeout reconciliation
  it('reconciles late completion in audit record when worker ignores cancellation and finishes late', async () => {
    const lateWorker: AIWorkerInterface = {
      id: 'worker_inventory',
      name: 'Unstoppable Worker',
      priority: 'HIGH',
      getDefinition: () => ({
        id: 'worker_inventory',
        name: 'Unstoppable Worker',
        role: 'Tester',
        objective: 'Test reconciliation',
        priority: 'HIGH',
        responsibilities: [],
        requiredSkills: [],
        requiredTools: [],
        permissionScope: [],
        isSystemWorker: false,
      }),
      execute: async (input: WorkerTaskInput) => {
        // Ignores cancellation and resolves after 80ms
        await new Promise((resolve) => setTimeout(resolve, 80));
        return {
          workerId: 'worker_inventory',
          workerName: 'Unstoppable Worker',
          task: input.task,
          findings: ['Critical inventory discovery completed late'],
          evidence: ['Warehouse shelf scanned'],
          problems: [],
          opportunities: [],
          recommendations: ['Restock item'],
          priority: 'high',
          expectedImpact: 'None',
          requiredAction: 'None',
          requiredApproval: false,
          executionStatus: 'executed',
          verification: 'Verified',
          missingCapabilities: [],
          executiveVoiceSummary: 'Slow worker voice summary',
          timestamp: new Date().toISOString(),
        };
      },
    };

    jest
      .spyOn(WorkerRegistry.prototype, 'getWorker')
      .mockImplementation((id: string) => {
        if (id === 'worker_inventory') return lateWorker;
        return undefined;
      });

    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-reconcile',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_inventory',
      task: 'Late inventory reconciliation test',
      timeoutMs: 30,
    });

    expect(result.status).toBe('timeout');

    // Wait for the late completion hook (80ms + buffer)
    await new Promise((resolve) => setTimeout(resolve, 100));

    // Check that late completion reconciled in the audit database
    expect(mockUpdate).toHaveBeenCalled();
    const updatedRecord = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-p7-reconcile'
    );
    expect(updatedRecord).toBeDefined();
    expect(updatedRecord.status).toBe('completed');
    expect(JSON.stringify(updatedRecord.findings)).toContain(
      '[RECONCILED: completed after initial gateway timeout]'
    );

    (WorkerRegistry.prototype.getWorker as jest.Mock).mockRestore();
  });

  // 4. External cancellation signal
  it('immediately cancels without executing if external signal is already aborted', async () => {
    const abortController = new AbortController();
    abortController.abort(new Error('User closed dialog'));

    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-aborted-pre',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check page rankings',
      signal: abortController.signal,
    });

    expect(result.status).toBe('cancelled');
    expect(result.error).toContain('Operation cancelled');
  });

  // 5. Worker throws an error
  it('records failed status and persists error details when target worker throws', async () => {
    const failingWorker: AIWorkerInterface = {
      id: 'worker_analytics_performance',
      name: 'Failing Worker',
      priority: 'CRITICAL',
      getDefinition: () => ({}) as any,
      execute: async () => {
        throw new Error('Supabase pool exhausted');
      },
    };

    jest
      .spyOn(WorkerRegistry.prototype, 'getWorker')
      .mockImplementation((id: string) => {
        if (id === 'worker_analytics_performance') return failingWorker;
        return undefined;
      });

    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-failure',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_analytics_performance',
      task: 'Analyze traffic',
    });

    expect(result.status).toBe('failed');
    expect(result.error).toContain('Supabase pool exhausted');

    const auditRecord = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-p7-failure'
    );
    expect(auditRecord).toBeDefined();
    expect(auditRecord.status).toBe('failed');

    (WorkerRegistry.prototype.getWorker as jest.Mock).mockRestore();
  });

  // 6. Sensitive data redaction in gateway result and audit record
  it('redacts PAN, Aadhaar, Credit Card, and Bearer tokens before persisting audit record', async () => {
    const result = await WorkerCollaborationGateway.consultWorker({
      correlationId: 'corr-p7-redact-full',
      requesterWorkerId: 'co_founder',
      targetWorkerId: 'worker_seo',
      task: 'Check account for PAN ABCDE1234F, Aadhaar 1234 5678 9012, Card 4111 2222 3333 4444, and Bearer secret-token-long-12345',
      context: {
        apiKey: 'sk-secret-do-not-leak-12345',
        clientNote: 'Important customer',
      },
    });

    // Check gateway result
    expect(result.findings.some((f) => f.includes('ABCDE1234F'))).toBe(false);
    expect(result.findings.some((f) => f.includes('4111 2222'))).toBe(false);

    // Check database audit write
    const auditRecord = mockCollaborations.find(
      (c) => c.correlation_id === 'corr-p7-redact-full'
    );
    expect(auditRecord).toBeDefined();
    expect(auditRecord.task).not.toContain('ABCDE1234F');
    expect(auditRecord.task).toContain('[REDACTED_PAN]');
    expect(auditRecord.task).toContain('[REDACTED_AADHAAR]');
    expect(auditRecord.task).toContain('[REDACTED_CARD]');
    expect(auditRecord.task).toContain('[REDACTED_SECRET]');
  });

  // 7. ExecutionWorker respects cancellation signal and avoids executing mutations
  it('ExecutionWorker aborts and rejects execution before mutating state if signal is aborted', async () => {
    const worker = new ExecutionWorker();
    const abortController = new AbortController();
    abortController.abort(new Error('Client aborted mutation'));

    await expect(
      worker.execute({
        task: 'Execute approved coupon creation',
        signal: abortController.signal,
        parameters: {
          approval_id: 'app_123',
          action_type: 'create_coupon',
          action_payload: { code: 'SAVE50', discount_value: 50 },
          userScopes: ['admin'],
        },
      })
    ).rejects.toThrow('Worker execution aborted');

    expect(mockExecuteApprovedBusinessAction).not.toHaveBeenCalled();
    expect(mockExecuteActionPlanToTaskManager).not.toHaveBeenCalled();
  });
});

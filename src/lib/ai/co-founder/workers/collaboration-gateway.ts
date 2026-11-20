// src/lib/ai/co-founder/workers/collaboration-gateway.ts
//
// Central Orchestration Gateway for Worker-to-Worker and Co-Founder-to-Worker Consultations.
// Enforces loop prevention, maximum recursion depth, timeouts, cancellation propagation,
// post-timeout reconciliation, and durable, redacted audit logging.

import 'server-only';
import { WorkerId } from './types';
import {
  WorkerConsultationRequest,
  WorkerConsultationResult,
  WorkerConsultationStatus,
  MAX_COLLABORATION_DEPTH,
  DEFAULT_COLLABORATION_TIMEOUT_MS,
} from './collaboration-types';
import { WorkerRegistry, resolveCanonicalWorkerId } from './registry';
import { getServiceClient } from '@/lib/supabase/service';
import { redactSensitiveData, redactSensitiveObject } from '../security';

const registry = new WorkerRegistry();

export class WorkerCollaborationGateway {
  /**
   * Executes a governed consultation request from one worker (or Co-Founder) to another worker.
   */
  static async consultWorker(
    request: WorkerConsultationRequest
  ): Promise<WorkerConsultationResult> {
    const startedAt = Date.now();
    const depth = request.depth || 1;
    const timeoutMs = request.timeoutMs || DEFAULT_COLLABORATION_TIMEOUT_MS;

    const canonicalTargetId =
      resolveCanonicalWorkerId(request.targetWorkerId) ||
      (request.targetWorkerId as WorkerId);
    const canonicalRequesterId =
      request.requesterWorkerId === 'co_founder'
        ? 'co_founder'
        : resolveCanonicalWorkerId(request.requesterWorkerId) ||
          request.requesterWorkerId;

    // Guard 1: Recursion depth limit
    if (depth > MAX_COLLABORATION_DEPTH) {
      const res = this.buildResult(
        request,
        'rejected',
        [],
        [],
        [],
        'Recursion limit exceeded (max depth 2)',
        startedAt,
        depth,
        'Delegation depth limit reached'
      );
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        res
      );
      return res;
    }

    // Guard 2: Prevent self-delegation loop
    if (canonicalRequesterId === canonicalTargetId) {
      const res = this.buildResult(
        request,
        'rejected',
        [],
        [],
        [],
        'Self-delegation loop blocked',
        startedAt,
        depth,
        'Worker cannot consult itself'
      );
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        res
      );
      return res;
    }

    // Guard 3: Validate target worker exists
    const targetWorker = registry.getWorker(canonicalTargetId);
    if (!targetWorker) {
      const res = this.buildResult(
        request,
        'rejected',
        [],
        [],
        [],
        'Unknown target worker',
        startedAt,
        depth,
        `Target worker '${request.targetWorkerId}' is not registered`
      );
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        res
      );
      return res;
    }

    // Guard 4: External cancellation signal already triggered
    if (request.signal?.aborted) {
      const res = this.buildResult(
        request,
        'cancelled',
        [],
        [],
        [],
        'Consultation cancelled before execution',
        startedAt,
        depth,
        'Operation cancelled'
      );
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        res
      );
      return res;
    }

    // Guard 5: Timeout wrapper with cooperative cancellation (Section 5.4 & F-06)
    const abortController = new AbortController();
    if (request.signal) {
      request.signal.addEventListener(
        'abort',
        () => {
          abortController.abort(request.signal?.reason);
        },
        { once: true }
      );
    }

    let isTimedOut = false;
    let timer: NodeJS.Timeout | undefined;

    try {
      const sanitizedContext = redactSensitiveObject(request.context || {});

      // Pass signal through top-level declared field AND parameters for full compatibility
      const taskPromise = targetWorker.execute({
        task: request.task,
        signal: abortController.signal,
        parameters: {
          ...sanitizedContext,
          signal: abortController.signal,
        },
      });

      // Post-timeout reconciliation hook: if worker ignores cancellation or finishes late,
      // truthfully reconcile the outcome in durable records
      taskPromise.then(
        async (lateOutput) => {
          if (isTimedOut && lateOutput) {
            await WorkerCollaborationGateway.reconcileLateCompletion(
              request,
              canonicalRequesterId,
              canonicalTargetId,
              lateOutput,
              startedAt
            ).catch(() => {});
          }
        },
        () => {}
      );

      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          isTimedOut = true;
          abortController.abort(
            new Error(`Consultation timed out after ${timeoutMs}ms`)
          );
          reject(new Error(`Consultation timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (timer && typeof timer.unref === 'function') {
          timer.unref();
        }
      });

      const output = await Promise.race([taskPromise, timeoutPromise]);
      if (timer) clearTimeout(timer);

      if (isTimedOut) {
        throw new Error(`Consultation timed out after ${timeoutMs}ms`);
      }

      const result = this.buildResult(
        request,
        'success',
        output.findings || [],
        output.evidence || [],
        output.recommendations || [],
        undefined,
        startedAt,
        depth
      );

      // Await durable audit write
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        result
      ).catch((err) =>
        console.warn('[WorkerCollaborationGateway] Audit log error:', err)
      );

      return result;
    } catch (err: any) {
      if (timer) clearTimeout(timer);
      const isTimeout = isTimedOut || err.message?.includes('timed out');
      const isCancelled =
        (abortController.signal.aborted || err.name === 'AbortError') &&
        !isTimeout;
      const status: WorkerConsultationStatus = isTimeout
        ? 'timeout'
        : isCancelled
          ? 'cancelled'
          : 'failed';

      const result = this.buildResult(
        request,
        status,
        [],
        [],
        [],
        err.message,
        startedAt,
        depth,
        err.message
      );

      // Await durable audit write
      await this.logCollaboration(
        request,
        canonicalRequesterId,
        canonicalTargetId,
        result
      ).catch(() => {});

      return result;
    }
  }

  private static buildResult(
    request: WorkerConsultationRequest,
    status: WorkerConsultationStatus,
    findings: string[],
    evidence: string[],
    recommendations: string[],
    uncertainty?: string,
    startedAt = Date.now(),
    depth = 1,
    error?: string
  ): WorkerConsultationResult {
    const completedAt = Date.now();
    return {
      correlationId: request.correlationId,
      status,
      requesterWorkerId: request.requesterWorkerId,
      targetWorkerId: request.targetWorkerId,
      findings: (findings || []).map((f) => redactSensitiveData(String(f))),
      evidence: (evidence || []).map((e) => redactSensitiveData(String(e))),
      recommendations: (recommendations || []).map((r) =>
        redactSensitiveData(String(r))
      ),
      uncertainty: uncertainty ? redactSensitiveData(uncertainty) : undefined,
      trace: {
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date(completedAt).toISOString(),
        durationMs: completedAt - startedAt,
        depth,
      },
      error: error ? redactSensitiveData(error) : undefined,
    };
  }

  private static async logCollaboration(
    request: WorkerConsultationRequest,
    requesterId: string,
    targetWorkerId: string,
    result: WorkerConsultationResult
  ) {
    try {
      const supabase = getServiceClient();
      const dbStatus =
        result.status === 'success'
          ? 'completed'
          : result.status === 'timeout'
            ? 'timeout'
            : 'failed';

      const cleanTask = redactSensitiveData(request.task);
      const cleanFindings = Array.isArray(result.findings)
        ? result.findings.map((f) => redactSensitiveData(String(f)))
        : result.findings;

      await supabase.from('co_founder_worker_collaborations').insert({
        correlation_id: request.correlationId,
        requester_id: requesterId,
        target_worker_id: targetWorkerId,
        task: cleanTask,
        status: dbStatus,
        findings: cleanFindings,
        duration_ms: result.trace.durationMs,
      });
    } catch {
      // Safe fallback if audit database is unreachable
    }
  }

  private static async reconcileLateCompletion(
    request: WorkerConsultationRequest,
    requesterId: string,
    targetWorkerId: string,
    lateOutput: any,
    startedAt: number
  ) {
    try {
      const supabase = getServiceClient();
      const durationMs = Date.now() - startedAt;
      const rawFindings = Array.isArray(lateOutput?.findings)
        ? lateOutput.findings
        : [];
      const cleanFindings = rawFindings.map((f: any) =>
        redactSensitiveData(String(f))
      );
      cleanFindings.push(
        '[RECONCILED: completed after initial gateway timeout]'
      );

      await supabase
        .from('co_founder_worker_collaborations')
        .update({
          status: 'completed',
          findings: cleanFindings,
          duration_ms: durationMs,
        })
        .eq('correlation_id', request.correlationId)
        .eq('status', 'timeout');
    } catch {
      // Best-effort post-timeout reconciliation
    }
  }
}

import 'server-only';

import {
  AIWorkerInterface,
  WorkerDataSourceMode,
  WorkerDefinition,
  WorkerId,
  WorkerPriority,
  WorkerStructuredOutput,
  WorkerTaskInput,
  assertNotAborted,
} from './types';
import {
  verifyDueActionPlanOutcomes,
  getOutcomeAnalytics,
} from '@/lib/ai/co-founder/outcomes';
import { getStoreAnalytics } from '@/lib/ai/co-founder/analytics';
import { getServiceClient } from '@/lib/supabase/service';

export interface VerificationReportData {
  verifiedActionsCount: number;
  successRatePercent: number;
  status: 'verified' | 'inconclusive' | 'insufficient_data' | 'unavailable';
  confidenceNote?: string;
  conflictCount: number;
  regressionsDetected: string[];
  metricsDelta: {
    metric: string;
    before: number | string;
    after: number | string;
    changePercent?: number;
    verdict: 'improved' | 'neutral' | 'regressed';
  }[];
}

export class MonitoringVerificationWorker implements AIWorkerInterface {
  readonly id: WorkerId = 'worker_monitoring_verification';
  readonly name = 'Monitoring & Verification Worker';
  readonly priority: WorkerPriority = 'HIGH';

  getDefinition(): WorkerDefinition {
    return {
      id: this.id,
      name: this.name,
      role: 'Chief Quality Inspector & Closed-Loop Verification Officer',
      objective:
        'Continuously inspect executed business operations, compare pre vs post-change metrics, detect performance regressions, and report empirical closed-loop outcomes to the Co-Founder.',
      priority: this.priority,
      responsibilities: [
        'Inspect executed changes and action plans against authoritative database states',
        'Compare pre-change baseline metrics against post-change telemetry',
        'Verify whether executed actions resolved their intended business problem',
        'Detect regressions, conversion drops, or unintended operational side effects',
        'Calculate actual vs expected business ROI and success rates',
        'Record verified outcomes into learning loop and notify AI Co-Founder of results',
      ],
      requiredSkills: [
        'Closed-loop outcome verification',
        'Before/after metric delta analysis',
        'Regression testing & anomaly triage',
        'Learning loop feedback synthesis',
      ],
      requiredTools: [
        'get_outcome_analytics',
        'get_sales_analytics',
        'record_outcome_feedback',
      ],
      permissionScope: ['mcp_tools:read', 'mcp_tools:write'],
      isSystemWorker: true,
    };
  }

  async execute(input: WorkerTaskInput): Promise<WorkerStructuredOutput> {
    assertNotAborted(input.signal, input);
    const timestamp = new Date().toISOString();

    try {
      // 1. Run due action plan outcome verifications
      const verificationRun = await verifyDueActionPlanOutcomes().catch(() => ({
        verifiedCount: 0,
        plans: [],
      }));

      // 2. Fetch statistical outcome intelligence
      let rawOutcomeStats: any = null;
      let outcomeFetchFailed = false;
      let outcomeFetchError: string | null = null;

      try {
        rawOutcomeStats = await getOutcomeAnalytics(30);
      } catch (err: any) {
        outcomeFetchFailed = true;
        outcomeFetchError = err?.message || 'Database retrieval error';
        console.warn(
          '[Worker 12: Monitoring] Failed to retrieve outcome analytics:',
          outcomeFetchError
        );
      }

      const totalActionsExecuted: number = outcomeFetchFailed
        ? 0
        : (rawOutcomeStats?.totalActionsExecuted ??
          rawOutcomeStats?.totalOutcomesTracked ??
          0);
      const successRatePercent: number = outcomeFetchFailed
        ? 0
        : (rawOutcomeStats?.verifiedOutcomes?.successRatePercent ??
          rawOutcomeStats?.verifiedSuccessRate ??
          rawOutcomeStats?.actionExecutionSuccessRate ??
          0);
      const positiveCount: number = outcomeFetchFailed
        ? 0
        : (rawOutcomeStats?.verifiedOutcomes?.positiveCount ?? 0);
      const neutralCount: number = outcomeFetchFailed
        ? 0
        : (rawOutcomeStats?.verifiedOutcomes?.neutralCount ?? 0);
      const negativeCount: number = outcomeFetchFailed
        ? 0
        : (rawOutcomeStats?.verifiedOutcomes?.negativeCount ?? 0);
      const conflicts: any[] =
        !outcomeFetchFailed && Array.isArray(rawOutcomeStats?.conflicts)
          ? rawOutcomeStats.conflicts
          : [];

      const reportStatus: VerificationReportData['status'] = outcomeFetchFailed
        ? 'unavailable'
        : totalActionsExecuted === 0
          ? 'insufficient_data'
          : totalActionsExecuted < 5
            ? 'inconclusive'
            : 'verified';

      const sourceMode: WorkerDataSourceMode = outcomeFetchFailed
        ? 'unavailable'
        : reportStatus === 'insufficient_data'
          ? 'insufficient_data'
          : reportStatus === 'inconclusive'
            ? 'partial'
            : 'verified';

      const reportedSuccessRate: number =
        outcomeFetchFailed || totalActionsExecuted === 0
          ? 0
          : successRatePercent;

      const confidenceNote = outcomeFetchFailed
        ? 'Outcome analytics telemetry is unavailable due to an error fetching records from co_founder_outcomes.'
        : totalActionsExecuted === 0
          ? 'Zero recorded action executions in co_founder_outcomes ledger.'
          : totalActionsExecuted < 5
            ? `Sample size (${totalActionsExecuted} actions) is below minimum threshold (5); outcome success rate is marked INCONCLUSIVE.`
            : `Statistically validated over ${totalActionsExecuted} executed operations.`;

      // 3. Ingest fresh store analytics for before/after comparison
      const analytics = (await getStoreAnalytics({ timeframe: '30d' }).catch(
        () => null
      )) as any;

      const findings: string[] = [];
      const evidence: string[] = [];
      const problems: string[] = [];
      const opportunities: string[] = [];
      const recommendations: string[] = [];
      const regressionsDetected: string[] = [];

      if (outcomeFetchFailed) {
        findings.push(
          'Closed-loop outcome review: Outcome analytics telemetry is UNAVAILABLE due to a database retrieval error.'
        );
        evidence.push(
          'co_founder_outcomes database query failed or is currently unreachable; verified metrics cannot be confirmed.'
        );
        problems.push(
          'Outcome verification service is currently unreachable; cannot confirm success rate or regression status.'
        );
      } else if (totalActionsExecuted === 0) {
        findings.push(
          'Closed-loop outcome review: 0 executed actions evaluated; outcome tracking telemetry is INSUFFICIENT_DATA.'
        );
        evidence.push(
          'co_founder_outcomes database table currently contains zero recorded outcome records.'
        );
      } else if (totalActionsExecuted < 5) {
        findings.push(
          `Closed-loop outcome review: ${totalActionsExecuted} executed action${totalActionsExecuted === 1 ? '' : 's'} evaluated (${successRatePercent}% raw rate). Sample size is below minimum threshold (5); status is INCONCLUSIVE.`
        );
        evidence.push(
          `Authoritative outcome records: ${positiveCount} positive, ${neutralCount} neutral, ${negativeCount} underperformed.`
        );
        problems.push(
          `Insufficient outcome verification sample (${totalActionsExecuted} actions). Minimum 5 executed actions required to confirm reliable trend.`
        );
      } else {
        findings.push(
          `Closed-loop outcome review: ${totalActionsExecuted} executed actions evaluated with an ${successRatePercent}% verified success rate.`
        );
        evidence.push(
          `Authoritative outcome records: ${positiveCount} confirmed positive impact, ${neutralCount} neutral, ${negativeCount} underperformed.`
        );
      }

      // Ingest recent execution ledger records from co_founder_action_plans
      try {
        const supabase = getServiceClient();
        const { data: recentPlans } = await supabase
          .from('co_founder_action_plans')
          .select('id, title, status, execution_status')
          .order('created_at', { ascending: false })
          .limit(10);

        if (recentPlans && recentPlans.length > 0) {
          evidence.push(
            `Execution ledger audit: Sampled ${recentPlans.length} records from co_founder_action_plans (e.g. "${recentPlans[0].title}" - status: ${recentPlans[0].status}).`
          );
        }
      } catch {
        // Degrade gracefully if Supabase client is mocked without action_plans table
      }

      if (verificationRun.verifiedCount > 0) {
        findings.push(
          `Verified ${verificationRun.verifiedCount} due action plans against live database state in current cycle.`
        );
      }

      // Analyze regressions
      const metricsDelta: VerificationReportData['metricsDelta'] = [];

      if (analytics?.comparison) {
        const revGrowth =
          analytics.comparison.revenueGrowthPercent ??
          analytics.comparisons?.revenue?.percentageChange ??
          0;
        const orderGrowth =
          analytics.comparison.orderGrowthPercent ??
          analytics.comparisons?.orders?.percentageChange ??
          0;
        const baselineRev =
          analytics.comparison.baselineRevenue ??
          analytics.comparisons?.revenue?.baseline ??
          0;
        const currentRev =
          analytics.currentPeriod?.totalRevenue ??
          analytics.kpis?.totalRevenue ??
          0;
        const baselineOrders =
          analytics.comparison.baselineOrders ??
          analytics.comparisons?.orders?.baseline ??
          0;
        const currentOrders =
          analytics.currentPeriod?.totalOrders ??
          analytics.kpis?.totalOrders ??
          0;

        metricsDelta.push({
          metric: 'Revenue Growth',
          before: `₹${Number(baselineRev).toLocaleString('en-IN')}`,
          after: `₹${Number(currentRev).toLocaleString('en-IN')}`,
          changePercent: Number(revGrowth.toFixed(1)),
          verdict: revGrowth >= 0 ? 'improved' : 'regressed',
        });

        metricsDelta.push({
          metric: 'Order Volume',
          before: baselineOrders,
          after: currentOrders,
          changePercent: Number(orderGrowth.toFixed(1)),
          verdict: orderGrowth >= 0 ? 'improved' : 'regressed',
        });

        if (revGrowth < -10) {
          regressionsDetected.push(
            `Revenue declined by ${Math.abs(revGrowth).toFixed(1)}% post-intervention.`
          );
        }
      }

      if (conflicts.length > 0) {
        for (const conf of conflicts) {
          problems.push(
            `Outcome Conflict: Plan "${conf.plan_title}" realized ${conf.actual_value} vs projected ${conf.target_value} (Shortfall: ${conf.shortfall_percent}%).`
          );
          evidence.push(
            `Conflict logged in co_founder_outcomes (Shortfall exceeds 25% tolerance threshold).`
          );
        }
      }

      if (regressionsDetected.length > 0) {
        for (const reg of regressionsDetected) {
          problems.push(`Performance Regression Detected: ${reg}`);
        }
        recommendations.push(
          'Trigger emergency Co-Founder review on recent operational changes and consider rolling back recent price or promotional tests.'
        );
      } else {
        recommendations.push(
          'Executed changes successfully verified with positive delta. Persist verified learnings into long-term business memory.'
        );
      }

      const priority =
        regressionsDetected.length > 0
          ? 'critical'
          : problems.length > 0
            ? 'high'
            : 'medium';

      const voiceSummary = outcomeFetchFailed
        ? 'Monitoring and verification: Outcome telemetry is currently UNAVAILABLE due to a data retrieval error. System health cannot be confirmed.'
        : totalActionsExecuted === 0
          ? 'Monitoring and verification complete. Outcome telemetry is currently in INSUFFICIENT_DATA state with 0 tracked outcomes; no success rates have been fabricated.'
          : totalActionsExecuted < 5
            ? `Monitoring and verification complete. Analyzed ${totalActionsExecuted} executed actions with ${successRatePercent}% raw success; result is inconclusive due to small sample size.`
            : `Monitoring and verification complete. Overall executed action success rate is ${successRatePercent}%. ` +
              (regressionsDetected.length > 0
                ? `Alert: A performance regression was detected: ${regressionsDetected[0]}. Investigation recommended.`
                : 'All executed operations are performing within expected positive bounds with zero regression.');

      const reportData: VerificationReportData = {
        verifiedActionsCount: totalActionsExecuted,
        successRatePercent: reportedSuccessRate,
        status: reportStatus,
        confidenceNote,
        conflictCount:
          conflicts.length || rawOutcomeStats?.conflictedOutcomes || 0,
        regressionsDetected,
        metricsDelta,
      };

      return {
        workerId: this.id,
        workerName: this.name,
        task: input.task,
        sourceMode,
        findings,
        evidence,
        problems,
        opportunities,
        recommendations,
        priority,
        expectedImpact:
          'Ensure strict accountability for all AI-driven actions and prevent silent business regressions.',
        requiredAction:
          regressionsDetected.length > 0
            ? 'Initiate rollback or strategy realignment on underperforming actions'
            : 'Maintain closed-loop outcome verification schedule',
        requiredApproval: false,
        executionStatus: 'not_required',
        verification:
          'Confirm outcome statuses in co_founder_outcomes and long-term memory updates.',
        missingCapabilities: [],
        data: reportData,
        executiveVoiceSummary: voiceSummary,
        timestamp,
      };
    } catch (err: any) {
      return {
        workerId: this.id,
        workerName: this.name,
        task: input.task,
        sourceMode: 'unavailable',
        findings: ['Monitoring and verification encountered an error.'],
        evidence: [err.message],
        problems: [`Failed to verify outcomes: ${err.message}`],
        opportunities: [],
        recommendations: [
          'Check outcome tracking tables and analytics services.',
        ],
        priority: 'high',
        expectedImpact: 'Restore verification observability',
        requiredAction: 'Resolve monitoring query error',
        requiredApproval: false,
        executionStatus: 'failed',
        verification: 'Re-run monitoring worker task.',
        missingCapabilities: [],
        executiveVoiceSummary: `Monitoring worker encountered an issue: ${err.message}`,
        timestamp,
      };
    }
  }
}

export const monitoringWorker = new MonitoringVerificationWorker();

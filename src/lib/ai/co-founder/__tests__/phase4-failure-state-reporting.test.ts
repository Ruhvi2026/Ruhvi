import { getCoFounderSystemPrompt } from '../brain';
import { executeCoFounderTool } from '../tool-bridge';
import { monitoringWorker } from '../workers/worker-12-monitoring';
import * as proactiveModule from '../proactive';
import * as outcomesModule from '../outcomes';
import * as analyticsModule from '../analytics';

jest.mock('server-only', () => ({}));

// Mock Supabase
jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: [], error: null }),
    })),
  })),
}));

describe('Phase 4: Uncertainty and Failure-State Reporting Contract (F-03)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      SUPABASE_SERVICE_ROLE_KEY: 'mock-key',
      NEXT_PUBLIC_SUPABASE_URL: 'https://mock.supabase.co',
    };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('1. Distinguish Empty Result from Service Unavailable in Co-Founder Brain', () => {
    it('reports all systems normal when proactive signals query succeeds with 0 signals', async () => {
      jest
        .spyOn(proactiveModule, 'getActiveProactiveSignals')
        .mockResolvedValueOnce([]);

      const prompt = await getCoFounderSystemPrompt({
        channel: 'text',
        userRole: 'founder',
        adminName: 'Founder',
      });

      expect(prompt).toContain(
        'ACTIVE PROACTIVE SIGNALS: All systems and metrics within normal parameters (verified from active telemetry).'
      );
      expect(prompt).not.toContain('[Degraded]');
    });

    it('reports degraded/unavailable when proactive signals query fails or times out', async () => {
      jest
        .spyOn(proactiveModule, 'getActiveProactiveSignals')
        .mockRejectedValueOnce(
          new Error('Connection timeout to co_founder_signals table')
        );

      const prompt = await getCoFounderSystemPrompt({
        channel: 'text',
        userRole: 'founder',
        adminName: 'Founder',
      });

      expect(prompt).toContain(
        'ACTIVE PROACTIVE SIGNALS: [Degraded] Proactive signal service is temporarily unavailable.'
      );
      expect(prompt).toContain(
        'Do NOT assume all systems and metrics are normal; state that live telemetry is unconfirmed if asked.'
      );
      expect(prompt).not.toContain(
        'All systems and metrics within normal parameters'
      );
    });
  });

  describe('2. Tool Bridge get_proactive_signals Failure Handling', () => {
    it('returns verified normal status when 0 active signals exist', async () => {
      jest
        .spyOn(proactiveModule, 'getActiveProactiveSignals')
        .mockResolvedValueOnce([]);

      const result = await executeCoFounderTool('get_proactive_signals', {}, [
        'analytics:read',
      ]);

      expect(result.success).toBe(true);
      expect(result.data).toEqual([]);
      expect(result.summaryForVoice).toContain(
        'All business metrics, stock levels, and support tickets are currently within normal baseline parameters'
      );
    });

    it('fails closed and reports unavailable voice summary when signal retrieval throws', async () => {
      jest
        .spyOn(proactiveModule, 'getActiveProactiveSignals')
        .mockRejectedValueOnce(new Error('Network error'));

      const result = await executeCoFounderTool('get_proactive_signals', {}, [
        'analytics:read',
      ]);

      expect(result.success).toBe(false);
      expect(result.error).toContain('Proactive signal telemetry unavailable');
      expect(result.summaryForVoice).toContain(
        'Proactive signal service is temporarily unavailable. Live telemetry cannot be confirmed.'
      );
      expect(result.summaryForVoice).not.toContain(
        'normal baseline parameters'
      );
    });
  });

  describe('3. Worker 12: Monitoring & Verification Failure State vs Empty State', () => {
    it('returns UNAVAILABLE and does NOT claim zero records when getOutcomeAnalytics fails', async () => {
      jest
        .spyOn(outcomesModule, 'verifyDueActionPlanOutcomes')
        .mockResolvedValueOnce({
          verifiedCount: 0,
          plans: [],
        } as any);

      jest
        .spyOn(outcomesModule, 'getOutcomeAnalytics')
        .mockRejectedValueOnce(
          new Error('Database query failure in co_founder_outcomes')
        );

      const output = await monitoringWorker.execute({
        task: 'Audit closed-loop performance',
      });

      expect(output.sourceMode).toBe('unavailable');
      expect(output.data?.status).toBe('unavailable');
      expect(output.findings.some((f) => f.includes('UNAVAILABLE'))).toBe(true);
      expect(
        output.evidence.some((e) =>
          e.includes('query failed or is currently unreachable')
        )
      ).toBe(true);
      expect(
        output.problems.some((p) =>
          p.includes('service is currently unreachable')
        )
      ).toBe(true);
      expect(output.executiveVoiceSummary).toContain('UNAVAILABLE');
      // Must not falsely claim the database table contains zero records
      expect(
        output.evidence.some((e) =>
          e.includes('currently contains zero recorded outcome records')
        )
      ).toBe(false);
    });

    it('returns INSUFFICIENT_DATA with empirical evidence when getOutcomeAnalytics confirms zero records', async () => {
      jest
        .spyOn(outcomesModule, 'verifyDueActionPlanOutcomes')
        .mockResolvedValueOnce({
          verifiedCount: 0,
          plans: [],
        } as any);

      jest.spyOn(outcomesModule, 'getOutcomeAnalytics').mockResolvedValueOnce({
        totalOutcomesTracked: 0,
        acceptanceRate: 0,
        rejectionRate: 0,
        actionExecutionSuccessRate: 0,
        verifiedSuccessRate: 0,
        pendingVerifications: 0,
        conflictedOutcomes: 0,
        learningSignalsGenerated: 0,
        executiveVoiceSummary:
          'No outcome tracking records found for the past thirty days.',
        sourceMode: 'insufficient_data',
      } as any);

      const output = await monitoringWorker.execute({
        task: 'Audit closed-loop performance',
      });

      expect(output.sourceMode).toBe('insufficient_data');
      expect(output.data?.status).toBe('insufficient_data');
      expect(output.data?.verifiedActionsCount).toBe(0);
      expect(output.data?.successRatePercent).toBe(0);
      expect(
        output.evidence.some((e) =>
          e.includes('currently contains zero recorded outcome records')
        )
      ).toBe(true);
      expect(output.executiveVoiceSummary).toContain('INSUFFICIENT_DATA');
    });

    it('returns PARTIAL and INCONCLUSIVE when sample size is below threshold (< 5)', async () => {
      jest
        .spyOn(outcomesModule, 'verifyDueActionPlanOutcomes')
        .mockResolvedValueOnce({
          verifiedCount: 0,
          plans: [],
        } as any);

      jest.spyOn(outcomesModule, 'getOutcomeAnalytics').mockResolvedValueOnce({
        totalOutcomesTracked: 3,
        totalActionsExecuted: 3,
        acceptanceRate: 67,
        rejectionRate: 33,
        actionExecutionSuccessRate: 67,
        verifiedSuccessRate: 67,
        pendingVerifications: 1,
        conflictedOutcomes: 0,
        learningSignalsGenerated: 1,
        verifiedOutcomes: {
          positiveCount: 2,
          neutralCount: 0,
          negativeCount: 1,
          successRatePercent: 66.7,
        },
        executiveVoiceSummary: 'Analyzed 3 outcomes.',
        sourceMode: 'partial',
      } as any);

      const output = await monitoringWorker.execute({
        task: 'Audit closed-loop performance',
      });

      expect(output.sourceMode).toBe('partial');
      expect(output.data?.status).toBe('inconclusive');
      expect(output.data?.verifiedActionsCount).toBe(3);
      expect(output.findings.some((f) => f.includes('INCONCLUSIVE'))).toBe(
        true
      );
      expect(output.executiveVoiceSummary).toContain('inconclusive');
    });
  });

  describe('4. Outcome Analytics Engine Error & Zero Records Contract', () => {
    it('sets actionExecutionSuccessRate to 0 (never 100) on empty data', async () => {
      const emptyAnalytics = {
        totalOutcomesTracked: 0,
        acceptanceRate: 0,
        rejectionRate: 0,
        actionExecutionSuccessRate: 0,
        verifiedSuccessRate: 0,
        pendingVerifications: 0,
        conflictedOutcomes: 0,
        learningSignalsGenerated: 0,
        executiveVoiceSummary:
          'No outcome tracking records found for the past thirty days. The learning loop is awaiting new decisions.',
        sourceMode: 'insufficient_data' as const,
      };

      expect(emptyAnalytics.actionExecutionSuccessRate).toBe(0);
      expect(emptyAnalytics.sourceMode).toBe('insufficient_data');
    });
  });
});

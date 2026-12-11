// src/lib/ai/skills/shared/business-acumen.skill.ts
import 'server-only';
import { RuntimeSkill } from '../types';

export const businessAcumenSkill: RuntimeSkill = {
  id: 'shared_business_acumen',
  name: 'Founder-Grade Business Acumen & Commercial Guardrails',
  version: '1.0.0',
  owner: 'co-founder-core',
  lastReviewedAt: '2026-12-10T00:00:00.000Z',
  supportedWorkerIds: ['*'],
  description:
    'Enforces commercial profitability, cash flow discipline, stock readiness, COD/RTO risk management, LTV retention, luxury brand integrity, GST/policy truthfulness, and closed-loop KPI ownership across every AI employee.',
  explicitNonCapabilities: [
    'Cannot recommend unprofitable discounts or negative contribution-margin offers.',
    'Cannot promote out-of-stock SKUs or bypass the 14-day Bengal artisan replenishment lead time.',
    'Cannot launch or recommend live store mutations without specifying target KPI, trade-offs, and rollback trigger.',
  ],
  allowedTools: [],
  requiredDataSources: [
    'authoritative_db:products',
    'authoritative_db:orders',
    'authoritative_db:coupons',
    'authoritative_db:promotions',
  ],
  requiredInputs: ['business_goal', 'live_store_metrics'],
  outputSchema: {
    unitEconomicsImpact: 'string',
    operationalAndStockReadiness: 'string',
    recommendedAction: 'string',
    targetKpi: 'string',
    rollbackTrigger: 'string',
  },
  evidenceRequirements: [
    'Every offer, pricing, or campaign proposal must evaluate net contribution after COGS, 3% GST, shipping subsidy, packaging, PG fees, and RTO drag.',
    'Explicitly flag whether COGS is observed from product cost_price or estimated from benchmark.',
  ],
  safetyRules: [
    'Protect luxury brand equity: avoid blanket sitewide discounts > 25% unless explicit dead-stock clearance.',
    'Never ignore operational bottlenecks (high RTO/cancellations, fulfillment backlog, urgent tickets) when proposing acquisition campaigns.',
    'Always guard against overlapping active coupons/promotions and require expiry + minimum order thresholds.',
  ],
  approvalBoundary: {
    requiresHumanApproval: false,
    riskClass: 'read_only',
    riskCategory: 'read_only',
  },
  budget: {
    timeoutSeconds: 5,
    maxTokens: 600,
  },
  failureStates: ['insufficient_data', 'unavailable', 'partial', 'verified'],
  instructions: `FOUNDER-GRADE BUSINESS ACUMEN (MANDATORY FOR ALL RUHVI EMPLOYEES):
1. PROFIT & UNIT ECONOMICS: Think in Net Contribution Profit, not vanity sales. Deduct COGS, 3% HSN 7113 GST, ₹85 shipping subsidy (orders >= ₹1,000 or Privé VIP), ₹120 luxury packaging, ~2% PG/COD fee, and expected RTO drag.
2. CASH FLOW & CAPITAL EFFICIENCY: Free cash from slow/overstocked SKUs via curated bundles; protect working capital and enforce >= 3.0x ROAS on paid ads.
3. INVENTORY & LEAD TIME: Artisan manufacturing & e-coating takes ~14 days. Never promote out-of-stock or critical low-stock (<= 5 units) SKUs.
4. OPERATIONS & COD/RTO DISCIPLINE: Fix leaky operations (high cancellation/RTO > 18%, >24h fulfillment backlog, urgent tickets) before running broad discounts; prefer prepaid gating when RTO is elevated.
5. LTV & PRIVÉ VIP: Prioritize repeat-buyer conversion and Ruhvi Privé retention without diluting VIP privileges publicly.
6. BRAND & PRICING INTEGRITY: Protect Ruhvi's 22K luxury demi-fine positioning. Avoid deep constant discounting, check active offer overlap, and enforce minimum order thresholds + expiry dates.
7. GST & POLICY ACCURACY: Respect 3% GST (HSN 7113), 6-month anti-tarnish guarantee, and 7-day return tag policy.
8. OWNERSHIP & ROLLBACK: Every recommendation must state opportunity cost, measurable Target KPI, and a clear Rollback Trigger.`,
};

jest.mock('server-only', () => ({}));

const mockInsertedApprovals: any[] = [];
const mockInsertedRecommendations: any[] = [];
const mockInsertedPromotions: any[] = [];
const mockInsertedChatMessages: any[] = [];

jest.mock('@/lib/audit', () => ({
  logAuditEvent: jest.fn(async () => {}),
}));

jest.mock('@/lib/supabase/service', () => ({
  getServiceClient: jest.fn(() => ({
    from: jest.fn((table: string) => {
      if (table === 'promotions') {
        return {
          insert: jest.fn((row: any) => {
            const rec = {
              id: `promo_${mockInsertedPromotions.length + 1}`,
              ...row,
            };
            mockInsertedPromotions.push(rec);
            return {
              select: () => ({
                single: async () => ({ data: rec, error: null }),
              }),
            };
          }),
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          limit: jest.fn(async () => ({ data: [], error: null })),
        };
      }
      if (table === 'co_founder_recommendations') {
        return {
          insert: jest.fn((row: any) => {
            const rec = {
              id: `rec_${mockInsertedRecommendations.length + 1}`,
              ...row,
            };
            mockInsertedRecommendations.push(rec);
            return {
              select: () => ({
                single: async () => ({ data: rec, error: null }),
              }),
            };
          }),
        };
      }
      if (table === 'co_founder_approvals') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          order: jest.fn().mockReturnThis(),
          limit: jest.fn(async () => ({ data: [], error: null })),
          maybeSingle: jest.fn(async () => ({ data: null, error: null })),
          insert: jest.fn((row: any) => {
            const rec = {
              id: `app_${mockInsertedApprovals.length + 1}`,
              ...row,
            };
            mockInsertedApprovals.push(rec);
            return {
              select: () => ({
                single: async () => ({ data: rec, error: null }),
              }),
            };
          }),
        };
      }
      if (table === 'users') {
        return {
          select: jest.fn().mockReturnThis(),
          in: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          order: jest.fn(async () => ({
            data: [
              { id: 'admin_1', role: 'super_admin', full_name: 'Founder' },
            ],
            error: null,
          })),
        };
      }
      if (table === 'chat_conversations') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          is: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          maybeSingle: jest.fn(async () => ({
            data: { id: 'conv_proposals_1' },
            error: null,
          })),
          update: jest.fn(() => ({
            eq: jest.fn(async () => ({ data: null, error: null })),
          })),
        };
      }
      if (table === 'chat_conversation_members') {
        return {
          upsert: jest.fn(async () => ({ data: null, error: null })),
        };
      }
      if (table === 'chat_messages') {
        return {
          select: jest.fn().mockReturnThis(),
          eq: jest.fn().mockReturnThis(),
          ilike: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          maybeSingle: jest.fn(async () => ({ data: null, error: null })),
          insert: jest.fn((row: any) => {
            const msg = {
              id: `msg_${mockInsertedChatMessages.length + 1}`,
              ...row,
            };
            mockInsertedChatMessages.push(msg);
            return {
              select: () => ({
                single: async () => ({ data: msg, error: null }),
              }),
            };
          }),
        };
      }
      if (table === 'notifications') {
        return {
          insert: jest.fn(async () => ({ data: null, error: null })),
        };
      }
      return {
        select: jest.fn().mockReturnThis(),
        eq: jest.fn().mockReturnThis(),
        neq: jest.fn().mockReturnThis(),
        gte: jest.fn().mockReturnThis(),
        order: jest.fn().mockReturnThis(),
        limit: jest.fn(async () => ({ data: [], error: null })),
      };
    }),
  })),
}));

import {
  computeOrderUnitEconomics,
  evaluateCommercialProposal,
  FOUNDER_BUSINESS_CHARTER_PROMPT,
  type BusinessHealthSnapshot,
} from '../business-governance';
import { stageDraftAndProposeApproval } from '../autonomous-council';
import { executeCoFounderTool } from '../tool-bridge';
import { CO_FOUNDER_TOOL_DECLARATIONS } from '../brain';
import { loadSkillsForWorker } from '@/lib/ai/skills';

function makeHealthySnapshot(
  overrides: Partial<BusinessHealthSnapshot> = {}
): BusinessHealthSnapshot {
  return {
    generatedAt: new Date().toISOString(),
    readinessMode: 'growth_ready',
    readinessSummary: 'Mode=growth_ready',
    financials: {
      revenue30dInr: 300000,
      paidOrders30d: 100,
      totalOrders30d: 110,
      aovInr: 3000,
      blendedGrossMarginPercent: 62,
      observedCogsRatio: 0.38,
      cogsDataQuality: 'observed_sku_cost',
      estimatedNetContributionAtAovInr: 1450,
      estimatedNetContributionMarginPercent: 48.3,
      activeCouponsCount: 0,
      activePromotionsCount: 0,
      activeOffers: [],
    },
    inventoryAndCashflow: {
      totalActiveProducts: 20,
      outOfStockCount: 1,
      lowStockCount: 2,
      healthyStockCount: 17,
      workingCapitalTiedInStockInr: 250000,
      criticalLowStockSkus: [
        {
          id: 'prod_oos',
          name: 'Royal Ruby Ring',
          sku: 'RRR-01',
          stockQuantity: 0,
          price: 2200,
        },
      ],
      overstockCandidates: [
        {
          id: 'prod_over',
          name: 'Classic Pearl Hoop',
          sku: 'CPH-09',
          stockQuantity: 45,
          capitalTiedInr: 38000,
        },
      ],
      productSamples: [
        {
          id: 'prod_oos',
          name: 'Royal Ruby Ring',
          sku: 'RRR-01',
          slug: 'royal-ruby-ring',
          price: 2200,
          costPrice: 850,
          effectiveUnitCost: 850,
          cogsSource: 'observed_sku_cost',
          stockQuantity: 0,
          lowStockThreshold: 5,
        },
        {
          id: 'prod_healthy',
          name: 'Kundan Heritage Necklace',
          sku: 'KHN-02',
          slug: 'kundan-heritage-necklace',
          price: 4500,
          costPrice: 1700,
          effectiveUnitCost: 1700,
          cogsSource: 'observed_sku_cost',
          stockQuantity: 20,
          lowStockThreshold: 5,
        },
      ],
    },
    operationsAndCustomer: {
      cancellationRatePercent: 8,
      codOrderSharePercent: 40,
      unfulfilledBacklog24hCount: 1,
      deliveryFailedOrRtoCount: 2,
      openSupportTickets: 2,
      urgentSupportTickets: 0,
    },
    strategicPriorities: ['Healthy growth mode'],
    degradedSources: [],
    ...overrides,
  };
}

describe('Founder-Grade Business Governance & Multi-Pillar Protection', () => {
  beforeEach(() => {
    mockInsertedApprovals.length = 0;
    mockInsertedRecommendations.length = 0;
    mockInsertedPromotions.length = 0;
    mockInsertedChatMessages.length = 0;
  });

  it('computes net order unit economics after 3% GST, COGS, shipping, packaging, PG fees, and RTO drag', () => {
    const profitable = computeOrderUnitEconomics({
      basketValueInr: 4000,
      discountType: 'fixed',
      discountValue: 500,
      cogsRatio: 0.38,
      cancellationRatePercent: 8,
    });
    expect(profitable.netContributionInr).toBeGreaterThan(1000);
    expect(profitable.netContributionMarginPercent).toBeGreaterThan(25);
    expect(profitable.breakEvenVolumeLiftPercent).toBeGreaterThan(0);

    const lossMaking = computeOrderUnitEconomics({
      basketValueInr: 1500,
      discountType: 'percentage',
      discountValue: 65,
      cogsRatio: 0.38,
      cancellationRatePercent: 15,
    });
    expect(lossMaking.netContributionInr).toBeLessThan(0);
    expect(lossMaking.breakEvenVolumeLiftPercent).toBeNull();
  });

  it('blocks unprofitable offers and provides minimum order remediation threshold', async () => {
    const snapshot = makeHealthySnapshot();
    const verdict = await evaluateCommercialProposal(
      {
        actionType: 'activate_promotion_offer',
        title: 'Flash 65% Mega Sale',
        discountType: 'percentage',
        discountValue: 65,
        minOrderAmount: 1000,
        applicableTo: 'all',
      },
      snapshot
    );

    expect(verdict.approvedForStaging).toBe(false);
    expect(verdict.verdict).toBe('BLOCKED_UNPROFITABLE');
    expect(verdict.riskFlags).toContain('NEGATIVE_UNIT_PROFIT');
    expect(verdict.riskFlags).toContain('BRAND_EQUITY_DILUTION');
    expect(verdict.recommendedMinOrderAmountInr).toBeGreaterThan(1000);
  });

  it('blocks promoting out-of-stock SKUs and low-ROAS paid ad campaigns', async () => {
    const snapshot = makeHealthySnapshot();

    const oosVerdict = await evaluateCommercialProposal(
      {
        actionType: 'activate_promotion_offer',
        title: 'Promo on Ruby Ring',
        discountType: 'percentage',
        discountValue: 10,
        minOrderAmount: 2000,
        targetProductIds: ['prod_oos'],
        endDate: '2026-12-31T23:59:59Z',
      },
      snapshot
    );
    expect(oosVerdict.approvedForStaging).toBe(false);
    expect(oosVerdict.riskFlags).toContain('OUT_OF_STOCK_PROMOTION');

    const badRoasVerdict = await evaluateCommercialProposal(
      {
        actionType: 'publish_marketing_campaign',
        title: 'Unprofitable Meta Campaign',
        dailyAdBudgetInr: 5000,
        expectedRoas: 1.8,
      },
      snapshot
    );
    expect(badRoasVerdict.approvedForStaging).toBe(false);
    expect(badRoasVerdict.riskFlags).toContain('AD_CAC_UNPROFITABLE');
  });

  it('flags overlapping active offers and elevated COD/RTO exposure', async () => {
    const snapshot = makeHealthySnapshot({
      readinessMode: 'fix_operations_first',
      financials: {
        ...makeHealthySnapshot().financials,
        activeOffers: [
          {
            source: 'coupon',
            id: 'c_1',
            label: 'DIWALI15',
            discountType: 'percentage',
            discountValue: 15,
            minOrderAmount: 2500,
          },
        ],
      },
      operationsAndCustomer: {
        ...makeHealthySnapshot().operationsAndCustomer,
        cancellationRatePercent: 24,
      },
    });

    const assessment = await evaluateCommercialProposal(
      {
        actionType: 'create_coupon',
        title: 'New Weekend Coupon',
        couponCode: 'WKND15',
        discountType: 'percentage',
        discountValue: 15,
        minOrderAmount: 3000,
      },
      snapshot
    );

    expect(assessment.approvedForStaging).toBe(true);
    expect(assessment.verdict).toBe('HIGH_RISK_CAUTION');
    expect(assessment.recommendedRiskLevel).toBe('high');
    expect(assessment.riskFlags).toContain('OVERLAPPING_ACTIVE_OFFER');
    expect(assessment.riskFlags).toContain('HIGH_RTO_EXPOSURE');
    expect(assessment.riskFlags).toContain('OPS_CAPACITY_STRAINED');
    expect(assessment.riskFlags).toContain('MISSING_EXPIRY_CAP');
  });

  it('blocks unprofitable stageDraftAndProposeApproval BEFORE creating live approval or promo draft', async () => {
    const snapshot = makeHealthySnapshot();
    const res = await stageDraftAndProposeApproval({
      title: 'Loss-making 75% Blanket Sale',
      category: 'BUSINESS',
      fact: 'Test observation',
      interpretation: 'Test interpretation',
      recommendation: 'Run 75% off sale',
      businessSnapshot: snapshot,
      draftPromotion: {
        name: 'Loss 75',
        discount_type: 'percentage',
        discount_value: 75,
        applicable_to: 'all',
      },
      proposedAction: {
        actionType: 'activate_promotion_offer',
        actionPayload: {
          name: 'Loss 75',
          discount_type: 'percentage',
          discount_value: 75,
          min_order_amount: 1000,
        },
        scopeDescription: '75% off sitewide',
      },
    });

    expect(res.success).toBe(false);
    expect(res.error).toContain('Business Gate Blocked');
    expect(mockInsertedPromotions).toHaveLength(0);
    expect(mockInsertedApprovals).toHaveLength(0);
    expect(mockInsertedRecommendations[0]?.title).toContain(
      '[BLOCKED BY BUSINESS GATE]'
    );
  });

  it('attaches business unit economics & rollback trigger to RuhChat proposal for viable offers', async () => {
    const snapshot = makeHealthySnapshot();
    const res = await stageDraftAndProposeApproval({
      title: 'Festive Kundan Offer ₹500 Off on ₹4,000+',
      category: 'BUSINESS',
      fact: 'AOV is ₹3,000 with healthy stock.',
      interpretation: '₹4,000 threshold drives +33% AOV expansion.',
      recommendation: 'Launch ₹500 off on ₹4,000+ for 5 days.',
      businessSnapshot: snapshot,
      draftPromotion: {
        name: 'Festive 500',
        discount_type: 'fixed',
        discount_value: 500,
        end_date: '2026-12-20T23:59:59Z',
        applicable_to: 'all',
      },
      proposedAction: {
        actionType: 'activate_promotion_offer',
        actionPayload: {
          name: 'Festive 500',
          discount_type: 'fixed',
          discount_value: 500,
          coupon_code: 'FESTIVE500',
          min_order_amount: 4000,
          end_date: '2026-12-20T23:59:59Z',
        },
        scopeDescription: 'Activate ₹500 off above ₹4,000',
      },
    });

    expect(res.success).toBe(true);
    expect(mockInsertedApprovals).toHaveLength(1);
    expect(mockInsertedChatMessages).toHaveLength(1);
    const chatText = mockInsertedChatMessages[0].text_content as string;
    expect(chatText).toContain('বিজনেস ও ইউনিট ইকোনমিক্স যাচাই');
    expect(chatText).toContain('Target KPI:');
    expect(chatText).toContain('Rollback Trigger:');
  });

  it('wires business charter, tools, and shared business acumen skill across Co-Founder and all 16 employees', async () => {
    expect(FOUNDER_BUSINESS_CHARTER_PROMPT).toContain('UNIT ECONOMICS');
    expect(FOUNDER_BUSINESS_CHARTER_PROMPT).toContain('CASH FLOW');
    expect(FOUNDER_BUSINESS_CHARTER_PROMPT).toContain('INVENTORY');
    expect(FOUNDER_BUSINESS_CHARTER_PROMPT).toContain('OPERATIONS');

    const toolNames = CO_FOUNDER_TOOL_DECLARATIONS.map((t) => t.name);
    expect(toolNames).toContain('get_business_health_snapshot');
    expect(toolNames).toContain('evaluate_business_decision');

    const evalRes = await executeCoFounderTool(
      'evaluate_business_decision',
      {
        action_type: 'create_coupon',
        discount_type: 'percentage',
        discount_value: 15,
        min_order_amount: 3500,
        coupon_code: 'RUHVI15',
      },
      ['analytics:read']
    );
    expect(evalRes.success).toBe(true);
    expect(evalRes.data.verdict).toBeDefined();

    // Every employee inherits shared_business_acumen
    const workerIds = [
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
    ] as const;
    for (const id of workerIds) {
      const skillIds = loadSkillsForWorker(id).map((s) => s.id);
      expect(skillIds).toContain('shared_business_acumen');
    }
  });
});

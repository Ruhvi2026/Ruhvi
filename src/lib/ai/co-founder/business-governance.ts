import 'server-only';

import { getServiceClient } from '@/lib/supabase/service';
import { getStoreAnalytics } from './analytics';
import { getCategoryMarginBreakdown } from './catalog-intelligence';
import {
  simulateDecisionScenario,
  type SimulationFixture,
  type SimulationResult,
} from '@/lib/intelligence/decision-simulator';

/**
 * ============================================================================
 * RUHVI AUTONOMOUS BUSINESS GOVERNANCE & COMMERCIAL DECISION ENGINE
 * ============================================================================
 * Ensures AI Co-Founder, 16 AI Workers, and OpenJarvis operate like real
 * business owners across all 8 foundational pillars—never launching
 * loss-making offers, promoting out-of-stock SKUs, stacking coupons,
 * hurting brand equity, or pouring ad budget into an operational bottleneck.
 */

export const RUHVI_UNIT_ECONOMICS_BASELINE = {
  gstRatePercent: 3, // HSN 7113 Jewellery GST
  freeShippingThresholdInr: 1000, // Orders >= ₹1,000 receive free shipping
  standardShippingFeeChargedInr: 49,
  estimatedShippingCostInr: 85, // Blended Blue Dart / Shiprocket pan-India forward courier
  estimatedPackagingCostInr: 120, // Signature velvet pouch + protective luxury box + card
  paymentGatewayFeePercent: 2.0, // Blended UPI/Card/COD collection fee
  fallbackCogsRatio: 0.38, // Conservative 38% COGS (62% gross margin) when cost_price absent
  rtoLogisticsLossPerFailedOrderInr: 170, // Forward + reverse courier burn on RTO/cancelled dispatched orders
  minHealthyNetContributionMarginPercent: 15, // Floor for healthy promotional contribution
  criticalLossContributionMarginPercent: 5, // Below this is near-breakeven or unprofitable
  maxLuxurySitewideDiscountPercent: 25, // Luxury positioning cap unless clearance
  minRoasFloor: 3.0, // Minimum viable Return on Ad Spend
  artisanLeadTimeDays: 14, // Bengal workshop casting & anti-tarnish e-coating lead time
} as const;

export type BusinessReadinessMode =
  | 'growth_ready'
  | 'fix_operations_first'
  | 'protect_inventory'
  | 'margin_defense';

export type CommercialVerdict =
  | 'PROFITABLE_APPROVED'
  | 'PROFITABLE_WITH_GUARDRAILS'
  | 'HIGH_RISK_CAUTION'
  | 'BLOCKED_UNPROFITABLE';

export type BusinessRiskFlag =
  | 'NEGATIVE_UNIT_PROFIT'
  | 'THIN_CONTRIBUTION_MARGIN'
  | 'UNREALISTIC_BREAKEVEN_LIFT'
  | 'OVERLAPPING_ACTIVE_OFFER'
  | 'DUPLICATE_COUPON_CODE'
  | 'OUT_OF_STOCK_PROMOTION'
  | 'LOW_STOCK_HERO_RISK'
  | 'HIGH_RTO_EXPOSURE'
  | 'OPS_CAPACITY_STRAINED'
  | 'BRAND_EQUITY_DILUTION'
  | 'MISSING_EXPIRY_CAP'
  | 'MISSING_MIN_ORDER_THRESHOLD'
  | 'AD_CAC_UNPROFITABLE'
  | 'ESTIMATED_COGS_FALLBACK';

export interface ActiveOfferSummary {
  source: 'promotion' | 'coupon';
  id: string;
  label: string;
  discountType: string;
  discountValue: number;
  minOrderAmount: number;
  applicableTo?: string;
  expiresAt?: string | null;
}

export interface ProductEconomicsSample {
  id: string;
  name: string;
  sku: string;
  slug?: string;
  price: number;
  mrp?: number;
  costPrice: number | null;
  effectiveUnitCost: number;
  cogsSource: 'observed_sku_cost' | 'estimated_benchmark_38pct';
  stockQuantity: number;
  lowStockThreshold: number;
}

export interface OrderUnitEconomicsBreakdown {
  evaluatedBasketInr: number;
  discountAmountInr: number;
  postDiscountOrderValueInr: number;
  shippingFeeCollectedInr: number;
  netRevenueExGstInr: number;
  cogsInr: number;
  cogsSource: 'observed_sku_cost' | 'estimated_benchmark_38pct';
  shippingSubsidyCostInr: number;
  packagingCostInr: number;
  paymentGatewayFeeInr: number;
  expectedRtoDragInr: number;
  totalVariableCostInr: number;
  netContributionInr: number;
  netContributionMarginPercent: number;
  baselineContributionAtBasketInr: number;
  breakEvenVolumeLiftPercent: number | null; // null => impossible (post-offer profit <= 0)
}

export interface BusinessHealthSnapshot {
  generatedAt: string;
  readinessMode: BusinessReadinessMode;
  readinessSummary: string;
  financials: {
    revenue30dInr: number;
    paidOrders30d: number;
    totalOrders30d: number;
    aovInr: number;
    blendedGrossMarginPercent: number;
    observedCogsRatio: number;
    cogsDataQuality: 'observed_sku_cost' | 'estimated_benchmark_38pct';
    estimatedNetContributionAtAovInr: number;
    estimatedNetContributionMarginPercent: number;
    activeCouponsCount: number;
    activePromotionsCount: number;
    activeOffers: ActiveOfferSummary[];
  };
  inventoryAndCashflow: {
    totalActiveProducts: number;
    outOfStockCount: number;
    lowStockCount: number;
    healthyStockCount: number;
    workingCapitalTiedInStockInr: number;
    criticalLowStockSkus: Array<{
      id: string;
      name: string;
      sku: string;
      stockQuantity: number;
      price: number;
    }>;
    overstockCandidates: Array<{
      id: string;
      name: string;
      sku: string;
      stockQuantity: number;
      capitalTiedInr: number;
    }>;
    productSamples: ProductEconomicsSample[];
  };
  operationsAndCustomer: {
    cancellationRatePercent: number;
    codOrderSharePercent: number;
    unfulfilledBacklog24hCount: number;
    deliveryFailedOrRtoCount: number;
    openSupportTickets: number;
    urgentSupportTickets: number;
  };
  strategicPriorities: string[];
  degradedSources: string[];
}

export interface CommercialProposalInput {
  actionType: string;
  title?: string;
  discountType?: 'percentage' | 'fixed' | 'flat' | string;
  discountValue?: number;
  minOrderAmount?: number;
  couponCode?: string;
  applicableTo?: string;
  targetProductIds?: string[];
  targetProductSlugs?: string[];
  endDate?: string | null;
  expiresAt?: string | null;
  usageLimit?: number | null;
  bannerText?: string;
  proposedPrice?: number;
  productCostPrice?: number;
  dailyAdBudgetInr?: number;
  expectedRoas?: number;
  expectedConversionLiftPercent?: number;
  isClearance?: boolean;
  prepaidOnly?: boolean;
  forceOverrideLossGuard?: boolean;
}

export interface BusinessViabilityAssessment {
  approvedForStaging: boolean;
  verdict: CommercialVerdict;
  recommendedRiskLevel: 'low' | 'medium' | 'high' | 'critical';
  readinessMode: BusinessReadinessMode;
  riskFlags: BusinessRiskFlag[];
  blockingReasons: string[];
  cautions: string[];
  requiredGuardrails: string[];
  recommendedMinOrderAmountInr: number | null;
  unitEconomicsAtMinOrder: OrderUnitEconomicsBreakdown | null;
  unitEconomicsAtAov: OrderUnitEconomicsBreakdown | null;
  simulatorResult: SimulationResult | null;
  targetKpi: string;
  rollbackTrigger: string;
  opportunityCostNote: string;
  executiveBriefEn: string;
  executiveBriefBn: string;
}

export const FOUNDER_BUSINESS_CHARTER_PROMPT = `
=== RUHVI FOUNDER & EMPLOYEE BUSINESS OPERATING CHARTER (8 MANDATORY PILLARS) ===
Every AI Co-Founder, Specialist Worker, and OpenJarvis decision MUST verify all 8 pillars before proposing or executing any business action:
1. UNIT ECONOMICS & NET PROFIT FIRST: Never optimize top-line revenue at the cost of negative contribution margin. Always deduct: 3% GST (HSN 7113), product COGS (use real cost_price; if unavailable, explicitly mark 38% COGS as ESTIMATED), ₹85 pan-India Blue Dart/Shiprocket shipping subsidy on orders >= ₹1,000 or Privé VIP, ₹120 luxury velvet packaging, ~2% PG/COD fee, and expected RTO drag. Calculate break-even conversion lift % before suggesting any discount.
2. CASH FLOW & CAPITAL EFFICIENCY: Protect working capital. Do not lock extra capital in slow-moving inventory; use targeted clearance/bundles only on overstocked slow movers, and require >= 3.0x ROAS floor on paid ads.
3. INVENTORY & SUPPLY-CHAIN READINESS: Bengal artisan casting & anti-tarnish e-coating takes ~14 days. NEVER promote, feature in a banner, or discount out-of-stock or critical low-stock (<= 5 units) hero SKUs.
4. OPERATIONS, COD/RTO & CAPACITY PROTECTION: Never pour discounts or paid traffic onto a leaky operational bucket. If cancellation/RTO rate > 18%, unfulfilled backlog (>24h) is high, or urgent support tickets are elevated, fix fulfillment/COD verification first—or restrict offers to prepaid / higher minimum-order thresholds.
5. LTV, RETENTION & PRIVÉ VIP ECONOMICS: Prioritize repeat-order retention, matching jewellery AOV bundles, and Ruhvi Privé (₹500 pass / 1,500 coins) over one-time bargain hunters. Never dilute Privé exclusives in public promos.
6. BRAND EQUITY & PRICING DISCIPLINE: Ruhvi is luxury 22K gold-plated anti-tarnish demi-fine jewellery, NOT a deep-discount bazaar. Avoid blanket sitewide discounts > 25% (unless explicit dead-stock clearance), prevent overlapping active promotions/coupons, and always enforce expiry dates and minimum order thresholds.
7. STATUTORY, GST & POLICY TRUTHFULNESS: Strictly follow HSN 7113 (3% GST), 6-month anti-tarnish warranty, and 7-day return (tamper-evident tag intact) rules. Never claim BIS solid-gold hallmarking on plated jewellery or promise unoffered VIP concierge perks.
8. OPPORTUNITY COST & CLOSED-LOOP ACCOUNTABILITY: State WHY this action beats alternatives, define the exact Target KPI + Measurement Window + Kill/Rollback Trigger, and route live mutations through Founder approval.
===================================================================================
`.trim();

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Pure deterministic calculator for single-order unit economics & profit impact.
 */
export function computeOrderUnitEconomics(params: {
  basketValueInr: number;
  discountType?: 'percentage' | 'fixed' | 'flat' | string;
  discountValue?: number;
  cogsRatio: number;
  cogsSource?: 'observed_sku_cost' | 'estimated_benchmark_38pct';
  cancellationRatePercent?: number;
  prepaidOnly?: boolean;
  explicitCostPriceInr?: number;
}): OrderUnitEconomicsBreakdown {
  const basket = Math.max(0, Number(params.basketValueInr) || 0);
  const dtype = (params.discountType || 'percentage').toLowerCase();
  const dval = Math.max(0, Number(params.discountValue) || 0);

  const discountAmountInr =
    dval === 0
      ? 0
      : dtype === 'percentage'
        ? round2((basket * Math.min(100, dval)) / 100)
        : round2(dval);

  const postDiscountOrderValueInr = round2(
    Math.max(0, basket - discountAmountInr)
  );
  const shippingFeeCollectedInr =
    postDiscountOrderValueInr > 0 &&
    postDiscountOrderValueInr <
      RUHVI_UNIT_ECONOMICS_BASELINE.freeShippingThresholdInr
      ? RUHVI_UNIT_ECONOMICS_BASELINE.standardShippingFeeChargedInr
      : 0;

  const grossCharged = postDiscountOrderValueInr + shippingFeeCollectedInr;
  const gstMultiplier = 1 + RUHVI_UNIT_ECONOMICS_BASELINE.gstRatePercent / 100;
  const netRevenueExGstInr = round2(grossCharged / gstMultiplier);

  const cogsRatio = Math.min(0.95, Math.max(0.05, params.cogsRatio || 0.38));
  const cogsInr =
    params.explicitCostPriceInr !== undefined && params.explicitCostPriceInr > 0
      ? round2(params.explicitCostPriceInr)
      : round2(basket * cogsRatio);

  const shippingSubsidyCostInr =
    RUHVI_UNIT_ECONOMICS_BASELINE.estimatedShippingCostInr;
  const packagingCostInr =
    RUHVI_UNIT_ECONOMICS_BASELINE.estimatedPackagingCostInr;
  const paymentGatewayFeeInr = round2(
    grossCharged *
      (RUHVI_UNIT_ECONOMICS_BASELINE.paymentGatewayFeePercent / 100)
  );

  // Expected RTO logistics drag scaled by store cancellation rate (reduced when prepaidOnly)
  const rawCancelPct = Math.max(0, Number(params.cancellationRatePercent) || 0);
  const effectiveRtoProbability = params.prepaidOnly
    ? Math.min(0.04, (rawCancelPct / 100) * 0.25)
    : Math.min(0.45, (rawCancelPct / 100) * 0.6);
  const expectedRtoDragInr = round2(
    effectiveRtoProbability *
      RUHVI_UNIT_ECONOMICS_BASELINE.rtoLogisticsLossPerFailedOrderInr
  );

  const totalVariableCostInr = round2(
    cogsInr +
      shippingSubsidyCostInr +
      packagingCostInr +
      paymentGatewayFeeInr +
      expectedRtoDragInr
  );

  const netContributionInr = round2(netRevenueExGstInr - totalVariableCostInr);
  const netContributionMarginPercent =
    postDiscountOrderValueInr > 0
      ? round2((netContributionInr / postDiscountOrderValueInr) * 100)
      : -100;

  // Baseline contribution at the exact same basket with zero discount
  let baselineContributionAtBasketInr = netContributionInr;
  if (discountAmountInr > 0) {
    const baseShippingCollected =
      basket > 0 &&
      basket < RUHVI_UNIT_ECONOMICS_BASELINE.freeShippingThresholdInr
        ? RUHVI_UNIT_ECONOMICS_BASELINE.standardShippingFeeChargedInr
        : 0;
    const baseGross = basket + baseShippingCollected;
    const baseNetExGst = baseGross / gstMultiplier;
    const basePg =
      baseGross *
      (RUHVI_UNIT_ECONOMICS_BASELINE.paymentGatewayFeePercent / 100);
    baselineContributionAtBasketInr = round2(
      baseNetExGst -
        (cogsInr +
          shippingSubsidyCostInr +
          packagingCostInr +
          basePg +
          expectedRtoDragInr)
    );
  }

  let breakEvenVolumeLiftPercent: number | null = 0;
  if (discountAmountInr > 0) {
    if (netContributionInr <= 0) {
      breakEvenVolumeLiftPercent = null;
    } else if (baselineContributionAtBasketInr > netContributionInr) {
      breakEvenVolumeLiftPercent = round2(
        (baselineContributionAtBasketInr / netContributionInr - 1) * 100
      );
    } else {
      breakEvenVolumeLiftPercent = 0;
    }
  }

  return {
    evaluatedBasketInr: round2(basket),
    discountAmountInr,
    postDiscountOrderValueInr,
    shippingFeeCollectedInr,
    netRevenueExGstInr,
    cogsInr,
    cogsSource: params.cogsSource || 'estimated_benchmark_38pct',
    shippingSubsidyCostInr,
    packagingCostInr,
    paymentGatewayFeeInr,
    expectedRtoDragInr,
    totalVariableCostInr,
    netContributionInr,
    netContributionMarginPercent,
    baselineContributionAtBasketInr,
    breakEvenVolumeLiftPercent,
  };
}

/**
 * Computes minimum order amount required to maintain >= targetMarginPct contribution margin.
 */
export function calculateRecommendedMinOrderThreshold(params: {
  discountType?: 'percentage' | 'fixed' | 'flat' | string;
  discountValue: number;
  cogsRatio: number;
  cancellationRatePercent?: number;
  targetMarginPct?: number;
}): number {
  const targetPct = params.targetMarginPct ?? 20;
  const candidates = [
    1000, 1499, 1999, 2499, 2999, 3499, 3999, 4999, 5999, 7499, 9999,
  ];
  for (const basket of candidates) {
    const econ = computeOrderUnitEconomics({
      basketValueInr: basket,
      discountType: params.discountType,
      discountValue: params.discountValue,
      cogsRatio: params.cogsRatio,
      cancellationRatePercent: params.cancellationRatePercent,
    });
    if (
      econ.netContributionInr > 0 &&
      econ.netContributionMarginPercent >= targetPct
    ) {
      return basket;
    }
  }
  return 9999;
}

/**
 * Extracts explicit discount percentage or flat INR cues from promotional banner text.
 */
export function parseBannerOfferHints(text?: string): {
  hasPromotionalDiscount: boolean;
  discountType?: 'percentage' | 'fixed';
  discountValue?: number;
} {
  if (!text || typeof text !== 'string') {
    return { hasPromotionalDiscount: false };
  }
  const pctMatch = text.match(/\b(\d{1,3})\s*%\s*(?:off|discount|sale)\b/i);
  if (pctMatch) {
    return {
      hasPromotionalDiscount: true,
      discountType: 'percentage',
      discountValue: Number(pctMatch[1]),
    };
  }
  const flatMatch = text.match(
    /(?:₹|rs\.?|inr)\s*(\d{2,6})\s*(?:off|discount)/i
  );
  if (flatMatch) {
    return {
      hasPromotionalDiscount: true,
      discountType: 'fixed',
      discountValue: Number(flatMatch[1]),
    };
  }
  return { hasPromotionalDiscount: false };
}

/**
 * Gathers a resilient, live 360° Business Health Snapshot across Finance,
 * Unit Economics, Cash Flow, Inventory, Operations, Support & Active Offers.
 */
export async function evaluateBusinessHealthSnapshot(): Promise<BusinessHealthSnapshot> {
  const now = new Date();
  const nowIso = now.toISOString();
  const past24hIso = new Date(
    now.getTime() - 24 * 60 * 60 * 1000
  ).toISOString();
  const past30dIso = new Date(
    now.getTime() - 30 * 24 * 60 * 60 * 1000
  ).toISOString();
  const degradedSources: string[] = [];

  let supabase: any = null;
  try {
    supabase = getServiceClient();
  } catch {
    degradedSources.push('supabase_service_client');
  }

  const [
    analyticsRes,
    marginRes,
    productsRes,
    couponsRes,
    promosRes,
    ordersRes,
  ] = await Promise.allSettled([
    getStoreAnalytics({ timeframe: '30d' }),
    getCategoryMarginBreakdown(30),
    supabase
      ? supabase
          .from('products')
          .select(
            'id, name, sku, slug, price, mrp, cost_price, stock_quantity, low_stock_threshold, status'
          )
          .neq('status', 'hidden')
          .limit(200)
      : Promise.resolve({ data: [] }),
    supabase
      ? supabase
          .from('coupons')
          .select(
            'id, code, discount_type, discount_value, min_order_amount, is_active, expires_at'
          )
          .eq('is_active', true)
          .limit(50)
      : Promise.resolve({ data: [] }),
    supabase
      ? supabase
          .from('promotions')
          .select(
            'id, name, discount_type, discount_value, start_date, end_date, active, applicable_to'
          )
          .eq('active', true)
          .limit(50)
      : Promise.resolve({ data: [] }),
    supabase
      ? supabase
          .from('orders')
          .select('id, status, payment_method, total, created_at')
          .gte('created_at', past30dIso)
          .limit(200)
      : Promise.resolve({ data: [] }),
  ]);

  const kpis =
    analyticsRes.status === 'fulfilled' && analyticsRes.value?.kpis
      ? analyticsRes.value.kpis
      : (() => {
          degradedSources.push('store_analytics');
          return {
            totalRevenue: 0,
            netRevenue: 0,
            totalOrders: 0,
            paidOrders: 0,
            cancelledOrders: 0,
            cancellationRate: 0,
            aov: 2800,
            topSellingProducts: [],
            lowStockItemsCount: 0,
            openSupportTicketsCount: 0,
            urgentTicketsCount: 0,
          };
        })();

  const blendedGrossMarginPercent =
    marginRes.status === 'fulfilled' &&
    typeof marginRes.value?.blendedGrossMarginPercent === 'number' &&
    marginRes.value.blendedGrossMarginPercent > 0
      ? marginRes.value.blendedGrossMarginPercent
      : 62;
  if (marginRes.status === 'rejected') {
    degradedSources.push('category_margin_breakdown');
  }

  const productRows: any[] =
    productsRes.status === 'fulfilled' ? productsRes.value?.data || [] : [];
  if (productsRes.status === 'rejected') {
    degradedSources.push('products');
  }

  // Compute observed COGS ratio if SKUs have real cost_price populated
  const withCost = productRows.filter(
    (p) => Number(p.price) > 0 && Number(p.cost_price) > 0
  );
  const cogsDataQuality: 'observed_sku_cost' | 'estimated_benchmark_38pct' =
    withCost.length > 0 ? 'observed_sku_cost' : 'estimated_benchmark_38pct';

  const observedCogsRatio =
    withCost.length > 0
      ? round2(
          withCost.reduce(
            (sum, p) => sum + Number(p.cost_price) / Number(p.price),
            0
          ) / withCost.length
        )
      : RUHVI_UNIT_ECONOMICS_BASELINE.fallbackCogsRatio;

  let outOfStockCount = 0;
  let lowStockCount = 0;
  let healthyStockCount = 0;
  let workingCapitalTiedInStockInr = 0;
  const criticalLowStockSkus: BusinessHealthSnapshot['inventoryAndCashflow']['criticalLowStockSkus'] =
    [];
  const overstockCandidates: BusinessHealthSnapshot['inventoryAndCashflow']['overstockCandidates'] =
    [];
  const productSamples: ProductEconomicsSample[] = [];

  for (const p of productRows) {
    const price = Number(p.price) || 0;
    const qty = Number(p.stock_quantity) || 0;
    const threshold = Number(p.low_stock_threshold) || 5;
    const hasObservedCost = Number(p.cost_price) > 0;
    const effectiveUnitCost = hasObservedCost
      ? Number(p.cost_price)
      : round2(price * observedCogsRatio);

    workingCapitalTiedInStockInr += qty * effectiveUnitCost;

    if (qty <= 0) {
      outOfStockCount++;
      criticalLowStockSkus.push({
        id: p.id,
        name: p.name,
        sku: p.sku || 'N/A',
        stockQuantity: qty,
        price,
      });
    } else if (qty <= threshold) {
      lowStockCount++;
      criticalLowStockSkus.push({
        id: p.id,
        name: p.name,
        sku: p.sku || 'N/A',
        stockQuantity: qty,
        price,
      });
    } else {
      healthyStockCount++;
      if (qty >= 25) {
        overstockCandidates.push({
          id: p.id,
          name: p.name,
          sku: p.sku || 'N/A',
          stockQuantity: qty,
          capitalTiedInr: round2(qty * effectiveUnitCost),
        });
      }
    }

    if (productSamples.length < 25) {
      productSamples.push({
        id: p.id,
        name: p.name,
        sku: p.sku || 'N/A',
        slug: p.slug,
        price,
        mrp: Number(p.mrp) || undefined,
        costPrice: hasObservedCost ? Number(p.cost_price) : null,
        effectiveUnitCost,
        cogsSource: hasObservedCost
          ? 'observed_sku_cost'
          : 'estimated_benchmark_38pct',
        stockQuantity: qty,
        lowStockThreshold: threshold,
      });
    }
  }

  // Active coupons & promotions (filter non-expired)
  const rawCoupons: any[] =
    couponsRes.status === 'fulfilled' ? couponsRes.value?.data || [] : [];
  const rawPromos: any[] =
    promosRes.status === 'fulfilled' ? promosRes.value?.data || [] : [];

  const activeOffers: ActiveOfferSummary[] = [];
  for (const c of rawCoupons) {
    if (c.expires_at && new Date(c.expires_at) <= now) continue;
    activeOffers.push({
      source: 'coupon',
      id: c.id,
      label: c.code,
      discountType: c.discount_type || 'percentage',
      discountValue: Number(c.discount_value) || 0,
      minOrderAmount: Number(c.min_order_amount) || 0,
      expiresAt: c.expires_at || null,
    });
  }
  for (const pr of rawPromos) {
    if (pr.end_date && new Date(pr.end_date) <= now) continue;
    activeOffers.push({
      source: 'promotion',
      id: pr.id,
      label: pr.name,
      discountType: pr.discount_type || 'percentage',
      discountValue: Number(pr.discount_value) || 0,
      minOrderAmount: 0,
      applicableTo: pr.applicable_to || 'all',
      expiresAt: pr.end_date || null,
    });
  }

  // Operations & COD exposure from recent orders
  const orderRows: any[] =
    ordersRes.status === 'fulfilled' ? ordersRes.value?.data || [] : [];
  let codOrders = 0;
  let unfulfilledBacklog24hCount = 0;
  let deliveryFailedOrRtoCount = 0;

  for (const ord of orderRows) {
    const pm = String(ord.payment_method || '').toLowerCase();
    const st = String(ord.status || '').toLowerCase();
    if (pm.includes('cod')) codOrders++;
    if (
      ['placed', 'confirmed', 'pending'].includes(st) &&
      ord.created_at &&
      ord.created_at <= past24hIso
    ) {
      unfulfilledBacklog24hCount++;
    }
    if (['rto', 'delivery_failed', 'returned'].includes(st)) {
      deliveryFailedOrRtoCount++;
    }
  }

  const codOrderSharePercent =
    orderRows.length > 0 ? round2((codOrders / orderRows.length) * 100) : 0;

  const effectiveAov = kpis.aov > 0 ? kpis.aov : 2800;
  const baselineUnitEcon = computeOrderUnitEconomics({
    basketValueInr: effectiveAov,
    cogsRatio: observedCogsRatio,
    cogsSource: cogsDataQuality,
    cancellationRatePercent: kpis.cancellationRate,
  });

  // Determine overall Business Readiness Mode
  let readinessMode: BusinessReadinessMode = 'growth_ready';
  const strategicPriorities: string[] = [];

  if (
    kpis.cancellationRate >= 20 ||
    kpis.urgentTicketsCount >= 5 ||
    unfulfilledBacklog24hCount >= 8
  ) {
    readinessMode = 'fix_operations_first';
    strategicPriorities.push(
      `Stabilize operations before scaling discounts/ads (Cancellation: ${kpis.cancellationRate}%, 24h backlog: ${unfulfilledBacklog24hCount}, Urgent tickets: ${kpis.urgentTicketsCount}).`
    );
  } else if (
    productRows.length > 0 &&
    outOfStockCount + lowStockCount >= Math.ceil(productRows.length * 0.45)
  ) {
    readinessMode = 'protect_inventory';
    strategicPriorities.push(
      `Protect scarce inventory and prioritize artisan restock (${outOfStockCount} out-of-stock, ${lowStockCount} low-stock SKUs; 14-day workshop lead time).`
    );
  } else if (
    baselineUnitEcon.netContributionMarginPercent <
    RUHVI_UNIT_ECONOMICS_BASELINE.minHealthyNetContributionMarginPercent
  ) {
    readinessMode = 'margin_defense';
    strategicPriorities.push(
      `Defend net unit margin (${baselineUnitEcon.netContributionMarginPercent}% at AOV ₹${effectiveAov}). Focus on AOV bundles and prepaid conversion.`
    );
  }

  if (overstockCandidates.length > 0) {
    strategicPriorities.push(
      `Release working capital from ${overstockCandidates.length} high-stock slow-moving SKUs via curated bundles instead of storewide price cuts.`
    );
  }
  if (activeOffers.length >= 2) {
    strategicPriorities.push(
      `Avoid offer stacking/brand dilution: ${activeOffers.length} active promotions/coupons already live.`
    );
  }
  if (strategicPriorities.length === 0) {
    strategicPriorities.push(
      `Store is healthy for disciplined growth: prioritize AOV > ₹${Math.max(2500, Math.round(effectiveAov * 1.15))}, Privé VIP conversion, and >= 3.0x ROAS.`
    );
  }

  const readinessSummary = `Mode=${readinessMode} | 30d Net Rev ₹${Math.round(kpis.netRevenue).toLocaleString('en-IN')} | AOV ₹${Math.round(effectiveAov)} | Gross Margin ~${blendedGrossMarginPercent}% | Net Contribution/Order ₹${baselineUnitEcon.netContributionInr} (${baselineUnitEcon.netContributionMarginPercent}%) | Cancel Rate ${kpis.cancellationRate}% | Active Offers ${activeOffers.length} | OOS/Low Stock ${outOfStockCount}/${lowStockCount}`;

  return {
    generatedAt: nowIso,
    readinessMode,
    readinessSummary,
    financials: {
      revenue30dInr: kpis.netRevenue,
      paidOrders30d: kpis.paidOrders,
      totalOrders30d: kpis.totalOrders,
      aovInr: effectiveAov,
      blendedGrossMarginPercent,
      observedCogsRatio,
      cogsDataQuality,
      estimatedNetContributionAtAovInr: baselineUnitEcon.netContributionInr,
      estimatedNetContributionMarginPercent:
        baselineUnitEcon.netContributionMarginPercent,
      activeCouponsCount: activeOffers.filter((o) => o.source === 'coupon')
        .length,
      activePromotionsCount: activeOffers.filter(
        (o) => o.source === 'promotion'
      ).length,
      activeOffers,
    },
    inventoryAndCashflow: {
      totalActiveProducts: productRows.length,
      outOfStockCount,
      lowStockCount,
      healthyStockCount,
      workingCapitalTiedInStockInr: round2(workingCapitalTiedInStockInr),
      criticalLowStockSkus: criticalLowStockSkus.slice(0, 10),
      overstockCandidates: overstockCandidates
        .sort((a, b) => b.capitalTiedInr - a.capitalTiedInr)
        .slice(0, 8),
      productSamples,
    },
    operationsAndCustomer: {
      cancellationRatePercent: kpis.cancellationRate,
      codOrderSharePercent,
      unfulfilledBacklog24hCount,
      deliveryFailedOrRtoCount,
      openSupportTickets: kpis.openSupportTicketsCount,
      urgentSupportTickets: kpis.urgentTicketsCount,
    },
    strategicPriorities,
    degradedSources,
  };
}

/**
 * Formats a concise Business Health block for Co-Founder, Worker, and OpenJarvis prompts.
 */
export function formatBusinessHealthForPrompt(
  snapshot: BusinessHealthSnapshot
): string {
  const f = snapshot.financials;
  const inv = snapshot.inventoryAndCashflow;
  const ops = snapshot.operationsAndCustomer;
  const activeOfferText =
    f.activeOffers.length > 0
      ? f.activeOffers
          .slice(0, 5)
          .map(
            (o) =>
              `${o.source}:${o.label}(${o.discountValue}${o.discountType === 'percentage' ? '%' : '₹'}, min₹${o.minOrderAmount})`
          )
          .join(', ')
      : 'None';
  const lowStockNames =
    inv.criticalLowStockSkus.length > 0
      ? inv.criticalLowStockSkus
          .slice(0, 5)
          .map((s) => `${s.name}[${s.stockQuantity}]`)
          .join(', ')
      : 'None';

  return [
    `=== LIVE BUSINESS HEALTH & UNIT ECONOMICS GATE ===`,
    `Readiness Mode: ${snapshot.readinessMode.toUpperCase()}`,
    `30d Revenue: ₹${Math.round(f.revenue30dInr).toLocaleString('en-IN')} | Paid Orders: ${f.paidOrders30d} | AOV: ₹${Math.round(f.aovInr).toLocaleString('en-IN')}`,
    `Unit Economics (at AOV): Blended Gross Margin ${f.blendedGrossMarginPercent}% | COGS Ratio ${Math.round(f.observedCogsRatio * 100)}% (${f.cogsDataQuality}) | Est. Net Contribution ₹${f.estimatedNetContributionAtAovInr} (${f.estimatedNetContributionMarginPercent}% after 3% GST, ₹85 shipping, ₹120 pkg, 2% PG, RTO drag)`,
    `Active Offers (${f.activeOffers.length}): ${activeOfferText}`,
    `Inventory & Cash Flow: Active SKUs ${inv.totalActiveProducts} | Out-of-Stock ${inv.outOfStockCount} | Low-Stock ${inv.lowStockCount} (${lowStockNames}) | Stock Capital Tied ₹${Math.round(inv.workingCapitalTiedInStockInr).toLocaleString('en-IN')}`,
    `Operations & Risk: Cancellation Rate ${ops.cancellationRatePercent}% | COD Share ${ops.codOrderSharePercent}% | >24h Unfulfilled ${ops.unfulfilledBacklog24hCount} | Urgent Tickets ${ops.urgentSupportTickets}`,
    `Top Priorities:\n${snapshot.strategicPriorities.map((p) => `- ${p}`).join('\n')}`,
  ].join('\n');
}

/**
 * Runs a comprehensive multi-pillar Business Viability Audit on any proposed
 * offer, coupon, price change, banner, or marketing campaign BEFORE staging/execution.
 */
export async function evaluateCommercialProposal(
  input: CommercialProposalInput,
  providedSnapshot?: BusinessHealthSnapshot
): Promise<BusinessViabilityAssessment> {
  const snapshot = providedSnapshot || (await evaluateBusinessHealthSnapshot());
  const riskFlags = new Set<BusinessRiskFlag>();
  const blockingReasons: string[] = [];
  const cautions: string[] = [];
  const requiredGuardrails: string[] = [];

  if (snapshot.financials.cogsDataQuality === 'estimated_benchmark_38pct') {
    riskFlags.add('ESTIMATED_COGS_FALLBACK');
  }

  // Normalize discount parameters (also inspect promotional banner copy if present)
  const bannerHint =
    input.actionType === 'update_homepage_banner' ||
    input.actionType === 'update_website_banners'
      ? parseBannerOfferHints(input.bannerText)
      : { hasPromotionalDiscount: false };

  const discountType = (
    input.discountType ||
    bannerHint.discountType ||
    'percentage'
  ).toLowerCase();
  const discountValue =
    input.discountValue !== undefined
      ? Number(input.discountValue)
      : bannerHint.discountValue !== undefined
        ? Number(bannerHint.discountValue)
        : 0;

  const isOfferAction =
    input.actionType === 'activate_promotion_offer' ||
    input.actionType === 'create_coupon' ||
    discountValue > 0;
  const isPriceAction =
    input.actionType === 'update_product' &&
    typeof input.proposedPrice === 'number';
  const isCampaignAction = input.actionType === 'publish_marketing_campaign';

  const aov =
    snapshot.financials.aovInr > 0 ? snapshot.financials.aovInr : 2800;
  const minOrder = Math.max(0, Number(input.minOrderAmount) || 0);
  const cogsRatio = snapshot.financials.observedCogsRatio;

  let unitEconomicsAtAov: OrderUnitEconomicsBreakdown | null = null;
  let unitEconomicsAtMinOrder: OrderUnitEconomicsBreakdown | null = null;
  let recommendedMinOrderAmountInr: number | null = null;
  let simulatorResult: SimulationResult | null = null;

  // ── 1. UNIT ECONOMICS & PROFIT / LOSS SIMULATION ──────────────────────────
  if (isOfferAction && discountValue > 0) {
    unitEconomicsAtAov = computeOrderUnitEconomics({
      basketValueInr: aov,
      discountType,
      discountValue,
      cogsRatio,
      cogsSource: snapshot.financials.cogsDataQuality,
      cancellationRatePercent:
        snapshot.operationsAndCustomer.cancellationRatePercent,
      prepaidOnly: input.prepaidOnly,
      explicitCostPriceInr: input.productCostPrice,
    });

    // If minOrderAmount is set, also stress-test the lowest eligible basket!
    const stressBasket = minOrder > 0 ? minOrder : aov;
    unitEconomicsAtMinOrder = computeOrderUnitEconomics({
      basketValueInr: stressBasket,
      discountType,
      discountValue,
      cogsRatio,
      cogsSource: snapshot.financials.cogsDataQuality,
      cancellationRatePercent:
        snapshot.operationsAndCustomer.cancellationRatePercent,
      prepaidOnly: input.prepaidOnly,
      explicitCostPriceInr: input.productCostPrice,
    });

    recommendedMinOrderAmountInr = calculateRecommendedMinOrderThreshold({
      discountType,
      discountValue,
      cogsRatio,
      cancellationRatePercent:
        snapshot.operationsAndCustomer.cancellationRatePercent,
      targetMarginPct: 20,
    });

    // Run Decision Simulator harness (`promotional_discount_campaign`)
    const effectiveDiscountPct =
      discountType === 'percentage'
        ? discountValue
        : round2((discountValue / Math.max(1, aov)) * 100);
    const fixtureProducts =
      snapshot.inventoryAndCashflow.productSamples.length > 0
        ? snapshot.inventoryAndCashflow.productSamples
            .slice(0, 10)
            .map((p) => ({
              id: p.id,
              sku: p.sku,
              name: p.name,
              currentPrice: p.price || aov,
              costPrice: p.effectiveUnitCost || (p.price || aov) * cogsRatio,
              stockQuantity: p.stockQuantity,
              lowStockThreshold: p.lowStockThreshold,
              historical30DaySalesUnits: Math.max(
                1,
                Math.round(
                  (snapshot.financials.paidOrders30d || 20) /
                    Math.max(
                      1,
                      snapshot.inventoryAndCashflow.productSamples.length
                    )
                )
              ),
            }))
        : [
            {
              id: 'catalog_benchmark',
              sku: 'RUHVI-BENCH',
              name: 'Catalog Benchmark SKU',
              currentPrice: aov,
              costPrice: round2(aov * cogsRatio),
              stockQuantity: 25,
              lowStockThreshold: 5,
              historical30DaySalesUnits: Math.max(
                10,
                snapshot.financials.paidOrders30d || 30
              ),
            },
          ];

    const fixture: SimulationFixture = {
      id: `gov_${Date.now()}`,
      name: input.title || 'Autonomous Offer Evaluation',
      periodDays: 30,
      products: fixtureProducts,
      totalHistoricalOrders: Math.max(
        10,
        snapshot.financials.paidOrders30d || 30
      ),
      historicalAov: aov,
    };

    simulatorResult = simulateDecisionScenario(
      {
        type: 'promotional_discount_campaign',
        title: input.title || 'Offer Unit Economics Simulation',
        description: 'Pre-staging commercial viability simulation',
        parameters: {
          discountPercent: Math.min(95, effectiveDiscountPct),
          projectedConversionLiftPercent:
            input.expectedConversionLiftPercent ?? 15,
        },
      },
      fixture
    );

    // Check negative profit / thin contribution at worst-case basket
    if (
      unitEconomicsAtMinOrder.netContributionInr <= 0 ||
      unitEconomicsAtAov.netContributionInr <= 0
    ) {
      riskFlags.add('NEGATIVE_UNIT_PROFIT');
      blockingReasons.push(
        `Offer causes a NET LOSS per order (Net contribution: ₹${Math.min(
          unitEconomicsAtMinOrder.netContributionInr,
          unitEconomicsAtAov.netContributionInr
        )} after COGS, 3% GST, ₹85 shipping, ₹120 packaging, 2% PG, and RTO drag).`
      );
      requiredGuardrails.push(
        `Raise min_order_amount to at least ₹${recommendedMinOrderAmountInr.toLocaleString('en-IN')} or reduce discount.`
      );
    } else if (
      unitEconomicsAtMinOrder.netContributionMarginPercent <
      RUHVI_UNIT_ECONOMICS_BASELINE.criticalLossContributionMarginPercent
    ) {
      riskFlags.add('THIN_CONTRIBUTION_MARGIN');
      blockingReasons.push(
        `Contribution margin drops to ${unitEconomicsAtMinOrder.netContributionMarginPercent}% at ₹${stressBasket} order value (below ${RUHVI_UNIT_ECONOMICS_BASELINE.criticalLossContributionMarginPercent}% survival floor).`
      );
      requiredGuardrails.push(
        `Enforce min_order_amount >= ₹${recommendedMinOrderAmountInr.toLocaleString('en-IN')}.`
      );
    } else if (
      unitEconomicsAtMinOrder.netContributionMarginPercent <
      RUHVI_UNIT_ECONOMICS_BASELINE.minHealthyNetContributionMarginPercent
    ) {
      riskFlags.add('THIN_CONTRIBUTION_MARGIN');
      cautions.push(
        `Net contribution margin at ₹${stressBasket} basket is thin (${unitEconomicsAtMinOrder.netContributionMarginPercent}%, healthy target >= ${RUHVI_UNIT_ECONOMICS_BASELINE.minHealthyNetContributionMarginPercent}%).`
      );
      requiredGuardrails.push(
        `Recommended min_order_amount >= ₹${recommendedMinOrderAmountInr.toLocaleString('en-IN')} to protect >= 20% contribution.`
      );
    }

    if (
      unitEconomicsAtAov.breakEvenVolumeLiftPercent === null ||
      unitEconomicsAtAov.breakEvenVolumeLiftPercent > 100
    ) {
      riskFlags.add('UNREALISTIC_BREAKEVEN_LIFT');
      const liftMsg =
        unitEconomicsAtAov.breakEvenVolumeLiftPercent === null
          ? 'infinite (unprofitable per unit)'
          : `+${unitEconomicsAtAov.breakEvenVolumeLiftPercent}% extra orders required just to break even`;
      cautions.push(`Break-even hurdle is extreme: ${liftMsg}.`);
    }
  } else if (isPriceAction && typeof input.proposedPrice === 'number') {
    unitEconomicsAtAov = computeOrderUnitEconomics({
      basketValueInr: input.proposedPrice,
      discountValue: 0,
      cogsRatio,
      cogsSource: snapshot.financials.cogsDataQuality,
      cancellationRatePercent:
        snapshot.operationsAndCustomer.cancellationRatePercent,
      explicitCostPriceInr: input.productCostPrice,
    });
    if (unitEconomicsAtAov.netContributionInr <= 0) {
      riskFlags.add('NEGATIVE_UNIT_PROFIT');
      blockingReasons.push(
        `Proposed price ₹${input.proposedPrice} results in negative unit contribution (₹${unitEconomicsAtAov.netContributionInr}).`
      );
    }
  }

  // ── 2. ACTIVE OFFER OVERLAP / STACKING CHECK ──────────────────────────────
  if (isOfferAction) {
    const normalizedCode = (input.couponCode || '').trim().toUpperCase();
    const duplicateCoupon = normalizedCode
      ? snapshot.financials.activeOffers.find(
          (o) =>
            o.source === 'coupon' && o.label.toUpperCase() === normalizedCode
        )
      : undefined;

    if (duplicateCoupon && input.actionType === 'create_coupon') {
      riskFlags.add('DUPLICATE_COUPON_CODE');
      cautions.push(
        `Coupon "${normalizedCode}" is already active in checkout; verify update vs duplicate overlap.`
      );
    }

    const otherActiveOffers = snapshot.financials.activeOffers.filter(
      (o) => !normalizedCode || o.label.toUpperCase() !== normalizedCode
    );
    if (otherActiveOffers.length > 0) {
      riskFlags.add('OVERLAPPING_ACTIVE_OFFER');
      cautions.push(
        `${otherActiveOffers.length} active promotion/coupon(s) already running (${otherActiveOffers
          .slice(0, 3)
          .map((o) => o.label)
          .join(', ')}). Check margin stacking risk.`
      );
      requiredGuardrails.push(
        'Disable or replace overlapping sitewide promotions before activating a new discount.'
      );
    }
  }

  // ── 3. INVENTORY & SUPPLY-CHAIN READINESS CHECK ───────────────────────────
  const targetIds = new Set(input.targetProductIds || []);
  const targetSlugs = new Set(input.targetProductSlugs || []);
  const targetedSamples =
    targetIds.size > 0 || targetSlugs.size > 0
      ? snapshot.inventoryAndCashflow.productSamples.filter(
          (p) => targetIds.has(p.id) || (p.slug && targetSlugs.has(p.slug))
        )
      : [];

  const outOfStockTargets = targetedSamples.filter((p) => p.stockQuantity <= 0);
  const lowStockTargets = targetedSamples.filter(
    (p) => p.stockQuantity > 0 && p.stockQuantity <= p.lowStockThreshold
  );

  if (outOfStockTargets.length > 0) {
    riskFlags.add('OUT_OF_STOCK_PROMOTION');
    blockingReasons.push(
      `Cannot promote out-of-stock product(s): ${outOfStockTargets.map((p) => p.name).join(', ')}.`
    );
  } else if (lowStockTargets.length > 0) {
    riskFlags.add('LOW_STOCK_HERO_RISK');
    cautions.push(
      `Targeted SKU(s) are low on stock (${lowStockTargets
        .map((p) => `${p.name}: ${p.stockQuantity} left`)
        .join(', ')}) with ~14-day artisan lead time.`
    );
    requiredGuardrails.push(
      'Wait for restock or pivot campaign to high-stock SKUs.'
    );
  } else if (
    (isOfferAction || isCampaignAction) &&
    snapshot.readinessMode === 'protect_inventory' &&
    !input.isClearance
  ) {
    riskFlags.add('LOW_STOCK_HERO_RISK');
    cautions.push(
      `Store inventory is tight (${snapshot.inventoryAndCashflow.outOfStockCount} OOS, ${snapshot.inventoryAndCashflow.lowStockCount} low-stock). Broad discounts risk stockouts.`
    );
  }

  // ── 4. OPERATIONS, COD/RTO & AD CAC CHECK ─────────────────────────────────
  const cancelRate = snapshot.operationsAndCustomer.cancellationRatePercent;
  if (
    (isOfferAction || isCampaignAction) &&
    cancelRate > 18 &&
    !input.prepaidOnly
  ) {
    riskFlags.add('HIGH_RTO_EXPOSURE');
    cautions.push(
      `Cancellation/RTO rate is elevated (${cancelRate}%). Open discounts attract low-intent COD buyers unless gated.`
    );
    requiredGuardrails.push(
      'Require Prepaid-only or automated WhatsApp COD verification before dispatch.'
    );
  }

  if (
    (isOfferAction || isCampaignAction) &&
    snapshot.readinessMode === 'fix_operations_first'
  ) {
    riskFlags.add('OPS_CAPACITY_STRAINED');
    cautions.push(
      `Operations capacity strained (Backlog >24h: ${snapshot.operationsAndCustomer.unfulfilledBacklog24hCount}, Urgent tickets: ${snapshot.operationsAndCustomer.urgentSupportTickets}).`
    );
  }

  if (
    typeof input.dailyAdBudgetInr === 'number' &&
    input.dailyAdBudgetInr > 0 &&
    typeof input.expectedRoas === 'number' &&
    input.expectedRoas < RUHVI_UNIT_ECONOMICS_BASELINE.minRoasFloor
  ) {
    riskFlags.add('AD_CAC_UNPROFITABLE');
    blockingReasons.push(
      `Expected ROAS (${input.expectedRoas}x) is below Ruhvi's ${RUHVI_UNIT_ECONOMICS_BASELINE.minRoasFloor}x floor for profitable acquisition.`
    );
  }

  // ── 5. BRAND EQUITY & PROMOTIONAL HYGIENE CHECK ───────────────────────────
  if (isOfferAction && discountValue > 0) {
    const isSitewide = !input.applicableTo || input.applicableTo === 'all';
    const pctEquivalent =
      discountType === 'percentage'
        ? discountValue
        : round2((discountValue / aov) * 100);

    if (
      isSitewide &&
      pctEquivalent >
        RUHVI_UNIT_ECONOMICS_BASELINE.maxLuxurySitewideDiscountPercent &&
      !input.isClearance
    ) {
      riskFlags.add('BRAND_EQUITY_DILUTION');
      cautions.push(
        `Sitewide discount (~${pctEquivalent}%) exceeds luxury brand ceiling (${RUHVI_UNIT_ECONOMICS_BASELINE.maxLuxurySitewideDiscountPercent}%) and risks eroding Ruhvi's demi-fine positioning.`
      );
      requiredGuardrails.push(
        'Limit steep discounts to slow-moving/clearance SKUs or raise minimum order threshold.'
      );
    }

    if (!input.endDate && !input.expiresAt) {
      riskFlags.add('MISSING_EXPIRY_CAP');
      cautions.push(
        'No expiry date specified; open-ended offers weaken urgency and cause permanent margin bleed.'
      );
      requiredGuardrails.push(
        'Set an explicit end_date / expires_at (e.g., 72h–7d).'
      );
    }

    if (
      minOrder === 0 &&
      (pctEquivalent >= 15 ||
        (discountType !== 'percentage' && discountValue >= 250))
    ) {
      riskFlags.add('MISSING_MIN_ORDER_THRESHOLD');
      cautions.push(
        `No min_order_amount specified for a ${discountType === 'percentage' ? `${discountValue}%` : `₹${discountValue}`} offer.`
      );
      if (recommendedMinOrderAmountInr) {
        requiredGuardrails.push(
          `Add min_order_amount >= ₹${recommendedMinOrderAmountInr.toLocaleString('en-IN')}.`
        );
      }
    }
  }

  // ── FINAL VERDICT & RISK ESCALATION ───────────────────────────────────────
  const isBlocked = blockingReasons.length > 0 && !input.forceOverrideLossGuard;

  let verdict: CommercialVerdict = 'PROFITABLE_APPROVED';
  let recommendedRiskLevel: 'low' | 'medium' | 'high' | 'critical' = 'medium';

  if (isBlocked) {
    verdict = 'BLOCKED_UNPROFITABLE';
    recommendedRiskLevel = 'critical';
  } else if (
    cautions.length >= 2 ||
    riskFlags.has('THIN_CONTRIBUTION_MARGIN') ||
    riskFlags.has('HIGH_RTO_EXPOSURE') ||
    riskFlags.has('BRAND_EQUITY_DILUTION') ||
    riskFlags.has('OPS_CAPACITY_STRAINED')
  ) {
    verdict = 'HIGH_RISK_CAUTION';
    recommendedRiskLevel = 'high';
  } else if (cautions.length === 1 || requiredGuardrails.length > 0) {
    verdict = 'PROFITABLE_WITH_GUARDRAILS';
    recommendedRiskLevel = 'medium';
  } else {
    verdict = 'PROFITABLE_APPROVED';
    recommendedRiskLevel = isOfferAction ? 'medium' : 'low';
  }

  const targetKpi = isOfferAction
    ? `Net Contribution Margin >= ${RUHVI_UNIT_ECONOMICS_BASELINE.minHealthyNetContributionMarginPercent}% & Lift >= ${
        unitEconomicsAtAov?.breakEvenVolumeLiftPercent ?? 15
      }% over 7d`
    : isCampaignAction
      ? `ROAS >= ${RUHVI_UNIT_ECONOMICS_BASELINE.minRoasFloor}x with Cancellation Rate < 18% over 7d`
      : `Positive conversion/CTR lift without margin erosion over 7d`;

  const rollbackTrigger = isOfferAction
    ? `Auto-pause / Rollback via RuhChat if 72h Net Contribution Margin < 12% or COD Cancellation > 20%.`
    : `Rollback if bounce/cancellation spikes > 5% within 72h.`;

  const opportunityCostNote =
    snapshot.inventoryAndCashflow.overstockCandidates.length > 0 &&
    isOfferAction
      ? `Opportunity Cost Check: Consider bundling slow-moving capital (e.g., ${snapshot.inventoryAndCashflow.overstockCandidates[0].name}) before discounting fast-selling core SKUs.`
      : `Opportunity Cost Check: Evaluated against storewide ${snapshot.readinessMode} priority and ₹${Math.round(aov)} baseline AOV.`;

  const econSummary = unitEconomicsAtMinOrder
    ? `Order ₹${unitEconomicsAtMinOrder.evaluatedBasketInr} -> Discount ₹${unitEconomicsAtMinOrder.discountAmountInr} -> Net Profit ₹${unitEconomicsAtMinOrder.netContributionInr} (${unitEconomicsAtMinOrder.netContributionMarginPercent}% margin, Break-even lift: ${
        unitEconomicsAtMinOrder.breakEvenVolumeLiftPercent === null
          ? 'IMPOSSIBLE/LOSS'
          : `+${unitEconomicsAtMinOrder.breakEvenVolumeLiftPercent}%`
      })`
    : `Store baseline contribution ₹${snapshot.financials.estimatedNetContributionAtAovInr}/order (${snapshot.financials.estimatedNetContributionMarginPercent}%)`;

  const executiveBriefEn = `[${verdict}] ${econSummary}${
    blockingReasons.length > 0 ? ` | BLOCKED: ${blockingReasons.join(' ')}` : ''
  }${cautions.length > 0 ? ` | Risks: ${cautions.join(' ')}` : ''}`;

  const executiveBriefBn = isBlocked
    ? `⛔ **লাভ-ক্ষতি ও বিজনেস গেট ব্লক (${verdict}):** ${blockingReasons.join(' ')} (${econSummary})`
    : verdict === 'HIGH_RISK_CAUTION'
      ? `⚠️ **সতর্কতা (${verdict}):** ${econSummary}। ঝুঁকি: ${cautions.slice(0, 2).join(' ')}`
      : `✅ **বিজনেস ও ইউনিট ইকোনমিক্স ভেরিফাইড (${verdict}):** ${econSummary}`;

  return {
    approvedForStaging: !isBlocked,
    verdict,
    recommendedRiskLevel,
    readinessMode: snapshot.readinessMode,
    riskFlags: Array.from(riskFlags),
    blockingReasons,
    cautions,
    requiredGuardrails,
    recommendedMinOrderAmountInr,
    unitEconomicsAtMinOrder,
    unitEconomicsAtAov,
    simulatorResult,
    targetKpi,
    rollbackTrigger,
    opportunityCostNote,
    executiveBriefEn,
    executiveBriefBn,
  };
}

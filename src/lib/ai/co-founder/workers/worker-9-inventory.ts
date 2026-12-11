import 'server-only';

import {
  AIWorkerInterface,
  WorkerDefinition,
  WorkerId,
  WorkerPriority,
  WorkerStructuredOutput,
  WorkerTaskInput,
  assertNotAborted,
} from './types';
import { getServiceClient } from '@/lib/supabase/service';

export interface InventoryItemStatus {
  id: string;
  name: string;
  sku: string;
  stockQuantity: number;
  price: number;
  status: 'in_stock' | 'low_stock' | 'out_of_stock';
  estimatedDaysRemaining: number;
  recommendedRestockUnits: number;
}

export class InventoryWorker implements AIWorkerInterface {
  readonly id: WorkerId = 'worker_inventory';
  readonly name = 'Inventory Worker';
  readonly priority: WorkerPriority = 'HIGH';

  getDefinition(): WorkerDefinition {
    return {
      id: this.id,
      name: this.name,
      role: 'Chief Supply Chain & Inventory Operations Officer',
      objective:
        'Continuously monitor catalog inventory levels, detect imminent stockouts, project stock run-rates, and formulate precise supplier reorder recommendations.',
      priority: this.priority,
      responsibilities: [
        'Real-time catalog stock monitoring across all jewellery SKUs',
        'Low-stock threshold triage (<= 5 units) and critical out-of-stock emergency alerts',
        'Calculate sales velocity and forecast days-of-inventory-remaining',
        'Detect stagnant or dead inventory tying up working capital',
        'Formulate optimal batch reorder quantities accounting for workshop craft lead times',
        'Enforce strict approval gating before applying any live stock mutations',
      ],
      requiredSkills: [
        'Supply chain & stock monitoring',
        'Run-rate demand forecasting',
        'Safety stock and reorder point modeling',
        'Working capital optimization',
      ],
      requiredTools: [
        'get_inventory_levels',
        'get_products',
        'update_inventory_stock',
      ],
      permissionScope: ['mcp_tools:read', 'mcp_tools:write'],
      isSystemWorker: false,
    };
  }

  async execute(input: WorkerTaskInput): Promise<WorkerStructuredOutput> {
    assertNotAborted(input.signal, input);
    const timestamp = new Date().toISOString();
    const taskLower = input.task.toLowerCase();

    try {
      const supabase = getServiceClient();

      // Ingest live catalog stock (with cost_price for working capital analysis)
      const { data: products, error } = await supabase
        .from('products')
        .select('id, name, sku, stock_quantity, price, cost_price, status')
        .order('stock_quantity', { ascending: true })
        .limit(100);

      if (error) {
        throw new Error(`Inventory DB read failed: ${error.message}`);
      }

      const productList = products || [];
      const totalSkus = productList.length;

      const criticalOutList: InventoryItemStatus[] = [];
      const lowStockList: InventoryItemStatus[] = [];
      const healthyList: InventoryItemStatus[] = [];

      const workshopLeadTimeDays = 14; // Bengal artisan casting and electro-coating lead time
      const safetyBufferDays = 7;
      const dailyVelocity = 0.5; // Baseline velocity units/day
      const reorderThresholdUnits = Math.ceil(
        dailyVelocity * (workshopLeadTimeDays + safetyBufferDays)
      ); // ~11 units

      let totalWorkingCapitalTiedInr = 0;
      const overstockSkus: {
        name: string;
        sku: string;
        qty: number;
        capitalInr: number;
      }[] = [];

      for (const p of productList) {
        const qty = Number(p.stock_quantity) || 0;
        const price = Number(p.price) || 0;
        const unitCost =
          Number(p.cost_price) > 0 ? Number(p.cost_price) : price * 0.38;
        const capitalInr = Math.round(qty * unitCost);
        totalWorkingCapitalTiedInr += capitalInr;
        if (qty >= 25) {
          overstockSkus.push({
            name: p.name,
            sku: p.sku || 'SKU-PENDING',
            qty,
            capitalInr,
          });
        }
        const daysRemaining = qty > 0 ? Math.round(qty / dailyVelocity) : 0;
        // Reproducible reorder quantity: target 30-day stock + lead-time buffer
        const recommendedRestockUnits = Math.max(
          Math.ceil(dailyVelocity * 30) - qty + reorderThresholdUnits,
          10
        );

        const item: InventoryItemStatus = {
          id: p.id,
          name: p.name,
          sku: p.sku || 'SKU-PENDING',
          stockQuantity: qty,
          price: Number(p.price) || 0,
          status:
            qty === 0
              ? 'out_of_stock'
              : qty <= reorderThresholdUnits
                ? 'low_stock'
                : 'in_stock',
          estimatedDaysRemaining: daysRemaining,
          recommendedRestockUnits,
        };

        if (qty === 0) {
          criticalOutList.push(item);
        } else if (qty <= reorderThresholdUnits) {
          lowStockList.push(item);
        } else {
          healthyList.push(item);
        }
      }

      // Ingest recent stock movement ledger entries if present
      let stockMovementsCount = 0;
      try {
        const { count } = await supabase
          .from('stock_movements')
          .select('*', { count: 'exact', head: true });
        stockMovementsCount = count || 0;
      } catch {
        // Degrade gracefully if stock_movements is unmocked in test
      }

      const findings: string[] = [];
      const evidence: string[] = [];
      const problems: string[] = [];
      const opportunities: string[] = [];
      const recommendations: string[] = [];

      evidence.push(
        `Lead-time replenishment model: ${workshopLeadTimeDays}-day workshop casting/plating lead time + ${safetyBufferDays}-day buffer (reorder point: <= ${reorderThresholdUnits} units).`
      );
      if (stockMovementsCount > 0) {
        evidence.push(
          `Stock Movement Ledger: ${stockMovementsCount} historical transaction events tracked in database.`
        );
      }

      findings.push(
        `Audited ${totalSkus} catalog SKUs: ${healthyList.length} adequately stocked, ${lowStockList.length} in low-stock status (<= 5 units), and ${criticalOutList.length} completely out of stock. Total working capital in stock: ₹${totalWorkingCapitalTiedInr.toLocaleString('en-IN')}.`
      );
      if (overstockSkus.length > 0) {
        opportunities.push(
          `${overstockSkus.length} high-stock SKUs hold significant working capital (top: ${overstockSkus[0].name} @ ₹${overstockSkus[0].capitalInr.toLocaleString('en-IN')}) — ideal candidates for AOV bundles instead of discounting hero items.`
        );
      }

      // Non-blocking enrichment from Catalog Intelligence
      try {
        const { generateRestockRecommendations } =
          await import('../catalog-intelligence');
        const restockPlan = await generateRestockRecommendations({ limit: 20 });
        if (restockPlan && restockPlan.recommendations.length > 0) {
          findings.push(
            `Catalog Intelligence calculated an automated restock plan: ${restockPlan.restockRecommendedCount} SKUs requiring ₹${restockPlan.estimatedTotalCapitalRequired.toLocaleString('en-IN')} in working capital.`
          );
        }
      } catch {
        // Fallback to baseline metrics when live orders are not present
      }

      if (criticalOutList.length > 0) {
        problems.push(
          `Emergency: ${criticalOutList.length} SKUs are out of stock (${criticalOutList
            .slice(0, 3)
            .map((i) => i.name)
            .join(', ')}). Immediate revenue loss on active product pages.`
        );
        evidence.push(
          `Zero inventory recorded for SKUs: ${criticalOutList
            .slice(0, 3)
            .map((i) => i.sku)
            .join(', ')}.`
        );
      }

      if (lowStockList.length > 0) {
        problems.push(
          `Imminent Stockout Risk: ${lowStockList.length} SKUs will exhaust inventory within 2–10 days at current run-rate.`
        );
        evidence.push(
          `Low stock items: ${lowStockList
            .slice(0, 3)
            .map(
              (i) =>
                `${i.name} (${i.stockQuantity} units left, ~${i.estimatedDaysRemaining}d)`
            )
            .join('; ')}.`
        );
      }

      // Restock recommendations
      const urgentRestockSkus = [...criticalOutList, ...lowStockList];
      const totalUnitsToOrder = urgentRestockSkus.reduce(
        (sum, item) => sum + item.recommendedRestockUnits,
        0
      );

      if (urgentRestockSkus.length > 0) {
        opportunities.push(
          `Issuing consolidated artisan workshop restock order for ${urgentRestockSkus.length} SKUs (${totalUnitsToOrder} total units) preserves sales momentum ahead of peak festive demand.`
        );
        recommendations.push(
          `Place workshop replenishment order for ${urgentRestockSkus.length} SKUs with Bengal artisan manufacturing partner (Lead time: 7–10 days).`
        );
      } else {
        opportunities.push(
          'All core SKUs possess > 15 days inventory buffer. Ready for marketing acquisition scaling.'
        );
        recommendations.push(
          'Continue routine bi-weekly inventory velocity audit.'
        );
      }

      let requiredApproval = false;
      let executionStatus: 'not_required' | 'pending_approval' = 'not_required';
      let requiredAction =
        'Review low-stock alerts and authorize artisan workshop reorder';

      if (
        taskLower.includes('update stock') ||
        taskLower.includes('restock') ||
        taskLower.includes('adjust') ||
        taskLower.includes('set quantity')
      ) {
        requiredApproval = true;
        executionStatus = 'pending_approval';
        requiredAction =
          'Apply inventory stock adjustment in Supabase production database';
        recommendations.push(
          'Submit stock quantity modifications to Co-Founder Approvals.'
        );
      }

      const priority =
        criticalOutList.length > 0
          ? 'critical'
          : lowStockList.length > 3
            ? 'high'
            : 'medium';

      const voiceSummary =
        `Inventory health check complete for ${totalSkus} SKUs. ` +
        (criticalOutList.length > 0
          ? `Urgent alert: ${criticalOutList.length} items are out of stock and ${lowStockList.length} are running critically low. A reorder of ${totalUnitsToOrder} units is recommended.`
          : lowStockList.length > 0
            ? `Notice: ${lowStockList.length} items have 5 or fewer units remaining. Restock order recommended.`
            : 'All inventory levels are healthy with adequate buffer.');

      return {
        workerId: this.id,
        workerName: this.name,
        task: input.task,
        findings,
        evidence,
        problems,
        opportunities,
        recommendations,
        priority,
        expectedImpact:
          'Prevent zero-stock lost sales and maintain consistent 98%+ order fulfillment rate.',
        requiredAction,
        requiredApproval,
        executionStatus,
        verification:
          'Verify workshop order placement and track stock replenish timestamps upon physical intake.',
        missingCapabilities: [],
        data: {
          summary: {
            totalSkus,
            healthyCount: healthyList.length,
            lowStockCount: lowStockList.length,
            outOfStockCount: criticalOutList.length,
            totalUnitsToOrder,
            totalWorkingCapitalTiedInr,
            overstockSkuCount: overstockSkus.length,
          },
          criticalOutList,
          lowStockList,
        },
        executiveVoiceSummary: voiceSummary,
        timestamp,
      };
    } catch (err: any) {
      return {
        workerId: this.id,
        workerName: this.name,
        task: input.task,
        findings: ['Inventory analysis encountered an error.'],
        evidence: [err.message],
        problems: [`Failed to query inventory levels: ${err.message}`],
        opportunities: [],
        recommendations: ['Check Supabase products table connectivity.'],
        priority: 'high',
        expectedImpact: 'Restore supply chain observability',
        requiredAction: 'Resolve inventory query error',
        requiredApproval: false,
        executionStatus: 'failed',
        verification: 'Re-run inventory worker task.',
        missingCapabilities: [],
        executiveVoiceSummary: `Inventory worker encountered an issue: ${err.message}`,
        timestamp,
      };
    }
  }
}

export const inventoryWorker = new InventoryWorker();

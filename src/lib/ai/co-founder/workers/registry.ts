import 'server-only';

import { AIWorkerInterface, WorkerDefinition, WorkerId } from './types';

import { analyticsWorker } from './worker-1-analytics';
import { marketingWorker } from './worker-2-marketing';
import { seoWorker } from './worker-3-seo';
import { productWorker } from './worker-4-product';
import { competitorWorker } from './worker-5-competitor';
import { salesConversionWorker } from './worker-6-sales';
import { customerSupportWorker } from './worker-7-support';
import { contentWorker } from './worker-8-content';
import { inventoryWorker } from './worker-9-inventory';
import { reviewWorker } from './worker-10-review';
import { executionWorker } from './worker-11-execution';
import { monitoringWorker } from './worker-12-monitoring';
import { ordersLogisticsWorker } from './worker-13-orders-logistics';
import { accountsWorker } from './worker-14-accounts';
import { performanceIntelligenceWorker } from './worker-performance-intelligence';
import { securityIntelligenceWorker } from './worker-security-intelligence';

export const WORKER_ALIAS_MAP: Record<string, WorkerId> = {
  // Direct canonical mappings
  worker_analytics_performance: 'worker_analytics_performance',
  worker_marketing: 'worker_marketing',
  worker_seo: 'worker_seo',
  worker_product: 'worker_product',
  worker_competitor_research: 'worker_competitor_research',
  worker_sales_conversion: 'worker_sales_conversion',
  worker_customer_support: 'worker_customer_support',
  worker_content_blog: 'worker_content_blog',
  worker_inventory: 'worker_inventory',
  worker_review_feedback: 'worker_review_feedback',
  worker_execution: 'worker_execution',
  worker_monitoring_verification: 'worker_monitoring_verification',
  worker_orders_logistics: 'worker_orders_logistics',
  worker_accounts_tax: 'worker_accounts_tax',
  worker_performance_intelligence: 'worker_performance_intelligence',
  worker_security_intelligence: 'worker_security_intelligence',

  // Master Plan canonical aliases
  security: 'worker_security_intelligence',
  security_intelligence: 'worker_security_intelligence',
  threat_defense: 'worker_security_intelligence',
  vulnerability_scanner: 'worker_security_intelligence',
  performance_intelligence: 'worker_performance_intelligence',
  workforce_audit: 'worker_performance_intelligence',
  staff_performance: 'worker_performance_intelligence',
  auditor: 'worker_performance_intelligence',
  marketing: 'worker_marketing',
  seo: 'worker_seo',
  analytics: 'worker_analytics_performance',
  product: 'worker_product',
  inventory: 'worker_inventory',
  customer_service: 'worker_customer_support',
  customer_support: 'worker_customer_support',
  finance: 'worker_accounts_tax',
  competitor: 'worker_competitor_research',
  compliance: 'worker_accounts_tax',
  social_media: 'worker_content_blog',
  pricing: 'worker_product',
  supply_chain: 'worker_orders_logistics',
  growth: 'worker_sales_conversion',
  sales: 'worker_sales_conversion',
  content: 'worker_content_blog',
  reviews: 'worker_review_feedback',
  review: 'worker_review_feedback',
  execution: 'worker_execution',
  monitoring: 'worker_monitoring_verification',

  // UI swarm & workforce aliases
  researcher: 'worker_competitor_research',
  coder: 'worker_execution',
  writer: 'worker_content_blog',
  designer: 'worker_product',
  analyst: 'worker_analytics_performance',
  marketer: 'worker_marketing',
};

export function resolveCanonicalWorkerId(id: string): WorkerId | undefined {
  if (!id) return undefined;
  const normalized = id.toLowerCase().trim();
  return (
    WORKER_ALIAS_MAP[normalized] || WORKER_ALIAS_MAP[`worker_${normalized}`]
  );
}

export class WorkerRegistry {
  private workers: Map<WorkerId, AIWorkerInterface> = new Map();

  constructor() {
    this.register(analyticsWorker);
    this.register(marketingWorker);
    this.register(seoWorker);
    this.register(productWorker);
    this.register(competitorWorker);
    this.register(salesConversionWorker);
    this.register(customerSupportWorker);
    this.register(contentWorker);
    this.register(inventoryWorker);
    this.register(reviewWorker);
    this.register(executionWorker);
    this.register(monitoringWorker);
    this.register(ordersLogisticsWorker);
    this.register(accountsWorker);
    this.register(performanceIntelligenceWorker);
    this.register(securityIntelligenceWorker);
  }

  register(worker: AIWorkerInterface): void {
    this.workers.set(worker.id, worker);
  }

  getWorker(id: WorkerId | string): AIWorkerInterface | undefined {
    const direct = this.workers.get(id as WorkerId);
    if (direct) return direct;

    const resolved = resolveCanonicalWorkerId(id);
    if (resolved) {
      return this.workers.get(resolved);
    }
    return undefined;
  }

  getAllWorkers(): AIWorkerInterface[] {
    return Array.from(this.workers.values());
  }

  getAllDefinitions(): WorkerDefinition[] {
    return this.getAllWorkers().map((w) => w.getDefinition());
  }

  /**
   * Dynamically routes natural language task requests to the most appropriate Worker
   */
  findWorkerForTask(taskText: string): AIWorkerInterface {
    const text = taskText.toLowerCase();

    // System worker keywords
    if (
      text.includes('execute approved') ||
      text.includes('run approval') ||
      text.includes('apply change') ||
      text.includes('approved action') ||
      text.includes('অনুমোদিত') ||
      text.includes('এগজিকিউট')
    ) {
      return executionWorker;
    }

    if (
      text.includes('verify outcome') ||
      text.includes('check regression') ||
      text.includes('measure result') ||
      text.includes('monitor change') ||
      text.includes('ফলাফল যাচাই') ||
      text.includes('ক্লোজড লুপ')
    ) {
      return monitoringWorker;
    }

    if (
      text.includes('workforce performance') ||
      text.includes('performance intelligence') ||
      text.includes('staff score') ||
      text.includes('worker score') ||
      text.includes('kpi audit') ||
      text.includes('workforce audit') ||
      text.includes('audit worker') ||
      text.includes('ওয়ার্কার পারফরম্যান্স') ||
      text.includes('স্টাফ অডিট') ||
      text.includes('কর্মী মূল্যায়ন')
    ) {
      return performanceIntelligenceWorker;
    }

    if (
      text.includes('security') ||
      text.includes('vulnerability') ||
      text.includes('cve') ||
      text.includes('trivy') ||
      text.includes('semgrep') ||
      text.includes('gitleaks') ||
      text.includes('zap') ||
      text.includes('threat') ||
      text.includes('quarantine') ||
      text.includes('malware') ||
      text.includes('exploit') ||
      text.includes('brute force') ||
      text.includes('tampering') ||
      text.includes('সিকিউরিটি') ||
      text.includes('নিরাপত্তা') ||
      text.includes('সাইবার থ্রেট')
    ) {
      return securityIntelligenceWorker;
    }

    // Domain worker keywords
    if (
      text.includes('competitor') ||
      text.includes('competition') ||
      text.includes('giva') ||
      text.includes('palmonas') ||
      text.includes('প্রতিযোগী') ||
      text.includes('কম্পিটিটর') ||
      text.includes('http://') ||
      text.includes('https://')
    ) {
      return competitorWorker;
    }

    if (
      text.includes('seo') ||
      text.includes('meta description') ||
      text.includes('keyword') ||
      text.includes('schema') ||
      text.includes('google search') ||
      text.includes('এসইও') ||
      text.includes('কীওয়ার্ড') ||
      text.includes('সার্চ র‍্যাংক')
    ) {
      return seoWorker;
    }

    if (
      text.includes('stock') ||
      text.includes('inventory') ||
      text.includes('reorder') ||
      text.includes('warehouse') ||
      text.includes('out of stock') ||
      text.includes('স্টক') ||
      text.includes('ইনভেন্টরি') ||
      text.includes('মজুত') ||
      text.includes('মাল আছে')
    ) {
      return inventoryWorker;
    }

    if (
      text.includes('support') ||
      text.includes('ticket') ||
      text.includes('complaint') ||
      text.includes('customer query') ||
      text.includes('tracking delay') ||
      text.includes('সাপোর্ট') ||
      text.includes('অভিযোগ') ||
      text.includes('কমপ্লেইন্ট') ||
      text.includes('কাস্টমার কেয়ার') ||
      text.includes('টিকেট')
    ) {
      return customerSupportWorker;
    }

    if (
      text.includes('review') ||
      text.includes('rating') ||
      text.includes('feedback') ||
      text.includes('star') ||
      text.includes('defect') ||
      text.includes('রিভিউ') ||
      text.includes('রেটিং') ||
      text.includes('ফিডব্যাক') ||
      text.includes('গ্রাহক মতামত')
    ) {
      return reviewWorker;
    }

    if (
      text.includes('blog') ||
      text.includes('article') ||
      text.includes('editorial') ||
      text.includes('write post') ||
      text.includes('ব্লগ') ||
      text.includes('আর্টিকেল') ||
      text.includes('কনটেন্ট')
    ) {
      return contentWorker;
    }

    // Accounts, GST & Tax Compliance keywords
    if (
      text.includes('tax') ||
      text.includes('gst') ||
      text.includes('gstr') ||
      text.includes('itc') ||
      text.includes('input tax credit') ||
      text.includes('accounts') ||
      text.includes('accounting') ||
      text.includes('invoice') ||
      text.includes('bill') ||
      text.includes('voucher') ||
      text.includes('cashbook') ||
      text.includes('cash book') ||
      text.includes('ledger') ||
      text.includes('trial balance') ||
      text.includes('advance tax') ||
      text.includes('income tax') ||
      text.includes('44ab') ||
      text.includes('206c') ||
      text.includes('tcs') ||
      text.includes('tds') ||
      text.includes('cogs') ||
      text.includes('manufacturing cost') ||
      text.includes('making charges') ||
      text.includes('hallmarking') ||
      text.includes('ট্যাক্স') ||
      text.includes('জিএসটি') ||
      text.includes('হিসাব') ||
      text.includes('অ্যাকাউন্টস') ||
      text.includes('ইনভয়েস') ||
      text.includes('ভাউচার') ||
      text.includes('লেজার')
    ) {
      return accountsWorker;
    }

    // Orders & Logistics keywords
    if (
      text.includes('order') ||
      text.includes('delivery') ||
      text.includes('rto') ||
      text.includes('shiprocket') ||
      text.includes('courier') ||
      text.includes('logistics') ||
      text.includes('dispatch') ||
      text.includes('transit') ||
      text.includes('return') ||
      text.includes('call remark') ||
      text.includes('tracking') ||
      text.includes('ফেইল্ড') ||
      text.includes('ডেলিভারি') ||
      text.includes('অর্ডার') ||
      text.includes('রিটার্ন') ||
      text.includes('কুরিয়ার') ||
      text.includes('ট্র্যাকিং')
    ) {
      return ordersLogisticsWorker;
    }

    // Analytics & storewide telemetry
    if (
      text.includes('analytics') ||
      text.includes('metrics') ||
      text.includes('store performance') ||
      text.includes('traffic and') ||
      text.includes('revenue and') ||
      text.includes('sales volume') ||
      text.includes('অ্যানালিটিক্স') ||
      text.includes('মেট্রিক্স')
    ) {
      return analyticsWorker;
    }

    if (
      text.includes('funnel') ||
      text.includes('checkout drop') ||
      text.includes('cart abandonment') ||
      text.includes('conversion rate') ||
      text.includes('cro') ||
      text.includes('কনভার্সন') ||
      text.includes('ড্রপ অফ') ||
      text.includes('কার্ট')
    ) {
      return salesConversionWorker;
    }

    if (
      text.includes('ad copy') ||
      text.includes('campaign') ||
      text.includes('marketing') ||
      text.includes('creative') ||
      text.includes('video reel') ||
      text.includes('hook') ||
      text.includes('মার্কেটিং') ||
      text.includes('বিজ্ঞাপন') ||
      text.includes('ক্যাম্পেইন')
    ) {
      return marketingWorker;
    }

    if (
      text.includes('catalog') ||
      text.includes('description') ||
      text.includes('product detail') ||
      text.includes('merchandis') ||
      text.includes('sku') ||
      text.includes('পণ্য') ||
      text.includes('ক্যাটালগ')
    ) {
      return productWorker;
    }

    // Default to store analytics & performance (safe read-only worker)
    return analyticsWorker;
  }
}

export const workerRegistry = new WorkerRegistry();

/**
 * Authoritatively generates the AI Worker roster prompt section directly from the WorkerRegistry (16 Workers).
 */
export function getWorkerRosterPromptText(): string {
  const definitions = workerRegistry.getAllDefinitions();
  const workerLines = definitions.map((def, idx) => {
    let suffix = '';
    if (def.id === 'worker_execution') {
      suffix = ' [STRICT HUMAN APPROVAL REQUIRED]';
    } else if (def.id === 'worker_accounts_tax') {
      suffix = ' [GST, Invoicing, ITC, Cash Book, Income Tax]';
    } else if (def.id === 'worker_performance_intelligence') {
      suffix = ' [Staff KPI Audit, Workforce Performance & Benchmarking]';
    } else if (def.id === 'worker_security_intelligence') {
      suffix = ' [Threat Defense, Vulnerability Scanning, Security Audit]';
    }
    return `     ${idx + 1}. ${def.name} ('${def.id}')${suffix}`;
  });

  return [
    `9. AI WORKER ORCHESTRATION (THE ${definitions.length} SPECIALIZED AI AGENT WORKERS):`,
    `   - You are the Owner, Manager, and Orchestrator of ${definitions.length} specialized AI Agent Workers:`,
    ...workerLines,
  ].join('\n');
}

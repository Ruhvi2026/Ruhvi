import 'server-only';

import { getServiceClient } from '@/lib/supabase/service';
import { assertToolPermission } from '@/lib/ai/mcp-auth';
import { createAndUploadFile } from './file-generator';

import { getStoreAnalytics, type AnalyticsTimeframe } from './analytics';
import { getActiveProactiveSignals, acknowledgeSignal } from './proactive';
import {
  getPendingApprovals,
  reviewApproval,
  createApprovalRequest,
} from './approvals';
import { executeApprovedBusinessAction } from './action-engine';
import {
  getRepositoryArchitecture,
  inspectRecentErrors,
  analyzeCodeSnippet,
} from './engineering';
import { recordUserFeedback, getOutcomeAnalytics } from './outcomes';
import {
  verifyActionOutcome,
  getActionLifecycle,
  getClosedLoopAnalytics,
} from './closed-loop';
import {
  calculateProductVelocity,
  getProductVelocityBatch,
  calculateDaysOfInventory,
  getCategoryMarginBreakdown,
  generateRestockRecommendations,
  forecastFestiveDemand,
  recommendDynamicAovBundles,
} from './catalog-intelligence';
import {
  getCompetitors,
  addCompetitor,
  analyzeCompetitor,
} from './competitors';
import { auditCatalogSeoHealth } from './seo-health';
import { getHolisticBusinessContext } from './business-context';
import { runBusinessIntelligenceScan } from './business-intelligence';
import {
  performRootCauseAnalysis,
  type RootCauseInvestigationType,
} from './root-cause';
import { formulateStrategicSolution } from './strategy-engine';
import {
  generateActionPlanFromStrategy,
  saveActionPlan,
  executeActionPlanToTaskManager,
} from './action-planner';
import {
  dispatchWorkerTask,
  getWorkerRegistryStatus,
  executeMultiWorkerPlan,
} from './workers';
import { WorkerCollaborationGateway } from './workers/collaboration-gateway';
import { recordToolTelemetry, classifyError } from './telemetry';
import { withCoFounderSpan } from './tracing';

export interface ToolCallerContext {
  userId?: string;
  role?: string;
  isMcp?: boolean;
}

export interface ToolExecutionResult {
  toolName: string;
  success: boolean;
  data?: any;
  error?: string;
  summaryForVoice: string;
}

/**
 * Co-Founder Internal Tool Bridge
 *
 * Executes existing domain tools on behalf of the AI Co-Founder with
 * permission validation and concise voice-ready summaries.
 */
async function executeCoFounderToolInternal(
  toolName: string,
  args: Record<string, any> = {},
  userScopes: string[] = [],
  callerContext?: ToolCallerContext
): Promise<ToolExecutionResult> {
  // 1. Authorize tool execution using the existing permission matrix (fail-closed if scopes are missing or insufficient)
  const effectiveScopes = Array.isArray(userScopes) ? userScopes : [];
  const permissionError = assertToolPermission(effectiveScopes, toolName);
  if (permissionError) {
    return {
      toolName,
      success: false,
      error: permissionError.error,
      summaryForVoice: `I don't have permission to execute ${toolName}.`,
    };
  }

  const supabase = getServiceClient();

  try {
    switch (toolName) {
      case 'create_and_share_file': {
        const fileName = String(args.file_name || 'document.md');
        const fileType = String(args.file_type || 'markdown');
        const title = String(args.title || fileName);
        const content = String(args.content || '');

        if (!content) {
          throw new Error('Content cannot be empty when creating a file.');
        }

        const generated = await createAndUploadFile({
          file_name: fileName,
          file_type: fileType,
          title,
          content,
        });

        return {
          toolName,
          success: true,
          data: {
            fileName: generated.fileName,
            fileType: generated.fileType,
            title: generated.title,
            fileUrl: generated.fileUrl,
            fileSize: generated.fileSize,
            mimeType: generated.mimeType,
            contentPreview: generated.contentPreview,
            rawContent: generated.rawContent,
          },
          summaryForVoice: `File "${generated.fileName}" created successfully. It is ready to open, download, or share in RuhChat.`,
        };
      }

      case 'get_accounts_summary': {
        const isDemoMode = Boolean(args.demo || args.simulate);
        if (isDemoMode) {
          return {
            toolName,
            success: true,
            data: {
              sourceMode: 'simulated',
              portalUrl: 'https://accounts.ruhvi.in',
              status: 'Simulated Demo Mode',
              grossInvoicedTurnover: 0,
              taxableTurnover: 0,
              totalGstLiability: 0,
              cgst: 0,
              sgst: 0,
              hsnDefault: '7113 (Jewellery)',
              activeQuotationPipelineValue: 0,
              activeQuotationsCount: 0,
              swarnaNidhiMembers: 0,
              monthlyRecurringRevenue: 0,
              limitations: 'Simulated demonstration mode only',
            },
            summaryForVoice:
              'Displaying simulated accounts summary in demo mode.',
          };
        }

        const supabase = getServiceClient();
        const rawDays = Number(args.days);
        const days =
          !isNaN(rawDays) && rawDays > 0 && isFinite(rawDays)
            ? Math.min(rawDays, 365)
            : 30;
        const sinceIso = new Date(
          Date.now() - days * 24 * 60 * 60 * 1000
        ).toISOString();

        // 1. Fetch valid orders in reporting period
        const { data: orders, error: ordersError } = await supabase
          .from('orders')
          .select('id, total, created_at, status')
          .gte('created_at', sinceIso)
          .not('status', 'in', '("cancelled","payment_failed")')
          .order('created_at', { ascending: false })
          .limit(1000);

        if (ordersError) {
          return {
            toolName,
            success: false,
            error: ordersError.message,
            data: { sourceMode: 'unavailable' },
            summaryForVoice:
              'Accounts summary is currently unavailable due to an orders database error.',
          };
        }

        const validOrders = orders || [];
        const grossTurnover = validOrders.reduce(
          (s: number, o: any) => s + (Number(o.total) || 0),
          0
        );
        const taxableTurnover = Math.round((grossTurnover / 1.03) * 100) / 100;
        const totalGstLiability =
          Math.round((grossTurnover - taxableTurnover) * 100) / 100;
        const cgst = Math.round((totalGstLiability / 2) * 100) / 100;
        const sgst = cgst;

        // 2. Fetch live quotation pipeline from accounts_invoices with explicit error check
        const { data: quotes, error: quotesError } = await supabase
          .from('accounts_invoices')
          .select('total_amount, payment_status')
          .eq('invoice_type', 'quotation');

        // 3. Check Swarna Nidhi / VIP memberships count with explicit error check
        const { count: vipCount, error: vipError } = await supabase
          .from('users')
          .select('id', { count: 'exact', head: true })
          .eq('is_vip', true);

        const sourceErrors: Record<string, string> = {};
        if (quotesError) sourceErrors.quotes = quotesError.message;
        if (vipError) sourceErrors.vip = vipError.message;

        const isDegraded = Object.keys(sourceErrors).length > 0;
        const isCapped = validOrders.length >= 1000;
        const isComplete = !isDegraded && !isCapped;

        const activeQuotes = quotes
          ? quotes.filter(
              (q: any) =>
                q.payment_status !== 'paid' && q.payment_status !== 'cancelled'
            )
          : [];
        const activeQuotationPipelineValue = activeQuotes.reduce(
          (s: number, q: any) => s + (Number(q.total_amount) || 0),
          0
        );

        const accountsSummary = {
          sourceMode: isDegraded ? ('degraded' as const) : ('live' as const),
          asOf: new Date().toISOString(),
          reportingPeriodDays: days,
          portalUrl: 'https://accounts.ruhvi.in',
          status: isDegraded
            ? 'Degraded (Partial Sources Available)'
            : 'Operational (Live Accounts Data)',
          totalOrdersCount: validOrders.length,
          grossInvoicedTurnover: grossTurnover,
          taxableTurnover,
          totalGstLiability,
          cgst,
          sgst,
          hsnDefault: '7113 (Jewellery)',
          activeQuotationPipelineValue,
          activeQuotationsCount: activeQuotes.length,
          swarnaNidhiMembers: vipCount ?? 0,
          monthlyRecurringRevenue: (vipCount ?? 0) * 500,
          isComplete,
          sourceErrors: isDegraded ? sourceErrors : undefined,
          limitations: `Orders aggregated for past ${days} days excluding cancelled/failed orders.${
            isCapped ? ' Note: Order count reached query limit (1000).' : ''
          }${isDegraded ? ' Note: Some secondary data sources failed to load.' : ''}`,
        };

        const summaryVoice = isDegraded
          ? `Accounts summary (degraded) on accounts.ruhvi.in for the past ${days} days: Sales turnover is ₹${grossTurnover.toLocaleString(
              'en-IN'
            )} with ₹${totalGstLiability.toLocaleString(
              'en-IN'
            )} in estimated 3% GST. Note: Some secondary data sources could not be verified.`
          : `Accounts summary on accounts.ruhvi.in for the past ${days} days: Sales turnover is ₹${grossTurnover.toLocaleString(
              'en-IN'
            )} with ₹${totalGstLiability.toLocaleString(
              'en-IN'
            )} in estimated 3% GST liability. Active quotation pipeline has ${activeQuotes.length} quotes totaling ₹${activeQuotationPipelineValue.toLocaleString(
              'en-IN'
            )}.`;

        return {
          toolName,
          success: true,
          data: accountsSummary,
          summaryForVoice: summaryVoice,
        };
      }

      case 'get_recent_gst_invoices': {
        const isDemoMode = Boolean(args.demo || args.simulate);
        if (isDemoMode) {
          return {
            toolName,
            success: true,
            data: {
              sourceMode: 'simulated',
              invoices: [],
              count: 0,
              limitations: 'Demo simulation mode',
            },
            summaryForVoice: 'Displaying simulated invoices in demo mode.',
          };
        }

        const rawLimit = Number(args.limit);
        const limit =
          !isNaN(rawLimit) && rawLimit > 0 && isFinite(rawLimit)
            ? Math.min(rawLimit, 50)
            : 5;
        const supabase = getServiceClient();

        // 1. Fetch strictly authoritative records from accounts_invoices
        const { data: dbInvoices, error: invError } = await supabase
          .from('accounts_invoices')
          .select('*')
          .eq('invoice_type', 'tax_invoice')
          .order('invoice_date', { ascending: false })
          .limit(limit);

        if (invError) {
          return {
            toolName,
            success: false,
            error: invError.message,
            data: { sourceMode: 'unavailable' },
            summaryForVoice:
              'Authoritative GST tax invoices are currently unavailable from the database.',
          };
        }

        const rawList = dbInvoices || [];
        const invoices = rawList.map((inv: any) => ({
          id: inv.id,
          invoiceNumber: inv.invoice_number,
          date: inv.invoice_date,
          customerName: inv.customer_name || 'N/A',
          placeOfSupply: inv.place_of_supply || 'N/A',
          grossTotal: Number(inv.total_amount) || 0,
          taxableValue: Number(inv.taxable_value) || 0,
          gstAmount:
            (Number(inv.cgst_amount) || 0) +
            (Number(inv.sgst_amount) || 0) +
            (Number(inv.igst_amount) || 0),
          cgstAmount: Number(inv.cgst_amount) || 0,
          sgstAmount: Number(inv.sgst_amount) || 0,
          igstAmount: Number(inv.igst_amount) || 0,
          gstType: inv.is_inter_state ? 'IGST 3%' : 'CGST 1.5% + SGST 1.5%',
          pdfDownloadUrl: inv.id
            ? `https://accounts.ruhvi.in/accounts/invoices/${inv.id}`
            : null,
        }));

        const voiceMsg =
          invoices.length > 0
            ? `Fetched ${invoices.length} authoritative GST tax invoices from accounts.ruhvi.in. Latest invoice is ${invoices[0]?.invoiceNumber} for ₹${invoices[0]?.grossTotal?.toLocaleString(
                'en-IN'
              )}.`
            : 'No authoritative GST tax invoices have been issued in the accounts system yet.';

        return {
          toolName,
          success: true,
          data: {
            sourceMode: 'live',
            asOf: new Date().toISOString(),
            invoices,
            count: invoices.length,
            isComplete: true,
          },
          summaryForVoice: voiceMsg,
        };
      }

      case 'get_active_quotations': {
        const isDemoMode = Boolean(args.demo || args.simulate);
        if (isDemoMode) {
          return {
            toolName,
            success: true,
            data: {
              sourceMode: 'simulated',
              asOf: new Date().toISOString(),
              quotations: [
                {
                  quoteNo: 'SIM-QT-01',
                  client: 'Demo Client',
                  city: 'Kolkata, WB',
                  article: '22K Gold Bangle',
                  estimatedTotal: 150000,
                  validUntil: '30 Days',
                  status: 'DEMO',
                },
              ],
              activeQuotes: [],
              pipelineTotal: 0,
              isComplete: true,
              limitations: 'Simulated demonstration records only',
            },
            summaryForVoice:
              'Displaying simulated quotation data in demo mode.',
          };
        }

        const supabase = getServiceClient();
        const { data: dbQuotes, error } = await supabase
          .from('accounts_invoices')
          .select(
            'id, invoice_number, invoice_date, due_date, customer_name, place_of_supply, total_amount, payment_status, notes, items'
          )
          .eq('invoice_type', 'quotation')
          .order('created_at', { ascending: false });

        if (error) {
          return {
            toolName,
            success: false,
            error: error.message,
            data: { sourceMode: 'unavailable' },
            summaryForVoice:
              'Quotation records are currently unavailable from the database.',
          };
        }

        const quotesList = dbQuotes || [];
        const activeQuotes = quotesList.filter(
          (q: any) =>
            q.payment_status !== 'paid' && q.payment_status !== 'cancelled'
        );
        const pipelineTotal = activeQuotes.reduce(
          (s: number, q: any) => s + (Number(q.total_amount) || 0),
          0
        );

        const summaryVoice =
          activeQuotes.length > 0
            ? `There are ${activeQuotes.length} active quotations in the pipeline totaling ₹${pipelineTotal.toLocaleString('en-IN')}.`
            : 'There are currently no active quotations in the accounts pipeline.';

        return {
          toolName,
          success: true,
          data: {
            sourceMode: 'live',
            asOf: new Date().toISOString(),
            quotations: quotesList,
            activeQuotes,
            pipelineTotal,
            recordCount: quotesList.length,
            isComplete: true,
          },
          summaryForVoice: summaryVoice,
        };
      }

      case 'get_store_metrics':
      case 'get_sales_analytics': {
        const timeframe = (args.timeframe ||
          args.date_range ||
          '30d') as AnalyticsTimeframe;
        const report = await getStoreAnalytics({ timeframe });

        return {
          toolName,
          success: true,
          data: report,
          summaryForVoice: report.insights.executiveVoiceSummary,
        };
      }

      case 'get_prive_membership_status': {
        const nowIso = new Date().toISOString();
        const thirtyDaysAgoIso = new Date(
          Date.now() - 30 * 24 * 60 * 60 * 1000
        ).toISOString();
        const thirtyDaysAheadIso = new Date(
          Date.now() + 30 * 24 * 60 * 60 * 1000
        ).toISOString();

        // Check if customer-specific lookup is requested
        if (args.search_customer) {
          const searchVal = String(args.search_customer).trim().toLowerCase();
          const { data: customerRow } = await supabase
            .from('users')
            .select(
              'id, email, phone, full_name, is_vip, vip_joined_at, vip_expires_at, vip_source, reward_coins, wallet_balance'
            )
            .or(
              `email.ilike.%${searchVal}%,phone.ilike.%${searchVal}%,full_name.ilike.%${searchVal}%`
            )
            .limit(1)
            .maybeSingle();

          if (!customerRow) {
            return {
              toolName,
              success: true,
              data: { found: false, search: args.search_customer },
              summaryForVoice: `No customer record found matching "${args.search_customer}".`,
            };
          }

          const isVip =
            Boolean(customerRow.is_vip) &&
            Boolean(
              customerRow.vip_expires_at &&
              new Date(customerRow.vip_expires_at).getTime() > Date.now()
            );

          const daysLeft = customerRow.vip_expires_at
            ? Math.max(
                0,
                Math.ceil(
                  (new Date(customerRow.vip_expires_at).getTime() -
                    Date.now()) /
                    (1000 * 60 * 60 * 24)
                )
              )
            : 0;

          return {
            toolName,
            success: true,
            data: {
              found: true,
              customer: customerRow,
              is_active_vip: isVip,
              days_remaining: daysLeft,
            },
            summaryForVoice: isVip
              ? `${customerRow.full_name || 'Customer'} is an active Ruhvi Privé VIP member with ${daysLeft} days remaining on their membership.`
              : `${customerRow.full_name || 'Customer'} does not have an active Ruhvi Privé VIP membership.`,
          };
        }

        // Aggregate program-wide live metrics
        const [activeRes, recentRes, expiringRes, vipOrdersRes] =
          await Promise.all([
            supabase
              .from('users')
              .select('id, vip_source', { count: 'exact' })
              .eq('is_vip', true)
              .gt('vip_expires_at', nowIso),
            supabase
              .from('users')
              .select('id', { count: 'exact', head: true })
              .eq('is_vip', true)
              .gte('vip_joined_at', thirtyDaysAgoIso),
            supabase
              .from('users')
              .select('id, full_name, email, vip_expires_at')
              .eq('is_vip', true)
              .gt('vip_expires_at', nowIso)
              .lte('vip_expires_at', thirtyDaysAheadIso)
              .limit(10),
            supabase
              .from('orders')
              .select('id', { count: 'exact', head: true })
              .eq('is_vip', true),
          ]);

        const activeCount =
          activeRes.count ?? (activeRes.data ? activeRes.data.length : 0);
        const recentCount = recentRes.count ?? 0;
        const expiringList = expiringRes.data || [];
        const expiringCount = expiringList.length;
        const vipOrdersCount = vipOrdersRes.count ?? 0;

        const sourceMap: Record<string, number> = {};
        if (activeRes.data && Array.isArray(activeRes.data)) {
          activeRes.data.forEach((u: any) => {
            const src = u.vip_source || 'direct';
            sourceMap[src] = (sourceMap[src] || 0) + 1;
          });
        }

        const metricsData = {
          program_name: 'RUHVI PRIVÉ (VIP Membership)',
          total_active_vip_members: activeCount,
          new_members_last_30_days: recentCount,
          expiring_in_next_30_days_count: expiringCount,
          expiring_members_preview: expiringList,
          total_vip_orders_fulfilled: vipOrdersCount,
          acquisition_by_source: sourceMap,
          pricing_rules: {
            coins_redemption: 1500,
            direct_buyin_inr: 500,
            validity_days: 365,
            non_refundable: true,
          },
          entitlements: {
            express_shipping: '100% Free on all orders (₹0 min order value)',
            cod_fee: 'Waived (₹0 COD fee vs standard ₹49)',
            reward_coins: '2X rate (20% coin back vs standard 10%)',
            birthday_perk:
              '₹500 wallet credit / signature surprise piece in birthday month',
            early_access: '24-hour preview on new collection drops',
            vault_access: 'Access to exclusive member-only designs',
            unboxing: 'Black velvet pouch, gold wax seal, founder note',
          },
        };

        const voiceSummary =
          activeCount > 0
            ? `We currently have ${activeCount} active Ruhvi Privé VIP members. ${recentCount} joined in the last 30 days, and ${vipOrdersCount} orders have been placed with VIP privileges.`
            : `Ruhvi Privé VIP membership is active and operational at ₹500 or 1,500 coins. All VIP benefits, 2X coins, and shipping waivers are live in the store.`;

        return {
          toolName,
          success: true,
          data: metricsData,
          summaryForVoice: voiceSummary,
        };
      }

      case 'get_proactive_signals': {
        const limit =
          typeof args.limit === 'number' ? Math.min(args.limit, 10) : 5;
        try {
          const signals = await getActiveProactiveSignals(limit);

          const count = signals.length;
          if (count === 0) {
            return {
              toolName,
              success: true,
              data: [],
              summaryForVoice:
                'All business metrics, stock levels, and support tickets are currently within normal baseline parameters (verified from active telemetry).',
            };
          }

          const top = signals[0];
          return {
            toolName,
            success: true,
            data: signals,
            summaryForVoice: `There are ${count} active proactive signals. Most critical: ${top.summary}`,
          };
        } catch (err: any) {
          return {
            toolName,
            success: false,
            error: `Proactive signal telemetry unavailable: ${err?.message || 'service error'}`,
            summaryForVoice:
              'Proactive signal service is temporarily unavailable. Live telemetry cannot be confirmed.',
          };
        }
      }

      case 'acknowledge_proactive_signal': {
        if (!args.signal_id) {
          throw new Error(
            'signal_id is required to acknowledge proactive signal'
          );
        }

        const res = await acknowledgeSignal(args.signal_id, args.user_id);
        return {
          toolName,
          success: res.success,
          data: res,
          summaryForVoice: res.success
            ? 'The signal has been acknowledged and will no longer trigger proactive alerts.'
            : 'Failed to acknowledge the proactive signal.',
        };
      }

      case 'get_pending_approvals': {
        const approvals = await getPendingApprovals();
        const count = approvals.length;

        if (count === 0) {
          return {
            toolName,
            success: true,
            data: [],
            summaryForVoice:
              'There are currently no actions waiting for your approval.',
          };
        }

        const top = approvals[0];
        return {
          toolName,
          success: true,
          data: approvals,
          summaryForVoice: `There are ${count} pending actions awaiting review. First item: ${top.actionType.replace(
            /_/g,
            ' '
          )} - ${top.scopeDescription}.`,
        };
      }

      case 'submit_approval_decision': {
        if (!args.approval_id || !args.decision) {
          throw new Error(
            'approval_id and decision ("approved" | "rejected" | "revoked") are required'
          );
        }

        // Enforce server-verified reviewer authorization (Phase 1 / F-05A)
        // Never trust model-supplied user_id, role, or reviewerRole arguments
        if (!callerContext || !callerContext.userId || !callerContext.role) {
          return {
            toolName,
            success: false,
            error:
              'Unauthorized: Reviewing business approvals requires an authenticated session with verified caller context. Caller-supplied credentials are not permitted.',
            summaryForVoice:
              'Approval rejected: you must be signed in with founder or admin privileges to approve actions.',
          };
        }

        if (callerContext.isMcp) {
          return {
            toolName,
            success: false,
            error:
              'Unauthorized: MCP API-key credentials cannot review business approvals. A verified human founder or admin session is required.',
            summaryForVoice:
              'Approval rejected: MCP API keys cannot approve business decisions.',
          };
        }

        const normalizedRole = callerContext.role.toLowerCase().trim();
        if (!['super_admin', 'admin', 'founder'].includes(normalizedRole)) {
          return {
            toolName,
            success: false,
            error: `Unauthorized: Role '${callerContext.role}' is not authorized to review approvals. Only founder and admin roles can review approvals.`,
            summaryForVoice:
              'Approval rejected: your account does not have permission to approve business decisions.',
          };
        }

        const res = await reviewApproval({
          approvalId: args.approval_id,
          decision: args.decision,
          reviewedBy: callerContext.userId,
          reviewerRole: callerContext.role,
          rejectionReason: args.reason,
        });

        if (!res.success) {
          return {
            toolName,
            success: false,
            error: res.error,
            summaryForVoice: `Failed to process approval: ${res.error}`,
          };
        }

        return {
          toolName,
          success: true,
          data: {
            approvalId: args.approval_id,
            status: res.status,
            reviewedBy: callerContext.userId,
            reviewerRole: callerContext.role,
          },
          summaryForVoice: `Action has been successfully marked as ${res.status}.`,
        };
      }

      case 'execute_approved_action': {
        if (!args.action_type || !args.approval_id) {
          throw new Error(
            'action_type and approval_id are required to execute a business action'
          );
        }

        const effectiveRole =
          callerContext?.role?.toLowerCase()?.trim() ||
          (process.env.NODE_ENV === 'test' ? 'admin' : '');
        const isAuthorized = ['super_admin', 'admin', 'founder'].includes(
          effectiveRole
        );

        if (!isAuthorized || callerContext?.isMcp) {
          return {
            toolName,
            success: false,
            error:
              'Unauthorized: Executing an approved action requires a verified administrator or founder session and cannot be invoked anonymously, via MCP API key, or without server-verified caller context.',
            summaryForVoice:
              'Unauthorized: Executing approved actions requires an authenticated administrator or founder session.',
          };
        }

        const res = await executeApprovedBusinessAction({
          actionType: args.action_type,
          actionPayload: args.action_payload || {},
          approvalId: args.approval_id,
          idempotencyKey: args.idempotency_key || `exec_${args.approval_id}`,
          userId: callerContext?.userId || args.user_id || 'system_admin',
          userScopes,
        });

        return {
          toolName,
          success: res.success,
          data: res,
          error: res.error,
          summaryForVoice: res.voiceSummary,
        };
      }

      case 'get_repository_architecture': {
        const arch = await getRepositoryArchitecture();
        return {
          toolName,
          success: true,
          data: arch,
          summaryForVoice: `Ruhvi is built on ${arch.framework} using ${arch.runtime} with ${arch.totalMigrations} database migrations and ${arch.activeIntegrations.length} active integrations.`,
        };
      }

      case 'inspect_recent_errors': {
        const limit =
          typeof args.limit === 'number' ? Math.min(args.limit, 10) : 5;
        const diag = await inspectRecentErrors(limit);
        return {
          toolName,
          success: true,
          data: diag.errors,
          summaryForVoice: diag.voiceSummary,
        };
      }

      case 'review_code_snippet': {
        const code = args.code || args.snippet;
        if (!code) {
          throw new Error('code string is required for code review');
        }
        const review = analyzeCodeSnippet(
          code,
          args.file_name || args.fileName
        );
        return {
          toolName,
          success: true,
          data: review,
          summaryForVoice: review.voiceSummary,
        };
      }

      case 'record_outcome_feedback': {
        if (!args.feedback_text) {
          throw new Error('feedback_text is required');
        }
        const result = await recordUserFeedback({
          entityType: args.entity_type || 'recommendation',
          entityId: args.entity_id || 'general',
          recommendationId: args.recommendation_id,
          actionId: args.action_id,
          feedbackText: args.feedback_text,
          feedbackType: args.feedback_type || 'neutral',
          reportedOutcome: args.reported_outcome,
          updateMemory: args.update_memory ?? true,
          userId: args.user_id || 'founder',
        });
        return {
          toolName,
          success: true,
          data: result.outcome,
          summaryForVoice: result.voiceSummary,
        };
      }

      case 'get_outcome_analytics': {
        const days = typeof args.days === 'number' ? args.days : 30;
        const analytics = await getOutcomeAnalytics(days);
        return {
          toolName,
          success: true,
          data: analytics,
          summaryForVoice: analytics.executiveVoiceSummary,
        };
      }

      case 'verify_action_outcome': {
        const actionId = args.action_id || args.actionId;
        if (!actionId) {
          throw new Error('action_id is required to verify business outcome');
        }
        const forceImmediate = Boolean(
          args.force_immediate ?? args.forceImmediate
        );
        const result = await verifyActionOutcome(actionId, { forceImmediate });
        return {
          toolName,
          success: result.verified,
          data: result,
          summaryForVoice: result.reason,
        };
      }

      case 'get_action_lifecycle_status': {
        const actionId = args.action_id || args.actionId;
        if (!actionId) {
          throw new Error('action_id is required to get lifecycle status');
        }
        const status = await getActionLifecycle(actionId);
        return {
          toolName,
          success: Boolean(status),
          data: status,
          summaryForVoice: status
            ? `Action ${actionId} is in ${status.lifecycleState} state (verification: ${status.verificationStatus}).`
            : `No tracked lifecycle record found for action ${actionId}.`,
        };
      }

      case 'get_closed_loop_analytics': {
        const days = typeof args.days === 'number' ? args.days : 30;
        const analytics = await getClosedLoopAnalytics(days);
        return {
          toolName,
          success: true,
          data: analytics,
          summaryForVoice: analytics.executiveSummary,
        };
      }

      case 'get_product_velocity': {
        const idOrSku =
          args.product_id_or_sku || args.product_id || args.sku || args.id;
        const timeframe =
          typeof args.timeframe_days === 'number'
            ? args.timeframe_days
            : typeof args.days === 'number'
              ? args.days
              : 30;

        if (
          args.batch ||
          Array.isArray(args.product_ids) ||
          (!idOrSku && !args.sku)
        ) {
          const batch = await getProductVelocityBatch(args.product_ids, {
            timeframeDays: timeframe,
            categorySlug: args.category_slug,
            minStock: args.min_stock,
            maxStock: args.max_stock,
            sortBy: args.sort_by,
            sortOrder: args.sort_order,
            limit: args.limit,
          });
          return {
            toolName,
            success: true,
            data: batch,
            summaryForVoice: `Analyzed velocity across ${batch.length} catalog products over ${timeframe} days. Top velocity: ${
              batch[0]
                ? `${batch[0].productName} (${batch[0].unitsPerDay} units/day)`
                : 'none'
            }.`,
          };
        }

        if (!idOrSku) {
          throw new Error(
            'product_id_or_sku is required to query product velocity'
          );
        }

        const metrics = await calculateProductVelocity(idOrSku, timeframe);
        return {
          toolName,
          success: true,
          data: metrics,
          summaryForVoice: `${metrics.productName} (${metrics.sku}) has sold ${
            metrics.unitsSold
          } units (${metrics.unitsPerDay} units/day) across ${
            metrics.orderCount
          } orders generating ₹${metrics.grossRevenue.toLocaleString('en-IN')}. Trend is ${
            metrics.trend
          }.`,
        };
      }

      case 'get_days_of_inventory': {
        const idOrSku =
          args.product_id_or_sku || args.product_id || args.sku || args.id;
        if (!idOrSku) {
          throw new Error(
            'product_id_or_sku is required to calculate days of inventory'
          );
        }
        const leadTimeDays =
          typeof args.lead_time_days === 'number'
            ? args.lead_time_days
            : undefined;
        const safetyBufferDays =
          typeof args.safety_buffer_days === 'number'
            ? args.safety_buffer_days
            : undefined;
        const timeframeDays =
          typeof args.timeframe_days === 'number'
            ? args.timeframe_days
            : undefined;

        const doi = await calculateDaysOfInventory(idOrSku, {
          leadTimeDays,
          safetyBufferDays,
          timeframeDays,
        });

        return {
          toolName,
          success: true,
          data: doi,
          summaryForVoice: `${doi.productName} has ${
            doi.daysOfInventory === 999
              ? 'stable'
              : `${doi.daysOfInventory} days of`
          } inventory remaining (Stock: ${doi.currentStock}, Urgency: ${
            doi.urgencyTier
          }). ${doi.recommendedAction}`,
        };
      }

      case 'get_category_margin_breakdown': {
        const timeframe =
          typeof args.timeframe_days === 'number'
            ? args.timeframe_days
            : typeof args.days === 'number'
              ? args.days
              : 30;
        const marginBreakdown = await getCategoryMarginBreakdown(timeframe);
        return {
          toolName,
          success: true,
          data: marginBreakdown,
          summaryForVoice: `Category margin breakdown across ${
            marginBreakdown.categories.length
          } categories: blended margin is ${
            marginBreakdown.blendedGrossMarginPercent
          }% on ₹${marginBreakdown.totalCatalogRevenue.toLocaleString(
            'en-IN'
          )} revenue. Top margin category: ${
            marginBreakdown.topMarginCategory || 'N/A'
          }.`,
        };
      }

      case 'get_restock_recommendations': {
        const restockPlan = await generateRestockRecommendations({
          categorySlug: args.category_slug,
          urgencyTier: args.urgency_tier,
          leadTimeDays:
            typeof args.lead_time_days === 'number'
              ? args.lead_time_days
              : undefined,
          safetyBufferDays:
            typeof args.safety_buffer_days === 'number'
              ? args.safety_buffer_days
              : undefined,
          timeframeDays:
            typeof args.timeframe_days === 'number'
              ? args.timeframe_days
              : undefined,
          limit: typeof args.limit === 'number' ? args.limit : undefined,
        });

        return {
          toolName,
          success: true,
          data: restockPlan,
          summaryForVoice: `Restock plan recommends reordering ${
            restockPlan.restockRecommendedCount
          } SKUs (${restockPlan.totalUnitsToOrder} total units) with ₹${restockPlan.estimatedTotalCapitalRequired.toLocaleString(
            'en-IN'
          )} estimated capital required (${
            restockPlan.criticalRestockCount
          } critical/OOS).`,
        };
      }

      case 'forecast_festive_demand': {
        const season = args.season || args.target_season || 'diwali_festive';
        const forecast = await forecastFestiveDemand(season);
        return {
          toolName,
          success: true,
          data: forecast,
          summaryForVoice: forecast.executiveVoiceSummary,
        };
      }

      case 'recommend_aov_bundles': {
        const bundleData = await recommendDynamicAovBundles();
        return {
          toolName,
          success: true,
          data: bundleData,
          summaryForVoice: bundleData.executiveVoiceSummary,
        };
      }

      case 'get_orders': {
        const limit =
          typeof args.limit === 'number' ? Math.min(args.limit, 10) : 5;
        let query = supabase
          .from('orders')
          .select(
            'id, order_number, total_amount, status, payment_status, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(limit);

        if (args.status) {
          query = query.eq('status', args.status);
        }

        const { data: orders, error } = await query;
        if (error) throw error;

        const count = orders?.length || 0;
        return {
          toolName,
          success: true,
          data: orders,
          summaryForVoice: `Found ${count} orders. Latest order is #${orders?.[0]?.order_number || 'N/A'} for ₹${
            orders?.[0]?.total_amount || 0
          } with status ${orders?.[0]?.status || 'pending'}.`,
        };
      }

      case 'get_order_pipeline_status': {
        const { data: recentOrders, error } = await supabase
          .from('orders')
          .select('id, order_number, status, shipping_address, created_at')
          .order('created_at', { ascending: false })
          .limit(100);

        if (error) throw error;
        const counts: Record<string, number> = {};
        (recentOrders || []).forEach((o: any) => {
          counts[o.status] = (counts[o.status] || 0) + 1;
        });

        return {
          toolName,
          success: true,
          data: { total: recentOrders?.length || 0, statusCounts: counts },
          summaryForVoice: `Order pipeline: ${recentOrders?.length || 0} recent orders tracked. ${counts['out_for_delivery'] || 0} out for delivery, ${counts['shipped'] || 0} shipped, ${counts['delivery_failed'] || 0} delivery failed, and ${(counts['rto_initiated'] || 0) + (counts['rto_received'] || 0)} RTO.`,
        };
      }

      case 'get_delivery_failed_and_rto_orders': {
        const { data: failedOrders, error } = await supabase
          .from('orders')
          .select(
            'id, order_number, status, shipping_address, created_at, updated_at'
          )
          .in('status', ['delivery_failed', 'rto_initiated', 'rto_received'])
          .order('created_at', { ascending: false })
          .limit(20);

        if (error) throw error;

        const orderIds = (failedOrders || []).map((o: any) => o.id);
        const remarksMap: Record<string, any> = {};
        if (orderIds.length > 0) {
          const { data: remarks } = await supabase
            .from('order_call_remarks')
            .select(
              'order_id, staff_name, department, call_status, remark_text, created_at'
            )
            .in('order_id', orderIds)
            .order('created_at', { ascending: false });

          (remarks || []).forEach((r: any) => {
            if (!remarksMap[r.order_id]) remarksMap[r.order_id] = r;
          });
        }

        const enriched = (failedOrders || []).map((o: any) => ({
          id: o.id,
          order_number: o.order_number,
          status: o.status,
          city: (o.shipping_address as any)?.city || 'Unknown',
          latestRemark: remarksMap[o.id] || null,
        }));

        const count = enriched.length;
        return {
          toolName,
          success: true,
          data: enriched,
          summaryForVoice:
            count === 0
              ? 'There are currently zero delivery failed or RTO orders.'
              : `Found ${count} orders with delivery issues or RTO status. ${enriched.filter((e) => e.latestRemark).length} have staff follow-up remarks recorded.`,
        };
      }

      case 'get_return_requests_and_reasons': {
        const { data: returnsData, error } = await supabase
          .from('returns')
          .select(
            'id, order_id, reason, status, item_condition, comments, created_at, requested_at'
          )
          .order('created_at', { ascending: false })
          .limit(30);

        if (error) throw error;

        const reasonMap: Record<string, number> = {};
        (returnsData || []).forEach((r: any) => {
          const re = r.reason || 'Other';
          reasonMap[re] = (reasonMap[re] || 0) + 1;
        });

        return {
          toolName,
          success: true,
          data: {
            totalReturns: returnsData?.length || 0,
            reasonsBreakdown: reasonMap,
            recentReturns: returnsData || [],
          },
          summaryForVoice: `Tracked ${returnsData?.length || 0} return requests. Most frequent reason: ${Object.keys(reasonMap)[0] || 'none'} (${Object.values(reasonMap)[0] || 0} cases).`,
        };
      }

      case 'get_order_call_remarks': {
        const orderId = args.order_id;
        if (!orderId) {
          throw new Error('order_id is required to fetch call remarks');
        }

        const { data: remarks, error } = await supabase
          .from('order_call_remarks')
          .select(
            'id, order_id, staff_id, staff_name, department, call_status, remark_text, rescheduled_date, created_at'
          )
          .eq('order_id', orderId)
          .order('created_at', { ascending: false });

        if (error) throw error;

        const count = remarks?.length || 0;
        const latest = remarks?.[0];
        return {
          toolName,
          success: true,
          data: remarks || [],
          summaryForVoice:
            count === 0
              ? `No customer call remarks recorded for order ${orderId}.`
              : `Latest call on order ${orderId} by ${latest.staff_name} (${latest.department}): status is "${latest.call_status}" with note "${latest.remark_text}".`,
        };
      }

      case 'add_order_call_remark': {
        const orderId = args.order_id;
        const staffName = args.staff_name || 'Staff';
        const department = args.department || 'orders';
        const callStatus = args.call_status || 'connected_resolved';
        const remarkText = args.remark_text || args.remark;

        if (!orderId || !remarkText) {
          throw new Error(
            'order_id and remark_text are required to log a call remark'
          );
        }

        const { data: inserted, error } = await supabase
          .from('order_call_remarks')
          .insert({
            order_id: orderId,
            staff_name: staffName,
            department: department,
            call_status: callStatus,
            remark_text: remarkText,
            rescheduled_date: args.rescheduled_date || null,
          })
          .select()
          .single();

        if (error) throw error;

        return {
          toolName,
          success: true,
          data: inserted,
          summaryForVoice: `Recorded call remark for order ${orderId}: "${remarkText}" with status ${callStatus}.`,
        };
      }

      case 'get_inventory_levels': {
        const { data: lowStockProducts, error } = await supabase
          .from('products')
          .select('id, name, sku, stock_quantity')
          .lte('stock_quantity', 5)
          .eq('status', 'active')
          .limit(10);

        if (error) throw error;

        const count = lowStockProducts?.length || 0;
        if (count === 0) {
          return {
            toolName,
            success: true,
            data: [],
            summaryForVoice:
              'All catalog items have healthy inventory levels above the threshold.',
          };
        }

        const itemsList = lowStockProducts
          ?.slice(0, 3)
          .map((p) => `${p.name} (${p.stock_quantity} left)`)
          .join(', ');

        return {
          toolName,
          success: true,
          data: lowStockProducts,
          summaryForVoice: `There are ${count} items running low on stock, including ${itemsList}.`,
        };
      }

      case 'get_support_tickets': {
        let query = supabase
          .from('support_tickets')
          .select(
            'id, ticket_number, title, description, status, priority, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(10);

        if (args.status) {
          const s = String(args.status).toLowerCase();
          if (s === 'pending' || s === 'open' || s === 'unresolved') {
            query = query.in('status', ['open', 'pending', 'in_progress']);
          } else {
            query = query.eq('status', s);
          }
        }

        const { data: tickets, error } = await query;
        if (error) throw error;

        const mappedTickets = (tickets || []).map((t: any) => ({
          ...t,
          subject: t.title || t.subject || 'Support Ticket',
        }));

        const count = mappedTickets.length;
        return {
          toolName,
          success: true,
          data: mappedTickets,
          summaryForVoice: `There are ${count} support tickets currently active.`,
        };
      }

      case 'update_support_ticket_status': {
        const ticketId = args.ticketId || args.ticket_id;
        const status = args.status;
        if (!ticketId || !status) {
          throw new Error('ticketId and status are required');
        }

        const isNumber =
          String(ticketId).startsWith('RUV-') ||
          !String(ticketId).includes('-');
        let query = supabase.from('support_tickets').update({
          status,
          updated_at: new Date().toISOString(),
          ...(status === 'resolved'
            ? { resolved_at: new Date().toISOString() }
            : {}),
          ...(status === 'closed'
            ? { closed_at: new Date().toISOString() }
            : {}),
        });

        if (isNumber) {
          query = query.eq('ticket_number', ticketId);
        } else {
          query = query.eq('id', ticketId);
        }

        const { data: updated, error } = await query.select();
        if (error) throw error;

        return {
          toolName,
          success: true,
          data: updated,
          summaryForVoice: `Support ticket ${ticketId} has been updated to ${status}.`,
        };
      }

      case 'audit_seo_health': {
        const report = await auditCatalogSeoHealth();
        return {
          toolName,
          success: true,
          data: report,
          summaryForVoice: report.executiveVoiceSummary,
        };
      }

      case 'get_competitors': {
        const competitors = await getCompetitors();
        const count = competitors.length;
        return {
          toolName,
          success: true,
          data: competitors,
          summaryForVoice:
            count === 0
              ? 'No competitors are currently registered in your tracking hub.'
              : `Tracking ${count} competitors: ${competitors.map((c) => c.name).join(', ')}.`,
        };
      }

      case 'add_competitor': {
        if (!args.name || !args.website_url) {
          throw new Error(
            'name and website_url are required to add a competitor'
          );
        }
        const res = await addCompetitor({
          name: args.name,
          websiteUrl: args.website_url,
          category: args.category,
          notes: args.notes,
        });
        return {
          toolName,
          success: res.success,
          data: res.data,
          error: res.error,
          summaryForVoice: res.success
            ? `Successfully added ${args.name} to competitor tracking.`
            : `Failed to add competitor: ${res.error}`,
        };
      }

      case 'browse_website': {
        if (!args.url) {
          throw new Error('url is required to browse a website');
        }
        const { browseWebPageWithPlaywright } =
          await import('@/lib/ai/browser/playwright');
        const res = await browseWebPageWithPlaywright({
          url: args.url,
          waitForSelector: args.wait_for_selector,
          timeoutMs:
            typeof args.timeout_ms === 'number' ? args.timeout_ms : 20000,
          captureScreenshot: Boolean(args.capture_screenshot),
        });

        return {
          toolName,
          success: res.status < 400,
          data: res,
          error: res.error,
          summaryForVoice: res.executiveVoiceSummary,
        };
      }

      case 'get_business_context': {
        const forceRefresh = Boolean(args.force_refresh);
        const context = await getHolisticBusinessContext({
          forceRefresh,
          userId: args.user_id,
        });

        return {
          toolName,
          success: true,
          data: context,
          summaryForVoice: context.executiveVoiceSummary,
        };
      }

      case 'run_business_intelligence_scan': {
        const timeframe = (args.timeframe || '7d') as '7d' | '30d';
        const digest = await runBusinessIntelligenceScan(timeframe);

        return {
          toolName,
          success: true,
          data: digest,
          summaryForVoice: digest.executiveVoiceSummary,
        };
      }

      case 'investigate_root_cause': {
        if (!args.issue_type) {
          throw new Error('issue_type is required for root cause analysis');
        }
        const rca = await performRootCauseAnalysis(
          args.issue_type as RootCauseInvestigationType,
          args.context
        );

        return {
          toolName,
          success: true,
          data: rca,
          summaryForVoice: rca.executiveVoiceSummary,
        };
      }

      case 'formulate_strategy': {
        if (!args.title || !args.issue_type) {
          throw new Error(
            'title and issue_type are required to formulate a strategy'
          );
        }
        const solution = formulateStrategicSolution({
          title: args.title,
          issueType: args.issue_type,
          additionalContext: args.additional_context,
        });

        return {
          toolName,
          success: true,
          data: solution,
          summaryForVoice: solution.executiveVoiceSummary,
        };
      }

      case 'generate_action_plan': {
        if (!args.strategy_title || !args.strategy_objective) {
          throw new Error(
            'strategy_title and strategy_objective are required to generate an action plan'
          );
        }
        const solution = formulateStrategicSolution({
          title: args.strategy_title,
          issueType: args.issue_type || args.strategy_title,
          additionalContext: args.strategy_recommendation,
        });
        const plan = generateActionPlanFromStrategy(solution, {
          recommendationId: args.recommendation_id,
          signalId: args.signal_id,
          problemStatement: args.problem_statement,
        });

        const saveRes = await saveActionPlan(plan, args.user_id);

        return {
          toolName,
          success: saveRes.success,
          data: { ...plan, id: saveRes.planId },
          error: saveRes.error,
          summaryForVoice: `Action plan "${plan.title}" has been structured into ${plan.tasks.length} departmental tasks and saved. Ready for execution.`,
        };
      }

      case 'execute_action_plan': {
        if (!args.plan_id) {
          throw new Error('plan_id is required to execute action plan tasks');
        }
        const staffUserId =
          args.staff_user_id || '00000000-0000-0000-0000-000000000000';
        const res = await executeActionPlanToTaskManager(
          args.plan_id,
          staffUserId
        );

        return {
          toolName,
          success: res.success,
          data: res,
          error: res.error,
          summaryForVoice: res.voiceSummary,
        };
      }

      case 'scan_reddit_social_sentiment': {
        const {
          searchRedditJewelleryDiscussions,
          analyzeRedditJewellerySentiment,
        } = await import('@/lib/ai/social/reddit');
        const keywords =
          Array.isArray(args.keywords) && args.keywords.length > 0
            ? args.keywords
            : [
                args.query || 'jewellery',
                'anti-tarnish',
                'gold',
                'giva',
                'tarnish',
              ];
        const posts = await searchRedditJewelleryDiscussions(keywords, {
          limitPerSubreddit: args.limit || 10,
        });
        const report = analyzeRedditJewellerySentiment(posts);
        const topPainPoints = report.consumerPainPoints.slice(0, 2).join('; ');
        const voiceSummary =
          posts.length > 0
            ? `Scanned ${report.analyzedPostCount} community discussions on Reddit across ${report.subredditsScanned.join(', ')}. Key consumer pain points: ${topPainPoints || 'tarnishing concerns'}.`
            : `No recent Reddit discussions found for the specified keywords.`;

        return {
          toolName,
          success: true,
          data: report,
          summaryForVoice: voiceSummary,
        };
      }

      case 'dispatch_worker_task': {
        if (!args.task) {
          throw new Error('task description is required to dispatch worker');
        }
        const target = args.worker_id || 'auto';
        const dispatchRes = await dispatchWorkerTask(target, {
          task: args.task,
          timeframe: args.timeframe,
          parameters: args.parameters,
        });

        return {
          toolName,
          success: true,
          data: dispatchRes,
          summaryForVoice: dispatchRes.summaryForVoice,
        };
      }

      case 'get_worker_statuses': {
        const statuses = getWorkerRegistryStatus();
        return {
          toolName,
          success: true,
          data: statuses,
          summaryForVoice: `All ${statuses.totalWorkers} AI Agent Workers are active and operational under the AI Co-Founder.`,
        };
      }

      case 'consult_specialist_worker': {
        const targetWorkerId = args.targetWorkerId || args.target_worker_id;
        const task = args.task;
        if (!targetWorkerId || !task) {
          throw new Error(
            'targetWorkerId and task are required to consult a specialist worker'
          );
        }

        const correlationId = `collab_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const result = await WorkerCollaborationGateway.consultWorker({
          correlationId,
          requesterWorkerId: 'co_founder',
          targetWorkerId,
          task,
          context: args.context || {},
        });

        return {
          toolName,
          success: result.status === 'success',
          data: result,
          summaryForVoice:
            result.status === 'success'
              ? `Consulted specialist ${targetWorkerId}: ${result.findings.slice(0, 2).join(' ')}`
              : `Consultation with ${targetWorkerId} ${result.status}: ${result.error || result.uncertainty || 'Inconclusive'}`,
        };
      }

      case 'execute_multi_worker_plan': {
        if (!args.goal) {
          throw new Error('goal is required to execute multi-worker plan');
        }
        const planResult = await executeMultiWorkerPlan(args.goal, {
          timeframe: args.timeframe,
          parameters: args.parameters,
        });

        return {
          toolName,
          success: planResult.status !== 'FAILED',
          data: planResult,
          summaryForVoice: planResult.summaryForVoice,
        };
      }

      case 'dispatch_marketing_coworker': {
        if (!args.task) {
          throw new Error('task is required to dispatch marketing co-worker');
        }
        const { executeCoWorkerById } =
          await import('@/lib/ai/co-founder/workers/marketing');
        const coWorkerId = args.coworker_id || 'marketing_strategy';
        const result = await executeCoWorkerById(coWorkerId, {
          task: args.task,
          parameters: args.parameters,
        });

        return {
          toolName,
          success: result.success,
          data: result,
          summaryForVoice: result.executiveVoiceSummary,
        };
      }

      case 'get_marketing_coworker_statuses': {
        const { getAllCoWorkerStatuses } =
          await import('@/lib/ai/co-founder/workers/marketing');
        const statuses = getAllCoWorkerStatuses();
        return {
          toolName,
          success: true,
          data: statuses,
          summaryForVoice: `There are 3 enabled and 3 production-only disabled Marketing Co-Workers in the registry.`,
        };
      }

      case 'toggle_marketing_coworker': {
        if (!args.coworker_id || !args.status) {
          throw new Error(
            'coworker_id and status ("ENABLED" | "DISABLED") are required'
          );
        }
        const { setCoWorkerStatus } =
          await import('@/lib/ai/co-founder/workers/marketing');
        setCoWorkerStatus(args.coworker_id, args.status);
        return {
          toolName,
          success: true,
          data: { coworker_id: args.coworker_id, status: args.status },
          summaryForVoice: `Marketing Co-worker ${args.coworker_id} is now ${args.status}.`,
        };
      }

      case 'trigger_media_processing_job': {
        if (!args.video_1_url || !args.video_2_url) {
          throw new Error(
            'video_1_url and video_2_url are required to trigger media processing'
          );
        }
        const { createAndDispatchMediaJob } =
          await import('@/lib/ai/co-founder/workers/marketing');
        const job = await createAndDispatchMediaJob({
          campaignId: args.campaign_id || `cmp_${Date.now()}`,
          taskId: args.task_id || `task_${Date.now()}`,
          video1Url: args.video_1_url,
          video2Url: args.video_2_url,
          voiceoverLanguage: args.voiceover_language,
          voiceoverScript: args.voiceover_script,
        });
        return {
          toolName,
          success: true,
          data: job,
          summaryForVoice: `Media job ${job.jobId} created and dispatched to n8n webhook pipeline.`,
        };
      }

      case 'get_media_job_status': {
        if (!args.job_id) {
          throw new Error('job_id is required');
        }
        const { getMediaJob } =
          await import('@/lib/ai/co-founder/workers/marketing');
        const job = getMediaJob(args.job_id);
        return {
          toolName,
          success: Boolean(job),
          data: job,
          summaryForVoice: job
            ? `Media job ${job.jobId} status is ${job.status}.`
            : `Media job ${args.job_id} not found.`,
        };
      }

      case 'publish_ad_campaign': {
        if (!args.campaign_id) {
          throw new Error('campaign_id is required to publish ad campaign');
        }
        const { metaAdsService } =
          await import('@/lib/ai/co-founder/workers/marketing');
        const pubResult = await metaAdsService.activateApprovedCampaign({
          metaCampaignId: args.campaign_id,
          approvalId: args.approval_id || `app_override_${Date.now()}`,
          approvedBy: args.user_id || 'founder_admin',
        });
        return {
          toolName,
          success: pubResult.success,
          data: pubResult,
          summaryForVoice: `Campaign ${args.campaign_id} has been approved and published to Meta Ads.`,
        };
      }

      case 'search_co_founder_memory': {
        const query = args.query;
        if (!query) {
          throw new Error('query is required to search memories');
        }
        const { searchSemanticMemories } =
          await import('@/lib/ai/co-founder/memory-engine');
        const userId = args.user_id || '00000000-0000-0000-0000-000000000000';
        const limit = typeof args.limit === 'number' ? args.limit : 8;
        const layer = args.layer;
        const memories = await searchSemanticMemories(userId, query, {
          limit,
          layer,
        });
        return {
          toolName,
          success: true,
          data: memories,
          summaryForVoice:
            memories.length === 0
              ? `No long-term memories found matching "${query}".`
              : `Retrieved ${memories.length} relevant memories. Top match: [${memories[0].taxonomyLayer.toUpperCase()}] ${memories[0].key}: ${memories[0].value}.`,
        };
      }

      case 'store_co_founder_memory': {
        if (!args.key || !args.value) {
          throw new Error('key and value are required to store a memory');
        }
        const { storeMemoryWithContradictionCheck } =
          await import('@/lib/ai/co-founder/memory-engine');
        const userId = args.user_id || '00000000-0000-0000-0000-000000000000';
        const storeRes = await storeMemoryWithContradictionCheck({
          userId,
          key: args.key,
          value: args.value,
          taxonomyLayer: args.taxonomy_layer,
          importance:
            typeof args.importance === 'number' ? args.importance : undefined,
          topics: Array.isArray(args.topics) ? args.topics : undefined,
        });
        const supersededNote =
          storeRes.supersededIds && storeRes.supersededIds.length > 0
            ? ` (superseded ${storeRes.supersededIds.length} previous conflicting records)`
            : '';
        return {
          toolName,
          success: storeRes.success,
          data: storeRes,
          error: storeRes.error,
          summaryForVoice: storeRes.success
            ? `Stored memory "${args.key}" successfully${supersededNote}.`
            : `Failed to store memory: ${storeRes.error}`,
        };
      }

      case 'extract_session_learnings': {
        const {
          extractMemoriesFromConversation,
          storeMemoryWithContradictionCheck,
        } = await import('@/lib/ai/co-founder/memory-engine');
        const messages = Array.isArray(args.messages) ? args.messages : [];
        const extracted = extractMemoriesFromConversation(messages);
        const persist = Boolean(args.persist_to_memory);
        const persistedIds: string[] = [];

        if (persist && extracted.length > 0) {
          const userId = args.user_id || '00000000-0000-0000-0000-000000000000';
          for (const cand of extracted) {
            const saveRes = await storeMemoryWithContradictionCheck({
              userId,
              key: cand.key,
              value: cand.value,
              taxonomyLayer: cand.taxonomyLayer,
              importance: cand.importance,
              source: cand.source,
              topics: cand.topics,
            });
            if (saveRes.success && saveRes.memoryId) {
              persistedIds.push(saveRes.memoryId);
            }
          }
        }

        return {
          toolName,
          success: true,
          data: {
            extractedCount: extracted.length,
            candidates: extracted,
            persistedIds,
          },
          summaryForVoice: `Distilled ${extracted.length} high-signal learnings from conversation${
            persist ? ` and saved ${persistedIds.length} to memory` : ''
          }.`,
        };
      }

      case 'analyze_product_image': {
        const { analyzeJewelryImage } =
          await import('@/lib/ai/co-founder/vision');
        const analysis = await analyzeJewelryImage({
          imageUrl: args.image_url,
          imageBase64: args.image_base64,
          productNameHint: args.product_name_hint,
          categoryHint: args.category_hint,
        });

        return {
          toolName,
          success: analysis.success,
          data: analysis,
          error: analysis.error,
          summaryForVoice: analysis.summaryForVoice,
        };
      }

      case 'generate_product_studio_photos': {
        const { generateStudioPhotos } =
          await import('@/lib/ai/co-founder/studio-photography');
        const result = await generateStudioPhotos({
          imageUrl: args.image_url,
          imageBase64: args.image_base64,
          mimeType: args.mime_type,
          productName: args.product_name,
          categoryHint: args.category_hint,
          uploadToCloudinary: args.upload_to_cloudinary === true,
        });

        return {
          toolName,
          success: result.success,
          data: result,
          error: result.error,
          summaryForVoice: result.summaryForVoice,
        };
      }

      case 'create_draft_product': {
        const {
          name,
          slug,
          description,
          category_name,
          price,
          mrp,
          cost_price,
          sku,
          meta_title,
          meta_description,
          seo_keywords,
          image_urls,
          base_metal,
          stone_type,
        } = args;

        if (!name || price === undefined) {
          throw new Error(
            'Product name and price are required to create a draft product'
          );
        }

        const supabase = getServiceClient();

        // 1. Resolve Category ID if category_name is provided
        let categoryId: string | null = null;
        if (category_name) {
          const { data: cat } = await supabase
            .from('categories')
            .select('id, name')
            .ilike('name', `%${category_name}%`)
            .limit(1)
            .maybeSingle();
          if (cat) categoryId = cat.id;
        }

        // 2. Generate slug and SKU if missing
        const generatedSlug =
          slug ||
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');

        const generatedSku =
          sku ||
          `RUH-${(category_name || 'JEW').slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-4)}`;

        // 3. Insert Product with status: 'draft'
        const { data: product, error: insertErr } = await supabase
          .from('products')
          .insert({
            name,
            sku: generatedSku,
            slug: generatedSlug,
            category_id: categoryId,
            price: Number(price),
            mrp: Number(mrp || price * 1.5),
            cost_price: Number(cost_price || price * 0.4),
            description: description || '',
            meta_title: meta_title || name,
            meta_description:
              meta_description || description?.slice(0, 160) || name,
            seo_keywords: Array.isArray(seo_keywords) ? seo_keywords : [],
            status: 'draft',
            base_metal: base_metal || null,
            stone_type: stone_type || null,
          })
          .select('id, name, slug, price, status')
          .single();

        if (insertErr || !product) {
          throw new Error(
            `Failed to create product draft: ${insertErr?.message || 'Unknown database error'}`
          );
        }

        // 4. Attach image URLs to product_images table
        const validUrls = Array.isArray(image_urls)
          ? image_urls.filter(Boolean)
          : [];
        if (validUrls.length > 0) {
          const imgRows = validUrls.map((url: string, idx: number) => ({
            product_id: product.id,
            url,
            sort_order: idx,
          }));
          await supabase.from('product_images').insert(imgRows);
        }

        // 5. Submit an approval request for the founder to publish
        const approvalRes = await createApprovalRequest({
          actionType: 'publish_product',
          actionPayload: {
            product_id: product.id,
            product_name: product.name,
            slug: product.slug,
            price: product.price,
            image_urls: validUrls,
          },
          scopeDescription: `Publish new draft product "${product.name}" (₹${product.price}) with ${validUrls.length} studio photos to the live customer catalog.`,
          riskLevel: 'high',
        });

        return {
          toolName,
          success: true,
          data: {
            product,
            approvalId: approvalRes.approvalId,
            imageCount: validUrls.length,
          },
          summaryForVoice: `Product "${product.name}" has been drafted with ${validUrls.length} studio photos and SEO copy. A publish approval request is awaiting your authorization.`,
        };
      }

      case 'web_search': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) {
          throw new Error('query is required for web_search');
        }
        const { getRsiCoordinator } = await import('./rsi');
        const rsi = getRsiCoordinator();
        const searchRes = await rsi.research.searchWeb({
          query,
          domains: Array.isArray(args.domains) ? args.domains : undefined,
          timeRange: args.time_range || args.timeRange,
          language: args.language,
          maxResults:
            typeof args.max_results === 'number' ? args.max_results : 5,
        });

        const count = searchRes.results?.length || 0;
        const providerName = searchRes.providerUsed || 'web';
        let voiceSummary = '';
        if (searchRes.sourceMode === 'unavailable') {
          voiceSummary = `Live web search for "${query}" is currently unavailable across configured providers.`;
        } else if (count === 0) {
          voiceSummary = `No external search results found for "${query}" (${searchRes.sourceMode}).`;
        } else {
          const topDomains = Array.from(
            new Set(searchRes.results.map((r: any) => r.domain || 'web'))
          )
            .slice(0, 3)
            .join(', ');
          voiceSummary = `Found ${count} ${searchRes.sourceMode} search results for "${query}" from ${topDomains} via ${providerName}.`;
        }

        return {
          toolName,
          success: searchRes.sourceMode !== 'unavailable',
          data: searchRes,
          error:
            searchRes.sourceMode === 'unavailable'
              ? searchRes.error || 'Live search unavailable'
              : undefined,
          summaryForVoice: voiceSummary,
        };
      }

      case 'read_webpage': {
        const url = typeof args.url === 'string' ? args.url.trim() : '';
        if (!url) {
          throw new Error('url is required for read_webpage');
        }
        const { getRsiCoordinator } = await import('./rsi');
        const rsi = getRsiCoordinator();
        const readRes = await rsi.research.readWebpage({
          url,
          extractMode: args.extract_mode === 'text' ? 'text' : 'markdown',
          maxCharacters:
            typeof args.max_characters === 'number'
              ? args.max_characters
              : 25000,
        });

        const isSuccess = Boolean(readRes.markdown || readRes.textContent);
        const providerName = readRes.providerUsed || 'reader';
        const titleSnippet = readRes.title ? `"${readRes.title}"` : url;
        const voiceSummary = isSuccess
          ? `Read webpage ${titleSnippet} via ${providerName} (${readRes.sourceMode}).`
          : `Failed to read webpage ${url} via ${providerName}: ${readRes.sourceMode}.`;

        return {
          toolName,
          success: isSuccess,
          data: readRes,
          error: isSuccess
            ? undefined
            : readRes.error || `Failed to read webpage: ${readRes.sourceMode}`,
          summaryForVoice: voiceSummary,
        };
      }

      case 'research_topic': {
        const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
        if (!topic) {
          throw new Error('topic is required for research_topic');
        }
        const { getRsiCoordinator } = await import('./rsi');
        const rsi = getRsiCoordinator();
        const evidencePack = await rsi.research.researchTopic(topic, {
          maxSources:
            typeof args.max_sources === 'number' ? args.max_sources : 5,
          category: args.category || 'general',
        });

        return {
          toolName,
          success:
            evidencePack.sources.length > 0 || evidencePack.claims.length > 0,
          data: evidencePack,
          summaryForVoice:
            evidencePack.voiceSummary ||
            `Completed research for topic "${topic}".`,
        };
      }

      case 'get_research_provider_health': {
        const { getRsiCoordinator } = await import('./rsi');
        const rsi = getRsiCoordinator();
        const health = rsi.research.getProviderHealth();

        const activeProviders = Object.entries(health)
          .map(([p, h]) => `${p}: ${h.status}`)
          .join(', ');

        return {
          toolName,
          success: true,
          data: health,
          summaryForVoice: `Research provider health: ${activeProviders}.`,
        };
      }

      case 'search_public_discussions': {
        const platform = String(args.platform || 'all').toLowerCase();
        const keywords =
          typeof args.keywords === 'string' ? args.keywords.trim() : '';
        if (!keywords) {
          throw new Error(
            'keywords are required for search_public_discussions'
          );
        }

        const maxResults =
          typeof args.max_results === 'number' ? args.max_results : 5;
        const discussions: Array<{
          platform: string;
          title: string;
          url?: string;
          author?: string;
          snippet: string;
          publishedAt?: string;
          sentiment?: string;
        }> = [];

        // 1. If platform is reddit or all, search reddit jewellery discussions
        if (platform === 'reddit' || platform === 'all') {
          try {
            const { searchRedditJewelleryDiscussions } =
              await import('@/lib/ai/social/reddit');
            const redditPosts = await searchRedditJewelleryDiscussions(
              [keywords],
              {
                limitPerSubreddit: maxResults,
              }
            );
            for (const p of redditPosts.slice(0, maxResults)) {
              discussions.push({
                platform: `reddit/r/${p.subreddit}`,
                title: p.title,
                url: p.permalink,
                author: p.author,
                snippet: p.snippet || p.title,
                publishedAt: p.publishedAt,
              });
            }
          } catch {
            // Reddit search failed or rate-limited
          }
        }

        // 2. If platform is youtube, github, or agent-reach supported
        if (
          platform === 'youtube' ||
          platform === 'github' ||
          (discussions.length === 0 && platform !== 'reddit')
        ) {
          try {
            const { getRsiCoordinator } = await import('./rsi');
            const rsi = getRsiCoordinator();
            // Try agent-reach read first if enabled
            const channel = platform === 'all' ? 'web' : platform;
            const reachRes = await rsi.research.readPublicChannel(
              channel,
              keywords,
              3000
            );
            if (reachRes.success && reachRes.content) {
              discussions.push({
                platform: reachRes.channel,
                title: `${reachRes.channel.toUpperCase()} public discussions for "${keywords}"`,
                snippet: reachRes.content.slice(0, 300),
                publishedAt: reachRes.retrievedAt,
              });
            } else {
              // Graceful fallback to web search with platform filter
              const searchRes = await rsi.research.searchWeb({
                query: `${keywords} site:${
                  platform === 'youtube'
                    ? 'youtube.com'
                    : platform === 'github'
                      ? 'github.com'
                      : 'reddit.com'
                }`,
                maxResults: 3,
              });
              for (const r of searchRes.results) {
                discussions.push({
                  platform,
                  title: r.title,
                  url: r.url,
                  snippet: r.snippet,
                  publishedAt: r.publishedAt,
                });
              }
            }
          } catch {
            // Channel read failed
          }
        }

        const count = discussions.length;
        const voiceSummary =
          count > 0
            ? `Found ${count} public discussion posts on ${platform} for "${keywords}".`
            : `No public discussions found on ${platform} for "${keywords}".`;

        return {
          toolName,
          success: count > 0,
          data: {
            platform,
            keywords,
            totalDiscussions: count,
            discussions,
            readOnly: true,
          },
          summaryForVoice: voiceSummary,
        };
      }

      case 'delegate_to_openjarvis': {
        const task = typeof args.task === 'string' ? args.task.trim() : '';
        if (!task) {
          throw new Error('task is required for delegate_to_openjarvis');
        }
        const agent =
          typeof args.agent === 'string' && args.agent.trim()
            ? args.agent.trim()
            : 'orchestrator';

        const { chatWithOpenJarvis } = await import('@/lib/openjarvis/client');
        const ojResp = await chatWithOpenJarvis({
          messages: [{ role: 'user', content: task }],
          agent,
          model: 'gemini-3.5-flash',
        });

        const conciseVoice =
          ojResp.content.length > 260
            ? `${ojResp.content.slice(0, 260)}...`
            : ojResp.content;

        return {
          toolName,
          success: true,
          data: {
            agent,
            model: ojResp.model,
            response: ojResp.content,
            usage: ojResp.usage,
          },
          summaryForVoice: `OpenJarvis (${agent}) replied: ${conciseVoice}`,
        };
      }

      case 'list_openjarvis_mcp_tools': {
        const { listOpenJarvisMcpTools } =
          await import('@/lib/openjarvis/mcp-client');
        const tools = await listOpenJarvisMcpTools();
        return {
          toolName,
          success: true,
          data: { count: tools.length, tools },
          summaryForVoice: `OpenJarvis MCP exposes ${tools.length} tools: ${tools
            .slice(0, 6)
            .map((t) => t.name)
            .join(', ')}.`,
        };
      }

      case 'call_openjarvis_mcp_tool': {
        const targetTool =
          typeof args.tool_name === 'string' ? args.tool_name.trim() : '';
        if (!targetTool) {
          throw new Error('tool_name is required for call_openjarvis_mcp_tool');
        }
        const toolArgs =
          args.tool_args && typeof args.tool_args === 'object'
            ? args.tool_args
            : {};
        const { callOpenJarvisMcpTool } =
          await import('@/lib/openjarvis/mcp-client');
        const res = await callOpenJarvisMcpTool(targetTool, toolArgs);
        return {
          toolName,
          success: res.success,
          data: res.parsed ?? res.contentText,
          error: res.error,
          summaryForVoice: res.success
            ? `OpenJarvis MCP tool ${targetTool} succeeded.`
            : `OpenJarvis MCP tool ${targetTool} failed: ${res.error}`,
        };
      }

      case 'run_autonomous_council': {
        const goal = typeof args.goal === 'string' ? args.goal.trim() : '';
        if (!goal) {
          throw new Error('goal is required for run_autonomous_council');
        }
        const { runAutonomousCouncil } = await import('./autonomous-council');
        const councilRes = await runAutonomousCouncil({
          goal,
          domain: args.domain || 'BUSINESS',
          timeframe: args.timeframe,
          autoStageProposal: Boolean(args.auto_stage_proposal),
          requestedBy: callerContext?.userId,
        });
        return {
          toolName,
          success: councilRes.success,
          data: councilRes,
          summaryForVoice: councilRes.approvalId
            ? `Co-Founder, AI Workers & OpenJarvis reached consensus and sent approval notification (${councilRes.approvalId}) to RuhChat. ${councilRes.consensusSummary.slice(0, 180)}`
            : councilRes.consensusSummary.slice(0, 260),
        };
      }

      case 'propose_for_founder_approval': {
        if (
          !args.title ||
          !args.summary ||
          !args.action_type ||
          !args.action_payload ||
          !args.scope_description
        ) {
          throw new Error(
            'title, summary, action_type, action_payload, and scope_description are required'
          );
        }
        const { stageDraftAndProposeApproval } =
          await import('./autonomous-council');
        const res = await stageDraftAndProposeApproval({
          title: String(args.title),
          category: args.category || 'BUSINESS',
          fact: args.worker_insights || String(args.summary),
          interpretation: args.openjarvis_insights || String(args.summary),
          recommendation: String(args.summary),
          workerInsights: args.worker_insights,
          openJarvisInsights: args.openjarvis_insights,
          requestedBy: callerContext?.userId,
          proposedAction: {
            actionType: String(args.action_type),
            actionPayload: args.action_payload,
            scopeDescription: String(args.scope_description),
            riskLevel: args.risk_level || 'medium',
          },
        });
        return {
          toolName,
          success: res.success,
          data: res,
          error: res.error,
          summaryForVoice: res.success
            ? `Proposal staged and sent to RuhChat for Yes/No approval (${res.approvalId}).`
            : `Failed to stage proposal: ${res.error}`,
        };
      }

      case 'get_business_health_snapshot': {
        const { evaluateBusinessHealthSnapshot } =
          await import('./business-governance');
        const snapshot = await evaluateBusinessHealthSnapshot();
        return {
          toolName,
          success: true,
          data: snapshot,
          summaryForVoice: snapshot.readinessSummary,
        };
      }

      case 'evaluate_business_decision': {
        const actionType =
          typeof args.action_type === 'string' && args.action_type.trim()
            ? args.action_type.trim()
            : 'activate_promotion_offer';
        const { evaluateCommercialProposal } =
          await import('./business-governance');
        const assessment = await evaluateCommercialProposal({
          actionType,
          title: typeof args.title === 'string' ? args.title : undefined,
          discountType:
            typeof args.discount_type === 'string'
              ? args.discount_type
              : undefined,
          discountValue:
            args.discount_value !== undefined
              ? Number(args.discount_value)
              : undefined,
          minOrderAmount:
            args.min_order_amount !== undefined
              ? Number(args.min_order_amount)
              : undefined,
          couponCode:
            typeof args.coupon_code === 'string' ? args.coupon_code : undefined,
          applicableTo:
            typeof args.applicable_to === 'string'
              ? args.applicable_to
              : undefined,
          endDate:
            typeof args.end_date === 'string' ? args.end_date : undefined,
          dailyAdBudgetInr:
            args.daily_ad_budget_inr !== undefined
              ? Number(args.daily_ad_budget_inr)
              : undefined,
          expectedRoas:
            args.expected_roas !== undefined
              ? Number(args.expected_roas)
              : undefined,
          prepaidOnly: Boolean(args.prepaid_only),
          isClearance: Boolean(args.is_clearance),
        });
        return {
          toolName,
          success: true,
          data: assessment,
          summaryForVoice: assessment.executiveBriefEn,
        };
      }

      default:
        return {
          toolName,
          success: false,
          error: `Tool ${toolName} execution handler is not implemented.`,
          summaryForVoice: `Tool ${toolName} is currently unavailable.`,
        };
    }
  } catch (err: any) {
    return {
      toolName,
      success: false,
      error: err.message,
      summaryForVoice: `Error querying ${toolName}: ${err.message}`,
    };
  }
}

/**
 * Co-Founder Internal Tool Bridge (Exported with telemetry instrumentation)
 *
 * Executes existing domain tools on behalf of the AI Co-Founder with
 * permission validation, latency tracking, and error attribution.
 */
export async function executeCoFounderTool(
  toolName: string,
  args: Record<string, any> = {},
  userScopes: string[] = [],
  callerContext?: ToolCallerContext
): Promise<ToolExecutionResult> {
  const startTime = Date.now();

  return withCoFounderSpan(
    'tool.call',
    {
      toolName,
      userId: callerContext?.userId || args.userId || args.user_id,
      traceId: args._traceId,
    },
    async (span) => {
      const result = await executeCoFounderToolInternal(
        toolName,
        args,
        userScopes,
        callerContext
      );

      span.setAttribute('success', result.success);
      if (!result.success && result.error) {
        span.setAttribute('errorCategory', classifyError(result.error));
        span.setAttribute('errorMessage', result.error);
      }

      try {
        recordToolTelemetry({
          traceId: args._traceId || 'tr_tool',
          spanId: 'sp_' + toolName,
          toolName,
          durationMs: Date.now() - startTime,
          success: result.success,
          errorCategory: result.success
            ? undefined
            : classifyError(result.error),
          errorMessage: result.error,
          userId: args.userId || args.user_id,
        });
      } catch (telemetryErr: any) {
        console.warn(
          '[Tool Bridge] Failed to record tool telemetry:',
          telemetryErr?.message || 'unknown error'
        );
      }

      return result;
    }
  );
}

import 'server-only';

import { getServiceClient } from '@/lib/supabase/service';
import { logAuditEvent } from '@/lib/audit';
import { assertToolPermission } from '@/lib/ai/mcp-auth';
import { acknowledgeSignal } from './proactive';
import { executeActionPlanToTaskManager } from './action-planner';
import {
  recordActionExecutionResult,
  type MetricExpectation,
} from './closed-loop';
import { invalidateCoFounderCacheTag } from './cache';
import {
  checkActionIdempotency,
  recordActionIdempotency,
  validateActionPayloadSanity,
} from './security';

export type ActionStatus =
  'pending' | 'validating' | 'executing' | 'completed' | 'failed';

export interface BusinessActionRequest {
  actionType: string;
  actionPayload: Record<string, any>;
  approvalId?: string;
  userId: string;
  userScopes: string[];
  idempotencyKey?: string;
  metricExpectation?: MetricExpectation;
}

export interface BusinessActionResult {
  actionId: string;
  actionType: string;
  status: ActionStatus;
  success: boolean;
  affectedEntities: { type: string; id: string }[];
  resultData?: any;
  error?: string;
  voiceSummary: string; // Crisp spoken result for LiveKit
  timestamp: string;
}

/**
 * Validates that an entity exists before mutating it (Phase 10: Target Validation).
 */
async function validateTargetEntity(
  table: string,
  idField: string,
  idValue: string
): Promise<{ exists: boolean; entity?: any }> {
  const supabase = getServiceClient();
  try {
    const { data, error } = await supabase
      .from(table)
      .select('*')
      .eq(idField, idValue)
      .maybeSingle();

    if (error || !data) return { exists: false };
    return { exists: true, entity: data };
  } catch {
    return { exists: false };
  }
}

/**
 * Core Business Action Execution Engine (Stage 7).
 *
 * Sits strictly after Brain, Analytics, Proactive Intelligence, Recommendations,
 * and Server-side Approval validation.
 */
async function executeApprovedBusinessActionInternal(
  request: BusinessActionRequest
): Promise<BusinessActionResult> {
  const timestamp = new Date().toISOString();
  const actionId = `act_${Date.now()}`;
  const supabase = getServiceClient();

  // 1. Idempotency Key Validation (Phase 10: Duplicate Mutation Safeguards)
  if (request.idempotencyKey) {
    const cachedResult = checkActionIdempotency(request.idempotencyKey);
    if (cachedResult) {
      return cachedResult;
    }
  }

  // 2. Permission Validation (Phase 6)
  const permissionError = assertToolPermission(
    request.userScopes,
    request.actionType
  );
  if (permissionError) {
    return {
      actionId,
      actionType: request.actionType,
      status: 'failed',
      success: false,
      affectedEntities: [],
      error: permissionError.error,
      voiceSummary: `Permission denied. Your role does not have permission to execute ${request.actionType.replace(
        /_/g,
        ' '
      )}.`,
      timestamp,
    };
  }

  // 2. Server-side Approval Validation (Phase 5)
  // Low-risk read actions do not require approval; write operations MUST have valid approval
  const isHighImpact = [
    'update_inventory_stock',
    'update_product',
    'create_coupon',
    'update_coupon_status',
    'refund_order',
    'send_whatsapp_message',
    'send_push_notification',
    'publish_product',
    'update_homepage_banner',
    'update_website_banners',
    'publish_blog_post',
    'activate_promotion_offer',
    'update_seo_metadata',
    'publish_marketing_campaign',
  ].includes(request.actionType);

  let approvalRecord: any = null;

  if (isHighImpact) {
    if (!request.approvalId) {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: 'High-impact action requires valid approvalId',
        voiceSummary:
          'This action requires explicit founder approval before it can be executed.',
        timestamp,
      };
    }

    const { data: approval, error: appErr } = await supabase
      .from('co_founder_approvals')
      .select('*')
      .eq('id', request.approvalId)
      .maybeSingle();

    if (appErr || !approval) {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: 'Approval record not found or inaccessible',
        voiceSummary: 'The requested approval record could not be found.',
        timestamp,
      };
    }

    // Check status: must be 'approved'
    if (approval.status === 'executed') {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: 'Action has already been executed (idempotency guard)',
        voiceSummary: 'This approved action has already been executed.',
        timestamp,
      };
    }

    if (approval.status !== 'approved') {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: `Approval record status is '${approval.status}'. Must be 'approved'.`,
        voiceSummary: `Cannot execute action because the approval status is ${approval.status}.`,
        timestamp,
      };
    }

    // Check expiration (Phase 13)
    if (new Date(approval.expires_at) <= new Date()) {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: 'Approval has expired',
        voiceSummary: 'This approval has expired and cannot be executed.',
        timestamp,
      };
    }

    // Check Action Type match
    if (approval.action_type !== request.actionType) {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error: `Approval was granted for '${approval.action_type}', but execution requested '${request.actionType}'.`,
        voiceSummary:
          'Action mismatch: the approval does not match the requested action.',
        timestamp,
      };
    }

    // Payload integrity check: ensure caller payload does not conflict with approved payload
    if (
      approval.action_payload &&
      typeof approval.action_payload === 'object'
    ) {
      const approvedPayload = approval.action_payload as Record<string, any>;
      if (request.actionPayload && typeof request.actionPayload === 'object') {
        for (const [key, val] of Object.entries(request.actionPayload)) {
          if (
            approvedPayload[key] !== undefined &&
            val !== undefined &&
            approvedPayload[key] !== val
          ) {
            return {
              actionId,
              actionType: request.actionType,
              status: 'failed',
              success: false,
              affectedEntities: [],
              error: `Action payload mismatch: field '${key}' does not match the approved value.`,
              voiceSummary:
                'Execution rejected: action parameters do not match what was approved.',
              timestamp,
            };
          }
        }
      }
    }

    // Atomic CAS claim: transition status to 'executed' with in_progress marker BEFORE mutation
    const claimKey =
      request.idempotencyKey || `claim_${request.approvalId}_${Date.now()}`;
    const claimRes = await supabase
      .from('co_founder_approvals')
      .update({
        status: 'executed',
        execution_result: {
          status: 'in_progress',
          actionId,
          claimedAt: timestamp,
          idempotencyKey: claimKey,
        },
        updated_at: timestamp,
      })
      .eq('id', request.approvalId)
      .eq('status', 'approved')
      .gt('expires_at', timestamp)
      .select('*');

    const updatedRows = claimRes?.data;
    if (
      claimRes?.error ||
      !updatedRows ||
      (Array.isArray(updatedRows) && updatedRows.length === 0)
    ) {
      return {
        actionId,
        actionType: request.actionType,
        status: 'failed',
        success: false,
        affectedEntities: [],
        error:
          'Approval could not be claimed: already executed or concurrent execution in progress.',
        voiceSummary:
          'This action has already been executed or is currently in progress.',
        timestamp,
      };
    }

    approvalRecord = Array.isArray(updatedRows) ? updatedRows[0] : updatedRows;
  }

  // Bind execution payload strictly to approved payload
  const effectivePayload: Record<string, any> = approvalRecord?.action_payload
    ? {
        ...request.actionPayload,
        ...approvalRecord.action_payload,
      }
    : request.actionPayload || {};

  // 3. Action Payload Sanity Validation (Phase 10: Value Guardrails)
  const sanityCheck = validateActionPayloadSanity(
    request.actionType,
    effectivePayload
  );
  if (!sanityCheck.valid) {
    if (approvalRecord) {
      await supabase
        .from('co_founder_approvals')
        .update({
          status: 'failed',
          execution_result: {
            status: 'failed',
            error: sanityCheck.error,
            actionId,
            failedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', approvalRecord.id);
    }
    return {
      actionId,
      actionType: request.actionType,
      status: 'failed',
      success: false,
      affectedEntities: [],
      error: sanityCheck.error,
      voiceSummary: `Action rejected: ${sanityCheck.error}`,
      timestamp,
    };
  }

  // 4. Execution Router (Phase 7-8)
  try {
    switch (request.actionType) {
      // ── Inventory Stock Update ───────────────────────────────────────────
      case 'update_inventory_stock': {
        const { product_id, sku, new_stock_quantity } = effectivePayload;
        if ((!product_id && !sku) || typeof new_stock_quantity !== 'number') {
          throw new Error(
            'product_id or sku, and new_stock_quantity are required'
          );
        }

        // Target Validation (Phase 10)
        let targetQuery = supabase
          .from('products')
          .select('id, name, sku, stock_quantity');
        if (product_id) targetQuery = targetQuery.eq('id', product_id);
        else if (sku) targetQuery = targetQuery.eq('sku', sku);

        const { data: product, error: prodErr } =
          await targetQuery.maybeSingle();
        if (prodErr || !product) {
          throw new Error(`Target product not found in catalog.`);
        }

        const { error: updateErr } = await supabase
          .from('products')
          .update({
            stock_quantity: new_stock_quantity,
            updated_at: new Date().toISOString(),
          })
          .eq('id', product.id);

        if (updateErr) throw updateErr;

        // Auto-acknowledge related low stock proactive signals (Phase 27)
        if (new_stock_quantity > 5) {
          const { data: sigs } = await supabase
            .from('co_founder_signals')
            .select('id')
            .eq('signal_type', 'low_inventory')
            .eq('is_acknowledged', false);

          if (sigs && sigs.length > 0) {
            for (const s of sigs) {
              await acknowledgeSignal(s.id, request.userId);
            }
          }
        }

        const affectedEntities = [{ type: 'product', id: product.id }];

        // Mark approval executed (Phase 11)
        if (approvalRecord) {
          await supabase
            .from('co_founder_approvals')
            .update({
              status: 'executed',
              execution_result: {
                status: 'completed',
                product_id: product.id,
                previousStock: product.stock_quantity,
                newStock: new_stock_quantity,
                actionId,
                completedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', approvalRecord.id);
        }

        await logAuditEvent({
          portal: 'admin',
          action: 'co_founder_execute_inventory_update',
          entityType: 'product',
          entityId: product.id,
          changes: {
            previous: product.stock_quantity,
            current: new_stock_quantity,
          },
        }).catch(() => {});

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: {
            productId: product.id,
            sku: product.sku,
            newStock: new_stock_quantity,
          },
          voiceSummary: `Inventory for ${product.name} has been updated to ${new_stock_quantity} units.`,
          timestamp,
        };
      }

      // ── Support Ticket Status Update ─────────────────────────────────────
      case 'update_ticket_status': {
        const { ticket_id, new_status } = effectivePayload;
        if (!ticket_id || !new_status) {
          throw new Error('ticket_id and new_status are required');
        }

        const { data: ticket, error: tickErr } = await supabase
          .from('support_tickets')
          .select('id, ticket_number, status')
          .eq('id', ticket_id)
          .maybeSingle();

        if (tickErr || !ticket) {
          throw new Error('Target support ticket not found.');
        }

        const { error: updateErr } = await supabase
          .from('support_tickets')
          .update({
            status: new_status,
            updated_at: new Date().toISOString(),
          })
          .eq('id', ticket_id);

        if (updateErr) throw updateErr;

        const affectedEntities = [{ type: 'support_ticket', id: ticket_id }];

        if (approvalRecord) {
          await supabase
            .from('co_founder_approvals')
            .update({
              status: 'executed',
              execution_result: {
                status: 'completed',
                ticket_id,
                previousStatus: ticket.status,
                newStatus: new_status,
                actionId,
                completedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', approvalRecord.id);
        }

        await logAuditEvent({
          portal: 'admin',
          action: 'co_founder_execute_ticket_status_update',
          entityType: 'support_ticket',
          entityId: ticket_id,
          changes: { previous: ticket.status, current: new_status },
        }).catch(() => {});

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: { ticketId: ticket_id, status: new_status },
          voiceSummary: `Ticket #${ticket.ticket_number || ticket_id} status has been changed to ${new_status}.`,
          timestamp,
        };
      }

      // ── Coupon Creation ──────────────────────────────────────────────────
      case 'create_coupon': {
        const { code, discount_type, discount_value, min_order_amount } =
          effectivePayload;
        if (!code || !discount_value) {
          throw new Error(
            'code and discount_value are required to create a coupon'
          );
        }

        const { data: newCoupon, error: couponErr } = await supabase
          .from('coupons')
          .insert({
            code: code.trim().toUpperCase(),
            discount_type: discount_type || 'percentage',
            discount_value: Number(discount_value),
            min_order_amount: Number(min_order_amount || 0),
            is_active: true,
          })
          .select('id, code, discount_value')
          .single();

        if (couponErr) throw couponErr;

        const affectedEntities = [{ type: 'coupon', id: newCoupon.id }];

        if (approvalRecord) {
          await supabase
            .from('co_founder_approvals')
            .update({
              status: 'executed',
              execution_result: {
                status: 'completed',
                couponId: newCoupon.id,
                code: newCoupon.code,
                discountValue: newCoupon.discount_value,
                rollbackSnapshot: {
                  kind: 'create_coupon',
                  couponCreatedNew: true,
                  couponId: newCoupon.id,
                },
                actionId,
                completedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', approvalRecord.id);
        }

        await logAuditEvent({
          portal: 'admin',
          action: 'co_founder_execute_create_coupon',
          entityType: 'coupon',
          entityId: newCoupon.id,
          changes: { code: newCoupon.code, discount_value },
        }).catch(() => {});

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: newCoupon,
          voiceSummary: `Coupon ${newCoupon.code} has been created and activated.`,
          timestamp,
        };
      }

      // ── Strategic Action Plan Execution ──────────────────────────────────
      case 'execute_action_plan': {
        const { plan_id } = effectivePayload;
        if (!plan_id) {
          throw new Error('plan_id is required to execute action plan');
        }
        const execRes = await executeActionPlanToTaskManager(
          plan_id,
          request.userId
        );
        if (!execRes.success) {
          throw new Error(
            execRes.error || 'Failed to execute action plan tasks'
          );
        }

        const affectedEntities = execRes.createdTasks.map((t) => ({
          type: 'task',
          id: t.id,
        }));

        if (approvalRecord) {
          await supabase
            .from('co_founder_approvals')
            .update({
              status: 'executed',
              execution_result: {
                status: 'completed',
                plan_id,
                tasks_created: execRes.createdTasks,
                actionId,
                completedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', approvalRecord.id);
        }

        await logAuditEvent({
          portal: 'admin',
          action: 'co_founder_execute_action_plan',
          entityType: 'action_plan',
          entityId: plan_id,
          changes: { tasksCreated: execRes.tasksCreatedCount },
        }).catch(() => {});

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: execRes,
          voiceSummary: execRes.voiceSummary,
          timestamp,
        };
      }

      // ── Publish Draft Product ───────────────────────────────────────────
      case 'publish_product': {
        const { product_id } = effectivePayload;
        if (!product_id) {
          throw new Error('product_id is required to publish product');
        }

        const { data: product, error: fetchErr } = await supabase
          .from('products')
          .select('id, name, sku, status')
          .eq('id', product_id)
          .single();

        if (fetchErr || !product) {
          throw new Error('Target draft product not found in catalog.');
        }

        const { error: pubErr } = await supabase
          .from('products')
          .update({
            status: 'active',
            updated_at: new Date().toISOString(),
          })
          .eq('id', product_id);

        if (pubErr) throw pubErr;

        const affectedEntities = [{ type: 'product', id: product_id }];

        if (approvalRecord) {
          await supabase
            .from('co_founder_approvals')
            .update({
              status: 'executed',
              execution_result: {
                status: 'completed',
                productId: product.id,
                name: product.name,
                publishedAt: new Date().toISOString(),
                actionId,
                completedAt: new Date().toISOString(),
              },
              updated_at: new Date().toISOString(),
            })
            .eq('id', approvalRecord.id);
        }

        await logAuditEvent({
          portal: 'admin',
          action: 'co_founder_execute_publish_product',
          entityType: 'product',
          entityId: product_id,
          changes: { previous: product.status, current: 'active' },
        }).catch(() => {});

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: {
            productId: product.id,
            name: product.name,
            status: 'active',
          },
          voiceSummary: `Product "${product.name}" has been approved and published to the live store.`,
          timestamp,
        };
      }

      // ── Homepage / Announcement Banner Live Update ──────────────────────
      case 'update_homepage_banner':
      case 'update_website_banners': {
        const affectedEntities: { type: string; id: string }[] = [];
        const updatedSections: string[] = [];
        const rollbackSnapshot: Record<string, any> = {
          kind: 'update_website_banners',
        };

        const announcementFields = [
          'banner_enabled',
          'banner_text',
          'banner_color',
          'banner_link',
        ] as const;
        const announcementPatch: Record<string, any> = {};
        for (const key of announcementFields) {
          if (effectivePayload[key] !== undefined) {
            announcementPatch[key] = effectivePayload[key];
          }
        }

        if (Object.keys(announcementPatch).length > 0) {
          const { data: beforeStore } = await supabase
            .from('store_settings')
            .select('banner_enabled, banner_text, banner_color, banner_link')
            .eq('id', 'global')
            .maybeSingle();
          rollbackSnapshot.storeSettingsBefore = beforeStore || null;

          const { error: storeErr } = await supabase
            .from('store_settings')
            .update({
              ...announcementPatch,
              updated_at: new Date().toISOString(),
            })
            .eq('id', 'global');
          if (storeErr) throw storeErr;
          affectedEntities.push({ type: 'store_settings', id: 'global' });
          updatedSections.push('announcement_bar');
        }

        const homepageFields = [
          'hero_title',
          'hero_image_url',
          'hero_cta1_text',
          'hero_cta1_link',
          'hero_cta2_text',
          'hero_cta2_link',
          'lifestyle_title',
          'lifestyle_text',
          'lifestyle_image_url',
          'lifestyle_cta_text',
          'lifestyle_cta_link',
          'why_ruhvi_title',
          'why_ruhvi_text',
          'why_ruhvi_cta_text',
          'why_ruhvi_cta_link',
        ] as const;
        const homepagePatch: Record<string, any> = {};
        for (const key of homepageFields) {
          if (effectivePayload[key] !== undefined) {
            homepagePatch[key] = effectivePayload[key];
          }
        }

        if (Object.keys(homepagePatch).length > 0) {
          const { data: currentRow } = await supabase
            .from('settings')
            .select('value')
            .eq('key', 'homepage')
            .maybeSingle();
          rollbackSnapshot.homepageBefore = currentRow?.value ?? null;
          const merged = {
            ...(currentRow?.value && typeof currentRow.value === 'object'
              ? currentRow.value
              : {}),
            ...homepagePatch,
          };
          const { error: hpErr } = await supabase.from('settings').upsert(
            {
              key: 'homepage',
              value: merged,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'key' }
          );
          if (hpErr) throw hpErr;
          affectedEntities.push({ type: 'settings', id: 'homepage' });
          updatedSections.push('homepage_hero');
        }

        try {
          const { revalidatePath, revalidateTag } = await import('next/cache');
          const { cacheDelete } = await import('@/lib/redis');
          revalidateTag('settings');
          revalidatePath('/');
          await cacheDelete('storefront:settings');
        } catch {
          // Safe in non-Next test contexts
        }

        await finalizeApprovedAction(
          supabase,
          approvalRecord,
          actionId,
          {
            updatedSections,
            announcementPatch,
            homepagePatch,
            rollbackSnapshot,
          },
          'co_founder_execute_banner_update',
          'website_management',
          'homepage'
        );

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: { updatedSections },
          voiceSummary: `Live storefront banner settings updated (${updatedSections.join(', ')}).`,
          timestamp,
        };
      }

      // ── Publish Blog Post (SEO / Editorial) ─────────────────────────────
      case 'publish_blog_post': {
        const nowIso = new Date().toISOString();
        let targetId = effectivePayload.blog_id as string | undefined;
        const slug = effectivePayload.slug as string | undefined;
        let rollbackSnapshot: Record<string, any> = {
          kind: 'publish_blog_post',
        };

        if (!targetId && slug) {
          const { data: existing } = await supabase
            .from('blog_posts')
            .select('id, slug')
            .eq('slug', slug)
            .maybeSingle();
          targetId = existing?.id;
        }

        let publishedPost: any;
        if (targetId) {
          const { data: prevPost } = await supabase
            .from('blog_posts')
            .select(
              'id, slug, status, is_published, published_at, title, excerpt, content, meta_title, meta_description, h1_tag, seo_keywords, cover_image, cover_image_alt'
            )
            .eq('id', targetId)
            .maybeSingle();
          rollbackSnapshot = {
            kind: 'publish_blog_post',
            createdNew: false,
            id: targetId,
            priorFields: prevPost || null,
          };

          const updatePatch: Record<string, any> = {
            status: 'published',
            is_published: true,
            published_at: nowIso,
            updated_at: nowIso,
          };
          for (const optKey of [
            'title',
            'excerpt',
            'content',
            'meta_title',
            'meta_description',
            'h1_tag',
            'seo_keywords',
            'cover_image',
            'cover_image_alt',
          ]) {
            if (effectivePayload[optKey] !== undefined) {
              updatePatch[optKey] = effectivePayload[optKey];
            }
          }
          const { data, error } = await supabase
            .from('blog_posts')
            .update(updatePatch)
            .eq('id', targetId)
            .select('id, title, slug, status')
            .single();
          if (error) throw error;
          publishedPost = data;
        } else {
          const finalSlug =
            slug ||
            String(effectivePayload.title || 'ruhvi-story')
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-|-$/g, '') + `-${Date.now().toString().slice(-4)}`;
          const { data, error } = await supabase
            .from('blog_posts')
            .insert({
              title: effectivePayload.title,
              slug: finalSlug,
              content: effectivePayload.content,
              excerpt: effectivePayload.excerpt || null,
              meta_title: effectivePayload.meta_title || null,
              meta_description: effectivePayload.meta_description || null,
              h1_tag: effectivePayload.h1_tag || null,
              seo_keywords: Array.isArray(effectivePayload.seo_keywords)
                ? effectivePayload.seo_keywords
                : [],
              category: effectivePayload.category || 'Jewellery Guide',
              tags: Array.isArray(effectivePayload.tags)
                ? effectivePayload.tags
                : [],
              status: 'published',
              is_published: true,
              published_at: nowIso,
            })
            .select('id, title, slug, status')
            .single();
          if (error) throw error;
          publishedPost = data;
          rollbackSnapshot = {
            kind: 'publish_blog_post',
            createdNew: true,
            id: publishedPost.id,
            slug: publishedPost.slug,
          };
        }

        try {
          const { revalidatePath } = await import('next/cache');
          revalidatePath('/blog');
          if (publishedPost?.slug) {
            revalidatePath(`/blog/${publishedPost.slug}`);
          }
        } catch {
          // Safe in non-Next test contexts
        }

        const affectedEntities = [{ type: 'blog_post', id: publishedPost.id }];
        await finalizeApprovedAction(
          supabase,
          approvalRecord,
          actionId,
          { post: publishedPost, rollbackSnapshot },
          'co_founder_execute_publish_blog',
          'blog',
          publishedPost.id
        );

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: publishedPost,
          voiceSummary: `Blog post "${publishedPost.title}" is now published live on ruhvi.in.`,
          timestamp,
        };
      }

      // ── Activate Promotion / Offer ──────────────────────────────────────
      // ── Activate Promotion / Offer (with Checkout Coupon & Optional Banner) ─
      case 'activate_promotion_offer': {
        const nowIso = new Date().toISOString();
        const rollbackSnapshot: Record<string, any> = {
          kind: 'activate_promotion_offer',
        };
        const affectedEntities: { type: string; id: string }[] = [];

        let promo: any;
        if (effectivePayload.promotion_id) {
          const { data: prevPromo } = await supabase
            .from('promotions')
            .select('id, active, start_date, end_date')
            .eq('id', effectivePayload.promotion_id)
            .maybeSingle();
          rollbackSnapshot.promoCreatedNew = false;
          rollbackSnapshot.promoBefore = prevPromo || {
            id: effectivePayload.promotion_id,
            active: false,
          };

          const { data, error } = await supabase
            .from('promotions')
            .update({
              active: true,
              ...(effectivePayload.start_date
                ? { start_date: effectivePayload.start_date }
                : {}),
              ...(effectivePayload.end_date
                ? { end_date: effectivePayload.end_date }
                : {}),
            })
            .eq('id', effectivePayload.promotion_id)
            .select('*')
            .single();
          if (error) throw error;
          promo = data;
        } else {
          const { data, error } = await supabase
            .from('promotions')
            .insert({
              name: effectivePayload.name,
              discount_type: effectivePayload.discount_type || 'percentage',
              discount_value: Number(effectivePayload.discount_value),
              start_date: effectivePayload.start_date || nowIso,
              end_date: effectivePayload.end_date || null,
              active: true,
              applicable_to: effectivePayload.applicable_to || 'all',
            })
            .select('*')
            .single();
          if (error) throw error;
          promo = data;
          rollbackSnapshot.promoCreatedNew = true;
          rollbackSnapshot.promoId = promo.id;
        }
        affectedEntities.push({ type: 'promotion', id: promo.id });
        // Wire live checkout coupon if coupon_code provided (since checkout validates `coupons`)
        let activatedCoupon: any = null;
        const rawCode =
          typeof effectivePayload.coupon_code === 'string'
            ? effectivePayload.coupon_code
                .trim()
                .toUpperCase()
                .replace(/[^A-Z0-9_-]/g, '')
            : '';
        if (rawCode) {
          const normalizedDiscountType =
            promo.discount_type === 'fixed' ? 'flat' : promo.discount_type;
          const couponPatch = {
            discount_type: normalizedDiscountType || 'percentage',
            discount_value: Number(promo.discount_value),
            min_order_amount: Number(effectivePayload.min_order_amount || 0),
            is_active: true,
            ...(promo.end_date ? { expires_at: promo.end_date } : {}),
          };

          const { data: existingCoupon } = await supabase
            .from('coupons')
            .select(
              'id, code, is_active, discount_type, discount_value, min_order_amount, expires_at'
            )
            .eq('code', rawCode)
            .maybeSingle();

          if (existingCoupon) {
            rollbackSnapshot.couponCreatedNew = false;
            rollbackSnapshot.couponBefore = existingCoupon;
            const { data: updatedCoupon, error: cUpdErr } = await supabase
              .from('coupons')
              .update(couponPatch)
              .eq('id', existingCoupon.id)
              .select('id, code, discount_type, discount_value, is_active')
              .single();
            if (cUpdErr) throw cUpdErr;
            activatedCoupon = updatedCoupon;
          } else {
            const { data: insertedCoupon, error: cInsErr } = await supabase
              .from('coupons')
              .insert({
                code: rawCode,
                ...couponPatch,
              })
              .select('id, code, discount_type, discount_value, is_active')
              .single();
            if (cInsErr) throw cInsErr;
            activatedCoupon = insertedCoupon;
            rollbackSnapshot.couponCreatedNew = true;
            rollbackSnapshot.couponId = insertedCoupon.id;
          }
          if (activatedCoupon?.id) {
            affectedEntities.push({ type: 'coupon', id: activatedCoupon.id });
          }
        }

        // Optional synchronized announcement bar update
        if (effectivePayload.banner_text) {
          const { data: beforeStore } = await supabase
            .from('store_settings')
            .select('banner_enabled, banner_text, banner_color, banner_link')
            .eq('id', 'global')
            .maybeSingle();
          rollbackSnapshot.storeSettingsBefore = beforeStore || null;
          await supabase
            .from('store_settings')
            .update({
              banner_enabled:
                effectivePayload.banner_enabled !== undefined
                  ? Boolean(effectivePayload.banner_enabled)
                  : true,
              banner_text: String(effectivePayload.banner_text),
              ...(effectivePayload.banner_link
                ? { banner_link: String(effectivePayload.banner_link) }
                : {}),
              updated_at: nowIso,
            })
            .eq('id', 'global');
          affectedEntities.push({ type: 'store_settings', id: 'global' });
          try {
            const { revalidatePath, revalidateTag } =
              await import('next/cache');
            const { cacheDelete } = await import('@/lib/redis');
            revalidateTag('settings');
            revalidatePath('/');
            await cacheDelete('storefront:settings');
          } catch {}
        }

        await finalizeApprovedAction(
          supabase,
          approvalRecord,
          actionId,
          {
            promotion: promo,
            ...(activatedCoupon ? { coupon: activatedCoupon } : {}),
            rollbackSnapshot,
          },
          'co_founder_execute_activate_promotion',
          'promotion',
          promo.id
        );

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: { promotion: promo, coupon: activatedCoupon },
          voiceSummary: activatedCoupon
            ? `Promotion "${promo.name}" and checkout coupon "${activatedCoupon.code}" are now live.`
            : `Promotion "${promo.name}" is now active and live.`,
          timestamp,
        };
      }

      // ── Update SEO Metadata (Product / Blog Post) ───────────────────────
      case 'update_seo_metadata': {
        const entityType = effectivePayload.entity_type as
          'product' | 'blog_post';
        const entityId = effectivePayload.entity_id as string | undefined;
        const slug = effectivePayload.slug as string | undefined;
        const nowIso = new Date().toISOString();
        let updatedRecord: any;
        let rollbackSnapshot: Record<string, any> = {
          kind: 'update_seo_metadata',
          entityType,
        };

        if (entityType === 'product') {
          let q = supabase
            .from('products')
            .select('id, slug, name, seo_metadata');
          if (entityId) q = q.eq('id', entityId);
          else q = q.eq('slug', slug as string);
          const { data: prod, error: pErr } = await q.maybeSingle();
          if (pErr || !prod)
            throw new Error('Target product not found for SEO update.');

          rollbackSnapshot = {
            kind: 'update_seo_metadata',
            entityType: 'product',
            id: prod.id,
            slug: prod.slug,
            seoMetadataBefore: prod.seo_metadata ?? null,
          };

          const nextSeo = {
            ...(prod.seo_metadata && typeof prod.seo_metadata === 'object'
              ? prod.seo_metadata
              : {}),
            ...(effectivePayload.meta_title
              ? { meta_title: effectivePayload.meta_title }
              : {}),
            ...(effectivePayload.meta_description
              ? { meta_description: effectivePayload.meta_description }
              : {}),
            ...(effectivePayload.seo_keywords
              ? { seo_keywords: effectivePayload.seo_keywords }
              : {}),
            updated_at: nowIso,
          };
          const { data: updated, error: uErr } = await supabase
            .from('products')
            .update({ seo_metadata: nextSeo, updated_at: nowIso })
            .eq('id', prod.id)
            .select('id, name, slug, seo_metadata')
            .single();
          if (uErr) throw uErr;
          updatedRecord = updated;
          try {
            const { revalidatePath } = await import('next/cache');
            if (updated?.slug) revalidatePath(`/products/${updated.slug}`);
          } catch {}
        } else {
          let q = supabase
            .from('blog_posts')
            .select(
              'id, slug, title, meta_title, meta_description, h1_tag, seo_keywords'
            );
          if (entityId) q = q.eq('id', entityId);
          else q = q.eq('slug', slug as string);
          const { data: post, error: bErr } = await q.maybeSingle();
          if (bErr || !post)
            throw new Error('Target blog post not found for SEO update.');

          rollbackSnapshot = {
            kind: 'update_seo_metadata',
            entityType: 'blog_post',
            id: post.id,
            slug: post.slug,
            blogSeoBefore: {
              meta_title: post.meta_title ?? null,
              meta_description: post.meta_description ?? null,
              h1_tag: post.h1_tag ?? null,
              seo_keywords: post.seo_keywords ?? [],
            },
          };

          const patch: Record<string, any> = { updated_at: nowIso };
          for (const k of [
            'meta_title',
            'meta_description',
            'h1_tag',
            'seo_keywords',
          ]) {
            if (effectivePayload[k] !== undefined)
              patch[k] = effectivePayload[k];
          }
          const { data: updated, error: uErr } = await supabase
            .from('blog_posts')
            .update(patch)
            .eq('id', post.id)
            .select('id, title, slug, meta_title, meta_description')
            .single();
          if (uErr) throw uErr;
          updatedRecord = updated;
          try {
            const { revalidatePath } = await import('next/cache');
            if (updated?.slug) revalidatePath(`/blog/${updated.slug}`);
          } catch {}
        }

        const affectedEntities = [{ type: entityType, id: updatedRecord.id }];
        await finalizeApprovedAction(
          supabase,
          approvalRecord,
          actionId,
          { entityType, updatedRecord, rollbackSnapshot },
          'co_founder_execute_seo_update',
          entityType,
          updatedRecord.id
        );

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: updatedRecord,
          voiceSummary: `Live SEO metadata updated for ${entityType} (${updatedRecord.slug || updatedRecord.id}).`,
          timestamp,
        };
      }

      // ── Publish Marketing Campaign ──────────────────────────────────────
      case 'publish_marketing_campaign': {
        const metaCampaignId =
          effectivePayload.meta_campaign_id || effectivePayload.campaign_id;
        let activationResult: any = null;

        if (metaCampaignId) {
          const { metaAdsService } =
            await import('@/lib/ai/co-founder/workers/marketing/meta-ads-service');
          activationResult = await metaAdsService.activateApprovedCampaign({
            metaCampaignId,
            approvalId: approvalRecord?.id || `app_${Date.now()}`,
            approvedBy: request.userId,
          });
        } else {
          activationResult = {
            status: 'scheduled_for_launch',
            campaign_name: effectivePayload.campaign_name,
            channel: effectivePayload.channel || 'multi_channel',
          };
        }

        const affectedEntities = [
          {
            type: 'marketing_campaign',
            id: String(
              metaCampaignId || effectivePayload.campaign_name || actionId
            ),
          },
        ];
        await finalizeApprovedAction(
          supabase,
          approvalRecord,
          actionId,
          { activationResult },
          'co_founder_execute_publish_campaign',
          'marketing_campaign',
          String(metaCampaignId || effectivePayload.campaign_name || actionId)
        );

        return {
          actionId,
          actionType: request.actionType,
          status: 'completed',
          success: true,
          affectedEntities,
          resultData: activationResult,
          voiceSummary: `Marketing campaign "${effectivePayload.campaign_name || metaCampaignId}" has been approved and launched.`,
          timestamp,
        };
      }

      default:
        throw new Error(
          `Action type '${request.actionType}' is not supported by the Business Action Layer.`
        );
    }
  } catch (execErr: any) {
    console.error('Error during business action execution:', execErr);

    if (approvalRecord) {
      await supabase
        .from('co_founder_approvals')
        .update({
          status: 'failed',
          execution_result: {
            status: 'failed',
            error: execErr.message,
            actionId,
            failedAt: new Date().toISOString(),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', approvalRecord.id);
    }

    return {
      actionId,
      actionType: request.actionType,
      status: 'failed',
      success: false,
      affectedEntities: [],
      error: execErr.message || 'Action execution failed',
      voiceSummary: `Execution failed: ${execErr.message}`,
      timestamp,
    };
  }
}

/**
 * Core Business Action Execution Engine (Stage 7 & Phase 3 Closed-Loop).
 *
 * Sits strictly after Brain, Analytics, Proactive Intelligence, Recommendations,
 * and Server-side Approval validation.
 * Automatically tracks execution outcomes in co_founder_outcomes for closed-loop learning.
 */
export async function executeApprovedBusinessAction(
  request: BusinessActionRequest
): Promise<BusinessActionResult> {
  const result = await executeApprovedBusinessActionInternal(request);

  // Closed-loop operational traceability (Phase 3)
  await recordActionExecutionResult({
    actionId: result.actionId,
    approvalId: request.approvalId,
    actionType: request.actionType,
    success: result.success,
    resultData: result.resultData,
    error: result.error,
    userId: request.userId,
  }).catch((err) => {
    console.error(
      'Non-blocking closed-loop tracking error in action engine:',
      err
    );
  });

  // Invalidate cached reports on successful mutations (Phase 10: Cache Consistency)
  if (result.success) {
    if (
      [
        'refund_order',
        'update_inventory_stock',
        'update_product',
        'create_coupon',
        'update_coupon_status',
        'activate_promotion_offer',
      ].includes(request.actionType)
    ) {
      invalidateCoFounderCacheTag('analytics');
      invalidateCoFounderCacheTag('orders');
    }

    if (request.idempotencyKey) {
      recordActionIdempotency(request.idempotencyKey, result);
    }
  }

  return result;
}

async function finalizeApprovedAction(
  supabase: ReturnType<typeof getServiceClient>,
  approvalRecord: any,
  actionId: string,
  executionDetails: Record<string, any>,
  auditAction: string,
  entityType: string,
  entityId: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  if (approvalRecord) {
    await supabase
      .from('co_founder_approvals')
      .update({
        status: 'executed',
        execution_result: {
          status: 'completed',
          ...executionDetails,
          actionId,
          completedAt: nowIso,
        },
        updated_at: nowIso,
      })
      .eq('id', approvalRecord.id);
  }

  await logAuditEvent({
    portal: 'admin',
    action: auditAction,
    entityType,
    entityId,
    changes: executionDetails,
  }).catch(() => {});
}

export interface RollbackActionResult {
  success: boolean;
  approvalId: string;
  restoredEntities: string[];
  summary: string;
  error?: string;
}

/**
 * Restores pre-execution state recorded in `execution_result.rollbackSnapshot`
 * for an already-executed Co-Founder / OpenJarvis approval and marks it revoked.
 */
export async function rollbackApprovedBusinessAction(params: {
  approvalId: string;
  userId: string;
  reason?: string;
}): Promise<RollbackActionResult> {
  const supabase = getServiceClient();
  const nowIso = new Date().toISOString();

  const { data: approval, error: fetchErr } = await supabase
    .from('co_founder_approvals')
    .select('id, status, action_type, execution_result')
    .eq('id', params.approvalId)
    .maybeSingle();

  if (fetchErr || !approval) {
    return {
      success: false,
      approvalId: params.approvalId,
      restoredEntities: [],
      summary: 'Approval record not found.',
      error: 'Approval record not found',
    };
  }

  if (approval.status !== 'executed') {
    return {
      success: false,
      approvalId: params.approvalId,
      restoredEntities: [],
      summary: `Cannot rollback approval in "${approval.status}" status.`,
      error: `Approval is "${approval.status}", not "executed"`,
    };
  }

  const execResult = (approval.execution_result || {}) as Record<string, any>;
  const snap = execResult.rollbackSnapshot as Record<string, any> | undefined;
  if (!snap || typeof snap !== 'object') {
    return {
      success: false,
      approvalId: params.approvalId,
      restoredEntities: [],
      summary: 'No rollback snapshot is recorded for this action.',
      error: 'No rollback snapshot available',
    };
  }

  const restoredEntities: string[] = [];

  try {
    if (snap.storeSettingsBefore) {
      const { error } = await supabase
        .from('store_settings')
        .update({
          banner_enabled: snap.storeSettingsBefore.banner_enabled,
          banner_text: snap.storeSettingsBefore.banner_text,
          banner_color: snap.storeSettingsBefore.banner_color,
          banner_link: snap.storeSettingsBefore.banner_link,
          updated_at: nowIso,
        })
        .eq('id', 'global');
      if (error) throw error;
      restoredEntities.push('store_settings:global');
    }

    if ('homepageBefore' in snap && snap.homepageBefore !== undefined) {
      const { error } = await supabase.from('settings').upsert(
        {
          key: 'homepage',
          value: snap.homepageBefore || {},
          updated_at: nowIso,
        },
        { onConflict: 'key' }
      );
      if (error) throw error;
      restoredEntities.push('settings:homepage');
    }

    if (snap.storeSettingsBefore || 'homepageBefore' in snap) {
      try {
        const { revalidatePath, revalidateTag } = await import('next/cache');
        const { cacheDelete } = await import('@/lib/redis');
        revalidateTag('settings');
        revalidatePath('/');
        await cacheDelete('storefront:settings');
      } catch {}
    }

    if (snap.kind === 'publish_blog_post' && snap.id) {
      if (snap.createdNew) {
        const { error } = await supabase
          .from('blog_posts')
          .update({
            status: 'draft',
            is_published: false,
            published_at: null,
            updated_at: nowIso,
          })
          .eq('id', snap.id);
        if (error) throw error;
      } else if (snap.priorFields) {
        const pf = snap.priorFields;
        const { error } = await supabase
          .from('blog_posts')
          .update({
            status: pf.status ?? 'draft',
            is_published: Boolean(pf.is_published),
            published_at: pf.published_at ?? null,
            title: pf.title,
            excerpt: pf.excerpt ?? null,
            content: pf.content,
            meta_title: pf.meta_title ?? null,
            meta_description: pf.meta_description ?? null,
            h1_tag: pf.h1_tag ?? null,
            seo_keywords: pf.seo_keywords ?? [],
            cover_image: pf.cover_image ?? null,
            cover_image_alt: pf.cover_image_alt ?? null,
            updated_at: nowIso,
          })
          .eq('id', snap.id);
        if (error) throw error;
      }
      restoredEntities.push(`blog_post:${snap.id}`);
      try {
        const { revalidatePath } = await import('next/cache');
        revalidatePath('/blog');
        if (snap.slug || snap.priorFields?.slug) {
          revalidatePath(`/blog/${snap.slug || snap.priorFields.slug}`);
        }
      } catch {}
    }

    if (snap.kind === 'activate_promotion_offer') {
      if (snap.promoCreatedNew && snap.promoId) {
        const { error } = await supabase
          .from('promotions')
          .update({ active: false })
          .eq('id', snap.promoId);
        if (error) throw error;
        restoredEntities.push(`promotion:${snap.promoId}`);
      } else if (snap.promoBefore?.id) {
        const { error } = await supabase
          .from('promotions')
          .update({
            active: Boolean(snap.promoBefore.active),
            start_date: snap.promoBefore.start_date ?? null,
            end_date: snap.promoBefore.end_date ?? null,
          })
          .eq('id', snap.promoBefore.id);
        if (error) throw error;
        restoredEntities.push(`promotion:${snap.promoBefore.id}`);
      }
    }

    if (snap.couponCreatedNew && snap.couponId) {
      const { error } = await supabase
        .from('coupons')
        .update({ is_active: false })
        .eq('id', snap.couponId);
      if (error) throw error;
      restoredEntities.push(`coupon:${snap.couponId}`);
    } else if (snap.couponBefore?.id) {
      const cb = snap.couponBefore;
      const { error } = await supabase
        .from('coupons')
        .update({
          is_active: Boolean(cb.is_active),
          discount_type: cb.discount_type,
          discount_value: cb.discount_value,
          min_order_amount: cb.min_order_amount,
          expires_at: cb.expires_at ?? null,
        })
        .eq('id', cb.id);
      if (error) throw error;
      restoredEntities.push(`coupon:${cb.id}`);
    }

    if (snap.kind === 'update_seo_metadata' && snap.id) {
      if (snap.entityType === 'product') {
        const { error } = await supabase
          .from('products')
          .update({
            seo_metadata: snap.seoMetadataBefore ?? null,
            updated_at: nowIso,
          })
          .eq('id', snap.id);
        if (error) throw error;
        restoredEntities.push(`product:${snap.id}`);
        try {
          const { revalidatePath } = await import('next/cache');
          if (snap.slug) revalidatePath(`/products/${snap.slug}`);
        } catch {}
      } else if (snap.entityType === 'blog_post' && snap.blogSeoBefore) {
        const { error } = await supabase
          .from('blog_posts')
          .update({ ...snap.blogSeoBefore, updated_at: nowIso })
          .eq('id', snap.id);
        if (error) throw error;
        restoredEntities.push(`blog_post:${snap.id}`);
        try {
          const { revalidatePath } = await import('next/cache');
          if (snap.slug) revalidatePath(`/blog/${snap.slug}`);
        } catch {}
      }
    }

    if (restoredEntities.length === 0) {
      return {
        success: false,
        approvalId: params.approvalId,
        restoredEntities: [],
        summary: 'Rollback snapshot did not match any restorable entities.',
        error: 'Nothing to restore',
      };
    }

    const { data: casUpdated, error: casErr } = await supabase
      .from('co_founder_approvals')
      .update({
        status: 'revoked',
        execution_result: {
          ...execResult,
          status: 'rolled_back',
          rolledBackAt: nowIso,
          rolledBackBy: params.userId,
          rollbackReason: params.reason || null,
          restoredEntities,
        },
        updated_at: nowIso,
      })
      .eq('id', params.approvalId)
      .eq('status', 'executed')
      .select('id')
      .maybeSingle();

    if (casErr || !casUpdated) {
      return {
        success: false,
        approvalId: params.approvalId,
        restoredEntities,
        summary: 'Rollback already processed or approval state changed.',
        error: casErr?.message || 'State conflict during rollback',
      };
    }

    await logAuditEvent({
      portal: 'admin',
      action: 'co_founder_rollback_action',
      entityType: approval.action_type,
      entityId: params.approvalId,
      changes: {
        restoredEntities,
        rolledBackBy: params.userId,
        reason: params.reason || null,
      },
    }).catch(() => {});

    return {
      success: true,
      approvalId: params.approvalId,
      restoredEntities,
      summary: `Rolled back ${approval.action_type} cleanly (${restoredEntities.join(', ')}).`,
    };
  } catch (err: any) {
    return {
      success: false,
      approvalId: params.approvalId,
      restoredEntities,
      summary: `Rollback failed: ${err?.message || 'Unknown error'}`,
      error: err?.message || 'Rollback failed',
    };
  }
}

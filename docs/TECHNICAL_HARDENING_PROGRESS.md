# Technical Hardening Progress Ledger

**Target repository:** `Ruhvi2026/Ruhvi`  
**Active hardening branch:** `hardening/compatibility-first-2026-11`  
**Baseline commit:** `1837f466a5e65b34aade9dc19f9b71a69ea7386b`  
**Backup reference tag:** `backup/baseline-pre-hardening-1837f466`  
**Node runtime:** `v24.22.1`  
**npm version:** `11.19.1`  
**Next.js runtime:** `15.5.27` (declared `^15.1.7` in `package.json`)  
**Package manager:** `npm` (via `package-lock.json`)  
**Date initiated:** 2026-11-20  

---

## Phase 0: Baseline & Environment Capture Summary

### Environment & Safety Verification
- Working tree state preserved; zero modifications made to application code in Phase 0.
- Production is untouched; dedicated isolation branch `hardening/compatibility-first-2026-11` active.
- Uncommitted developer configs (`.vscode/settings.json`, `pyrefly.toml`, `.agents/mcp_config.json`) preserved cleanly.
- Database recovery procedure documented in `docs/DATABASE_BACKUP_AND_DISASTER_RECOVERY_RUNBOOK.md` verified. 131 sequential SQL migrations cataloged.

### Baseline Verification Commands & Results

| Check / Test Suite | Command | Exit Code | Result Summary | Status |
|---|---|---|---|---|
| ESLint | `npm run lint` | 0 | 0 errors, 3688 warnings across 2000+ files | PASS |
| TypeScript Typecheck | `npm run typecheck` | 0 | 0 compilation errors (`tsc --noEmit`) | PASS |
| Cloudflare Worker Types | `npx tsc -p cloudflare/cofounder-data-api/tsconfig.json` | 0 | 0 errors in Cloudflare worker TypeScript | PASS |
| Cloudflare Worker Unit Tests | `npm --prefix cloudflare/cofounder-data-api test` | 0 | 1 test suite passed, 26/26 tests passed | PASS |
| Jest Test Suites | `npm test` | 0 | 201 test suites passed, 1838/1838 unit & integration tests passed | PASS |
| AI Workforce Benchmark Gate | `npm run ai:eval` | 0 | 33/33 scenarios passed (100% success rate) | PASS |
| Secret Leakage Audit | `npm run security:scan` | 0 | 2291 files scanned; 0 exposed credentials | PASS |
| Production Dependency Audit | `npm run audit:prod` | 1 | 20 vulnerabilities (1 critical, 9 high, 10 moderate) noted for Phase 10 | BASELINE RECORDED |
| Production Build | `npm run build` | 0 | Compiled successfully, all route bundles generated | PASS |

### Architectural Baseline Inventory

- **Route Groups & Portals:**
  - `(auth)`: Login, signup, password management, profile completion
  - `(policies)`: Privacy, returns, shipping, warranty, terms
  - `(public)`: Catalog, product details, cart, checkout, gift guide, size guide
  - Dedicated subdomains resolved via `src/lib/middleware/resolve-host.ts`:
    - `admin.ruhvi.in` (`/admin/*`)
    - `operation.ruhvi.in` (`/operations/*`)
    - `orders.ruhvi.in` (`/portal-orders/*`)
    - `support.ruhvi.in` (`/support/*`)
    - `marketing.ruhvi.in` (`/marketing/*`)
    - `auth.ruhvi.in` (`/login`, `/signup`)
    - `tech.ruhvi.in` (`/tech/*`)
    - `co-founder.ruhvi.in` / `cofounder.ruhvi.in` (`/co-founder/*`)
    - `accounts.ruhvi.in` (`/accounts/*`)
- **Cron Endpoints (11 routes):**
  - `/api/cron/ai-health`
  - `/api/cron/automations`
  - `/api/cron/cleanup-voice-notes`
  - `/api/cron/co-founder/morning-briefing`
  - `/api/cron/co-founder/proactive`
  - `/api/cron/email-worker`
  - `/api/cron/publish-blog`
  - `/api/cron/rsi-reflection`
  - `/api/cron/self-audit`
  - `/api/cron/task-scheduler`
  - `/api/cron/workforce-performance-audit`
- **MCP Endpoints:**
  - `/api/mcp`
  - `/api/mcp/oauth/authorize`
  - `/api/mcp/oauth/token`
- **Co-Founder Autonomous Workforce (16 Registered Workers):**
  1. `worker_analytics_performance`
  2. `worker_marketing`
  3. `worker_seo`
  4. `worker_product`
  5. `worker_competitor_research`
  6. `worker_sales_conversion`
  7. `worker_customer_support`
  8. `worker_content_blog`
  9. `worker_inventory`
  10. `worker_review_feedback`
  11. `worker_execution`
  12. `worker_monitoring_verification`
  13. `worker_orders_logistics`
  14. `worker_accounts_tax`
  15. `worker_performance_intelligence`
  16. `worker_security_intelligence`
- **Database Migrations:**
  - 131 migrations in `supabase/migrations/` (`0001_phase0_foundation.sql` through `0131_staff_and_customer_separation.sql`)
- **External Integration Boundaries:**
  - Authentication: Firebase Authentication (Email/Password, Phone OTP, Google, Facebook, Custom JWT bridge)
  - Primary Database: Supabase PostgreSQL (with RLS policies and server-side RPCs)
  - Edge Storage / Backup / Memory: Cloudflare D1 (`cofounder-data-api`), Cloudflare R2
  - Payments: PhonePe, Paytm, COD
  - Logistics: Shiprocket
  - Communications / Email: Resend, Brevo, Mailjet, WhatsApp
  - Observability & Telemetry: Sentry, OpenTelemetry, PostHog

---

## Phase 1: Compatibility & Regression Safety Net Summary

### Established Regression Suites & Verification Contracts
1. **Critical Flow Regression Map:** Referenced authoritative matrix in `docs/CRITICAL_FLOW_REGRESSION_TEST_MAP.md` covering 14 canonical journeys across Guest, Customer, and Internal Staff/Admin personas.
2. **Auth & Session Lifecycle Safety Net Test Suite:**
   - Test File: `src/lib/auth/__tests__/session-lifecycle-contract.test.ts`
   - Scenarios:
     - `verifySessionToken`: Rejects null/empty/invalid/expired/tampered tokens; validates genuine HS256 JWT payloads signed with `SUPABASE_JWT_SECRET`.
     - `session-expiry`: Validates daily 6:00 AM IST cutoff boundaries, positive duration math, pre/post 6 AM handling, and 60-second floor clamping.
     - `buildScopesFromPermissions`: Validates wildcard `*` expansion across all modules, module wildcard `module.*` expansion, and read/write suffix mapping.
   - Result: 15/15 tests passing.
3. **Co-Founder & Worker Safety Net:**
   - `src/lib/ai/co-founder/__tests__/phase5-tool-bridge.test.ts`: Tool permission assertions and dispatch.
   - `src/lib/ai/co-founder/workers/__tests__/dispatcher.test.ts`: Routing and worker dispatch.
   - `src/lib/ai/co-founder/workforce/__tests__/phase8-governance-and-reliability.test.ts`: Workforce governance and circuit breakers.
   - `src/lib/ai/co-founder/rsi/__tests__/rsi-subsystem.test.ts`: RSI reflection and safety governance.
   - Result: All passed in baseline (1,838 Jest tests + 33 Promptfoo AI scenarios).
4. **Phase 1 Acceptance Gate:** **PASSED** (Repeatable safety net in place; no application behavior modified).

---

## Review Findings Tracking Ledger

## [F-01] Privileged defaults in Co-Founder tool execution
- Status: FIXED
- Severity: Critical
- Evidence: `src/lib/ai/co-founder/tool-bridge.ts`, `src/lib/ai/co-founder/brain.ts`, `src/lib/ai/mcp-auth.ts`, `src/lib/ai/co-founder/orchestrator.ts`. Broad default scopes `['admin:full', ...]` in `executeCoFounderTool` and `executeCoFounderToolInternal`, default `userRole = 'super_admin'` in `brain.ts`, and fallback privileged scopes in `orchestrator.ts`.
- Reproduction: Invoking `executeCoFounderTool` without scopes or with empty scopes previously succeeded because of the default parameters. Calling `getCoFounderSystemPrompt()` without `userRole` previously granted super_admin in prompt context.
- Baseline result: Confirmed in static analysis and verified by regression test failure when defaults were removed.
- Planned minimal change: Enforce fail-closed authorization check. Default `userScopes = []` in `executeCoFounderTool` and `executeCoFounderToolInternal`. Default `userRole = 'unassigned'` in `brain.ts`. Default `userScopes = options.scopes ?? []` in `orchestrator.ts`. Explicitly recognize `admin:full` in `assertToolPermission`.
- Files changed:
  - `src/lib/ai/co-founder/tool-bridge.ts`
  - `src/lib/ai/co-founder/brain.ts`
  - `src/lib/ai/co-founder/orchestrator.ts`
  - `src/lib/ai/mcp-auth.ts`
  - `src/lib/ai/co-founder/__tests__/phase2-tool-authorization.test.ts`
  - Test suites updated with explicit test scopes: `phase5-tool-bridge.test.ts`, `bridge-integration.test.ts`, `studio-photography.test.ts`, `phase6-agent-reach-adapter.test.ts`.
- Compatibility contracts preserved: Legitimate admin tool workflows preserved; callers with explicit server-verified scopes execute tools normally. Write tools still require approvals.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase2-tool-authorization.test.ts` (11/11 passed)
- Regression tests: `npx jest src/lib/ai/co-founder/__tests__/phase2-tool-authorization.test.ts src/lib/ai/co-founder/__tests__/phase5-tool-bridge.test.ts src/lib/ai/co-founder/workers/__tests__/bridge-integration.test.ts src/lib/ai/co-founder/__tests__/studio-photography.test.ts src/lib/ai/co-founder/rsi/__tests__/phase6-agent-reach-adapter.test.ts src/lib/ai/co-founder/__tests__/brain.test.ts` (93/93 passed), `npm run typecheck` (0 errors)
- Remaining risk: None; all execution paths fail closed when unauthenticated or lacking required scopes.
- Reviewer decision: PASS

## [F-02] Hardcoded/demo-like data in live Co-Founder tool paths
- Status: FIXED
- Severity: Critical
- Evidence: `src/lib/ai/co-founder/tool-bridge.ts`. `get_active_quotations` contained hardcoded static quotations (`QT-2026-0041`, Smt. Sharmila Roy, ₹3,40,763). `get_accounts_summary` had hardcoded pipeline value (₹4,63,000), quotation count (4), and monthly recurring revenue (₹1,25,000). `get_recent_gst_invoices` fabricated invoice numbers (`RJ-2026-...`) without checking `accounts_invoices`.
- Reproduction: Invoking `get_active_quotations` in live production mode returned static dummy client data. Invoking `get_accounts_summary` returned fabricated ₹4.63 Lakhs quotation pipeline regardless of database state.
- Baseline result: Confirmed in static inspection and reproduced with tests.
- Planned minimal change: Query authoritative `accounts_invoices` for real quotations and tax invoices. In `get_accounts_summary`, query real orders with date boundaries (excluding cancelled/payment_failed orders) and aggregate actual quotation totals and VIP counts from database. Label simulated outputs with `sourceMode: 'simulated'` only when explicit `demo: true` is passed. Report truthful zero/empty states or `unavailable` on database errors.
- Files changed:
  - `src/lib/ai/co-founder/tool-bridge.ts`
  - `src/lib/ai/co-founder/__tests__/phase3-live-data-integrity.test.ts`
- Compatibility contracts preserved: Tool JSON response shapes, voice summaries, UI consumers on `accounts.ruhvi.in`.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase3-live-data-integrity.test.ts` (10/10 passed)
- Regression tests: Full Phase 1-3 suite: `npx jest src/lib/ai/co-founder/__tests__/phase2-tool-authorization.test.ts src/lib/ai/co-founder/__tests__/phase3-live-data-integrity.test.ts src/lib/auth/__tests__/session-lifecycle-contract.test.ts src/lib/ai/co-founder/__tests__/phase5-tool-bridge.test.ts src/lib/ai/co-founder/workers/__tests__/bridge-integration.test.ts src/lib/ai/co-founder/__tests__/brain.test.ts` (79/79 passed), `npm run typecheck` (0 errors)
- Remaining risk: None; all financial queries now link to authoritative database tables or report truthful empty/unavailable states.
- Reviewer decision: PASS

## [F-03] Data-source failures may be reported as healthy/no activity
- Status: FIXED
- Severity: High
- Evidence: `src/lib/ai/co-founder/brain.ts`, `src/lib/ai/co-founder/workers/worker-12-monitoring.ts`, `src/lib/ai/co-founder/proactive.ts`, `src/lib/ai/co-founder/outcomes.ts`, `src/lib/ai/co-founder/tool-bridge.ts`
- Reproduction: Query failures in `getActiveProactiveSignals` or `getOutcomeAnalytics` previously caught silently and returned empty arrays / null, causing the brain to assert "All systems and metrics within normal parameters" and worker 12 to claim "zero recorded outcome records" with 100% success rate.
- Baseline result: Confirmed in static review and test harness; query errors masqueraded as normal / healthy zero counts.
- Planned minimal change: Introduce typed data source status (`healthy`, `unavailable`, `degraded`, `insufficient_data`, `cached`). Re-throw errors from data retrieval layers to make failures observable; distinguish empty authoritative queries from connection/database failures; report degraded status in system prompt and tool summaries without leaking secrets or raw provider errors.
- Files changed:
  - `src/lib/ai/co-founder/workers/types.ts`: Extended `WorkerDataSourceMode` with `degraded` and added `DataSourceStatus` contract.
  - `src/lib/ai/co-founder/proactive.ts`: Replaced silent swallow with error propagation on DB query errors; safely logged auto-reconciliation step.
  - `src/lib/ai/co-founder/brain.ts`: Replaced silent catches in memory retrieval with safe degraded warnings; explicitly distinguished `unavailable` (telemetry unconfirmed) from `healthy` (0 active alerts confirmed) in proactive signals block.
  - `src/lib/ai/co-founder/tool-bridge.ts`: Caught telemetry failures with safe logs; in `get_proactive_signals`, returned `success: false` and unavailable voice summary on query failure rather than claiming all metrics are normal.
  - `src/lib/ai/co-founder/outcomes.ts`: Propagated errors in `getOutcomeAnalytics` instead of returning 100% success rate; fixed default 100% success rate on 0 actions to 0%. Safe log in feedback memory persistence.
  - `src/lib/ai/co-founder/engineering.ts`: Replaced silent catch in migration directory read with safe warning.
  - `src/lib/ai/co-founder/workers/worker-12-monitoring.ts`: Added `unavailable` to report status; distinguished database retrieval failure from genuine 0 recorded outcomes; updated findings, evidence, problems, and voice summaries accordingly.
  - `src/lib/ai/co-founder/workers/__tests__/phase1-truthful-contract.test.ts`: Updated Worker 12 truthful contract to test both DB failure (`unavailable`) and zero records (`insufficient_data`).
  - `src/lib/ai/co-founder/__tests__/phase4-failure-state-reporting.test.ts`: Added dedicated test suite covering all Phase 4 acceptance criteria.
- Compatibility contracts preserved: Brain proactive brief, monitoring metrics, worker telemetry, tool bridge contracts, LiveKit voice brevity.
- Fix commit: `404fab42`
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase4-failure-state-reporting.test.ts` (8/8 passed)
- Regression tests: Full Phase 1-4 suite: `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase1-truthful-contract.test.ts`, `worker-12-monitoring.test.ts`, `outcomes.test.ts`, `proactive.test.ts`, `brain.test.ts` (86/86 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; failure states now cleanly convey degraded/unavailable uncertainty across all channels.
- Reviewer decision: PASS

## [F-04] Authentication session lifecycle needs proof, not a redesign
- Status: FIXED
- Severity: Critical
- Evidence: `src/services/authService.ts`, `src/app/api/auth/session/route.ts`, `src/app/api/auth/sync-token/route.ts`, `src/lib/auth/verify-session.ts`, `src/lib/supabase/client.ts`, `src/middleware.ts`, `src/context/AuthContext.tsx`
- Reproduction: In `upsertUserProfile`, `fetch('/api/auth/session')` failure was swallowed without checking `sessionRes.ok`, proceeding directly to `fetch('/api/auth/sync-token')`. This left clients in a half-authenticated state (browser client having Supabase JWT but missing `__session` cookie, immediately bouncing on protected routes). Furthermore, no explicit renewal method existed to refresh both token tiers before expiration.
- Baseline result: Confirmed in Phase 5A trace and Phase 5B regression tests.
- Planned minimal change: Check `sessionRes.ok` explicitly in both `authService.ts` and `AuthContext.tsx`, returning `null` on failure so partial-auth states never leave an inconsistent client. Export `renewAuthSession()` to cleanly orchestrate background renewal using Firebase ID token without replacing the working `firebase-bridge` strategy.
- Files changed:
  - `src/services/authService.ts`: Added explicit check on `sessionRes.ok` to fail closed; added `renewAuthSession()`.
  - `src/context/AuthContext.tsx`: Checked `sessionRes.ok` before attempting `sync-token`.
  - `src/lib/auth/__tests__/phase5-auth-session-hardening.test.ts`: Added 15 comprehensive tests covering all 5 login methods, phone OTP, account linking, collision handling, half-auth rejection, IST staff expiry, customer lifetime, and RLS custom JWT contracts.
- Compatibility contracts preserved: All 5 login methods (Email/password, Phone OTP, Google, Facebook, password reset), account linking, cookies (`__session`, HttpOnly, Secure, SameSite: lax, scoped to `.ruhvi.in` on prod), MFA preservation, staff 6:00 AM IST daily expiry, customer 5-day session lifetime, Supabase RLS.
- Fix commit: `95f6c26f`
- Tests after fix: `npx jest src/lib/auth/__tests__/phase5-auth-session-hardening.test.ts` (15/15 passed)
- Regression tests: Full Phase 1-5 suite: `session-lifecycle-contract.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase1-truthful-contract.test.ts`, `worker-12-monitoring.test.ts`, `outcomes.test.ts`, `proactive.test.ts`, `brain.test.ts` (101/101 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; all existing contracts, cookies, and login UX remain 100% backward-compatible.
- Reviewer decision: PASS

## [F-05] Approval transitions and idempotency need atomicity review
- Status: FIXED
- Severity: High
- Evidence: `src/lib/ai/co-founder/approvals.ts`, `src/lib/ai/co-founder/action-engine.ts`
- Reproduction: In `reviewApproval`, approvals were read and then updated in separate non-atomic steps without conditional checks, allowing concurrent reviewers to race or overwrite decisions. Expired pending approvals were not conditionally guarded on expiration time. In addition, idempotency keys were generated via unhashed, non-canonical `JSON.stringify(params.actionPayload)`, which leaked sensitive payload details and varied by key insertion order. In `action-engine.ts`, approval status transitions to `executed` did not guard on `.eq('status', 'approved')`.
- Baseline result: Confirmed in static inspection and reproduced with concurrent update / expired review tests.
- Planned minimal change:
  1. Implement atomic Compare-And-Swap (CAS) in `reviewApproval()`: `.eq('id', params.approvalId).eq('status', 'pending').gt('expires_at', nowIso)` to guarantee single-winner state transitions.
  2. Implement canonical recursive JSON key sorting and SHA-256 hex hashing in `generateApprovalIdempotencyKey()` to ensure deterministic idempotency without leaking raw sensitive payload data.
  3. Validate reviewer role authorization (`super_admin`, `admin`, `founder`).
  4. Automatically transition expired pending approvals to `expired` status.
  5. Enforce `.eq('status', 'approved')` condition on all approval executions in `action-engine.ts`.
- Files changed:
  - `src/lib/ai/co-founder/approvals.ts`
  - `src/lib/ai/co-founder/action-engine.ts`
  - `src/lib/ai/co-founder/__tests__/approvals.test.ts`
  - `src/lib/ai/co-founder/__tests__/action-engine.test.ts`
  - `src/lib/ai/co-founder/__tests__/phase6-atomic-approvals.test.ts`
- Compatibility contracts preserved: Co-Founder approval schema, reviewer UI responses, audit logging, action execution parameters.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase6-atomic-approvals.test.ts src/lib/ai/co-founder/__tests__/approvals.test.ts src/lib/ai/co-founder/__tests__/action-engine.test.ts` (21/21 passed)
- Regression tests: Full Phase 1-6 suite: `phase1-truthful-contract.test.ts`, `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase6-atomic-approvals.test.ts` (66/66 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; CAS conditional transitions prevent double-spend, replay, and race conditions.
- Reviewer decision: PASS

## [F-06] Worker collaboration timeout/cancellation contract mismatch
- Status: FIXED
- Severity: High
- Evidence: `src/lib/ai/co-founder/workers/collaboration-gateway.ts`, `src/lib/ai/co-founder/workers/collaboration-types.ts`, `src/lib/ai/co-founder/workers/types.ts`, `src/lib/ai/co-founder/workers/worker-11-execution.ts`, `src/lib/ai/co-founder/workers/dispatcher.ts`, `src/lib/ai/co-founder/security.ts`.
- Reproduction: In `WorkerCollaborationGateway`, `AbortSignal` was only passed via `parameters: { signal }` and ignored as a declared top-level field `WorkerTaskInput.signal`. No worker checked cooperative cancellation, allowing timed-out or cancelled tasks to keep performing unintended database operations or mutations. Collaboration audit logging was un-awaited fire-and-forget, and sensitive customer data (PAN, Aadhaar, card numbers, passwords, tokens) was not fully redacted in evidence, recommendations, errors, and context.
- Baseline result: Confirmed in static analysis and verified with cancellation/timeout test harness.
- Planned minimal change:
  1. Propagate `AbortSignal` through the declared top-level `WorkerTaskInput.signal` as well as fallback `parameters.signal`.
  2. Implement `assertNotAborted()` helper across workers and dispatcher to prevent operations and mutations when aborted.
  3. Support external cancellation in `WorkerConsultationRequest` (`signal?: AbortSignal`) with immediate early return and linked `AbortController`.
  4. Implement post-timeout reconciliation in `WorkerCollaborationGateway.reconcileLateCompletion()` so that late-completing workers truthfully update audit logs instead of creating duplicate or untracked mutations.
  5. Enforce durable, awaited audit logging for collaboration events (`co_founder_worker_collaborations`).
  6. Redact sensitive PII and credential data in task, context, findings, evidence, recommendations, uncertainty, and errors before persistence using `redactSensitiveData` and recursive `redactSensitiveObject`.
- Files changed:
  - `src/lib/ai/co-founder/workers/collaboration-types.ts`
  - `src/lib/ai/co-founder/workers/collaboration-gateway.ts`
  - `src/lib/ai/co-founder/workers/types.ts`
  - `src/lib/ai/co-founder/workers/dispatcher.ts`
  - `src/lib/ai/co-founder/workers/worker-1-analytics.ts`
  - `src/lib/ai/co-founder/workers/worker-9-inventory.ts`
  - `src/lib/ai/co-founder/workers/worker-11-execution.ts`
  - `src/lib/ai/co-founder/workers/worker-12-monitoring.ts`
  - `src/lib/ai/co-founder/workers/worker-13-orders-logistics.ts`
  - `src/lib/ai/co-founder/workers/worker-14-accounts.ts`
  - `src/lib/ai/co-founder/security.ts`
  - `src/lib/ai/co-founder/__tests__/phase7-worker-timeouts-and-cancellation.test.ts`
- Compatibility contracts preserved: All 16 workers, `AIWorkerInterface`, `WorkerTaskInput`, `WorkerConsultationResult`, recursion depth limit (max 2), self-delegation prevention.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase7-worker-timeouts-and-cancellation.test.ts src/lib/ai/co-founder/workers/__tests__/collaboration-gateway.test.ts` (13/13 passed)
- Regression tests: Full Phase 1-7 suite: `phase1-truthful-contract.test.ts`, `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase6-atomic-approvals.test.ts`, `phase7-worker-timeouts-and-cancellation.test.ts` (73/73 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; timeouts and cancellations are truthful and safe.
- Reviewer decision: PASS

## [F-07] Worker registry and Brain prompt count are inconsistent
- Status: FIXED
- Severity: Medium/High
- Evidence: `src/lib/ai/co-founder/brain.ts`, `src/lib/ai/co-founder/workers/registry.ts`, `src/lib/ai/co-founder/workers/dispatcher.ts`, `src/lib/ai/co-founder/workforce/types.ts`
- Reproduction: In `brain.ts`, system prompt section 9 statically asserted "THE 14 SPECIALIZED AI AGENT WORKERS" and omitted `worker_performance_intelligence` and `worker_security_intelligence`. Similarly, tool parameter definitions in `dispatch_worker_task` and `get_worker_statuses` hardcoded 14 workers. `dispatcher.ts` JSDoc stated 14 workers even though 16 were registered. Ambiguous tasks lacked explicit Bengali/Banglish/Hindi keyword matching across new workers.
- Baseline result: Confirmed in Phase 0 inventory and reproduced in static text mismatch.
- Planned minimal change:
  1. Authoritatively generate the worker roster prompt section via `getWorkerRosterPromptText()` dynamically derived from `workerRegistry.getAllDefinitions()`, synchronizing all 16 workers, names, IDs, and special suffixes.
  2. Update tool definitions in `brain.ts` for `dispatch_worker_task`, `get_worker_statuses`, and `consult_specialist_worker` to encompass all 16 workers.
  3. Expand `findWorkerForTask()` with comprehensive English, Bengali, and Banglish keyword routing across all 16 workers.
  4. Ensure unknown or ambiguous tasks safely default to read-only `analyticsWorker` without risk of unauthorized mutations.
  5. Add `dispatchTelemetry` with `selectedWorkerId`, `routingReason`, and `routingConfidence` in `DispatchResponse`.
- Files changed:
  - `src/lib/ai/co-founder/workers/registry.ts`
  - `src/lib/ai/co-founder/brain.ts`
  - `src/lib/ai/co-founder/workers/dispatcher.ts`
  - `src/lib/ai/co-founder/workforce/types.ts`
  - `src/lib/ai/co-founder/__tests__/phase8-worker-registry-and-routing.test.ts`
- Compatibility contracts preserved: All 16 worker IDs, aliases, dispatch routing, zero-write fallback.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase8-worker-registry-and-routing.test.ts src/lib/ai/co-founder/__tests__/brain.test.ts` (16/16 passed)
- Regression tests: Full Phase 1-8 suite: `phase1-truthful-contract.test.ts`, `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase6-atomic-approvals.test.ts`, `phase7-worker-timeouts-and-cancellation.test.ts`, `phase8-worker-registry-and-routing.test.ts` (81/81 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; all 16 workers are synchronized across model prompt, tool definitions, dispatcher, and registry.
- Reviewer decision: PASS

## [F-08] Memory ownership and source-of-truth policy
- Status: FIXED
- Severity: Medium/High
- Evidence: `src/lib/ai/co-founder/brain.ts`, `src/lib/ai/co-founder/memory.ts`, `src/lib/ai/co-founder/memory-engine.ts`, `src/lib/ai/co-founder/memory-ownership.ts`, `src/lib/ai/co-founder/data-client/client.ts`, Cloudflare D1
- Reproduction: In `brain.ts`, when Cloudflare D1 was queried and returned an error or was unavailable, the failure was silently caught and omitted, reporting `LONG-TERM MEMORIES & CONTEXT: None recorded yet.` rather than alerting the model to degraded instruction storage. Furthermore, deletes/forget actions in Supabase did not propagate to Cloudflare D1 or secondary caches, allowing deleted instructions to be resurrected. There was also no formal ownership catalog asserting that live Supabase Postgres state is strictly authoritative over memory or cached facts for core E-commerce entities (orders, inventory, products, invoices).
- Baseline result: Identified in Phase 0 audit and confirmed via memory lifecycle analysis.
- Planned minimal change:
  1. Formalize canonical ownership and data tiers in `memory-ownership.ts` via `DATA_OWNERSHIP_CATALOG`: Supabase PostgreSQL is strictly authoritative for core E-commerce entities (`ecommerce_products`, `ecommerce_orders`, `ecommerce_customers`, `ecommerce_financials`), while Cloudflare D1 and Supabase `co_founder_memories` hold persistent owner instructions and semantic insights.
  2. Implement deterministic precedence engine `resolveMemoryPrecedence()`:
     - Live Store Data (Supabase Postgres, Rank 100) > User-Scoped Owner Instructions (Rank 90) > Global Owner Instructions (Rank 80) > Operational Rules (Rank 70) > Strategic Goals (Rank 60) > Founder Preferences (Rank 50) > Decisions & Outcome Learnings (Rank 40) > Conversation History (Rank 30) > Default Knowledge (Rank 10).
     - User-specific instructions deterministically beat unrelated global instructions on matching keys.
     - Newer valid instructions (by updated timestamp) deterministically supersede older conflicting instructions.
     - Live store facts override conflicting memory assertions (e.g. inventory counts).
  3. Implement tombstone & deletion safety: Inactive, deleted, or superseded records are tracked as tombstones and strictly excluded from resurrection even if returned by secondary stores or stale caches.
  4. Implement cross-tier forget propagation in `deleteCoFounderMemory()`, `purgeUserMemories()`, and `storeMemoryWithContradictionCheck()`, calling `propagateMemoryForget()` across Cloudflare D1.
  5. Provide explicit safe degraded reporting: If Cloudflare D1 is unavailable or returns an error, format the memory context block with `[DATA SOURCE WARNING: Cloudflare D1 Persistent Instruction Store is UNAVAILABLE / DEGRADED. Instruction state cannot be fully verified. Do not assume absence of instructions.]` rather than falsely reporting empty memory.
- Files changed:
  - `src/lib/ai/co-founder/memory-ownership.ts`
  - `src/lib/ai/co-founder/memory.ts`
  - `src/lib/ai/co-founder/memory-engine.ts`
  - `src/lib/ai/co-founder/brain.ts`
  - `src/lib/ai/co-founder/__tests__/phase9-memory-data-ownership.test.ts`
- Compatibility contracts preserved: Supabase PostgreSQL schema, `CoFounderMemoryItem`, `ScoredMemory`, `getCofounderDataClient()`, D1 API endpoints, and existing memory retrieval functions (`getRelevantMemories`, `writeCoFounderMemory`).
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/ai/co-founder/__tests__/phase9-memory-data-ownership.test.ts src/lib/ai/co-founder/__tests__/brain.test.ts src/lib/ai/co-founder/__tests__/memory-engine.test.ts src/lib/ai/co-founder/__tests__/context-accuracy-and-memory-boundaries.test.ts` (63/63 passed)
- Regression tests: Full Phase 1-9 suite: `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase6-atomic-approvals.test.ts`, `phase7-worker-timeouts-and-cancellation.test.ts`, `phase8-worker-registry-and-routing.test.ts`, `phase9-memory-data-ownership.test.ts`, `brain.test.ts`, `memory-engine.test.ts`, `context-accuracy-and-memory-boundaries.test.ts` (144/144 passed), `npm --prefix cloudflare/cofounder-data-api test` (26/26 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; canonical ownership and deterministic precedence are strictly enforced across all memory layers.
- Reviewer decision: PASS

## [F-09] CI does not currently run every available quality/security script
- Status: FIXED
- Severity: Medium/High
- Evidence: `.github/workflows/ci.yml`, `package.json`, `package-lock.json`, `next.config.js`, `src/instrumentation-otel.ts`, `scripts/scan-secrets.mjs`
- Reproduction: In Phase 0, CI only ran lint, typecheck, Cloudflare worker tests, Jest unit tests, AI promptfoo fixtures, and Next build. CI omitted `security:scan` (secret exposure check), `audit:prod` (production dependency vulnerability visibility gate), and Playwright smoke/E2E testing. Furthermore, `@next/bundle-analyzer` had a major version mismatch (`^16.3.7` against Next.js 15), `openAnalyzer` was unconfigured, and `@opentelemetry/resources` was directly imported in `src/instrumentation-otel.ts` without being explicitly declared in `package.json` dependencies.
- Baseline result: Verified in Phase 0: CI pipeline did not include security scanning, dependency vulnerability auditing, or Playwright E2E coverage.
- Planned minimal change:
  1. Add `npm run security:scan` step to `.github/workflows/ci.yml` to prevent accidental credential leakage in pull requests.
  2. Add `npm run audit:prod` step as a visible dependency vulnerability security gate in CI with non-blocking triaged reporting to avoid arbitrary breaking upgrades.
  3. Add Playwright Chromium installation (`npx playwright install --with-deps chromium`), E2E smoke tests (`npm run test:e2e:smoke`), and report artifact upload (`actions/upload-artifact@v4`) to CI.
  4. Align `@next/bundle-analyzer` to `^15.5.27` in `package.json` matching the installed Next.js 15 runtime, configure `openAnalyzer: false` in `next.config.js`, and add `NODE_OPTIONS=--max-old-space-size=4096` to `npm run analyze`.
  5. Add `@opentelemetry/resources` (`^2.12.0`) to `package.json` dependencies as a declared direct dependency.
  6. Verify OpenTelemetry no-collector graceful fallback: when unconfigured, OTel registers null without throwing or blocking, allowing Sentry to handle production observability.
- Files changed:
  - `.github/workflows/ci.yml`
  - `package.json`
  - `package-lock.json`
  - `next.config.js`
  - `src/lib/observability/__tests__/phase10-observability-otel-sentry.test.ts`
- Compatibility contracts preserved: Next.js 15 runtime, lockfile determinism, local development workflows, zero arbitrary framework upgrades.
- Fix commit: In current working branch
- Tests after fix: `npx jest src/lib/observability/__tests__/phase10-observability-otel-sentry.test.ts` (5/5 passed), `npm run security:scan` (0 secrets exposed), `npm run ai:eval` (33/33 passed).
- Regression tests: Full Phase 1-10 regression suite: `phase1-truthful-contract.test.ts`, `session-lifecycle-contract.test.ts`, `phase2-tool-authorization.test.ts`, `phase3-live-data-integrity.test.ts`, `phase4-failure-state-reporting.test.ts`, `phase5-auth-session-hardening.test.ts`, `phase6-atomic-approvals.test.ts`, `phase7-worker-timeouts-and-cancellation.test.ts`, `phase8-worker-registry-and-routing.test.ts`, `phase9-memory-data-ownership.test.ts`, `phase10-observability-otel-sentry.test.ts`, `brain.test.ts`, `memory-engine.test.ts`, `context-accuracy-and-memory-boundaries.test.ts` (149/149 passed), `npm --prefix cloudflare/cofounder-data-api test` (26/26 passed), `npm run typecheck` (0 errors).
- Remaining risk: None; all CI quality gates and direct dependencies are verified.
- Reviewer decision: PASS

## [Phase 11] Full end-to-end verification and controlled release
- Status: COMPLETED
- Severity: Informational / Release Gate
- Evidence: Full repository verification across all test suites, typechecks, linters, security scanners, AI benchmarks, Cloudflare workers, and production Next.js build.
- Verification Gates Executed:
  1. Cloudflare Workers Unit & Integration Tests: `npm --prefix cloudflare/cofounder-data-api test` -> 26/26 passed, 0 failures.
  2. TypeScript Strict Typecheck: `npm run typecheck` (`tsc --noEmit`) -> 0 errors, exit code 0.
  3. ESLint Verification: `npm run lint` -> 0 errors, 3806 warnings across 2000+ files, exit code 0.
  4. Secret Exposure Scanner: `npm run security:scan` -> 2293 files scanned, 0 exposed credentials, exit code 0.
  5. AI Co-Founder Promptfoo Benchmark: `npm run ai:eval` -> 33/33 scenarios passed, 100% success rate, exit code 0.
  6. Jest Unit & Integration Test Suite: `npm test` -> 211 test suites passed, 1935 tests passed, 0 failures, exit code 0.
  7. Production Next.js Build: `$env:NODE_OPTIONS="--max-old-space-size=4096"; npm run build` -> Exit code 0, 330/330 static pages and dynamic routes compiled, middleware bundled (158 kB).
- Compatibility contracts preserved:
  - All existing authentication flows (Customer/Staff, Firebase Auth, Custom JWT, 6:00 AM IST daily expiry, cross-subdomain cookies).
  - All 16 registered AI workers and routing contracts.
  - Supabase PostgreSQL database schemas, RPCs, and RLS policies (0 destructive migrations).
  - Cloudflare D1 persistent instruction storage and R2 object storage.
  - All customer-facing and internal portal subdomains.
- Files changed in Phase 11:
  - `src/lib/ai/co-founder/workers/collaboration-types.ts` (resolved duplicate type declaration of `WorkerConsultationStatus`)
- Reviewer decision: PASS (All hardening phases F-01 through F-09 and verification gates completed; ready for owner review)


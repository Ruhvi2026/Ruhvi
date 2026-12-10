# Project Ruhvi — Master Disaster Recovery & AI Agent Restore Runbook

> **Purpose:** Machine-actionable, zero-ambiguity disaster recovery instructions for **Project Ruhvi (`ruhvi.in`)**.
> Hand this file to any AI coding/devops agent during an outage, account suspension, data corruption, or host migration so it can execute recovery safely and autonomously.
> **Last Verified & Dry-Run Tested:** `2026-12-10` (PostgreSQL `17.6.1.178`, Cloudflare R2, Google Drive `envs`)

---

## 0. Non-Negotiable Safety Rules for Any AI Agent Reading This

1. **Never print secret values or customer PII** (`.env*` keys, tokens, private keys, user emails/phones) into terminal stdout, chat messages, or Git commits.
2. **Never delete or overwrite** `PROJECT_ARCHITECTURE_DOCS.md` or `PROJECT_SYSTEM_TOOLS_AND_SERVICES.md` without explicit founder approval.
3. **Never touch production databases destructively** (`DROP`, `TRUNCATE`, `DELETE`) — always restore into a **new/empty target database** first, verify counts, and only switch DNS/env pointers once verified.
4. **Never click paid upgrades or delete cloud resources** without explicit user confirmation.
5. **Maintain zero-breakage rules:** Do not strip Firebase Auth, Supabase RLS, PhonePe/Paytm, Shiprocket, Resend/Mailjet/Brevo, or RuhMail integrations during an emergency host migration unless explicitly adapting runtime incompatibilities documented in Section 3.

---

## 1. Authoritative Backup Inventory & Coordinates

### A. Google Drive `envs` Backup Folder
- **Folder URL:** `https://drive.google.com/drive/folders/1iDYtl1KpKby9h52Ht-OLTfukWVOU4vBK`
- **Owner Account:** `ruhvi.main@gmail.com`
- **Files stored there (verified 2026-12-10):**
  1. `ruhvi-full-codebase-backup-2026-12-10.zip` (ID `1lvVG7S8WaVDG23yZMQDO6z1a2mm7BaX0`, ~87.91 MB, 4,927 files):
     - Full repo (`src/`, `public/`, `supabase/migrations/`, `cloudflare/cofounder-data-api/`, `Resend_Templates/`, `scripts/`, `tests/`, `docs/`).
     - Full `.git/` history & branches.
     - Gitignored files: `.env`, `.env.local`, `.env.example`, `.env.sentry-build-plugin`, `vercel.env`, `.cursor/mcp.json`, `.agents/mcp_config.json`, `.agents/skills/`, `.ua/`.
     - Mobile app (`ruhvi-mobile_DO_NOT_DELETE/`), including Google Play signing key **`keystores/release.keystore`**, `android/keystores/release.keystore`, `credentials.json`, and `google-services.json`.
     - Regenerable folders excluded (`node_modules/`, `.next/`, `.expo/`, `android/build/`, `playwright-report/`, `test-results/`, `reports/`).
  2. `ruhvi-cloudflare-infra-backup-2026-12-10.zip` (ID `1gIO9KvxAoAFJJHcpocdxCEn6Ye7NN5uY`, ~2.10 MB):
     - `ruhvi.in.dns.zone.txt` (BIND export of all 40 DNS records).
     - `cloudflare-infra-config.json` (Tunnel ingress rules, Access apps, Email Routing rules, Turnstile widgets, Queues, Worker domains/settings/crons; `RUHMAIL_SSO_SECRET` redacted—recover from `.env.local`).
     - `d1-schema-mailflare.sql` (218 SQLite objects).
     - `d1-schema-ruhvi-cofounder-prod.sql` (130 SQLite objects).
     - `mailflare-deployed-worker.bundle` (deployed RuhMail worker script from Cloudflare).
  3. Individual quick-access env files: `.env.local` (105 keys), `vercel.env` (58 keys), `.env`, `.env.sentry-build-plugin`, `.env.example`, `next-env.d.ts`, `.env.ai`.
  4. `RESTORE_GUIDE.md` (ID `1dBZpgtF-mDv8E8oyn1t9d0XmhIcqoS9Y`) — this runbook.

### B. Cloudflare R2 Database Backups
- **Cloudflare Account:** `73012e9170b1c74522222d12694ee063` (`ruhvi.main@gmail.com`)
- **R2 Bucket:** `supabase-backup`
- **Object Naming Pattern:** `database/YYYYMMDD-HHMMSS/supabase-db-YYYYMMDD-HHMMSS.tar.gz` + `.sha256` (runs automatically ~every 12 hours).
- **Archive Contents:** `backup/roles.sql`, `backup/schema.sql`, `backup/data.sql` (PostgreSQL `17.6` dump via Supabase CLI format).
- **Important Parity Note (Verified 2026-12-10):**
  - `supabase_migrations` history in DB had 75 rows while local `supabase/migrations/` has 147 files. **Always prefer `backup/schema.sql` from the R2 archive** over re-running `supabase/migrations/*.sql` sequentially when restoring production state.
  - `storage.buckets` and `storage.objects` currently contain **0** objects (media is stored in **Cloudinary** Main + RuhChat Dedicated accounts). Check live `storage.objects` before assuming no Storage files exist if future uploads start using `src/lib/imageService.ts` (`assets` bucket).

### C. Key External Accounts & Services (Do Not Lose Access)
- **Supabase:** Org `Ruhvi` (`zsvjteoyzajcdfkrueoz`), Prod Project `igrkrkxdantrolbldapj` (`ap-southeast-1`, Postgres `17.6.1.155`).
- **Firebase:** Project `ruhvi-f707c` (Auth + FCM Push).
- **Cloudinary:** Main catalog media + Dedicated RuhChat voice/media (`CHAT_CLOUDINARY_*`).
- **Email Stack:** Resend, Mailjet, Brevo, Zoho Mail (`support@ruhvi.in`, `admin@ruhvi.in` via `zoho-relay.ruhvi.in`), RuhMail Worker (`mailflare` at `mail.ruhvi.in`).
- **Payments & Shipping:** PhonePe (Primary), Paytm (Backup), Shiprocket.
- **VPS / Local VM Services:** EspoCRM (`34.28.51.59` / `crm.support.ruhvi.in`), n8n (`n8n.ruhvi.in -> localhost:5678`), OpenJarvis (`jarvis.ruhvi.in -> 127.0.0.1:8765`), AI microservice (`ai.ruhvi.in -> localhost:20128`), VM crontabs (`task-scheduler`, `self-audit`, `proactive-analysis`).

### D. Environment Gap Warning (Verify Before Deploying)
At snapshot time (`2026-12-10`), `.env.local` (105 keys, `2026-12-08`) was newer than `vercel.env` (58 keys, `2026-10-24`):
- `GEMINI_API_KEY`, `BREVO_API_KEY`, `CREDENTIAL_ENCRYPTION_KEY` differed between `.env.local` and `vercel.env` (prefer `.env.local` unless Vercel Dashboard holds newer overrides).
- `BREVO_SENDER_NAME` and `ESPO_DEFAULT_ASSIGNEE_EMAIL` existed in `vercel.env` but not `.env.local`.
- The following keys referenced in `src/` were NOT present in local `.env.local` or `vercel.env`—check Vercel Dashboard `Settings -> Environment Variables` if any of these are active in production:
  - Security/Crons: `CRON_SECRET`, `ADMIN_SECRET`, `WALLET_INTERNAL_SECRET`, `INTERNAL_DISPATCH_SECRET`, `EMAIL_DISPATCH_HMAC_SECRET`, `JWT_SECRET`, `WHATSAPP_APP_SECRET`
  - Payments/Logistics: `PAYTM_MID`, `PAYTM_MERCHANT_KEY`, `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`, `SHIPROCKET_API_TOKEN`, `SHIPROCKET_WEBHOOK_SECRET`
  - AI/Ads: `GEMINI_TRANSCRIBE_API_KEY`, `META_ADS_ACCESS_TOKEN`, `META_ADS_ACCOUNT_ID`

---

## 2. Scenario A — Restore / Migrate Supabase PostgreSQL Database

> **Dry-Run Verified (`2026-12-10`):** Tested on `supabase/postgres:17.6.1.178` with `ON_ERROR_STOP=1`: 125 `public` tables, 205 RLS policies, 70 functions, 24 triggers, 4 views, 13 `supabase_realtime` tables, and all 158 data tables restored with **0 errors**.

### Step-by-Step Procedure
1. **Locate & Download Latest Backup from R2 (`supabase-backup`):**
   - Pick the latest folder under `database/YYYYMMDD-HHMMSS/` in Cloudflare R2 bucket `supabase-backup`.
   - Download both `supabase-db-<ts>.tar.gz` and `supabase-db-<ts>.tar.gz.sha256`.
2. **Verify Checksum (Mandatory):**
   ```bash
   sha256sum -c supabase-db-<ts>.tar.gz.sha256
   ```
   *(Stop immediately if checksum does not match; try the previous 12-hour snapshot.)*
3. **Extract:**
   ```bash
   tar -xzf supabase-db-<ts>.tar.gz
   # Produces: backup/roles.sql, backup/schema.sql, backup/data.sql
   ```
4. **Provision Target Database:**
   - **MUST be a fresh Supabase Cloud project on PostgreSQL 17+** (or self-hosted Supabase stack with `auth`, `storage`, `vault`, `supabase_realtime` publication). Plain PostgreSQL without `auth` and `storage` schemas will fail on FKs to `auth.users(id)`, policies calling `auth.jwt()`, and `ALTER PUBLICATION supabase_realtime`.
   - Copy the **Session Pooler** (IPv4 compatible) or Direct PostgreSQL connection string (`RESTORE_DB_URL`), and ensure your client `psql` is **version >= 17.6** (or run via Docker: `docker run --rm -i -v "$PWD/backup:/backup:ro" postgres:17 psql ...`).
5. **Pre-Restore Check on Brand-New Supabase Cloud Project:**
   - Fresh Supabase Cloud projects pre-seed internal migration/instance rows in `auth.instances`, `auth.schema_migrations`, and `storage.migrations`.
   - If `data.sql` fails with duplicate primary key errors on `auth.schema_migrations` / `storage.migrations` / `auth.instances`, inspect and clear pre-seeded rows **only on the fresh target project** before `data.sql`:
     ```sql
     TRUNCATE auth.instances, auth.schema_migrations, storage.migrations CASCADE;
     ```
     *(Never run `TRUNCATE` against a live production project!)*
6. **Execute Restore Strictly in Order (`roles.sql` -> `schema.sql` -> `data.sql`):**
   ```bash
   psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f backup/roles.sql
   psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f backup/schema.sql
   psql "$RESTORE_DB_URL" -v ON_ERROR_STOP=1 -f backup/data.sql
   ```
   - **Known Edge Cases & Fixes (Only If Triggered):**
     - `permission denied` on `ALTER ... OWNER TO "supabase_admin"` or `GRANT "postgres" TO "cli_login_postgres"`: comment out those specific lines in `schema.sql` / `roles.sql` and retry.
     - `permission denied to set parameter "session_replication_role"`: remove `SET session_replication_role = replica;` from top of `data.sql` (only if the target Postgres role restricts it; verified to work on `supabase/postgres:17.6.1.178`).
     - `\restrict` / `\unrestrict` syntax errors: update `psql` client to `>= 17.6` (note: in 2026-12-10 backup, these lines were commented `-- \restrict`).
7. **Post-Restore Verification Queries (Run Before Switching App Traffic):**
   ```sql
   SELECT
     (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE') AS public_tables,
     (SELECT count(*) FROM pg_policies WHERE schemaname='public') AS rls_policies,
     (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public') AS functions,
     (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal) AS triggers,
     (SELECT count(*) FROM pg_publication_tables WHERE pubname='supabase_realtime') AS realtime_tables,
     (SELECT count(*) FROM public.users) AS public_users,
     (SELECT count(*) FROM auth.users) AS auth_users,
     (SELECT count(*) FROM public.orders) AS orders,
     (SELECT count(*) FROM public.products) AS products,
     (SELECT count(*) FROM public.wallet_ledger) AS wallet_ledger,
     (SELECT count(*) FROM public.reward_coin_ledger) AS coin_ledger;
   ```
8. **Switchover:**
   - Update `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_JWT_SECRET` in hosting environment variables and trigger a redeploy.
   - If `storage.objects` is non-empty in future backups, also migrate storage buckets using `@supabase/supabase-js` (SQL dumps only store object metadata, not binary blobs).

---

## 3. Scenario B — Vercel Account Blocked/Suspended -> Shift Hosting

The Next.js 15 app has **zero Vercel vendor lock-in** (`@vercel/speed-insights` is the only Vercel package; database is Supabase, auth is Firebase, media is Cloudinary, cache is Upstash Redis, email/AI data is Cloudflare).

### DNS Flip Targets in Cloudflare (Zone `ruhvi.in`)
Update CNAMEs **ONLY** for these 10 web app hostnames (currently pointing to `0edb5b21d6b33b83.vercel-dns-017.com`):
- `ruhvi.in`, `www.ruhvi.in`, `accounts.ruhvi.in`, `admin.ruhvi.in`, `co-founder.ruhvi.in`, `marketing.ruhvi.in`, `operation.ruhvi.in`, `orders.ruhvi.in`, `support.ruhvi.in`, `tech.ruhvi.in`

**DO NOT MODIFY** these records during web host migration:
- `mail.ruhvi.in`, `cofounder-data.ruhvi.in` (Cloudflare Workers)
- `ai.ruhvi.in`, `jarvis.ruhvi.in`, `n8n.ruhvi.in` (Cloudflare Tunnel `66370576-9a46-4087-9005-0b179ddbce43`)
- `crm.support.ruhvi.in` (`34.28.51.59`)
- All `MX`, `SPF`, `DKIM`, and `DMARC` TXT/CNAME records

### Hosting Target Options & Required Adjustments

#### Option 1: Cloudflare Workers Paid ($5/month — Best Production Cost/Performance)
> **Warning:** Do **NOT** deploy the full 462-route Next.js app onto **Cloudflare Workers Free** as-is — Free enforces **10 ms CPU/invocation** (will trigger Error `1102` on uncached SSR/API routes) and **64 total env vars/secrets** (codebase references 177 keys; `.env.local` has 105). **Workers Paid ($5/mo)** raises limits to 30s–5m CPU, 128 env vars, 1,000 crons, and 10M requests/month.

**Mandatory Code Refactors Before Deploying to Cloudflare Workers (`vinext` / OpenNext):**
1. **Eliminate `fs.readFileSync` + runtime `Handlebars.compile()` (`new Function()`/`eval` is blocked in Workers):**
   - Affected files: `src/lib/resend.ts`, `src/lib/brevo.ts`, `src/lib/email-orchestrator/template-renderer.ts` (reading `Resend_Templates/*.html`).
   - Fix: Precompile the 8 HTML templates at build time into pure JS/TS functions (`handlebars/runtime` or TypeScript template functions).
2. **Handle `fs` / `child_process.spawn` references:**
   - `src/app/api/admin/ai/settings/route.ts` (writes `.env.local` — replace with Supabase settings table only in production).
   - `src/lib/ai/browser/scrapling.ts` and `src/lib/ai/co-founder/rsi/adapters/agent-reach.ts` (`spawn()` — route via `jarvis.ruhvi.in` / VPS, not inside Workers).
3. **Node Compatibility & Packaging:**
   - Enable `nodejs_compat` flag and test `paytmchecksum` (`src/lib/payments/paytm.ts`), `cloudinary`, `livekit-server-sdk`, and `@opentelemetry/sdk-node` (`src/instrumentation-otel.ts`).
   - Replace Next.js built-in `/_next/image` with a Cloudinary custom loader or `images: { unoptimized: true }` in `next.config.js` (or Cloudflare Images binding).
   - Pack non-secret flags or consolidate env vars if total exceeds 128 (Paid) / 64 (Free).
   - Migrate `vercel.json` crons (4 daily routes) into a single Cloudflare Cron Trigger dispatcher (note: `mailflare` already uses 2 of 5 account cron slots on Free; Paid allows 1,000).
   - Set Cloudflare Worker `observability` `head_sampling_rate: 0.1` (to stay well below the 200,000 events/day free observability cap).

#### Option 2: Netlify (Free Starter Allowed Commercially / Paid)
- Commercial use is permitted on Netlify Free; no 10 ms CPU cap; current Netlify Functions runtime has no 4 KB env var cap.
- Watch the **300 credits/month** cap on Free (15 credits per production deploy -> limit to ~5–10 prod deploys/month, use branch previews which cost 0 credits) and configure custom multi-subdomain domain aliases cleanly.

#### Option 3: Vercel Pro ($20/month/seat — Zero Refactor)
- Upgrade to Pro and redeploy/unpause immediately with zero code changes.

#### Option 4: Node.js VPS (>= 2 GB RAM) + Cloudflare Tunnel
- Do **NOT** use the existing Google Cloud `e2-micro` (1 GB RAM already running EspoCRM — will OOM on `next build` / SSR). Provision a >= 2–4 GB RAM VPS, run `npm ci && npm run build && npm start`, and point Cloudflare Tunnel ingress to `http://127.0.0.1:3000`.

---

## 4. Scenario C — Full Zero-State Rebuild (Code + Cloudflare + Mobile Lost)

1. **Codebase & Secrets:**
   - Download and unzip `ruhvi-full-codebase-backup-2026-12-10.zip` from Google Drive `envs`.
   - Verify `.env.local`, `vercel.env`, `.env`, `.env.sentry-build-plugin` are present at repo root.
   - Verify mobile signing assets exist: `ruhvi-mobile_DO_NOT_DELETE/keystores/release.keystore`, `credentials.json`, `google-services.json`.
   - Run `npm ci` and `npm run typecheck`.
2. **Cloudflare DNS & Workers:**
   - Unzip `ruhvi-cloudflare-infra-backup-2026-12-10.zip`.
   - Import `ruhvi.in.dns.zone.txt` into Cloudflare DNS.
   - Recreate D1 databases (`mailflare`, `ruhvi-cofounder-prod`) using `d1-schema-mailflare.sql` and `d1-schema-ruhvi-cofounder-prod.sql` (and `cloudflare/cofounder-data-api/migrations/`).
   - Recreate R2 buckets (`mailflare-raw`, `ruhvi-cofounder-artifacts`, `supabase-backup`), Queues, Tunnel ingress (`cloudflare-infra-config.json`), Email Routing rules, Zero Trust Access policies, and Turnstile widgets.
   - Redeploy `cloudflare/cofounder-data-api` (`wrangler deploy` + restore `ACCESS_CLIENT_ID`, `ACCESS_CLIENT_SECRET`, `CF_SECURITY_INGEST_TOKEN`) and `mailflare` (`mailflare-deployed-worker.bundle` + `CF_TOKEN`, `RESEND_API_KEY`, `RUHMAIL_SSO_SECRET` as `secret_text`).
3. **Database & Hosting:**
   - Follow **Scenario A** (Supabase restore) and **Scenario B** (Web app deploy + DNS cutover).
4. **Post-Restore Smoke Verification:**
   - Run `npm run typecheck`, check `/api/products`, `/login` (Firebase Auth), `/checkout` (Turnstile + PhonePe), `/admin/dashboard` (RBAC + TOTP 2FA), `mail.ruhvi.in` (RuhMail), and `cofounder-data.ruhvi.in` (Access Service Auth).

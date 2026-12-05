# Ruhvi Jewels — Phase 0 Audit Baseline & Dependency Report

**Generated:** 2026-12-05  
**Scope:** Read-only Phase 0 baseline audit (no `src/` code, DB, or policy copy modified)  
**Target Plan:** Ruhvi Jewels — Feature-Safe Audit Fix & Launch Readiness Plan

---

## 1. Git & Environment Baseline

- **Current Branch:** `hardening/compatibility-first-2026-11` (tracking `origin/hardening/compatibility-first-2026-11`)
- **HEAD Commit SHA:** `9870efa9`
- **Package Manager:** `npm` (`package-lock.json` present)
- **Pre-existing Uncommitted Changes (before Phase 0):**
  - Modified:
    - `src/app/api/admin/co-founder/tools/execute/route.ts`
    - `src/app/api/admin/marketing/campaigns/publish/route.ts`
    - `src/lib/ai/co-founder/action-engine.ts`
    - `src/lib/ai/co-founder/approvals.ts`
    - `src/lib/ai/co-founder/memory-ownership.ts`
    - `src/lib/ai/co-founder/tool-bridge.ts`
    - `src/lib/ai/co-founder/workers/collaboration-types.ts`
  - Untracked: `.vscode/settings.json`, `pyrefly.toml`
- **Project Docs & CI Checked:**
  - `.agents/AGENTS.md` (Protected Documentation Rule, Strict Optimization Rules)
  - `README.md`, `PROJECT_ARCHITECTURE_DOCS.md`, `PROJECT_SYSTEM_TOOLS_AND_SERVICES.md` (present)
  - `.env.example` (variable names only inspected; no secrets read or logged)
  - `.github/workflows/ci.yml`, `.github/workflows/security-scan.yml`

---

## 2. Verification & Test Baseline

| Check | Command | Status | Exact Result |
|---|---|---|---|
| TypeScript | `npm run typecheck` (`tsc --noEmit`) | **PASS** | Exit code `0`, 0 type errors |
| Unit / Integration Tests | `npm run test:ci` (`jest --ci --maxWorkers=2`) | **1 Baseline Failure** | **217 passed, 1 failed** (218 suites); **1975 passed, 1 failed** (1976 tests) |
| Lint | `npm run lint` | **NOT RUN** | Deferred to keep Phase 0 fast; to be run per implementation phase |
| Production Build | `npm run build` | **NOT RUN** | Deferred to implementation phases |
| E2E Smoke | `npm run test:e2e:smoke` | **NOT RUN** | Requires live server + Playwright browser setup |

### Baseline Failure Detail (Unrelated to Audit Findings)
- **Suite:** `src/lib/__tests__/ci-workflow-validation.test.ts`
- **Reason:** Test expects `branches: [main]` in `.github/workflows/ci.yml`, while `ci.yml` currently has `branches: [main, 'hardening/**']`.

---

## 3. Feature Inventory (Preservation Scope)

1. **Auth & Identity:** Firebase Auth + Supabase `public.users` & `customer_identities` (`resolve_customer_identity` RPC), guest online checkout (`create-order.ts`), login-gated COD.
2. **Cart & Catalog:** `products`, `product_variants`, `content-isolation.ts` (`isTestProduct`, `filterPublicProducts`).
3. **Checkout & Coupons:** `src/app/checkout/page.tsx`, `src/app/api/checkout/validate-coupon/route.ts`, `src/services/coupon.service.ts`.
4. **Reward Coins:** `reward_coin_ledger` + DB trigger `update_user_reward_coins()` (`0005_phase4_money_features.sql`), `src/lib/orders/coins.ts`, `src/app/account/coins/page.tsx`, `src/app/api/external/rewards-coin/route.ts`.
5. **Wallet:** `wallet_ledger` + DB trigger `update_user_wallet_balance()`, `src/lib/wallet/debit.ts` (`assertWalletBalance`, `debitWalletForOrder`), `src/lib/orders/refund.ts`.
6. **Ruhvi Privé VIP:** `users.is_vip`, `vip_joined_at`, `vip_expires_at`, `vip_source`, `orders.is_vip` (`0111_ruhvi_prive_vip_and_dob.sql`), `src/app/api/vip/activate/route.ts` (1,500 coins), `src/app/api/vip/birthday-voucher/route.ts`, checkout ₹500 upsell.
7. **Payments & COD:** PhonePe (`src/app/api/checkout/phonepe/route.ts`, `verify/route.ts`, `finalize-phonepe-order.ts`), Paytm (`src/app/api/checkout/paytm/route.ts`, `callback/route.ts`, `finalize-paytm-order.ts`), COD & 10% Partial-COD (`src/lib/orders/cod.ts`).
8. **Order Lifecycle & Refunds:** `src/lib/orders/create-order.ts`, `src/services/order.service.ts`, `src/app/api/admin/orders/status/route.ts`, `src/lib/orders/refund.ts`.
9. **Communications & SEO:** Resend email, WhatsApp (`src/lib/whatsapp`), in-app notifications (`createAndSendNotification`), `src/lib/seo/business-identity.ts`, policy pages under `src/app/(policies)/`.

---

## 4. Audit Findings Verification & Dependency Map

### F-01 — Reward Coins Earning Multiplier (Critical / P0) — **CONFIRMED**
- **Current Code:**
  - `src/lib/orders/coins.ts` (`L7-8`, `L60-61`): `STANDARD_COIN_MULTIPLIER = 10`, `VIP_COIN_MULTIPLIER = 20`, multiplied by `order.subtotal` using `Math.floor(...)`. With `10 Coins = ₹1`, this awards **100%** (Standard) / **200%** (VIP) instead of **1%** / **2%**.
  - `src/lib/orders/__tests__/coins.test.ts` (`L130-134`): Asserts `500 * 10 = 5000` coins.
  - `src/app/(policies)/terms-and-conditions/page.tsx` (`L45-47`, `L93`, `L100`) & `src/app/account/coins/page.tsx` (`L145-148`): State `10%` / `20%` back.
- **Callers:** `src/services/order.service.ts` -> `src/app/api/admin/orders/status/route.ts` (`L151-152` on `newStatus === 'delivered'`).
- **DB Impact (Important):** `supabase/migrations/0001_phase0_foundation.sql` defines `users.reward_coins integer` (`L21`) and `reward_coin_ledger.amount integer` (`L164`). Supporting **decimal coins** (Founder rule: e.g., ₹1,562 -> `156.2` coins) requires an additive/compatible DB migration to `numeric(12,2)` (or `numeric(12,1)`) before implementation.

### F-02 — Reward Coins Redemption Validation & Ledger Debit (Critical / P0) — **CONFIRMED**
- **Current Code:**
  - `src/app/checkout/page.tsx` (`L633`, `L778`): Sends `coins_redeemed: coinsDiscount` (rupee discount, not coin count).
  - `src/lib/orders/create-order.ts` (`L280`, `L302`): Trusts `coins_redeemed` directly from payload, subtracts it from `finalTotal`, and **does not** check `reward_coin_ledger` / `users.reward_coins`, **does not** enforce ₹250 minimum, and **does not** insert a `redeemed` row into `reward_coin_ledger`.
  - `src/app/orders/[id]/page.tsx` (`L502-505`): Renders `order.coins_redeemed` as `-₹{order.coins_redeemed}`.
- **DB Dependencies:** `reward_coin_ledger`, trigger `on_reward_coin_ledger_insert` (`0005_phase4_money_features.sql`).

### F-03 — Checkout Financial Inputs Not Server-Canonical (Critical / P0) — **CONFIRMED**
- **Current Code:**
  - `src/lib/orders/create-order.ts`:
    - `shippingCharge` (`L249`) & `codCharge` (`L250`): Client values accepted unless VIP or `finalSubtotal >= 1000`.
    - `coupon_discount` (`L278`): Accepted from payload without server revalidation via `CouponService.validateCouponRecord`.
    - `coins_redeemed` (`L280`): Accepted from payload.
    - `prepaidAmount` (`L360-366`): Accepted from payload for Partial-COD.
    - `products.status` (`L214`): Selected in query but not enforced in the cart item loop (`L228-243`).
  - `src/app/api/checkout/paytm/route.ts` (`L95`): Uses `createdOrder?.total ?? amount` without using Partial-COD `prepaidAmount`.
  - `src/app/api/checkout/phonepe/route.ts` & `paytm/route.ts`: Do not forward `include_vip_membership` to `createOrder`.

### F-04 — VIP Membership Activated Before Payment Confirmation (Critical / P0) — **CONFIRMED**
- **Current Code:**
  - `src/lib/orders/create-order.ts` (`L449-470`): Immediately updates `users.is_vip = true` and `vip_expires_at` inside `createOrder()` whenever `includeVipMembership` is true, even when `defaultPaymentStatus === 'pending'` (real PhonePe/Paytm).
  - Neither `finalize-phonepe-order.ts` nor `finalize-paytm-order.ts` handles deferred VIP activation.

### F-05 — ₹1,000 Free Shipping Threshold Mismatch (High / P1) — **CONFIRMED**
- **Current Code:**
  - `src/app/checkout/page.tsx` (`L361`) & `src/lib/orders/create-order.ts` (`L273`): `>= 1000` is free shipping.
  - `src/app/(policies)/shipping-policy/page.tsx` (`L32-36`): States `"above ₹1,000"` and `"below ₹1,000"`.

### F-06 — Business Identity / Location Mismatch (High / P1) — **CONFIRMED**
- **Current Code:**
  - `src/app/page.tsx` (`L129-149`): `"Kolkata Atelier • Signature Collection"`, `"Bengal's Fine Artistry"`.
  - `src/lib/seo/business-identity.ts` (`L53-74`): Hardcodes `city: 'Mumbai', state: 'Maharashtra'` in both fallback and `NEXT_PUBLIC_STORE_ADDRESS` branch.

### F-07 — Product Material / Plating / Warranty / Insurance Claims — **CLAIMS PRESENT; EVIDENCE EXTERNAL**
- **Current Code:** `src/app/page.tsx` (`L14`, `L142`) and `src/app/(policies)/warranty-policy/page.tsx` (`L18-44`) state 22K gold nano e-coating, anti-tarnish, and 6-month replating/replacement warranty. Verification requires supplier/courier documentation outside the repo.

### F-08 — Unsupported Social Proof ("Loved by thousands" / "Best Seller") — **CONFIRMED**
- **Current Code:** `src/app/page.tsx` (`L226-231`) renders `BEST SELLERS` / `Loved by thousands`; `ProductCard.tsx` and `/collections/[type]` render `Best Seller`. `src/lib/content/content-isolation.ts` handles test product/blog filtering.

### F-09 — Return / Cancellation / Refund / Security Tag Clarity — **CONFIRMED**
- **Current Code:** `src/app/(policies)/return-policy/page.tsx` (`L47-52`) rejects all returns if the security tag is broken/removed without explicit exceptions for damaged-on-arrival, wrong item, or manufacturing defects. `src/lib/orders/refund.ts` enforces server-side clamping and idempotency.

---

## 5. Additional Cross-Flow Observations (For Later Phases)

1. **Coin Award Timing:** `src/app/api/admin/orders/status/route.ts` (`L151-152`) calls `awardCoinsForDeliveredOrder(orderId)` **immediately** when status becomes `delivered`, whereas Terms & Rewards UI state coins are credited after the **7-day return window** closes.
2. **Paytm Partial-COD Amount:** `src/app/api/checkout/paytm/route.ts` (`L95`) passes `createdOrder?.total ?? amount` to Paytm instead of `prepaidAmount` when `isPartialCod` is true.

---

## 6. Founder-Confirmed Business Rules vs. Pending Inputs

### Confirmed by Founder (Ready for Phase 1 Specification)
- **Reward Coin Rate:** Standard **1%** (`0.1` coin per ₹1; ₹1,000 → 100 coins, ₹1,500 → 150 coins), VIP **2%** (`0.2` coin per ₹1; double Standard).
- **Decimal Support:** Exact decimals retained (e.g., ₹1,562 → `156.2` coins); converted at `10 Coins = ₹1` on redemption.
- **Eligible Spend (Earn & Redeem):** Main physical products only; excludes COD fees, gift wrap, shipping, and VIP membership purchase.
- **UI Copy Rule:** Do **not** display rupee equivalents on earned/rewarded coin messages; show coin count only, and state `10 Reward Coins = ₹1` in the Reward Coins section.
- **VIP Membership Payment Rule:** VIP membership (₹500) is a digital service and **cannot** be purchased on COD. If a customer selects COD while adding VIP membership, the ₹500 membership must be paid online upfront; remaining physical products can remain COD.
- **Free Shipping Threshold:** `>= ₹1,000` (₹1,000 and above) is free shipping; align policy wording accordingly.

### Still Pending from Founder (Needed Before Phases 9–12)
- **F-06:** Verified legal/registered address, warehouse/return address, and whether Kolkata Atelier / Mumbai is accurate.
- **F-07:** Supplier/courier evidence for 22K plating, anti-tarnish, 6-month warranty, and shipping insurance.
- **F-08:** Approved neutral replacement copy for `"Loved by thousands"` and `"Best Seller"`.

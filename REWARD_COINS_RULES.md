# Ruhvi Jewels — Reward Coins & Post-Delivery Credit Rules (Phase 1 Specification)

**Status:** Signed-off Business Rules (Ready for Phase 2+ Implementation)  
**Date:** 2026-12-05

---

## 1. Core Conversion & Earning Rates

- **Conversion Rate:** `10 Reward Coins = ₹1` (`1 Coin = ₹0.10`).
- **Standard Customer Rate:** **1%** value in coins (`0.1` coin per `₹1` of eligible spend).
- **Active Ruhvi Privé VIP Rate:** **2%** value in coins (`0.2` coin per `₹1` of eligible spend — 2X Standard).
  - Active VIP requires `users.is_vip === true` **and** (`vip_expires_at IS NULL` or `vip_expires_at > NOW()`).
  - Expired VIP receives the Standard 1% rate.
- **Decimal Precision:** Exact decimal coin amounts are valid and preserved (e.g., `₹1,562` eligible spend → `156.2` coins for Standard, `312.4` coins for VIP).
  - Arithmetic must avoid floating-point drift (e.g., `Math.round(eligibleSpend * rate * 100) / 100` using integer paise/hundredths).

---

## 2. Eligible Spend (Earning & Redemption Scope)

- **Included:** Main physical jewellery product subtotal after applicable coupon discounts (`Math.max(0, productSubtotal - couponDiscount)`).
- **Strictly Excluded:**
  - Shipping charges
  - COD convenience fees
  - Gift wrap charges
  - Ruhvi Privé VIP membership purchase (₹500)
- **Payment Method Independence:** Earning rate does not penalize valid payment methods on eligible product spend (subject to successful payment/delivery).

---

## 3. Examples & Edge-Case Matrix

| Eligible Product Spend | Customer Tier | Coins Earned | Rupee Value on Redemption (`coins / 10`) |
|---|---|---|---|
| `₹1,000` | Standard (1%) | `100` Coins | `₹10.00` |
| `₹1,000` | Active VIP (2%) | `200` Coins | `₹20.00` |
| `₹1,500` | Standard (1%) | `150` Coins | `₹15.00` |
| `₹1,500` | Active VIP (2%) | `300` Coins | `₹30.00` |
| `₹1,562` | Standard (1%) | `156.2` Coins | `₹15.62` |
| `₹1,562` | Active VIP (2%) | `312.4` Coins | `₹31.24` |
| `₹1,000` | Expired VIP | `100` Coins | `₹10.00` |

---

## 4. Redemption Rules

- **Minimum Eligible Subtotal:** `₹250` (main physical products after coupon discount). Orders below `₹250` cannot redeem Reward Coins.
- **Redeemable Against:** Main physical products only (cannot be applied to COD fees, gift wrap, shipping charges, or VIP membership).
- **Server-Side Authority:** Available balance must be verified from `reward_coin_ledger` / `users.reward_coins` on the server; client-supplied coin counts or rupee discounts are never trusted.
- **Conversion on Redemption:** `rupeeDiscount = coinsRedeemed / 10`, clamped to `Math.min(availableRupeeValue, eligibleProductSubtotalAfterCoupon)`.

---

## 5. Credit Timing & 7-Day Return Window Hold Rule

Applies to **both Reward Coins earned on orders and post-delivery Wallet/Referral rewards**:

1. **On Order Delivery (`delivered`):**
   - **Nothing** is credited to `reward_coin_ledger` or `wallet_ledger` immediately upon delivery.
   - The **7-day return window** starts from the delivery timestamp (`delivered_at`).
2. **During the 7-Day Window (`0` to `7` days):**
   - If the customer submits a return request (`return_requested`) or cancellation: the pending reward is placed **on hold** and must **not** be credited.
   - If the return/cancellation is confirmed (`returned` / `cancelled`): the reward is **forfeited** (customer receives nothing).
3. **After 7 Days (`NOW() >= delivered_at + 7 days`):**
   - Only if the order has **no** active return request (`return_requested` / `return_approved`) and is **not** `returned` or `cancelled`, the earned Reward Coins (and eligible post-delivery referral/wallet rewards) are credited **once, idempotently**.
4. **Expiry:** Credited Reward Coins expire **100 days** from the date they are credited.

---

## 6. UI & Policy Copy Rules

- **Earned / Rewarded Coin Messages:** Show **only the coin count** (e.g., `"You earned 150 Reward Coins"`). Do **not** display rupee equivalents (no `"₹15 value"`, `"₹5"`, etc.) on reward/earning displays.
- **Reward Coins Information Section:** Explicitly state `"10 Reward Coins = ₹1"` so customers understand the conversion rate.
- **Policy Alignment:** Update Terms & Conditions, Return Policy, and Reward Coins page to reflect 1% / 2% rates, 10 Coins = ₹1, main-product-only eligibility, and the 7-day post-delivery hold/forfeit rule.

---

## 7. Preserved Features (Unchanged)

- Referral fixed grant (`500` Reward Coins for referrer, `₹100` wallet bonus for friend) remains fixed-amount (respecting the 7-day post-delivery window).
- Signup wallet bonus, birthday voucher (`₹500` on `₹1,000` min spend), and manual admin coin adjustments remain intact.
- Duplicate-grant idempotency guards and 100-day expiry rules remain enforced.

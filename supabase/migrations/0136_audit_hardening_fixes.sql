-- =============================================================================
-- 0136_audit_hardening_fixes.sql
-- 1. Enforce 7-day post-delivery hold on referral payouts (stop immediate credit
--    in on_order_delivered trigger; still expire/reverse on cancel/return/refund).
-- 2. Add coupons.uses_count + atomic increment_coupon_usage RPC.
-- 3. Add orders.idempotency_key + unique index per (user_id, idempotency_key).
-- 4. Add vip_purchases table for verified PhonePe VIP pass activation.
-- 5. Add atomic redeem_reward_coins_atomic & decrement_product_stock RPCs.
-- =============================================================================

-- 1. Update check_referral_on_delivery(): do NOT credit immediately on delivered.
--    Referral completion & 500-coin grant are processed after the 7-day window
--    by /api/cron/post-delivery-rewards (processEligiblePostDeliveryRewards).
CREATE OR REPLACE FUNCTION public.check_referral_on_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  ref RECORD;
BEGIN
  IF NEW.status IN ('cancelled', 'returned', 'refunded') THEN
    UPDATE public.referrals
    SET status = 'expired', coins_awarded = 0
    WHERE referred_user_id = NEW.user_id
      AND status = 'pending';

    SELECT * INTO ref
    FROM public.referrals
    WHERE referred_user_id = NEW.user_id
      AND status = 'completed'
      AND (order_id IS NULL OR order_id = NEW.id)
    LIMIT 1;

    IF FOUND THEN
      UPDATE public.referrals
      SET status = 'expired', coins_awarded = 500
      WHERE id = ref.id;

      INSERT INTO public.reward_coin_ledger (user_id, order_id, amount, type, description)
      VALUES (
        ref.referrer_user_id,
        NEW.id,
        500,
        'expired',
        'Referral Clawback Reversal for Order #' || COALESCE(NEW.order_number, NEW.id::text)
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 2. Coupons usage tracking + atomic increment RPC
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS uses_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_non_stackable boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.increment_coupon_usage(p_code text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.coupons
  SET uses_count = COALESCE(uses_count, 0) + 1
  WHERE code = upper(trim(p_code))
    AND COALESCE(active, true) = true
    AND (usage_limit_total IS NULL OR COALESCE(uses_count, 0) < usage_limit_total);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_coupon_usage FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.increment_coupon_usage TO service_role;

-- 3. Order idempotency key support
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS idempotency_key text NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_user_idempotency_key
  ON public.orders (user_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 4. Standalone VIP pass purchases table (PhonePe gateway verification)
CREATE TABLE IF NOT EXISTS public.vip_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  merchant_transaction_id text UNIQUE NOT NULL,
  amount numeric(12,2) NOT NULL DEFAULT 500.00,
  status text NOT NULL DEFAULT 'pending',
  gateway_transaction_id text NULL,
  gateway_state text NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.vip_purchases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own vip purchases" ON public.vip_purchases;
CREATE POLICY "Users can view own vip purchases"
  ON public.vip_purchases FOR SELECT
  USING (auth.uid() = user_id);

-- 5. Atomic reward coin debit RPC (prevents concurrent negative-balance race)
CREATE OR REPLACE FUNCTION public.redeem_reward_coins_atomic(
  p_user_id uuid,
  p_order_id uuid,
  p_amount numeric,
  p_description text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_balance numeric;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN false;
  END IF;

  -- Lock user row for concurrency safety
  SELECT COALESCE(reward_coins, 0) INTO v_balance
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  -- Already debited check
  IF EXISTS (
    SELECT 1 FROM public.reward_coin_ledger
    WHERE order_id = p_order_id AND type = 'redeemed'
  ) THEN
    RETURN false;
  END IF;

  IF v_balance + 0.001 < p_amount THEN
    RAISE EXCEPTION 'INSUFFICIENT_COINS:%', v_balance;
  END IF;

  INSERT INTO public.reward_coin_ledger (user_id, order_id, amount, type, description)
  VALUES (p_user_id, p_order_id, p_amount, 'redeemed', p_description);

  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.redeem_reward_coins_atomic FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_reward_coins_atomic TO service_role;

-- 6. Atomic product stock decrement RPC
CREATE OR REPLACE FUNCTION public.decrement_product_stock(
  p_product_id uuid,
  p_quantity integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_updated integer;
BEGIN
  UPDATE public.products
  SET stock_quantity = stock_quantity - p_quantity,
      updated_at = now()
  WHERE id = p_product_id
    AND stock_quantity >= p_quantity;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.decrement_product_stock FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.decrement_product_stock TO service_role;

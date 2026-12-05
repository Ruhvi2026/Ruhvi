-- =============================================================================
-- 0135_orders_vip_membership_intent.sql
-- Track VIP membership purchase intent on pending orders so VIP is activated
-- only after verified payment, and track delivered_at for the 7-day hold window.
-- =============================================================================

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS vip_membership_purchased boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz NULL;

CREATE INDEX IF NOT EXISTS idx_orders_delivered_at
  ON public.orders (status, delivered_at)
  WHERE status = 'delivered';

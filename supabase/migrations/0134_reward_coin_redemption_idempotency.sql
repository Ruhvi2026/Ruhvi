-- =============================================================================
-- 0134_reward_coin_redemption_idempotency.sql
-- Prevent duplicate coin redemption debits for the same order at the DB level.
-- Additive partial unique index mirroring wallet_ledger(order_id) idempotency.
-- =============================================================================

CREATE UNIQUE INDEX IF NOT EXISTS idx_reward_coin_ledger_order_redeem_unique
  ON public.reward_coin_ledger (order_id)
  WHERE type = 'redeemed' AND order_id IS NOT NULL;

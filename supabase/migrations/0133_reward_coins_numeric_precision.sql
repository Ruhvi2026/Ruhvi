-- =============================================================================
-- 0133_reward_coins_numeric_precision.sql
-- Support decimal Reward Coin amounts (e.g. ₹1,562 -> 156.2 coins at 1%).
-- Additive, non-destructive type widening from integer to numeric(12,2).
-- =============================================================================

ALTER TABLE public.users
  ALTER COLUMN reward_coins TYPE numeric(12,2) USING reward_coins::numeric(12,2);

ALTER TABLE public.users
  ALTER COLUMN reward_coins SET DEFAULT 0.00;

ALTER TABLE public.reward_coin_ledger
  ALTER COLUMN amount TYPE numeric(12,2) USING amount::numeric(12,2);

COMMENT ON COLUMN public.users.reward_coins IS 'Customer reward coin balance (supports decimal coins; 10 coins = ₹1)';
COMMENT ON COLUMN public.reward_coin_ledger.amount IS 'Reward coin transaction amount (supports decimal coins; 10 coins = ₹1)';

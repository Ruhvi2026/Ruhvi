-- supabase/migrations/0132_co_founder_worker_collaborations_cancelled_status.sql
--
-- Migration 0132: Allow 'cancelled' and 'rejected' statuses in co_founder_worker_collaborations
-- Additive non-destructive migration. Pending owner deployment.

ALTER TABLE public.co_founder_worker_collaborations
  DROP CONSTRAINT IF EXISTS co_founder_worker_collaborations_status_check;

ALTER TABLE public.co_founder_worker_collaborations
  ADD CONSTRAINT co_founder_worker_collaborations_status_check
  CHECK (status IN ('pending', 'completed', 'failed', 'timeout', 'cancelled', 'rejected'));

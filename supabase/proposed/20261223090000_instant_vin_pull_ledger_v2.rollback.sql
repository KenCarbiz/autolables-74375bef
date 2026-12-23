-- Rollback of 20261223090000_instant_vin_pull_ledger_v2.sql (PROPOSED, NOT APPLIED).
--
-- Removes v2's functions, indexes and columns and leaves migration 0093 as it
-- was applied: instant_vin_authorize_pull (v1) and both tables keep working,
-- and the edge function falls back to v1 by itself. The per-pull outcomes,
-- request ids and latencies, and the emergency stop, daily caps, duplicate
-- window and product switches, are discarded. Run the Super Admin controls'
-- rollback first if that is applied: its functions read these columns.

DROP FUNCTION IF EXISTS public.instant_vin_finish_pull(bigint, text, integer, integer);
DROP FUNCTION IF EXISTS public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid);

DROP INDEX IF EXISTS public.instant_vin_pulls_request_id_key;
DROP INDEX IF EXISTS public.instant_vin_pulls_tenant_vin_at_idx;

ALTER TABLE public.instant_vin_pulls
  DROP COLUMN IF EXISTS finished_at,
  DROP COLUMN IF EXISTS latency_ms,
  DROP COLUMN IF EXISTS http_status,
  DROP COLUMN IF EXISTS outcome,
  DROP COLUMN IF EXISTS request_id,
  DROP COLUMN IF EXISTS product;

ALTER TABLE public.instant_vin_authorization
  DROP COLUMN IF EXISTS updated_by,
  DROP COLUMN IF EXISTS product_autofilm,
  DROP COLUMN IF EXISTS product_autolabels,
  DROP COLUMN IF EXISTS duplicate_window_minutes,
  DROP COLUMN IF EXISTS per_tenant_daily_cap,
  DROP COLUMN IF EXISTS daily_pull_cap,
  DROP COLUMN IF EXISTS emergency_note,
  DROP COLUMN IF EXISTS emergency_stop;

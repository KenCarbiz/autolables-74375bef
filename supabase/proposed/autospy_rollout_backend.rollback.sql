-- Rollback for autospy_rollout_backend.sql. Drops the functions so nothing can
-- reserve or claim (callers then fail closed), and keeps the tables and their
-- rows for audit. Run only with the owner's approval.
DROP TRIGGER IF EXISTS autospy_rollout_ceiling_audit ON public.autospy_rollout_ceiling;
DROP FUNCTION IF EXISTS public.autospy_rollout_summary(timestamptz);
DROP FUNCTION IF EXISTS public.autospy_rollout_emergency_stop(text);
DROP FUNCTION IF EXISTS public.autospy_rollout_reconcile(text, bigint, text, text);
DROP FUNCTION IF EXISTS public.autospy_rollout_settle(text, text, bigint);
DROP FUNCTION IF EXISTS public.autospy_rollout_dispatch(text);
DROP FUNCTION IF EXISTS public.autospy_rollout_reserve(text, text, text, text, text, text, text, text, text, integer, text, bigint);
DROP FUNCTION IF EXISTS public.autospy_rollout_used(text, text, text, text, timestamptz);
DROP FUNCTION IF EXISTS public.autospy_rollout_note(text, text, text, text, text);
DROP FUNCTION IF EXISTS public.autospy_rollout_ceiling_audit();
DROP FUNCTION IF EXISTS public.autospy_claim_vin_enrichment(text[], uuid, text, integer);
NOTIFY pgrst, 'reload schema';

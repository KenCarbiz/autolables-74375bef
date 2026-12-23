-- Rollback for instant_vin_decode_claims.sql. Removes the functions and
-- triggers, so the edge function falls back to the live per-pull gate
-- (instant_vin_authorize_pull, left exactly as production has it).
-- Roll back 20261223090200 and then 20261223090100 first if they are applied.
--
-- KEPT, because they record paid calls and who changed the authorization, and
-- are dropped only by a separate decision: the tables instant_vin_claims,
-- instant_vin_pull_approvals, instant_vin_tenant_authorization,
-- instant_vin_store_authorization, instant_vin_request_metrics and
-- instant_vin_authorization_audit, the instant_vin_pulls rows the claims wrote
-- (v1 keeps counting that spend), instant_vin_claims.store_id, and the added
-- columns on instant_vin_authorization (nothing reads them once the functions
-- are gone).
BEGIN;
-- An engaged emergency stop must survive the rollback: v1 reads only enabled.
UPDATE public.instant_vin_authorization SET enabled = false WHERE id = 1 AND emergency_stop AND enabled;
DROP FUNCTION IF EXISTS public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean, uuid);
DROP FUNCTION IF EXISTS public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean);
DROP FUNCTION IF EXISTS public.instant_vin_settle_claim(bigint, text, integer, integer, bigint);
DROP FUNCTION IF EXISTS public.instant_vin_admin_summary(integer);
DROP TRIGGER IF EXISTS instant_vin_authorization_audit ON public.instant_vin_authorization;
DROP TRIGGER IF EXISTS instant_vin_tenant_authorization_audit ON public.instant_vin_tenant_authorization;
DROP TRIGGER IF EXISTS instant_vin_store_authorization_audit ON public.instant_vin_store_authorization;
DROP TRIGGER IF EXISTS instant_vin_store_authorization_bind ON public.instant_vin_store_authorization;
DROP TRIGGER IF EXISTS instant_vin_authorization_stop_guard ON public.instant_vin_authorization;
DROP FUNCTION IF EXISTS public.instant_vin_authorization_audit_row();
DROP FUNCTION IF EXISTS public.instant_vin_authorization_stop_guard();
DROP FUNCTION IF EXISTS public.instant_vin_bounded_spend(uuid, timestamptz, timestamptz, integer);
DROP FUNCTION IF EXISTS public.instant_vin_store_bounded_spend(uuid, timestamptz, timestamptz, integer);
DROP FUNCTION IF EXISTS public.instant_vin_store_authorization_bind();
DROP FUNCTION IF EXISTS public.instant_vin_claim_is_spend(text, text);
ALTER TABLE public.instant_vin_authorization DROP CONSTRAINT IF EXISTS instant_vin_authorization_tenant_cap_le_global;
COMMIT;

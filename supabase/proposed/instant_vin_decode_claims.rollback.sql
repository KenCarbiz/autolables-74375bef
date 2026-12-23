-- Rollback for instant_vin_decode_claims.sql. Removes the functions, so the
-- edge function falls back to the live per-pull gate (instant_vin_authorize_pull).
-- The claim ledger, metrics and audit rows are KEPT: they record paid calls and
-- who changed the authorization, and are dropped only by a separate decision.
DROP FUNCTION IF EXISTS public.instant_vin_claim_decode(uuid, text, text, uuid, uuid, uuid, boolean);
DROP FUNCTION IF EXISTS public.instant_vin_settle_claim(bigint, text, integer, integer, bigint);
DROP FUNCTION IF EXISTS public.instant_vin_admin_summary(integer);
DROP TRIGGER IF EXISTS instant_vin_authorization_audit ON public.instant_vin_authorization;
DROP TRIGGER IF EXISTS instant_vin_tenant_authorization_audit ON public.instant_vin_tenant_authorization;
DROP FUNCTION IF EXISTS public.instant_vin_authorization_audit_row();
ALTER TABLE public.instant_vin_authorization DROP CONSTRAINT IF EXISTS instant_vin_authorization_tenant_cap_le_global;

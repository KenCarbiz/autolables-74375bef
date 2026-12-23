-- Rollback for PROPOSED 20261223090100_instant_vin_admin_controls.sql.
-- Roll back 20261223090200 first if it is applied (its settings guard reads
-- instant_vin_admin_write_marks when it exists, and works without it).
--
-- Drops the Super Admin functions and the write-mark table. Values the
-- functions wrote stay as written and stay in force: the instant_vin_authorization
-- row (an engaged emergency stop keeps pull authorization off), the
-- instant_vin_tenant_authorization and instant_vin_store_authorization rows,
-- dealer_profiles.settings.instant_vin (its stores list included), the
-- approvals and the audit_log rows. After rollback only the service role can
-- change the authorization rows.
BEGIN;
DROP FUNCTION IF EXISTS public.instant_vin_admin_reconcile(boolean);
DROP FUNCTION IF EXISTS public.instant_vin_admin_revoke_approval(bigint, text);
DROP FUNCTION IF EXISTS public.instant_vin_admin_approve_pull(uuid, text, integer, text);
DROP FUNCTION IF EXISTS public.instant_vin_admin_set_store(uuid, uuid, boolean, integer, integer, boolean, text);
DROP FUNCTION IF EXISTS public.instant_vin_admin_set_rooftop(uuid, jsonb);
DROP FUNCTION IF EXISTS public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean);
DROP FUNCTION IF EXISTS public.instant_vin_admin_update(jsonb);
DROP FUNCTION IF EXISTS public.instant_vin_admin_overview();
DROP FUNCTION IF EXISTS public.instant_vin_admin_audit(text, text, text, text, uuid, jsonb);
DROP FUNCTION IF EXISTS public.instant_vin_spend(timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.instant_vin_require_platform_admin();
DROP TABLE IF EXISTS public.instant_vin_admin_write_marks;
COMMIT;

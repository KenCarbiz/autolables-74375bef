-- Rollback for PROPOSED 20261223090100_instant_vin_admin_controls.sql.
--
-- Drops the three Super Admin functions. Nothing else was created. Values the
-- functions wrote stay as written and stay in force: the instant_vin_authorization
-- row (including an engaged emergency stop), dealer_profiles.settings.instant_vin
-- and the audit_log rows. Release an emergency stop before rolling back if
-- pulls should resume; after rollback only the service role can change the row.

DROP FUNCTION IF EXISTS public.instant_vin_admin_set_rooftop(uuid, boolean, boolean, boolean);
DROP FUNCTION IF EXISTS public.instant_vin_admin_update(jsonb);
DROP FUNCTION IF EXISTS public.instant_vin_admin_overview();

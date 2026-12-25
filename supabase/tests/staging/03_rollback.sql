-- RooftopOS staging: roll the spine back. Drops the spine and vehicle-history
-- tables and functions that 01_production_spine.sql (or rooftopos_spine.sql)
-- created, then asserts every one is gone. STAGING ONLY.
-- Paste-safe: plain SQL, no psql meta-commands. Idempotent (IF EXISTS throughout).
--
-- Left in place on purpose: tenants, tenant_members, user_roles, audit_log,
-- vehicle_listings and their helper functions, the synthetic users, tenants and
-- members from 02_seed_synthetic.sql, and the rooftopos-staging-* Vault secrets.
-- Optional Vault cleanup after the run (SQL editor, as postgres):
--   DELETE FROM vault.secrets WHERE name LIKE 'rooftopos-staging-%';
--
-- Re-apply after a rollback, in this order:
--   1. supabase/tests/staging/01_production_spine.sql   (unchanged file)
--   2. supabase/tests/staging/00_isolation_check.sql    (must PASS)
--   3. supabase/tests/staging/04_verify_schema.sql      (must PASS)
--   4. supabase/tests/staging/02_seed_synthetic.sql     (recreates the
--      connections, flags and key rows; existing Vault secrets are reused)

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS fn
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND (p.proname LIKE 'integration\_%' OR p.proname LIKE 'vehicle\_history\_%'
            OR p.proname IN ('active_vehicle_instance', 'vehicle_instance_link_guard', 'vehicle_instance_stamp',
                             'vehicle_instances_custody_guard', 'repair_items_record_status',
                             'set_tenant_id_vehicle_files'))
       AND p.proname <> 'integration_timing_guard'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS %s CASCADE', r.fn);
  END LOOP;
END $$;

DROP TABLE IF EXISTS
  public.acquisition_records, public.repair_item_status_history, public.repair_items,
  public.inspection_evidence, public.vehicle_files, public.service_visits,
  public.vehicle_identity_quarantine, public.vehicle_history_audit, public.vehicle_history_settings,
  public.vehicle_history_setting_keys, public.integration_direction_flags, public.integration_outbox,
  public.integration_source_versions, public.integration_inbox, public.integration_connection_keys,
  public.integration_connections, public.vehicle_external_refs, public.vehicle_instances, public.vehicles
  CASCADE;

DO $$
DECLARE
  v_left text;
BEGIN
  SELECT string_agg(c.relname, ', ') INTO v_left
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname IN (
       'vehicles','vehicle_instances','vehicle_external_refs','integration_connections',
       'integration_connection_keys','integration_inbox','integration_source_versions',
       'integration_outbox','integration_direction_flags','inspection_evidence','repair_items',
       'repair_item_status_history','acquisition_records','service_visits','vehicle_files',
       'vehicle_identity_quarantine','vehicle_history_audit','vehicle_history_settings',
       'vehicle_history_setting_keys');
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'rollback: spine tables still present: %', v_left;
  END IF;

  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_left
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND (p.proname LIKE 'integration\_%' OR p.proname LIKE 'vehicle\_history\_%')
     AND p.proname <> 'integration_timing_guard';
  IF v_left IS NOT NULL THEN
    RAISE EXCEPTION 'rollback: spine functions still present: %', v_left;
  END IF;

  IF to_regclass('public.tenants') IS NULL OR to_regclass('public.tenant_members') IS NULL THEN
    RAISE EXCEPTION 'rollback: a dependency table was removed; only the spine may be dropped';
  END IF;
END $$;

SELECT 'PASS' AS rollback_check, current_database() AS database, now() AS checked_at;

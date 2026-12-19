-- AutoLabels Handoff V2: production pre-apply backup capture.
-- Run ONLY with Ken's explicit go, on production, immediately BEFORE the bundle.
-- Writes only into a new schema backup_prod_v2_<date>; changes no existing object.
-- Never paste secrets here. Confirm the PITR restore point time first (Supabase dashboard).
CREATE SCHEMA IF NOT EXISTS backup_prod_v2_20261207;
REVOKE ALL ON SCHEMA backup_prod_v2_20261207 FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS backup_prod_v2_20261207.functions AS
SELECT p.oid::regprocedure::text AS sig, pg_get_functiondef(p.oid) AS def, md5(p.prosrc) AS src_md5,
       p.proacl::text AS acl, now() AS captured_at
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('get_ready_blocks_finalize','installs_block_finalize','mark_vehicle_retail_ready',
                    'recompute_delivery_clearance','record_customer_signing','record_install_proof',
                    'create_draft_get_ready','vehicle_history_resolve_reappearance');

CREATE TABLE IF NOT EXISTS backup_prod_v2_20261207.policies AS
SELECT schemaname, tablename, policyname, cmd, roles::text, qual, with_check, now() AS captured_at
FROM pg_policies WHERE schemaname = 'public';

CREATE TABLE IF NOT EXISTS backup_prod_v2_20261207.triggers AS
SELECT c.relname AS tbl, t.tgname, pg_get_triggerdef(t.oid) AS def, t.tgenabled
FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND NOT t.tgisinternal;

CREATE TABLE IF NOT EXISTS backup_prod_v2_20261207.grants AS
SELECT grantee, table_name, privilege_type FROM information_schema.role_table_grants
WHERE table_schema = 'public' AND grantee IN ('anon','authenticated','service_role');

-- Row copies of the tables the bundle alters (the 16 staging backup_e1_20261206 copied, plus get_ready_records for E2).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['addendum_signings','addendums','audit_log','deal_signing_tokens','dealer_profiles',
    'evidence_receipts','install_proofs','prep_sign_offs','safety_inspections','signature_evidence',
    'tenant_members','vehicle_delivery_clearance','vehicle_instances','vehicle_lifecycle',
    'vehicle_listings','vehicle_reappearance_reviews','get_ready_records']
  LOOP
    IF to_regclass('public.'||t) IS NOT NULL THEN
      EXECUTE format('CREATE TABLE IF NOT EXISTS backup_prod_v2_20261207.%I AS TABLE public.%I', t, t);
    END IF;
  END LOOP;
END $$;

SELECT 'functions' AS what, count(*) FROM backup_prod_v2_20261207.functions
UNION ALL SELECT 'policies', count(*) FROM backup_prod_v2_20261207.policies
UNION ALL SELECT 'triggers', count(*) FROM backup_prod_v2_20261207.triggers;
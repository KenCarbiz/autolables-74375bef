-- PROPOSED, NOT APPLIED. The database owner runs this in the SQL editor right after
-- 20270101110000_marketpass_native_delivery_evidence.sql and 20270101120000_marketpass_native_delivery_reads.sql.
-- Lovable's migration tool refuses SQL that names the sandbox role, and the hosted default privileges give that role
-- SELECT and INSERT on every new table. Until this has run it could write delivery evidence, so
-- 20270102110000_marketpass_native_delivery_runtime_role.sql refuses to apply. Idempotent; changes privileges only.
DO $$
DECLARE o record;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN RETURN; END IF;
 IF to_regclass('public.mp_artwork_delivery_approvals') IS NULL OR to_regprocedure('public.mp_native_delivery_vehicle(uuid,uuid,uuid)') IS NULL THEN
  RAISE EXCEPTION 'apply 20270101110000 and 20270101120000 first' USING ERRCODE='55000';
 END IF;
 FOR o IN SELECT c.oid::regclass AS name FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relname IN ('mp_artwork_configuration_documents','mp_vehicle_decode_records',
   'mp_vehicle_photograph_subjects','mp_vehicle_photographs','mp_vehicle_photograph_decisions','mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications') LOOP
  EXECUTE format('REVOKE ALL ON TABLE %s FROM sandbox_exec',o.name);
 END LOOP;
 FOR o IN SELECT s.oid::regclass AS name FROM pg_class s JOIN pg_depend d ON d.objid=s.oid AND d.classid='pg_class'::regclass AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
   WHERE s.relkind='S' AND d.refobjid IN ('public.mp_vehicle_photograph_decisions'::regclass,'public.mp_artwork_digest_verifications'::regclass) LOOP
  EXECUTE format('REVOKE ALL ON SEQUENCE %s FROM sandbox_exec',o.name);
 END LOOP;
 FOR o IN SELECT p.oid::regprocedure AS name FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'mp\_native\_delivery\_%' OR p.proname IN ('mp_artwork_canonical_json',
   'mp_artwork_configuration_digest','mp_vin_model_year','mp_native_evidence_guard','mp_artwork_digest_facts','mp_vehicle_photograph_approved','mp_artwork_record_digest','mp_artwork_record_digests','mp_artwork_digest_standing',
   'mp_reviewer_verify_digest','mp_admin_flag_calibration_digest','mp_admin_record_configuration_document','mp_admin_record_vehicle_decode','mp_admin_intake_vehicle_photograph','mp_reviewer_decide_vehicle_photograph',
   'mp_admin_revoke_vehicle_photograph','mp_admin_set_marketpass_layouts','mp_admin_approve_artwork_delivery','mp_admin_revoke_artwork_delivery')) LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec',o.name);
 END LOOP;
END $$;
-- Readback. Expected: 0, or 0 rights when the role is absent.
SELECT count(*) AS sandbox_rights_left FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
WHERE r.rolname='sandbox_exec' AND c.relnamespace='public'::regnamespace AND c.relname IN ('mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photograph_subjects','mp_vehicle_photographs',
 'mp_vehicle_photograph_decisions','mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications');

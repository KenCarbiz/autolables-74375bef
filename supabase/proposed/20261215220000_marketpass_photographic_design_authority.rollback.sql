-- PROPOSED rollback for 20261215220000_marketpass_photographic_design_authority.sql (supabase/proposed/20261215220000_marketpass_photographic_design_authority.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_photo_evidence_packages,
--   mp_photographic_design_revisions.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_camera_design_targets') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216260000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_charge_settlements') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215250000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_plate_provenance') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215240000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_destination_activations') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215230000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_platform_owner_designations') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215225000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_photo_evidence_packages') IS NOT NULL THEN
  LOCK TABLE public.mp_photo_evidence_packages IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_photo_evidence_packages)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_photo_evidence_packages; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_photographic_design_revisions') IS NOT NULL THEN
  LOCK TABLE public.mp_photographic_design_revisions IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_photographic_design_revisions; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TABLE IF EXISTS public.mp_photo_evidence_packages,
   public.mp_photographic_design_revisions;
 DROP FUNCTION IF EXISTS public.mp_admin_certify_photo_design(text,text,integer,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_photographic_design_projection(text);
 DROP FUNCTION IF EXISTS public.mp_admin_propose_photo_design(text,text,integer,jsonb,text,integer);
 DROP FUNCTION IF EXISTS public.mp_admin_register_photo_evidence(jsonb);
 DROP FUNCTION IF EXISTS public.mp_admin_restore_photo_design(text,text,integer,integer,text);
 DROP FUNCTION IF EXISTS public.mp_climate_season(text,date);
 DROP FUNCTION IF EXISTS public.mp_composition_design_state(text);
 DROP FUNCTION IF EXISTS public.mp_composition_for_selection(text,text,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_jsonb_all_numbers(jsonb,text[]);
 DROP FUNCTION IF EXISTS public.mp_jsonb_all_strings(jsonb,text[]);
 DROP FUNCTION IF EXISTS public.mp_jsonb_keys(jsonb);
 DROP FUNCTION IF EXISTS public.mp_photo_design_guard();
 DROP FUNCTION IF EXISTS public.mp_photo_design_insert_guard();
 DROP FUNCTION IF EXISTS public.mp_photo_design_stale_dependencies(jsonb);
 DROP FUNCTION IF EXISTS public.mp_photo_design_validate(text,text,jsonb);
 DROP FUNCTION IF EXISTS public.mp_photo_evidence_check(text,text,integer,text);
 DROP FUNCTION IF EXISTS public.mp_photo_evidence_immutable();
 DROP FUNCTION IF EXISTS public.mp_resolve_composition(jsonb);
END
$rb$;

-- PROPOSED rollback for 20261215240000_marketpass_plate_production_authority.sql (supabase/proposed/20261215240000_marketpass_plate_production_authority.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_plate_production_authorizations,
--   mp_plate_provenance.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_generation_destination_activations') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216260000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_charge_settlements') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215250000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_plate_production_authorizations') IS NOT NULL THEN
  LOCK TABLE public.mp_plate_production_authorizations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_plate_production_authorizations)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_plate_production_authorizations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_plate_provenance') IS NOT NULL THEN
  LOCK TABLE public.mp_plate_provenance IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_plate_provenance)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_plate_provenance; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_inventory_plate_provenance_gate ON public.mp_generation_oem_backgrounds;
 DROP TRIGGER IF EXISTS mp_oem_background_identity_guard ON public.mp_generation_oem_backgrounds;
 DROP TRIGGER IF EXISTS mp_plate_approval_independence ON public.mp_generation_oem_backgrounds;
 DROP TABLE IF EXISTS public.mp_plate_production_authorizations,
   public.mp_plate_provenance;
 DROP FUNCTION IF EXISTS public.mp_admin_decide_plate_production(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_admin_record_plate_provenance(text,text,uuid,text,text,text,text,text,text,integer,text);
 DROP FUNCTION IF EXISTS public.mp_admin_request_plate_production(text[],text,text,text,jsonb,integer,integer,integer,timestamp with time zone,text);
 DROP FUNCTION IF EXISTS public.mp_inventory_plate_provenance_gate();
 DROP FUNCTION IF EXISTS public.mp_oem_background_identity_guard();
 DROP FUNCTION IF EXISTS public.mp_plate_approval_independence();
 DROP FUNCTION IF EXISTS public.mp_plate_authorization_guard();
END
$rb$;

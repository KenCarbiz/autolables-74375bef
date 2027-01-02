-- PROPOSED rollback for 20261215230000_marketpass_destination_activation.sql (supabase/proposed/20261215230000_marketpass_destination_activation.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in
--   mp_generation_destination_activations.
-- Renames back the functions the migration renamed (the earlier bodies are the renamed objects themselves).
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_platform_owner_designations') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM pg_shdepend d JOIN pg_roles g ON g.oid=d.refobjid WHERE d.refclassid='pg_authid'::regclass AND g.rolname='mp_native_delivery_runtime' AND d.dbid=(SELECT oid FROM pg_database WHERE datname=current_database())) THEN RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_native_delivery_as_of()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101120000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_artwork_configuration_documents') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20270101110000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_photo_design_subject_guard()') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217110000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_lineage_edges') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261217100000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_reviewer_grants') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216270000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_qc_control_versions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261216260000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_charge_settlements') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215250000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_plate_provenance') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215240000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_destination_activations') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_destination_activations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_destination_activations)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_destination_activations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_generation_job_destination_gate ON public.mp_generation_jobs;
 DROP TRIGGER IF EXISTS mp_generation_request_destination_gate ON public.mp_generation_provider_requests;
 IF to_regprocedure('public.mp_generation_spec_admissible_core(jsonb)') IS NOT NULL THEN
  DROP FUNCTION IF EXISTS public.mp_generation_spec_admissible(jsonb);
  ALTER FUNCTION public.mp_generation_spec_admissible_core(jsonb) RENAME TO mp_generation_spec_admissible;
 END IF;
 DROP TABLE IF EXISTS public.mp_generation_destination_activations;
 DROP FUNCTION IF EXISTS public.mp_admin_deactivate_destination(text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_decide_destination_activation(bigint,text);
 DROP FUNCTION IF EXISTS public.mp_admin_drain_destination(text);
 DROP FUNCTION IF EXISTS public.mp_admin_request_destination_activation(text,boolean,text);
 DROP FUNCTION IF EXISTS public.mp_dest_activation_guard();
 DROP FUNCTION IF EXISTS public.mp_generation_destination_active(text);
 DROP FUNCTION IF EXISTS public.mp_generation_drain_destination(text);
 DROP FUNCTION IF EXISTS public.mp_generation_job_destination_gate();
 DROP FUNCTION IF EXISTS public.mp_generation_request_destination_gate();
 DROP FUNCTION IF EXISTS public.mp_inventory_generation_readiness();
 DROP FUNCTION IF EXISTS public.mp_owner_activate_destination(text,text,text);
 IF to_regprocedure('public.mp_generation_provider_evidence_guard()') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_provider_evidence_guard() FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_generation_provider_evidence_guard() FROM %I',r); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_provider_evidence_guard() TO anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_provider_evidence_guard() TO authenticated'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_provider_evidence_guard() TO service_role'; END IF;
 END IF;
END
$rb$;

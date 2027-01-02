-- PROPOSED rollback for 20261215200000_marketpass_camera_design_authority.sql (supabase/proposed/20261215200000_marketpass_camera_design_authority.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_camera_design_targets.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_generation_provider_requests') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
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
 IF to_regclass('public.mp_photographic_design_revisions') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215220000 first' USING ERRCODE='55000'; END IF;
 IF to_regprocedure('public.mp_admin_generation_projection(text)') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215210000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_camera_design_targets') IS NOT NULL THEN
  LOCK TABLE public.mp_camera_design_targets IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_camera_design_targets)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_camera_design_targets; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_camera_geometry_lock ON public.mp_composition_camera_profiles;
 DROP TRIGGER IF EXISTS mp_rooftop_geometry_guard ON public.mp_customer_room_settings;
 DROP TRIGGER IF EXISTS mp_rooftop_geometry_guard ON public.mp_dealer_media_preferences;
 DROP TRIGGER IF EXISTS mp_rooftop_geometry_guard ON public.mp_dealer_studio_settings;
 DROP FUNCTION IF EXISTS public.mp_camera_design_target(text);
 DROP FUNCTION IF EXISTS public.mp_camera_targets_sha256(mp_camera_design_targets);
 DROP TABLE IF EXISTS public.mp_camera_design_targets;
 DROP FUNCTION IF EXISTS public.mp_admin_camera_targets_for_review(text,integer);
 DROP FUNCTION IF EXISTS public.mp_admin_certify_camera_targets(text,integer,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_propose_camera_targets(text,integer,jsonb,text);
 DROP FUNCTION IF EXISTS public.mp_camera_design_targets_guard();
 DROP FUNCTION IF EXISTS public.mp_camera_geometry_lock();
 DROP FUNCTION IF EXISTS public.mp_jsonb_has_geometry(jsonb);
 DROP FUNCTION IF EXISTS public.mp_require_certifier();
 DROP FUNCTION IF EXISTS public.mp_rooftop_geometry_guard();
END
$rb$;

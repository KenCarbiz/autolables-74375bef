-- Rollback of 20261214100000 + 20261214110000 + 20261215100000 on AutoLabels STAGING only.
-- Refuses if any generation job, output or Customer Room setting exists, so it never discards real data.
DO $$ BEGIN
 IF to_regclass('public.mp_generation_jobs') IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_generation_jobs) THEN RAISE EXCEPTION 'rollback refused: generation jobs exist'; END IF;
 IF to_regclass('public.mp_generation_outputs') IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_generation_outputs) THEN RAISE EXCEPTION 'rollback refused: generation outputs exist'; END IF;
 IF to_regclass('public.mp_customer_room_settings') IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_customer_room_settings) THEN RAISE EXCEPTION 'rollback refused: Customer Room settings exist'; END IF;
END $$;
DROP TRIGGER IF EXISTS mp_dealer_studio_settings_guard ON public.mp_dealer_studio_settings;
DROP TRIGGER IF EXISTS mp_dealer_media_preferences_guard ON public.mp_dealer_media_preferences;
DROP TABLE IF EXISTS public.mp_composition_camera_evidence CASCADE;
DROP TABLE IF EXISTS public.mp_customer_room_settings CASCADE;
DROP TABLE IF EXISTS public.mp_customer_room_settings_history CASCADE;
DROP TABLE IF EXISTS public.mp_generation_authorizations CASCADE;
DROP TABLE IF EXISTS public.mp_generation_budget CASCADE;
DROP TABLE IF EXISTS public.mp_generation_calibrations CASCADE;
DROP TABLE IF EXISTS public.mp_generation_chain_head CASCADE;
DROP TABLE IF EXISTS public.mp_generation_composition_matrix CASCADE;
DROP TABLE IF EXISTS public.mp_generation_configuration_evidence CASCADE;
DROP TABLE IF EXISTS public.mp_generation_control CASCADE;
DROP TABLE IF EXISTS public.mp_generation_events CASCADE;
DROP TABLE IF EXISTS public.mp_generation_excluded_digests CASCADE;
DROP TABLE IF EXISTS public.mp_generation_jobs CASCADE;
DROP TABLE IF EXISTS public.mp_generation_native_profiles CASCADE;
DROP TABLE IF EXISTS public.mp_generation_oem_backgrounds CASCADE;
DROP TABLE IF EXISTS public.mp_generation_oem_catalogs CASCADE;
DROP TABLE IF EXISTS public.mp_generation_oem_facades CASCADE;
DROP TABLE IF EXISTS public.mp_generation_outputs CASCADE;
DROP TABLE IF EXISTS public.mp_generation_owners CASCADE;
DROP TABLE IF EXISTS public.mp_generation_price_book CASCADE;
DROP TABLE IF EXISTS public.mp_generation_reviewers CASCADE;
DROP TABLE IF EXISTS public.mp_generation_slots CASCADE;
DROP FUNCTION IF EXISTS public.mp_admin_camera_evidence() CASCADE;
DROP FUNCTION IF EXISTS public.mp_admin_review_camera_evidence(text,bigint,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_admin_submit_camera_evidence(text,bigint,text,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_composition_camera_evidence_guard() CASCADE;
DROP FUNCTION IF EXISTS public.mp_composition_camera_geometry_fingerprint(text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_customer_room_compositions() CASCADE;
DROP FUNCTION IF EXISTS public.mp_customer_room_document(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_customer_room_granted(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_dealer_customer_room(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_dealer_customer_room_history(uuid,integer) CASCADE;
DROP FUNCTION IF EXISTS public.mp_dealer_customer_room_save(uuid,bigint,jsonb,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_dealer_media_preferences_guard() CASCADE;
DROP FUNCTION IF EXISTS public.mp_dealer_studio_settings_guard() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_approve_calibration(text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_approve_oem_background(text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_approve_slot(uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_audit(uuid,uuid,text,text,jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_audit_verify() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_authorize(text[],integer,integer,bigint,timestamp with time zone,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_calibration_current(text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_cancel(uuid,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_claim(text,integer) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_complete(uuid,uuid,text,integer,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_digest_excluded(text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_emergency_release(bigint,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_emergency_stop(text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_enqueue(uuid,text,jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_enqueue_replacement(uuid,text,uuid,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_estimate(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_event_hash(text,bigint,uuid,uuid,text,text,jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_exclude_digests(text[],text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_fail(uuid,uuid,text,boolean) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_import_exclusions(text,text[]) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_job_lineage(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_mark_dispatched(uuid,uuid) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_missing_slots(text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_missing_slots_core(text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_missing_slots_service(text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_oem_background_current(text,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_pin_catalog(text,integer,text,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_reconcile_storage(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_record_calibration(text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_record_oem_background(text,text,text,integer,integer,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_record_oem_facade(text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_register_configuration(text,text,integer,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_reject_mutation() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_release(uuid,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_require_enabled() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_require_owner() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_require_reviewer() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_require_running() CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_required_lineage(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_retire(uuid,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_review(uuid,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_revoke(uuid,bigint,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_revoke_catalog(text,integer,text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_slot_for(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_slot_identity(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_spec_admissible(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_spec_valid(jsonb) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_withdraw_oem_background(text,text) CASCADE;
DROP FUNCTION IF EXISTS public.mp_generation_withdraw_slot(uuid,text) CASCADE;
CREATE OR REPLACE FUNCTION public.mp_composition_camera_fingerprint(p_profile text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT encode(sha256(convert_to(jsonb_build_array('mp-camera-calibration-v1',k.id,k.family,k.wheels,k.revision,
  k.vehicle_yaw_deg,k.camera_height_m,k.lens_mm,k.steering_deg,k.spec_ref)::text,'UTF8')),'hex')
 FROM public.mp_composition_camera_profiles k
 WHERE k.id=p_profile AND k.calibration='calibrated'
$function$
;
NOTIFY pgrst, 'reload schema';

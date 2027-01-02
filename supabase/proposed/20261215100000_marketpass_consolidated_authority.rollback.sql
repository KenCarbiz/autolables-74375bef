-- PROPOSED rollback for 20261215100000_marketpass_consolidated_authority.sql (supabase/migrations/20261215100000_marketpass_consolidated_authority.sql).
-- Kept in supabase/proposed so that no tool applies it automatically. Apply by hand, only after the rollbacks of every later
-- migration. The whole file is one DO statement, so it runs in one transaction: a refusal or an error changes nothing.
-- Running it again, or on a database where the migration before it is absent, does nothing.
-- Rule:
--   refuses while a later migration is applied, and once any row is recorded in mp_composition_camera_evidence,
--   mp_customer_room_settings, mp_customer_room_settings_history, mp_generation_oem_backgrounds, and once
--   mp_generation_calibrations holds a value in a column the migration added, and once mp_generation_slots holds a
--   value in a column the migration added.
-- Restores the previous definitions, copied from:
--   supabase/migrations/20261211105600_marketpass_binding_revision_fence.sql
--     mp_composition_camera_fingerprint
--   supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql
--     mp_generation_approve_calibration, mp_generation_approve_slot, mp_generation_digest_excluded,
--     mp_generation_missing_slots_core, mp_generation_record_calibration, mp_generation_register_slot,
--     mp_generation_slot_for, mp_generation_spec_admissible
-- Not undone: an Inventory slot that named no OEM was withdrawn by the migration and stays withdrawn.
DO $rb$
DECLARE found boolean; r text; t text;
BEGIN
 IF NOT (to_regclass('public.mp_generation_outputs') IS NOT NULL) THEN RAISE NOTICE 'nothing to roll back'; RETURN; END IF;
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
 IF to_regclass('public.mp_camera_design_targets') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215200000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_generation_provider_requests') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215185000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_library_assets') IS NOT NULL THEN RAISE EXCEPTION 'roll back 20261215180000 first' USING ERRCODE='55000'; END IF;
 IF to_regclass('public.mp_composition_camera_evidence') IS NOT NULL THEN
  LOCK TABLE public.mp_composition_camera_evidence IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_composition_camera_evidence)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_composition_camera_evidence; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_customer_room_settings') IS NOT NULL THEN
  LOCK TABLE public.mp_customer_room_settings IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_customer_room_settings)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_customer_room_settings; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_customer_room_settings_history') IS NOT NULL THEN
  LOCK TABLE public.mp_customer_room_settings_history IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_customer_room_settings_history)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_customer_room_settings_history; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF to_regclass('public.mp_generation_oem_backgrounds') IS NOT NULL THEN
  LOCK TABLE public.mp_generation_oem_backgrounds IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_oem_backgrounds)' INTO found;
  IF found THEN RAISE EXCEPTION 'records exist in mp_generation_oem_backgrounds; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_generation_calibrations') AND attname='source_revision' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_generation_calibrations IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_calibrations WHERE source_revision IS NOT NULL OR source_fingerprint IS NOT NULL)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_generation_calibrations; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;
 IF EXISTS(SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass('public.mp_generation_slots') AND attname='oem' AND NOT attisdropped) THEN
  LOCK TABLE public.mp_generation_slots IN ACCESS EXCLUSIVE MODE;
  EXECUTE 'SELECT EXISTS(SELECT 1 FROM public.mp_generation_slots WHERE oem IS NOT NULL)' INTO found;
  IF found THEN RAISE EXCEPTION 'recorded values exist in new columns of mp_generation_slots; rollback refused' USING ERRCODE='55000'; END IF;
 END IF;

 DROP TRIGGER IF EXISTS mp_dealer_media_preferences_guard ON public.mp_dealer_media_preferences;
 DROP TRIGGER IF EXISTS mp_dealer_studio_settings_guard ON public.mp_dealer_studio_settings;
 ALTER TABLE IF EXISTS public.mp_generation_calibrations DROP CONSTRAINT IF EXISTS mp_generation_calibrations_source;
 ALTER TABLE IF EXISTS public.mp_generation_slots DROP CONSTRAINT IF EXISTS mp_generation_slots_oem;
 DROP INDEX IF EXISTS public.mp_generation_slots_cell_oem;
 ALTER TABLE IF EXISTS public.mp_generation_calibrations DROP COLUMN IF EXISTS source_fingerprint, DROP COLUMN IF EXISTS source_revision;
 ALTER TABLE IF EXISTS public.mp_generation_slots DROP COLUMN IF EXISTS oem;
 DROP TABLE IF EXISTS public.mp_composition_camera_evidence,
   public.mp_customer_room_settings,
   public.mp_customer_room_settings_history,
   public.mp_generation_oem_backgrounds;
 DROP FUNCTION IF EXISTS public.mp_admin_camera_evidence();
 DROP FUNCTION IF EXISTS public.mp_admin_review_camera_evidence(text,bigint,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_admin_submit_camera_evidence(text,bigint,text,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_composition_camera_evidence_guard();
 DROP FUNCTION IF EXISTS public.mp_composition_camera_geometry_fingerprint(text);
 DROP FUNCTION IF EXISTS public.mp_customer_room_compositions();
 DROP FUNCTION IF EXISTS public.mp_customer_room_document(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_customer_room_granted(uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_dealer_customer_room(uuid);
 DROP FUNCTION IF EXISTS public.mp_dealer_customer_room_history(uuid,integer);
 DROP FUNCTION IF EXISTS public.mp_dealer_customer_room_save(uuid,bigint,jsonb,text);
 DROP FUNCTION IF EXISTS public.mp_dealer_media_preferences_guard();
 DROP FUNCTION IF EXISTS public.mp_dealer_studio_settings_guard();
 DROP FUNCTION IF EXISTS public.mp_generation_approve_oem_background(text);
 DROP FUNCTION IF EXISTS public.mp_generation_calibration_current(text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_oem_background_current(text,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_record_calibration(text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_record_oem_background(text,text,text,integer,integer,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text,text);
 DROP FUNCTION IF EXISTS public.mp_generation_withdraw_oem_background(text,text);
 IF to_regclass('public.mp_generation_slots') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid=to_regclass('public.mp_generation_slots') AND conname='mp_generation_slots_manifest_revision_destination_backgroun_key') THEN
  ALTER TABLE public.mp_generation_slots ADD CONSTRAINT mp_generation_slots_manifest_revision_destination_backgroun_key UNIQUE (manifest_revision, destination, background_version, composition_code, device_profile);
 END IF;

CREATE OR REPLACE FUNCTION public.mp_composition_camera_fingerprint(p_profile text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('mp-camera-calibration-v1',k.id,k.family,k.wheels,k.revision,
  k.vehicle_yaw_deg,k.camera_height_m,k.lens_mm,k.steering_deg,k.spec_ref)::text,'UTF8')),'hex')
 FROM public.mp_composition_camera_profiles k
 WHERE k.id=p_profile AND k.calibration='calibrated'
$$;

CREATE OR REPLACE FUNCTION public.mp_generation_approve_calibration(p_camera_profile text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; k public.mp_generation_calibrations%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 SELECT * INTO k FROM public.mp_generation_calibrations WHERE camera_profile=p_camera_profile FOR UPDATE;
 IF NOT FOUND OR k.status<>'pending' THEN RETURN false; END IF;
 IF k.recorded_by=v_rev THEN RAISE EXCEPTION 'calibration approval must be independent of its recorder' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_generation_calibrations SET status='approved',approved_by=v_rev WHERE camera_profile=p_camera_profile;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-calibration',v_rev::text,jsonb_build_object('camera',p_camera_profile));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_approve_slot(p_slot uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; s public.mp_generation_slots%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 SELECT * INTO s FROM public.mp_generation_slots WHERE id=p_slot FOR UPDATE;
 IF NOT FOUND OR s.status<>'pending' THEN RETURN false; END IF;
 IF s.registered_by=v_rev THEN RAISE EXCEPTION 'slot approval must be independent of its registrant' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_generation_slots SET status='approved',approved_by=v_rev WHERE id=p_slot;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-slot',v_rev::text,jsonb_build_object('slot',p_slot));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_digest_excluded(p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_sha IS NULL OR EXISTS(SELECT 1 FROM public.mp_generation_excluded_digests d WHERE d.sha256=p_sha) $$;

CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots_core(p_oem text,p_configuration_sha text,p_manifest_revision text)
RETURNS TABLE(slot_id uuid,spec jsonb,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH s AS (
  SELECT x.id,jsonb_build_object('oem',p_oem,'destination',x.destination,'backgroundVersion',x.background_version,'compositionCode',x.composition_code,
   'deviceProfile',x.device_profile,'width',x.width,'height',x.height,'configurationSha',p_configuration_sha,'manifestRevision',x.manifest_revision) AS spec
  FROM public.mp_generation_slots x WHERE x.status='approved' AND x.manifest_revision=p_manifest_revision)
 SELECT s.id,s.spec,CASE public.mp_generation_spec_admissible(s.spec) WHEN 'ok' THEN 'missing-artwork' ELSE public.mp_generation_spec_admissible(s.spec) END
 FROM s
 WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.slot_identity=public.mp_generation_slot_identity(s.spec) AND o.state='approved')
 ORDER BY s.spec->>'destination',s.spec->>'deviceProfile',s.spec->>'compositionCode' $$;

CREATE OR REPLACE FUNCTION public.mp_generation_record_calibration(p_camera_profile text,p_wheels text,p_yaw numeric,p_height numeric,p_lens numeric,p_steering numeric,p_spec_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix m WHERE m.camera_profile=p_camera_profile AND m.wheels=p_wheels) THEN
  RAISE EXCEPTION 'camera profile is not in the composition matrix' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_calibrations(camera_profile,wheels,vehicle_yaw_deg,camera_height_m,lens_mm,steering_deg,spec_ref,recorded_by)
  VALUES(p_camera_profile,p_wheels,p_yaw,p_height,p_lens,p_steering,trim(p_spec_ref),v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'record-calibration',v_owner::text,jsonb_build_object('camera',p_camera_profile,'yaw',p_yaw,'height',p_height,'lens',p_lens,'steering',p_steering,'spec',trim(p_spec_ref)));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_register_slot(p_manifest_revision text,p_destination text,p_background_version text,
 p_composition_code text,p_device_profile text,p_width integer,p_height integer,p_composition_sha text,p_background_sha text,p_evidence_ref text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid; m public.mp_generation_composition_matrix%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles n WHERE n.device_profile=p_device_profile AND n.destination=p_destination
   AND n.width=p_width AND n.height=p_height AND n.manifest_revision=p_manifest_revision) THEN
  RAISE EXCEPTION 'slot is not native geometry of the pinned manifest' USING ERRCODE='22023';
 END IF;
 SELECT * INTO m FROM public.mp_generation_composition_matrix x WHERE x.composition_code=p_composition_code AND x.device_profile=p_device_profile;
 IF NOT FOUND OR m.destination<>p_destination OR m.background_version<>p_background_version THEN
  RAISE EXCEPTION 'slot is not in the approved composition matrix' USING ERRCODE='22023';
 END IF;
 IF p_composition_sha IS DISTINCT FROM m.composition_sha THEN RAISE EXCEPTION 'composition hash does not match the pinned contract' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_calibrations k WHERE k.camera_profile=m.camera_profile AND k.wheels=m.wheels AND k.status='approved') THEN
  RAISE EXCEPTION 'camera profile % is not calibrated',m.camera_profile USING ERRCODE='55000';
 END IF;
 IF p_background_sha IS NULL OR p_background_sha !~ '^[a-f0-9]{64}$' OR public.mp_generation_digest_excluded(p_background_sha) THEN
  RAISE EXCEPTION 'background plate digest missing or excluded' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,registered_by,evidence_ref)
  VALUES(p_manifest_revision,p_destination,p_background_version,p_composition_code,p_device_profile,p_width,p_height,p_composition_sha,p_background_sha,v_owner,p_evidence_ref)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,NULL,'register-slot',v_owner::text,jsonb_build_object('slot',v,'profile',p_device_profile,'composition',p_composition_code,
  'compositionSha',p_composition_sha,'backgroundSha',p_background_sha));
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_slot_for(p_spec jsonb) RETURNS public.mp_generation_slots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.* FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
  AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
  AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int $$;

CREATE OR REPLACE FUNCTION public.mp_generation_spec_admissible(p_spec jsonb) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.mp_generation_slots%ROWTYPE; m public.mp_generation_composition_matrix%ROWTYPE; n public.mp_generation_native_profiles%ROWTYPE;
BEGIN
 IF NOT public.mp_generation_spec_valid(p_spec) THEN RETURN 'invalid-spec'; END IF;
 SELECT * INTO n FROM public.mp_generation_native_profiles x WHERE x.device_profile=p_spec->>'deviceProfile';
 IF NOT FOUND OR n.destination<>p_spec->>'destination' OR n.width<>(p_spec->>'width')::int OR n.height<>(p_spec->>'height')::int
   OR n.manifest_revision<>p_spec->>'manifestRevision' THEN RETURN 'not-native-geometry'; END IF;
 SELECT * INTO m FROM public.mp_generation_composition_matrix x WHERE x.composition_code=p_spec->>'compositionCode' AND x.device_profile=p_spec->>'deviceProfile';
 IF NOT FOUND OR m.destination<>p_spec->>'destination' OR m.background_version<>p_spec->>'backgroundVersion' THEN RETURN 'not-in-composition-matrix'; END IF;
 IF n.destination='inventory' AND NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_facades f WHERE f.oem=p_spec->>'oem' AND f.facade_family=n.facade_family) THEN
  RETURN 'oem-facade-not-assigned';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_calibrations k WHERE k.camera_profile=m.camera_profile AND k.wheels=m.wheels AND k.status='approved') THEN
  RETURN 'camera-not-calibrated';
 END IF;
 s:=public.mp_generation_slot_for(p_spec);
 IF s.id IS NULL THEN RETURN 'slot-not-approved'; END IF;
 IF s.composition_sha<>m.composition_sha THEN RETURN 'composition-hash-mismatch'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence e JOIN public.mp_generation_oem_catalogs c
   ON c.oem=e.oem AND c.model_year=e.model_year AND c.model=e.model AND c.catalog_sha256=e.catalog_sha256 AND c.status='pinned'
   WHERE e.configuration_sha=p_spec->>'configurationSha' AND e.oem=p_spec->>'oem'
     AND NOT public.mp_generation_digest_excluded(e.source_document_sha)) THEN
  RETURN 'configuration-evidence-required';
 END IF;
 IF public.mp_generation_digest_excluded(p_spec->>'configurationSha') OR public.mp_generation_digest_excluded(s.background_sha)
   OR public.mp_generation_digest_excluded(s.composition_sha) THEN RETURN 'excluded-digest'; END IF;
 RETURN 'ok';
END $$;
 IF to_regprocedure('public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text)') IS NOT NULL THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text) FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text) FROM %I',r); END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text) TO authenticated'; END IF;
 END IF;
END
$rb$;

-- PROPOSED ONLY. Exact OEM authority for both MarketPASS and Inventory.
-- No generation, no provider, no artwork, no hosted execution.
-- Initial adoption is permitted only before any active generic slot/job/output.
-- Preserve old withdrawn rows and all evidence; never relabel existing records.
BEGIN;
LOCK TABLE public.mp_generation_control, public.mp_generation_slots, public.mp_generation_jobs, public.mp_generation_outputs, public.mp_generation_oem_backgrounds IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT mode FROM public.mp_generation_control WHERE singleton) IS DISTINCT FROM 'disabled' THEN
  RAISE EXCEPTION 'OEM authority migration requires generation disabled' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_jobs) OR EXISTS(SELECT 1 FROM public.mp_generation_outputs)
 OR EXISTS(SELECT 1 FROM public.mp_generation_slots WHERE oem IS NULL AND status<>'withdrawn') THEN
  RAISE EXCEPTION 'OEM authority migration refuses existing jobs, outputs or active unscoped slots; preserve for independent review' USING ERRCODE='55000';
 END IF;
END $$;
ALTER TABLE public.mp_generation_oem_backgrounds DROP CONSTRAINT IF EXISTS mp_generation_oem_backgrounds_facade_family_check;
ALTER TABLE public.mp_generation_oem_backgrounds ADD CONSTRAINT mp_generation_oem_backgrounds_facade_family_check
 CHECK (facade_family IN ('inventory-oem-classic','inventory-oem-signature','marketpass-oem'));
ALTER TABLE public.mp_generation_slots DROP CONSTRAINT IF EXISTS mp_generation_slots_oem;
ALTER TABLE public.mp_generation_slots ADD CONSTRAINT mp_generation_slots_oem
 CHECK ((oem IS NULL OR oem IN ('infiniti','nissan','hyundai','volkswagen')) AND (oem IS NOT NULL OR status='withdrawn'));

CREATE OR REPLACE FUNCTION public.mp_generation_record_oem_background(p_oem text,p_device_profile text,p_background_version text,
 p_width integer,p_height integer,p_background_sha text,p_evidence_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; n public.mp_generation_native_profiles%ROWTYPE; v_family text; x public.mp_generation_oem_backgrounds%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF p_evidence_ref IS NULL OR length(btrim(p_evidence_ref)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'plate evidence required' USING ERRCODE='22023'; END IF;
 SELECT * INTO n FROM public.mp_generation_native_profiles WHERE device_profile=p_device_profile AND destination IN ('inventory','marketpass');
 IF NOT FOUND THEN RAISE EXCEPTION 'not a native artwork profile' USING ERRCODE='22023'; END IF;
 IF p_oem IS NULL OR p_oem NOT IN ('infiniti','nissan','hyundai','volkswagen') THEN RAISE EXCEPTION 'unsupported OEM' USING ERRCODE='22023'; END IF;
 v_family:=CASE WHEN n.destination='marketpass' THEN 'marketpass-oem' ELSE n.facade_family END;
 IF n.destination='inventory' AND NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_facades f WHERE f.oem=p_oem AND f.facade_family=n.facade_family) THEN
  RAISE EXCEPTION 'OEM % is not assigned the % facade family',p_oem,n.facade_family USING ERRCODE='22023';
 END IF;
 IF p_width IS DISTINCT FROM n.width OR p_height IS DISTINCT FROM n.height THEN
  RAISE EXCEPTION 'plate is not native: % needs exactly %x%',n.device_profile,n.width,n.height USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix m WHERE m.device_profile=p_device_profile AND m.background_version=p_background_version) THEN
  RAISE EXCEPTION 'background version is not in the composition matrix for this profile' USING ERRCODE='22023';
 END IF;
 IF p_background_sha IS NULL OR p_background_sha !~ '^[a-f0-9]{64}$' OR public.mp_generation_digest_excluded(p_background_sha) THEN
  RAISE EXCEPTION 'background plate digest missing or excluded' USING ERRCODE='22023';
 END IF;
 SELECT * INTO x FROM public.mp_generation_oem_backgrounds b WHERE b.background_sha=p_background_sha;
 IF FOUND THEN
  RAISE EXCEPTION 'plate digest is already recorded (% %, %): a plate is never reused or substituted',x.oem,x.device_profile,x.status USING ERRCODE='23505';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_oem_backgrounds b WHERE b.oem=p_oem AND b.device_profile=p_device_profile
   AND b.background_version=p_background_version AND b.status<>'withdrawn') THEN
  RAISE EXCEPTION 'a live % plate already exists for this profile and version; withdraw it first',p_oem USING ERRCODE='23505';
 END IF;
 INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,recorded_by)
  VALUES(p_oem,p_device_profile,v_family,p_background_version,p_width,p_height,p_background_sha,btrim(p_evidence_ref),v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'record-oem-background',v_owner::text,jsonb_build_object('oem',p_oem,'profile',p_device_profile,
  'facade',v_family,'backgroundVersion',p_background_version,'season','master','width',p_width,'height',p_height,
  'backgroundSha',p_background_sha,'evidence',btrim(p_evidence_ref)));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_oem_background_current(p_oem text,p_device_profile text,p_background_version text,p_background_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles n
  JOIN public.mp_generation_oem_backgrounds b ON b.oem=p_oem AND b.device_profile=n.device_profile
   AND b.background_version=p_background_version AND b.width=n.width AND b.height=n.height
  WHERE n.device_profile=p_device_profile AND b.status='approved' AND b.season='master'
   AND b.background_sha=p_background_sha AND NOT public.mp_generation_digest_excluded(b.background_sha)
   AND EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix m WHERE m.device_profile=n.device_profile AND m.destination=n.destination AND m.background_version=p_background_version)
   AND ((n.destination='marketpass' AND b.facade_family='marketpass-oem')
     OR (n.destination='inventory' AND b.facade_family=n.facade_family AND EXISTS(
       SELECT 1 FROM public.mp_generation_oem_facades f WHERE f.oem=p_oem AND f.facade_family=n.facade_family)))) $$;

CREATE OR REPLACE FUNCTION public.mp_generation_register_slot(p_manifest_revision text,p_destination text,p_background_version text,
 p_composition_code text,p_device_profile text,p_width integer,p_height integer,p_composition_sha text,p_background_sha text,p_evidence_ref text,p_oem text) RETURNS uuid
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
 IF NOT public.mp_generation_calibration_current(m.camera_profile,m.wheels) THEN
  RAISE EXCEPTION 'camera profile % is not calibrated from the current Super Admin geometry',m.camera_profile USING ERRCODE='55000';
 END IF;
 IF p_background_sha IS NULL OR p_background_sha !~ '^[a-f0-9]{64}$' OR public.mp_generation_digest_excluded(p_background_sha) THEN
  RAISE EXCEPTION 'background plate digest missing or excluded' USING ERRCODE='22023';
 END IF;
 IF p_oem IS NULL OR p_oem NOT IN ('infiniti','nissan','hyundai','volkswagen') THEN
  RAISE EXCEPTION 'every artwork slot must name its supported OEM' USING ERRCODE='22023';
 END IF;
 IF NOT public.mp_generation_oem_background_current(p_oem,p_device_profile,p_background_version,p_background_sha) THEN
  RAISE EXCEPTION 'no approved % plate of this profile and version has this digest',p_oem USING ERRCODE='55000';
 END IF;
 INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,registered_by,evidence_ref,oem)
  VALUES(p_manifest_revision,p_destination,p_background_version,p_composition_code,p_device_profile,p_width,p_height,p_composition_sha,p_background_sha,v_owner,p_evidence_ref,p_oem)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,NULL,'register-slot',v_owner::text,jsonb_build_object('slot',v,'profile',p_device_profile,'composition',p_composition_code,
  'compositionSha',p_composition_sha,'backgroundSha',p_background_sha,'oem',p_oem));
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_approve_slot(p_slot uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; s public.mp_generation_slots%ROWTYPE; m public.mp_generation_composition_matrix%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 SELECT * INTO s FROM public.mp_generation_slots WHERE id=p_slot FOR UPDATE;
 IF NOT FOUND OR s.status<>'pending' THEN RETURN false; END IF;
 IF s.registered_by=v_rev THEN RAISE EXCEPTION 'slot approval must be independent of its registrant' USING ERRCODE='42501'; END IF;
 SELECT * INTO m FROM public.mp_generation_composition_matrix x WHERE x.composition_code=s.composition_code AND x.device_profile=s.device_profile;
 IF NOT public.mp_generation_calibration_current(m.camera_profile,m.wheels) THEN
  RAISE EXCEPTION 'camera profile % is not calibrated from the current Super Admin geometry',m.camera_profile USING ERRCODE='55000';
 END IF;
 IF NOT public.mp_generation_oem_background_current(s.oem,s.device_profile,s.background_version,s.background_sha) THEN
  RAISE EXCEPTION 'the slot''s OEM plate is no longer approved' USING ERRCODE='55000';
 END IF;
 UPDATE public.mp_generation_slots SET status='approved',approved_by=v_rev WHERE id=p_slot;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-slot',v_rev::text,jsonb_build_object('slot',p_slot));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_slot_for(p_spec jsonb) RETURNS public.mp_generation_slots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.* FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
  AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
  AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int
  AND s.oem=p_spec->>'oem' $$;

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
 IF NOT public.mp_generation_calibration_current(m.camera_profile,m.wheels) THEN RETURN 'camera-calibration-stale'; END IF;
 s:=public.mp_generation_slot_for(p_spec);
 IF s.id IS NULL THEN RETURN 'slot-not-approved'; END IF;
 IF s.composition_sha<>m.composition_sha THEN RETURN 'composition-hash-mismatch'; END IF;
 IF NOT public.mp_generation_oem_background_current(p_spec->>'oem',s.device_profile,s.background_version,s.background_sha) THEN
  RETURN 'oem-background-not-approved';
 END IF;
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

CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots_core(p_oem text,p_configuration_sha text,p_manifest_revision text)
RETURNS TABLE(slot_id uuid,spec jsonb,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH s AS (
  SELECT x.id,jsonb_build_object('oem',p_oem,'destination',x.destination,'backgroundVersion',x.background_version,'compositionCode',x.composition_code,
   'deviceProfile',x.device_profile,'width',x.width,'height',x.height,'configurationSha',p_configuration_sha,'manifestRevision',x.manifest_revision) AS spec
  FROM public.mp_generation_slots x WHERE x.status='approved' AND x.manifest_revision=p_manifest_revision
   AND x.oem=p_oem)
 SELECT s.id,s.spec,CASE public.mp_generation_spec_admissible(s.spec) WHEN 'ok' THEN 'missing-artwork' ELSE public.mp_generation_spec_admissible(s.spec) END
 FROM s
 WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.slot_identity=public.mp_generation_slot_identity(s.spec) AND o.state='approved')
 ORDER BY s.spec->>'destination',s.spec->>'deviceProfile',s.spec->>'compositionCode' $$;
-- Existing ten-argument wrapper passes NULL and now refuses both destinations.
-- CREATE OR REPLACE retains original RPC privileges; no new grants.
COMMIT;

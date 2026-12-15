-- Candidate-only, no hosted apply. Closes four open items of the 2026-12-14
-- combined candidate (FINAL-INTEGRATION-HOLD-20261214.md) on top of the
-- approved-composition program (20261211105500..20261212213000) and the
-- generation lifecycle (20261214100000, 20261214110000):
--  1. dealer preference SQL guard: the clean-start holds the Image Studio
--     applies in the browser (studioDocument.ts cleanStartPreferenceIssue) are
--     enforced by the database on every write path, compared with the stored
--     row, so historical settings are preserved and never rewritten;
--  2. unified camera authority: a generation calibration is a copy of the
--     Super Admin camera profile (mp_composition_camera_profiles), pinned to
--     its revision and fingerprint; a later geometry change makes it stale;
--  3. OEM-specific background authority: every Inventory slot names its OEM
--     and an independently approved plate of that OEM's facade family;
--  4. independent Customer Room settings: their own row, revision, history
--     and save, held until a Customer Room native composition is approved.
-- Generation stays DISABLED and mock-only. Nothing here approves artwork,
-- enables a composition, records a measurement or calls a provider.
BEGIN;

------------------------------------------------------------------------------
-- 1. Dealer preference guard (database authority for the clean-start holds)
------------------------------------------------------------------------------
-- Customer Room artwork is configured only through its own settings (section
-- 4); the shared studio can keep a channel it already had, never add one.
CREATE OR REPLACE FUNCTION public.mp_dealer_studio_settings_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE o public.mp_dealer_studio_settings; o_ch text[]:=ARRAY[]::text[]; o_ov jsonb:='[]'::jsonb; o_mp text; e jsonb;
BEGIN
 -- The save RPC upserts: on the INSERT arm the row it will update is the prior state.
 IF TG_OP='UPDATE' THEN o:=OLD;
 ELSE SELECT * INTO o FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=NEW.tenant_id AND x.store_id=NEW.store_id; END IF;
 IF o.tenant_id IS NOT NULL THEN o_ch:=coalesce(o.channels,ARRAY[]::text[]); o_ov:=coalesce(o.vin_overrides,'[]'::jsonb); o_mp:=o.marketpass_composition; END IF;
 IF 'customer-room'=ANY(NEW.channels) AND NOT 'customer-room'=ANY(o_ch) THEN
  PERFORM public.mp_dealer_studio_refuse('channels','Customer Room artwork is held until its separate native compositions are approved.');
 END IF;
 FOR e IN SELECT x FROM jsonb_array_elements(NEW.vin_overrides) x LOOP
  IF e->>'channel'='customer-room' AND e->>'choice'='artwork' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(o_ov) s
    WHERE s->>'stayId'=e->>'stayId' AND s->>'vin'=e->>'vin' AND s->>'channel'=e->>'channel' AND s->>'choice'=e->>'choice'
     AND s->'renditionId'=e->'renditionId') THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','Customer Room artwork is held until its separate native compositions are approved.');
  END IF;
 END LOOP;
 IF NEW.marketpass_composition IS NOT NULL AND NOT 'marketpass'=ANY(NEW.channels)
  AND (NEW.marketpass_composition IS DISTINCT FROM o_mp OR 'marketpass'=ANY(o_ch)) THEN
  PERFORM public.mp_dealer_studio_refuse('compositions.marketpass','Choose the MarketPASS channel before selecting a MarketPASS composition. Customer Room is not a substitute.');
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_dealer_studio_settings_guard ON public.mp_dealer_studio_settings;
CREATE TRIGGER mp_dealer_studio_settings_guard BEFORE INSERT OR UPDATE ON public.mp_dealer_studio_settings
 FOR EACH ROW EXECUTE FUNCTION public.mp_dealer_studio_settings_guard();

-- The new artwork program allows actual VIN photography only for used and CPO
-- vehicles: a change TO representative or intelligent is refused; a stored
-- value is kept as it is for review.
CREATE OR REPLACE FUNCTION public.mp_dealer_media_preferences_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE o public.mp_dealer_media_preferences; u boolean; c boolean;
BEGIN
 IF TG_OP='UPDATE' THEN o:=OLD;
 ELSE SELECT * INTO o FROM public.mp_dealer_media_preferences x WHERE x.tenant_id=NEW.tenant_id AND x.store_id=NEW.store_id; END IF;
 u:=NEW.used_mode IN ('representative','intelligent') AND NEW.used_mode IS DISTINCT FROM o.used_mode;
 c:=NEW.cpo_mode IN ('representative','intelligent') AND NEW.cpo_mode IS DISTINCT FROM o.cpo_mode;
 IF u OR c THEN
  PERFORM public.mp_dealer_studio_refuse(CASE WHEN u THEN 'usedMode' ELSE 'cpoMode' END,'The new artwork program permits actual VIN photography only for used and CPO vehicles.');
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_dealer_media_preferences_guard ON public.mp_dealer_media_preferences;
CREATE TRIGGER mp_dealer_media_preferences_guard BEFORE INSERT OR UPDATE ON public.mp_dealer_media_preferences
 FOR EACH ROW EXECUTE FUNCTION public.mp_dealer_media_preferences_guard();

------------------------------------------------------------------------------
-- 2. Unified camera authority
------------------------------------------------------------------------------
ALTER TABLE public.mp_generation_calibrations ADD COLUMN IF NOT EXISTS source_revision bigint;
ALTER TABLE public.mp_generation_calibrations ADD COLUMN IF NOT EXISTS source_fingerprint text;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_generation_calibrations'::regclass AND conname='mp_generation_calibrations_source') THEN
  -- A calibration recorded before this migration has no source: it can never be
  -- current, and a new recording replaces it.
  ALTER TABLE public.mp_generation_calibrations ADD CONSTRAINT mp_generation_calibrations_source CHECK (
   (source_revision IS NULL AND source_fingerprint IS NULL) OR (source_revision>=1 AND source_fingerprint ~ '^[a-f0-9]{64}$'));
 END IF;
END $$;

-- Current = approved, copied from the Super Admin profile, and that profile's
-- fingerprint is still the one it was copied at.
CREATE OR REPLACE FUNCTION public.mp_generation_calibration_current(p_camera_profile text,p_wheels text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_generation_calibrations k JOIN public.mp_composition_camera_profiles p ON p.id=k.camera_profile
  WHERE k.camera_profile=p_camera_profile AND k.wheels=p_wheels AND k.status='approved' AND p.wheels=k.wheels
   AND k.source_fingerprint IS NOT NULL AND k.source_fingerprint=public.mp_composition_camera_fingerprint(p_camera_profile)) $$;

-- The numeric path is closed: numbers come only from the Super Admin profile.
CREATE OR REPLACE FUNCTION public.mp_generation_record_calibration(p_camera_profile text,p_wheels text,p_yaw numeric,p_height numeric,p_lens numeric,p_steering numeric,p_spec_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_generation_require_enabled();
 PERFORM public.mp_generation_require_owner();
 RAISE EXCEPTION 'calibration is copied from the Super Admin camera profile; record it by profile and fingerprint' USING ERRCODE='22023';
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_record_calibration(p_camera_profile text,p_source_fingerprint text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; p public.mp_composition_camera_profiles%ROWTYPE; fp text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 SELECT * INTO p FROM public.mp_composition_camera_profiles WHERE id=p_camera_profile FOR SHARE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix m WHERE m.camera_profile=p_camera_profile AND m.wheels=p.wheels) THEN
  RAISE EXCEPTION 'camera profile is not in the composition matrix' USING ERRCODE='22023';
 END IF;
 IF p.calibration<>'calibrated' THEN RAISE EXCEPTION 'the Super Admin has not calibrated camera profile %',p_camera_profile USING ERRCODE='55000'; END IF;
 fp:=public.mp_composition_camera_fingerprint(p_camera_profile);
 IF p_source_fingerprint IS DISTINCT FROM fp THEN
  RAISE EXCEPTION 'stale camera fingerprint: the Super Admin geometry changed; reload it' USING ERRCODE='40001';
 END IF;
 INSERT INTO public.mp_generation_calibrations AS k(camera_profile,wheels,vehicle_yaw_deg,camera_height_m,lens_mm,steering_deg,spec_ref,status,recorded_by,approved_by,source_revision,source_fingerprint)
  VALUES(p.id,p.wheels,p.vehicle_yaw_deg,p.camera_height_m,p.lens_mm,p.steering_deg,p.spec_ref,'pending',v_owner,NULL,p.revision,fp)
  ON CONFLICT (camera_profile) DO UPDATE SET wheels=EXCLUDED.wheels,vehicle_yaw_deg=EXCLUDED.vehicle_yaw_deg,camera_height_m=EXCLUDED.camera_height_m,
   lens_mm=EXCLUDED.lens_mm,steering_deg=EXCLUDED.steering_deg,spec_ref=EXCLUDED.spec_ref,status='pending',recorded_by=EXCLUDED.recorded_by,approved_by=NULL,
   source_revision=EXCLUDED.source_revision,source_fingerprint=EXCLUDED.source_fingerprint;
 PERFORM public.mp_generation_audit(NULL,NULL,'record-calibration',v_owner::text,jsonb_build_object('camera',p.id,'sourceRevision',p.revision,'sourceFingerprint',fp));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_approve_calibration(p_camera_profile text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; k public.mp_generation_calibrations%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 PERFORM 1 FROM public.mp_composition_camera_profiles WHERE id=p_camera_profile FOR SHARE;
 SELECT * INTO k FROM public.mp_generation_calibrations WHERE camera_profile=p_camera_profile FOR UPDATE;
 IF NOT FOUND OR k.status<>'pending' THEN RETURN false; END IF;
 IF k.recorded_by=v_rev THEN RAISE EXCEPTION 'calibration approval must be independent of its recorder' USING ERRCODE='42501'; END IF;
 IF k.source_fingerprint IS NULL OR k.source_fingerprint IS DISTINCT FROM public.mp_composition_camera_fingerprint(p_camera_profile) THEN
  RAISE EXCEPTION 'stale camera fingerprint: the Super Admin geometry changed after it was recorded' USING ERRCODE='40001';
 END IF;
 UPDATE public.mp_generation_calibrations SET status='approved',approved_by=v_rev WHERE camera_profile=p_camera_profile;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-calibration',v_rev::text,jsonb_build_object('camera',p_camera_profile,'sourceFingerprint',k.source_fingerprint));
 RETURN true;
END $$;

------------------------------------------------------------------------------
-- 3. OEM-specific background authority
------------------------------------------------------------------------------
-- One plate per OEM, facade family and background version, recorded by an
-- owner and approved by a different reviewer. Ships empty: no plate is invented.
CREATE TABLE IF NOT EXISTS public.mp_generation_oem_backgrounds (
 oem text NOT NULL CHECK (oem IN ('infiniti','nissan','hyundai','volkswagen')),
 facade_family text NOT NULL CHECK (facade_family IN ('inventory-oem-classic','inventory-oem-signature')),
 background_version text NOT NULL CHECK (background_version ~ '^[a-z0-9-]{1,64}$'),
 background_sha text NOT NULL CHECK (background_sha ~ '^[a-f0-9]{64}$'),
 evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 3 AND 256),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','withdrawn')),
 recorded_by uuid NOT NULL, approved_by uuid,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (oem,facade_family,background_version),
 UNIQUE (background_sha),
 CHECK ((status='approved')=(approved_by IS NOT NULL) OR status='withdrawn'),
 CHECK (approved_by IS NULL OR approved_by<>recorded_by)
);

ALTER TABLE public.mp_generation_slots ADD COLUMN IF NOT EXISTS oem text;
DO $$ BEGIN
 -- A pre-existing Inventory slot names no OEM; it is withdrawn, never re-pointed.
 UPDATE public.mp_generation_slots SET status='withdrawn' WHERE destination='inventory' AND oem IS NULL AND status<>'withdrawn';
 IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_generation_slots'::regclass AND conname='mp_generation_slots_oem') THEN
  ALTER TABLE public.mp_generation_slots ADD CONSTRAINT mp_generation_slots_oem CHECK (
   (oem IS NULL OR oem IN ('infiniti','nissan','hyundai','volkswagen'))
   AND (destination='inventory' OR oem IS NULL)
   AND (destination<>'inventory' OR oem IS NOT NULL OR status='withdrawn'));
 END IF;
 IF EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.mp_generation_slots'::regclass AND conname='mp_generation_slots_manifest_revision_destination_backgroun_key') THEN
  ALTER TABLE public.mp_generation_slots DROP CONSTRAINT mp_generation_slots_manifest_revision_destination_backgroun_key;
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS mp_generation_slots_cell_oem ON public.mp_generation_slots
 (manifest_revision,destination,background_version,composition_code,device_profile,coalesce(oem,''));

CREATE OR REPLACE FUNCTION public.mp_generation_record_oem_background(p_oem text,p_facade text,p_background_version text,p_background_sha text,p_evidence_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_facades f WHERE f.oem=p_oem AND f.facade_family=p_facade) THEN
  RAISE EXCEPTION 'OEM % is not assigned the % facade family',p_oem,p_facade USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING (device_profile)
   WHERE m.destination='inventory' AND n.facade_family=p_facade AND m.background_version=p_background_version) THEN
  RAISE EXCEPTION 'background version is not in the Inventory composition matrix' USING ERRCODE='22023';
 END IF;
 IF p_background_sha IS NULL OR p_background_sha !~ '^[a-f0-9]{64}$' OR public.mp_generation_digest_excluded(p_background_sha) THEN
  RAISE EXCEPTION 'background plate digest missing or excluded' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_oem_backgrounds(oem,facade_family,background_version,background_sha,evidence_ref,recorded_by)
  VALUES(p_oem,p_facade,p_background_version,p_background_sha,btrim(p_evidence_ref),v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'record-oem-background',v_owner::text,jsonb_build_object('oem',p_oem,'facade',p_facade,
  'backgroundVersion',p_background_version,'backgroundSha',p_background_sha,'evidence',btrim(p_evidence_ref)));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_approve_oem_background(p_oem text,p_facade text,p_background_version text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; b public.mp_generation_oem_backgrounds%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 SELECT * INTO b FROM public.mp_generation_oem_backgrounds WHERE oem=p_oem AND facade_family=p_facade AND background_version=p_background_version FOR UPDATE;
 IF NOT FOUND OR b.status<>'pending' THEN RETURN false; END IF;
 IF b.recorded_by=v_rev THEN RAISE EXCEPTION 'background approval must be independent of its recorder' USING ERRCODE='42501'; END IF;
 UPDATE public.mp_generation_oem_backgrounds SET status='approved',approved_by=v_rev WHERE oem=p_oem AND facade_family=p_facade AND background_version=p_background_version;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-oem-background',v_rev::text,jsonb_build_object('oem',p_oem,'facade',p_facade,'backgroundVersion',p_background_version));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_withdraw_oem_background(p_oem text,p_facade text,p_background_version text,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT (EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) OR EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v)) THEN
  RAISE EXCEPTION 'owner or reviewer required' USING ERRCODE='42501';
 END IF;
 IF p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_oem_backgrounds SET status='withdrawn' WHERE oem=p_oem AND facade_family=p_facade AND background_version=p_background_version AND status<>'withdrawn';
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.mp_generation_audit(NULL,NULL,'withdraw-oem-background',v::text,jsonb_build_object('oem',p_oem,'facade',p_facade,'backgroundVersion',p_background_version,'reason',btrim(p_reason)));
 RETURN true;
END $$;

-- The Inventory plate a slot may use: the OEM's assigned facade family, the
-- profile's family, and an approved plate with exactly this digest.
CREATE OR REPLACE FUNCTION public.mp_generation_oem_background_current(p_oem text,p_device_profile text,p_background_version text,p_background_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles n
  JOIN public.mp_generation_oem_facades f ON f.oem=p_oem AND f.facade_family=n.facade_family
  JOIN public.mp_generation_oem_backgrounds b ON b.oem=p_oem AND b.facade_family=n.facade_family AND b.background_version=p_background_version
  WHERE n.device_profile=p_device_profile AND n.destination='inventory' AND b.status='approved' AND b.background_sha=p_background_sha
   AND NOT public.mp_generation_digest_excluded(b.background_sha)) $$;

-- The 10-argument registration stays for MarketPASS (no OEM); Inventory must
-- name its OEM.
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
 IF p_destination='inventory' THEN
  IF p_oem IS NULL THEN RAISE EXCEPTION 'an Inventory slot must name its OEM' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_generation_oem_background_current(p_oem,p_device_profile,p_background_version,p_background_sha) THEN
   RAISE EXCEPTION 'no approved % plate of this facade family and version has this digest',p_oem USING ERRCODE='55000';
  END IF;
 ELSIF p_oem IS NOT NULL THEN
  RAISE EXCEPTION 'a MarketPASS slot is not OEM-specific' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,registered_by,evidence_ref,oem)
  VALUES(p_manifest_revision,p_destination,p_background_version,p_composition_code,p_device_profile,p_width,p_height,p_composition_sha,p_background_sha,v_owner,p_evidence_ref,p_oem)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,NULL,'register-slot',v_owner::text,jsonb_build_object('slot',v,'profile',p_device_profile,'composition',p_composition_code,
  'compositionSha',p_composition_sha,'backgroundSha',p_background_sha,'oem',p_oem));
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_register_slot(p_manifest_revision text,p_destination text,p_background_version text,
 p_composition_code text,p_device_profile text,p_width integer,p_height integer,p_composition_sha text,p_background_sha text,p_evidence_ref text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.mp_generation_register_slot(p_manifest_revision,p_destination,p_background_version,p_composition_code,p_device_profile,
  p_width,p_height,p_composition_sha,p_background_sha,p_evidence_ref,NULL::text) $$;

-- Approving a slot re-checks the plate and camera at that moment.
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
 IF s.destination='inventory' AND NOT public.mp_generation_oem_background_current(s.oem,s.device_profile,s.background_version,s.background_sha) THEN
  RAISE EXCEPTION 'the slot''s OEM plate is no longer approved' USING ERRCODE='55000';
 END IF;
 UPDATE public.mp_generation_slots SET status='approved',approved_by=v_rev WHERE id=p_slot;
 PERFORM public.mp_generation_audit(NULL,NULL,'approve-slot',v_rev::text,jsonb_build_object('slot',p_slot));
 RETURN true;
END $$;

-- The approved slot a spec names: an Inventory slot of exactly the spec's OEM.
CREATE OR REPLACE FUNCTION public.mp_generation_slot_for(p_spec jsonb) RETURNS public.mp_generation_slots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.* FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
  AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
  AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int
  AND s.oem IS NOT DISTINCT FROM CASE WHEN s.destination='inventory' THEN p_spec->>'oem' END $$;

-- Every admission check, in order; re-run at enqueue, lease, dispatch,
-- completion and review. Adds the camera's currency against the Super Admin
-- profile and the Inventory plate's OEM approval.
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
 IF n.destination='inventory' AND NOT public.mp_generation_oem_background_current(p_spec->>'oem',s.device_profile,s.background_version,s.background_sha) THEN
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

-- Missing-slot planning lists only this OEM's Inventory slots.
CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots_core(p_oem text,p_configuration_sha text,p_manifest_revision text)
RETURNS TABLE(slot_id uuid,spec jsonb,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH s AS (
  SELECT x.id,jsonb_build_object('oem',p_oem,'destination',x.destination,'backgroundVersion',x.background_version,'compositionCode',x.composition_code,
   'deviceProfile',x.device_profile,'width',x.width,'height',x.height,'configurationSha',p_configuration_sha,'manifestRevision',x.manifest_revision) AS spec
  FROM public.mp_generation_slots x WHERE x.status='approved' AND x.manifest_revision=p_manifest_revision
   AND (x.destination<>'inventory' OR x.oem=p_oem))
 SELECT s.id,s.spec,CASE public.mp_generation_spec_admissible(s.spec) WHEN 'ok' THEN 'missing-artwork' ELSE public.mp_generation_spec_admissible(s.spec) END
 FROM s
 WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.slot_identity=public.mp_generation_slot_identity(s.spec) AND o.state='approved')
 ORDER BY s.spec->>'destination',s.spec->>'deviceProfile',s.spec->>'compositionCode' $$;

------------------------------------------------------------------------------
-- 4. Independent Customer Room settings
------------------------------------------------------------------------------
-- Customer Room is its own surface with its own native compositions (cr-*
-- profiles), none of which is approved. Its settings are a separate row with
-- their own revision and append-only history; MarketPASS and retail settings
-- never stand in for them. Until a Customer Room composition is approved and
-- enabled, the only accepted choice is the vehicle's original photography.
CREATE TABLE IF NOT EXISTS public.mp_customer_room_settings (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 revision bigint NOT NULL CHECK (revision>=1),
 imagery text NOT NULL DEFAULT 'original' CHECK (imagery IN ('original','artwork')),
 composition text CHECK (composition IS NULL OR composition ~ '^CR-[0-9]{2}$'),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,store_id),
 CHECK ((imagery='artwork')=(composition IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS public.mp_customer_room_settings_history (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 revision bigint NOT NULL CHECK (revision>=1),
 actor_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 256),
 document jsonb NOT NULL CHECK (jsonb_typeof(document)='object'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (tenant_id,store_id,revision)
);
DROP TRIGGER IF EXISTS mp_customer_room_settings_history_append_only ON public.mp_customer_room_settings_history;
CREATE TRIGGER mp_customer_room_settings_history_append_only BEFORE UPDATE OR DELETE ON public.mp_customer_room_settings_history
 FOR EACH ROW EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_customer_room_settings_history_no_truncate ON public.mp_customer_room_settings_history;
CREATE TRIGGER mp_customer_room_settings_history_no_truncate BEFORE TRUNCATE ON public.mp_customer_room_settings_history
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- Approved, enabled Customer Room compositions. None exists in this program:
-- the approved-composition codes are MP-0n and RI-0n only.
CREATE OR REPLACE FUNCTION public.mp_customer_room_compositions() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(array_agg(c.code ORDER BY c.code),ARRAY[]::text[]) FROM public.mp_approved_compositions c
 WHERE c.code ~ '^CR-[0-9]{2}$' AND c.enabled $$;

CREATE OR REPLACE FUNCTION public.mp_customer_room_document(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT jsonb_build_object('imagery',s.imagery,'composition',s.composition) FROM public.mp_customer_room_settings s
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store),'{"imagery":"original","composition":null}'::jsonb) $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_customer_room(p_store uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a record; cr text[];
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 cr:=public.mp_customer_room_compositions();
 RETURN jsonb_build_object('access',a.access,'document',public.mp_customer_room_document(a.tenant_id,p_store),
  'revision',coalesce((SELECT s.revision FROM public.mp_customer_room_settings s WHERE s.tenant_id=a.tenant_id AND s.store_id=p_store),0)::text,
  'compositions',to_jsonb(cr),
  'held',cardinality(cr)=0,
  'holdReason',CASE WHEN cardinality(cr)=0 THEN 'Customer Room artwork is held until its separate native compositions are approved.' END);
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_customer_room_save(p_store uuid,p_expected bigint,p_document jsonb,p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text:=public.mp_admin_check_reason(p_reason); a record; o public.mp_customer_room_settings%ROWTYPE;
 have boolean; img text; comp text; n bigint;
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL OR a.access IS DISTINCT FROM 'edit' THEN RAISE EXCEPTION 'not authorized: only a dealer administrator of this rooftop can save' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_expected<0 THEN PERFORM public.mp_dealer_studio_invalid('expectedRevision'); END IF;
 IF p_document IS NULL OR jsonb_typeof(p_document)<>'object'
  OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_document) x) IS DISTINCT FROM ARRAY['composition','imagery']
  OR (p_document->>'imagery' IN ('original','artwork')) IS NOT TRUE
  OR NOT (jsonb_typeof(p_document->'composition')='null' OR (jsonb_typeof(p_document->'composition')='string' AND p_document->>'composition' ~ '^CR-[0-9]{2}$'))
  OR ((p_document->>'imagery')='artwork')<>(jsonb_typeof(p_document->'composition')='string') THEN
  PERFORM public.mp_dealer_studio_invalid('customerRoom');
 END IF;
 img:=p_document->>'imagery'; comp:=p_document->>'composition';
 PERFORM 1 FROM public.mp_approved_compositions FOR SHARE;
 SELECT * INTO o FROM public.mp_customer_room_settings s WHERE s.tenant_id=a.tenant_id AND s.store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF (have AND o.revision<>p_expected) OR (NOT have AND p_expected<>0) THEN
  RAISE EXCEPTION 'stale revision: these settings were saved elsewhere' USING ERRCODE='40001';
 END IF;
 IF img='artwork' AND NOT comp=ANY(public.mp_customer_room_compositions()) THEN
  PERFORM public.mp_dealer_studio_refuse('customerRoom.composition','Customer Room artwork is held until its separate native compositions are approved.');
 END IF;
 IF have AND o.imagery=img AND o.composition IS NOT DISTINCT FROM comp THEN
  RETURN jsonb_build_object('changed',false,'revision',o.revision::text);
 END IF;
 n:=CASE WHEN have THEN o.revision+1 ELSE 1 END;
 INSERT INTO public.mp_customer_room_settings AS s(tenant_id,store_id,revision,imagery,composition,updated_by)
  VALUES(a.tenant_id,p_store,n,img,comp,v_actor)
  ON CONFLICT (tenant_id,store_id) DO UPDATE SET revision=EXCLUDED.revision,imagery=EXCLUDED.imagery,composition=EXCLUDED.composition,
   updated_by=EXCLUDED.updated_by,updated_at=clock_timestamp();
 INSERT INTO public.mp_customer_room_settings_history(tenant_id,store_id,revision,actor_id,reason,document)
  VALUES(a.tenant_id,p_store,n,v_actor,v_reason,jsonb_build_object('imagery',img,'composition',comp));
 RETURN jsonb_build_object('changed',true,'revision',n::text);
END $$;

------------------------------------------------------------------------------
-- Privileges
------------------------------------------------------------------------------
ALTER TABLE public.mp_generation_oem_backgrounds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_customer_room_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_customer_room_settings_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_oem_backgrounds,public.mp_customer_room_settings,public.mp_customer_room_settings_history
 FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_dealer_studio_settings_guard(),public.mp_dealer_media_preferences_guard(),
 public.mp_generation_calibration_current(text,text),
 public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text),public.mp_generation_record_calibration(text,text),
 public.mp_generation_approve_calibration(text),
 public.mp_generation_record_oem_background(text,text,text,text,text),public.mp_generation_approve_oem_background(text,text,text),
 public.mp_generation_withdraw_oem_background(text,text,text,text),public.mp_generation_oem_background_current(text,text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text),
 public.mp_generation_approve_slot(uuid),public.mp_generation_slot_for(jsonb),public.mp_generation_spec_admissible(jsonb),
 public.mp_generation_missing_slots_core(text,text,text),
 public.mp_customer_room_compositions(),public.mp_customer_room_document(uuid,uuid),
 public.mp_dealer_customer_room(uuid),public.mp_dealer_customer_room_save(uuid,bigint,jsonb,text)
 FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION
 public.mp_generation_record_calibration(text,text),public.mp_generation_approve_calibration(text),
 public.mp_generation_record_oem_background(text,text,text,text,text),public.mp_generation_approve_oem_background(text,text,text),
 public.mp_generation_withdraw_oem_background(text,text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text),
 public.mp_generation_approve_slot(uuid),
 public.mp_dealer_customer_room(uuid),public.mp_dealer_customer_room_save(uuid,bigint,jsonb,text)
 TO authenticated;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_oem_backgrounds,public.mp_customer_room_settings,public.mp_customer_room_settings_history FROM sandbox_exec';
END IF; END $$;
COMMIT;

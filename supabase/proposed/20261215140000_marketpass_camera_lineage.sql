-- PROPOSED ONLY; apply after proposed OEM authority. No live provider or hosted execution.
BEGIN;
LOCK TABLE public.mp_generation_control, public.mp_generation_slots, public.mp_generation_jobs, public.mp_generation_outputs IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
 IF (SELECT mode FROM public.mp_generation_control WHERE singleton) IS DISTINCT FROM 'disabled'
 OR EXISTS(SELECT 1 FROM public.mp_generation_slots WHERE status<>'withdrawn')
 OR EXISTS(SELECT 1 FROM public.mp_generation_jobs) OR EXISTS(SELECT 1 FROM public.mp_generation_outputs) THEN
  RAISE EXCEPTION 'camera lineage adoption requires disabled generation and no active slots, jobs or outputs; preserve all existing evidence' USING ERRCODE='55000';
 END IF;
END $$;
ALTER TABLE public.mp_generation_slots ADD COLUMN IF NOT EXISTS camera_pin jsonb;
ALTER TABLE public.mp_generation_jobs ADD COLUMN IF NOT EXISTS camera_pin jsonb;
ALTER TABLE public.mp_generation_outputs ADD COLUMN IF NOT EXISTS camera_pin jsonb;
-- A pin contains the full reviewed geometry and evidence identity, not just a current boolean.
CREATE OR REPLACE FUNCTION public.mp_generation_camera_pin(p_code text,p_device text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('profile',p.id,'revision',p.revision::text,'fingerprint',k.source_fingerprint,
 'evidenceSha',e.evidence_sha256,'wheels',p.wheels,'vehicleYawDeg',p.vehicle_yaw_deg,
 'cameraHeightM',p.camera_height_m,'lensMm',p.lens_mm,'steeringDeg',p.steering_deg,'specRef',p.spec_ref)
 FROM public.mp_generation_composition_matrix m
 JOIN public.mp_composition_camera_profiles p ON p.id=m.camera_profile
 JOIN public.mp_generation_calibrations k ON k.camera_profile=p.id AND k.source_revision=p.revision
 JOIN public.mp_composition_camera_evidence e ON e.camera_profile=p.id AND e.revision=p.revision AND e.geometry_fingerprint=k.source_fingerprint AND e.status='approved'
 WHERE m.composition_code=p_code AND m.device_profile=p_device
 AND public.mp_generation_calibration_current(p.id,m.wheels) $$;
REVOKE ALL ON FUNCTION public.mp_generation_camera_pin(text,text) FROM PUBLIC,anon,authenticated,service_role;
CREATE OR REPLACE FUNCTION public.mp_generation_camera_pin_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pin jsonb; s public.mp_generation_slots%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF NEW.camera_pin IS DISTINCT FROM OLD.camera_pin THEN RAISE EXCEPTION 'camera lineage is immutable' USING ERRCODE='42501'; END IF;
  IF TG_TABLE_NAME='mp_generation_slots' THEN
   IF NEW.status='approved' AND OLD.status IS DISTINCT FROM 'approved' THEN
    IF NEW.camera_pin IS NULL OR NEW.camera_pin IS DISTINCT FROM public.mp_generation_camera_pin(NEW.composition_code,NEW.device_profile) THEN
     RAISE EXCEPTION 'slot camera lineage is stale' USING ERRCODE='55000';
    END IF;
   END IF;
  ELSIF TG_TABLE_NAME='mp_generation_jobs' THEN
   IF NEW.state='dispatched' AND OLD.state IS DISTINCT FROM 'dispatched' THEN
    s:=public.mp_generation_slot_for(NEW.spec);
    IF NEW.camera_pin IS NULL OR NEW.camera_pin IS DISTINCT FROM s.camera_pin THEN
     RAISE EXCEPTION 'job camera lineage is stale' USING ERRCODE='55000';
    END IF;
   END IF;
  ELSIF TG_TABLE_NAME='mp_generation_outputs' THEN
   IF NEW.state='approved' AND OLD.state IS DISTINCT FROM 'approved' THEN
    s:=public.mp_generation_slot_for(NEW.spec);
    IF NEW.camera_pin IS NULL OR NEW.camera_pin IS DISTINCT FROM s.camera_pin THEN
     RAISE EXCEPTION 'output camera lineage is stale' USING ERRCODE='55000';
    END IF;
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='mp_generation_slots' THEN
  pin:=public.mp_generation_camera_pin(NEW.composition_code,NEW.device_profile);
 ELSIF TG_TABLE_NAME='mp_generation_jobs' THEN
  s:=public.mp_generation_slot_for(NEW.spec);
  pin:=s.camera_pin;
 ELSIF TG_TABLE_NAME='mp_generation_outputs' THEN
  SELECT j.camera_pin INTO pin FROM public.mp_generation_jobs j WHERE j.id=NEW.job_id;
 ELSE RAISE EXCEPTION 'invalid camera lineage table';
 END IF;
 IF pin IS NULL OR (NEW.camera_pin IS NOT NULL AND NEW.camera_pin IS DISTINCT FROM pin) THEN
  RAISE EXCEPTION 'missing or mismatched camera lineage' USING ERRCODE='55000';
 END IF;
 NEW.camera_pin:=pin;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_camera_pin_guard() FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS mp_camera_pin_guard ON public.mp_generation_slots;
CREATE TRIGGER mp_camera_pin_guard BEFORE INSERT OR UPDATE ON public.mp_generation_slots FOR EACH ROW EXECUTE FUNCTION public.mp_generation_camera_pin_guard();
DROP TRIGGER IF EXISTS mp_camera_pin_guard ON public.mp_generation_jobs;
CREATE TRIGGER mp_camera_pin_guard BEFORE INSERT OR UPDATE ON public.mp_generation_jobs FOR EACH ROW EXECUTE FUNCTION public.mp_generation_camera_pin_guard();
DROP TRIGGER IF EXISTS mp_camera_pin_guard ON public.mp_generation_outputs;
CREATE TRIGGER mp_camera_pin_guard BEFORE INSERT OR UPDATE ON public.mp_generation_outputs FOR EACH ROW EXECUTE FUNCTION public.mp_generation_camera_pin_guard();
CREATE OR REPLACE FUNCTION public.mp_generation_slot_for(p_spec jsonb) RETURNS public.mp_generation_slots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $slot_pin$
 SELECT s.* FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
  AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
  AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int
  AND s.oem=p_spec->>'oem' AND s.camera_pin=public.mp_generation_camera_pin(s.composition_code,s.device_profile) $slot_pin$;
-- Dedicated read for a leased worker; old four-digest completion contract is unchanged.
-- Provider-side consumption of this pin still requires a separately certified adapter.
CREATE OR REPLACE FUNCTION public.mp_generation_job_camera_pin(p_job uuid,p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND lease_until>clock_timestamp() AND state IN ('leased','dispatched');
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN j.camera_pin;
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_job_camera_pin(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.mp_generation_job_camera_pin(uuid,uuid) TO service_role;
COMMIT;

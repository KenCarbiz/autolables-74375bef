-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215100000_marketpass_consolidated_authority.
--
-- Camera design authority. Ken's camera design targets (angle from head-on,
-- height, lens, roll, wheel steering) are recorded as immutable, numbered
-- revisions pinned to the governing composition contract, and must be
-- certified by a second Super Admin who did not author them. A camera profile
-- can only be calibrated to exactly its certified targets; nothing else may
-- set or nudge the photographic geometry. Rooftop administrators can only pick
-- approved compositions and cannot store geometry anywhere; generation
-- providers only ever receive the certified fingerprint. Each camera has its
-- own authority: MarketPASS Signature, Retail Signature and Retail Sport never
-- inherit from each other, and Customer Room has no camera here at all.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_camera_design_targets (
 camera_profile text NOT NULL REFERENCES public.mp_composition_camera_profiles(id) ON DELETE RESTRICT,
 revision integer NOT NULL CHECK (revision>=1),
 contract_repository text NOT NULL CHECK (contract_repository ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
 contract_commit text NOT NULL CHECK (contract_commit ~ '^[a-f0-9]{40}$'),
 contract_sha256 text NOT NULL CHECK (contract_sha256 ~ '^[a-f0-9]{64}$'),
 scene_contract_sha256 text NOT NULL CHECK (scene_contract_sha256 ~ '^[a-f0-9]{64}$'),
 orientation text NOT NULL CHECK (orientation='driver-side-front-three-quarter-nose-left'),
 yaw_deg_from_head_on numeric NOT NULL CHECK (yaw_deg_from_head_on>0 AND yaw_deg_from_head_on<90),
 camera_height_m numeric NOT NULL CHECK (camera_height_m>0 AND camera_height_m<=10),
 lens_equivalent_mm numeric NOT NULL CHECK (lens_equivalent_mm>0 AND lens_equivalent_mm<=1000),
 roll_deg numeric NOT NULL CHECK (roll_deg=0),
 wheel_steering_deg numeric NOT NULL CHECK (abs(wheel_steering_deg)<=45),
 standing text NOT NULL DEFAULT 'proposed-design-specification' CHECK (standing='proposed-design-specification'),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 authored_by uuid NOT NULL,
 authored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','certified','superseded','rejected')),
 certified_by uuid, certified_at timestamptz,
 certification_evidence_sha256 text CHECK (certification_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY (camera_profile,revision),
 CHECK ((status IN ('certified','superseded'))=(certified_by IS NOT NULL AND certified_at IS NOT NULL AND certification_evidence_sha256 IS NOT NULL)),
 CHECK (certified_by IS NULL OR certified_by<>authored_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_camera_design_one_certified ON public.mp_camera_design_targets(camera_profile) WHERE status='certified';
CREATE UNIQUE INDEX IF NOT EXISTS mp_camera_design_one_proposed ON public.mp_camera_design_targets(camera_profile) WHERE status='proposed';
ALTER TABLE public.mp_camera_design_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_camera_design_targets FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_camera_design_targets FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_camera_design_targets FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON public.mp_camera_design_targets FROM sandbox_exec'; END IF;
END $$;

-- A revision is immutable. Only its status moves forward:
-- proposed -> certified | rejected, certified -> superseded.
CREATE OR REPLACE FUNCTION public.mp_camera_design_targets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE'
  OR (to_jsonb(NEW)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256')
     IS DISTINCT FROM (to_jsonb(OLD)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256')
  OR NOT ((OLD.status='proposed' AND NEW.status IN ('certified','rejected')) OR (OLD.status='certified' AND NEW.status='superseded'))
  OR (OLD.status='certified' AND (NEW.certified_by,NEW.certified_at,NEW.certification_evidence_sha256)
      IS DISTINCT FROM (OLD.certified_by,OLD.certified_at,OLD.certification_evidence_sha256)) THEN
  RAISE EXCEPTION 'camera design revisions are immutable' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_camera_design_targets_guard ON public.mp_camera_design_targets;
CREATE TRIGGER mp_camera_design_targets_guard BEFORE UPDATE OR DELETE ON public.mp_camera_design_targets
 FOR EACH ROW EXECUTE FUNCTION public.mp_camera_design_targets_guard();
DROP TRIGGER IF EXISTS mp_camera_design_targets_no_truncate ON public.mp_camera_design_targets;
CREATE TRIGGER mp_camera_design_targets_no_truncate BEFORE TRUNCATE ON public.mp_camera_design_targets
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

CREATE OR REPLACE FUNCTION public.mp_camera_design_target(p_profile text) RETURNS public.mp_camera_design_targets
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM public.mp_camera_design_targets WHERE camera_profile=p_profile AND status='certified' $$;

-- Technical certification is done by an independent certifier: a registered
-- technical reviewer (mp_generation_reviewers) or a Super Admin. Every caller
-- still refuses the author of what is being certified, so the platform owner
-- can propose and authorize but never certify his own technical work.
CREATE OR REPLACE FUNCTION public.mp_require_certifier() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT (EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v) OR public.has_role(v,'admin'::public.app_role) IS TRUE) THEN
  RAISE EXCEPTION 'not authorized: technical certification needs a reviewer or a Super Admin' USING ERRCODE='42501'; END IF;
 RETURN v;
END $$;
REVOKE ALL ON FUNCTION public.mp_require_certifier() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_require_certifier() FROM '||r; END IF;
 END LOOP;
END $$;

-- Super Admin proposes the next revision of a camera's design targets.
CREATE OR REPLACE FUNCTION public.mp_admin_propose_camera_targets(p_profile text,p_expected_revision integer,p_targets jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); k public.mp_composition_camera_profiles%ROWTYPE; cur integer; v_next integer;
BEGIN
 SELECT * INTO k FROM public.mp_composition_camera_profiles WHERE id=p_profile;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown camera profile' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_targets) IS DISTINCT FROM 'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_targets) x) IS DISTINCT FROM
   ARRAY['cameraHeightM','contractCommit','contractRepository','contractSha256','lensEquivalentMm','orientation','rollDeg','sceneContractSha256','wheelSteeringDeg','yawDegFromHeadOn'] THEN
  RAISE EXCEPTION 'invalid camera targets' USING ERRCODE='22023'; END IF;
 IF (k.wheels='straight') <> ((p_targets->>'wheelSteeringDeg')::numeric=0) THEN
  RAISE EXCEPTION 'steering must be 0 for straight-wheel cameras and non-zero for turned-wheel cameras' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-camera-design:'||p_profile,0));
 SELECT coalesce(max(revision),0) INTO cur FROM public.mp_camera_design_targets WHERE camera_profile=p_profile;
 IF cur<>p_expected_revision THEN RAISE EXCEPTION 'stale design revision' USING ERRCODE='40001'; END IF;
 v_next:=cur+1;
 INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
  yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by)
 VALUES (p_profile,v_next,p_targets->>'contractRepository',p_targets->>'contractCommit',p_targets->>'contractSha256',p_targets->>'sceneContractSha256',
  p_targets->>'orientation',(p_targets->>'yawDegFromHeadOn')::numeric,(p_targets->>'cameraHeightM')::numeric,(p_targets->>'lensEquivalentMm')::numeric,
  (p_targets->>'rollDeg')::numeric,(p_targets->>'wheelSteeringDeg')::numeric,btrim(p_reason),v_actor);
 RETURN jsonb_build_object('profile',p_profile,'revision',v_next,'status','proposed','targetsSha256',(SELECT public.mp_camera_targets_sha256(x) FROM public.mp_camera_design_targets x WHERE camera_profile=p_profile AND revision=v_next));
END $$;

-- The digest a reviewer certifies: every design field of one revision, in a
-- fixed canonical order. It is derived, never stored, so it cannot drift.
CREATE OR REPLACE FUNCTION public.mp_camera_targets_sha256(t public.mp_camera_design_targets) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_object('cameraProfile',t.camera_profile,'revision',t.revision,
  'contractRepository',t.contract_repository,'contractCommit',t.contract_commit,'contractSha256',t.contract_sha256,
  'sceneContractSha256',t.scene_contract_sha256,'orientation',t.orientation,'yawDegFromHeadOn',t.yaw_deg_from_head_on,
  'cameraHeightM',t.camera_height_m,'lensEquivalentMm',t.lens_equivalent_mm,'rollDeg',t.roll_deg,'wheelSteeringDeg',t.wheel_steering_deg)::text,'UTF8')),'hex') $$;

-- What a reviewing Super Admin reads before deciding: the revision and its digest.
CREATE OR REPLACE FUNCTION public.mp_admin_camera_targets_for_review(p_profile text,p_revision integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t public.mp_camera_design_targets%ROWTYPE;
BEGIN
 PERFORM public.mp_require_certifier();
 SELECT * INTO t FROM public.mp_camera_design_targets WHERE camera_profile=p_profile AND revision=p_revision;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN to_jsonb(t)||jsonb_build_object('targetsSha256',public.mp_camera_targets_sha256(t));
END $$;

-- A second Super Admin certifies exactly the revision they reviewed: the call
-- names that revision's targets digest, and the evidence digest (the
-- reproduced virtual scene packet) must be a different document. The previous
-- certified revision is superseded, and the profile's calibration falls back
-- to pending until it is recalibrated to the new targets.
DROP FUNCTION IF EXISTS public.mp_admin_certify_camera_targets(text,integer,text,text);
CREATE OR REPLACE FUNCTION public.mp_admin_certify_camera_targets(p_profile text,p_revision integer,p_decision text,p_reviewed_targets_sha256 text,p_evidence_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_certifier(); t public.mp_camera_design_targets%ROWTYPE; v_digest text;
BEGIN
 IF p_decision NOT IN ('certified','rejected') THEN RAISE EXCEPTION 'decision must be certified or rejected' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-camera-design:'||p_profile,0));
 SELECT * INTO t FROM public.mp_camera_design_targets WHERE camera_profile=p_profile AND revision=p_revision FOR UPDATE;
 IF NOT FOUND OR t.status<>'proposed' THEN RAISE EXCEPTION 'no proposed revision to decide' USING ERRCODE='55000'; END IF;
 IF v_actor=t.authored_by AND p_decision<>'rejected' THEN RAISE EXCEPTION 'certification must be independent of the author' USING ERRCODE='42501'; END IF;
 v_digest:=public.mp_camera_targets_sha256(t);
 IF p_reviewed_targets_sha256 IS DISTINCT FROM v_digest THEN
  RAISE EXCEPTION 'the reviewed targets digest does not match revision %',p_revision USING ERRCODE='40001'; END IF;
 IF p_decision='rejected' THEN
  UPDATE public.mp_camera_design_targets SET status='rejected' WHERE camera_profile=p_profile AND revision=p_revision;
  RETURN jsonb_build_object('profile',p_profile,'revision',p_revision,'status','rejected','targetsSha256',v_digest);
 END IF;
 IF p_evidence_sha256 IS NULL OR p_evidence_sha256 !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'certification evidence digest required' USING ERRCODE='22023'; END IF;
 IF p_evidence_sha256=v_digest THEN RAISE EXCEPTION 'evidence must be a separate document from the targets it certifies' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_camera_design_targets SET status='superseded' WHERE camera_profile=p_profile AND status='certified';
 UPDATE public.mp_camera_design_targets SET status='certified',certified_by=v_actor,certified_at=clock_timestamp(),certification_evidence_sha256=p_evidence_sha256
  WHERE camera_profile=p_profile AND revision=p_revision;
 UPDATE public.mp_composition_camera_profiles SET calibration='pending-spec',vehicle_yaw_deg=NULL,camera_height_m=NULL,lens_mm=NULL,steering_deg=NULL,spec_ref=NULL,
  revision=revision+1,updated_by=v_actor,updated_at=clock_timestamp()
  WHERE id=p_profile AND calibration='calibrated';
 RETURN jsonb_build_object('profile',p_profile,'revision',p_revision,'status','certified','targetsSha256',v_digest);
END $$;

-- The photographic geometry lock: a camera profile may only become (or stay)
-- calibrated to exactly its certified design targets.
CREATE OR REPLACE FUNCTION public.mp_camera_geometry_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE t public.mp_camera_design_targets%ROWTYPE;
BEGIN
 IF NEW.calibration<>'calibrated' THEN RETURN NEW; END IF;
 SELECT * INTO t FROM public.mp_camera_design_targets WHERE camera_profile=NEW.id AND status='certified';
 IF NOT FOUND THEN
  RAISE EXCEPTION 'camera % has no certified design targets; geometry cannot be set',NEW.id USING ERRCODE='42501';
 END IF;
 IF NEW.vehicle_yaw_deg IS DISTINCT FROM t.yaw_deg_from_head_on OR NEW.camera_height_m IS DISTINCT FROM t.camera_height_m
  OR NEW.lens_mm IS DISTINCT FROM t.lens_equivalent_mm OR NEW.steering_deg IS DISTINCT FROM t.wheel_steering_deg THEN
  RAISE EXCEPTION 'camera geometry must equal the certified design targets (revision %)',t.revision USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_camera_geometry_lock ON public.mp_composition_camera_profiles;
CREATE TRIGGER mp_camera_geometry_lock BEFORE INSERT OR UPDATE ON public.mp_composition_camera_profiles
 FOR EACH ROW EXECUTE FUNCTION public.mp_camera_geometry_lock();

-- Rooftop settings carry no photographic geometry, under any key or nesting.
CREATE OR REPLACE FUNCTION public.mp_jsonb_has_geometry(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT p IS NOT NULL AND EXISTS(
  WITH RECURSIVE w(v) AS (SELECT p UNION ALL
   SELECT e.value FROM w, LATERAL (SELECT value FROM jsonb_each(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END)
                                   UNION ALL SELECT value FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.v)='array' THEN w.v ELSE '[]'::jsonb END)) e)
  SELECT 1 FROM w, jsonb_object_keys(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END) k
  WHERE lower(k) ~ '(yaw|pitch|roll|lens|focal|camera|steer|horizon|azimuth|distance|height_m|heightm|shift|fov|perspective)') $$;

CREATE OR REPLACE FUNCTION public.mp_rooftop_geometry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE j jsonb:=to_jsonb(NEW); k text;
BEGIN
 FOR k IN SELECT key FROM jsonb_each(j) WHERE jsonb_typeof(value) IN ('object','array') LOOP
  IF public.mp_jsonb_has_geometry(j->k) THEN
   RAISE EXCEPTION 'rooftop settings cannot carry photographic geometry (%)',k USING ERRCODE='42501';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_dealer_studio_settings','mp_dealer_media_preferences','mp_customer_room_settings'] LOOP
  IF to_regclass('public.'||t) IS NOT NULL THEN
   EXECUTE format('DROP TRIGGER IF EXISTS mp_rooftop_geometry_guard ON public.%I',t);
   EXECUTE format('CREATE TRIGGER mp_rooftop_geometry_guard BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_rooftop_geometry_guard()',t);
  END IF;
 END LOOP;
END $$;

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_camera_design_target(text)','public.mp_admin_propose_camera_targets(text,integer,jsonb,text)',
  'public.mp_admin_certify_camera_targets(text,integer,text,text,text)','public.mp_admin_camera_targets_for_review(text,integer)',
  'public.mp_camera_targets_sha256(public.mp_camera_design_targets)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM sandbox_exec'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM authenticated'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_propose_camera_targets(text,integer,jsonb,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_certify_camera_targets(text,integer,text,text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_camera_targets_for_review(text,integer) TO authenticated';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_camera_design_target(text) TO service_role'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.mp_camera_design_targets_guard(), public.mp_camera_geometry_lock(), public.mp_rooftop_geometry_guard() FROM PUBLIC;
COMMIT;

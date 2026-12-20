-- Reference for ChatGPT adoption; ChatGPT owns the Customer Room per-layout camera profiles (C9).
-- A reference contract only: kept outside supabase/proposed itself so it is never applied with the proposed chain and never
-- counts as adopted. It never edits 20261215220000_marketpass_photographic_design_authority.sql; it wraps that file's
-- mp_photo_design_validate the way 20261217100000 wraps earlier functions.
-- Contract: scripts/marketpass-media/out/chatgpt-handoff-contract-v1.json (customer_room_camera_profiles).
-- Values are the owner's design targets (visual-design-target class, owner direction 2026-12-17 20:01 and handoff 22:13);
-- they are not measurements and certify nothing. Pitch is up-positive (optical axis above the horizontal).
-- Scratch-tested on PostgreSQL 16 and 17 by scripts/test-marketpass-chatgpt-reference-sql.sh.
DO $$ BEGIN
 IF to_regprocedure('public.mp_photo_design_validate(text,text,jsonb)') IS NULL OR to_regclass('public.mp_composition_camera_profiles') IS NULL
    OR to_regprocedure('public.mp_composition_design_state(text)') IS NULL THEN
  RAISE EXCEPTION 'requires 20261211105500 and 20261215220000' USING ERRCODE='55000';
 END IF;
END $$;

-- Two profiles, never calibrated by this file: the existing calibrated-camera check keeps every Customer Room composition
-- ineligible until a verified calibration is recorded for its own profile.
INSERT INTO public.mp_composition_camera_profiles(id,family,wheels,label) VALUES
 ('cr-g01-dusk','cinematic','straight','Customer Room CR-G01 dusk camera (independent of MarketPASS)'),
 ('cr-g02-daylight','cinematic','straight','Customer Room CR-G02 daylight camera (independent of MarketPASS)')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_customer_room_camera_targets (
 camera_profile text PRIMARY KEY REFERENCES public.mp_composition_camera_profiles(id) ON DELETE RESTRICT
  CHECK (camera_profile IN ('cr-g01-dusk','cr-g02-daylight')),
 layout text NOT NULL UNIQUE CHECK (layout IN ('CR-G01','CR-G02')),
 composition text NOT NULL UNIQUE CHECK (composition IN ('CR-01','CR-02')),
 lighting text NOT NULL CHECK (lighting IN ('dusk','daylight')),
 camera_height_m numeric NOT NULL CHECK (camera_height_m > 0 AND camera_height_m <= 10),
 focal_mm numeric NOT NULL CHECK (focal_mm > 0 AND focal_mm <= 1000),
 vehicle_yaw_deg numeric NOT NULL CHECK (vehicle_yaw_deg > 0 AND vehicle_yaw_deg < 90),
 pitch_deg_up_positive numeric NOT NULL CHECK (abs(pitch_deg_up_positive) <= 10),
 roll_deg numeric NOT NULL CHECK (roll_deg = 0),
 mobile_vehicle_width_pct numeric NOT NULL CHECK (mobile_vehicle_width_pct > 0 AND mobile_vehicle_width_pct < 100),
 mobile_vehicle_width_tolerance_pct numeric NOT NULL CHECK (mobile_vehicle_width_tolerance_pct >= 0 AND mobile_vehicle_width_tolerance_pct <= 20),
 width_profile text NOT NULL CHECK (width_profile = 'cr-mobile'),
 class text NOT NULL DEFAULT 'visual-design-target' CHECK (class = 'visual-design-target'),
 source text NOT NULL CHECK (length(btrim(source)) BETWEEN 3 AND 256),
 CHECK ((layout, composition, lighting, camera_profile) IN (('CR-G01','CR-01','dusk','cr-g01-dusk'), ('CR-G02','CR-02','daylight','cr-g02-daylight'))),
 -- Never the standardized MarketPASS camera (0.65 m, 70 mm, 38 deg) within the inheritance tolerances.
 CHECK (NOT (abs(camera_height_m - 0.65) <= 0.05 AND abs(focal_mm - 70) <= 2 AND abs(vehicle_yaw_deg - 38) <= 2))
);
INSERT INTO public.mp_customer_room_camera_targets(camera_profile,layout,composition,lighting,camera_height_m,focal_mm,vehicle_yaw_deg,pitch_deg_up_positive,
 roll_deg,mobile_vehicle_width_pct,mobile_vehicle_width_tolerance_pct,width_profile,source) VALUES
 ('cr-g01-dusk','CR-G01','CR-01','dusk',1.25,55,30,0.6,0,72,5,'cr-mobile','owner direction 2026-12-17 20:01; owner final photographic handoff 2026-12-17 22:13'),
 ('cr-g02-daylight','CR-G02','CR-02','daylight',1.15,50,24,0.4,0,70,5,'cr-mobile','owner direction 2026-12-17 20:01; owner final photographic handoff 2026-12-17 22:13')
ON CONFLICT (camera_profile) DO NOTHING;
ALTER TABLE public.mp_customer_room_camera_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_customer_room_camera_targets FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON public.mp_customer_room_camera_targets FROM %I',r); END IF;
 END LOOP;
END $$;
CREATE OR REPLACE FUNCTION public.mp_customer_room_camera_targets_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'Customer Room camera targets change only by a new owner decision in a new migration' USING ERRCODE='55000'; END $$;
DROP TRIGGER IF EXISTS mp_customer_room_camera_targets_immutable ON public.mp_customer_room_camera_targets;
CREATE TRIGGER mp_customer_room_camera_targets_immutable BEFORE UPDATE OR DELETE ON public.mp_customer_room_camera_targets
 FOR EACH ROW EXECUTE FUNCTION public.mp_customer_room_camera_targets_immutable();

-- Camera dependency: CR-01 binds cr-g01-dusk and CR-02 binds cr-g02-daylight, each as a camera dependency of the
-- composition. cr-independent is retired for both; every other composition is validated by the base unchanged.
DO $$ BEGIN
 IF to_regprocedure('public.mp_photo_design_validate_cr_base(text,text,jsonb)') IS NULL THEN
  ALTER FUNCTION public.mp_photo_design_validate(text,text,jsonb) RENAME TO mp_photo_design_validate_cr_base;
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_photo_design_validate(p_kind text,p_subject text,p_spec jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE want text; dep jsonb;
BEGIN
 IF p_kind <> 'composition' OR p_subject NOT IN ('CR-01','CR-02') THEN
  RETURN public.mp_photo_design_validate_cr_base(p_kind,p_subject,p_spec);
 END IF;
 want := CASE p_subject WHEN 'CR-01' THEN 'cr-g01-dusk' ELSE 'cr-g02-daylight' END;
 IF jsonb_typeof(p_spec) IS DISTINCT FROM 'object' OR p_spec->>'cameraProfile' IS DISTINCT FROM want THEN
  RAISE EXCEPTION 'Customer Room composition % binds camera profile % only', p_subject, want USING ERRCODE='22023';
 END IF;
 IF jsonb_typeof(p_spec->'cameraRevision') IS DISTINCT FROM 'number' OR (p_spec->>'cameraRevision')::numeric < 1 THEN
  RAISE EXCEPTION 'Customer Room composition needs a camera revision' USING ERRCODE='22023';
 END IF;
 dep := public.mp_photo_design_validate_cr_base(p_kind,p_subject,jsonb_set(p_spec,'{cameraProfile}','"cr-independent"'));
 RETURN dep || jsonb_build_array(jsonb_build_object('kind','camera','subject',want,'revision',(p_spec->>'cameraRevision')::int));
END $$;

DO $$
DECLARE f text; r text;
 fns text[] := ARRAY['public.mp_photo_design_validate(text,text,jsonb)','public.mp_photo_design_validate_cr_base(text,text,jsonb)',
  'public.mp_customer_room_camera_targets_immutable()'];
BEGIN
 FOREACH f IN ARRAY fns LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
   IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END IF;
  END LOOP;
 END LOOP;
END $$;

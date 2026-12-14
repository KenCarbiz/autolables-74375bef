-- MarketPASS generation lifecycle on the single #197 queue (20261214100000).
-- No second queue. Still DISABLED and mock-only. Adds:
--  * the pinned composition matrix from composition-contract-v1.json (36 slots:
--    MP-01..04 x 5 MarketPASS native profiles, RI-01..04 x 4 non-square
--    Inventory profiles), each with the contract entry's canonical SHA-256
--  * independently approved camera calibration per camera profile
--  * an empty, pinned OEM facade assignment: Inventory holds until it is sourced
--  * authoritative configuration evidence bound to pinned OEM catalogs
--  * a verified historical exclusion manifest (KenCarbiz/marketpass-artwork
--    manifests/originals.json, 716 records) required before any authorization
--  * continuous re-authorization at enqueue, lease, dispatch, completion, review
--  * full lineage (configuration, composition, background plate), private
--    storage registration and orphan reconciliation
--  * independent review, replacement and retirement
--  * a linearizable emergency stop
-- Customer Room stays held: no cr-* profile, slot or composition exists here.
BEGIN;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS emergency_stop boolean NOT NULL DEFAULT false;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS stop_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS stop_reason text;
-- Historical exclusion pin, from scripts/marketpass-media/artwork-repository-pin.json:
-- manifest sha256 d834862b..., 716 records; digest-set sha256 is the SHA-256 of the
-- sorted record digests joined by a newline, verified against the manifest at 48be5ade.
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS exclusion_manifest_sha text;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS exclusion_record_count integer;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS exclusion_set_sha text;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS exclusions_imported boolean NOT NULL DEFAULT false;
UPDATE public.mp_generation_control SET exclusion_manifest_sha='d834862b5547f037cbfa046bd56b12c74397b93de985de7770dfe70f8b57cea0',
 exclusion_record_count=716,exclusion_set_sha='63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86'
 WHERE singleton AND exclusion_manifest_sha IS NULL;

-- Native geometry from KenCarbiz/marketpass-artwork manifests/native-screen-profiles-v1.json,
-- revision 2026-12-11-r2, commit df7dbe20fd678c59d5571ef4ecca5ec3795c0957, blob 8c8d937.
CREATE TABLE IF NOT EXISTS public.mp_generation_native_profiles (
 device_profile text PRIMARY KEY,
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 facade_family text,
 width integer NOT NULL CHECK (width BETWEEN 1 AND 20000),
 height integer NOT NULL CHECK (height BETWEEN 1 AND 20000),
 manifest_revision text NOT NULL,
 manifest_blob text NOT NULL,
 CHECK ((destination='inventory')=(facade_family IS NOT NULL))
);
INSERT INTO public.mp_generation_native_profiles(device_profile,destination,facade_family,width,height,manifest_revision,manifest_blob) VALUES
 ('mp-ref02-desktop','marketpass',NULL,1920,1080,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-desktop-hidpi','marketpass',NULL,2560,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-tablet','marketpass',NULL,1600,1200,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-mobile','marketpass',NULL,1280,960,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-ultrawide','marketpass',NULL,3440,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-3x2','inventory','inventory-oem-classic',1920,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-4x3','inventory','inventory-oem-classic',1920,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-square','inventory','inventory-oem-classic',1280,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-3x2','inventory','inventory-oem-signature',1920,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-4x3','inventory','inventory-oem-signature',1920,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-square','inventory','inventory-oem-signature',1280,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c')
ON CONFLICT (device_profile) DO NOTHING;

-- The approved composition matrix, generated from composition-contract-v1.json
-- (revision 2026-12-11-r1, file sha256 51fe8f4a...). composition_sha is the
-- canonical SHA-256 of the contract's composition entry. Squares are excluded
-- for the initial program (excluded_initial_profiles).
CREATE TABLE IF NOT EXISTS public.mp_generation_composition_matrix (
 composition_code text NOT NULL,
 family text NOT NULL CHECK (family IN ('cinematic','retail-inventory')),
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 background_version text NOT NULL,
 device_profile text NOT NULL REFERENCES public.mp_generation_native_profiles(device_profile),
 camera_profile text NOT NULL,
 wheels text NOT NULL CHECK (wheels IN ('straight','turned')),
 composition_sha text NOT NULL CHECK (composition_sha ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY (composition_code,device_profile)
);
INSERT INTO public.mp_generation_composition_matrix(composition_code,family,destination,background_version,device_profile,camera_profile,wheels,composition_sha) VALUES
('MP-01','cinematic','marketpass','cinematic','mp-ref02-desktop','mp-locked-straight','straight','c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928'),
('MP-01','cinematic','marketpass','cinematic','mp-ref02-desktop-hidpi','mp-locked-straight','straight','c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928'),
('MP-01','cinematic','marketpass','cinematic','mp-ref02-tablet','mp-locked-straight','straight','c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928'),
('MP-01','cinematic','marketpass','cinematic','mp-ref02-mobile','mp-locked-straight','straight','c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928'),
('MP-01','cinematic','marketpass','cinematic','mp-ref02-ultrawide','mp-locked-straight','straight','c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928'),
('MP-02','cinematic','marketpass','cinematic','mp-ref02-desktop','mp-locked-straight','straight','747fef24ed418b135a4d4d4862bd0ce185ce120f8218dd1f53f6c2384b705476'),
('MP-02','cinematic','marketpass','cinematic','mp-ref02-desktop-hidpi','mp-locked-straight','straight','747fef24ed418b135a4d4d4862bd0ce185ce120f8218dd1f53f6c2384b705476'),
('MP-02','cinematic','marketpass','cinematic','mp-ref02-tablet','mp-locked-straight','straight','747fef24ed418b135a4d4d4862bd0ce185ce120f8218dd1f53f6c2384b705476'),
('MP-02','cinematic','marketpass','cinematic','mp-ref02-mobile','mp-locked-straight','straight','747fef24ed418b135a4d4d4862bd0ce185ce120f8218dd1f53f6c2384b705476'),
('MP-02','cinematic','marketpass','cinematic','mp-ref02-ultrawide','mp-locked-straight','straight','747fef24ed418b135a4d4d4862bd0ce185ce120f8218dd1f53f6c2384b705476'),
('MP-03','cinematic','marketpass','daylight','mp-ref02-desktop','mp-locked-straight','straight','c72f103d77822e92e4998032f0a2529cd96e353c0b7a8d9b1ada79cdf775ad39'),
('MP-03','cinematic','marketpass','daylight','mp-ref02-desktop-hidpi','mp-locked-straight','straight','c72f103d77822e92e4998032f0a2529cd96e353c0b7a8d9b1ada79cdf775ad39'),
('MP-03','cinematic','marketpass','daylight','mp-ref02-tablet','mp-locked-straight','straight','c72f103d77822e92e4998032f0a2529cd96e353c0b7a8d9b1ada79cdf775ad39'),
('MP-03','cinematic','marketpass','daylight','mp-ref02-mobile','mp-locked-straight','straight','c72f103d77822e92e4998032f0a2529cd96e353c0b7a8d9b1ada79cdf775ad39'),
('MP-03','cinematic','marketpass','daylight','mp-ref02-ultrawide','mp-locked-straight','straight','c72f103d77822e92e4998032f0a2529cd96e353c0b7a8d9b1ada79cdf775ad39'),
('MP-04','cinematic','marketpass','daylight','mp-ref02-desktop','mp-locked-straight','straight','28f0367640395fbd4a5de1703918c6e9cf72497251a3fbfc9c885884f7ec956a'),
('MP-04','cinematic','marketpass','daylight','mp-ref02-desktop-hidpi','mp-locked-straight','straight','28f0367640395fbd4a5de1703918c6e9cf72497251a3fbfc9c885884f7ec956a'),
('MP-04','cinematic','marketpass','daylight','mp-ref02-tablet','mp-locked-straight','straight','28f0367640395fbd4a5de1703918c6e9cf72497251a3fbfc9c885884f7ec956a'),
('MP-04','cinematic','marketpass','daylight','mp-ref02-mobile','mp-locked-straight','straight','28f0367640395fbd4a5de1703918c6e9cf72497251a3fbfc9c885884f7ec956a'),
('MP-04','cinematic','marketpass','daylight','mp-ref02-ultrawide','mp-locked-straight','straight','28f0367640395fbd4a5de1703918c6e9cf72497251a3fbfc9c885884f7ec956a'),
('RI-01','retail-inventory','inventory','straight-on','inventory-oem-classic-3x2','ri-signature-straight','straight','e911b659d1e2896a32a347f020e1cbd4ea21870699775cb43b349d54f9b450fc'),
('RI-01','retail-inventory','inventory','straight-on','inventory-oem-classic-4x3','ri-signature-straight','straight','e911b659d1e2896a32a347f020e1cbd4ea21870699775cb43b349d54f9b450fc'),
('RI-01','retail-inventory','inventory','straight-on','inventory-oem-signature-3x2','ri-signature-straight','straight','e911b659d1e2896a32a347f020e1cbd4ea21870699775cb43b349d54f9b450fc'),
('RI-01','retail-inventory','inventory','straight-on','inventory-oem-signature-4x3','ri-signature-straight','straight','e911b659d1e2896a32a347f020e1cbd4ea21870699775cb43b349d54f9b450fc'),
('RI-02','retail-inventory','inventory','straight-on','inventory-oem-classic-3x2','ri-sport-turned','turned','550296126448ed0c9fd098bec57c624fc1c30700a27bddef92c2f3280123ec36'),
('RI-02','retail-inventory','inventory','straight-on','inventory-oem-classic-4x3','ri-sport-turned','turned','550296126448ed0c9fd098bec57c624fc1c30700a27bddef92c2f3280123ec36'),
('RI-02','retail-inventory','inventory','straight-on','inventory-oem-signature-3x2','ri-sport-turned','turned','550296126448ed0c9fd098bec57c624fc1c30700a27bddef92c2f3280123ec36'),
('RI-02','retail-inventory','inventory','straight-on','inventory-oem-signature-4x3','ri-sport-turned','turned','550296126448ed0c9fd098bec57c624fc1c30700a27bddef92c2f3280123ec36'),
('RI-03','retail-inventory','inventory','angled','inventory-oem-classic-3x2','ri-signature-straight','straight','be95c8beb42a9f559fe05e0bcdc22603ee38250fa1cfbf60f9b4641164a9438b'),
('RI-03','retail-inventory','inventory','angled','inventory-oem-classic-4x3','ri-signature-straight','straight','be95c8beb42a9f559fe05e0bcdc22603ee38250fa1cfbf60f9b4641164a9438b'),
('RI-03','retail-inventory','inventory','angled','inventory-oem-signature-3x2','ri-signature-straight','straight','be95c8beb42a9f559fe05e0bcdc22603ee38250fa1cfbf60f9b4641164a9438b'),
('RI-03','retail-inventory','inventory','angled','inventory-oem-signature-4x3','ri-signature-straight','straight','be95c8beb42a9f559fe05e0bcdc22603ee38250fa1cfbf60f9b4641164a9438b'),
('RI-04','retail-inventory','inventory','angled','inventory-oem-classic-3x2','ri-sport-turned','turned','14b683f95b8805a6db639d69ff8b7d61f763abdf7b53ec759d1879452738f85b'),
('RI-04','retail-inventory','inventory','angled','inventory-oem-classic-4x3','ri-sport-turned','turned','14b683f95b8805a6db639d69ff8b7d61f763abdf7b53ec759d1879452738f85b'),
('RI-04','retail-inventory','inventory','angled','inventory-oem-signature-3x2','ri-sport-turned','turned','14b683f95b8805a6db639d69ff8b7d61f763abdf7b53ec759d1879452738f85b'),
('RI-04','retail-inventory','inventory','angled','inventory-oem-signature-4x3','ri-sport-turned','turned','14b683f95b8805a6db639d69ff8b7d61f763abdf7b53ec759d1879452738f85b')
ON CONFLICT DO NOTHING;

-- Which Inventory facade family each OEM uses. No pinned source assigns this
-- today, so the table ships empty and every Inventory slot holds until an
-- owner records the assignment with its evidence.
CREATE TABLE IF NOT EXISTS public.mp_generation_oem_facades (
 oem text PRIMARY KEY CHECK (oem IN ('infiniti','nissan','hyundai','volkswagen')),
 facade_family text NOT NULL CHECK (facade_family IN ('inventory-oem-classic','inventory-oem-signature')),
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.mp_generation_reviewers (
 user_id uuid PRIMARY KEY,
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Camera calibration, mirroring the 20261211105500 constraints. Recorded by an
-- owner, approved by a different reviewer.
CREATE TABLE IF NOT EXISTS public.mp_generation_calibrations (
 camera_profile text PRIMARY KEY,
 wheels text NOT NULL CHECK (wheels IN ('straight','turned')),
 vehicle_yaw_deg numeric NOT NULL CHECK (vehicle_yaw_deg BETWEEN -180 AND 180),
 camera_height_m numeric NOT NULL CHECK (camera_height_m>0 AND camera_height_m<=10),
 lens_mm numeric NOT NULL CHECK (lens_mm>0 AND lens_mm<=1000),
 steering_deg numeric NOT NULL,
 spec_ref text NOT NULL CHECK (length(btrim(spec_ref)) BETWEEN 3 AND 256),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved')),
 recorded_by uuid NOT NULL, approved_by uuid,
 CHECK ((wheels='straight' AND steering_deg=0) OR (wheels='turned' AND steering_deg<>0 AND abs(steering_deg)<=45)),
 CHECK ((status='approved')=(approved_by IS NOT NULL)),
 CHECK (approved_by IS NULL OR approved_by<>recorded_by)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_slots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 manifest_revision text NOT NULL CHECK (manifest_revision ~ '^[A-Za-z0-9._-]{1,64}$'),
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 background_version text NOT NULL CHECK (background_version ~ '^[a-z0-9-]{1,64}$'),
 composition_code text NOT NULL CHECK (composition_code ~ '^[A-Za-z0-9._-]{1,64}$'),
 device_profile text NOT NULL REFERENCES public.mp_generation_native_profiles(device_profile),
 width integer NOT NULL, height integer NOT NULL,
 composition_sha text NOT NULL CHECK (composition_sha ~ '^[a-f0-9]{64}$'),
 background_sha text NOT NULL CHECK (background_sha ~ '^[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','withdrawn')),
 registered_by uuid NOT NULL, approved_by uuid,
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (manifest_revision,destination,background_version,composition_code,device_profile),
 FOREIGN KEY (composition_code,device_profile) REFERENCES public.mp_generation_composition_matrix(composition_code,device_profile),
 CHECK ((status='approved')=(approved_by IS NOT NULL) OR status='withdrawn'),
 CHECK (approved_by IS NULL OR approved_by<>registered_by)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_oem_catalogs (
 oem text NOT NULL CHECK (oem IN ('infiniti','nissan','hyundai','volkswagen')),
 model_year integer NOT NULL CHECK (model_year BETWEEN 2020 AND 2035),
 model text NOT NULL CHECK (model ~ '^[A-Za-z0-9 .-]{1,40}$'),
 catalog_sha256 text NOT NULL CHECK (catalog_sha256 ~ '^[a-f0-9]{64}$'),
 source_kind text NOT NULL CHECK (source_kind IN ('oem-order-guide','oem-dealer-data-feed')),
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 status text NOT NULL DEFAULT 'pinned' CHECK (status IN ('pinned','revoked')),
 pinned_by uuid NOT NULL,
 pinned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (oem,model_year,model)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_configuration_evidence (
 configuration_sha text NOT NULL CHECK (configuration_sha ~ '^[a-f0-9]{64}$'),
 oem text NOT NULL,
 model_year integer NOT NULL, model text NOT NULL,
 catalog_sha256 text NOT NULL,
 source_kind text NOT NULL CHECK (source_kind IN ('oem-window-sticker','oem-build-record')),
 source_document_sha text NOT NULL CHECK (source_document_sha ~ '^[a-f0-9]{64}$'),
 registered_by uuid NOT NULL,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (configuration_sha,oem),
 FOREIGN KEY (oem,model_year,model) REFERENCES public.mp_generation_oem_catalogs(oem,model_year,model)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_excluded_digests (
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK (reason IN ('historical','derivative','rejected-result')),
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE public.mp_generation_jobs ADD COLUMN IF NOT EXISTS slot_identity text;
ALTER TABLE public.mp_generation_jobs ADD COLUMN IF NOT EXISTS replaces_output uuid;

CREATE TABLE IF NOT EXISTS public.mp_generation_outputs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL UNIQUE REFERENCES public.mp_generation_jobs(id),
 slot_identity text NOT NULL CHECK (slot_identity ~ '^[a-f0-9]{64}$'),
 spec jsonb NOT NULL,
 result_sha text NOT NULL UNIQUE CHECK (result_sha ~ '^[a-f0-9]{64}$'),
 storage_key text NOT NULL UNIQUE,
 private boolean NOT NULL CHECK (private),
 byte_count bigint NOT NULL CHECK (byte_count BETWEEN 1 AND 52428800),
 width integer NOT NULL, height integer NOT NULL,
 configuration_sha text NOT NULL CHECK (configuration_sha ~ '^[a-f0-9]{64}$'),
 composition_sha text NOT NULL CHECK (composition_sha ~ '^[a-f0-9]{64}$'),
 background_sha text NOT NULL CHECK (background_sha ~ '^[a-f0-9]{64}$'),
 vehicle_source_sha text CHECK (vehicle_source_sha ~ '^[a-f0-9]{64}$'),
 replaces uuid REFERENCES public.mp_generation_outputs(id),
 state text NOT NULL DEFAULT 'pending-review' CHECK (state IN ('pending-review','approved','rejected','retired')),
 reviewed_by uuid, review_notes text, retired_reason text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (storage_key='mp-private/generation/'||result_sha||'.webp'),
 CHECK (state NOT IN ('approved') OR reviewed_by IS NOT NULL),
 CHECK ((state='retired')=(retired_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_generation_one_approved_per_slot ON public.mp_generation_outputs(slot_identity) WHERE state='approved';

CREATE OR REPLACE FUNCTION public.mp_generation_slot_identity(p_spec jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to('mp-generation-spec-v1|'||p_spec::text,'UTF8')),'hex') $$;

-- Running = enabled, not stopped, and the historical exclusion manifest is in.
-- The control row is read FOR SHARE so an emergency stop (which updates that
-- row) waits for in-flight leases and dispatches, and every later one sees it.
CREATE OR REPLACE FUNCTION public.mp_generation_require_running() RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE c public.mp_generation_control%ROWTYPE;
BEGIN
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton FOR SHARE;
 IF c.mode IS DISTINCT FROM 'mock' THEN RAISE EXCEPTION 'generation is disabled in this build' USING ERRCODE='42501'; END IF;
 IF c.emergency_stop THEN RAISE EXCEPTION 'generation emergency stop is engaged' USING ERRCODE='55000'; END IF;
 IF NOT c.exclusions_imported THEN RAISE EXCEPTION 'historical exclusion manifest not imported' USING ERRCODE='55000'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_require_reviewer() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v) THEN
  RAISE EXCEPTION 'artwork reviewer required' USING ERRCODE='42501';
 END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_digest_excluded(p_sha text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_sha IS NULL OR EXISTS(SELECT 1 FROM public.mp_generation_excluded_digests d WHERE d.sha256=p_sha) $$;

-- The approved slot a spec names, if any.
CREATE OR REPLACE FUNCTION public.mp_generation_slot_for(p_spec jsonb) RETURNS public.mp_generation_slots
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.* FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
  AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
  AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int $$;

-- Every admission check, in order. Re-run at enqueue, lease, dispatch,
-- completion and review.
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

-- Owner commands, lease and dispatch honor the stop and the exclusion manifest;
-- lease and dispatch also re-run every admission check.
CREATE OR REPLACE FUNCTION public.mp_generation_authorize(
 p_oems text[],p_max_jobs integer,p_max_job_cents integer,p_max_total_cents bigint,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_running();
 v_owner:=public.mp_generation_require_owner();
 IF p_expires IS NULL OR p_expires<=clock_timestamp() OR p_expires>clock_timestamp()+interval '30 days' THEN
  RAISE EXCEPTION 'authorization expiry must be within 30 days' USING ERRCODE='22023';
 END IF;
 IF p_max_job_cents>(SELECT platform_job_cap_cents FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'per-job limit exceeds the platform cap' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_authorizations(owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES(v_owner,p_oems,p_max_jobs,p_max_job_cents,p_max_total_cents,p_expires,trim(p_reason)) RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,v,'authorize',v_owner::text,jsonb_build_object('oems',p_oems,'maxJobs',p_max_jobs,
  'maxJobCents',p_max_job_cents,'maxTotalCents',p_max_total_cents,'expiresAt',p_expires,'reason',trim(p_reason)));
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_claim(p_worker text,p_lease_seconds integer)
RETURNS TABLE(job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE j public.mp_generation_jobs%ROWTYPE; c public.mp_generation_control%ROWTYPE; a public.mp_generation_authorizations%ROWTYPE; t uuid:=gen_random_uuid(); rec boolean;
BEGIN
 PERFORM public.mp_generation_require_running();
 IF p_worker IS NULL OR p_worker !~ '^[A-Za-z0-9._-]{1,64}$' OR p_lease_seconds IS NULL OR p_lease_seconds NOT BETWEEN 5 AND 900 THEN
  RAISE EXCEPTION 'invalid lease request' USING ERRCODE='22023';
 END IF;
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton;
 LOOP
  SELECT * INTO j FROM public.mp_generation_jobs x
   WHERE (x.state='queued' AND x.next_attempt_at<=clock_timestamp()) OR (x.state IN ('leased','dispatched') AND x.lease_until<=clock_timestamp())
   ORDER BY x.next_attempt_at,x.created_at FOR UPDATE SKIP LOCKED LIMIT 1;
  IF NOT FOUND THEN RETURN; END IF;
  rec:=j.state='dispatched';
  SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=j.authorization_id;
  IF NOT rec AND (a.status<>'active' OR a.expires_at<=clock_timestamp()) THEN
   PERFORM public.mp_generation_release(j.id,'cancelled','authorization no longer active');
   CONTINUE;
  END IF;
  IF NOT rec AND j.attempt>=c.max_attempts THEN
   PERFORM public.mp_generation_release(j.id,'failed','attempts exhausted');
   CONTINUE;
  END IF;
  -- Continuous authorization: slot, matrix, calibration, evidence, catalog and
  -- exclusions are re-read at every lease, not only at enqueue.
  IF NOT rec AND public.mp_generation_spec_admissible(j.spec)<>'ok' THEN
   PERFORM public.mp_generation_release(j.id,'cancelled','no longer admissible: '||public.mp_generation_spec_admissible(j.spec));
   CONTINUE;
  END IF;
  UPDATE public.mp_generation_jobs SET state=CASE WHEN rec THEN 'dispatched' ELSE 'leased' END,
   attempt=CASE WHEN rec THEN public.mp_generation_jobs.attempt ELSE public.mp_generation_jobs.attempt+1 END,
   lease_token=t,lease_until=clock_timestamp()+make_interval(secs=>p_lease_seconds),worker_id=p_worker
   WHERE id=j.id RETURNING * INTO j;
  PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN rec THEN 'reconcile-lease' ELSE 'lease' END,p_worker,
   jsonb_build_object('attempt',j.attempt,'leaseUntil',j.lease_until));
  RETURN QUERY SELECT j.id,t,j.dispatch_key,rec,j.attempt,j.spec,j.provider,j.model,j.reserved_cents;
  RETURN;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_mark_dispatched(p_job uuid,p_lease uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_running();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='leased' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Re-check the owner authorization at the last moment before any spend.
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_authorizations a WHERE a.id=j.authorization_id AND a.status='active' AND a.expires_at>clock_timestamp()) THEN
  PERFORM public.mp_generation_release(p_job,'cancelled','authorization no longer active at dispatch');
  RETURN NULL;
 END IF;
 IF public.mp_generation_spec_admissible(j.spec)<>'ok' THEN
  PERFORM public.mp_generation_release(p_job,'cancelled','no longer admissible at dispatch: '||public.mp_generation_spec_admissible(j.spec));
  RETURN NULL;
 END IF;
 UPDATE public.mp_generation_jobs SET state='dispatched',dispatch_key=coalesce(dispatch_key,'mpg:'||id::text)
  WHERE id=p_job AND lease_token=p_lease AND state='leased' AND lease_until>clock_timestamp() RETURNING * INTO j;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,'dispatch',j.worker_id,jsonb_build_object('dispatchKey',j.dispatch_key,'attempt',j.attempt,'provider',j.provider));
 RETURN j.dispatch_key;
END $$;
-- One enqueue path for new and replacement work: the #197 checks, then the
-- lifecycle admission gate, then the #197 spending limits and reservation.
CREATE OR REPLACE FUNCTION public.mp_generation_enqueue_core(p_owner uuid,p_authorization uuid,p_idempotency_key text,p_spec jsonb,p_identity text,p_replaces uuid)
RETURNS TABLE(job_id uuid,outcome text,estimate_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE a public.mp_generation_authorizations%ROWTYPE; e record; x public.mp_generation_jobs%ROWTYPE; gate text;
 v_period date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date; b public.mp_generation_budget%ROWTYPE; v uuid;
BEGIN
 IF NOT public.mp_generation_spec_valid(p_spec) THEN RAISE EXCEPTION 'invalid generation spec' USING ERRCODE='22023'; END IF;
 IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$' THEN RAISE EXCEPTION 'invalid idempotency key' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=p_authorization FOR UPDATE;
 IF NOT FOUND OR a.owner_id<>p_owner THEN RAISE EXCEPTION 'authorization not found for this owner' USING ERRCODE='42501'; END IF;
 SELECT * INTO x FROM public.mp_generation_jobs WHERE authorization_id=p_authorization AND idempotency_key=p_idempotency_key;
 IF FOUND THEN
  IF x.identity_sha<>p_identity THEN RAISE EXCEPTION 'idempotency key reused with a different spec' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT x.id,'replayed'::text,x.estimate_cents; RETURN;
 END IF;
 IF a.status<>'active' OR a.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'authorization is not active' USING ERRCODE='42501'; END IF;
 IF NOT (p_spec->>'oem')=ANY(a.oems) THEN RAISE EXCEPTION 'OEM outside the authorization' USING ERRCODE='42501'; END IF;
 SELECT * INTO x FROM public.mp_generation_jobs WHERE identity_sha=p_identity;
 IF FOUND THEN RETURN QUERY SELECT x.id,'duplicate'::text,x.estimate_cents; RETURN; END IF;
 gate:=public.mp_generation_spec_admissible(p_spec);
 IF gate<>'ok' THEN RAISE EXCEPTION 'generation spec not admissible: %',gate USING ERRCODE='22023'; END IF;
 -- New work never regenerates a slot that already has approved artwork; that is a replacement.
 IF p_replaces IS NULL AND EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.slot_identity=public.mp_generation_slot_identity(p_spec) AND o.state='approved') THEN
  RAISE EXCEPTION 'slot already has approved artwork; use replacement' USING ERRCODE='23505';
 END IF;
 SELECT * INTO e FROM public.mp_generation_estimate(p_spec);
 IF e.estimate_cents IS NULL THEN RAISE EXCEPTION 'no active price book' USING ERRCODE='55000'; END IF;
 IF e.estimate_cents>a.max_job_cents OR e.estimate_cents>(SELECT platform_job_cap_cents FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'estimate exceeds the per-job limit' USING ERRCODE='54000';
 END IF;
 IF a.used_jobs+1>a.max_jobs OR a.reserved_cents+a.settled_cents+e.estimate_cents>a.max_total_cents THEN
  RAISE EXCEPTION 'authorization spending limit reached' USING ERRCODE='54000';
 END IF;
 SELECT * INTO b FROM public.mp_generation_budget WHERE period_start=v_period FOR UPDATE;
 IF NOT FOUND OR b.frozen OR b.reserved_cents+b.settled_cents+e.estimate_cents>b.cap_cents THEN
  RAISE EXCEPTION 'monthly generation budget unavailable' USING ERRCODE='54000';
 END IF;
 UPDATE public.mp_generation_authorizations SET used_jobs=used_jobs+1,reserved_cents=reserved_cents+e.estimate_cents WHERE id=a.id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+e.estimate_cents WHERE period_start=v_period;
 INSERT INTO public.mp_generation_jobs(authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,slot_identity,replaces_output)
  VALUES(a.id,p_idempotency_key,p_identity,p_spec,p_spec->>'oem',v_period,e.provider,e.model,e.price_revision,e.estimate_cents,e.estimate_cents,
   public.mp_generation_slot_identity(p_spec),p_replaces)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(v,a.id,CASE WHEN p_replaces IS NULL THEN 'enqueue' ELSE 'enqueue-replacement' END,p_owner::text,
  jsonb_build_object('identity',p_identity,'estimateCents',e.estimate_cents,'units',e.units,'priceRevision',e.price_revision,'replaces',p_replaces));
 RETURN QUERY SELECT v,'queued'::text,e.estimate_cents;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_enqueue(p_authorization uuid,p_idempotency_key text,p_spec jsonb)
RETURNS TABLE(job_id uuid,outcome text,estimate_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_running();
 v_owner:=public.mp_generation_require_owner();
 IF NOT public.mp_generation_spec_valid(p_spec) THEN RAISE EXCEPTION 'invalid generation spec' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT * FROM public.mp_generation_enqueue_core(v_owner,p_authorization,p_idempotency_key,p_spec,public.mp_generation_slot_identity(p_spec),NULL);
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_enqueue_replacement(p_authorization uuid,p_idempotency_key text,p_output uuid,p_reason text)
RETURNS TABLE(job_id uuid,outcome text,estimate_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; o public.mp_generation_outputs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_running();
 v_owner:=public.mp_generation_require_owner();
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'replacement reason required' USING ERRCODE='22023'; END IF;
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output;
 IF NOT FOUND OR o.state<>'approved' THEN RAISE EXCEPTION 'only approved artwork can be replaced' USING ERRCODE='55000'; END IF;
 RETURN QUERY SELECT * FROM public.mp_generation_enqueue_core(v_owner,p_authorization,p_idempotency_key,o.spec,
  encode(sha256(convert_to('mp-generation-replace-v1|'||o.id::text||'|'||o.spec::text,'UTF8')),'hex'),o.id);
END $$;

-- The lineage a result must carry: the exact configuration, its authoritative
-- vehicle source document, the approved composition and the background plate.
CREATE OR REPLACE FUNCTION public.mp_generation_required_lineage(p_spec jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s public.mp_generation_slots%ROWTYPE; src text;
BEGIN
 s:=public.mp_generation_slot_for(p_spec);
 IF s.id IS NULL THEN RETURN NULL; END IF;
 SELECT e.source_document_sha INTO src FROM public.mp_generation_configuration_evidence e
  WHERE e.configuration_sha=p_spec->>'configurationSha' AND e.oem=p_spec->>'oem';
 IF src IS NULL THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('configurationSha',p_spec->>'configurationSha','vehicleSourceSha',src,
  'compositionSha',s.composition_sha,'backgroundSha',s.background_sha);
END $$;

-- Worker read: the lineage of a job it holds the lease for.
CREATE OR REPLACE FUNCTION public.mp_generation_job_lineage(p_job uuid,p_lease uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state IN ('leased','dispatched');
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN public.mp_generation_required_lineage(j.spec);
END $$;

-- Completion with private registration. Spend is always settled through the
-- #197 completion; a result whose digest or lineage is excluded, or whose slot,
-- evidence, catalog or calibration is no longer admissible, is settled and
-- rejected without review.
CREATE OR REPLACE FUNCTION public.mp_generation_complete_private(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text,
 p_storage_key text,p_byte_count bigint,p_width integer,p_height integer,p_lineage jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; outcome text; verdict text; req jsonb; gate text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_result_sha IS NULL OR p_result_sha !~ '^[a-f0-9]{64}$' OR p_storage_key IS DISTINCT FROM 'mp-private/generation/'||p_result_sha||'.webp'
   OR p_byte_count IS NULL OR p_byte_count NOT BETWEEN 1 AND 52428800 THEN
  RAISE EXCEPTION 'invalid private completion' USING ERRCODE='22023';
 END IF;
 IF jsonb_typeof(p_lineage) IS DISTINCT FROM 'object'
   OR (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_lineage) k) IS DISTINCT FROM ARRAY['backgroundSha','compositionSha','configurationSha','vehicleSourceSha']
   OR EXISTS(SELECT 1 FROM jsonb_each_text(p_lineage) e WHERE e.value !~ '^[a-f0-9]{64}$')
   OR p_lineage->>'configurationSha' IS DISTINCT FROM j.spec->>'configurationSha' THEN
  RAISE EXCEPTION 'invalid private completion lineage' USING ERRCODE='22023';
 END IF;
 IF p_width IS DISTINCT FROM (j.spec->>'width')::int OR p_height IS DISTINCT FROM (j.spec->>'height')::int THEN
  RAISE EXCEPTION 'result geometry is not the native slot geometry' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.result_sha=p_result_sha) THEN
  RAISE EXCEPTION 'result digest already registered' USING ERRCODE='23505';
 END IF;
 gate:=public.mp_generation_spec_admissible(j.spec);
 req:=public.mp_generation_required_lineage(j.spec);
 verdict:=CASE
  WHEN public.mp_generation_digest_excluded(p_result_sha) OR EXISTS(SELECT 1 FROM jsonb_each_text(p_lineage) e WHERE public.mp_generation_digest_excluded(e.value)) THEN 'excluded-digest'
  WHEN gate<>'ok' THEN 'no-longer-admissible:'||gate
  WHEN req IS DISTINCT FROM p_lineage THEN 'lineage-mismatch'
  ELSE NULL END;
 outcome:=public.mp_generation_complete(p_job,p_lease,p_result_sha,p_actual_cents,p_receipt);
 IF outcome IS NULL THEN RETURN NULL; END IF;
 INSERT INTO public.mp_generation_outputs(job_id,slot_identity,spec,result_sha,storage_key,private,byte_count,width,height,
  configuration_sha,composition_sha,background_sha,vehicle_source_sha,replaces,state,review_notes)
  VALUES(j.id,coalesce(j.slot_identity,public.mp_generation_slot_identity(j.spec)),j.spec,p_result_sha,p_storage_key,true,p_byte_count,p_width,p_height,
   p_lineage->>'configurationSha',p_lineage->>'compositionSha',p_lineage->>'backgroundSha',p_lineage->>'vehicleSourceSha',
   j.replaces_output,CASE WHEN verdict IS NULL THEN 'pending-review' ELSE 'rejected' END,verdict);
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN verdict IS NULL THEN 'register-private' ELSE 'reject-at-completion' END,coalesce(j.worker_id,'system'),
  jsonb_build_object('resultSha',p_result_sha,'storageKey',p_storage_key,'byteCount',p_byte_count,'lineage',p_lineage,'verdict',verdict));
 RETURN CASE WHEN verdict IS NULL THEN outcome ELSE outcome||'-rejected' END;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_review(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; o public.mp_generation_outputs%ROWTYPE; v_owner uuid; prior public.mp_generation_outputs%ROWTYPE; gate text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_rev:=public.mp_generation_require_reviewer();
 IF p_decision NOT IN ('approved','rejected') OR p_notes IS NULL OR length(trim(p_notes)) NOT BETWEEN 3 AND 512 THEN
  RAISE EXCEPTION 'decision and notes required' USING ERRCODE='22023';
 END IF;
 SELECT * INTO o FROM public.mp_generation_outputs WHERE id=p_output FOR UPDATE;
 IF NOT FOUND OR o.state<>'pending-review' THEN RETURN NULL; END IF;
 SELECT a.owner_id INTO v_owner FROM public.mp_generation_jobs j JOIN public.mp_generation_authorizations a ON a.id=j.authorization_id WHERE j.id=o.job_id;
 IF v_owner=v_rev THEN RAISE EXCEPTION 'review must be independent of the authorizing owner' USING ERRCODE='42501'; END IF;
 IF p_decision='approved' THEN
  gate:=public.mp_generation_spec_admissible(o.spec);
  IF gate<>'ok' THEN RAISE EXCEPTION 'artwork is no longer admissible: %',gate USING ERRCODE='55000'; END IF;
  IF public.mp_generation_digest_excluded(o.result_sha) OR public.mp_generation_digest_excluded(o.composition_sha) OR public.mp_generation_digest_excluded(o.background_sha)
    OR public.mp_generation_digest_excluded(o.vehicle_source_sha) OR public.mp_generation_digest_excluded(o.configuration_sha) THEN
   RAISE EXCEPTION 'artwork lineage is excluded' USING ERRCODE='55000';
  END IF;
  IF public.mp_generation_required_lineage(o.spec) IS DISTINCT FROM jsonb_build_object('configurationSha',o.configuration_sha,'vehicleSourceSha',o.vehicle_source_sha,
    'compositionSha',o.composition_sha,'backgroundSha',o.background_sha) THEN
   RAISE EXCEPTION 'artwork lineage no longer matches its slot and evidence' USING ERRCODE='55000';
  END IF;
  IF o.replaces IS NOT NULL THEN
   SELECT * INTO prior FROM public.mp_generation_outputs WHERE id=o.replaces FOR UPDATE;
   IF prior.state='approved' AND prior.slot_identity=o.slot_identity THEN
    UPDATE public.mp_generation_outputs SET state='retired',retired_reason='superseded by '||o.id::text WHERE id=prior.id;
    PERFORM public.mp_generation_audit(prior.job_id,NULL,'retire',v_rev::text,jsonb_build_object('output',prior.id,'supersededBy',o.id));
   END IF;
  END IF;
 END IF;
 UPDATE public.mp_generation_outputs SET state=p_decision,reviewed_by=v_rev,review_notes=trim(p_notes) WHERE id=o.id;
 IF p_decision='rejected' THEN
  INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(o.result_sha,'rejected-result','review '||o.id::text) ON CONFLICT DO NOTHING;
 END IF;
 PERFORM public.mp_generation_audit(o.job_id,NULL,'review-'||p_decision,v_rev::text,jsonb_build_object('output',o.id,'notes',trim(p_notes)));
 RETURN p_decision;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_retire(p_output uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; o public.mp_generation_outputs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'retirement reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_outputs SET state='retired',retired_reason=trim(p_reason) WHERE id=p_output AND state='approved' RETURNING * INTO o;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.mp_generation_audit(o.job_id,NULL,'retire',v_owner::text,jsonb_build_object('output',o.id,'reason',trim(p_reason)));
 RETURN true;
END $$;

-- Emergency stop: the one mutation allowed while generation is disabled, by
-- design, because it only ever removes capability. It updates the control row,
-- so it waits for every lease and dispatch holding that row FOR SHARE, and every
-- later lease, dispatch and enqueue sees the stop. Undispatched leases go back
-- to the queue without spending an attempt; dispatched work stays for
-- reconciliation so nothing billed is lost or repeated.
CREATE OR REPLACE FUNCTION public.mp_generation_emergency_stop(p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid:=public.mp_generation_require_owner(); r bigint; n integer;
BEGIN
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'stop reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_control SET emergency_stop=true,stop_revision=stop_revision+1,stop_reason=trim(p_reason) WHERE singleton RETURNING stop_revision INTO r;
 UPDATE public.mp_generation_jobs SET state='queued',attempt=greatest(attempt-1,0),lease_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()
  WHERE state='leased';
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM public.mp_generation_audit(NULL,NULL,'emergency-stop',v_owner::text,jsonb_build_object('reason',trim(p_reason),'revision',r,'requeued',n));
 RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_emergency_release(p_expected bigint,p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid:=public.mp_generation_require_owner(); r bigint;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'release reason required' USING ERRCODE='22023'; END IF;
 IF NOT public.mp_generation_audit_verify() THEN RAISE EXCEPTION 'audit chain does not verify' USING ERRCODE='55000'; END IF;
 UPDATE public.mp_generation_control SET emergency_stop=false,stop_revision=stop_revision+1,stop_reason=NULL
  WHERE singleton AND emergency_stop AND stop_revision=p_expected RETURNING stop_revision INTO r;
 IF r IS NULL THEN RETURN NULL; END IF;
 PERFORM public.mp_generation_audit(NULL,NULL,'emergency-release',v_owner::text,jsonb_build_object('reason',trim(p_reason),'revision',r));
 RETURN r;
END $$;

-- Verified, complete historical exclusion import. Every digest of the pinned
-- manifest must be supplied, and their sorted set must hash to the pin.
CREATE OR REPLACE FUNCTION public.mp_generation_import_exclusions(p_manifest_sha text,p_digests text[]) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; c public.mp_generation_control%ROWTYPE; n integer; setsha text;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton FOR UPDATE;
 IF c.exclusion_manifest_sha IS NULL OR c.exclusion_set_sha IS NULL OR c.exclusion_record_count IS NULL THEN
  RAISE EXCEPTION 'no historical exclusion pin' USING ERRCODE='55000';
 END IF;
 IF p_manifest_sha IS DISTINCT FROM c.exclusion_manifest_sha THEN RAISE EXCEPTION 'manifest is not the pinned historical manifest' USING ERRCODE='22023'; END IF;
 IF p_digests IS NULL OR EXISTS(SELECT 1 FROM unnest(p_digests) d WHERE d IS NULL OR d !~ '^[a-f0-9]{64}$') THEN RAISE EXCEPTION 'digest list shape' USING ERRCODE='22023'; END IF;
 SELECT count(DISTINCT d),encode(sha256(convert_to(string_agg(DISTINCT d,E'\n' ORDER BY d),'UTF8')),'hex') INTO n,setsha FROM unnest(p_digests) d;
 IF n<>c.exclusion_record_count OR setsha IS DISTINCT FROM c.exclusion_set_sha THEN
  RAISE EXCEPTION 'historical manifest incomplete or altered (% digests)',n USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref)
  SELECT DISTINCT d,'historical','manifest '||p_manifest_sha FROM unnest(p_digests) d ON CONFLICT DO NOTHING;
 UPDATE public.mp_generation_control SET exclusions_imported=true WHERE singleton;
 PERFORM public.mp_generation_audit(NULL,NULL,'import-exclusions',v_owner::text,jsonb_build_object('manifest',p_manifest_sha,'records',n,'setSha',setsha));
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_exclude_digests(p_digests text[],p_reason text,p_evidence_ref text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; n integer;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF p_reason NOT IN ('historical','derivative') THEN RAISE EXCEPTION 'exclusion reason' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) SELECT DISTINCT d,p_reason,p_evidence_ref FROM unnest(p_digests) d ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM public.mp_generation_audit(NULL,NULL,'exclude-digests',v_owner::text,jsonb_build_object('count',n,'reason',p_reason,'evidence',p_evidence_ref));
 RETURN n;
END $$;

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

CREATE OR REPLACE FUNCTION public.mp_generation_record_oem_facade(p_oem text,p_facade text,p_evidence_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 INSERT INTO public.mp_generation_oem_facades(oem,facade_family,evidence_ref,recorded_by) VALUES(p_oem,p_facade,trim(p_evidence_ref),v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'record-oem-facade',v_owner::text,jsonb_build_object('oem',p_oem,'facade',p_facade,'evidence',trim(p_evidence_ref)));
 RETURN true;
END $$;

-- Slot registration: only a cell of the pinned composition matrix, with the
-- contract's composition hash, a calibrated camera and a non-excluded plate.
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

CREATE OR REPLACE FUNCTION public.mp_generation_withdraw_slot(p_slot uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF v IS NULL OR NOT (EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) OR EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v)) THEN
  RAISE EXCEPTION 'owner or reviewer required' USING ERRCODE='42501';
 END IF;
 IF p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 3 AND 256 THEN RAISE EXCEPTION 'withdrawal reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_generation_slots SET status='withdrawn' WHERE id=p_slot AND status IN ('pending','approved');
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.mp_generation_audit(NULL,NULL,'withdraw-slot',v::text,jsonb_build_object('slot',p_slot,'reason',trim(p_reason)));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_pin_catalog(p_oem text,p_model_year integer,p_model text,p_catalog_sha text,p_source_kind text,p_evidence_ref text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
  VALUES(p_oem,p_model_year,p_model,p_catalog_sha,p_source_kind,p_evidence_ref,v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'pin-catalog',v_owner::text,jsonb_build_object('oem',p_oem,'modelYear',p_model_year,'model',p_model,'catalogSha',p_catalog_sha,'source',p_source_kind));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_revoke_catalog(p_oem text,p_model_year integer,p_model text,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 UPDATE public.mp_generation_oem_catalogs SET status='revoked' WHERE oem=p_oem AND model_year=p_model_year AND model=p_model AND status='pinned';
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM public.mp_generation_audit(NULL,NULL,'revoke-catalog',v_owner::text,jsonb_build_object('oem',p_oem,'modelYear',p_model_year,'model',p_model,'reason',p_reason));
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_register_configuration(p_configuration_sha text,p_oem text,p_model_year integer,p_model text,
 p_source_kind text,p_source_document_sha text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; c public.mp_generation_oem_catalogs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 SELECT * INTO c FROM public.mp_generation_oem_catalogs WHERE oem=p_oem AND model_year=p_model_year AND model=p_model AND status='pinned';
 IF NOT FOUND THEN RAISE EXCEPTION 'no pinned authoritative catalog for this model' USING ERRCODE='55000'; END IF;
 IF public.mp_generation_digest_excluded(p_source_document_sha) OR public.mp_generation_digest_excluded(p_configuration_sha) THEN
  RAISE EXCEPTION 'excluded digest' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  VALUES(p_configuration_sha,p_oem,p_model_year,p_model,c.catalog_sha256,p_source_kind,p_source_document_sha,v_owner);
 PERFORM public.mp_generation_audit(NULL,NULL,'register-configuration',v_owner::text,jsonb_build_object('configurationSha',p_configuration_sha,'oem',p_oem,
  'model',p_model,'modelYear',p_model_year,'source',p_source_kind,'documentSha',p_source_document_sha,'catalogSha',c.catalog_sha256));
 RETURN true;
END $$;

-- Missing artwork: approved slots without approved artwork for this exact
-- configuration. The core is not callable by any API role.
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

-- Signed-in callers: owners and reviewers only.
CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots(p_oem text,p_configuration_sha text,p_manifest_revision text)
RETURNS TABLE(slot_id uuid,spec jsonb,reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT (EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) OR EXISTS(SELECT 1 FROM public.mp_generation_reviewers r WHERE r.user_id=v)) THEN
  RAISE EXCEPTION 'owner or reviewer required' USING ERRCODE='42501';
 END IF;
 RETURN QUERY SELECT * FROM public.mp_generation_missing_slots_core(p_oem,p_configuration_sha,p_manifest_revision);
END $$;

-- Trusted server only (EXECUTE granted to service_role alone).
CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots_service(p_oem text,p_configuration_sha text,p_manifest_revision text)
RETURNS TABLE(slot_id uuid,spec jsonb,reason text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT * FROM public.mp_generation_missing_slots_core(p_oem,p_configuration_sha,p_manifest_revision) $$;

-- Orphan reconciliation of the private generation prefix, set-based over the
-- supplied listing: no temporary or caller-resolvable relation. Reports only.
CREATE OR REPLACE FUNCTION public.mp_generation_reconcile_storage(p_objects jsonb)
RETURNS TABLE(kind text,storage_key text,sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE counts jsonb;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF jsonb_typeof(p_objects) IS DISTINCT FROM 'array' OR jsonb_array_length(p_objects)>100000 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_objects) e
   WHERE jsonb_typeof(e)<>'object' OR jsonb_typeof(e->'key')<>'string' OR jsonb_typeof(e->'private')<>'boolean' OR coalesce(e->>'sha256','') !~ '^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'storage listing shape' USING ERRCODE='22023';
 END IF;
 RETURN QUERY
  WITH l AS (SELECT e->>'key' AS k,e->>'sha256' AS s,(e->>'private')::boolean AS p FROM jsonb_array_elements(p_objects) e
             WHERE starts_with(e->>'key','mp-private/generation/'))
  SELECT 'orphan-object'::text,l.k,l.s FROM l WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.storage_key=l.k)
  UNION ALL
  SELECT 'missing-object',o.storage_key,o.result_sha FROM public.mp_generation_outputs o WHERE NOT EXISTS(SELECT 1 FROM l WHERE l.k=o.storage_key)
  UNION ALL
  SELECT 'mismatch',o.storage_key,l.s FROM public.mp_generation_outputs o JOIN l ON l.k=o.storage_key WHERE l.s<>o.result_sha OR NOT l.p
  ORDER BY 1,2;
 WITH l AS (SELECT e->>'key' AS k,e->>'sha256' AS s,(e->>'private')::boolean AS p FROM jsonb_array_elements(p_objects) e
            WHERE starts_with(e->>'key','mp-private/generation/'))
 SELECT jsonb_build_object(
  'orphans',(SELECT count(*) FROM l WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.storage_key=l.k)),
  'missing',(SELECT count(*) FROM public.mp_generation_outputs o WHERE NOT EXISTS(SELECT 1 FROM l WHERE l.k=o.storage_key)),
  'mismatch',(SELECT count(*) FROM public.mp_generation_outputs o JOIN l ON l.k=o.storage_key WHERE l.s<>o.result_sha OR NOT l.p)) INTO counts;
 PERFORM public.mp_generation_audit(NULL,NULL,'storage-reconcile','system',counts);
END $$;

ALTER TABLE public.mp_generation_native_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_composition_matrix ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_oem_facades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_calibrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_oem_catalogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_configuration_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_excluded_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_outputs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_native_profiles,public.mp_generation_composition_matrix,public.mp_generation_oem_facades,public.mp_generation_reviewers,
 public.mp_generation_calibrations,public.mp_generation_slots,public.mp_generation_oem_catalogs,public.mp_generation_configuration_evidence,
 public.mp_generation_excluded_digests,public.mp_generation_outputs
 FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_generation_slot_identity(jsonb),public.mp_generation_require_running(),public.mp_generation_require_reviewer(),
 public.mp_generation_digest_excluded(text),public.mp_generation_slot_for(jsonb),public.mp_generation_spec_admissible(jsonb),
 public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid),public.mp_generation_enqueue(uuid,text,jsonb),
 public.mp_generation_enqueue_replacement(uuid,text,uuid,text),
 public.mp_generation_required_lineage(jsonb),public.mp_generation_job_lineage(uuid,uuid),
 public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb),
 public.mp_generation_review(uuid,text,text),public.mp_generation_retire(uuid,text),
 public.mp_generation_emergency_stop(text),public.mp_generation_emergency_release(bigint,text),
 public.mp_generation_import_exclusions(text,text[]),public.mp_generation_exclude_digests(text[],text,text),
 public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text),public.mp_generation_approve_calibration(text),
 public.mp_generation_record_oem_facade(text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text),public.mp_generation_approve_slot(uuid),
 public.mp_generation_withdraw_slot(uuid,text),
 public.mp_generation_pin_catalog(text,integer,text,text,text,text),public.mp_generation_revoke_catalog(text,integer,text,text),
 public.mp_generation_register_configuration(text,text,integer,text,text,text),
 public.mp_generation_missing_slots_core(text,text,text),public.mp_generation_missing_slots(text,text,text),
 public.mp_generation_missing_slots_service(text,text,text),public.mp_generation_reconcile_storage(jsonb),
 public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text),public.mp_generation_claim(text,integer),
 public.mp_generation_mark_dispatched(uuid,uuid)
 FROM public,anon,authenticated,service_role;
-- The bare completion is not a server entry point: results are registered privately.
REVOKE ALL ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_generation_enqueue(uuid,text,jsonb),public.mp_generation_enqueue_replacement(uuid,text,uuid,text),
 public.mp_generation_review(uuid,text,text),public.mp_generation_retire(uuid,text),
 public.mp_generation_emergency_stop(text),public.mp_generation_emergency_release(bigint,text),
 public.mp_generation_import_exclusions(text,text[]),public.mp_generation_exclude_digests(text[],text,text),
 public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text),public.mp_generation_approve_calibration(text),
 public.mp_generation_record_oem_facade(text,text,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text,text),public.mp_generation_approve_slot(uuid),
 public.mp_generation_withdraw_slot(uuid,text),
 public.mp_generation_pin_catalog(text,integer,text,text,text,text),public.mp_generation_revoke_catalog(text,integer,text,text),
 public.mp_generation_register_configuration(text,text,integer,text,text,text),
 public.mp_generation_missing_slots(text,text,text),public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.mp_generation_claim(text,integer),public.mp_generation_mark_dispatched(uuid,uuid),
 public.mp_generation_job_lineage(uuid,uuid),
 public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb),
 public.mp_generation_reconcile_storage(jsonb),public.mp_generation_missing_slots_service(text,text,text)
 TO service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_native_profiles,public.mp_generation_composition_matrix,public.mp_generation_oem_facades,public.mp_generation_reviewers,public.mp_generation_calibrations,public.mp_generation_slots,public.mp_generation_oem_catalogs,public.mp_generation_configuration_evidence,public.mp_generation_excluded_digests,public.mp_generation_outputs FROM sandbox_exec';
END IF; END $$;
COMMIT;

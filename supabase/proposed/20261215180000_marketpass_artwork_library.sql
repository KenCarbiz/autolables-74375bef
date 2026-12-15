-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215100000_marketpass_consolidated_authority.
--
-- Central private artwork library for the new generation program. Five asset
-- kinds: OEM background masters, verified vehicle masters, calibrated vehicle
-- layers, native completed compositions and authorized delivery renditions.
-- Every asset has an immutable identity (its SHA-256, which is unique across the
-- library), provenance, native dimensions, the camera calibration revision it
-- was made under, an approval state and a version lineage. Nothing is deleted:
-- replacement registers a new version of the same lineage and approval retires
-- the old one with a reason. A digest of the historical archive or the
-- generation exclusion manifest can never be registered. Customer Room assets
-- are not admitted (held until their own design and contract are approved).
-- Library approval is not production eligibility; nothing here delivers.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_library_assets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind text NOT NULL CHECK (kind IN ('oem-background-master','vehicle-master','vehicle-layer','native-composition','delivery-rendition')),
 sha256 text NOT NULL UNIQUE CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 oem text NOT NULL CHECK (oem IN ('infiniti','nissan','hyundai','volkswagen')),
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 native_profile text REFERENCES public.mp_generation_native_profiles(device_profile),
 width integer NOT NULL CHECK (width BETWEEN 1 AND 20000),
 height integer NOT NULL CHECK (height BETWEEN 1 AND 20000),
 byte_count bigint NOT NULL CHECK (byte_count BETWEEN 1 AND 52428800),
 storage_key text NOT NULL UNIQUE,
 configuration_sha text CHECK (configuration_sha ~ '^[a-f0-9]{64}$'),
 camera_profile text REFERENCES public.mp_composition_camera_profiles(id),
 camera_revision bigint CHECK (camera_revision>=1),
 camera_fingerprint text CHECK (camera_fingerprint ~ '^[a-f0-9]{64}$'),
 background_sha text CHECK (background_sha ~ '^[a-f0-9]{64}$'),
 parent_id uuid REFERENCES public.mp_library_assets(id),
 lineage text NOT NULL CHECK (lineage ~ '^[a-f0-9]{64}$'),
 version integer NOT NULL CHECK (version>=1),
 supersedes uuid REFERENCES public.mp_library_assets(id),
 provenance jsonb NOT NULL CHECK (jsonb_typeof(provenance)='object'),
 state text NOT NULL DEFAULT 'registered' CHECK (state IN ('registered','verified','approved','retired')),
 registered_by uuid NOT NULL,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 verified_at timestamptz,
 approved_by uuid, approved_at timestamptz,
 retired_reason text CHECK (retired_reason IS NULL OR length(btrim(retired_reason)) BETWEEN 3 AND 256),
 retired_at timestamptz,
 UNIQUE (lineage,version),
 CHECK (storage_key='mp-private/library/'||kind||'/'||sha256||'.webp'),
 CHECK ((kind='oem-background-master')=(configuration_sha IS NULL)),
 CHECK ((kind='oem-background-master')=(camera_profile IS NULL) AND (camera_profile IS NULL)=(camera_revision IS NULL) AND (camera_revision IS NULL)=(camera_fingerprint IS NULL)),
 CHECK ((kind IN ('native-composition','delivery-rendition'))=(background_sha IS NOT NULL)),
 CHECK ((kind IN ('vehicle-master','vehicle-layer'))=(native_profile IS NULL)),
 CHECK ((kind IN ('oem-background-master','vehicle-master'))=(parent_id IS NULL)),
 CHECK ((supersedes IS NULL)=(version=1)),
 CHECK (approved_by IS NULL OR approved_by<>registered_by),
 CHECK ((approved_by IS NULL)=(approved_at IS NULL)),
 CHECK ((state='retired')=(retired_reason IS NOT NULL) AND (retired_reason IS NULL)=(retired_at IS NULL)),
 CHECK (state<>'approved' OR (approved_by IS NOT NULL AND verified_at IS NOT NULL)),
 CHECK (state<>'verified' OR verified_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_library_one_approved_per_lineage ON public.mp_library_assets(lineage) WHERE state='approved';
CREATE INDEX IF NOT EXISTS mp_library_assets_parent ON public.mp_library_assets(parent_id);
CREATE INDEX IF NOT EXISTS mp_library_assets_background ON public.mp_library_assets(background_sha);

CREATE TABLE IF NOT EXISTS public.mp_library_storage_checks (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 asset_id uuid NOT NULL REFERENCES public.mp_library_assets(id),
 outcome text NOT NULL CHECK (outcome IN ('matched','mismatch','missing')),
 observed_sha text CHECK (observed_sha ~ '^[a-f0-9]{64}$'),
 observed_bytes bigint CHECK (observed_bytes>=0),
 matched boolean GENERATED ALWAYS AS (outcome='matched') STORED,
 CHECK ((outcome='missing')=(observed_sha IS NULL AND observed_bytes IS NULL)),
 checked_by uuid NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS mp_library_storage_checks_latest ON public.mp_library_storage_checks(asset_id,id DESC);
ALTER TABLE public.mp_library_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_library_storage_checks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_library_assets, public.mp_library_storage_checks FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_library_assets, public.mp_library_storage_checks FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_library_assets, public.mp_library_storage_checks FROM authenticated'; END IF;
END $$;

-- Identity is frozen. Only the forward state machine may move:
-- registered -> verified -> approved -> retired, and any live state -> retired.
CREATE OR REPLACE FUNCTION public.mp_library_assets_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'library assets are never deleted; retire them' USING ERRCODE='42501'; END IF;
 IF (to_jsonb(NEW)-'state'-'verified_at'-'approved_by'-'approved_at'-'retired_reason'-'retired_at')
    IS DISTINCT FROM (to_jsonb(OLD)-'state'-'verified_at'-'approved_by'-'approved_at'-'retired_reason'-'retired_at')
  OR NOT ((OLD.state='registered' AND NEW.state IN ('verified','retired'))
       OR (OLD.state='verified' AND NEW.state IN ('approved','retired'))
       OR (OLD.state='approved' AND NEW.state='retired'))
  OR (OLD.verified_at IS NOT NULL AND NEW.verified_at IS DISTINCT FROM OLD.verified_at)
  OR (OLD.approved_by IS NOT NULL AND (NEW.approved_by IS DISTINCT FROM OLD.approved_by OR NEW.approved_at IS DISTINCT FROM OLD.approved_at)) THEN
  RAISE EXCEPTION 'library asset identity is immutable; only the forward state machine may change' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_library_assets_guard ON public.mp_library_assets;
CREATE TRIGGER mp_library_assets_guard BEFORE UPDATE OR DELETE ON public.mp_library_assets
 FOR EACH ROW EXECUTE FUNCTION public.mp_library_assets_guard();
DROP TRIGGER IF EXISTS mp_library_assets_no_truncate ON public.mp_library_assets;
CREATE TRIGGER mp_library_assets_no_truncate BEFORE TRUNCATE ON public.mp_library_assets
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
CREATE OR REPLACE FUNCTION public.mp_library_checks_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'storage checks are append-only' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_library_checks_guard ON public.mp_library_storage_checks;
CREATE TRIGGER mp_library_checks_guard BEFORE UPDATE OR DELETE ON public.mp_library_storage_checks
 FOR EACH ROW EXECUTE FUNCTION public.mp_library_checks_guard();
DROP TRIGGER IF EXISTS mp_library_checks_no_truncate ON public.mp_library_storage_checks;
CREATE TRIGGER mp_library_checks_no_truncate BEFORE TRUNCATE ON public.mp_library_storage_checks
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- The version lineage of an asset: everything that defines which slot of the
-- library it fills, so a replacement must fill exactly the same slot.
CREATE OR REPLACE FUNCTION public.mp_library_lineage(p_kind text,p_oem text,p_destination text,p_native_profile text,
 p_configuration_sha text,p_camera_profile text,p_background_lineage text,p_parent_lineage text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array('mp-library-lineage-v1',p_kind,p_oem,p_destination,p_native_profile,
  p_configuration_sha,p_camera_profile,p_background_lineage,p_parent_lineage)::text,'UTF8')),'hex') $$;

-- Whether the calibration an asset was made under is still the approved one.
CREATE OR REPLACE FUNCTION public.mp_library_calibration_current(p_profile text,p_revision bigint,p_fingerprint text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_profile IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_composition_camera_profiles k
  WHERE k.id=p_profile AND k.revision=p_revision AND public.mp_composition_camera_fingerprint(p_profile)=p_fingerprint) $$;

-- The approved background version a digest fills: an approved OEM plate for
-- Inventory, an approved slot for MarketPASS. NULL when neither authority
-- currently approves it.
CREATE OR REPLACE FUNCTION public.mp_library_background_version(p_sha text,p_oem text,p_destination text,p_native_profile text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE p_destination
  WHEN 'inventory' THEN (SELECT b.background_version FROM public.mp_generation_oem_backgrounds b WHERE b.background_sha=p_sha
    AND b.oem=p_oem AND b.device_profile=p_native_profile AND b.status='approved')
  WHEN 'marketpass' THEN (SELECT min(s.background_version) FROM public.mp_generation_slots s WHERE s.background_sha=p_sha
    AND s.destination='marketpass' AND s.device_profile=p_native_profile AND s.status='approved') END $$;

-- The latest physical readback of an asset matched its registered digest and
-- size. A failed or missing readback makes it unusable at once; a later exact
-- readback of the restored object makes it usable again. History is kept.
CREATE OR REPLACE FUNCTION public.mp_library_storage_ok(p_asset uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT c.outcome='matched' FROM public.mp_library_storage_checks c WHERE c.asset_id=p_asset ORDER BY c.id DESC LIMIT 1),false) $$;

-- Why an asset is not usable, or NULL when it is. The asset, every parent and
-- every background master it is composed on must be approved, physically
-- verified by their latest readback, made under the current camera
-- calibration, still approved by the plate or slot authority, and not
-- excluded. The first failing dependency is named.
CREATE OR REPLACE FUNCTION public.mp_library_blocker(p_asset uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH RECURSIVE chain AS (
  SELECT a.id,a.kind,a.sha256,a.state,a.oem,a.destination,a.native_profile,a.camera_profile,a.camera_revision,a.camera_fingerprint,a.parent_id,a.background_sha,
   0 AS depth,'self'::text AS via FROM public.mp_library_assets a WHERE a.id=p_asset
  UNION ALL
  SELECT p.id,p.kind,p.sha256,p.state,p.oem,p.destination,p.native_profile,p.camera_profile,p.camera_revision,p.camera_fingerprint,p.parent_id,p.background_sha,
   c.depth+1,CASE WHEN p.id=c.parent_id THEN 'parent' ELSE 'background' END
  FROM chain c JOIN public.mp_library_assets p
   ON p.id=c.parent_id OR (c.background_sha IS NOT NULL AND p.sha256=c.background_sha AND p.kind='oem-background-master')
  WHERE c.depth<8),
 reasons AS (
  SELECT c.depth,c.via,c.kind,CASE
   WHEN c.state<>'approved' THEN 'not-approved'
   WHEN public.mp_generation_digest_excluded(c.sha256) THEN 'excluded-digest'
   WHEN NOT public.mp_library_storage_ok(c.id) THEN 'storage-unverified'
   WHEN c.camera_profile IS NOT NULL AND NOT public.mp_library_calibration_current(c.camera_profile,c.camera_revision,c.camera_fingerprint) THEN 'calibration-superseded'
   WHEN c.kind='oem-background-master' AND public.mp_library_background_version(c.sha256,c.oem,c.destination,c.native_profile) IS NULL THEN 'plate-or-slot-withdrawn'
   END AS why FROM chain c)
 SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM chain) THEN 'unknown-asset'
  ELSE (SELECT r.why||CASE WHEN r.depth=0 THEN '' ELSE ':'||r.via||':'||r.kind END FROM reasons r WHERE r.why IS NOT NULL ORDER BY r.depth,r.via LIMIT 1) END $$;

CREATE OR REPLACE FUNCTION public.mp_library_usable(p_asset uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT public.mp_library_blocker(p_asset) IS NULL $$;

CREATE OR REPLACE FUNCTION public.mp_library_register(p_actor uuid,p_kind text,p_sha text,p_oem text,p_destination text,
 p_native_profile text,p_width integer,p_height integer,p_byte_count bigint,p_configuration_sha text,p_camera_profile text,
 p_background_sha text,p_parent uuid,p_provenance jsonb,p_supersedes uuid DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE np public.mp_generation_native_profiles%ROWTYPE; par public.mp_library_assets%ROWTYPE; bg public.mp_library_assets%ROWTYPE;
 old public.mp_library_assets%ROWTYPE; v_bgver text; v_rev bigint; v_fp text; v_lineage text; v_version integer:=1; v_src text; v_id uuid;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor required' USING ERRCODE='22023'; END IF;
 IF p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'asset digest invalid' USING ERRCODE='22023'; END IF;
 IF public.mp_generation_digest_excluded(p_sha) THEN RAISE EXCEPTION 'historical-or-excluded-digest' USING ERRCODE='42501'; END IF;
 IF p_destination IS DISTINCT FROM 'inventory' AND p_destination IS DISTINCT FROM 'marketpass' THEN
  RAISE EXCEPTION 'destination not admitted (Customer Room is held)' USING ERRCODE='42501'; END IF;
 IF p_kind IN ('vehicle-master','vehicle-layer') THEN
  IF p_native_profile IS NOT NULL THEN RAISE EXCEPTION 'vehicle sources carry no device profile' USING ERRCODE='22023'; END IF;
 ELSE
  SELECT * INTO np FROM public.mp_generation_native_profiles WHERE device_profile=p_native_profile;
  IF NOT FOUND OR np.destination<>p_destination THEN RAISE EXCEPTION 'native profile not of this destination' USING ERRCODE='22023'; END IF;
  IF np.width<>p_width OR np.height<>p_height THEN
   IF p_kind<>'delivery-rendition' THEN RAISE EXCEPTION 'not the native canvas' USING ERRCODE='22023'; END IF;
  END IF;
 END IF;
 -- Provenance: who made it, by which route, for which kind.
 v_src:=p_provenance->>'source';
 IF NOT ((p_kind='oem-background-master' AND v_src='manual-intake')
      OR (p_kind='vehicle-master' AND v_src IN ('manual-intake','generation-output'))
      OR (p_kind='native-composition' AND v_src IN ('manual-intake','generation-output'))
      OR (p_kind IN ('vehicle-layer','delivery-rendition') AND v_src='derived')) THEN
  RAISE EXCEPTION 'provenance route not allowed for this kind' USING ERRCODE='22023'; END IF;
 IF v_src='manual-intake' AND (coalesce(p_provenance->>'evidence_sha256','') !~ '^[a-f0-9]{64}$' OR length(btrim(coalesce(p_provenance->>'intake_ref','')))<3) THEN
  RAISE EXCEPTION 'manual intake needs an evidence digest and intake reference' USING ERRCODE='22023'; END IF;
 IF v_src='manual-intake' AND public.mp_generation_digest_excluded(p_provenance->>'evidence_sha256') THEN
  RAISE EXCEPTION 'historical-or-excluded-digest' USING ERRCODE='42501'; END IF;
 IF v_src='generation-output' AND NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o
   WHERE o.id::text=p_provenance->>'output_id' AND o.result_sha=p_sha AND o.state='approved' AND o.configuration_sha=p_configuration_sha) THEN
  RAISE EXCEPTION 'no approved generation output for this digest' USING ERRCODE='42501'; END IF;
 IF v_src='derived' AND (p_provenance->>'parent_sha') IS DISTINCT FROM (SELECT sha256 FROM public.mp_library_assets WHERE id=p_parent) THEN
  RAISE EXCEPTION 'derivation must name its parent digest' USING ERRCODE='22023'; END IF;

 IF p_kind='oem-background-master' THEN
  IF p_configuration_sha IS NOT NULL OR p_camera_profile IS NOT NULL OR p_background_sha IS NOT NULL OR p_parent IS NOT NULL THEN
   RAISE EXCEPTION 'a background master stands alone' USING ERRCODE='22023'; END IF;
  v_bgver:=public.mp_library_background_version(p_sha,p_oem,p_destination,p_native_profile);
  IF v_bgver IS NULL THEN
   RAISE EXCEPTION 'no approved OEM plate or MarketPASS slot for this digest, OEM and profile' USING ERRCODE='42501'; END IF;
  IF p_destination='inventory' AND NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_backgrounds b WHERE b.background_sha=p_sha AND b.width=p_width AND b.height=p_height) THEN
   RAISE EXCEPTION 'not the native canvas of the approved plate' USING ERRCODE='22023'; END IF;
  -- The background version is part of the lineage: a daylight plate never
  -- replaces a dusk plate, and a straight-on plate never replaces an angled one.
  v_lineage:=public.mp_library_lineage(p_kind,p_oem,p_destination,p_native_profile||'#'||v_bgver,NULL,NULL,NULL,NULL);
 ELSE
  IF NOT EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence c WHERE c.configuration_sha=p_configuration_sha AND c.oem=p_oem) THEN
   RAISE EXCEPTION 'configuration not verified for this OEM' USING ERRCODE='42501'; END IF;
  v_fp:=public.mp_composition_camera_fingerprint(p_camera_profile);
  SELECT revision INTO v_rev FROM public.mp_composition_camera_profiles WHERE id=p_camera_profile;
  IF v_fp IS NULL THEN RAISE EXCEPTION 'camera-not-calibrated' USING ERRCODE='42501'; END IF;
  IF p_kind='vehicle-master' THEN
   IF p_parent IS NOT NULL OR p_background_sha IS NOT NULL THEN RAISE EXCEPTION 'a vehicle master stands alone' USING ERRCODE='22023'; END IF;
   v_lineage:=public.mp_library_lineage(p_kind,p_oem,p_destination,NULL,p_configuration_sha,p_camera_profile,NULL,NULL);
  ELSE
   SELECT * INTO par FROM public.mp_library_assets WHERE id=p_parent;
   IF NOT FOUND OR par.state<>'approved' THEN RAISE EXCEPTION 'unauthorized derivative: parent not approved' USING ERRCODE='42501'; END IF;
   IF NOT public.mp_library_usable(par.id) THEN RAISE EXCEPTION 'unauthorized derivative: parent not usable (%)',public.mp_library_blocker(par.id) USING ERRCODE='42501'; END IF;
   IF par.oem<>p_oem OR par.configuration_sha<>p_configuration_sha OR par.camera_profile<>p_camera_profile OR par.destination<>p_destination THEN
    RAISE EXCEPTION 'cross-OEM or cross-configuration substitution' USING ERRCODE='42501'; END IF;
   IF par.camera_revision<>v_rev OR par.camera_fingerprint<>v_fp THEN RAISE EXCEPTION 'parent made under a superseded calibration' USING ERRCODE='42501'; END IF;
   IF p_kind IN ('vehicle-layer','native-composition') AND par.kind<>'vehicle-master' THEN RAISE EXCEPTION 'parent must be a vehicle master' USING ERRCODE='22023'; END IF;
   IF p_kind='vehicle-layer' AND p_background_sha IS NOT NULL THEN RAISE EXCEPTION 'a vehicle layer carries no background' USING ERRCODE='22023'; END IF;
   IF p_kind='native-composition' THEN
    SELECT * INTO bg FROM public.mp_library_assets WHERE sha256=p_background_sha AND kind='oem-background-master';
    IF NOT FOUND OR bg.state<>'approved' THEN RAISE EXCEPTION 'background master not approved in the library' USING ERRCODE='42501'; END IF;
    IF NOT public.mp_library_usable(bg.id) THEN RAISE EXCEPTION 'background master not usable (%)',public.mp_library_blocker(bg.id) USING ERRCODE='42501'; END IF;
    IF bg.oem<>p_oem OR bg.destination<>p_destination OR bg.native_profile<>p_native_profile THEN
     RAISE EXCEPTION 'cross-OEM or cross-profile background' USING ERRCODE='42501'; END IF;
    v_lineage:=public.mp_library_lineage(p_kind,p_oem,p_destination,p_native_profile,p_configuration_sha,p_camera_profile,bg.lineage,par.lineage);
   ELSIF p_kind='vehicle-layer' THEN
    v_lineage:=public.mp_library_lineage(p_kind,p_oem,p_destination,NULL,p_configuration_sha,p_camera_profile,NULL,par.lineage);
   ELSE
    IF par.kind<>'native-composition' THEN RAISE EXCEPTION 'a rendition derives from a native composition' USING ERRCODE='22023'; END IF;
    IF par.native_profile<>p_native_profile OR par.background_sha<>p_background_sha THEN
     RAISE EXCEPTION 'a rendition keeps its composition profile and background' USING ERRCODE='42501'; END IF;
    IF p_width>par.width OR p_height>par.height OR p_width::bigint*par.height<>p_height::bigint*par.width THEN
     RAISE EXCEPTION 'a rendition may only scale down at the native aspect ratio' USING ERRCODE='22023'; END IF;
    v_lineage:=public.mp_library_lineage(p_kind,p_oem,p_destination,p_native_profile||'@'||p_width||'x'||p_height,p_configuration_sha,p_camera_profile,NULL,par.lineage);
   END IF;
  END IF;
 END IF;

 PERFORM pg_advisory_xact_lock(hashtextextended('mp-library:'||v_lineage,0));
 IF p_supersedes IS NULL THEN
  IF EXISTS(SELECT 1 FROM public.mp_library_assets WHERE lineage=v_lineage AND state<>'retired') THEN
   RAISE EXCEPTION 'duplicate master: this lineage already has a live asset; register a replacement' USING ERRCODE='23505'; END IF;
  SELECT coalesce(max(version),0)+1 INTO v_version FROM public.mp_library_assets WHERE lineage=v_lineage;
  IF v_version>1 THEN RAISE EXCEPTION 'a retired lineage continues only as a replacement' USING ERRCODE='22023'; END IF;
 ELSE
  SELECT * INTO old FROM public.mp_library_assets WHERE id=p_supersedes;
  IF NOT FOUND OR old.lineage<>v_lineage THEN RAISE EXCEPTION 'a replacement must fill the same lineage' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM public.mp_library_assets WHERE lineage=v_lineage AND state IN ('registered','verified')) THEN
   RAISE EXCEPTION 'a replacement is already pending for this lineage' USING ERRCODE='23505'; END IF;
  SELECT max(version)+1 INTO v_version FROM public.mp_library_assets WHERE lineage=v_lineage;
 END IF;

 INSERT INTO public.mp_library_assets(kind,sha256,oem,destination,native_profile,width,height,byte_count,storage_key,configuration_sha,
  camera_profile,camera_revision,camera_fingerprint,background_sha,parent_id,lineage,version,supersedes,provenance,registered_by)
 VALUES (p_kind,p_sha,p_oem,p_destination,p_native_profile,p_width,p_height,p_byte_count,'mp-private/library/'||p_kind||'/'||p_sha||'.webp',
  p_configuration_sha,p_camera_profile,CASE WHEN p_camera_profile IS NULL THEN NULL ELSE v_rev END,v_fp,p_background_sha,p_parent,
  v_lineage,v_version,p_supersedes,p_provenance,p_actor)
 RETURNING id INTO v_id;
 RETURN v_id;
END $$;

-- Physical readback of the stored object; every check is kept. A NULL
-- observed digest records the object as missing.
CREATE OR REPLACE FUNCTION public.mp_library_record_readback(p_actor uuid,p_asset uuid,p_observed_sha text,p_observed_bytes bigint)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.mp_library_assets%ROWTYPE; v text;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor required' USING ERRCODE='22023'; END IF;
 IF (p_observed_sha IS NULL)<>(p_observed_bytes IS NULL) THEN RAISE EXCEPTION 'a readback is a digest and a size, or missing' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.mp_library_assets WHERE id=p_asset FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown asset' USING ERRCODE='22023'; END IF;
 v:=CASE WHEN p_observed_sha IS NULL THEN 'missing' WHEN p_observed_sha=a.sha256 AND p_observed_bytes=a.byte_count THEN 'matched' ELSE 'mismatch' END;
 INSERT INTO public.mp_library_storage_checks(asset_id,outcome,observed_sha,observed_bytes,checked_by) VALUES (a.id,v,p_observed_sha,p_observed_bytes,p_actor);
 IF v<>'matched' THEN RETURN v; END IF;
 IF a.state='registered' THEN UPDATE public.mp_library_assets SET state='verified',verified_at=clock_timestamp() WHERE id=a.id; END IF;
 RETURN 'verified';
END $$;

-- Record a whole storage listing as physical readbacks of every live asset:
-- absent objects are recorded missing, differing ones mismatched, exact ones
-- matched. Returns the count of each outcome. Retired assets are reported by
-- mp_library_reconcile_storage but not re-verified here.
CREATE OR REPLACE FUNCTION public.mp_library_record_listing(p_actor uuid,p_listing jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r record; out jsonb:='{"matched":0,"mismatch":0,"missing":0}'; v text;
BEGIN
 IF p_actor IS NULL OR jsonb_typeof(p_listing) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'actor and listing array required' USING ERRCODE='22023'; END IF;
 FOR r IN SELECT a.id,l.s,l.b FROM public.mp_library_assets a
   LEFT JOIN (SELECT DISTINCT ON (e->>'key') e->>'key' AS k,e->>'sha256' AS s,(e->>'byte_count')::bigint AS b FROM jsonb_array_elements(p_listing) e ORDER BY e->>'key') l
   ON l.k=a.storage_key WHERE a.state<>'retired' ORDER BY a.id LOOP
  v:=public.mp_library_record_readback(p_actor,r.id,r.s,CASE WHEN r.s IS NULL THEN NULL ELSE coalesce(r.b,-1) END);
  v:=CASE v WHEN 'verified' THEN 'matched' ELSE v END;
  out:=jsonb_set(out,ARRAY[v],to_jsonb((out->>v)::int+1));
 END LOOP;
 RETURN out;
END $$;

-- Independent approval; approving a replacement retires the version it replaces.
CREATE OR REPLACE FUNCTION public.mp_library_approve(p_actor uuid,p_asset uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE a public.mp_library_assets%ROWTYPE;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'actor required' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM public.mp_library_assets WHERE id=p_asset;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown asset' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-library:'||a.lineage,0));
 SELECT * INTO a FROM public.mp_library_assets WHERE id=p_asset FOR UPDATE;
 IF a.state<>'verified' THEN RAISE EXCEPTION 'only a read-back verified asset can be approved' USING ERRCODE='55000'; END IF;
 IF p_actor=a.registered_by THEN RAISE EXCEPTION 'approval must be independent of registration' USING ERRCODE='42501'; END IF;
 IF NOT public.mp_library_storage_ok(a.id) THEN
  RAISE EXCEPTION 'latest storage readback did not match' USING ERRCODE='55000'; END IF;
 IF public.mp_generation_digest_excluded(a.sha256) THEN RAISE EXCEPTION 'historical-or-excluded-digest' USING ERRCODE='42501'; END IF;
 IF a.camera_profile IS NOT NULL AND NOT public.mp_library_calibration_current(a.camera_profile,a.camera_revision,a.camera_fingerprint) THEN
  RAISE EXCEPTION 'calibration-superseded' USING ERRCODE='55000'; END IF;
 IF a.parent_id IS NOT NULL AND NOT public.mp_library_usable(a.parent_id) THEN RAISE EXCEPTION 'parent no longer usable (%)',public.mp_library_blocker(a.parent_id) USING ERRCODE='55000'; END IF;
 IF a.kind='oem-background-master' AND public.mp_library_background_version(a.sha256,a.oem,a.destination,a.native_profile) IS NULL THEN
  RAISE EXCEPTION 'plate or slot no longer approved' USING ERRCODE='55000'; END IF;
 IF a.background_sha IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.mp_library_assets b WHERE b.sha256=a.background_sha AND b.kind='oem-background-master'
   AND public.mp_library_usable(b.id)) THEN
  RAISE EXCEPTION 'background master no longer approved' USING ERRCODE='55000'; END IF;
 UPDATE public.mp_library_assets SET state='retired',retired_reason='superseded by '||a.id::text,retired_at=clock_timestamp()
  WHERE lineage=a.lineage AND state='approved' AND id<>a.id;
 UPDATE public.mp_library_assets SET state='approved',approved_by=p_actor,approved_at=clock_timestamp() WHERE id=a.id;
 RETURN 'approved';
END $$;

CREATE OR REPLACE FUNCTION public.mp_library_retire(p_actor uuid,p_asset uuid,p_reason text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF p_actor IS NULL OR length(btrim(coalesce(p_reason,'')))<3 THEN RAISE EXCEPTION 'actor and reason required' USING ERRCODE='22023'; END IF;
 UPDATE public.mp_library_assets SET state='retired',retired_reason=left(p_reason,256),retired_at=clock_timestamp()
  WHERE id=p_asset AND state<>'retired';
 RETURN CASE WHEN FOUND THEN 'retired' ELSE 'unchanged' END;
END $$;

-- Orphan reconciliation against a private storage listing
-- [{"key":..., "sha256":..., "byte_count":...}]. Report only; nothing is
-- deleted or re-pointed. Retired assets must still be present in storage.
CREATE OR REPLACE FUNCTION public.mp_library_reconcile_storage(p_listing jsonb)
RETURNS TABLE(finding text,storage_key text,detail text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH l AS (SELECT DISTINCT ON (e->>'key') e->>'key' AS k, e->>'sha256' AS s, (e->>'byte_count')::bigint AS b
            FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_listing)='array' THEN p_listing ELSE '[]'::jsonb END) e
            WHERE e->>'key' LIKE 'mp-private/library/%' ORDER BY e->>'key')
 SELECT 'orphan-object', l.k, 'stored object has no library asset' FROM l
  WHERE NOT EXISTS(SELECT 1 FROM public.mp_library_assets a WHERE a.storage_key=l.k)
 UNION ALL SELECT 'missing-object', a.storage_key, a.kind||' '||a.state FROM public.mp_library_assets a
  WHERE NOT EXISTS(SELECT 1 FROM l WHERE l.k=a.storage_key)
 UNION ALL SELECT 'digest-mismatch', a.storage_key, 'listed '||coalesce(l.s,'?')||' bytes '||coalesce(l.b::text,'?')
  FROM public.mp_library_assets a JOIN l ON l.k=a.storage_key WHERE l.s IS DISTINCT FROM a.sha256 OR l.b IS DISTINCT FROM a.byte_count
 ORDER BY 1,2 $$;

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY[
  'public.mp_library_lineage(text,text,text,text,text,text,text,text)',
  'public.mp_library_calibration_current(text,bigint,text)',
  'public.mp_library_background_version(text,text,text,text)',
  'public.mp_library_storage_ok(uuid)',
  'public.mp_library_blocker(uuid)',
  'public.mp_library_usable(uuid)',
  'public.mp_library_record_listing(uuid,jsonb)',
  'public.mp_library_register(uuid,text,text,text,text,text,integer,integer,bigint,text,text,text,uuid,jsonb,uuid)',
  'public.mp_library_record_readback(uuid,uuid,text,bigint)',
  'public.mp_library_approve(uuid,uuid)',
  'public.mp_library_retire(uuid,uuid,text)',
  'public.mp_library_reconcile_storage(jsonb)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM authenticated'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO service_role'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.mp_library_assets_guard(), public.mp_library_checks_guard() FROM PUBLIC;

COMMIT;

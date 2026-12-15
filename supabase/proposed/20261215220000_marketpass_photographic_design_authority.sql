-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215200000_marketpass_camera_design_authority.
--
-- Photographic design authority for buildings, Sport steering and the ten
-- compositions (MP-01..04, CR-01..02, RI-01..04). Each is an immutable,
-- numbered revision that a Super Admin proposes and a different Super Admin
-- certifies against an evidence digest. Rules:
--  * Revisions only move forward. Restoring an older design is a NEW revision
--    copied from it, certified again; a superseded revision is never revived.
--  * A composition can only be certified when every revision it names (camera
--    design targets, building, steering) is the one currently certified, and
--    it becomes ineligible as soon as any of them is superseded.
--  * Building families keep their approved appearance: the MarketPASS building
--    is rear-right with its roofline rising to the upper right; Inventory
--    frontal and off-angle are their own families; Customer Room is
--    panoramic with the open landscape on the left and a smaller vehicle on
--    the right, and stays held.
--  * Sport steering must be Ackermann-consistent on both front wheels with the
--    rear wheels aligned to the body.
--  * Nothing here activates generation, publishes artwork or marks a
--    measurement verified; eligibility also requires verified calibration,
--    which no proposed or image-estimated value can provide.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_photographic_design_revisions (
 kind text NOT NULL CHECK (kind IN ('building','steering','composition','lighting','season','native-profile')),
 subject text NOT NULL,
 revision integer NOT NULL CHECK (revision>=1),
 spec jsonb NOT NULL CHECK (jsonb_typeof(spec)='object' AND octet_length(spec::text)<=16384),
 spec_sha256 text NOT NULL CHECK (spec_sha256 ~ '^[a-f0-9]{64}$'),
 depends_on jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(depends_on)='array'),
 restored_from integer CHECK (restored_from IS NULL OR restored_from<revision),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 256),
 authored_by uuid NOT NULL,
 authored_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','certified','superseded','rejected')),
 certified_by uuid, certified_at timestamptz,
 certification_evidence_sha256 text CHECK (certification_evidence_sha256 ~ '^[a-f0-9]{64}$'),
 PRIMARY KEY (kind,subject,revision),
 CHECK (CASE WHEN kind='composition' THEN subject ~ '^(MP-0[1-4]|CR-0[12]|RI-0[1-4])$' ELSE subject ~ '^[a-z0-9][a-z0-9-]{1,62}$' END),
 CHECK ((status IN ('certified','superseded'))=(certified_by IS NOT NULL AND certified_at IS NOT NULL AND certification_evidence_sha256 IS NOT NULL)),
 CHECK (certified_by IS NULL OR certified_by<>authored_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_photo_design_one_certified ON public.mp_photographic_design_revisions(kind,subject) WHERE status='certified';
CREATE UNIQUE INDEX IF NOT EXISTS mp_photo_design_one_proposed ON public.mp_photographic_design_revisions(kind,subject) WHERE status='proposed';
ALTER TABLE public.mp_photographic_design_revisions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photographic_design_revisions FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_photographic_design_revisions FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_photographic_design_revisions FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON public.mp_photographic_design_revisions FROM sandbox_exec'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON public.mp_photographic_design_revisions FROM service_role'; END IF;
END $$;

-- Every row is born proposed, as the next revision, with an honest restore
-- link. Certification is only reachable through the certify function.
CREATE OR REPLACE FUNCTION public.mp_photo_design_insert_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE cur integer; src jsonb;
BEGIN
 IF NEW.status<>'proposed' OR NEW.certified_by IS NOT NULL OR NEW.certified_at IS NOT NULL OR NEW.certification_evidence_sha256 IS NOT NULL THEN
  RAISE EXCEPTION 'a design revision starts as a proposal' USING ERRCODE='42501'; END IF;
 SELECT coalesce(max(revision),0) INTO cur FROM public.mp_photographic_design_revisions WHERE kind=NEW.kind AND subject=NEW.subject;
 IF NEW.revision<>cur+1 THEN RAISE EXCEPTION 'design revisions are numbered consecutively' USING ERRCODE='42501'; END IF;
 IF NEW.spec_sha256<>encode(sha256(convert_to(NEW.spec::text,'UTF8')),'hex') THEN RAISE EXCEPTION 'spec digest does not match the spec' USING ERRCODE='42501'; END IF;
 IF NEW.restored_from IS NOT NULL THEN
  SELECT spec INTO src FROM public.mp_photographic_design_revisions WHERE kind=NEW.kind AND subject=NEW.subject AND revision=NEW.restored_from AND status IN ('certified','superseded');
  IF NOT FOUND OR src IS DISTINCT FROM NEW.spec THEN RAISE EXCEPTION 'a restore must copy a previously certified revision exactly' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_photo_design_insert_guard ON public.mp_photographic_design_revisions;
CREATE TRIGGER mp_photo_design_insert_guard BEFORE INSERT ON public.mp_photographic_design_revisions
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_design_insert_guard();

CREATE OR REPLACE FUNCTION public.mp_photo_design_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP<>'UPDATE'
  OR (to_jsonb(NEW)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256')
     IS DISTINCT FROM (to_jsonb(OLD)-'status'-'certified_by'-'certified_at'-'certification_evidence_sha256')
  OR NOT ((OLD.status='proposed' AND NEW.status IN ('certified','rejected')) OR (OLD.status='certified' AND NEW.status='superseded'))
  OR (OLD.status='certified' AND (NEW.certified_by,NEW.certified_at,NEW.certification_evidence_sha256)
      IS DISTINCT FROM (OLD.certified_by,OLD.certified_at,OLD.certification_evidence_sha256)) THEN
  RAISE EXCEPTION 'photographic design revisions are immutable' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS mp_photo_design_guard ON public.mp_photographic_design_revisions;
CREATE TRIGGER mp_photo_design_guard BEFORE UPDATE OR DELETE ON public.mp_photographic_design_revisions
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_design_guard();
DROP TRIGGER IF EXISTS mp_photo_design_no_truncate ON public.mp_photographic_design_revisions;
CREATE TRIGGER mp_photo_design_no_truncate BEFORE TRUNCATE ON public.mp_photographic_design_revisions
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

CREATE OR REPLACE FUNCTION public.mp_jsonb_keys(p jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k $$;

-- Every listed key must be a JSON number (null, strings and other types fail
-- closed, so a JSON null can never skip a range check).
CREATE OR REPLACE FUNCTION public.mp_jsonb_all_numbers(p jsonb,p_keys text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(bool_and(jsonb_typeof(p->k)='number'),true) FROM unnest(p_keys) k $$;  -- an empty key list asks for nothing
CREATE OR REPLACE FUNCTION public.mp_jsonb_all_strings(p jsonb,p_keys text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT coalesce(bool_and(jsonb_typeof(p->k)='string'),true) FROM unnest(p_keys) k $$;

-- Shape and appearance rules per kind. Raises 22023 with the rule broken.
CREATE OR REPLACE FUNCTION public.mp_photo_design_validate(p_kind text,p_subject text,p_spec jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE fam text; o numeric; i numeric; wb numeric; tr numeric; ackermann numeric; dep jsonb:='[]'::jsonb;
BEGIN
 IF p_kind='building' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['facadeYawToImagePlaneDeg','family','heightM','oem','projectedRooflineDeg','referenceSha256'] THEN
   RAISE EXCEPTION 'invalid building spec' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_numbers(p_spec,ARRAY['facadeYawToImagePlaneDeg','heightM','projectedRooflineDeg'])
     OR NOT public.mp_jsonb_all_strings(p_spec,ARRAY['family','oem','referenceSha256']) THEN
   RAISE EXCEPTION 'invalid building spec' USING ERRCODE='22023'; END IF;
  fam:=p_spec->>'family';
  IF (p_spec->>'referenceSha256') !~ '^[a-f0-9]{64}$' OR (p_spec->>'oem') !~ '^[a-z0-9-]{2,32}$' THEN
   RAISE EXCEPTION 'invalid building spec' USING ERRCODE='22023'; END IF;
  -- single-storey showroom envelope: a projection that needs a taller facade is not a showroom
  IF (p_spec->>'heightM')::numeric NOT BETWEEN 4 AND 12 THEN
   RAISE EXCEPTION 'showroom height must be within the 4-12 m comparison envelope' USING ERRCODE='22023'; END IF;
  IF fam='marketpass-rear-right' THEN
   IF NOT ((p_spec->>'projectedRooflineDeg')::numeric>0 AND (p_spec->>'facadeYawToImagePlaneDeg')::numeric BETWEEN 45 AND 89) THEN
    RAISE EXCEPTION 'the MarketPASS building is rear-right with its roofline rising to the upper right' USING ERRCODE='22023'; END IF;
  ELSIF fam='inventory-frontal' THEN
   IF NOT (abs((p_spec->>'facadeYawToImagePlaneDeg')::numeric)<=1 AND abs((p_spec->>'projectedRooflineDeg')::numeric)<=1) THEN
    RAISE EXCEPTION 'the Inventory frontal building faces the camera' USING ERRCODE='22023'; END IF;
  ELSIF fam='inventory-off-angle' THEN
   IF NOT ((p_spec->>'facadeYawToImagePlaneDeg')::numeric BETWEEN 5 AND 45 AND (p_spec->>'projectedRooflineDeg')::numeric<=0) THEN
    RAISE EXCEPTION 'the Inventory off-angle building has its corner on the left and its roofline receding right' USING ERRCODE='22023'; END IF;
  ELSIF fam='customer-room-panoramic' THEN
   IF NOT ((p_spec->>'projectedRooflineDeg')::numeric>0) THEN
    RAISE EXCEPTION 'the Customer Room building sits right with its roofline rising to the upper right' USING ERRCODE='22023'; END IF;
  ELSE
   RAISE EXCEPTION 'unknown building family' USING ERRCODE='22023';
  END IF;
 ELSIF p_kind='steering' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['innerDeg','outerDeg','rearDeg','trackM','wheelbaseM'] THEN
   RAISE EXCEPTION 'invalid steering spec' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_numbers(p_spec,ARRAY['innerDeg','outerDeg','rearDeg','trackM','wheelbaseM']) THEN
   RAISE EXCEPTION 'invalid steering spec' USING ERRCODE='22023'; END IF;
  o:=(p_spec->>'outerDeg')::numeric; i:=(p_spec->>'innerDeg')::numeric; wb:=(p_spec->>'wheelbaseM')::numeric; tr:=(p_spec->>'trackM')::numeric;
  IF o NOT IN (12,15,20,22) THEN RAISE EXCEPTION 'Sport steering candidates are 12, 15, 20 and 22 degrees' USING ERRCODE='22023'; END IF;
  IF (p_spec->>'rearDeg')::numeric<>0 THEN RAISE EXCEPTION 'rear wheels stay aligned with the body' USING ERRCODE='22023'; END IF;
  IF wb NOT BETWEEN 2 AND 4 OR tr NOT BETWEEN 1.2 AND 2.2 THEN RAISE EXCEPTION 'invalid steering spec' USING ERRCODE='22023'; END IF;
  ackermann:=degrees(atan(wb/(wb/tan(radians(o))-tr)));
  IF abs(i-ackermann)>0.05 THEN
   RAISE EXCEPTION 'inner wheel angle must follow Ackermann geometry (expected % deg)',round(ackermann,3) USING ERRCODE='22023'; END IF;
 ELSIF p_kind='composition' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['buildingRevision','buildingSubject','cameraProfile','cameraRevision','lighting','lightingRevision','nativeProfile','nativeProfileRevision','placement','proofSha256','steeringRevision','steeringSubject'] THEN
   RAISE EXCEPTION 'invalid composition spec' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_numbers(p_spec,ARRAY['buildingRevision','cameraRevision','lightingRevision','nativeProfileRevision'])
     OR NOT public.mp_jsonb_all_strings(p_spec,ARRAY['buildingSubject','cameraProfile','lighting','nativeProfile','placement','proofSha256'])
     OR jsonb_typeof(p_spec->'steeringSubject') NOT IN ('string','null') OR jsonb_typeof(p_spec->'steeringRevision') NOT IN ('number','null') THEN
   RAISE EXCEPTION 'invalid composition spec' USING ERRCODE='22023'; END IF;
  IF (p_spec->>'proofSha256') !~ '^[a-f0-9]{64}$' OR (p_spec->>'nativeProfile') !~ '^[a-z0-9-]{2,64}$' THEN RAISE EXCEPTION 'invalid composition spec' USING ERRCODE='22023'; END IF;
  IF p_subject LIKE 'MP-%' AND NOT (p_spec->>'cameraProfile'='mp-locked-straight' AND p_spec->>'lighting' IN ('daylight','dusk') AND p_spec->>'placement' IN ('centered','right')
     AND (p_spec->>'lighting')=(CASE WHEN p_subject IN ('MP-01','MP-02') THEN 'dusk' ELSE 'daylight' END)
     AND (p_spec->>'placement')=(CASE WHEN p_subject IN ('MP-01','MP-03') THEN 'centered' ELSE 'right' END)) THEN
   RAISE EXCEPTION 'MarketPASS composition does not match its identity' USING ERRCODE='22023'; END IF;
  IF p_subject LIKE 'RI-%' AND NOT (p_spec->>'lighting'='neutral-daylight' AND p_spec->>'placement'='centered'
     AND p_spec->>'cameraProfile'=(CASE WHEN p_subject IN ('RI-02','RI-04') THEN 'ri-sport-turned' ELSE 'ri-signature-straight' END)) THEN
   RAISE EXCEPTION 'Inventory composition does not match its identity' USING ERRCODE='22023'; END IF;
  IF p_subject LIKE 'CR-%' AND NOT (p_spec->>'lighting'=(CASE WHEN p_subject='CR-01' THEN 'dusk' ELSE 'daylight' END) AND p_spec->>'cameraProfile'='cr-independent') THEN
   RAISE EXCEPTION 'Customer Room composition does not match its identity' USING ERRCODE='22023'; END IF;
  IF (p_subject IN ('RI-02','RI-04')) <> (p_spec->>'steeringSubject' IS NOT NULL AND p_spec->>'steeringRevision' IS NOT NULL) THEN
   RAISE EXCEPTION 'only the Sport compositions name a steering revision, and they must' USING ERRCODE='22023'; END IF;
  IF p_subject !~ '^(MP-0[1-4]|CR-0[12]|RI-0[1-4])$' THEN RAISE EXCEPTION 'compositions are MP-01..04, CR-01..02 and RI-01..04' USING ERRCODE='22023'; END IF;
  dep:=jsonb_build_array(jsonb_build_object('kind','building','subject',p_spec->>'buildingSubject','revision',(p_spec->>'buildingRevision')::int,
   'family',CASE WHEN p_subject LIKE 'MP-%' THEN 'marketpass-rear-right' WHEN p_subject LIKE 'CR-%' THEN 'customer-room-panoramic'
                 WHEN p_subject IN ('RI-01','RI-02') THEN 'inventory-frontal' ELSE 'inventory-off-angle' END));
  IF p_spec->>'cameraProfile'<>'cr-independent' THEN
   dep:=dep||jsonb_build_object('kind','camera','subject',p_spec->>'cameraProfile','revision',(p_spec->>'cameraRevision')::int); END IF;
  IF p_spec->>'steeringSubject' IS NOT NULL THEN
   dep:=dep||jsonb_build_object('kind','steering','subject',p_spec->>'steeringSubject','revision',(p_spec->>'steeringRevision')::int); END IF;
  dep:=dep||jsonb_build_object('kind','lighting','subject',CASE WHEN p_subject LIKE 'MP-%' THEN 'marketpass' WHEN p_subject LIKE 'CR-%' THEN 'customer-room' ELSE 'inventory' END||'-'||(p_spec->>'lighting'),
                               'revision',(p_spec->>'lightingRevision')::int)
         ||jsonb_build_object('kind','native-profile','subject',p_spec->>'nativeProfile','revision',(p_spec->>'nativeProfileRevision')::int);
 ELSIF p_kind='lighting' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['destination','reflection','sunAzimuthDeg','sunElevationDeg','timeOfDay'] THEN
   RAISE EXCEPTION 'invalid lighting spec' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_numbers(p_spec,ARRAY['reflection','sunAzimuthDeg','sunElevationDeg']) OR NOT public.mp_jsonb_all_strings(p_spec,ARRAY['destination','timeOfDay'])
     OR p_spec->>'destination' NOT IN ('marketpass','customer-room','inventory') OR p_spec->>'timeOfDay' NOT IN ('daylight','dusk','neutral-daylight')
     OR (p_spec->>'reflection')::numeric NOT BETWEEN 0 AND 1 OR (p_spec->>'sunElevationDeg')::numeric NOT BETWEEN -20 AND 90
     OR (p_spec->>'sunAzimuthDeg')::numeric NOT BETWEEN 0 AND 360 THEN
   RAISE EXCEPTION 'invalid lighting spec' USING ERRCODE='22023'; END IF;
  IF (p_spec->>'timeOfDay'='dusk' AND (p_spec->>'sunElevationDeg')::numeric>6) OR (p_spec->>'timeOfDay'<>'dusk' AND (p_spec->>'sunElevationDeg')::numeric<10) THEN
   RAISE EXCEPTION 'sun elevation does not match the time of day (dusk <= 6 deg, daylight >= 10 deg)' USING ERRCODE='22023'; END IF;
  IF (p_spec->>'destination'='inventory') <> (p_spec->>'timeOfDay'='neutral-daylight') THEN
   RAISE EXCEPTION 'Inventory is neutral daylight only, and neutral daylight is Inventory only' USING ERRCODE='22023'; END IF;
 ELSIF p_kind='season' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['climateRule','destination','season'] THEN
   RAISE EXCEPTION 'invalid season spec' USING ERRCODE='22023'; END IF;
  IF p_spec->>'destination'='inventory' THEN RAISE EXCEPTION 'Inventory has no seasonal variants' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_strings(p_spec,ARRAY['climateRule','destination','season'])
     OR p_spec->>'season' NOT IN ('spring','summer','fall','winter','neutral') OR p_spec->>'destination' NOT IN ('marketpass','customer-room')
     OR length(p_spec->>'climateRule') NOT BETWEEN 3 AND 256 THEN
   RAISE EXCEPTION 'invalid season spec' USING ERRCODE='22023'; END IF;
 ELSIF p_kind='native-profile' THEN
  IF public.mp_jsonb_keys(p_spec) IS DISTINCT FROM ARRAY['anchors','destination','height','safeAreas','width'] THEN
   RAISE EXCEPTION 'invalid native profile spec' USING ERRCODE='22023'; END IF;
  IF NOT public.mp_jsonb_all_numbers(p_spec,ARRAY['height','width']) OR NOT public.mp_jsonb_all_strings(p_spec,ARRAY['destination'])
     OR (p_spec->>'width')::numeric NOT BETWEEN 320 AND 7680 OR (p_spec->>'height')::numeric NOT BETWEEN 240 AND 4320
     OR jsonb_typeof(p_spec->'anchors') IS DISTINCT FROM 'object' OR jsonb_typeof(p_spec->'safeAreas') IS DISTINCT FROM 'object'
     OR public.mp_jsonb_has_geometry(p_spec->'anchors') OR public.mp_jsonb_has_geometry(p_spec->'safeAreas') THEN
   RAISE EXCEPTION 'invalid native profile spec' USING ERRCODE='22023'; END IF;
 ELSE
  RAISE EXCEPTION 'unknown design kind' USING ERRCODE='22023';
 END IF;
 RETURN dep;
END $$;

-- Which of a revision's dependencies are not the currently certified ones.
CREATE OR REPLACE FUNCTION public.mp_photo_design_stale_dependencies(p_depends jsonb) RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce(array_agg((d->>'kind')||':'||(d->>'subject')||'@r'||(d->>'revision') ORDER BY d->>'kind',d->>'subject'),ARRAY[]::text[])
 FROM jsonb_array_elements(p_depends) d
 WHERE NOT CASE WHEN d->>'kind'='camera' THEN EXISTS(SELECT 1 FROM public.mp_camera_design_targets t WHERE t.camera_profile=d->>'subject' AND t.revision=(d->>'revision')::int AND t.status='certified')
           ELSE EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions r WHERE r.kind=d->>'kind' AND r.subject=d->>'subject' AND r.revision=(d->>'revision')::int AND r.status='certified'
                         AND (d->>'family' IS NULL OR r.spec->>'family'=d->>'family')) END $$;

-- Independent evidence packages. Certification names one of these by digest.
-- A package is immutable, records which exact revision and spec digest it
-- reproduced, who registered it (never the revision's author), the outcome
-- and the reproduced values. Certification then compares those reproduced
-- values with the proposal itself, so a declared dimension is only certified
-- when an independent reproduction arrived at it.
CREATE TABLE IF NOT EXISTS public.mp_photo_evidence_packages (
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 content jsonb NOT NULL CHECK (jsonb_typeof(content)='object' AND octet_length(content::text)<=65536),
 subject_kind text NOT NULL, subject text NOT NULL, revision integer NOT NULL, spec_sha256 text NOT NULL,
 outcome text NOT NULL CHECK (outcome IN ('reproduced','not-reproduced')),
 registered_by uuid NOT NULL,
 registered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (sha256=encode(sha256(convert_to(content::text,'UTF8')),'hex')),
 FOREIGN KEY (subject_kind,subject,revision) REFERENCES public.mp_photographic_design_revisions(kind,subject,revision)
);
ALTER TABLE public.mp_photo_evidence_packages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_photo_evidence_packages FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_photo_evidence_packages FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_photo_evidence_packages FROM authenticated'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON public.mp_photo_evidence_packages FROM service_role'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON public.mp_photo_evidence_packages FROM sandbox_exec'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_photo_evidence_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'evidence packages are immutable' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_photo_evidence_immutable ON public.mp_photo_evidence_packages;
CREATE TRIGGER mp_photo_evidence_immutable BEFORE UPDATE OR DELETE ON public.mp_photo_evidence_packages
 FOR EACH ROW EXECUTE FUNCTION public.mp_photo_evidence_immutable();
DROP TRIGGER IF EXISTS mp_photo_evidence_no_truncate ON public.mp_photo_evidence_packages;
CREATE TRIGGER mp_photo_evidence_no_truncate BEFORE TRUNCATE ON public.mp_photo_evidence_packages
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_photo_evidence_immutable();

CREATE OR REPLACE FUNCTION public.mp_admin_register_photo_evidence(p_content jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); t public.mp_photographic_design_revisions%ROWTYPE; rp jsonb; v_sha text; need text[];
BEGIN
 IF jsonb_typeof(p_content) IS DISTINCT FROM 'object' OR public.mp_jsonb_keys(p_content) IS DISTINCT FROM ARRAY['artifacts','method','outcome','reproduction','reviewer','revision','specSha256','subject','subjectKind'] THEN
  RAISE EXCEPTION 'invalid evidence package' USING ERRCODE='22023'; END IF;
 IF NOT public.mp_jsonb_all_strings(p_content,ARRAY['method','outcome','reviewer','specSha256','subject','subjectKind']) OR NOT public.mp_jsonb_all_numbers(p_content,ARRAY['revision'])
    OR jsonb_typeof(p_content->'reproduction')<>'object' OR jsonb_typeof(p_content->'artifacts')<>'array' OR jsonb_array_length(p_content->'artifacts')=0
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_content->'artifacts') a WHERE jsonb_typeof(a)<>'string' OR a#>>'{}' !~ '^[a-f0-9]{64}$')
    OR length(p_content->>'method') NOT BETWEEN 10 AND 2000 OR length(p_content->>'reviewer') NOT BETWEEN 3 AND 200 THEN
  RAISE EXCEPTION 'invalid evidence package' USING ERRCODE='22023'; END IF;
 SELECT * INTO t FROM public.mp_photographic_design_revisions WHERE kind=p_content->>'subjectKind' AND subject=p_content->>'subject' AND revision=(p_content->>'revision')::int;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence names no design revision' USING ERRCODE='22023'; END IF;
 IF t.spec_sha256<>p_content->>'specSha256' THEN RAISE EXCEPTION 'evidence names a different spec digest than the revision' USING ERRCODE='22023'; END IF;
 IF v_actor=t.authored_by THEN RAISE EXCEPTION 'evidence must be registered by someone other than the author' USING ERRCODE='42501'; END IF;
 rp:=p_content->'reproduction';
 need:=CASE t.kind WHEN 'building' THEN ARRAY['reproducedFacadeYawDeg','reproducedHeightM','reproducedRooflineDeg']
                   WHEN 'steering' THEN ARRAY['reproducedInnerDeg']
                  WHEN 'lighting' THEN ARRAY['reproducedSunAzimuthDeg','reproducedSunElevationDeg']
                  WHEN 'native-profile' THEN ARRAY['reproducedHeight','reproducedWidth'] ELSE ARRAY[]::text[] END;
 IF NOT public.mp_jsonb_all_numbers(rp,need) OR (t.kind='composition' AND NOT public.mp_jsonb_all_strings(rp,ARRAY['reproducedProofSha256'])) THEN
  RAISE EXCEPTION 'evidence lacks the reproduced values for a % revision',t.kind USING ERRCODE='22023'; END IF;
 IF p_content->>'outcome' NOT IN ('reproduced','not-reproduced') THEN RAISE EXCEPTION 'invalid evidence package' USING ERRCODE='22023'; END IF;
 v_sha:=encode(sha256(convert_to(p_content::text,'UTF8')),'hex');
 INSERT INTO public.mp_photo_evidence_packages(sha256,content,subject_kind,subject,revision,spec_sha256,outcome,registered_by)
 VALUES (v_sha,p_content,t.kind,t.subject,t.revision,t.spec_sha256,p_content->>'outcome',v_actor)
 ON CONFLICT (sha256) DO NOTHING;
 RETURN v_sha;
END $$;

-- Raises unless the package independently reproduced this exact revision.
CREATE OR REPLACE FUNCTION public.mp_photo_evidence_check(p_kind text,p_subject text,p_revision integer,p_evidence_sha256 text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t public.mp_photographic_design_revisions%ROWTYPE; e public.mp_photo_evidence_packages%ROWTYPE; rp jsonb;
BEGIN
 SELECT * INTO t FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject AND revision=p_revision;
 SELECT * INTO e FROM public.mp_photo_evidence_packages WHERE sha256=p_evidence_sha256;
 IF NOT FOUND THEN RAISE EXCEPTION 'certification evidence must be a registered evidence package' USING ERRCODE='22023'; END IF;
 IF (e.subject_kind,e.subject,e.revision,e.spec_sha256) IS DISTINCT FROM (t.kind,t.subject,t.revision,t.spec_sha256) THEN
  RAISE EXCEPTION 'the evidence package is for a different revision' USING ERRCODE='22023'; END IF;
 IF e.outcome<>'reproduced' THEN RAISE EXCEPTION 'the evidence package did not reproduce this revision' USING ERRCODE='55000'; END IF;
 IF e.registered_by=t.authored_by THEN RAISE EXCEPTION 'evidence must be independent of the author' USING ERRCODE='42501'; END IF;
 rp:=e.content->'reproduction';
 IF t.kind='building' AND NOT (abs((rp->>'reproducedHeightM')::numeric-(t.spec->>'heightM')::numeric)<=0.1
     AND abs((rp->>'reproducedRooflineDeg')::numeric-(t.spec->>'projectedRooflineDeg')::numeric)<=0.5
     AND abs((rp->>'reproducedFacadeYawDeg')::numeric-(t.spec->>'facadeYawToImagePlaneDeg')::numeric)<=1.0) THEN
  RAISE EXCEPTION 'the declared building geometry was not reproduced (height 0.1 m, roofline 0.5 deg, facade 1 deg)' USING ERRCODE='55000'; END IF;
 IF t.kind='steering' AND abs((rp->>'reproducedInnerDeg')::numeric-(t.spec->>'innerDeg')::numeric)>0.05 THEN
  RAISE EXCEPTION 'the declared inner wheel angle was not reproduced (0.05 deg)' USING ERRCODE='55000'; END IF;
 IF t.kind='lighting' AND NOT (abs((rp->>'reproducedSunAzimuthDeg')::numeric-(t.spec->>'sunAzimuthDeg')::numeric)<=0.5
     AND abs((rp->>'reproducedSunElevationDeg')::numeric-(t.spec->>'sunElevationDeg')::numeric)<=0.5) THEN
  RAISE EXCEPTION 'the declared sun direction was not reproduced (0.5 deg)' USING ERRCODE='55000'; END IF;
 IF t.kind='native-profile' AND ((rp->>'reproducedWidth')::numeric<>(t.spec->>'width')::numeric OR (rp->>'reproducedHeight')::numeric<>(t.spec->>'height')::numeric) THEN
  RAISE EXCEPTION 'the native canvas was not reproduced exactly' USING ERRCODE='55000'; END IF;
 IF t.kind='composition' AND rp->>'reproducedProofSha256' IS DISTINCT FROM t.spec->>'proofSha256' THEN
  RAISE EXCEPTION 'the composition proof was not reproduced byte for byte' USING ERRCODE='55000'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_propose_photo_design(p_kind text,p_subject text,p_expected_revision integer,p_spec jsonb,p_reason text,p_restored_from integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); cur integer; v_next integer; dep jsonb;
BEGIN
 dep:=public.mp_photo_design_validate(p_kind,p_subject,p_spec);
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-photo-design:'||p_kind||':'||p_subject,0));
 SELECT coalesce(max(revision),0) INTO cur FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject;
 IF cur<>p_expected_revision THEN RAISE EXCEPTION 'stale design revision' USING ERRCODE='40001'; END IF;
 v_next:=cur+1;
 INSERT INTO public.mp_photographic_design_revisions(kind,subject,revision,spec,spec_sha256,depends_on,restored_from,reason,authored_by)
 VALUES (p_kind,p_subject,v_next,p_spec,encode(sha256(convert_to(p_spec::text,'UTF8')),'hex'),dep,p_restored_from,btrim(p_reason),v_actor);
 RETURN jsonb_build_object('kind',p_kind,'subject',p_subject,'revision',v_next,'status','proposed','dependsOn',dep);
END $$;

-- Rollback protection: an older design comes back only as a new revision with
-- the same content, which must be certified again by an independent admin.
CREATE OR REPLACE FUNCTION public.mp_admin_restore_photo_design(p_kind text,p_subject text,p_from_revision integer,p_expected_revision integer,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE src jsonb;
BEGIN
 PERFORM public.mp_admin_require_super();
 SELECT spec INTO src FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject AND revision=p_from_revision AND status IN ('certified','superseded');
 IF NOT FOUND THEN RAISE EXCEPTION 'only a previously certified revision can be restored' USING ERRCODE='55000'; END IF;
 RETURN public.mp_admin_propose_photo_design(p_kind,p_subject,p_expected_revision,src,p_reason,p_from_revision);
END $$;

CREATE OR REPLACE FUNCTION public.mp_admin_certify_photo_design(p_kind text,p_subject text,p_revision integer,p_spec_sha256 text,p_decision text,p_evidence_sha256 text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); t public.mp_photographic_design_revisions%ROWTYPE; stale text[];
BEGIN
 IF p_decision NOT IN ('certified','rejected') THEN RAISE EXCEPTION 'decision must be certified or rejected' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp-photo-design:'||p_kind||':'||p_subject,0));
 SELECT * INTO t FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject AND revision=p_revision FOR UPDATE;
 IF NOT FOUND OR t.status<>'proposed' THEN RAISE EXCEPTION 'no proposed revision to decide' USING ERRCODE='55000'; END IF;
 IF v_actor=t.authored_by AND p_decision<>'rejected' THEN RAISE EXCEPTION 'certification must be independent of the author' USING ERRCODE='42501'; END IF;
 IF p_spec_sha256 IS DISTINCT FROM t.spec_sha256 THEN RAISE EXCEPTION 'the decision must name the exact spec digest reviewed' USING ERRCODE='22023'; END IF;
 IF p_decision='rejected' THEN
  UPDATE public.mp_photographic_design_revisions SET status='rejected' WHERE kind=p_kind AND subject=p_subject AND revision=p_revision;
  RETURN jsonb_build_object('kind',p_kind,'subject',p_subject,'revision',p_revision,'status','rejected');
 END IF;
 IF p_evidence_sha256 IS NULL OR p_evidence_sha256 !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'certification evidence digest required' USING ERRCODE='22023'; END IF;
 PERFORM public.mp_photo_evidence_check(p_kind,p_subject,p_revision,p_evidence_sha256);
 IF p_kind='composition' AND upper(p_subject) LIKE 'CR-%' THEN
  RAISE EXCEPTION 'Customer Room compositions are held until their final design is approved' USING ERRCODE='55000'; END IF;
 stale:=public.mp_photo_design_stale_dependencies(t.depends_on);
 IF cardinality(stale)>0 THEN
  RAISE EXCEPTION 'dependencies are not the certified revisions: %',array_to_string(stale,', ') USING ERRCODE='55000'; END IF;
 UPDATE public.mp_photographic_design_revisions SET status='superseded' WHERE kind=p_kind AND subject=p_subject AND status='certified';
 UPDATE public.mp_photographic_design_revisions SET status='certified',certified_by=v_actor,certified_at=clock_timestamp(),certification_evidence_sha256=p_evidence_sha256
  WHERE kind=p_kind AND subject=p_subject AND revision=p_revision;
 RETURN jsonb_build_object('kind',p_kind,'subject',p_subject,'revision',p_revision,'status','certified');
END $$;

-- Read-only state of a composition for the Super Admin projection and for
-- eligibility. Eligible needs: certified composition, all dependencies still
-- certified, not Customer Room, and every named camera calibrated (verified
-- calibration only; image estimates never qualify).
CREATE OR REPLACE FUNCTION public.mp_composition_design_state(p_subject text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE t public.mp_photographic_design_revisions%ROWTYPE; stale text[]; blockers text[]:=ARRAY[]::text[]; cam text;
BEGIN
 SELECT * INTO t FROM public.mp_photographic_design_revisions WHERE kind='composition' AND subject=p_subject AND status='certified';
 IF NOT FOUND THEN blockers:=blockers||'composition-not-certified'::text;
 ELSE
  stale:=public.mp_photo_design_stale_dependencies(t.depends_on);
  blockers:=blockers||(SELECT coalesce(array_agg('dependency-superseded:'||s),ARRAY[]::text[]) FROM unnest(stale) s);
  cam:=t.spec->>'cameraProfile';
  IF cam<>'cr-independent' AND NOT EXISTS(SELECT 1 FROM public.mp_composition_camera_profiles WHERE id=cam AND calibration='calibrated') THEN
   blockers:=blockers||('camera-not-calibrated:'||cam); END IF;
 END IF;
 IF upper(p_subject) LIKE 'CR-%' THEN blockers:=blockers||'customer-room-held'::text; END IF;
 RETURN jsonb_build_object('composition',p_subject,'revision',t.revision,'eligible',cardinality(blockers)=0,'blockers',to_jsonb(blockers));
END $$;

-- Dealer selections map to a composition ID; rooftops choose, they never set geometry.
CREATE OR REPLACE FUNCTION public.mp_composition_for_selection(p_destination text,p_lighting text DEFAULT NULL,p_placement text DEFAULT NULL,p_building text DEFAULT NULL,p_wheels text DEFAULT NULL)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN p_destination='marketpass' AND p_lighting='dusk' AND p_placement='centered' THEN 'MP-01'
  WHEN p_destination='marketpass' AND p_lighting='dusk' AND p_placement='right' THEN 'MP-02'
  WHEN p_destination='marketpass' AND p_lighting='daylight' AND p_placement='centered' THEN 'MP-03'
  WHEN p_destination='marketpass' AND p_lighting='daylight' AND p_placement='right' THEN 'MP-04'
  WHEN p_destination='customer-room' AND p_lighting='dusk' THEN 'CR-01'
  WHEN p_destination='customer-room' AND p_lighting='daylight' THEN 'CR-02'
  WHEN p_destination='inventory' AND p_building='frontal' AND p_wheels='straight' THEN 'RI-01'
  WHEN p_destination='inventory' AND p_building='frontal' AND p_wheels='sport' THEN 'RI-02'
  WHEN p_destination='inventory' AND p_building='off-angle' AND p_wheels='straight' THEN 'RI-03'
  WHEN p_destination='inventory' AND p_building='off-angle' AND p_wheels='sport' THEN 'RI-04'
 END $$;

-- Read-only Super Admin view of the whole photographic authority. Writes nothing.
CREATE OR REPLACE FUNCTION public.mp_admin_photographic_design_projection(p_version text DEFAULT 'v1') RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_admin_require_super();
 IF p_version IS DISTINCT FROM 'v1' THEN RAISE EXCEPTION 'unsupported projection version' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object(
  'schema','mp-admin-photographic-design-projection','version','v1','readOnly',true,'generatedAt',clock_timestamp(),
  'compositions',(SELECT jsonb_agg(public.mp_composition_design_state(c) ORDER BY c) FROM unnest(ARRAY['MP-01','MP-02','MP-03','MP-04','CR-01','CR-02','RI-01','RI-02','RI-03','RI-04']) c),
  'designs',(SELECT coalesce(jsonb_agg(jsonb_build_object('kind',kind,'subject',subject,'revision',revision,'status',status,'specSha256',spec_sha256,
      'family',spec->>'family','dependsOn',depends_on,'restoredFrom',restored_from,'authoredBy',authored_by,'certifiedBy',certified_by,
      'staleDependencies',to_jsonb(public.mp_photo_design_stale_dependencies(depends_on))) ORDER BY kind,subject,revision),'[]'::jsonb)
     FROM public.mp_photographic_design_revisions WHERE status IN ('proposed','certified')),
  'cameraTargets',(SELECT coalesce(jsonb_agg(jsonb_build_object('profile',camera_profile,'revision',revision,'status',status,'yawDegFromHeadOn',yaw_deg_from_head_on,
      'cameraHeightM',camera_height_m,'lensEquivalentMm',lens_equivalent_mm,'standing',standing) ORDER BY camera_profile,revision),'[]'::jsonb)
     FROM public.mp_camera_design_targets WHERE status IN ('proposed','certified')),
  'customerRoom','held');
END $$;

-- Seasonal intelligence. Calendar (meteorological) season for the rooftop's
-- date, filtered by climate: rooftops in states without seasonal snow never
-- get the winter variant (they get neutral). The climate table is a proposed
-- engineering default for Super Admin review.
CREATE OR REPLACE FUNCTION public.mp_climate_season(p_state text,p_date date) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN extract(month FROM p_date) IN (12,1,2) THEN CASE WHEN upper(coalesce(p_state,'')) IN ('FL','HI','PR','GU','VI','AS','MP') OR p_state IS NULL THEN 'neutral' ELSE 'winter' END
  WHEN extract(month FROM p_date) IN (3,4,5) THEN 'spring'
  WHEN extract(month FROM p_date) IN (6,7,8) THEN 'summer'
  ELSE 'fall' END $$;

-- Composition-selection runtime. Rooftops choose options; this resolves them
-- to one of the ten compositions plus lighting and season, reports why, and
-- never returns geometry. Ineligible or held choices fall back explicitly.
CREATE OR REPLACE FUNCTION public.mp_resolve_composition(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE dest text:=p->>'destination'; cond text:=coalesce(p->>'condition','new'); comp text; lighting text; placement text; mode text;
 season text:='neutral'; reasons text[]:=ARRAY[]::text[]; st jsonb; fallback text; d date;
BEGIN
 IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR dest NOT IN ('marketpass','customer-room','inventory') OR cond NOT IN ('new','used','cpo')
    OR public.mp_jsonb_has_geometry(p) THEN
  RAISE EXCEPTION 'invalid selection request' USING ERRCODE='22023'; END IF;
 d:=coalesce((p->>'date')::date,current_date);
 IF dest='inventory' THEN
  IF cond IN ('used','cpo') THEN
   RETURN jsonb_build_object('destination',dest,'condition',cond,'source','vin-photography','composition',NULL,'reasons',jsonb_build_array('used-or-cpo-retains-vin-photography'));
  END IF;
  comp:=public.mp_composition_for_selection('inventory',NULL,NULL,coalesce(p#>>'{inventory,building}','frontal'),coalesce(p#>>'{inventory,wheels}','straight'));
  lighting:='neutral-daylight';
  IF comp IS NULL THEN RAISE EXCEPTION 'invalid selection request' USING ERRCODE='22023'; END IF;
 ELSIF dest='marketpass' THEN
  lighting:=coalesce(p#>>'{marketpass,lighting}','daylight'); placement:=coalesce(p#>>'{marketpass,placement}','centered');
  mode:=coalesce(p#>>'{marketpass,seasonMode}','auto');
  comp:=public.mp_composition_for_selection('marketpass',lighting,placement);
  IF comp IS NULL OR mode NOT IN ('auto','seasonal','locked') THEN RAISE EXCEPTION 'invalid selection request' USING ERRCODE='22023'; END IF;
  season:=CASE mode WHEN 'locked' THEN coalesce(p#>>'{marketpass,lockedSeason}','neutral') ELSE public.mp_climate_season(p#>>'{rooftop,state}',d) END;
  IF mode='locked' AND season='winter' AND upper(coalesce(p#>>'{rooftop,state}','')) IN ('FL','HI','PR','GU','VI','AS','MP') THEN
   season:='neutral'; reasons:=reasons||'winter-not-available-in-this-climate'::text; END IF;
  IF season<>'neutral' AND NOT EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions WHERE kind='season' AND subject='marketpass-'||season AND status='certified') THEN
   reasons:=reasons||('season-not-certified:'||season); season:='neutral'; END IF;
 ELSE
  lighting:=coalesce(p#>>'{customerRoom,lighting}','dusk');
  comp:=public.mp_composition_for_selection('customer-room',lighting);
  IF comp IS NULL THEN RAISE EXCEPTION 'invalid selection request' USING ERRCODE='22023'; END IF;
 END IF;
 st:=public.mp_composition_design_state(comp);
 IF NOT (st->>'eligible')::boolean THEN
  reasons:=reasons||(SELECT coalesce(array_agg(x),ARRAY[]::text[]) FROM jsonb_array_elements_text(st->'blockers') x);
  fallback:=CASE dest WHEN 'customer-room' THEN coalesce(p#>>'{customerRoom,fallback}','marketpass-gallery') WHEN 'inventory' THEN 'vin-photography' ELSE 'current-approved-artwork' END;
 END IF;
 RETURN jsonb_build_object('destination',dest,'condition',cond,'composition',comp,'lighting',lighting,'season',season,
  'eligible',(st->>'eligible')::boolean,'fallback',fallback,'reasons',to_jsonb(reasons),'date',d);
END $$;

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_admin_register_photo_evidence(jsonb)','public.mp_photo_evidence_check(text,text,integer,text)','public.mp_resolve_composition(jsonb)','public.mp_climate_season(text,date)','public.mp_admin_photographic_design_projection(text)','public.mp_photo_design_stale_dependencies(jsonb)','public.mp_composition_design_state(text)',
  'public.mp_admin_propose_photo_design(text,text,integer,jsonb,text,integer)','public.mp_admin_restore_photo_design(text,text,integer,integer,text)',
  'public.mp_admin_certify_photo_design(text,text,integer,text,text,text)','public.mp_composition_for_selection(text,text,text,text,text)',
  'public.mp_photo_design_validate(text,text,jsonb)','public.mp_jsonb_keys(jsonb)',
  'public.mp_jsonb_all_numbers(jsonb,text[])','public.mp_jsonb_all_strings(jsonb,text[])'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM sandbox_exec'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_propose_photo_design(text,text,integer,jsonb,text,integer) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_restore_photo_design(text,text,integer,integer,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_certify_photo_design(text,text,integer,text,text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_composition_for_selection(text,text,text,text,text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_photographic_design_projection(text) TO authenticated';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_admin_register_photo_evidence(jsonb) TO authenticated';
 END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_composition_design_state(text) TO service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_resolve_composition(jsonb) TO service_role';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.mp_photo_design_stale_dependencies(jsonb) TO service_role';
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.mp_photo_design_guard(), public.mp_photo_design_insert_guard(), public.mp_photo_evidence_immutable() FROM PUBLIC;
COMMIT;

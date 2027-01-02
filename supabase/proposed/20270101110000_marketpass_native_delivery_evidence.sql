-- PROPOSED, never applied to a hosted database. The records native MarketPASS delivery relies on. Each is derived from
-- facts the database already holds, or is bound to a digest the database recomputes. A person may state only three
-- things: that a digest IS a calibration render, what they saw when they reviewed evidence, and which layouts one exact
-- composite may be delivered into. Every table starts empty, so applying this file makes nothing deliverable.
--   mp_artwork_configuration_documents   the exact document a configuration digest is the hash of.
--   mp_vehicle_decode_records            a VIN decode, copied from an existing vehicle_source_records row.
--   mp_vehicle_photographs (+subjects, +decisions)   a dealer's own photograph: one digest, one VIN.
--   mp_artwork_digest_provenance (+verifications)    per digest: calibration or not, recorded by triggers, re-derivable.
--   mp_artwork_delivery_approvals        one exact composite, and the layouts it may be delivered into.
--   mp_marketpass_layout_policy          the layouts Super Admin allows per vehicle condition.
-- AutoLabels keeps no rooftop layout preference: AutoFilm owns it and signs it into the request.
-- Requires the vehicle truth layer (20260727120000) and the proposed 20261215180000, 20261215185000, 20261215225000,
-- 20261215240000, 20261216270000 and 20261217100000; applying without them is refused.
-- The hosted read role is not named here, because Lovable's migration tool refuses a file that names it. Its rights on
-- these objects are removed by the owner-run file 20270101120000_marketpass_native_delivery.sandbox.sql.
DO $$ BEGIN
 IF to_regclass('public.vehicle_source_records') IS NULL OR to_regclass('public.vehicle_facts') IS NULL OR to_regclass('public.vehicle_fact_conflicts') IS NULL
  OR to_regclass('public.mp_library_assets') IS NULL OR to_regclass('public.mp_generation_provider_requests') IS NULL OR to_regclass('public.mp_generation_evidence_reviews') IS NULL
  OR to_regclass('public.mp_plate_provenance') IS NULL OR to_regprocedure('public.mp_require_independent_reviewer(text)') IS NULL
  OR to_regprocedure('public.mp_generation_digest_excluded_direct(text)') IS NULL OR to_regclass('public.mp_composition_bindings') IS NULL THEN
  RAISE EXCEPTION 'requires the vehicle truth layer and 20261215180000, 20261215185000, 20261215225000, 20261215240000, 20261216270000 and 20261217100000' USING ERRCODE='55000';
 END IF;
END $$;

-- 1. Configuration documents ----------------------------------------------------------------------------------------
-- json.dumps(sort_keys, ensure_ascii, separators=(",",":")) as scripts/marketpass-media/oem_configuration_evidence.py
-- hashes it. Only what that hashing treats identically is accepted: printable ASCII, integers, booleans, null.
CREATE OR REPLACE FUNCTION public.mp_artwork_canonical_json(p jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
DECLARE t text:=jsonb_typeof(p); r text;
BEGIN
 IF t='object' THEN
  SELECT '{'||coalesce(string_agg(public.mp_artwork_canonical_json(to_jsonb(e.key))||':'||public.mp_artwork_canonical_json(e.value),',' ORDER BY e.key COLLATE "C"),'')||'}' INTO r FROM jsonb_each(p) e;
  RETURN r;
 ELSIF t='array' THEN
  SELECT '['||coalesce(string_agg(public.mp_artwork_canonical_json(e.value),',' ORDER BY e.ordinality),'')||']' INTO r FROM jsonb_array_elements(p) WITH ORDINALITY e;
  RETURN r;
 ELSIF t='string' AND (p#>>'{}') !~ '^[ -~]*$' THEN RAISE EXCEPTION 'only printable ASCII can be hashed here' USING ERRCODE='22023';
 ELSIF t='number' AND p::text !~ '^-?(0|[1-9][0-9]{0,15})$' THEN RAISE EXCEPTION 'only integers can be hashed here' USING ERRCODE='22023';
 END IF;
 RETURN p::text;
END $$;
CREATE OR REPLACE FUNCTION public.mp_artwork_configuration_digest(p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$ SELECT encode(sha256(convert_to(public.mp_artwork_canonical_json(p),'UTF8')),'hex') $$;
CREATE TABLE IF NOT EXISTS public.mp_artwork_configuration_documents (
 configuration_sha text NOT NULL, oem text NOT NULL,
 document jsonb NOT NULL,
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (configuration_sha,oem),
 FOREIGN KEY (configuration_sha,oem) REFERENCES public.mp_generation_configuration_evidence(configuration_sha,oem),
 -- The digest every vehicle and every artwork carries is the hash of exactly these codes.
 CONSTRAINT mp_artwork_configuration_document_digest CHECK (public.mp_artwork_configuration_digest(document)=configuration_sha),
 CHECK (document->>'schema' IS NOT DISTINCT FROM 'mp-generation-configuration-v1' AND (document#>>'{identity,oem}') IS NOT DISTINCT FROM oem
  AND jsonb_typeof(document#>'{identity,model_year}') IS NOT DISTINCT FROM 'number'
  AND (document->'identity') ?& ARRAY['model','trim','paint_code','roof_paint_code','wheel_code','body_style','oem_configuration_code','production_revision'])
);

-- 2. VIN decodes ----------------------------------------------------------------------------------------------------
-- 49 CFR 565.15: position 10 is the year, position 7 tells the two 30-year cycles apart.
CREATE OR REPLACE FUNCTION public.mp_vin_model_year(p_vin text) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_vin ~ '^[A-HJ-NPR-Z0-9]{17}$' AND strpos('ABCDEFGHJKLMNPRSTVWXY123456789',substr(p_vin,10,1))>0
  THEN (CASE WHEN substr(p_vin,7,1) ~ '[A-Z]' THEN 2010 ELSE 1980 END)+strpos('ABCDEFGHJKLMNPRSTVWXY123456789',substr(p_vin,10,1))-1 END $$;
CREATE TABLE IF NOT EXISTS public.mp_vehicle_decode_records (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
 vin text NOT NULL,
 source_record_id uuid NOT NULL UNIQUE,
 decoder_kind text NOT NULL CHECK (decoder_kind IN ('oem_authorized','neovin','vin_decode')),
 decoder_name text NOT NULL,
 payload_sha256 text NOT NULL CHECK (payload_sha256 ~ '^[a-f0-9]{64}$'),
 model_year integer NOT NULL, make text NOT NULL, model text NOT NULL, "trim" text,
 decoded_at timestamptz NOT NULL,
 recorded_by uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- A decode that contradicts the VIN's own year code is not a decode of this VIN.
 CONSTRAINT mp_vehicle_decode_year CHECK (model_year IS NOT DISTINCT FROM public.mp_vin_model_year(vin))
);
CREATE INDEX IF NOT EXISTS mp_vehicle_decode_records_vin ON public.mp_vehicle_decode_records(tenant_id,vin);

-- 3. Photographs ----------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mp_vehicle_photograph_subjects (
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 UNIQUE (sha256,vin)
);
CREATE TABLE IF NOT EXISTS public.mp_vehicle_photographs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL, vin text NOT NULL,
 sha256 text NOT NULL,
 mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
 byte_count bigint NOT NULL CHECK (byte_count BETWEEN 1 AND 52428800),
 width integer NOT NULL CHECK (width BETWEEN 1 AND 16384), height integer NOT NULL CHECK (height BETWEEN 1 AND 16384),
 source_ref text NOT NULL CHECK (length(btrim(source_ref)) BETWEEN 3 AND 256),
 rights_evidence_ref text NOT NULL CHECK (length(btrim(rights_evidence_ref)) BETWEEN 3 AND 256),
 intake_by uuid NOT NULL,
 intake_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (stay_id,sha256),
 FOREIGN KEY (stay_id,tenant_id,store_id,vin) REFERENCES public.mp_inventory_stays(id,tenant_id,store_id,vin) ON DELETE RESTRICT,
 -- One digest is a picture of one VIN, in every store and tenant.
 CONSTRAINT mp_vehicle_photograph_one_vin FOREIGN KEY (sha256,vin) REFERENCES public.mp_vehicle_photograph_subjects(sha256,vin)
);
CREATE TABLE IF NOT EXISTS public.mp_vehicle_photograph_decisions (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 photograph_id uuid NOT NULL REFERENCES public.mp_vehicle_photographs(id),
 decision text NOT NULL CHECK (decision IN ('approved','rejected','revoked')),
 vin_seen text, evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 3 AND 256),
 decided_by uuid NOT NULL,
 decided_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 4. Layout allow-list and delivery approvals -----------------------------------------------------------------------
-- The identifiers are marketpass-layout-registry-v1.json.
CREATE TABLE IF NOT EXISTS public.mp_marketpass_layout_policy (
 condition text PRIMARY KEY CHECK (condition IN ('new','used','cpo')),
 layouts text[] NOT NULL CHECK (array_position(layouts,NULL) IS NULL AND cardinality(layouts)<=8 AND layouts <@ ARRAY[
  '01-overview','02-advisor','03-verified','04-scenic','05-intelligence','06-dashboard','07-dealership','08-mountain']::text[]),
 revision bigint NOT NULL CHECK (revision>=1),
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS public.mp_artwork_delivery_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, rendition_id uuid NOT NULL,
 object_sha text NOT NULL, vehicle_sha text NOT NULL, background_sha text NOT NULL,
 composition_code text NOT NULL REFERENCES public.mp_approved_compositions(code) ON DELETE RESTRICT,
 lighting text NOT NULL CHECK (lighting IN ('daylight','dusk')), position text NOT NULL CHECK (position IN ('center','right')),
 layouts text[] NOT NULL CHECK (array_position(layouts,NULL) IS NULL AND cardinality(layouts) BETWEEN 1 AND 8 AND layouts <@ ARRAY[
  '01-overview','02-advisor','03-verified','04-scenic','05-intelligence','06-dashboard','07-dealership','08-mountain']::text[]),
 approved_by uuid NOT NULL, reason text NOT NULL,
 approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 revoked_by uuid, revoked_at timestamptz, revoked_reason text,
 CHECK ((revoked_by IS NULL)=(revoked_at IS NULL) AND (revoked_by IS NULL)=(revoked_reason IS NULL)),
 FOREIGN KEY (rendition_id,tenant_id,object_sha) REFERENCES public.mp_media_renditions(id,tenant_id,object_sha) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_artwork_delivery_approvals_one_live ON public.mp_artwork_delivery_approvals(rendition_id) WHERE revoked_at IS NULL;

-- 5. Digest provenance ----------------------------------------------------------------------------------------------
-- calibration is NOT NULL with no default. facts is what the database knew when it answered; facts_sha256 lets a
-- second party, or the read itself, derive it again and compare.
CREATE TABLE IF NOT EXISTS public.mp_artwork_digest_provenance (
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
 basis text NOT NULL,
 calibration boolean NOT NULL,
 origin text CHECK (origin IN ('original-provider-generation','owner-supplied-reference')),
 provider_receipt_sha256 text CHECK (provider_receipt_sha256 ~ '^[a-f0-9]{64}$'),
 registry_id text, registry_sha256 text,
 width integer, height integer,
 facts jsonb NOT NULL, facts_sha256 text NOT NULL CHECK (facts_sha256 ~ '^[a-f0-9]{64}$'),
 recorded_via text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 flagged_by uuid, flagged_at timestamptz, flag_reason text,
 CHECK ((width IS NULL)=(height IS NULL)),
 CHECK (calibration OR (width,height) IS DISTINCT FROM (2560,1440)),
 CHECK ((origin IS NOT DISTINCT FROM 'original-provider-generation')=(provider_receipt_sha256 IS NOT NULL)),
 CHECK ((origin IS NOT DISTINCT FROM 'owner-supplied-reference')=(registry_id IS NOT NULL) AND (registry_id IS NULL)=(registry_sha256 IS NULL)),
 CHECK (registry_sha256 IS NULL OR registry_sha256=sha256),
 CHECK (basis<>'flagged' OR calibration)
);
CREATE TABLE IF NOT EXISTS public.mp_artwork_digest_verifications (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 sha256 text NOT NULL REFERENCES public.mp_artwork_digest_provenance(sha256),
 facts_sha256 text NOT NULL, verdict text NOT NULL CHECK (verdict IN ('agrees','disagrees')),
 seen jsonb NOT NULL, evidence_ref text NOT NULL CHECK (length(btrim(evidence_ref)) BETWEEN 3 AND 256),
 verified_by uuid NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS mp_artwork_digest_verifications_sha ON public.mp_artwork_digest_verifications(sha256);

-- Immutability. Nothing is deleted. Two rows can change once, in one direction: a calibration flag is set, an approval is revoked.
CREATE OR REPLACE FUNCTION public.mp_native_evidence_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE o jsonb; n jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN
  o:=to_jsonb(OLD); n:=to_jsonb(NEW);
  IF TG_TABLE_NAME='mp_artwork_digest_provenance' AND NOT (o->>'calibration')::boolean AND (n->>'calibration')::boolean AND n->>'flag_reason' IS NOT NULL
   AND o-'calibration'-'flagged_by'-'flagged_at'-'flag_reason'=n-'calibration'-'flagged_by'-'flagged_at'-'flag_reason' THEN RETURN NEW; END IF;
  IF TG_TABLE_NAME='mp_artwork_delivery_approvals' AND o->>'revoked_at' IS NULL AND n->>'revoked_at' IS NOT NULL
   AND o-'revoked_by'-'revoked_at'-'revoked_reason'=n-'revoked_by'-'revoked_at'-'revoked_reason' THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION '% is append-only',TG_TABLE_NAME USING ERRCODE='42501';
END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photograph_subjects','mp_vehicle_photographs',
  'mp_vehicle_photograph_decisions','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_native_evidence_guard ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_native_evidence_guard BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_native_evidence_guard()',t);
  EXECUTE format('DROP TRIGGER IF EXISTS mp_native_evidence_no_truncate ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_native_evidence_no_truncate BEFORE TRUNCATE ON public.%I FOR EACH STATEMENT EXECUTE FUNCTION public.mp_native_evidence_guard()',t);
 END LOOP;
END $$;

-- Approved by a still-independent reviewer, and no copy of these bytes was ever revoked.
CREATE OR REPLACE FUNCTION public.mp_vehicle_photograph_approved(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT d.decision='approved' AND public.mp_reviewer_still_independent(d.decided_by) FROM public.mp_vehicle_photograph_decisions d WHERE d.photograph_id=p_id ORDER BY d.seq DESC LIMIT 1),false)
  AND NOT EXISTS(SELECT 1 FROM public.mp_vehicle_photograph_decisions d JOIN public.mp_vehicle_photographs p ON p.id=d.photograph_id
   WHERE d.decision='revoked' AND p.sha256=(SELECT q.sha256 FROM public.mp_vehicle_photographs q WHERE q.id=p_id)) $$;

-- 6. What the database itself knows about a digest ------------------------------------------------------------------
-- One row per kind of source that names it, in order of authority. facts holds only values that never change afterwards.
-- trusted is live: it follows a withdrawn background slot, a revoked catalog or photograph. canvas is true for anything
-- recorded at 2560x1440 or made for the 2560x1440 device profile.
CREATE OR REPLACE FUNCTION public.mp_artwork_digest_facts(p_sha text)
RETURNS TABLE(priority integer,basis text,canvas boolean,origin text,receipt text,registry_id text,width integer,height integer,facts jsonb,trusted boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x.priority,x.basis,coalesce((x.width,x.height)=(2560,1440),false) OR coalesce(x.facts->>'deviceProfile'='mp-ref02-desktop-hidpi',false)
   OR coalesce((x.facts->>'specWidth',x.facts->>'specHeight')=('2560','1440'),false) OR coalesce((x.facts->>'requestWidth',x.facts->>'requestHeight')=('2560','1440'),false),
  x.origin,CASE WHEN x.origin='original-provider-generation' THEN encode(sha256(convert_to('mp-provider-receipt-v1|'||x.facts::text,'UTF8')),'hex') END,
  x.registry_id,x.width,x.height,x.facts||jsonb_build_object('basis',x.basis,'width',x.width,'height',x.height),x.trusted
 FROM (
  (SELECT 1 AS priority,'generation-output' AS basis,NULL::text AS origin,NULL::text AS registry_id,o.width,o.height,
    jsonb_build_object('job',j.id,'provider',j.provider,'model',j.model,'dispatchKey',j.dispatch_key,'receipt',j.receipt_ref,'deviceProfile',j.spec->>'deviceProfile',
     'specWidth',j.spec->'width','specHeight',j.spec->'height','requestSha',q.request_sha,'requestWidth',q.width,'requestHeight',q.height,'byteCount',o.byte_count) AS facts,true AS trusted
   FROM public.mp_generation_outputs o JOIN public.mp_generation_jobs j ON j.id=o.job_id AND j.result_sha=o.result_sha AND j.state='succeeded' AND j.receipt_ref IS NOT NULL
   LEFT JOIN public.mp_generation_provider_requests q ON q.dispatch_key=j.dispatch_key WHERE o.result_sha=p_sha)
  UNION ALL
  (SELECT 2,'plate',CASE p.source WHEN 'produced' THEN 'original-provider-generation' ELSE 'owner-supplied-reference' END,CASE p.source WHEN 'supplied' THEN 'plate:'||p.master_spec_id END,n.width,n.height,
    jsonb_build_object('source',p.source,'authorization',p.authorization_id,'receipt',p.provider_receipt,'licence',p.licence_evidence_sha256,'masterSpec',p.master_spec_sha256,'deviceProfile',p.device_profile),true
   FROM public.mp_plate_provenance p LEFT JOIN public.mp_generation_native_profiles n ON n.device_profile=p.device_profile WHERE p.background_sha=p_sha)
  UNION ALL
  (SELECT 3,'background-slot','owner-supplied-reference','background-slot:'||s.id,s.width,s.height,jsonb_build_object('slot',s.id,'deviceProfile',s.device_profile,'evidence',s.evidence_ref),
    EXISTS(SELECT 1 FROM public.mp_generation_slots l WHERE l.background_sha=p_sha AND l.status='approved')
   FROM public.mp_generation_slots s WHERE s.background_sha=p_sha ORDER BY (s.width,s.height)=(2560,1440) DESC,s.created_at,s.id LIMIT 1)
  UNION ALL
  (SELECT 4,'oem-configuration','owner-supplied-reference','oem-configuration:'||e.oem,NULL,NULL,jsonb_build_object('oem',e.oem,'catalog',e.catalog_sha256,'document',e.source_document_sha),
    EXISTS(SELECT 1 FROM public.mp_generation_evidence_reviews r WHERE r.subject_kind='configuration' AND r.subject=p_sha)
   FROM public.mp_artwork_configuration_documents k JOIN public.mp_generation_configuration_evidence e ON e.configuration_sha=k.configuration_sha AND e.oem=k.oem
   WHERE k.configuration_sha=p_sha ORDER BY e.oem LIMIT 1)
  UNION ALL
  (SELECT 5,'oem-document','owner-supplied-reference','oem-document:'||e.source_kind,NULL,NULL,jsonb_build_object('oem',e.oem,'kind',e.source_kind,'configuration',e.configuration_sha),
    EXISTS(SELECT 1 FROM public.mp_generation_evidence_reviews r WHERE r.subject_kind='configuration' AND r.subject=e.configuration_sha)
   FROM public.mp_generation_configuration_evidence e WHERE e.source_document_sha=p_sha ORDER BY e.registered_at,e.configuration_sha LIMIT 1)
  UNION ALL
  (SELECT 6,'composition-contract','owner-supplied-reference','composition:'||min(m.composition_code),NULL,NULL,jsonb_build_object('composition',min(m.composition_code)),true
   FROM public.mp_generation_composition_matrix m WHERE m.composition_sha=p_sha HAVING count(*)>0)
  UNION ALL
  (SELECT 7,'vehicle-photograph','owner-supplied-reference','vehicle-photograph:'||p.vin,p.width,p.height,jsonb_build_object('vin',p.vin,'mime',p.mime_type,'byteCount',p.byte_count),
    EXISTS(SELECT 1 FROM public.mp_vehicle_photographs l WHERE l.sha256=p_sha AND public.mp_vehicle_photograph_approved(l.id))
   FROM public.mp_vehicle_photographs p WHERE p.sha256=p_sha ORDER BY p.intake_at,p.id LIMIT 1)
  UNION ALL
  -- A stored object that is nobody's recorded original counts only when its parents are recorded.
  (SELECT 8,'stored-object',NULL,NULL,o.width,o.height,jsonb_build_object('mime',o.mime_type,'byteCount',o.byte_count),true
   FROM public.mp_media_objects o WHERE o.sha256=p_sha AND EXISTS(SELECT 1 FROM public.mp_generation_lineage_edges e WHERE e.child_sha=p_sha)
   ORDER BY (o.width,o.height)=(2560,1440) DESC,o.created_at,o.id LIMIT 1)
  UNION ALL
  (SELECT 9,'library-asset',NULL,NULL,a.width,a.height,jsonb_build_object('kind',a.kind,'byteCount',a.byte_count,'deviceProfile',a.native_profile),true
   FROM public.mp_library_assets a WHERE a.sha256=p_sha AND EXISTS(SELECT 1 FROM public.mp_generation_lineage_edges e WHERE e.child_sha=p_sha))
  UNION ALL
  (SELECT 10,'rendition-identity',NULL,NULL,NULL,NULL,jsonb_build_object('rendition',r.id,'object',r.object_sha),true
   FROM public.mp_media_renditions r WHERE r.identity_sha=p_sha ORDER BY r.created_at,r.id LIMIT 1)) x
 WHERE p_sha ~ '^[a-f0-9]{64}$' $$;

-- 7. Automatic recording --------------------------------------------------------------------------------------------
-- The answer comes from the facts above and from nothing the caller says. A digest the database knows nothing about is
-- left unrecorded. A later calibration fact sets the flag on an existing record; nothing else is ever rewritten.
CREATE OR REPLACE FUNCTION public.mp_artwork_record_digest(p_sha text,p_via text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE f record; any_canvas boolean;
BEGIN
 SELECT bool_or(x.canvas) INTO any_canvas FROM public.mp_artwork_digest_facts(p_sha) x;
 SELECT * INTO f FROM public.mp_artwork_digest_facts(p_sha) x ORDER BY x.priority LIMIT 1;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO public.mp_artwork_digest_provenance(sha256,basis,calibration,origin,provider_receipt_sha256,registry_id,registry_sha256,width,height,facts,facts_sha256,recorded_via)
  VALUES(p_sha,f.basis,any_canvas,f.origin,f.receipt,f.registry_id,CASE WHEN f.registry_id IS NOT NULL THEN p_sha END,f.width,f.height,f.facts,encode(sha256(convert_to(f.facts::text,'UTF8')),'hex'),p_via)
  ON CONFLICT (sha256) DO NOTHING;
 IF any_canvas THEN
  UPDATE public.mp_artwork_digest_provenance SET calibration=true,flagged_at=clock_timestamp(),flag_reason='recorded facts: 2560x1440' WHERE sha256=p_sha AND NOT calibration;
 END IF;
 RETURN true;
END $$;
-- Recording must never undo the write that caused it (a generation completion settles money), so a failure is a warning
-- and the digest stays unrecorded, which delivery refuses.
CREATE OR REPLACE FUNCTION public.mp_artwork_record_digests() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n jsonb:=to_jsonb(NEW); k text; d text;
BEGIN
 FOREACH k IN ARRAY TG_ARGV LOOP
  d:=n->>k;
  IF d IS NULL THEN CONTINUE; END IF;
  BEGIN PERFORM public.mp_artwork_record_digest(d,TG_TABLE_NAME);
  EXCEPTION WHEN others THEN RAISE WARNING 'digest % left unrecorded: %',d,SQLERRM; END;
 END LOOP;
 RETURN NULL;
END $$;
DO $$ DECLARE t text; a text; BEGIN
 FOR t,a IN SELECT * FROM (VALUES
  ('mp_generation_outputs','''result_sha'',''configuration_sha'',''vehicle_source_sha'',''composition_sha'',''background_sha'''),
  ('mp_generation_lineage_edges','''child_sha'',''parent_sha'''),
  ('mp_media_renditions','''object_sha'',''master_sha'',''background_sha'',''identity_sha'''),
  ('mp_media_objects','''sha256'''),
  ('mp_library_assets','''sha256'''),
  ('mp_generation_slots','''background_sha'',''composition_sha'''),
  ('mp_plate_provenance','''background_sha'''),
  ('mp_artwork_configuration_documents','''configuration_sha'''),
  ('mp_generation_configuration_evidence','''source_document_sha'''),
  ('mp_vehicle_photographs','''sha256''')) v LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS mp_artwork_record_digests ON public.%I',t);
  EXECUTE format('CREATE TRIGGER mp_artwork_record_digests AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.mp_artwork_record_digests(%s)',t,a);
 END LOOP;
END $$;

-- 8. Standing of a record -------------------------------------------------------------------------------------------
-- This function is the one seam for "independently verified evidence". A record stands when the facts derive to exactly
-- what was recorded, no source says calibration against it, and a still-independent reviewer saw the same thing.
--   unrecorded | disagrees (loud: read as calibration) | unverified (read as no evidence) | verified
CREATE OR REPLACE FUNCTION public.mp_artwork_digest_standing(p_sha text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN g.sha256 IS NULL THEN 'unrecorded'
  WHEN g.basis='flagged' THEN 'verified'
  WHEN g.facts_sha256<>encode(sha256(convert_to(g.facts::text,'UTF8')),'hex')
   OR NOT EXISTS(SELECT 1 FROM public.mp_artwork_digest_facts(p_sha) x WHERE x.basis=g.basis AND x.facts=g.facts AND x.origin IS NOT DISTINCT FROM g.origin
    AND x.receipt IS NOT DISTINCT FROM g.provider_receipt_sha256 AND x.registry_id IS NOT DISTINCT FROM g.registry_id AND (x.width,x.height) IS NOT DISTINCT FROM (g.width,g.height))
   OR (NOT g.calibration AND EXISTS(SELECT 1 FROM public.mp_artwork_digest_facts(p_sha) x WHERE x.canvas)) THEN 'disagrees'
  WHEN EXISTS(SELECT 1 FROM public.mp_artwork_digest_verifications v WHERE v.sha256=p_sha AND v.verdict='disagrees') THEN 'disagrees'
  WHEN EXISTS(SELECT 1 FROM public.mp_artwork_digest_verifications v WHERE v.sha256=p_sha AND v.facts_sha256=g.facts_sha256 AND v.verdict='agrees' AND public.mp_reviewer_still_independent(v.verified_by)) THEN 'verified'
  ELSE 'unverified' END
 FROM (SELECT 1) one LEFT JOIN public.mp_artwork_digest_provenance g ON g.sha256=p_sha $$;

-- The reviewer states what they saw, not whether they agree. A difference is stored and refuses delivery for good.
CREATE OR REPLACE FUNCTION public.mp_reviewer_verify_digest(p_sha text,p_calibration boolean,p_width integer,p_height integer,p_evidence_ref text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer('artwork-engineering-certification'); g public.mp_artwork_digest_provenance%ROWTYPE; v text;
BEGIN
 IF p_calibration IS NULL OR (p_width IS NULL)<>(p_height IS NULL) THEN RAISE EXCEPTION 'state what you saw' USING ERRCODE='22023'; END IF;
 SELECT * INTO g FROM public.mp_artwork_digest_provenance WHERE sha256=p_sha;
 IF NOT FOUND THEN RAISE EXCEPTION 'digest is not recorded' USING ERRCODE='55000'; END IF;
 v:=CASE WHEN public.mp_artwork_digest_standing(p_sha)<>'disagrees' AND p_calibration=g.calibration AND (p_width,p_height) IS NOT DISTINCT FROM (g.width,g.height) THEN 'agrees' ELSE 'disagrees' END;
 INSERT INTO public.mp_artwork_digest_verifications(sha256,facts_sha256,verdict,seen,evidence_ref,verified_by)
  VALUES(p_sha,g.facts_sha256,v,jsonb_build_object('calibration',p_calibration,'width',p_width,'height',p_height),p_evidence_ref,v_actor);
 IF v='disagrees' THEN RAISE WARNING 'digest % does not verify against its record',p_sha; END IF;
 RETURN v;
END $$;

-- 9. Commands -------------------------------------------------------------------------------------------------------
-- The only thing a person may say about calibration is that something IS one, including a render made outside this queue.
CREATE OR REPLACE FUNCTION public.mp_admin_flag_calibration_digest(p_sha text,p_reason text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
BEGIN
 INSERT INTO public.mp_artwork_digest_provenance(sha256,basis,calibration,facts,facts_sha256,recorded_via,flagged_by,flagged_at,flag_reason)
  VALUES(p_sha,'flagged',true,'{}',encode(sha256(convert_to('{}','UTF8')),'hex'),'mp_admin_flag_calibration_digest',v_actor,clock_timestamp(),v_reason) ON CONFLICT (sha256) DO NOTHING;
 UPDATE public.mp_artwork_digest_provenance SET calibration=true,flagged_by=v_actor,flagged_at=clock_timestamp(),flag_reason=v_reason WHERE sha256=p_sha AND NOT calibration;
 RETURN 'calibration';
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_record_configuration_document(p_document jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); d text:=public.mp_artwork_configuration_digest(p_document);
BEGIN
 INSERT INTO public.mp_artwork_configuration_documents(configuration_sha,oem,document,recorded_by) VALUES(d,p_document#>>'{identity,oem}',p_document,v_actor);
 RETURN d;
END $$;
-- Year, make and model are read from the facts an existing decode source produced for this VIN, never typed.
CREATE OR REPLACE FUNCTION public.mp_admin_record_vehicle_decode(p_source_record uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); r public.vehicle_source_records%ROWTYPE; y text; mk text; md text; tr text; v uuid;
BEGIN
 SELECT * INTO r FROM public.vehicle_source_records WHERE id=p_source_record;
 IF NOT FOUND OR r.source_kind NOT IN ('oem_authorized','neovin','vin_decode') THEN RAISE EXCEPTION 'not a decode source record' USING ERRCODE='55000'; END IF;
 SELECT max(f.fact_value->>'v') FILTER (WHERE f.fact_key='model_year'),max(f.fact_value->>'v') FILTER (WHERE f.fact_key='make'),
  max(f.fact_value->>'v') FILTER (WHERE f.fact_key='model'),max(f.fact_value->>'v') FILTER (WHERE f.fact_key='trim') INTO y,mk,md,tr
  FROM public.vehicle_facts f WHERE f.source_record_id=r.id AND f.tenant_id=r.tenant_id AND f.source_kind=r.source_kind AND f.overridden_by IS NULL AND f.confidence IN ('VERIFIED','HIGH');
 IF EXISTS(SELECT 1 FROM public.vehicle_facts f WHERE f.source_record_id=r.id AND f.tenant_id=r.tenant_id AND f.fact_key IN ('model_year','make','model') GROUP BY f.fact_key HAVING count(DISTINCT f.fact_value->>'v')>1)
  OR EXISTS(SELECT 1 FROM public.vehicle_fact_conflicts k WHERE k.tenant_id=r.tenant_id AND k.vehicle_id=r.vehicle_id AND k.status='open' AND k.fact_key IN ('model_year','make','model')) THEN
  RAISE EXCEPTION 'the sources disagree about this vehicle' USING ERRCODE='55000';
 END IF;
 IF y IS NULL OR y !~ '^[12][0-9]{3}$' OR mk IS NULL OR md IS NULL THEN RAISE EXCEPTION 'the source record decoded no year, make and model' USING ERRCODE='55000'; END IF;
 INSERT INTO public.mp_vehicle_decode_records(tenant_id,vin,source_record_id,decoder_kind,decoder_name,payload_sha256,model_year,make,model,"trim",decoded_at,recorded_by)
  VALUES(r.tenant_id,upper(btrim(r.vin)),r.id,r.source_kind,r.source_name,encode(sha256(convert_to(r.payload::text,'UTF8')),'hex'),y::integer,mk,md,tr,r.retrieved_at,v_actor) RETURNING id INTO v;
 RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_intake_vehicle_photograph(p_stay uuid,p_sha text,p_mime text,p_bytes bigint,p_width integer,p_height integer,p_source_ref text,p_rights_ref text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); s public.mp_inventory_stays%ROWTYPE; v uuid;
BEGIN
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND closed_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'no open stay' USING ERRCODE='55000'; END IF;
 IF public.mp_generation_digest_excluded_direct(p_sha) THEN RAISE EXCEPTION 'historical-or-excluded-digest' USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_vehicle_photograph_subjects(sha256,vin) VALUES(p_sha,s.vin) ON CONFLICT (sha256) DO NOTHING;
 INSERT INTO public.mp_vehicle_photographs(tenant_id,store_id,stay_id,vin,sha256,mime_type,byte_count,width,height,source_ref,rights_evidence_ref,intake_by)
  VALUES(s.tenant_id,s.store_id,s.id,s.vin,p_sha,p_mime,p_bytes,p_width,p_height,p_source_ref,p_rights_ref,v_actor) RETURNING id INTO v;
 RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.mp_reviewer_decide_vehicle_photograph(p_photograph uuid,p_decision text,p_vin_seen text,p_evidence_ref text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_require_independent_reviewer('artwork-engineering-certification'); p public.mp_vehicle_photographs%ROWTYPE;
BEGIN
 SELECT * INTO p FROM public.mp_vehicle_photographs WHERE id=p_photograph;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown photograph' USING ERRCODE='22023'; END IF;
 IF p.intake_by=v_actor THEN RAISE EXCEPTION 'the intake person cannot review' USING ERRCODE='42501'; END IF;
 IF p_decision='approved' AND p_vin_seen IS DISTINCT FROM p.vin THEN RAISE EXCEPTION 'the photograph is not of this VIN' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_vehicle_photograph_decisions(photograph_id,decision,vin_seen,evidence_ref,decided_by) VALUES(p.id,p_decision,p_vin_seen,p_evidence_ref,v_actor);
 RETURN p_decision;
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_revoke_vehicle_photograph(p_photograph uuid,p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super();
BEGIN
 INSERT INTO public.mp_vehicle_photograph_decisions(photograph_id,decision,evidence_ref,decided_by) VALUES(p_photograph,'revoked',p_reason,v_actor);
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_set_marketpass_layouts(p_condition text,p_expected bigint,p_layouts text[],p_reason text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
 o public.mp_marketpass_layout_policy%ROWTYPE; n public.mp_marketpass_layout_policy%ROWTYPE;
BEGIN
 IF p_condition IS NULL OR p_expected IS NULL OR p_layouts IS NULL THEN RAISE EXCEPTION 'invalid request' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mp_marketpass_layout_policy:'||p_condition,0));
 SELECT * INTO o FROM public.mp_marketpass_layout_policy WHERE condition=p_condition FOR UPDATE;
 IF coalesce(o.revision,0)<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 INSERT INTO public.mp_marketpass_layout_policy(condition,layouts,revision,updated_by) VALUES(p_condition,p_layouts,1,v_actor)
  ON CONFLICT (condition) DO UPDATE SET layouts=EXCLUDED.layouts,revision=mp_marketpass_layout_policy.revision+1,updated_by=v_actor,updated_at=clock_timestamp()
  RETURNING * INTO n;
 INSERT INTO public.mp_media_admin_audit(scope,subject,revision,actor_id,reason,before_state,after_state)
  VALUES('platform-policy','marketpass-layouts:'||p_condition,n.revision,v_actor,v_reason,CASE WHEN o.condition IS NULL THEN NULL ELSE to_jsonb(o) END,to_jsonb(n));
 RETURN n.revision;
END $$;
-- The approver names the three digests they reviewed; lighting and position come from the bound composition. Only the
-- exact 1920x1080 desktop composite qualifies: the 2560x1440 profile is calibration, never a destination.
CREATE OR REPLACE FUNCTION public.mp_admin_approve_artwork_delivery(p_tenant uuid,p_rendition uuid,p_object_sha text,p_vehicle_sha text,p_background_sha text,p_layouts text[],p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason); c record; v uuid;
BEGIN
 SELECT b.composition_code,a.scene,a.anchor INTO c FROM public.mp_media_renditions r
  JOIN public.mp_composition_bindings b ON b.rendition_id=r.id AND b.tenant_id=r.tenant_id AND b.object_sha=r.object_sha AND b.device_profile='mp-ref02-desktop'
  JOIN public.mp_approved_compositions a ON a.code=b.composition_code AND a.family='cinematic'
  JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND (o.width,o.height)=(1920,1080)
  WHERE r.id=p_rendition AND r.tenant_id=p_tenant AND r.channel='marketpass' AND r.object_sha=p_object_sha AND r.master_sha=p_vehicle_sha AND r.background_sha=p_background_sha;
 IF NOT FOUND THEN RAISE EXCEPTION 'not the native desktop composite that was reviewed' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_artwork_delivery_approvals(tenant_id,rendition_id,object_sha,vehicle_sha,background_sha,composition_code,lighting,position,layouts,approved_by,reason)
  VALUES(p_tenant,p_rendition,p_object_sha,p_vehicle_sha,p_background_sha,c.composition_code,CASE c.scene WHEN 'cinematic' THEN 'dusk' ELSE c.scene END,CASE c.anchor WHEN 'centered' THEN 'center' ELSE c.anchor END,p_layouts,v_actor,v_reason)
  RETURNING id INTO v;
 RETURN v;
END $$;
CREATE OR REPLACE FUNCTION public.mp_admin_revoke_artwork_delivery(p_approval uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=public.mp_admin_require_super(); v_reason text:=public.mp_admin_check_reason(p_reason);
BEGIN
 UPDATE public.mp_artwork_delivery_approvals SET revoked_by=v_actor,revoked_at=clock_timestamp(),revoked_reason=v_reason WHERE id=p_approval AND revoked_at IS NULL;
 RETURN FOUND;
END $$;

-- 10. Explicit grants -----------------------------------------------------------------------------------------------
DO $$
DECLARE f text; r text; t text;
 tables text[]:=ARRAY['mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photograph_subjects','mp_vehicle_photographs','mp_vehicle_photograph_decisions',
  'mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications'];
 internal text[]:=ARRAY['mp_artwork_canonical_json(jsonb)','mp_artwork_configuration_digest(jsonb)','mp_vin_model_year(text)','mp_native_evidence_guard()','mp_artwork_digest_facts(text)','mp_vehicle_photograph_approved(uuid)',
  'mp_artwork_record_digest(text,text)','mp_artwork_record_digests()','mp_artwork_digest_standing(text)'];
 people text[]:=ARRAY['mp_reviewer_verify_digest(text,boolean,integer,integer,text)','mp_admin_flag_calibration_digest(text,text)','mp_admin_record_configuration_document(jsonb)','mp_admin_record_vehicle_decode(uuid)',
  'mp_admin_intake_vehicle_photograph(uuid,text,text,bigint,integer,integer,text,text)','mp_reviewer_decide_vehicle_photograph(uuid,text,text,text)','mp_admin_revoke_vehicle_photograph(uuid,text)',
  'mp_admin_set_marketpass_layouts(text,bigint,text[],text)','mp_admin_approve_artwork_delivery(uuid,uuid,text,text,text,text[],text)','mp_admin_revoke_artwork_delivery(uuid,text)'];
BEGIN
 FOREACH t IN ARRAY tables LOOP EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t); EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t); END LOOP;
 FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f); END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  CONTINUE WHEN NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r);
  FOREACH t IN ARRAY tables LOOP EXECUTE format('REVOKE ALL ON public.%I FROM %I',t,r); END LOOP;
  FOREACH f IN ARRAY internal||people LOOP EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM %I',f,r); END LOOP;
 END LOOP;
 -- Each checks its caller itself: Super Admin, or an independent reviewer with an active grant.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
  FOREACH f IN ARRAY people LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated',f); END LOOP;
 END IF;
END $$;

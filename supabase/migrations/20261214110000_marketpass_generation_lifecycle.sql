-- MarketPASS generation lifecycle on the single #197 queue (20261214100000).
-- No second queue. Adds, still DISABLED and mock-only:
--  * pinned native screen geometry (r2) and exact approved composition slots
--  * authoritative vehicle configuration evidence bound to pinned OEM catalogs
--  * historical digest and derivative exclusion
--  * private storage registration of every result, and orphan reconciliation
--  * independent review, replacement and retirement of generated artwork
--  * emergency stop and recovery
--  * missing artwork detection against approved slots
-- Spending limits and owner authorization from 20261214100000 are unchanged.
-- Nothing here generates, publishes or delivers. Customer Room stays held: no
-- cr-* profile exists in the native table and no slot can name one.
BEGIN;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS emergency_stop boolean NOT NULL DEFAULT false;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS stop_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.mp_generation_control ADD COLUMN IF NOT EXISTS stop_reason text;

-- Native geometry from KenCarbiz/marketpass-artwork manifests/native-screen-profiles-v1.json,
-- revision 2026-12-11-r2, commit df7dbe20fd678c59d5571ef4ecca5ec3795c0957, blob 8c8d937.
CREATE TABLE IF NOT EXISTS public.mp_generation_native_profiles (
 device_profile text PRIMARY KEY,
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 width integer NOT NULL CHECK (width BETWEEN 1 AND 20000),
 height integer NOT NULL CHECK (height BETWEEN 1 AND 20000),
 manifest_revision text NOT NULL,
 manifest_blob text NOT NULL
);
INSERT INTO public.mp_generation_native_profiles(device_profile,destination,width,height,manifest_revision,manifest_blob) VALUES
 ('mp-ref02-desktop','marketpass',1920,1080,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-desktop-hidpi','marketpass',2560,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-tablet','marketpass',1600,1200,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-mobile','marketpass',1280,960,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('mp-ref02-ultrawide','marketpass',3440,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-3x2','inventory',1920,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-4x3','inventory',1920,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-classic-square','inventory',1280,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-3x2','inventory',1920,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-4x3','inventory',1920,1440,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c'),
 ('inventory-oem-signature-square','inventory',1280,1280,'2026-12-11-r2','8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c')
ON CONFLICT (device_profile) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_generation_reviewers (
 user_id uuid PRIMARY KEY,
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- One exact composition slot of the approved coverage manifest.
CREATE TABLE IF NOT EXISTS public.mp_generation_slots (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 manifest_revision text NOT NULL CHECK (manifest_revision ~ '^[A-Za-z0-9._-]{1,64}$'),
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 background_version text NOT NULL CHECK (background_version ~ '^[a-z0-9-]{1,64}$'),
 composition_code text NOT NULL CHECK (composition_code ~ '^[A-Za-z0-9._-]{1,64}$'),
 device_profile text NOT NULL REFERENCES public.mp_generation_native_profiles(device_profile),
 width integer NOT NULL, height integer NOT NULL,
 composition_sha text NOT NULL CHECK (composition_sha ~ '^[a-f0-9]{64}$'),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','withdrawn')),
 registered_by uuid NOT NULL, approved_by uuid,
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (manifest_revision,destination,background_version,composition_code,device_profile),
 CHECK ((status='approved')=(approved_by IS NOT NULL) OR status='withdrawn'),
 CHECK (approved_by IS NULL OR approved_by<>registered_by)
);

-- OEM model catalogs pinned from authoritative order guides or dealer data feeds.
-- Empty until Ken supplies reviewed catalogs: every vehicle holds until then.
CREATE TABLE IF NOT EXISTS public.mp_generation_oem_catalogs (
 oem text NOT NULL CHECK (oem IN ('infiniti','nissan','hyundai','volkswagen')),
 model_year integer NOT NULL CHECK (model_year BETWEEN 2020 AND 2035),
 model text NOT NULL CHECK (model ~ '^[A-Za-z0-9 .-]{1,40}$'),
 catalog_sha256 text NOT NULL CHECK (catalog_sha256 ~ '^[a-f0-9]{64}$'),
 source_kind text NOT NULL CHECK (source_kind IN ('oem-order-guide','oem-dealer-data-feed')),
 evidence_ref text NOT NULL CHECK (length(evidence_ref) BETWEEN 3 AND 256),
 pinned_by uuid NOT NULL,
 pinned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (oem,model_year,model)
);

-- A vehicle configuration established by a per-VIN manufacturer document.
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

-- Historical artwork and anything derived from it can never be an input or a result.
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
 lineage text[] NOT NULL CHECK (cardinality(lineage) BETWEEN 1 AND 8),
 replaces uuid REFERENCES public.mp_generation_outputs(id),
 state text NOT NULL DEFAULT 'pending-review' CHECK (state IN ('pending-review','approved','rejected','retired')),
 reviewed_by uuid, review_notes text, retired_reason text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (storage_key='mp-private/generation/'||result_sha||'.webp'),
 CHECK (state NOT IN ('approved','rejected') OR reviewed_by IS NOT NULL OR review_notes='excluded-digest'),
 CHECK ((state='retired')=(retired_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_generation_one_approved_per_slot ON public.mp_generation_outputs(slot_identity) WHERE state='approved';

CREATE OR REPLACE FUNCTION public.mp_generation_slot_identity(p_spec jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to('mp-generation-spec-v1|'||p_spec::text,'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.mp_generation_require_running() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF (SELECT emergency_stop FROM public.mp_generation_control WHERE singleton) THEN
  RAISE EXCEPTION 'generation emergency stop is engaged' USING ERRCODE='55000';
 END IF;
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

-- The exact approved slot and authoritative configuration a spec must match.
CREATE OR REPLACE FUNCTION public.mp_generation_spec_admissible(p_spec jsonb) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE
  WHEN NOT public.mp_generation_spec_valid(p_spec) THEN 'invalid-spec'
  WHEN NOT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles n WHERE n.device_profile=p_spec->>'deviceProfile'
    AND n.destination=p_spec->>'destination' AND n.width=(p_spec->>'width')::int AND n.height=(p_spec->>'height')::int
    AND n.manifest_revision=p_spec->>'manifestRevision') THEN 'not-native-geometry'
  WHEN NOT EXISTS(SELECT 1 FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=p_spec->>'manifestRevision'
    AND s.destination=p_spec->>'destination' AND s.background_version=p_spec->>'backgroundVersion' AND s.composition_code=p_spec->>'compositionCode'
    AND s.device_profile=p_spec->>'deviceProfile' AND s.width=(p_spec->>'width')::int AND s.height=(p_spec->>'height')::int) THEN 'slot-not-approved'
  WHEN NOT EXISTS(SELECT 1 FROM public.mp_generation_configuration_evidence e JOIN public.mp_generation_oem_catalogs c
    ON c.oem=e.oem AND c.model_year=e.model_year AND c.model=e.model AND c.catalog_sha256=e.catalog_sha256
    WHERE e.configuration_sha=p_spec->>'configurationSha' AND e.oem=p_spec->>'oem') THEN 'configuration-evidence-required'
  WHEN public.mp_generation_digest_excluded(p_spec->>'configurationSha') THEN 'excluded-digest'
  ELSE 'ok' END $$;

-- Owner commands, lease and dispatch now also honor the emergency stop.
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

-- Completion with the result registered in private storage. Spend is settled
-- through the #197 completion; an excluded digest is settled and rejected.
CREATE OR REPLACE FUNCTION public.mp_generation_complete_private(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text,
 p_storage_key text,p_byte_count bigint,p_width integer,p_height integer,p_lineage text[])
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; outcome text; excluded boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_result_sha IS NULL OR p_result_sha !~ '^[a-f0-9]{64}$' OR p_storage_key IS DISTINCT FROM 'mp-private/generation/'||p_result_sha||'.webp'
   OR p_byte_count IS NULL OR p_byte_count NOT BETWEEN 1 AND 52428800 OR p_lineage IS NULL OR cardinality(p_lineage) NOT BETWEEN 1 AND 8
   OR NOT (j.spec->>'configurationSha')=ANY(p_lineage) OR EXISTS(SELECT 1 FROM unnest(p_lineage) l WHERE l !~ '^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'invalid private completion' USING ERRCODE='22023';
 END IF;
 IF p_width IS DISTINCT FROM (j.spec->>'width')::int OR p_height IS DISTINCT FROM (j.spec->>'height')::int THEN
  RAISE EXCEPTION 'result geometry is not the native slot geometry' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.result_sha=p_result_sha) THEN
  RAISE EXCEPTION 'result digest already registered' USING ERRCODE='23505';
 END IF;
 excluded:=public.mp_generation_digest_excluded(p_result_sha) OR EXISTS(SELECT 1 FROM unnest(p_lineage) l WHERE public.mp_generation_digest_excluded(l));
 outcome:=public.mp_generation_complete(p_job,p_lease,p_result_sha,p_actual_cents,p_receipt);
 IF outcome IS NULL THEN RETURN NULL; END IF;
 INSERT INTO public.mp_generation_outputs(job_id,slot_identity,spec,result_sha,storage_key,private,byte_count,width,height,lineage,replaces,state,review_notes)
  VALUES(j.id,coalesce(j.slot_identity,public.mp_generation_slot_identity(j.spec)),j.spec,p_result_sha,p_storage_key,true,p_byte_count,p_width,p_height,p_lineage,
   j.replaces_output,CASE WHEN excluded THEN 'rejected' ELSE 'pending-review' END,CASE WHEN excluded THEN 'excluded-digest' END);
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN excluded THEN 'reject-excluded' ELSE 'register-private' END,coalesce(j.worker_id,'system'),
  jsonb_build_object('resultSha',p_result_sha,'storageKey',p_storage_key,'byteCount',p_byte_count,'lineage',to_jsonb(p_lineage)));
 RETURN CASE WHEN excluded THEN outcome||'-rejected-excluded' ELSE outcome END;
END $$;

-- Independent review: the reviewer is not the owner who authorized the work.
CREATE OR REPLACE FUNCTION public.mp_generation_review(p_output uuid,p_decision text,p_notes text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rev uuid; o public.mp_generation_outputs%ROWTYPE; v_owner uuid; prior public.mp_generation_outputs%ROWTYPE;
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
  IF NOT EXISTS(SELECT 1 FROM public.mp_generation_slots s WHERE s.status='approved' AND s.manifest_revision=o.spec->>'manifestRevision'
     AND s.destination=o.spec->>'destination' AND s.background_version=o.spec->>'backgroundVersion' AND s.composition_code=o.spec->>'compositionCode'
     AND s.device_profile=o.spec->>'deviceProfile') THEN
   RAISE EXCEPTION 'slot is no longer approved' USING ERRCODE='55000';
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

-- Emergency stop: immediate, any owner. In-flight leases that never reached a
-- provider go back to the queue without spending an attempt; dispatched work is
-- left for reconciliation so nothing billed is lost or repeated.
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

-- Slot registration and independent approval of an exact composition.
CREATE OR REPLACE FUNCTION public.mp_generation_register_slot(p_manifest_revision text,p_destination text,p_background_version text,
 p_composition_code text,p_device_profile text,p_width integer,p_height integer,p_composition_sha text,p_evidence_ref text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles n WHERE n.device_profile=p_device_profile AND n.destination=p_destination
   AND n.width=p_width AND n.height=p_height AND n.manifest_revision=p_manifest_revision) THEN
  RAISE EXCEPTION 'slot is not native geometry of the pinned manifest' USING ERRCODE='22023';
 END IF;
 INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,registered_by,evidence_ref)
  VALUES(p_manifest_revision,p_destination,p_background_version,p_composition_code,p_device_profile,p_width,p_height,p_composition_sha,v_owner,p_evidence_ref)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(NULL,NULL,'register-slot',v_owner::text,jsonb_build_object('slot',v,'profile',p_device_profile,'composition',p_composition_code,'compositionSha',p_composition_sha));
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

CREATE OR REPLACE FUNCTION public.mp_generation_register_configuration(p_configuration_sha text,p_oem text,p_model_year integer,p_model text,
 p_source_kind text,p_source_document_sha text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; c public.mp_generation_oem_catalogs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 SELECT * INTO c FROM public.mp_generation_oem_catalogs WHERE oem=p_oem AND model_year=p_model_year AND model=p_model;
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

CREATE OR REPLACE FUNCTION public.mp_generation_exclude_digests(p_digests text[],p_reason text,p_evidence_ref text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid:=public.mp_generation_require_owner(); n integer;
BEGIN
 IF p_reason NOT IN ('historical','derivative') THEN RAISE EXCEPTION 'exclusion reason' USING ERRCODE='22023'; END IF;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) SELECT DISTINCT d,p_reason,p_evidence_ref FROM unnest(p_digests) d ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 PERFORM public.mp_generation_audit(NULL,NULL,'exclude-digests',v_owner::text,jsonb_build_object('count',n,'reason',p_reason,'evidence',p_evidence_ref));
 RETURN n;
END $$;

-- Missing artwork: approved slots of the vehicle's destinations without approved
-- artwork for this exact configuration. Read-only; enqueueing is a separate,
-- owner-authorized step.
CREATE OR REPLACE FUNCTION public.mp_generation_missing_slots(p_oem text,p_configuration_sha text,p_manifest_revision text)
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

-- Orphan reconciliation of the private generation prefix. Reports only: it never
-- deletes, so a human decides what an orphan is.
CREATE OR REPLACE FUNCTION public.mp_generation_reconcile_storage(p_objects jsonb)
RETURNS TABLE(kind text,storage_key text,sha256 text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE n_orphan integer; n_missing integer; n_mismatch integer;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF jsonb_typeof(p_objects)<>'array' OR jsonb_array_length(p_objects)>100000 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_objects) e
   WHERE jsonb_typeof(e)<>'object' OR jsonb_typeof(e->'key')<>'string' OR jsonb_typeof(e->'private')<>'boolean' OR (e->>'sha256') !~ '^[a-f0-9]{64}$') THEN
  RAISE EXCEPTION 'storage listing shape' USING ERRCODE='22023';
 END IF;
 CREATE TEMP TABLE IF NOT EXISTS mp_gen_listing(k text,s text,p boolean) ON COMMIT DROP;
 DELETE FROM mp_gen_listing;
 INSERT INTO mp_gen_listing SELECT e->>'key',e->>'sha256',(e->>'private')::boolean FROM jsonb_array_elements(p_objects) e WHERE e->>'key' LIKE 'mp-private/generation/%';
 RETURN QUERY
  SELECT 'orphan-object'::text,l.k,l.s FROM mp_gen_listing l WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.storage_key=l.k)
  UNION ALL
  SELECT 'missing-object',o.storage_key,o.result_sha FROM public.mp_generation_outputs o WHERE NOT EXISTS(SELECT 1 FROM mp_gen_listing l WHERE l.k=o.storage_key)
  UNION ALL
  SELECT 'mismatch',o.storage_key,l.s FROM public.mp_generation_outputs o JOIN mp_gen_listing l ON l.k=o.storage_key WHERE l.s<>o.result_sha OR NOT l.p
  ORDER BY 1,2;
 SELECT count(*) FILTER (WHERE NOT EXISTS(SELECT 1 FROM public.mp_generation_outputs o WHERE o.storage_key=l.k)) INTO n_orphan FROM mp_gen_listing l;
 SELECT count(*) INTO n_missing FROM public.mp_generation_outputs o WHERE NOT EXISTS(SELECT 1 FROM mp_gen_listing l WHERE l.k=o.storage_key);
 SELECT count(*) INTO n_mismatch FROM public.mp_generation_outputs o JOIN mp_gen_listing l ON l.k=o.storage_key WHERE l.s<>o.result_sha OR NOT l.p;
 PERFORM public.mp_generation_audit(NULL,NULL,'storage-reconcile','system',jsonb_build_object('orphans',n_orphan,'missing',n_missing,'mismatch',n_mismatch));
END $$;

ALTER TABLE public.mp_generation_native_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_reviewers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_oem_catalogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_configuration_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_excluded_digests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_outputs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_native_profiles,public.mp_generation_reviewers,public.mp_generation_slots,public.mp_generation_oem_catalogs,
 public.mp_generation_configuration_evidence,public.mp_generation_excluded_digests,public.mp_generation_outputs
 FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_generation_slot_identity(jsonb),public.mp_generation_require_running(),public.mp_generation_require_reviewer(),
 public.mp_generation_digest_excluded(text),public.mp_generation_spec_admissible(jsonb),
 public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid),public.mp_generation_enqueue(uuid,text,jsonb),
 public.mp_generation_enqueue_replacement(uuid,text,uuid,text),
 public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,text[]),
 public.mp_generation_review(uuid,text,text),public.mp_generation_retire(uuid,text),
 public.mp_generation_emergency_stop(text),public.mp_generation_emergency_release(bigint,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text),public.mp_generation_approve_slot(uuid),
 public.mp_generation_pin_catalog(text,integer,text,text,text,text),
 public.mp_generation_register_configuration(text,text,integer,text,text,text),public.mp_generation_exclude_digests(text[],text,text),
 public.mp_generation_missing_slots(text,text,text),public.mp_generation_reconcile_storage(jsonb),
 public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text),public.mp_generation_claim(text,integer),
 public.mp_generation_mark_dispatched(uuid,uuid)
 FROM public,anon,authenticated,service_role;
-- The worker must register every result privately; the bare completion is no
-- longer a server entry point.
REVOKE ALL ON FUNCTION public.mp_generation_complete(uuid,uuid,text,integer,text) FROM public,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_generation_enqueue(uuid,text,jsonb),public.mp_generation_enqueue_replacement(uuid,text,uuid,text),
 public.mp_generation_review(uuid,text,text),public.mp_generation_retire(uuid,text),
 public.mp_generation_emergency_stop(text),public.mp_generation_emergency_release(bigint,text),
 public.mp_generation_register_slot(text,text,text,text,text,integer,integer,text,text),public.mp_generation_approve_slot(uuid),
 public.mp_generation_pin_catalog(text,integer,text,text,text,text),
 public.mp_generation_register_configuration(text,text,integer,text,text,text),public.mp_generation_exclude_digests(text[],text,text),
 public.mp_generation_missing_slots(text,text,text),public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.mp_generation_claim(text,integer),public.mp_generation_mark_dispatched(uuid,uuid),
 public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,text[]),
 public.mp_generation_reconcile_storage(jsonb),public.mp_generation_missing_slots(text,text,text)
 TO service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_native_profiles,public.mp_generation_reviewers,public.mp_generation_slots,public.mp_generation_oem_catalogs,public.mp_generation_configuration_evidence,public.mp_generation_excluded_digests,public.mp_generation_outputs FROM sandbox_exec';
END IF; END $$;
COMMIT;

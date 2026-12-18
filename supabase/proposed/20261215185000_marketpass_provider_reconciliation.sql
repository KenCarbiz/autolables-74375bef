-- PROPOSED ONLY: scratch certification, never a hosted migration until Ken
-- authorizes it. Applies after 20261215100000_marketpass_consolidated_authority.
--
-- Durable provider reconciliation evidence for the (locked) real-provider
-- adapter. Before anything is sent, the exact original request is recorded
-- once, against the dispatched job it serves, and checked against that job:
-- provider, model, native geometry, OEM, configuration, composition and
-- background lineage, the current camera calibration fingerprint and the
-- reserved ceiling. Reconciliation later reads this record, never the
-- provider's answer, to know what was asked. A charge is claimed once per
-- dispatch by primary key, so two workers can never record two charges for one
-- dispatch. Both tables are append-only. Nothing here dispatches or spends.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_generation_provider_requests (
 dispatch_key text PRIMARY KEY CHECK (dispatch_key ~ '^[A-Za-z0-9._:-]{16,128}$'),
 job_id uuid NOT NULL UNIQUE REFERENCES public.mp_generation_jobs(id),
 request_sha text NOT NULL CHECK (request_sha ~ '^[a-f0-9]{64}$'),
 provider text NOT NULL, model text NOT NULL, model_revision text NOT NULL CHECK (model_revision ~ '^[A-Za-z0-9._-]{1,64}$'),
 oem text NOT NULL, device_profile text NOT NULL, width integer NOT NULL, height integer NOT NULL,
 configuration_sha text NOT NULL, composition_sha text NOT NULL, background_sha text NOT NULL, camera_fingerprint text NOT NULL,
 max_charge_cents integer NOT NULL CHECK (max_charge_cents>0),
 body jsonb NOT NULL CHECK (jsonb_typeof(body)='object'),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS public.mp_generation_provider_charges (
 dispatch_key text PRIMARY KEY REFERENCES public.mp_generation_provider_requests(dispatch_key),
 charge_id text NOT NULL UNIQUE CHECK (charge_id ~ '^[A-Za-z0-9._:-]{4,128}$'),
 cents integer NOT NULL CHECK (cents>=0),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.mp_generation_provider_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_provider_charges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_provider_requests, public.mp_generation_provider_charges FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_provider_requests, public.mp_generation_provider_charges FROM anon'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_provider_requests, public.mp_generation_provider_charges FROM authenticated'; END IF;
 -- Evidence is written only through the validating functions, never by direct DML.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_provider_requests, public.mp_generation_provider_charges FROM service_role'; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON public.mp_generation_provider_requests, public.mp_generation_provider_charges FROM sandbox_exec'; END IF;
END $$;
CREATE OR REPLACE FUNCTION public.mp_generation_provider_evidence_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'provider reconciliation evidence is append-only' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_generation_provider_requests_guard ON public.mp_generation_provider_requests;
CREATE TRIGGER mp_generation_provider_requests_guard BEFORE UPDATE OR DELETE ON public.mp_generation_provider_requests
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_provider_evidence_guard();
DROP TRIGGER IF EXISTS mp_generation_provider_charges_guard ON public.mp_generation_provider_charges;
CREATE TRIGGER mp_generation_provider_charges_guard BEFORE UPDATE OR DELETE ON public.mp_generation_provider_charges
 FOR EACH ROW EXECUTE FUNCTION public.mp_generation_provider_evidence_guard();
DROP TRIGGER IF EXISTS mp_generation_provider_requests_no_truncate ON public.mp_generation_provider_requests;
CREATE TRIGGER mp_generation_provider_requests_no_truncate BEFORE TRUNCATE ON public.mp_generation_provider_requests
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();
DROP TRIGGER IF EXISTS mp_generation_provider_charges_no_truncate ON public.mp_generation_provider_charges;
CREATE TRIGGER mp_generation_provider_charges_no_truncate BEFORE TRUNCATE ON public.mp_generation_provider_charges
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_media_admin_audit_append_only();

-- Record the original request once. Every identity field is checked against
-- the dispatched job and the current authority; a second call with the same
-- digest is 'same', with any other digest it fails closed.
CREATE OR REPLACE FUNCTION public.mp_generation_record_provider_request(p_dispatch_key text,p_request_sha text,p_model_revision text,p_body jsonb)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; lin jsonb; cam text; fp text; old public.mp_generation_provider_requests%ROWTYPE; bad text;
BEGIN
 IF p_request_sha IS NULL OR p_request_sha !~ '^[a-f0-9]{64}$' OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'request record invalid' USING ERRCODE='22023'; END IF;
 SELECT * INTO old FROM public.mp_generation_provider_requests WHERE dispatch_key=p_dispatch_key;
 IF FOUND THEN
  IF old.request_sha=p_request_sha AND old.body=p_body AND old.model_revision=p_model_revision THEN RETURN 'same'; END IF;
  RAISE EXCEPTION 'conflicting request record for this dispatch' USING ERRCODE='23505';
 END IF;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE dispatch_key=p_dispatch_key FOR SHARE;
 IF NOT FOUND OR j.state<>'dispatched' THEN RAISE EXCEPTION 'no dispatched job for this dispatch key' USING ERRCODE='55000'; END IF;
 -- The request carries exactly the adapter's fields: a provider can never be
 -- handed extra geometry (camera, lens, steering ...) beyond the certified fingerprint.
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_body) x) IS DISTINCT FROM
    ARRAY['backgroundSha','cameraFingerprint','compositionSha','configurationSha','deviceProfile','height','maxChargeCents','model','modelRevision','oem','output','provider','seed','width']
  OR jsonb_typeof(p_body->'output') IS DISTINCT FROM 'object'
  OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(p_body->'output') x) IS DISTINCT FROM ARRAY['format','height','lossless','width'] THEN
  RAISE EXCEPTION 'request carries unexpected fields' USING ERRCODE='42501'; END IF;
 lin:=public.mp_generation_required_lineage(j.spec);
 SELECT m.camera_profile INTO cam FROM public.mp_generation_composition_matrix m
  WHERE m.composition_code=j.spec->>'compositionCode' AND m.device_profile=j.spec->>'deviceProfile';
 fp:=public.mp_composition_camera_fingerprint(cam);
 IF lin IS NULL OR fp IS NULL THEN RAISE EXCEPTION 'job lineage or camera calibration unavailable' USING ERRCODE='55000'; END IF;
 bad:=CASE
  WHEN p_body->>'provider' IS DISTINCT FROM j.provider THEN 'provider'
  WHEN p_body->>'model' IS DISTINCT FROM j.model THEN 'model'
  WHEN p_body->>'modelRevision' IS DISTINCT FROM p_model_revision THEN 'model revision'
  WHEN p_body->>'oem' IS DISTINCT FROM j.oem THEN 'oem'
  WHEN p_body->>'deviceProfile' IS DISTINCT FROM j.spec->>'deviceProfile' THEN 'device profile'
  WHEN p_body->'width' IS DISTINCT FROM j.spec->'width' OR p_body->'height' IS DISTINCT FROM j.spec->'height' THEN 'native geometry'
  WHEN p_body->'output'->'width' IS DISTINCT FROM j.spec->'width' OR p_body->'output'->'height' IS DISTINCT FROM j.spec->'height' THEN 'output geometry'
  WHEN p_body->>'configurationSha' IS DISTINCT FROM lin->>'configurationSha' THEN 'configuration'
  WHEN p_body->>'compositionSha' IS DISTINCT FROM lin->>'compositionSha' THEN 'composition'
  WHEN p_body->>'backgroundSha' IS DISTINCT FROM lin->>'backgroundSha' THEN 'background'
  WHEN p_body->>'cameraFingerprint' IS DISTINCT FROM fp THEN 'camera calibration'
  WHEN jsonb_typeof(p_body->'maxChargeCents')<>'number' OR (p_body->>'maxChargeCents')::numeric NOT BETWEEN 1 AND j.reserved_cents THEN 'charge ceiling'
  END;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'request does not match the dispatched job: %',bad USING ERRCODE='42501'; END IF;
 INSERT INTO public.mp_generation_provider_requests(dispatch_key,job_id,request_sha,provider,model,model_revision,oem,device_profile,width,height,
  configuration_sha,composition_sha,background_sha,camera_fingerprint,max_charge_cents,body)
 VALUES (p_dispatch_key,j.id,p_request_sha,j.provider,j.model,p_model_revision,j.oem,j.spec->>'deviceProfile',(j.spec->>'width')::int,(j.spec->>'height')::int,
  lin->>'configurationSha',lin->>'compositionSha',lin->>'backgroundSha',fp,(p_body->>'maxChargeCents')::int,p_body);
 RETURN 'recorded';
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_provider_request(p_dispatch_key text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('dispatchKey',r.dispatch_key,'requestSha',r.request_sha,'modelRevision',r.model_revision,'body',r.body,
  'charge',(SELECT jsonb_build_object('chargeId',c.charge_id,'cents',c.cents) FROM public.mp_generation_provider_charges c WHERE c.dispatch_key=r.dispatch_key))
 FROM public.mp_generation_provider_requests r WHERE r.dispatch_key=p_dispatch_key $$;

-- Claim the one charge of a dispatch. The primary key makes this atomic: a
-- concurrent second claim waits, then sees the first and fails closed unless it
-- is the same charge.
CREATE OR REPLACE FUNCTION public.mp_generation_claim_provider_charge(p_dispatch_key text,p_charge_id text,p_cents integer)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r public.mp_generation_provider_requests%ROWTYPE; c public.mp_generation_provider_charges%ROWTYPE; j public.mp_generation_jobs%ROWTYPE;
BEGIN
 SELECT * INTO r FROM public.mp_generation_provider_requests WHERE dispatch_key=p_dispatch_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'no recorded request for this dispatch' USING ERRCODE='55000'; END IF;
 IF p_cents IS NULL OR p_cents<0 OR p_cents>r.max_charge_cents THEN RAISE EXCEPTION 'charge exceeds the reserved ceiling' USING ERRCODE='42501'; END IF;
 -- The job row lock serialises a claim against completion, cancellation and a
 -- concurrent claim. A replay of the recorded charge is answered in any state;
 -- a new charge is accepted only while its job is dispatched under this key.
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=r.job_id FOR UPDATE;
 SELECT * INTO c FROM public.mp_generation_provider_charges WHERE dispatch_key=p_dispatch_key;
 IF FOUND THEN
  IF c.charge_id=p_charge_id AND c.cents=p_cents THEN RETURN 'same'; END IF;
  RAISE EXCEPTION 'duplicate charge for one dispatch' USING ERRCODE='23505';
 END IF;
 IF j.id IS NULL OR j.state<>'dispatched' OR j.dispatch_key IS DISTINCT FROM p_dispatch_key THEN
  RAISE EXCEPTION 'job is not awaiting a provider charge (state %)',coalesce(j.state,'missing') USING ERRCODE='55000'; END IF;
 INSERT INTO public.mp_generation_provider_charges(dispatch_key,charge_id,cents) VALUES (p_dispatch_key,p_charge_id,p_cents)
 ON CONFLICT DO NOTHING;
 IF FOUND THEN RETURN 'recorded'; END IF;
 SELECT * INTO c FROM public.mp_generation_provider_charges WHERE dispatch_key=p_dispatch_key;
 IF FOUND AND c.charge_id=p_charge_id AND c.cents=p_cents THEN RETURN 'same'; END IF;
 RAISE EXCEPTION 'duplicate charge for one dispatch' USING ERRCODE='23505';
END $$;

DO $$ DECLARE f text; BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_generation_record_provider_request(text,text,text,jsonb)','public.mp_generation_provider_request(text)',
  'public.mp_generation_claim_provider_charge(text,text,integer)'] LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM anon'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM authenticated'; END IF;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION '||f||' TO service_role'; END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.mp_generation_provider_evidence_guard() FROM PUBLIC;
COMMIT;

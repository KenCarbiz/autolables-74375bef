-- MarketPASS artwork generation job infrastructure, DISABLED.
-- Durable queue, duplicate prevention, idempotency, leases with retry and crash
-- recovery, reproducible cost estimation, spending limits, owner authorization
-- and a hash-chained, append-only audit history.
-- Locked in this build: mp_generation_control.mode can only be 'disabled' or
-- 'mock'. There is no live mode and no real provider; every mutating entry point
-- refuses while disabled. Only the database owner can switch a scratch database
-- to 'mock' for certification; no API role can. Lifting the lock needs a new,
-- owner-authorized migration. Customer Room is not a generation destination.
BEGIN;
CREATE TABLE IF NOT EXISTS public.mp_generation_control (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 mode text NOT NULL DEFAULT 'disabled' CHECK (mode IN ('disabled','mock')),
 max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 5),
 platform_job_cap_cents bigint NOT NULL DEFAULT 500 CHECK (platform_job_cap_cents BETWEEN 0 AND 10000)
);
INSERT INTO public.mp_generation_control(singleton) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_generation_owners (
 user_id uuid PRIMARY KEY,
 added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.mp_generation_price_book (
 provider text NOT NULL CHECK (provider ~ '^[a-z0-9-]{1,64}$'),
 model text NOT NULL CHECK (model ~ '^[a-z0-9.-]{1,64}$'),
 revision text NOT NULL CHECK (revision ~ '^[A-Za-z0-9._-]{1,64}$'),
 unit_cents integer NOT NULL CHECK (unit_cents BETWEEN 1 AND 1000),
 unit_pixels bigint NOT NULL CHECK (unit_pixels BETWEEN 262144 AND 67108864),
 active boolean NOT NULL DEFAULT false,
 PRIMARY KEY (provider,model,revision)
);
CREATE UNIQUE INDEX IF NOT EXISTS mp_generation_one_active_price ON public.mp_generation_price_book((true)) WHERE active;

CREATE TABLE IF NOT EXISTS public.mp_generation_budget (
 period_start date PRIMARY KEY CHECK (extract(day FROM period_start)=1),
 cap_cents bigint NOT NULL CHECK (cap_cents BETWEEN 0 AND 10000000),
 reserved_cents bigint NOT NULL DEFAULT 0 CHECK (reserved_cents>=0),
 settled_cents bigint NOT NULL DEFAULT 0 CHECK (settled_cents>=0),
 frozen boolean NOT NULL DEFAULT false,
 CHECK (frozen OR reserved_cents+settled_cents<=cap_cents)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_authorizations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES public.mp_generation_owners(user_id),
 oems text[] NOT NULL CHECK (cardinality(oems) BETWEEN 1 AND 4 AND oems <@ ARRAY['infiniti','nissan','hyundai','volkswagen']),
 max_jobs integer NOT NULL CHECK (max_jobs BETWEEN 1 AND 2000),
 max_job_cents integer NOT NULL CHECK (max_job_cents BETWEEN 0 AND 10000),
 max_total_cents bigint NOT NULL CHECK (max_total_cents BETWEEN 0 AND 10000000),
 used_jobs integer NOT NULL DEFAULT 0 CHECK (used_jobs>=0),
 reserved_cents bigint NOT NULL DEFAULT 0 CHECK (reserved_cents>=0),
 settled_cents bigint NOT NULL DEFAULT 0 CHECK (settled_cents>=0),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','frozen')),
 revision bigint NOT NULL DEFAULT 1 CHECK (revision>=1),
 expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
 reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 256),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (used_jobs<=max_jobs),
 CHECK (status='frozen' OR reserved_cents+settled_cents<=max_total_cents)
);

CREATE TABLE IF NOT EXISTS public.mp_generation_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 authorization_id uuid NOT NULL REFERENCES public.mp_generation_authorizations(id),
 idempotency_key text NOT NULL CHECK (idempotency_key ~ '^[A-Za-z0-9._:-]{8,128}$'),
 identity_sha text NOT NULL UNIQUE CHECK (identity_sha ~ '^[a-f0-9]{64}$'),
 spec jsonb NOT NULL,
 oem text NOT NULL,
 period_start date NOT NULL REFERENCES public.mp_generation_budget(period_start),
 provider text NOT NULL, model text NOT NULL, price_revision text NOT NULL,
 estimate_cents integer NOT NULL CHECK (estimate_cents>=0),
 reserved_cents integer NOT NULL CHECK (reserved_cents>=0),
 actual_cents integer CHECK (actual_cents>=0),
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','leased','dispatched','succeeded','failed','cancelled')),
 attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 5),
 next_attempt_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_token uuid, lease_until timestamptz, worker_id text,
 dispatch_key text UNIQUE,
 result_sha text CHECK (result_sha ~ '^[a-f0-9]{64}$'),
 receipt_ref text, last_error text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (authorization_id,idempotency_key),
 FOREIGN KEY (provider,model,price_revision) REFERENCES public.mp_generation_price_book(provider,model,revision),
 CHECK ((lease_token IS NULL)=(lease_until IS NULL)),
 CHECK ((state IN ('leased','dispatched'))=(lease_token IS NOT NULL)),
 CHECK (state<>'dispatched' OR dispatch_key IS NOT NULL),
 CHECK ((state='succeeded')=(result_sha IS NOT NULL AND actual_cents IS NOT NULL)),
 CHECK (state NOT IN ('succeeded','failed','cancelled') OR reserved_cents=0)
);
CREATE INDEX IF NOT EXISTS mp_generation_jobs_ready ON public.mp_generation_jobs(next_attempt_at) WHERE state='queued';
CREATE INDEX IF NOT EXISTS mp_generation_jobs_leased ON public.mp_generation_jobs(lease_until) WHERE state IN ('leased','dispatched');

CREATE TABLE IF NOT EXISTS public.mp_generation_chain_head (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 seq bigint NOT NULL DEFAULT 0,
 hash text NOT NULL DEFAULT repeat('0',64)
);
INSERT INTO public.mp_generation_chain_head(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.mp_generation_events (
 seq bigint PRIMARY KEY,
 job_id uuid, authorization_id uuid,
 kind text NOT NULL CHECK (kind ~ '^[a-z-]{3,48}$'),
 actor text NOT NULL CHECK (length(actor) BETWEEN 1 AND 128),
 payload jsonb NOT NULL DEFAULT '{}'::jsonb,
 prev_hash text NOT NULL CHECK (prev_hash ~ '^[a-f0-9]{64}$'),
 hash text NOT NULL UNIQUE CHECK (hash ~ '^[a-f0-9]{64}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE OR REPLACE FUNCTION public.mp_generation_reject_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'generation audit history is append-only' USING ERRCODE='42501'; END $$;
DROP TRIGGER IF EXISTS mp_generation_events_immutable ON public.mp_generation_events;
CREATE TRIGGER mp_generation_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.mp_generation_events
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_generation_reject_mutation();

CREATE OR REPLACE FUNCTION public.mp_generation_event_hash(p_prev text,p_seq bigint,p_job uuid,p_auth uuid,p_kind text,p_actor text,p_payload jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT encode(sha256(convert_to(concat_ws('|','mp-generation-event-v1',p_prev,p_seq::text,coalesce(p_job::text,'-'),
  coalesce(p_auth::text,'-'),p_kind,p_actor,p_payload::text),'UTF8')),'hex') $$;

CREATE OR REPLACE FUNCTION public.mp_generation_audit(p_job uuid,p_auth uuid,p_kind text,p_actor text,p_payload jsonb) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE h public.mp_generation_chain_head%ROWTYPE; n bigint; v text;
BEGIN
 SELECT * INTO h FROM public.mp_generation_chain_head WHERE singleton FOR UPDATE;
 n:=h.seq+1;
 v:=public.mp_generation_event_hash(h.hash,n,p_job,p_auth,p_kind,p_actor,coalesce(p_payload,'{}'::jsonb));
 INSERT INTO public.mp_generation_events(seq,job_id,authorization_id,kind,actor,payload,prev_hash,hash)
  VALUES(n,p_job,p_auth,p_kind,p_actor,coalesce(p_payload,'{}'::jsonb),h.hash,v);
 UPDATE public.mp_generation_chain_head SET seq=n,hash=v WHERE singleton;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_audit_verify() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH e AS (SELECT seq,prev_hash,hash,lag(hash) OVER (ORDER BY seq) AS prior,row_number() OVER (ORDER BY seq) AS rn,
  public.mp_generation_event_hash(prev_hash,seq,job_id,authorization_id,kind,actor,payload) AS recomputed FROM public.mp_generation_events)
 SELECT coalesce(bool_and(seq=rn AND hash=recomputed AND prev_hash=coalesce(prior,repeat('0',64))),true)
  AND (SELECT h.seq=(SELECT count(*) FROM public.mp_generation_events) AND h.hash=coalesce((SELECT hash FROM public.mp_generation_events ORDER BY seq DESC LIMIT 1),repeat('0',64))
       FROM public.mp_generation_chain_head h)
 FROM e $$;

-- A job spec names exactly one native slot of the reviewed coverage plan.
CREATE OR REPLACE FUNCTION public.mp_generation_spec_valid(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_typeof(p)='object'
  AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p) k)=ARRAY['backgroundVersion','compositionCode','configurationSha','destination','deviceProfile','height','manifestRevision','oem','width']
  AND p->>'oem' IN ('infiniti','nissan','hyundai','volkswagen')
  AND p->>'destination' IN ('inventory','marketpass')
  AND p->>'backgroundVersion' ~ '^[a-z0-9-]{1,64}$' AND p->>'compositionCode' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND p->>'deviceProfile' ~ '^(inventory-oem-(classic|signature)-(3x2|4x3|square)|mp-ref02-(desktop|desktop-hidpi|tablet|mobile|ultrawide))$'
  AND (p->>'destination'='inventory')=(p->>'deviceProfile' LIKE 'inventory-%')
  AND p->>'configurationSha' ~ '^[a-f0-9]{64}$' AND p->>'manifestRevision' ~ '^[A-Za-z0-9._-]{1,64}$'
  AND jsonb_typeof(p->'width')='number' AND jsonb_typeof(p->'height')='number'
  AND (p->>'width') ~ '^[1-9][0-9]{0,4}$' AND (p->>'height') ~ '^[1-9][0-9]{0,4}$' $$;

CREATE OR REPLACE FUNCTION public.mp_generation_estimate(p_spec jsonb)
RETURNS TABLE(provider text,model text,price_revision text,units integer,estimate_cents integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT b.provider,b.model,b.revision,u.units,(u.units*b.unit_cents)::integer
 FROM public.mp_generation_price_book b
 CROSS JOIN LATERAL (SELECT greatest(1,ceil(((p_spec->>'width')::numeric*(p_spec->>'height')::numeric)/b.unit_pixels))::integer AS units) u
 WHERE b.active AND public.mp_generation_spec_valid(p_spec) $$;

CREATE OR REPLACE FUNCTION public.mp_generation_require_owner() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v uuid:=(SELECT auth.uid());
BEGIN
 IF v IS NULL OR NOT EXISTS(SELECT 1 FROM public.mp_generation_owners o WHERE o.user_id=v) THEN
  RAISE EXCEPTION 'owner authorization required' USING ERRCODE='42501';
 END IF;
 RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_require_enabled() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (SELECT mode FROM public.mp_generation_control WHERE singleton) IS DISTINCT FROM 'mock' THEN
  RAISE EXCEPTION 'generation is disabled in this build' USING ERRCODE='42501';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_authorize(
 p_oems text[],p_max_jobs integer,p_max_job_cents integer,p_max_total_cents bigint,p_expires timestamptz,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; v uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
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

CREATE OR REPLACE FUNCTION public.mp_generation_revoke(p_authorization uuid,p_expected bigint,p_reason text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; r bigint; j record;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 UPDATE public.mp_generation_authorizations SET status='revoked',revision=revision+1
  WHERE id=p_authorization AND owner_id=v_owner AND revision=p_expected AND status IN ('active','frozen') RETURNING revision INTO r;
 IF r IS NULL THEN RETURN NULL; END IF;
 FOR j IN SELECT id FROM public.mp_generation_jobs WHERE authorization_id=p_authorization AND state='queued' FOR UPDATE LOOP
  PERFORM public.mp_generation_release(j.id,'cancelled','authorization revoked');
 END LOOP;
 PERFORM public.mp_generation_audit(NULL,p_authorization,'revoke',v_owner::text,jsonb_build_object('reason',p_reason,'revision',r));
 RETURN r;
END $$;

-- Terminal release of a job's reservation (failed or cancelled).
CREATE OR REPLACE FUNCTION public.mp_generation_release(p_job uuid,p_state text,p_error text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 IF p_state NOT IN ('failed','cancelled') THEN RAISE EXCEPTION 'release state' USING ERRCODE='22023'; END IF;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job FOR UPDATE;
 IF NOT FOUND OR j.state IN ('succeeded','failed','cancelled') THEN RETURN; END IF;
 UPDATE public.mp_generation_authorizations SET reserved_cents=reserved_cents-j.reserved_cents WHERE id=j.authorization_id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents-j.reserved_cents WHERE period_start=j.period_start;
 UPDATE public.mp_generation_jobs SET state=p_state,reserved_cents=0,lease_token=NULL,lease_until=NULL,last_error=left(p_error,256) WHERE id=p_job;
 PERFORM public.mp_generation_audit(p_job,j.authorization_id,p_state,'system',jsonb_build_object('released',j.reserved_cents,'error',left(p_error,256)));
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_enqueue(p_authorization uuid,p_idempotency_key text,p_spec jsonb)
RETURNS TABLE(job_id uuid,outcome text,estimate_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE v_owner uuid; a public.mp_generation_authorizations%ROWTYPE; e record; v_identity text; x public.mp_generation_jobs%ROWTYPE;
 v_period date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date; b public.mp_generation_budget%ROWTYPE; v uuid;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 IF NOT public.mp_generation_spec_valid(p_spec) THEN RAISE EXCEPTION 'invalid generation spec' USING ERRCODE='22023'; END IF;
 IF p_idempotency_key IS NULL OR p_idempotency_key !~ '^[A-Za-z0-9._:-]{8,128}$' THEN RAISE EXCEPTION 'invalid idempotency key' USING ERRCODE='22023'; END IF;
 v_identity:=encode(sha256(convert_to('mp-generation-spec-v1|'||p_spec::text,'UTF8')),'hex');
 SELECT * INTO a FROM public.mp_generation_authorizations WHERE id=p_authorization FOR UPDATE;
 IF NOT FOUND OR a.owner_id<>v_owner THEN RAISE EXCEPTION 'authorization not found for this owner' USING ERRCODE='42501'; END IF;
 -- Idempotent replay first: the same key on the same authorization returns the same job.
 SELECT * INTO x FROM public.mp_generation_jobs WHERE authorization_id=p_authorization AND idempotency_key=p_idempotency_key;
 IF FOUND THEN
  IF x.identity_sha<>v_identity THEN RAISE EXCEPTION 'idempotency key reused with a different spec' USING ERRCODE='23505'; END IF;
  RETURN QUERY SELECT x.id,'replayed'::text,x.estimate_cents; RETURN;
 END IF;
 IF a.status<>'active' OR a.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'authorization is not active' USING ERRCODE='42501'; END IF;
 IF NOT (p_spec->>'oem')=ANY(a.oems) THEN RAISE EXCEPTION 'OEM outside the authorization' USING ERRCODE='42501'; END IF;
 -- Duplicate prevention: one job per exact slot spec, across all authorizations.
 SELECT * INTO x FROM public.mp_generation_jobs WHERE identity_sha=v_identity;
 IF FOUND THEN RETURN QUERY SELECT x.id,'duplicate'::text,x.estimate_cents; RETURN; END IF;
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
 INSERT INTO public.mp_generation_jobs(authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents)
  VALUES(a.id,p_idempotency_key,v_identity,p_spec,p_spec->>'oem',v_period,e.provider,e.model,e.price_revision,e.estimate_cents,e.estimate_cents)
  RETURNING id INTO v;
 PERFORM public.mp_generation_audit(v,a.id,'enqueue',v_owner::text,jsonb_build_object('identity',v_identity,'estimateCents',e.estimate_cents,'units',e.units,'priceRevision',e.price_revision));
 RETURN QUERY SELECT v,'queued'::text,e.estimate_cents;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_cancel(p_job uuid,p_reason text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_owner uuid; j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 v_owner:=public.mp_generation_require_owner();
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND EXISTS(SELECT 1 FROM public.mp_generation_authorizations a WHERE a.id=authorization_id AND a.owner_id=v_owner) FOR UPDATE;
 -- A dispatched job may already be billed; it is reconciled, never cancelled blind.
 IF NOT FOUND OR j.state NOT IN ('queued','leased') THEN RETURN false; END IF;
 PERFORM public.mp_generation_release(p_job,'cancelled','cancelled by owner: '||coalesce(p_reason,''));
 RETURN true;
END $$;

-- Worker lease. Recovers expired leases: an expired 'leased' job is retried; an
-- expired 'dispatched' job is handed back for reconciliation with the same
-- dispatch key, never dispatched again blind.
CREATE OR REPLACE FUNCTION public.mp_generation_claim(p_worker text,p_lease_seconds integer)
RETURNS TABLE(job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE j public.mp_generation_jobs%ROWTYPE; c public.mp_generation_control%ROWTYPE; a public.mp_generation_authorizations%ROWTYPE; t uuid:=gen_random_uuid(); rec boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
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

-- Write-ahead: the dispatch key is recorded before the provider is called. The
-- key is the job id, stable across retries, so a provider sees one request.
CREATE OR REPLACE FUNCTION public.mp_generation_mark_dispatched(p_job uuid,p_lease uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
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

CREATE OR REPLACE FUNCTION public.mp_generation_complete(p_job uuid,p_lease uuid,p_result_sha text,p_actual_cents integer,p_receipt text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; over boolean;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 IF p_result_sha IS NULL OR p_result_sha !~ '^[a-f0-9]{64}$' OR p_actual_cents IS NULL OR p_actual_cents<0 OR p_receipt IS NULL OR length(p_receipt) NOT BETWEEN 1 AND 256 THEN
  RAISE EXCEPTION 'invalid completion' USING ERRCODE='22023';
 END IF;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state='dispatched' FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 over:=p_actual_cents>j.reserved_cents;
 UPDATE public.mp_generation_authorizations SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  status=CASE WHEN over THEN 'frozen' ELSE status END,revision=revision+CASE WHEN over THEN 1 ELSE 0 END WHERE id=j.authorization_id;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents-j.reserved_cents,settled_cents=settled_cents+p_actual_cents,
  frozen=frozen OR over OR reserved_cents-j.reserved_cents+settled_cents+p_actual_cents>cap_cents WHERE period_start=j.period_start;
 UPDATE public.mp_generation_jobs SET state='succeeded',reserved_cents=0,actual_cents=p_actual_cents,result_sha=p_result_sha,receipt_ref=p_receipt,
  lease_token=NULL,lease_until=NULL WHERE id=p_job;
 PERFORM public.mp_generation_audit(j.id,j.authorization_id,CASE WHEN over THEN 'overage' ELSE 'succeed' END,j.worker_id,
  jsonb_build_object('resultSha',p_result_sha,'actualCents',p_actual_cents,'reservedCents',j.reserved_cents,'receipt',p_receipt));
 -- A generated result is a pending candidate only: review and approval stay separate.
 RETURN CASE WHEN over THEN 'succeeded-overage-frozen' ELSE 'succeeded' END;
END $$;

CREATE OR REPLACE FUNCTION public.mp_generation_fail(p_job uuid,p_lease uuid,p_error text,p_retryable boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE j public.mp_generation_jobs%ROWTYPE; c public.mp_generation_control%ROWTYPE;
BEGIN
 PERFORM public.mp_generation_require_enabled();
 SELECT * INTO c FROM public.mp_generation_control WHERE singleton;
 SELECT * INTO j FROM public.mp_generation_jobs WHERE id=p_job AND lease_token=p_lease AND state IN ('leased','dispatched') FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF p_retryable IS TRUE AND j.attempt<c.max_attempts THEN
  -- dispatch_key is kept: a retry reuses it so the provider can deduplicate.
  UPDATE public.mp_generation_jobs SET state='queued',lease_token=NULL,lease_until=NULL,last_error=left(p_error,256),
   next_attempt_at=clock_timestamp()+make_interval(secs=>least(3600,30*power(2,j.attempt-1)::integer)) WHERE id=p_job;
  PERFORM public.mp_generation_audit(j.id,j.authorization_id,'retry',coalesce(j.worker_id,'system'),jsonb_build_object('attempt',j.attempt,'error',left(p_error,256)));
  RETURN 'queued';
 END IF;
 PERFORM public.mp_generation_release(p_job,'failed',p_error);
 RETURN 'failed';
END $$;

ALTER TABLE public.mp_generation_control ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_price_book ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_budget ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_chain_head ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_generation_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_generation_control,public.mp_generation_owners,public.mp_generation_price_book,public.mp_generation_budget,
 public.mp_generation_authorizations,public.mp_generation_jobs,public.mp_generation_chain_head,public.mp_generation_events
 FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION
 public.mp_generation_reject_mutation(),public.mp_generation_event_hash(text,bigint,uuid,uuid,text,text,jsonb),
 public.mp_generation_audit(uuid,uuid,text,text,jsonb),public.mp_generation_audit_verify(),public.mp_generation_spec_valid(jsonb),
 public.mp_generation_estimate(jsonb),public.mp_generation_require_owner(),public.mp_generation_require_enabled(),
 public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text),public.mp_generation_revoke(uuid,bigint,text),
 public.mp_generation_release(uuid,text,text),public.mp_generation_enqueue(uuid,text,jsonb),public.mp_generation_cancel(uuid,text),
 public.mp_generation_claim(text,integer),public.mp_generation_mark_dispatched(uuid,uuid),
 public.mp_generation_complete(uuid,uuid,text,integer,text),public.mp_generation_fail(uuid,uuid,text,boolean)
 FROM public,anon,authenticated,service_role;
-- Owner commands: a signed-in owner (mp_generation_owners), checked inside.
GRANT EXECUTE ON FUNCTION public.mp_generation_estimate(jsonb),public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text),
 public.mp_generation_revoke(uuid,bigint,text),public.mp_generation_enqueue(uuid,text,jsonb),public.mp_generation_cancel(uuid,text) TO authenticated;
-- Worker: the trusted server only.
GRANT EXECUTE ON FUNCTION public.mp_generation_claim(text,integer),public.mp_generation_mark_dispatched(uuid,uuid),
 public.mp_generation_complete(uuid,uuid,text,integer,text),public.mp_generation_fail(uuid,uuid,text,boolean),
 public.mp_generation_estimate(jsonb),public.mp_generation_audit_verify() TO service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_generation_control,public.mp_generation_owners,public.mp_generation_price_book,public.mp_generation_budget,public.mp_generation_authorizations,public.mp_generation_jobs,public.mp_generation_chain_head,public.mp_generation_events FROM sandbox_exec';
END IF; END $$;
COMMIT;

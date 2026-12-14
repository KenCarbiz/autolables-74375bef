-- MarketPASS generation queue (proposed; not applied to any hosted database).
-- Ships disabled with the emergency stop engaged. Nothing here calls a provider:
-- a worker outside the database claims jobs, and only an owner authorization,
-- an enabled control row and a released stop let a claim succeed.

DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mp_generation_planner') THEN CREATE ROLE mp_generation_planner NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mp_generation_worker') THEN CREATE ROLE mp_generation_worker NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mp_generation_reviewer') THEN CREATE ROLE mp_generation_reviewer NOLOGIN; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mp_generation_owner') THEN CREATE ROLE mp_generation_owner NOLOGIN; END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.mp_gen_control(
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 enabled boolean NOT NULL DEFAULT false,
 emergency_stop boolean NOT NULL DEFAULT true,
 per_job_limit_cents bigint NOT NULL DEFAULT 0 CHECK (per_job_limit_cents >= 0),
 monthly_limit_cents bigint NOT NULL DEFAULT 0 CHECK (monthly_limit_cents >= 0),
 owner_user_id uuid,
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO public.mp_gen_control(singleton) VALUES (true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.mp_gen_owner_authorization(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 authorized_by uuid NOT NULL,
 max_jobs integer NOT NULL CHECK (max_jobs BETWEEN 1 AND 10000),
 max_cents bigint NOT NULL CHECK (max_cents >= 0),
 expires_at timestamptz NOT NULL,
 revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.mp_gen_historical_digest(
 sha256 text PRIMARY KEY CHECK (sha256 ~ '^[0-9a-f]{64}$'));

CREATE TABLE IF NOT EXISTS public.mp_gen_job(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_key text NOT NULL UNIQUE CHECK (job_key ~ '^[0-9a-f]{64}$'),
 tenant_id uuid NOT NULL, store_id uuid NOT NULL, stay_id uuid NOT NULL,
 vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 condition text NOT NULL CHECK (condition IN ('new','used','cpo')),
 destination text NOT NULL CHECK (destination IN ('inventory','marketpass')),
 background_version text NOT NULL CHECK (length(background_version) BETWEEN 1 AND 64),
 composition_code text NOT NULL CHECK (length(composition_code) BETWEEN 1 AND 64),
 device_profile text NOT NULL CHECK (length(device_profile) BETWEEN 1 AND 64),
 source_kind text NOT NULL CHECK (source_kind IN ('factory','actual-enhanced')),
 configuration_sha text CHECK (configuration_sha ~ '^[0-9a-f]{64}$'),
 vehicle_source_sha text CHECK (vehicle_source_sha ~ '^[0-9a-f]{64}$'),
 background_sha text CHECK (background_sha ~ '^[0-9a-f]{64}$'),
 provider text NOT NULL CHECK (provider ~ '^[a-z0-9-]{1,64}$'),
 estimate_cents bigint NOT NULL CHECK (estimate_cents >= 0),
 status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','leased','succeeded','dead','cancelled')),
 attempts integer NOT NULL DEFAULT 0,
 max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 10),
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 lease_owner uuid, lease_expires_at timestamptz, batch_id uuid,
 authorization_id uuid REFERENCES public.mp_gen_owner_authorization(id),
 requested_by uuid NOT NULL,
 last_error text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 -- New vehicles: factory artwork from configuration evidence only.
 -- Used and CPO: enhancement of the stay's own photograph only.
 CONSTRAINT mp_gen_job_source_policy CHECK (
  (condition='new' AND source_kind='factory' AND configuration_sha IS NOT NULL AND vehicle_source_sha IS NULL) OR
  (condition IN ('used','cpo') AND source_kind='actual-enhanced' AND vehicle_source_sha IS NOT NULL)));
CREATE INDEX IF NOT EXISTS mp_gen_job_ready ON public.mp_gen_job(status,next_attempt_at,created_at);

CREATE TABLE IF NOT EXISTS public.mp_gen_spend(
 job_id uuid NOT NULL REFERENCES public.mp_gen_job(id),
 attempt integer NOT NULL,
 month date NOT NULL,
 authorization_id uuid NOT NULL REFERENCES public.mp_gen_owner_authorization(id),
 reserved_cents bigint NOT NULL CHECK (reserved_cents >= 0),
 committed_cents bigint CHECK (committed_cents >= 0),
 state text NOT NULL CHECK (state IN ('reserved','committed','released')),
 PRIMARY KEY (job_id,attempt));

CREATE TABLE IF NOT EXISTS public.mp_gen_output(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL UNIQUE REFERENCES public.mp_gen_job(id),
 sha256 text NOT NULL UNIQUE CHECK (sha256 ~ '^[0-9a-f]{64}$'),
 background_sha text CHECK (background_sha ~ '^[0-9a-f]{64}$'),
 vehicle_source_sha text CHECK (vehicle_source_sha ~ '^[0-9a-f]{64}$'),
 lineage text[] NOT NULL DEFAULT '{}',
 object_key text NOT NULL UNIQUE,
 review_status text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending','approved','rejected')),
 reviewed_by uuid, reviewed_at timestamptz,
 retired_at timestamptz,
 replaced_by uuid REFERENCES public.mp_gen_output(id),
 created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS public.mp_gen_audit(
 seq bigserial PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor uuid,
 action text NOT NULL,
 job_id uuid,
 detail jsonb NOT NULL DEFAULT '{}',
 prev_hash text NOT NULL,
 row_hash text NOT NULL);

CREATE OR REPLACE FUNCTION public.mp_gen_audit_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'mp_gen_audit is append-only'; END $$;
DROP TRIGGER IF EXISTS mp_gen_audit_no_change ON public.mp_gen_audit;
CREATE TRIGGER mp_gen_audit_no_change BEFORE UPDATE OR DELETE ON public.mp_gen_audit FOR EACH ROW EXECUTE FUNCTION public.mp_gen_audit_immutable();
DROP TRIGGER IF EXISTS mp_gen_audit_no_truncate ON public.mp_gen_audit;
CREATE TRIGGER mp_gen_audit_no_truncate BEFORE TRUNCATE ON public.mp_gen_audit FOR EACH STATEMENT EXECUTE FUNCTION public.mp_gen_audit_immutable();

-- Hash chain: each row commits to the previous row's hash, so a removed or
-- reordered entry is detectable even by someone who bypasses the trigger.
CREATE OR REPLACE FUNCTION public.mp_gen_audit_append(p_actor uuid,p_action text,p_job uuid,p_detail jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE prev text; h text; ts timestamptz := clock_timestamp();
BEGIN
 PERFORM pg_advisory_xact_lock(hashtext('mp_gen_audit'));
 SELECT row_hash INTO prev FROM public.mp_gen_audit ORDER BY seq DESC LIMIT 1;
 prev := coalesce(prev,repeat('0',64));
 h := encode(sha256(convert_to(concat_ws('|',prev,ts::text,coalesce(p_actor::text,''),p_action,coalesce(p_job::text,''),p_detail::text),'UTF8')),'hex');
 INSERT INTO public.mp_gen_audit(at,actor,action,job_id,detail,prev_hash,row_hash) VALUES (ts,p_actor,p_action,p_job,coalesce(p_detail,'{}'),prev,h);
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_audit_verify() RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r record; prev text := repeat('0',64);
BEGIN
 FOR r IN SELECT * FROM public.mp_gen_audit ORDER BY seq LOOP
  IF r.prev_hash<>prev OR r.row_hash<>encode(sha256(convert_to(concat_ws('|',r.prev_hash,r.at::text,coalesce(r.actor::text,''),r.action,coalesce(r.job_id::text,''),r.detail::text),'UTF8')),'hex') THEN RETURN false; END IF;
  prev := r.row_hash;
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_is_historical(p text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (SELECT 1 FROM public.mp_gen_historical_digest d WHERE d.sha256 = ANY(p)) $$;

CREATE OR REPLACE FUNCTION public.mp_gen_require_owner(p_owner uuid) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF p_owner IS NULL OR p_owner IS DISTINCT FROM (SELECT owner_user_id FROM public.mp_gen_control) THEN RAISE EXCEPTION 'owner authorization required'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_owner_authorize(p_owner uuid,p_max_jobs integer,p_max_cents bigint,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a uuid;
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 IF p_expires <= now() OR p_expires > now() + interval '7 days' THEN RAISE EXCEPTION 'authorization window must be within seven days'; END IF;
 INSERT INTO public.mp_gen_owner_authorization(authorized_by,max_jobs,max_cents,expires_at) VALUES (p_owner,p_max_jobs,p_max_cents,p_expires) RETURNING id INTO a;
 PERFORM public.mp_gen_audit_append(p_owner,'owner-authorize',NULL,jsonb_build_object('authorization',a,'max_jobs',p_max_jobs,'max_cents',p_max_cents,'expires_at',p_expires));
 RETURN a;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_owner_revoke(p_owner uuid,p_authorization uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 UPDATE public.mp_gen_owner_authorization SET revoked_at=now() WHERE id=p_authorization AND revoked_at IS NULL;
 PERFORM public.mp_gen_audit_append(p_owner,'owner-revoke',NULL,jsonb_build_object('authorization',p_authorization));
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_set_controls(p_owner uuid,p_enabled boolean,p_per_job_cents bigint,p_monthly_cents bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r bigint;
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 UPDATE public.mp_gen_control SET enabled=p_enabled,per_job_limit_cents=p_per_job_cents,monthly_limit_cents=p_monthly_cents,revision=revision+1,updated_at=now() RETURNING revision INTO r;
 PERFORM public.mp_gen_audit_append(p_owner,'set-controls',NULL,jsonb_build_object('enabled',p_enabled,'per_job_cents',p_per_job_cents,'monthly_cents',p_monthly_cents,'revision',r));
 RETURN r;
END $$;

-- Anyone holding a generation role may engage the stop; only the owner releases it.
CREATE OR REPLACE FUNCTION public.mp_gen_emergency_stop(p_actor uuid,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 UPDATE public.mp_gen_control SET emergency_stop=true,revision=revision+1,updated_at=now();
 PERFORM public.mp_gen_audit_append(p_actor,'emergency-stop',NULL,jsonb_build_object('reason',left(coalesce(p_reason,''),256)));
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_release_stop(p_owner uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 UPDATE public.mp_gen_control SET emergency_stop=false,revision=revision+1,updated_at=now();
 PERFORM public.mp_gen_audit_append(p_owner,'release-stop',NULL,'{}');
END $$;

-- Idempotent: the job key is the digest of the requirement identity, so the
-- same requirement enqueued twice (or concurrently) yields one job.
CREATE OR REPLACE FUNCTION public.mp_gen_enqueue(p_requested_by uuid,p_tenant uuid,p_store uuid,p_stay uuid,p_vin text,p_condition text,
 p_destination text,p_background_version text,p_composition_code text,p_device_profile text,p_source_kind text,
 p_configuration_sha text,p_vehicle_source_sha text,p_background_sha text,p_provider text,p_estimate_cents bigint,
 OUT job_id uuid,OUT created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE k text;
BEGIN
 IF p_requested_by IS NULL THEN RAISE EXCEPTION 'requester required'; END IF;
 IF public.mp_gen_is_historical(ARRAY[p_vehicle_source_sha,p_background_sha]) THEN RAISE EXCEPTION 'historical artwork cannot seed generation'; END IF;
 k := encode(sha256(convert_to(concat_ws('|','mp-gen-job-v1',p_tenant,p_store,p_stay,p_vin,p_condition,p_destination,p_background_version,
  p_composition_code,p_device_profile,p_source_kind,coalesce(p_configuration_sha,''),coalesce(p_vehicle_source_sha,''),coalesce(p_background_sha,''),p_provider),'UTF8')),'hex');
 INSERT INTO public.mp_gen_job(job_key,tenant_id,store_id,stay_id,vin,condition,destination,background_version,composition_code,device_profile,
  source_kind,configuration_sha,vehicle_source_sha,background_sha,provider,estimate_cents,requested_by)
 VALUES (k,p_tenant,p_store,p_stay,p_vin,p_condition,p_destination,p_background_version,p_composition_code,p_device_profile,
  p_source_kind,p_configuration_sha,p_vehicle_source_sha,p_background_sha,p_provider,p_estimate_cents,p_requested_by)
 ON CONFLICT (job_key) DO NOTHING RETURNING id INTO job_id;
 created := job_id IS NOT NULL;
 IF NOT created THEN SELECT id INTO job_id FROM public.mp_gen_job WHERE job_key=k; END IF;
 IF created THEN PERFORM public.mp_gen_audit_append(p_requested_by,'enqueue',job_id,jsonb_build_object('estimate_cents',p_estimate_cents,'provider',p_provider)); END IF;
END $$;

-- Claims are serialized by an advisory lock so concurrent workers cannot both
-- pass the monthly or authorization limit with the same headroom.
CREATE OR REPLACE FUNCTION public.mp_gen_claim(p_worker uuid,p_limit integer,p_lease_seconds integer,p_batch uuid)
RETURNS SETOF uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE c public.mp_gen_control; a public.mp_gen_owner_authorization; j public.mp_gen_job; m date := date_trunc('month',now())::date;
 month_used bigint; auth_used bigint; auth_jobs integer; claimed integer := 0;
BEGIN
 IF p_worker IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_lease_seconds NOT BETWEEN 10 AND 3600 THEN RAISE EXCEPTION 'invalid claim'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('mp_gen_claim'));
 SELECT * INTO c FROM public.mp_gen_control;
 IF NOT c.enabled OR c.emergency_stop THEN RETURN; END IF;
 SELECT * INTO a FROM public.mp_gen_owner_authorization WHERE revoked_at IS NULL AND expires_at > now() AND authorized_by=c.owner_user_id ORDER BY created_at DESC LIMIT 1;
 IF a.id IS NULL THEN RETURN; END IF;
 -- Over-limit jobs are skipped without using a batch slot; the scan is bounded.
 FOR j IN SELECT * FROM public.mp_gen_job WHERE status='queued' AND next_attempt_at<=now() ORDER BY created_at,id LIMIT p_limit*20 FOR UPDATE SKIP LOCKED LOOP
  EXIT WHEN claimed >= p_limit;
  SELECT coalesce(sum(CASE state WHEN 'reserved' THEN reserved_cents WHEN 'committed' THEN committed_cents ELSE 0 END),0) INTO month_used FROM public.mp_gen_spend WHERE month=m;
  SELECT coalesce(sum(CASE state WHEN 'reserved' THEN reserved_cents WHEN 'committed' THEN committed_cents ELSE 0 END),0),count(DISTINCT job_id) INTO auth_used,auth_jobs FROM public.mp_gen_spend WHERE authorization_id=a.id AND state<>'released';
  IF j.estimate_cents > c.per_job_limit_cents THEN
   PERFORM public.mp_gen_audit_append(p_worker,'limit-per-job',j.id,jsonb_build_object('estimate_cents',j.estimate_cents,'limit',c.per_job_limit_cents));
   CONTINUE;
  END IF;
  IF month_used + j.estimate_cents > c.monthly_limit_cents OR auth_used + j.estimate_cents > a.max_cents OR auth_jobs + 1 > a.max_jobs THEN
   PERFORM public.mp_gen_audit_append(p_worker,'limit-reached',j.id,jsonb_build_object('month_used',month_used,'auth_used',auth_used,'auth_jobs',auth_jobs));
   EXIT;
  END IF;
  UPDATE public.mp_gen_job SET status='leased',attempts=attempts+1,lease_owner=p_worker,lease_expires_at=now()+make_interval(secs=>p_lease_seconds),
   batch_id=p_batch,authorization_id=a.id,updated_at=now() WHERE id=j.id;
  INSERT INTO public.mp_gen_spend(job_id,attempt,month,authorization_id,reserved_cents,state) VALUES (j.id,j.attempts+1,m,a.id,j.estimate_cents,'reserved');
  PERFORM public.mp_gen_audit_append(p_worker,'claim',j.id,jsonb_build_object('batch',p_batch,'attempt',j.attempts+1,'reserved_cents',j.estimate_cents,'authorization',a.id));
  claimed := claimed + 1;
  RETURN NEXT j.id;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_complete(p_worker uuid,p_job uuid,p_actual_cents bigint,p_sha text,p_background_sha text,
 p_vehicle_source_sha text,p_lineage text[],p_object_key text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.mp_gen_job; s public.mp_gen_spend; o uuid;
BEGIN
 SELECT * INTO j FROM public.mp_gen_job WHERE id=p_job FOR UPDATE;
 IF j.id IS NULL OR j.status<>'leased' OR j.lease_owner IS DISTINCT FROM p_worker OR j.lease_expires_at<=now() THEN RAISE EXCEPTION 'lease not held'; END IF;
 SELECT * INTO s FROM public.mp_gen_spend WHERE job_id=j.id AND attempt=j.attempts FOR UPDATE;
 IF p_actual_cents IS NULL OR p_actual_cents<0 OR p_actual_cents>s.reserved_cents THEN RAISE EXCEPTION 'cost exceeds reservation'; END IF;
 IF p_sha IS NULL OR p_sha !~ '^[0-9a-f]{64}$' OR EXISTS (SELECT 1 FROM unnest(coalesce(p_lineage,'{}')) x WHERE x IS NULL OR x !~ '^[0-9a-f]{64}$') THEN RAISE EXCEPTION 'invalid digests'; END IF;
 IF public.mp_gen_is_historical(ARRAY[p_sha,p_background_sha,p_vehicle_source_sha] || coalesce(p_lineage,'{}')) THEN RAISE EXCEPTION 'historical artwork in output lineage'; END IF;
 IF p_background_sha IS DISTINCT FROM j.background_sha OR p_vehicle_source_sha IS DISTINCT FROM j.vehicle_source_sha THEN RAISE EXCEPTION 'output lineage does not match job'; END IF;
 IF p_object_key IS DISTINCT FROM ('mp-private/'||j.tenant_id||'/'||p_sha||'.webp') THEN RAISE EXCEPTION 'object key must be the private tenant path'; END IF;
 INSERT INTO public.mp_gen_output(job_id,sha256,background_sha,vehicle_source_sha,lineage,object_key) VALUES (j.id,p_sha,p_background_sha,p_vehicle_source_sha,coalesce(p_lineage,'{}'),p_object_key) RETURNING id INTO o;
 UPDATE public.mp_gen_spend SET committed_cents=p_actual_cents,state='committed' WHERE job_id=j.id AND attempt=j.attempts;
 UPDATE public.mp_gen_job SET status='succeeded',lease_expires_at=NULL,last_error=NULL,updated_at=now() WHERE id=j.id;
 PERFORM public.mp_gen_audit_append(p_worker,'complete',j.id,jsonb_build_object('output',o,'sha256',p_sha,'actual_cents',p_actual_cents));
 RETURN o;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_fail(p_worker uuid,p_job uuid,p_error text,p_retryable boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.mp_gen_job; nxt text;
BEGIN
 SELECT * INTO j FROM public.mp_gen_job WHERE id=p_job FOR UPDATE;
 IF j.id IS NULL OR j.status<>'leased' OR j.lease_owner IS DISTINCT FROM p_worker THEN RAISE EXCEPTION 'lease not held'; END IF;
 UPDATE public.mp_gen_spend SET state='released' WHERE job_id=j.id AND attempt=j.attempts AND state='reserved';
 nxt := CASE WHEN p_retryable AND j.attempts < j.max_attempts THEN 'queued' ELSE 'dead' END;
 UPDATE public.mp_gen_job SET status=nxt,lease_owner=NULL,lease_expires_at=NULL,last_error=left(coalesce(p_error,''),512),
  next_attempt_at=now()+make_interval(secs=>30*power(2,greatest(j.attempts-1,0))::integer),updated_at=now() WHERE id=j.id;
 PERFORM public.mp_gen_audit_append(p_worker,'fail',j.id,jsonb_build_object('next',nxt,'retryable',p_retryable,'attempt',j.attempts));
 RETURN nxt;
END $$;

-- Recovery after a worker crash: expired leases release their reservation and
-- return to the queue (or die once attempts are spent).
CREATE OR REPLACE FUNCTION public.mp_gen_recover(p_actor uuid) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE j public.mp_gen_job; n integer := 0;
BEGIN
 FOR j IN SELECT * FROM public.mp_gen_job WHERE status='leased' AND lease_expires_at<=now() FOR UPDATE SKIP LOCKED LOOP
  UPDATE public.mp_gen_spend SET state='released' WHERE job_id=j.id AND attempt=j.attempts AND state='reserved';
  UPDATE public.mp_gen_job SET status=CASE WHEN j.attempts<j.max_attempts THEN 'queued' ELSE 'dead' END,lease_owner=NULL,lease_expires_at=NULL,
   last_error='lease expired',updated_at=now() WHERE id=j.id;
  PERFORM public.mp_gen_audit_append(p_actor,'recover',j.id,jsonb_build_object('attempt',j.attempts));
  n := n+1;
 END LOOP;
 RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_cancel(p_owner uuid,p_job uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 UPDATE public.mp_gen_job SET status='cancelled',updated_at=now() WHERE id=p_job AND status='queued';
 IF NOT FOUND THEN RAISE EXCEPTION 'only queued jobs can be cancelled'; END IF;
 PERFORM public.mp_gen_audit_append(p_owner,'cancel',p_job,'{}');
END $$;

-- Independent quality review: never the requester, never the worker that made it.
CREATE OR REPLACE FUNCTION public.mp_gen_review(p_reviewer uuid,p_output uuid,p_decision text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.mp_gen_output; j public.mp_gen_job;
BEGIN
 SELECT * INTO o FROM public.mp_gen_output WHERE id=p_output FOR UPDATE;
 SELECT * INTO j FROM public.mp_gen_job WHERE id=o.job_id;
 IF o.id IS NULL OR o.review_status<>'pending' OR p_decision NOT IN ('approved','rejected') THEN RAISE EXCEPTION 'nothing to review'; END IF;
 IF p_reviewer IS NULL OR p_reviewer=j.requested_by OR p_reviewer IS NOT DISTINCT FROM j.lease_owner THEN RAISE EXCEPTION 'review must be independent'; END IF;
 UPDATE public.mp_gen_output SET review_status=p_decision,reviewed_by=p_reviewer,reviewed_at=now() WHERE id=o.id;
 PERFORM public.mp_gen_audit_append(p_reviewer,'review',j.id,jsonb_build_object('output',o.id,'decision',p_decision));
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_replace(p_owner uuid,p_old uuid,p_new uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE o public.mp_gen_output; n public.mp_gen_output; oj public.mp_gen_job; nj public.mp_gen_job;
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 SELECT * INTO o FROM public.mp_gen_output WHERE id=p_old FOR UPDATE;
 SELECT * INTO n FROM public.mp_gen_output WHERE id=p_new FOR UPDATE;
 SELECT * INTO oj FROM public.mp_gen_job WHERE id=o.job_id; SELECT * INTO nj FROM public.mp_gen_job WHERE id=n.job_id;
 IF o.id IS NULL OR n.id IS NULL OR o.retired_at IS NOT NULL OR n.retired_at IS NOT NULL OR n.review_status<>'approved' THEN RAISE EXCEPTION 'replacement not permitted'; END IF;
 IF (oj.tenant_id,oj.store_id,oj.stay_id,oj.destination,oj.background_version,oj.composition_code,oj.device_profile)
    IS DISTINCT FROM (nj.tenant_id,nj.store_id,nj.stay_id,nj.destination,nj.background_version,nj.composition_code,nj.device_profile) THEN RAISE EXCEPTION 'replacement must fill the same slot'; END IF;
 UPDATE public.mp_gen_output SET retired_at=now(),replaced_by=n.id WHERE id=o.id;
 PERFORM public.mp_gen_audit_append(p_owner,'replace',nj.id,jsonb_build_object('old',o.id,'new',n.id));
END $$;

CREATE OR REPLACE FUNCTION public.mp_gen_retire(p_owner uuid,p_output uuid,p_reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 PERFORM public.mp_gen_require_owner(p_owner);
 UPDATE public.mp_gen_output SET retired_at=now() WHERE id=p_output AND retired_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'output not active'; END IF;
 PERFORM public.mp_gen_audit_append(p_owner,'retire',(SELECT job_id FROM public.mp_gen_output WHERE id=p_output),jsonb_build_object('reason',left(coalesce(p_reason,''),256)));
END $$;

REVOKE ALL ON public.mp_gen_control,public.mp_gen_owner_authorization,public.mp_gen_historical_digest,public.mp_gen_job,
 public.mp_gen_spend,public.mp_gen_output,public.mp_gen_audit FROM PUBLIC;
DO $$ DECLARE f text; BEGIN
 FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\_gen\_%' LOOP
  EXECUTE 'REVOKE ALL ON FUNCTION '||f||' FROM PUBLIC';
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.mp_gen_enqueue(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,text,text,text,text,bigint) TO mp_generation_planner;
GRANT EXECUTE ON FUNCTION public.mp_gen_claim(uuid,integer,integer,uuid),public.mp_gen_complete(uuid,uuid,bigint,text,text,text,text[],text),
 public.mp_gen_fail(uuid,uuid,text,boolean),public.mp_gen_recover(uuid) TO mp_generation_worker;
GRANT EXECUTE ON FUNCTION public.mp_gen_review(uuid,uuid,text) TO mp_generation_reviewer;
GRANT EXECUTE ON FUNCTION public.mp_gen_owner_authorize(uuid,integer,bigint,timestamptz),public.mp_gen_owner_revoke(uuid,uuid),
 public.mp_gen_set_controls(uuid,boolean,bigint,bigint),public.mp_gen_release_stop(uuid),public.mp_gen_cancel(uuid,uuid),
 public.mp_gen_replace(uuid,uuid,uuid),public.mp_gen_retire(uuid,uuid,text),public.mp_gen_recover(uuid) TO mp_generation_owner;
GRANT EXECUTE ON FUNCTION public.mp_gen_emergency_stop(uuid,text) TO mp_generation_planner,mp_generation_worker,mp_generation_reviewer,mp_generation_owner;
GRANT EXECUTE ON FUNCTION public.mp_gen_audit_verify() TO mp_generation_owner,mp_generation_reviewer;

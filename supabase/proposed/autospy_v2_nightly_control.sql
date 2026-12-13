-- PROPOSED ONLY. Applying this file creates NO plan, schedule, secret, grant,
-- provider request or enabled switch. Owner-only controls; app grants are held.
-- Requires reviewed pg_cron / pg_net / Vault installations for an explicit
-- future enable. The project endpoint is pinned to supabase/config.toml.
BEGIN;

CREATE TABLE IF NOT EXISTS public.autospy_v2_nightly_plan_candidate(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 watchlist_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 contract_ref text NOT NULL CHECK(length(trim(contract_ref)) BETWEEN 1 AND 300),
 scope_fingerprint text NOT NULL CHECK(scope_fingerprint ~ '^[0-9a-f]{32}$'),
 dealer_ids text[] NOT NULL CHECK(cardinality(dealer_ids) BETWEEN 5 AND 10),
 utc_hour integer NOT NULL CHECK(utc_hour BETWEEN 0 AND 23),
 utc_minute integer NOT NULL CHECK(utc_minute BETWEEN 0 AND 59),
 valid_until timestamptz NOT NULL CHECK(isfinite(valid_until)),
 enabled boolean NOT NULL DEFAULT false,
 control_generation bigint NOT NULL DEFAULT 0 CHECK(control_generation>=0),
 acceptance_ref text,
 dispatch_job_id bigint,
 reconcile_job_id bigint,
 created_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(valid_until>created_at)
);
-- The configured edge-function pilot supports one watchlist at a time.
CREATE UNIQUE INDEX IF NOT EXISTS autospy_v2_nightly_one_enabled_candidate
 ON public.autospy_v2_nightly_plan_candidate((true)) WHERE enabled;

CREATE TABLE IF NOT EXISTS public.autospy_v2_nightly_audit_candidate(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 plan_id uuid NOT NULL REFERENCES public.autospy_v2_nightly_plan_candidate(id),
 action text NOT NULL CHECK(action IN ('plan','enable','stop','status')),
 actor uuid NOT NULL,
 database_role name NOT NULL DEFAULT current_user,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 300),
 control_details jsonb NOT NULL DEFAULT '{}'::jsonb,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS public.autospy_v2_nightly_dispatch_candidate(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 plan_id uuid NOT NULL REFERENCES public.autospy_v2_nightly_plan_candidate(id),
 plan_generation bigint NOT NULL,
 watchlist_id uuid NOT NULL,
 run_day date NOT NULL,
 request_id bigint UNIQUE,
 state text NOT NULL CHECK(state IN ('queued','started','blocked','enqueue_failed','succeeded','baseline_pending','partial','no_claims','rejected','failed','unknown')),
 reason_code text,
 queued_at timestamptz NOT NULL,
 queue_deadline timestamptz NOT NULL,
 response_deadline timestamptz NOT NULL,
 started_at timestamptz,
 response_observed_at timestamptz,
 http_status integer,
 -- Whitelisted aggregate counts only. Never raw response, headers or secrets.
 outcome jsonb NOT NULL DEFAULT '{}'::jsonb,
 UNIQUE(watchlist_id,run_day),
 CHECK(queue_deadline>queued_at AND response_deadline>=queue_deadline)
);
ALTER TABLE public.autospy_v2_nightly_plan_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_v2_nightly_audit_candidate ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_v2_nightly_dispatch_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_nightly_plan_candidate,public.autospy_v2_nightly_audit_candidate,
 public.autospy_v2_nightly_dispatch_candidate FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_audit_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
BEGIN RAISE EXCEPTION 'nightly_audit_immutable'; END $$;
DROP TRIGGER IF EXISTS autospy_v2_nightly_audit_immutable_candidate ON public.autospy_v2_nightly_audit_candidate;
CREATE TRIGGER autospy_v2_nightly_audit_immutable_candidate BEFORE UPDATE OR DELETE OR TRUNCATE
 ON public.autospy_v2_nightly_audit_candidate FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_v2_nightly_audit_immutable_candidate();

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_plan_immutable_candidate()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
BEGIN
 IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'nightly_plan_immutable'; END IF;
 IF (to_jsonb(OLD)-ARRAY['enabled','control_generation','acceptance_ref','dispatch_job_id','reconcile_job_id'])
  IS DISTINCT FROM (to_jsonb(NEW)-ARRAY['enabled','control_generation','acceptance_ref','dispatch_job_id','reconcile_job_id'])
 THEN RAISE EXCEPTION 'nightly_plan_immutable'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS autospy_v2_nightly_plan_immutable_candidate ON public.autospy_v2_nightly_plan_candidate;
CREATE TRIGGER autospy_v2_nightly_plan_immutable_candidate BEFORE UPDATE OR DELETE
 ON public.autospy_v2_nightly_plan_candidate FOR EACH ROW EXECUTE FUNCTION public.autospy_v2_nightly_plan_immutable_candidate();
DROP TRIGGER IF EXISTS autospy_v2_nightly_plan_no_truncate_candidate ON public.autospy_v2_nightly_plan_candidate;
CREATE TRIGGER autospy_v2_nightly_plan_no_truncate_candidate BEFORE TRUNCATE
 ON public.autospy_v2_nightly_plan_candidate FOR EACH STATEMENT EXECUTE FUNCTION public.autospy_v2_nightly_plan_immutable_candidate();

-- A read of current authorization, not a spend reservation. The job still
-- reserves each provider page through the existing sponsor/account gates.
-- Headroom is required before queue/start. A page already reserved may consume
-- the last headroom, so per-page checks require an enabled, non-overdrawn budget.
CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_scope_candidate(
 p_watchlist uuid,p_contract text,p_require_headroom boolean DEFAULT true
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE w public.autospy_watchlists%ROWTYPE; l public.autospy_v2_license%ROWTYPE;
 s public.dealer_stores%ROWTYPE; b public.autospy_v2_budget%ROWTYPE;
 members jsonb; ids text[]; n integer; requested integer; at_time timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO w FROM public.autospy_watchlists WHERE id=p_watchlist;
 IF NOT FOUND OR w.status<>'active' OR NOT w.same_brand_only
 OR public.autospy_v2_oem_runtime_candidate(w.oem,p_contract,NULL) IS NULL THEN
  RETURN jsonb_build_object('ok',false,'reason','watchlist_unavailable'); END IF;
 SELECT * INTO s FROM public.dealer_stores WHERE id::text=w.rooftop_id AND tenant_id=w.tenant_id AND status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','physical_store_unavailable'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='global' AND enabled)
 OR EXISTS(SELECT 1 FROM public.autospy_release_controls WHERE scope='tenant:'||w.tenant_id::text AND NOT enabled)
 THEN RETURN jsonb_build_object('ok',false,'reason','release_disabled'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.autospy_entitlements WHERE tenant_id=w.tenant_id AND rooftop_id=w.rooftop_id
  AND oem=w.oem AND status='active' AND paid_through>at_time)
 THEN RETURN jsonb_build_object('ok',false,'reason','entitlement_unavailable'); END IF;
 SELECT * INTO l FROM public.autospy_v2_license WHERE provider='marketcheck' AND contract_ref=p_contract
  AND shared_cache_allowed AND valid_until>at_time AND retention_seconds>0;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','license_unavailable'); END IF;
 SELECT count(*),array_agg(q.dealer_id ORDER BY q.dealer_id),
  jsonb_agg(jsonb_build_object('dealerId',q.dealer_id,'provider',d.provider,
   'providerDealerId',q.provider_dealer_id,'franchises',d.franchises) ORDER BY q.dealer_id)
 INTO n,ids,members FROM public.autospy_v2_collection_scope(p_contract) q
 JOIN public.autospy_directory d ON d.id=q.dealer_id WHERE q.watchlist_id=p_watchlist;
 SELECT count(*) INTO requested FROM public.autospy_watchlist_members
  WHERE watchlist_id=p_watchlist AND state IN ('pending','active');
 IF n NOT BETWEEN 5 AND 10 OR n<>requested OR EXISTS(
  SELECT 1 FROM public.autospy_v2_collection_scope(p_contract) q WHERE q.watchlist_id=p_watchlist
   AND (q.provider_dealer_id IS NULL OR q.provider_dealer_id !~ '^[A-Za-z0-9_-]+$'))
 OR (SELECT count(DISTINCT q.provider_dealer_id) FROM public.autospy_v2_collection_scope(p_contract) q WHERE q.watchlist_id=p_watchlist)<>n
 THEN RETURN jsonb_build_object('ok',false,'reason','selection_unavailable'); END IF;
 SELECT * INTO b FROM public.autospy_v2_budget WHERE tenant_id=w.tenant_id AND rooftop_id=w.rooftop_id
  AND month_start=date_trunc('month',at_time AT TIME ZONE 'UTC')::date;
 IF NOT FOUND OR NOT b.enabled OR b.reserved_microusd>b.limit_microusd
 OR (coalesce(p_require_headroom,true) AND b.limit_microusd-b.reserved_microusd<100000)
 THEN RETURN jsonb_build_object('ok',false,'reason','budget_unavailable'); END IF;
 RETURN jsonb_build_object('ok',true,'tenantId',w.tenant_id,'storeId',s.id,'selected',n,'dealerIds',ids,
  'fingerprint',md5((jsonb_build_object('watchlistId',w.id,'createdAt',w.created_at,'tenant',w.tenant_id,
   'store',s.id,'oem',w.oem,'version',w.version,'originKind',w.origin_kind,'originZip',w.origin_zip,
   'radius',w.radius_miles,'sameBrand',w.same_brand_only,'hideOwnGroup',w.hide_own_group,'settings',w.settings,
   'members',members,'license',to_jsonb(l))
   -- A non-Chevrolet plan is bound to the exact certification it was approved under.
   ||CASE WHEN w.oem='CHEVROLET' THEN '{}'::jsonb ELSE jsonb_build_object('oemRuntime',
    public.autospy_v2_oem_runtime_candidate(w.oem,p_contract,NULL)) END)::text));
 -- Pending and active are deliberately equivalent. Baseline timestamps and
 -- member generations do not alter an approved selection's fingerprint.
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_actor_candidate(p_actor uuid,p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
BEGIN
 IF p_actor IS NULL OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 300
 THEN RAISE EXCEPTION 'nightly_actor_and_reason_required'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_plan_candidate(
 p_watchlist uuid,p_contract text,p_utc_hour integer,p_utc_minute integer,p_valid_until timestamptz,
 p_actor uuid,p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE scope_now jsonb; plan_id uuid;
BEGIN
 PERFORM public.autospy_v2_nightly_actor_candidate(p_actor,p_reason);
 IF p_utc_hour IS NULL OR p_utc_hour NOT BETWEEN 0 AND 23 OR p_utc_minute IS NULL OR p_utc_minute NOT BETWEEN 0 AND 59
 OR p_valid_until IS NULL OR NOT isfinite(p_valid_until) OR p_valid_until<=clock_timestamp()
 OR p_valid_until>clock_timestamp()+interval '7 days'
 THEN RAISE EXCEPTION 'nightly_invalid_daily_utc_plan'; END IF;
 scope_now:=public.autospy_v2_nightly_scope_candidate(p_watchlist,p_contract);
 IF scope_now->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'nightly_scope_unavailable'; END IF;
 INSERT INTO public.autospy_v2_nightly_plan_candidate(watchlist_id,tenant_id,store_id,contract_ref,
  scope_fingerprint,dealer_ids,utc_hour,utc_minute,valid_until,created_by)
 VALUES(p_watchlist,(scope_now->>'tenantId')::uuid,(scope_now->>'storeId')::uuid,p_contract,
  scope_now->>'fingerprint',ARRAY(SELECT jsonb_array_elements_text(scope_now->'dealerIds')),
  p_utc_hour,p_utc_minute,p_valid_until,p_actor) RETURNING id INTO plan_id;
 INSERT INTO public.autospy_v2_nightly_audit_candidate(plan_id,action,actor,reason) VALUES(plan_id,'plan',p_actor,trim(p_reason));
 RETURN plan_id;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_enable_candidate(
 p_plan uuid,p_actor uuid,p_reason text,p_acceptance_ref text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; scope_now jsonb; base_url text; bearer text;
 n integer; dispatch_job bigint; reconcile_job bigint;
BEGIN
 PERFORM public.autospy_v2_nightly_actor_candidate(p_actor,p_reason);
 IF p_acceptance_ref IS NULL OR length(trim(p_acceptance_ref)) NOT BETWEEN 1 AND 300
 THEN RAISE EXCEPTION 'nightly_operational_acceptance_required'; END IF;
 SELECT * INTO p FROM public.autospy_v2_nightly_plan_candidate WHERE id=p_plan FOR UPDATE;
 IF NOT FOUND OR p.enabled OR p.valid_until<=clock_timestamp() THEN RAISE EXCEPTION 'nightly_plan_not_enableable'; END IF;
 IF coalesce(current_setting('cron.timezone',true),'') NOT IN ('UTC','GMT','Etc/UTC')
 THEN RAISE EXCEPTION 'nightly_cron_timezone_must_be_utc'; END IF;
 scope_now:=public.autospy_v2_nightly_scope_candidate(p.watchlist_id,p.contract_ref);
 IF scope_now->>'ok' IS DISTINCT FROM 'true' OR scope_now->>'fingerprint' IS DISTINCT FROM p.scope_fingerprint
 THEN RAISE EXCEPTION 'nightly_plan_scope_changed'; END IF;
 BEGIN
  SELECT count(*),min(decrypted_secret) INTO n,base_url FROM vault.decrypted_secrets WHERE name='supabase_url';
  IF n<>1 OR base_url IS DISTINCT FROM 'https://onnbmmdbrsgytfozfozn.supabase.co' THEN RAISE EXCEPTION 'invalid'; END IF;
  SELECT count(*),min(decrypted_secret) INTO n,bearer FROM vault.decrypted_secrets WHERE name='service_role_key';
  IF n<>1 OR bearer IS NULL OR length(bearer) NOT BETWEEN 32 AND 4096 OR bearer ~ '[[:cntrl:]]' THEN RAISE EXCEPTION 'invalid'; END IF;
 EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'nightly_vault_configuration_unavailable'; END;
 -- No secret or URL is embedded in cron command text.
 SELECT cron.schedule('autospy-v2-nightly-'||p.id::text,p.utc_minute::text||' '||p.utc_hour::text||' * * *',
  format('SELECT public.autospy_v2_nightly_dispatch_candidate(%L::uuid);',p.id::text)) INTO dispatch_job;
 SELECT cron.schedule('autospy-v2-settle-'||p.id::text,'* * * * *',
  format('SELECT public.autospy_v2_nightly_reconcile_candidate(%L::uuid);',p.id::text)) INTO reconcile_job;
 UPDATE public.autospy_v2_nightly_plan_candidate SET enabled=true,control_generation=control_generation+1,
  acceptance_ref=trim(p_acceptance_ref),dispatch_job_id=dispatch_job,reconcile_job_id=reconcile_job WHERE id=p.id;
 INSERT INTO public.autospy_v2_nightly_audit_candidate(plan_id,action,actor,reason,control_details)
 VALUES(p.id,'enable',p_actor,trim(p_reason),jsonb_build_object('acceptanceRef',trim(p_acceptance_ref),
  'generation',p.control_generation+1,'dispatchJobId',dispatch_job,'reconcileJobId',reconcile_job));
 RETURN jsonb_build_object('planId',p.id,'enabled',true,'timezone','UTC','dispatchJobId',dispatch_job,'reconcileJobId',reconcile_job);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_stop_candidate(p_plan uuid,p_actor uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; cleaned boolean:=true; j record;
BEGIN
 PERFORM public.autospy_v2_nightly_actor_candidate(p_actor,p_reason);
 SELECT * INTO p FROM public.autospy_v2_nightly_plan_candidate WHERE id=p_plan FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'nightly_plan_unavailable'; END IF;
 -- Revoke queued and started receipts even if cron cleanup itself fails.
 UPDATE public.autospy_v2_nightly_plan_candidate SET enabled=false,control_generation=control_generation+1 WHERE id=p.id;
 BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE username=current_user AND
   ((jobid=p.dispatch_job_id AND jobname='autospy-v2-nightly-'||p.id::text)
    OR (jobid=p.reconcile_job_id AND jobname='autospy-v2-settle-'||p.id::text))
  LOOP PERFORM cron.unschedule(j.jobid); END LOOP;
 EXCEPTION WHEN OTHERS THEN cleaned:=false; END;
 INSERT INTO public.autospy_v2_nightly_audit_candidate(plan_id,action,actor,reason,control_details)
 VALUES(p.id,'stop',p_actor,trim(p_reason),jsonb_build_object('generation',p.control_generation+1,'cronCleanupComplete',cleaned));
 RETURN jsonb_build_object('planId',p.id,'enabled',false,'cronCleanupComplete',cleaned,
  'inflightRequestRecallSupported',false,'manualReconciliationMayBeRequired',true);
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_dispatch_candidate(p_plan uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; d uuid; scope_now jsonb;
 at_time timestamptz:=clock_timestamp(); day_utc date; code text; base_url text; bearer text; n integer; request bigint;
BEGIN
 SELECT * INTO p FROM public.autospy_v2_nightly_plan_candidate WHERE id=p_plan FOR UPDATE;
 IF NOT FOUND OR NOT p.enabled THEN RETURN NULL; END IF;
 at_time:=clock_timestamp();
 day_utc:=(at_time AT TIME ZONE 'UTC')::date;
 INSERT INTO public.autospy_v2_nightly_dispatch_candidate(plan_id,plan_generation,watchlist_id,run_day,state,
  queued_at,queue_deadline,response_deadline)
 VALUES(p.id,p.control_generation,p.watchlist_id,day_utc,'queued',at_time,at_time+interval '2 minutes',at_time+interval '5 minutes')
 ON CONFLICT(watchlist_id,run_day) DO NOTHING RETURNING id INTO d;
 IF d IS NULL THEN SELECT id INTO d FROM public.autospy_v2_nightly_dispatch_candidate WHERE watchlist_id=p.watchlist_id AND run_day=day_utc; RETURN d; END IF;
 IF p.valid_until<=clock_timestamp() THEN code:='plan_expired';
 ELSIF coalesce(current_setting('cron.timezone',true),'') NOT IN ('UTC','GMT','Etc/UTC') THEN code:='cron_timezone_unverified';
 ELSE
  scope_now:=public.autospy_v2_nightly_scope_candidate(p.watchlist_id,p.contract_ref);
  IF scope_now->>'ok' IS DISTINCT FROM 'true' THEN code:=scope_now->>'reason';
  ELSIF scope_now->>'fingerprint' IS DISTINCT FROM p.scope_fingerprint THEN code:='scope_changed'; END IF;
 END IF;
 IF code IS NULL THEN
  BEGIN
   SELECT count(*),min(decrypted_secret) INTO n,base_url FROM vault.decrypted_secrets WHERE name='supabase_url';
   IF n<>1 OR base_url IS DISTINCT FROM 'https://onnbmmdbrsgytfozfozn.supabase.co' THEN code:='gateway_configuration_unavailable'; END IF;
   SELECT count(*),min(decrypted_secret) INTO n,bearer FROM vault.decrypted_secrets WHERE name='service_role_key';
   IF n<>1 OR bearer IS NULL OR length(bearer) NOT BETWEEN 32 AND 4096 OR bearer ~ '[[:cntrl:]]' THEN code:='secret_unavailable'; END IF;
  EXCEPTION WHEN OTHERS THEN code:='vault_unavailable'; END;
 END IF;
 IF code IS NOT NULL THEN
  UPDATE public.autospy_v2_nightly_dispatch_candidate SET state='blocked',reason_code=code WHERE id=d; RETURN d;
 END IF;
 BEGIN
  SELECT net.http_post(url:='https://onnbmmdbrsgytfozfozn.supabase.co/functions/v1/autospy-jobs/collect-v2',
   headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||bearer),
   body:=jsonb_build_object('op','scheduled_v2_collection','watchlistId',p.watchlist_id,'dispatchId',d),
   timeout_milliseconds:=120000) INTO request;
  IF request IS NULL OR request<=0 THEN RAISE EXCEPTION 'invalid_request_id'; END IF;
  UPDATE public.autospy_v2_nightly_dispatch_candidate SET request_id=request WHERE id=d;
 EXCEPTION WHEN OTHERS THEN
  UPDATE public.autospy_v2_nightly_dispatch_candidate SET state='enqueue_failed',reason_code='queue_outcome_unconfirmed' WHERE id=d;
 END;
 RETURN d;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_begin_dispatch_candidate(p_dispatch uuid,p_watchlist uuid,p_contract text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; d public.autospy_v2_nightly_dispatch_candidate%ROWTYPE; scope_now jsonb;
BEGIN
 -- Lock plan before receipt consistently with stop/dispatch.
 SELECT p0.* INTO p FROM public.autospy_v2_nightly_plan_candidate p0
  JOIN public.autospy_v2_nightly_dispatch_candidate d0 ON d0.plan_id=p0.id WHERE d0.id=p_dispatch FOR SHARE OF p0;
 IF NOT FOUND OR NOT p.enabled OR p.watchlist_id IS DISTINCT FROM p_watchlist OR p.contract_ref IS DISTINCT FROM p_contract
 OR p.valid_until<=clock_timestamp() THEN RETURN false; END IF;
 SELECT * INTO d FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=p_dispatch FOR UPDATE;
 IF NOT FOUND OR d.state<>'queued' OR d.request_id IS NULL OR d.plan_generation<>p.control_generation
 OR d.watchlist_id IS DISTINCT FROM p_watchlist OR d.run_day IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date
 OR d.queued_at>clock_timestamp() OR d.queue_deadline<=clock_timestamp() THEN RETURN false; END IF;
 scope_now:=public.autospy_v2_nightly_scope_candidate(p_watchlist,p_contract);
 IF scope_now->>'ok' IS DISTINCT FROM 'true' OR scope_now->>'fingerprint' IS DISTINCT FROM p.scope_fingerprint THEN RETURN false; END IF;
 UPDATE public.autospy_v2_nightly_dispatch_candidate SET state='started',started_at=clock_timestamp() WHERE id=d.id;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_dispatch_current_candidate(p_dispatch uuid,p_watchlist uuid,p_contract text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; d public.autospy_v2_nightly_dispatch_candidate%ROWTYPE; scope_now jsonb;
BEGIN
 SELECT p0.* INTO p FROM public.autospy_v2_nightly_plan_candidate p0
  JOIN public.autospy_v2_nightly_dispatch_candidate d0 ON d0.plan_id=p0.id WHERE d0.id=p_dispatch FOR SHARE OF p0;
 IF NOT FOUND OR NOT p.enabled OR p.watchlist_id IS DISTINCT FROM p_watchlist OR p.contract_ref IS DISTINCT FROM p_contract
 OR p.valid_until<=clock_timestamp() THEN RETURN false; END IF;
 SELECT * INTO d FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=p_dispatch;
 IF NOT FOUND OR d.state<>'started' OR d.started_at IS NULL OR d.plan_generation<>p.control_generation
 OR d.watchlist_id IS DISTINCT FROM p_watchlist OR d.run_day IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date
 OR d.response_deadline<=clock_timestamp() THEN RETURN false; END IF;
 scope_now:=public.autospy_v2_nightly_scope_candidate(p_watchlist,p_contract,false);
 RETURN scope_now->>'ok'='true' AND scope_now->>'fingerprint'=p.scope_fingerprint;
END $$;

-- Converts temporary pg_net responses into durable, allowlisted outcomes.
-- A missing/expired response is UNKNOWN, never a successful collection or a
-- reason to retry paid work. A late response can still resolve an unknown.
CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_reconcile_candidate(p_plan uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE d public.autospy_v2_nightly_dispatch_candidate%ROWTYPE; p public.autospy_v2_nightly_plan_candidate%ROWTYPE;
 response record; payload jsonb; entry record; selected_count integer; claimed_count integer; summary_count integer;
 good integer; baseline integer; rows_count bigint; events_count bigint; invalid boolean; terminal text; code text; changed integer:=0;
BEGIN
 SELECT * INTO p FROM public.autospy_v2_nightly_plan_candidate WHERE id=p_plan;
 IF NOT FOUND THEN RETURN 0; END IF;
 FOR d IN SELECT * FROM public.autospy_v2_nightly_dispatch_candidate WHERE plan_id=p_plan AND request_id IS NOT NULL
  AND response_observed_at IS NULL AND state IN ('queued','started','unknown') ORDER BY queued_at FOR UPDATE SKIP LOCKED
 LOOP
  IF to_regclass('net._http_response') IS NULL THEN
   UPDATE public.autospy_v2_nightly_dispatch_candidate SET state='unknown',reason_code='response_store_unavailable' WHERE id=d.id;
   CONTINUE;
  END IF;
  SELECT status_code,content,timed_out,error_msg,created INTO response FROM net._http_response WHERE id=d.request_id;
  IF NOT FOUND THEN
   IF clock_timestamp()>=d.response_deadline THEN
    UPDATE public.autospy_v2_nightly_dispatch_candidate SET state='unknown',reason_code='response_unavailable_after_deadline' WHERE id=d.id;
   END IF;
   CONTINUE;
  END IF;
  terminal:='unknown'; code:='response_contract_invalid'; payload:=NULL;
  selected_count:=NULL; claimed_count:=NULL; good:=0; baseline:=0; rows_count:=0; events_count:=0;
  IF response.timed_out IS TRUE OR response.error_msg IS NOT NULL OR response.status_code IS NULL THEN code:='transport_outcome_unknown';
  ELSIF response.status_code IN (400,401,403,409) THEN terminal:='rejected'; code:=CASE WHEN response.status_code IN (401,403) THEN 'http_unauthorized' ELSE 'http_request_rejected' END;
  ELSIF response.status_code<>200 THEN code:='http_outcome_unknown';
  ELSIF response.created<d.queued_at OR response.created IS NULL THEN code:='response_time_invalid';
  ELSIF response.content IS NULL OR octet_length(response.content)>65536 THEN code:='response_body_unavailable';
  ELSE
   BEGIN payload:=response.content::jsonb; EXCEPTION WHEN OTHERS THEN payload:=NULL; END;
   IF jsonb_typeof(payload)='object' AND payload->>'skipped' IN ('v2_not_authorized_or_configured','provider_not_configured','license_unavailable') THEN
    terminal:='blocked'; code:='job_'||(payload->>'skipped');
   ELSIF jsonb_typeof(payload)='object' AND payload->>'schemaVersion'='autospy/2-collection'
    AND payload->>'watchlistId'=d.watchlist_id::text AND payload->>'dispatchId'=d.id::text
    AND payload->>'expenseEvidence'='reserved_not_reconciled' AND d.started_at IS NOT NULL
    AND jsonb_typeof(payload->'selected')='number' AND (payload->>'selected') ~ '^[0-9]{1,2}$'
    AND jsonb_typeof(payload->'claimed')='number' AND (payload->>'claimed') ~ '^[0-9]{1,2}$'
    AND jsonb_typeof(payload->'summaries')='object' THEN
    selected_count:=(payload->>'selected')::integer; claimed_count:=(payload->>'claimed')::integer;
    SELECT count(*) INTO summary_count FROM jsonb_object_keys(payload->'summaries');
    invalid:=selected_count<>cardinality(p.dealer_ids) OR claimed_count>selected_count OR summary_count<>claimed_count;
    FOR entry IN SELECT key,value FROM jsonb_each(payload->'summaries') LOOP
     IF NOT(entry.key=ANY(p.dealer_ids)) OR jsonb_typeof(entry.value)<>'object'
      OR jsonb_typeof(entry.value->'status') IS DISTINCT FROM 'string'
      OR entry.value->>'status' NOT IN ('fresh','no_new_observation','stale','failed','baseline_pending','paused')
      OR jsonb_typeof(entry.value->'persisted') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(entry.value->'rows') IS DISTINCT FROM 'number' OR coalesce(entry.value->>'rows','') !~ '^[0-9]{1,5}$'
      OR jsonb_typeof(entry.value->'events') IS DISTINCT FROM 'number' OR coalesce(entry.value->>'events','') !~ '^[0-9]{1,5}$'
     THEN invalid:=true; CONTINUE; END IF;
     IF (entry.value->>'rows')::integer>30000 OR (entry.value->>'events')::integer>(entry.value->>'rows')::integer
     THEN invalid:=true; CONTINUE; END IF;
     IF entry.value->>'persisted'='true' AND entry.value->>'status' IN ('fresh','no_new_observation','baseline_pending')
      AND entry.value->'reason'='null'::jsonb AND (entry.value->>'rows')::integer>0 THEN
      good:=good+1; rows_count:=rows_count+(entry.value->>'rows')::integer; events_count:=events_count+(entry.value->>'events')::integer;
      IF entry.value->>'status'='baseline_pending' THEN baseline:=baseline+1; END IF;
     END IF;
    END LOOP;
    IF NOT invalid THEN
     code:=NULL;
     terminal:=CASE WHEN claimed_count=0 THEN 'no_claims' WHEN good=0 THEN 'failed'
      WHEN good<selected_count THEN 'partial' WHEN baseline>0 THEN 'baseline_pending' ELSE 'succeeded' END;
    END IF;
   END IF;
  END IF;
  UPDATE public.autospy_v2_nightly_dispatch_candidate SET state=terminal,reason_code=code,
   response_observed_at=clock_timestamp(),http_status=response.status_code,
   outcome=CASE WHEN code IS NULL THEN jsonb_build_object('selected',selected_count,'claimed',claimed_count,
    'persistedDealers',good,'baselineDealers',baseline,'rows',rows_count,'events',events_count,
    'expenseEvidence','reserved_not_reconciled') ELSE jsonb_build_object('expenseEvidence','unknown') END
   WHERE id=d.id;
  changed:=changed+1;
 END LOOP;
 RETURN changed;
END $$;

CREATE OR REPLACE FUNCTION public.autospy_v2_nightly_status_candidate(p_plan uuid,p_actor uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE p public.autospy_v2_nightly_plan_candidate%ROWTYPE; scope_now jsonb; receipts jsonb; today_receipt jsonb;
 dispatch_active boolean:=false; reconcile_active boolean:=false;
BEGIN
 PERFORM public.autospy_v2_nightly_actor_candidate(p_actor,p_reason);
 SELECT * INTO p FROM public.autospy_v2_nightly_plan_candidate WHERE id=p_plan FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'nightly_plan_unavailable'; END IF;
 PERFORM public.autospy_v2_nightly_reconcile_candidate(p_plan);
 scope_now:=public.autospy_v2_nightly_scope_candidate(p.watchlist_id,p.contract_ref,false);
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.run_day DESC),'[]'::jsonb) INTO receipts FROM (
  SELECT id,run_day,request_id,state,reason_code,queued_at,queue_deadline,response_deadline,started_at,response_observed_at,http_status,outcome
  FROM public.autospy_v2_nightly_dispatch_candidate WHERE plan_id=p_plan ORDER BY run_day DESC LIMIT 20
 ) q;
 SELECT jsonb_build_object('id',id,'planId',plan_id,'state',state,'reason',reason_code) INTO today_receipt
 FROM public.autospy_v2_nightly_dispatch_candidate WHERE watchlist_id=p.watchlist_id AND run_day=(clock_timestamp() AT TIME ZONE 'UTC')::date;
 IF to_regclass('cron.job') IS NOT NULL THEN
  SELECT EXISTS(SELECT 1 FROM cron.job WHERE jobid=p.dispatch_job_id AND jobname='autospy-v2-nightly-'||p.id::text AND username=current_user AND active),
   EXISTS(SELECT 1 FROM cron.job WHERE jobid=p.reconcile_job_id AND jobname='autospy-v2-settle-'||p.id::text AND username=current_user AND active)
  INTO dispatch_active,reconcile_active;
 END IF;
 INSERT INTO public.autospy_v2_nightly_audit_candidate(plan_id,action,actor,reason) VALUES(p.id,'status',p_actor,trim(p_reason));
 RETURN jsonb_build_object('planId',p.id,'watchlistId',p.watchlist_id,'enabled',p.enabled,'expired',p.valid_until<=clock_timestamp(),
  'validUntil',p.valid_until,'timezone','UTC','dailyHour',p.utc_hour,'dailyMinute',p.utc_minute,
  'scopeCurrent',scope_now->>'ok'='true' AND scope_now->>'fingerprint'=p.scope_fingerprint,
  'scopeReason',CASE WHEN scope_now->>'ok'='true' AND scope_now->>'fingerprint'<>p.scope_fingerprint THEN 'scope_changed' ELSE scope_now->>'reason' END,
  'dispatchJobId',p.dispatch_job_id,'dispatchJobActive',dispatch_active,'reconcileJobId',p.reconcile_job_id,'reconcileJobActive',reconcile_active,
  'todayDispatch',today_receipt,'receipts',receipts,'providerExpenseReconciled',false,
  'receiptRetention','durable_no_automatic_purge','missingResponsePolicy','unknown_no_automatic_retry');
END $$;

-- Every function and table remains owner-only, including the two edge-job
-- integration RPCs. Any future application grant needs a separate release.
DO $$ DECLARE f record;
BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND (p.proname LIKE 'autospy_v2_nightly_%_candidate'
   OR p.proname IN ('autospy_v2_begin_dispatch_candidate','autospy_v2_dispatch_current_candidate'))
 LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec',f.signature); END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  REVOKE ALL ON public.autospy_v2_nightly_plan_candidate,public.autospy_v2_nightly_audit_candidate,
   public.autospy_v2_nightly_dispatch_candidate FROM sandbox_exec;
 END IF;
END $$;
COMMIT;

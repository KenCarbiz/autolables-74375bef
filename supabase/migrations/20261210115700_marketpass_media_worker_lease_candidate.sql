-- Owner-only worker lease candidate; no execution grants or provider calls.
BEGIN;
CREATE FUNCTION public.mp_claim_media_job(p_tenant uuid,p_store uuid,p_job uuid,p_seconds integer)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; token uuid; ts timestamptz;
BEGIN
 IF p_seconds IS NULL OR p_seconds NOT BETWEEN 1 AND 300 THEN RETURN NULL; END IF;
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR j.state<>'queued' OR j.attempt>=2 OR j.dispatch_key IS NOT NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_budgets b WHERE b.tenant_id=j.tenant_id AND b.store_id=j.store_id AND b.period_start=j.period_start AND b.enabled AND NOT b.frozen) THEN RETURN NULL; END IF;
 ts:=clock_timestamp(); token:=gen_random_uuid();
 UPDATE public.mp_media_jobs SET state='processing',attempt=attempt+1,lease_token=token,lease_until=ts+make_interval(secs=>p_seconds) WHERE id=j.id;
 RETURN token;
END $$;
CREATE FUNCTION public.mp_recover_media_lease(p_tenant uuid,p_store uuid,p_job uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; next_state text;
BEGIN
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR j.state<>'processing' OR j.lease_until>clock_timestamp() THEN RETURN NULL; END IF;
 -- Never retry a potentially billed dispatch. Exhausted undispatched jobs
 -- remain held until a separate atomic reservation release is implemented.
 IF j.dispatch_key IS NOT NULL THEN next_state:='reconciliation';
 ELSIF j.attempt<2 THEN next_state:='queued';
 ELSE RETURN 'release-required'; END IF;
 UPDATE public.mp_media_jobs SET state=next_state,lease_token=NULL,lease_until=NULL WHERE id=j.id;
 RETURN next_state;
END $$;
REVOKE ALL ON FUNCTION public.mp_claim_media_job(uuid,uuid,uuid,integer),public.mp_recover_media_lease(uuid,uuid,uuid) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_claim_media_job(uuid,uuid,uuid,integer),public.mp_recover_media_lease(uuid,uuid,uuid) FROM sandbox_exec';
END IF; END $$;
COMMIT;

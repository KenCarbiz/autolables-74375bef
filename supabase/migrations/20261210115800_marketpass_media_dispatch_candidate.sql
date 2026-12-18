-- Owner-only durable dispatch intent. No network calls, no execution grants.
BEGIN;
CREATE FUNCTION public.mp_stage_media_dispatch(p_tenant uuid,p_store uuid,p_job uuid,p_lease uuid,p_provider text,p_key text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE;
BEGIN
 IF p_lease IS NULL OR p_provider IS NULL OR length(trim(p_provider)) NOT BETWEEN 1 AND 128
 OR p_key IS NULL OR length(trim(p_key)) NOT BETWEEN 1 AND 128 THEN RETURN false; END IF;
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR j.state<>'processing' OR j.lease_token IS DISTINCT FROM p_lease
 OR j.lease_until<=clock_timestamp() OR j.dispatch_key IS NOT NULL
 OR j.operation='compose-approved-master' OR j.reservation_cents<=0 THEN RETURN false; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=j.tenant_id AND store_id=j.store_id AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR b.frozen OR b.reserved_cents<j.reservation_cents THEN RETURN false; END IF;
 UPDATE public.mp_media_jobs SET provider_id=trim(p_provider),dispatch_key=trim(p_key),dispatched_at=clock_timestamp()
 WHERE id=j.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.mp_stage_media_dispatch(uuid,uuid,uuid,uuid,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_stage_media_dispatch(uuid,uuid,uuid,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
-- A worker may contact an authorized provider only after this transaction commits,
-- with the exact persisted idempotency key. False/uncertain commit means no dispatch.
-- Current custody, provider authorization, entitlement and global kill switch must
-- be checked by the future trusted adapter. No automatic retry after intent.
COMMIT;

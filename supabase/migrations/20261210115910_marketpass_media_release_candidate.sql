-- Owner-only release of undispatched reservations. Never release uncertain charges.
BEGIN;
CREATE FUNCTION public.mp_cancel_undispatched_media_job(p_tenant uuid,p_store uuid,p_job uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE;
BEGIN
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR j.dispatch_key IS NOT NULL THEN RETURN false; END IF;
 IF j.state='cancelled' THEN RETURN true; END IF;
 IF j.state<>'queued' AND NOT (j.state='processing' AND j.lease_until<=clock_timestamp()) THEN RETURN false; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=j.tenant_id AND store_id=j.store_id AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR b.reserved_cents<j.reservation_cents THEN RETURN false; END IF;
 UPDATE public.mp_media_budgets SET reserved_cents=reserved_cents-j.reservation_cents WHERE tenant_id=p_tenant AND store_id=p_store AND period_start=j.period_start;
 INSERT INTO public.mp_media_budget_events(job_id,tenant_id,store_id,period_start,event_key,event_kind,reserved_delta,settled_delta)
 VALUES(j.id,p_tenant,p_store,j.period_start,'cancel-release','release',-j.reservation_cents,0);
 UPDATE public.mp_media_jobs SET state='cancelled',reservation_cents=0,lease_token=NULL,lease_until=NULL WHERE id=j.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.mp_cancel_undispatched_media_job(uuid,uuid,uuid) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_cancel_undispatched_media_job(uuid,uuid,uuid) FROM sandbox_exec';
END IF; END $$;
COMMIT;

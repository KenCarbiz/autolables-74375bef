-- Owner-only candidate. Caller must verify final provider receipt independently.
BEGIN;
CREATE FUNCTION public.mp_settle_media_job(p_tenant uuid,p_store uuid,p_job uuid,p_dispatch text,p_receipt text,p_actual bigint,p_object uuid,p_sha text)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE; overage boolean;
BEGIN
 IF p_dispatch IS NULL OR p_receipt IS NULL OR length(trim(p_receipt)) NOT BETWEEN 1 AND 256 OR p_actual IS NULL OR p_actual<0
 OR (p_object IS NULL)<>(p_sha IS NULL) THEN RETURN false; END IF;
 SELECT * INTO j FROM public.mp_media_jobs WHERE id=p_job AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR j.dispatch_key IS DISTINCT FROM p_dispatch THEN RETURN false; END IF;
 IF j.receipt_ref IS NOT NULL THEN RETURN j.receipt_ref=p_receipt AND j.actual_cost_cents=p_actual AND j.result_object_id IS NOT DISTINCT FROM p_object AND j.result_sha IS NOT DISTINCT FROM p_sha; END IF;
 IF j.state NOT IN ('processing','reconciliation') THEN RETURN false; END IF;
 IF p_object IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.mp_media_objects WHERE id=p_object AND tenant_id=p_tenant AND sha256=p_sha) THEN RETURN false; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=p_tenant AND store_id=p_store AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR b.reserved_cents<j.reservation_cents OR p_actual>9223372036854775807-b.settled_cents THEN RETURN false; END IF;
 overage:=p_actual>j.reservation_cents OR (b.settled_cents::numeric+p_actual+b.reserved_cents-j.reservation_cents)>b.cap_cents;
 UPDATE public.mp_media_budgets SET reserved_cents=reserved_cents-j.reservation_cents,settled_cents=settled_cents+p_actual,frozen=frozen OR overage WHERE tenant_id=p_tenant AND store_id=p_store AND period_start=j.period_start;
 INSERT INTO public.mp_media_budget_events(job_id,tenant_id,store_id,period_start,event_key,event_kind,reserved_delta,settled_delta,receipt_ref)
 VALUES(j.id,p_tenant,p_store,j.period_start,'final-settlement',CASE WHEN overage THEN 'overage' ELSE 'settle' END,-j.reservation_cents,p_actual,p_receipt);
 UPDATE public.mp_media_jobs SET state=CASE WHEN p_object IS NULL THEN 'failed' ELSE 'review' END,reservation_cents=0,actual_cost_cents=p_actual,receipt_ref=p_receipt,result_object_id=p_object,result_sha=p_sha,lease_token=NULL,lease_until=NULL WHERE id=j.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.mp_settle_media_job(uuid,uuid,uuid,text,text,bigint,uuid,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN EXECUTE 'REVOKE ALL ON FUNCTION public.mp_settle_media_job(uuid,uuid,uuid,text,text,bigint,uuid,text) FROM sandbox_exec'; END IF; END $$;
COMMIT;

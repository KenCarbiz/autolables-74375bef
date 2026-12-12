-- Isolated candidate only: separate result intake from provider accounting.
BEGIN;
CREATE TABLE public.mp_media_result_intake (
 job_id uuid PRIMARY KEY,tenant_id uuid NOT NULL,store_id uuid NOT NULL,period_start date NOT NULL,
 object_id uuid NOT NULL,object_sha text NOT NULL,
 disposition text NOT NULL CHECK(disposition IN ('provider-quarantine','local-review-required','legacy-quarantine')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(job_id,tenant_id,store_id,period_start) REFERENCES public.mp_media_jobs(id,tenant_id,store_id,period_start),
 FOREIGN KEY(object_id,tenant_id,object_sha) REFERENCES public.mp_media_objects(id,tenant_id,sha256)
);
CREATE INDEX mp_media_result_intake_digest ON public.mp_media_result_intake(tenant_id,object_sha);
ALTER TABLE public.mp_media_result_intake ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_media_result_intake FROM public,anon,authenticated,service_role;
CREATE TRIGGER mp_result_intake_immutable BEFORE UPDATE OR DELETE ON public.mp_media_result_intake
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
CREATE TRIGGER mp_result_intake_no_truncate BEFORE TRUNCATE ON public.mp_media_result_intake
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();
-- Existing job outputs must not silently bypass intake.
INSERT INTO public.mp_media_result_intake(job_id,tenant_id,store_id,period_start,object_id,object_sha,disposition)
 SELECT id,tenant_id,store_id,period_start,result_object_id,result_sha,'legacy-quarantine'
 FROM public.mp_media_jobs WHERE result_object_id IS NOT NULL;
-- Settlement remains available even after suspension, sale, stop or budget freeze.
-- Trusted caller must independently verify provider receipt.
CREATE OR REPLACE FUNCTION public.mp_settle_media_job(p_tenant uuid,p_store uuid,p_job uuid,p_dispatch text,p_receipt text,p_actual bigint,p_object uuid,p_sha text)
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
 IF p_object IS NOT NULL THEN
  INSERT INTO public.mp_media_result_intake(job_id,tenant_id,store_id,period_start,object_id,object_sha,disposition)
  VALUES(j.id,j.tenant_id,j.store_id,j.period_start,p_object,p_sha,'provider-quarantine');
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.mp_complete_local_media_candidate(
 p_tenant uuid,p_store uuid,p_job uuid,p_lease uuid,p_object uuid,p_sha text
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE j public.mp_media_jobs%ROWTYPE; b public.mp_media_budgets%ROWTYPE;
BEGIN
 IF p_lease IS NULL OR p_object IS NULL OR p_sha IS NULL OR p_sha !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 j:=public.mp_lock_bound_media_job_candidate(p_tenant,p_store,p_job);
 IF j.id IS NULL OR j.state<>'processing' OR j.lease_token IS DISTINCT FROM p_lease
 OR j.operation<>'compose-approved-master' OR j.max_cost_cents<>0 OR j.reservation_cents<>0
 OR j.dispatch_key IS NOT NULL OR j.receipt_ref IS NOT NULL OR j.result_object_id IS NOT NULL THEN RETURN false; END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=j.tenant_id AND store_id=j.store_id AND period_start=j.period_start FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR b.frozen OR j.lease_until<=clock_timestamp() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_objects o WHERE o.id=p_object AND o.tenant_id=j.tenant_id AND o.sha256=p_sha AND o.verified_at<=clock_timestamp()) THEN RETURN false; END IF;
 INSERT INTO public.mp_media_result_intake(job_id,tenant_id,store_id,period_start,object_id,object_sha,disposition)
 VALUES(j.id,j.tenant_id,j.store_id,j.period_start,p_object,p_sha,'local-review-required');
 INSERT INTO public.mp_media_budget_events(job_id,tenant_id,store_id,period_start,event_key,event_kind,reserved_delta,settled_delta)
 VALUES(j.id,j.tenant_id,j.store_id,j.period_start,'local-completion','release',0,0);
 UPDATE public.mp_media_jobs SET state='review',actual_cost_cents=0,result_object_id=p_object,result_sha=p_sha,lease_token=NULL,lease_until=NULL WHERE id=j.id;
 RETURN true;
END $$;
-- A normal catalog approval cannot bypass intake. Conservative tenant-wide
-- digest hold also covers duplicate bytes already in the catalog; no release
-- operation is installed pending independently audited lineage and disposition.
CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions blocked
     WHERE blocked.tenant_id=p_tenant AND blocked.object_sha=p_sha AND blocked.decision='revoked')
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_result_intake x WHERE x.tenant_id=p_tenant AND x.object_sha=p_sha)
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;
REVOKE ALL ON FUNCTION public.mp_complete_local_media_candidate(uuid,uuid,uuid,uuid,uuid,text),
 public.mp_settle_media_job(uuid,uuid,uuid,text,text,bigint,uuid,text),
 public.mp_media_approval_current(uuid,text,uuid,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_media_result_intake FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_complete_local_media_candidate(uuid,uuid,uuid,uuid,uuid,text),public.mp_settle_media_job(uuid,uuid,uuid,text,text,bigint,uuid,text),public.mp_media_approval_current(uuid,text,uuid,text,text) FROM sandbox_exec';
END IF; END $$;
GRANT EXECUTE ON FUNCTION public.mp_media_approval_current(uuid,text,uuid,text,text) TO service_role;
COMMIT;

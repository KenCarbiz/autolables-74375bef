-- Owner-only candidate: trusted canonical identity, rooftop-local period and
-- current entitlement/custody adapter required before any execution grant.
BEGIN;
CREATE FUNCTION public.mp_reserve_media_job(
 p_tenant uuid,p_store uuid,p_stay uuid,p_period date,p_identity text,
 p_operation text,p_trigger text,p_source text,p_publication text,p_media text,
 p_policy text,p_settings text,p_cost bigint
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE; q public.mp_snapshot_state%ROWTYPE;
 b public.mp_media_budgets%ROWTYPE; j public.mp_media_jobs%ROWTYPE; new_id uuid;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_period IS NULL
 OR p_identity IS NULL OR p_identity !~ '^[a-f0-9]{64}$'
 OR p_cost IS NULL OR p_cost<0
 OR p_operation IS NULL OR p_operation NOT IN ('compose-approved-master','segment-actual-photo','prepare-reviewed-illustration')
 OR p_trigger IS NULL OR p_trigger NOT IN ('inventory-upsert','photo-update','configuration-update','season-prewarm','authorized-backfill','authorized-reprocess')
 OR (p_operation='compose-approved-master' AND p_cost<>0)
 OR (p_operation<>'compose-approved-master' AND p_cost=0)
 OR p_source IS NULL OR p_publication IS NULL OR p_media IS NULL OR p_policy IS NULL OR p_settings IS NULL
 THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.store_inventory i JOIN public.mp_inventory_stays x ON x.inventory_id=i.id AND x.store_id=i.store_id AND x.vin=i.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.group_id=i.group_id AND d.tenant_id=x.tenant_id
 WHERE x.id=p_stay AND x.tenant_id=p_tenant AND x.store_id=p_store AND x.closed_at IS NULL
 AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed' FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR s.closed_at IS NOT NULL THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=s.id FOR UPDATE;
 IF NOT FOUND OR q.source_revision IS DISTINCT FROM p_source OR q.publication_revision IS DISTINCT FROM p_publication
 OR q.media_revision IS DISTINCT FROM p_media THEN RETURN NULL; END IF;
 -- Tenant + identity uniqueness survives budget rollover. A collision with
 -- different scope or immutable inputs fails closed, never returns another job.
 SELECT * INTO j FROM public.mp_media_jobs WHERE tenant_id=p_tenant AND identity_sha=p_identity;
 IF FOUND THEN
  IF j.store_id=p_store AND j.stay_id=p_stay AND j.operation=p_operation
   AND j.source_revision=p_source AND j.publication_revision=p_publication AND j.media_revision=p_media
   AND j.policy_revision=p_policy AND j.settings_revision=p_settings AND j.max_cost_cents=p_cost
  THEN RETURN j.id; END IF;
  RETURN NULL;
 END IF;
 SELECT * INTO b FROM public.mp_media_budgets WHERE tenant_id=p_tenant AND store_id=p_store AND period_start=p_period FOR UPDATE;
 IF NOT FOUND OR NOT b.enabled OR b.frozen OR p_cost>b.cap_cents-b.settled_cents-b.reserved_cents THEN RETURN NULL; END IF;
 INSERT INTO public.mp_media_jobs(tenant_id,store_id,stay_id,vin,period_start,identity_sha,operation,trigger_kind,
 source_revision,publication_revision,media_revision,policy_revision,settings_revision,max_cost_cents,reservation_cents)
 VALUES(p_tenant,p_store,p_stay,s.vin,p_period,p_identity,p_operation,p_trigger,p_source,p_publication,p_media,p_policy,p_settings,p_cost,p_cost)
 ON CONFLICT(tenant_id,identity_sha) DO NOTHING RETURNING id INTO new_id;
 IF new_id IS NULL THEN RETURN NULL; END IF;
 UPDATE public.mp_media_budgets SET reserved_cents=reserved_cents+p_cost WHERE tenant_id=p_tenant AND store_id=p_store AND period_start=p_period;
 INSERT INTO public.mp_media_budget_events(job_id,tenant_id,store_id,period_start,event_key,event_kind,reserved_delta,settled_delta)
 VALUES(new_id,p_tenant,p_store,p_period,'initial-reservation','reserve',p_cost,0);
 RETURN new_id;
END $$;
REVOKE ALL ON FUNCTION public.mp_reserve_media_job(uuid,uuid,uuid,date,text,text,text,text,text,text,text,text,bigint) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_reserve_media_job(uuid,uuid,uuid,date,text,text,text,text,text,text,text,text,bigint) FROM sandbox_exec';
END IF; END $$;
COMMIT;

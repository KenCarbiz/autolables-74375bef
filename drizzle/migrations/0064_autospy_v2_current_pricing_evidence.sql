-- V2 candidate: exact complete collection membership, not latest-per-VIN history.
-- No backfill: historical runs without a manifest are deliberately ineligible.
-- No license, provider, entitlement, schedule or feature activation changes.
CREATE TABLE IF NOT EXISTS public.autospy_v2_run_observations (
 run_key text NOT NULL REFERENCES public.autospy_collection_runs(run_key) ON DELETE CASCADE,
 observation_id text NOT NULL REFERENCES public.autospy_observations(id) ON DELETE CASCADE,
 PRIMARY KEY(run_key,observation_id)
);
CREATE INDEX IF NOT EXISTS autospy_v2_run_obs_reverse_idx ON public.autospy_v2_run_observations(observation_id);
ALTER TABLE public.autospy_v2_run_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_run_observations FROM PUBLIC,anon,authenticated;

-- The manifest is committed in the same transaction as the scoped writer.
CREATE OR REPLACE FUNCTION public.autospy_v2_persist_scoped_run(p_watchlist uuid,p_dealer text,p_contract text,p_run_key text,p_status text,p_observations jsonb,p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'storage_not_authorized'; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'release_disabled'; END IF;
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.id=p_watchlist AND m.dealer_id=p_dealer FOR SHARE OF w,m,d,e;
 IF NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist AND s.dealer_id=p_dealer) THEN RAISE EXCEPTION 'collection_scope_unavailable'; END IF;
 result:=public.autospy_v2_persist_run(p_dealer,p_contract,p_run_key,p_status,p_observations,p_events);
 INSERT INTO public.autospy_v2_run_observations(run_key,observation_id)
 SELECT p_run_key,x->>'id' FROM jsonb_array_elements(p_observations) x;
 RETURN result;
END;
$$;

-- Candidate server-only reader. The requesting tenant, rooftop, OEM and
-- watchlist must agree. Only active competitors with a complete successful
-- current UTC-day claim are eligible. A failed or missing current collection,
-- baseline, incomplete manifest or expiry never falls back to older inventory.
-- Same-OEM rows only; all rows must pass license and freshness checks before
-- filtering by OEM. No provider calls or historical inference.
CREATE OR REPLACE FUNCTION public.autospy_v2_current_pricing_evidence(
 p_tenant uuid,p_rooftop text,p_oem text,p_watchlist uuid,p_dealer text,p_contract text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.autospy_collection_runs%ROWTYPE;
DECLARE valid_count integer;
DECLARE rows jsonb;
BEGIN
 IF p_tenant IS NULL OR p_watchlist IS NULL OR coalesce(trim(p_rooftop),'')='' OR
    coalesce(trim(p_oem),'')='' OR p_oem<>upper(p_oem) OR coalesce(trim(p_dealer),'')='' OR
    p_dealer=p_rooftop OR coalesce(trim(p_contract),'')='' THEN RETURN NULL; END IF;
 IF NOT EXISTS (
   SELECT 1 FROM public.autospy_watchlists w
   JOIN public.autospy_v2_collection_scope(p_contract) s ON s.watchlist_id=w.id
   WHERE w.id=p_watchlist AND w.tenant_id=p_tenant AND w.rooftop_id=p_rooftop AND w.oem=p_oem
   AND s.dealer_id=p_dealer AND s.member_state='active'
 ) THEN RETURN NULL; END IF;
 SELECT cr.* INTO r FROM public.autospy_v2_daily_claim c
 JOIN public.autospy_collection_runs cr ON cr.run_key='v2:'||c.dealer_id||':'||c.run_day::text
 WHERE c.dealer_id=p_dealer AND c.run_day=(now() AT TIME ZONE 'UTC')::date AND c.contract_ref=p_contract
 AND cr.dealer_id=p_dealer AND cr.provider='marketcheck' AND cr.status='fresh'
 AND cr.completed_at>=c.created_at AND cr.completed_at<=now()
 AND cr.row_count BETWEEN 1 AND 30000;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT count(*),coalesce(jsonb_agg(jsonb_build_object(
   'evidenceId',o.id,'rooftopId',o.dealer_id,'listingInstanceId',o.listing_instance_id,
   'vin',o.vin,'observedAt',o.observed_at,'price',o.price,'build',o.build,'msrpCents',o.msrp_cents
 ) ORDER BY o.id) FILTER(WHERE upper(o.build->>'make')=p_oem),'[]'::jsonb)
 INTO valid_count,rows
 FROM public.autospy_v2_run_observations m
 JOIN public.autospy_observations o ON o.id=m.observation_id
 JOIN public.autospy_v2_license l ON l.provider=o.provider
 WHERE m.run_key=r.run_key AND o.dealer_id=p_dealer AND o.provider='marketcheck'
 AND o.v2_contract_ref=p_contract AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now()
 AND o.expires_at>now() AND o.observed_at<=o.fetched_at AND o.fetched_at<=now()
 AND o.observed_at>=now()-interval '24 hours'
 AND o.observed_at+make_interval(secs=>l.retention_seconds)>now();
 IF valid_count<>r.row_count THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('dealerId',p_dealer,'completedAt',r.completed_at,'rows',rows);
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb),
 public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb),
 public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text) TO service_role;

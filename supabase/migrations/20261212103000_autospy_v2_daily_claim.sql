-- A single durable attempt per provider dealer and UTC day, across all
-- subscriber watchlists. Failure retains the claim; never retry paid work
-- blindly. A future reconciliation procedure must authorize any retry.
-- No live claims, licenses, rates or switches are seeded.
CREATE TABLE IF NOT EXISTS public.autospy_v2_daily_claim (
 dealer_id text NOT NULL,
 run_day date NOT NULL,
 claim_id uuid NOT NULL,
 watchlist_id uuid NOT NULL,
 contract_ref text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(dealer_id,run_day)
);
ALTER TABLE public.autospy_v2_daily_claim ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_v2_daily_claim FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.autospy_v2_claim_collection(p_watchlist uuid,p_contract text,p_claim uuid,p_run_day date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer; members jsonb;
BEGIN
 IF p_watchlist IS NULL OR p_claim IS NULL OR p_run_day IS DISTINCT FROM (now() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'invalid_collection_claim'; END IF;
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'storage_not_authorized'; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'release_disabled'; END IF;
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.id=p_watchlist ORDER BY m.dealer_id FOR SHARE OF w,m,d,e;
 SELECT count(*) INTO n FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist;
 IF n>10 THEN RAISE EXCEPTION 'collection_scope_limit'; END IF;
 WITH scoped AS MATERIALIZED (
   SELECT s.dealer_id,s.provider_dealer_id,s.member_state
   FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist
 ), claimed AS (
   INSERT INTO public.autospy_v2_daily_claim(dealer_id,run_day,claim_id,watchlist_id,contract_ref)
   SELECT s.dealer_id,p_run_day,p_claim,p_watchlist,p_contract FROM scoped s
   WHERE NOT EXISTS(SELECT 1 FROM public.autospy_collection_runs r WHERE r.run_key='v2:'||s.dealer_id||':'||p_run_day::text)
   ORDER BY s.dealer_id
   ON CONFLICT(dealer_id,run_day) DO NOTHING
   RETURNING dealer_id
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('rooftopId',s.dealer_id,'providerDealerId',s.provider_dealer_id,'state',s.member_state) ORDER BY s.dealer_id),'[]'::jsonb)
 INTO members FROM claimed c JOIN scoped s ON s.dealer_id=c.dealer_id;
 RETURN jsonb_build_object('runDay',p_run_day,'selected',n,'members',members);
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_claim_collection(uuid,text,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_claim_collection(uuid,text,uuid,date) TO service_role;

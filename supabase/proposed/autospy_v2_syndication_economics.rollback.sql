-- ROLLBACK for supabase/proposed/autospy_v2_syndication_economics.sql.
-- Restores the applied bodies of the collection scope, daily claim and legacy
-- page reservation (copied verbatim from the bodies production runs: collection scope from
-- 20261212120000, legacy reservation from 20261212101900, claim from drizzle 0076) and
-- removes the new functions, so nothing can reserve or dispatch a syndication
-- page through them. Tables and columns the proposal added are left in place
-- and become inert, so ledger, invoice and evidence history is not lost.
DROP FUNCTION IF EXISTS public.autospy_v2_reserve_syndication_page(uuid[],text,uuid,bigint,text[],uuid,integer);
DROP FUNCTION IF EXISTS public.autospy_v2_page_dispatched(uuid);
DROP FUNCTION IF EXISTS public.autospy_v2_page_settle(uuid,integer,integer,integer);
DROP FUNCTION IF EXISTS public.autospy_v2_release_stale_pages();
DROP FUNCTION IF EXISTS public.autospy_v2_ledger_summary(text,date);
DROP FUNCTION IF EXISTS public.autospy_v2_reconcile_invoice(text);

CREATE OR REPLACE FUNCTION public.autospy_v2_collection_scope(p_contract text)
RETURNS TABLE(watchlist_id uuid,tenant_id uuid,rooftop_id text,dealer_id text,provider_dealer_id text,member_state text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.id,w.tenant_id,w.rooftop_id,m.dealer_id,d.provider_dealer_id,m.state
 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.status='active' AND m.state IN ('pending','active')
 AND d.provider='marketcheck' AND w.oem=ANY(d.franchises)
 AND e.status='active' AND e.paid_through>now()
 AND (public.autospy_v2_competitor_capacity(w.tenant_id,w.rooftop_id,w.oem)->>'overLimit')::boolean IS FALSE
 AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||w.tenant_id::text AND NOT c.enabled)
 AND EXISTS(SELECT 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now());
$$;

CREATE OR REPLACE FUNCTION public.autospy_v2_reserve_inventory_page(p_watchlist uuid,p_contract text,p_request uuid,p_total bigint,p_provider_ids text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE sponsors jsonb; covered integer;
BEGIN
 IF p_watchlist IS NULL OR p_request IS NULL OR p_total IS NULL OR p_total<=0 OR p_provider_ids IS NULL OR cardinality(p_provider_ids) NOT BETWEEN 1 AND 10 THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_provider_ids) x WHERE x IS NULL OR x !~ '^[A-Za-z0-9_-]+$') OR
 (SELECT count(DISTINCT x) FROM unnest(p_provider_ids) x)<>cardinality(p_provider_ids) THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 -- Lock affected existing authorization records before deriving the scope.
 PERFORM 1 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE d.provider='marketcheck' AND d.provider_dealer_id=ANY(p_provider_ids)
 ORDER BY w.id,m.dealer_id FOR SHARE OF w,m,d,e;
 WITH selected AS MATERIALIZED (
   SELECT * FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.provider_dealer_id=ANY(p_provider_ids)
 ), scoped_sponsors AS (SELECT DISTINCT tenant_id,rooftop_id FROM selected)
 SELECT (SELECT count(DISTINCT provider_dealer_id) FROM selected WHERE watchlist_id=p_watchlist),
        (SELECT jsonb_agg(jsonb_build_object('tenantId',tenant_id,'rooftopId',rooftop_id) ORDER BY tenant_id,rooftop_id) FROM scoped_sponsors)
 INTO covered,sponsors;
 IF covered<>cardinality(p_provider_ids) OR sponsors IS NULL THEN RETURN false; END IF;
 RETURN public.autospy_v2_reserve_shared(p_request,'inventory_page',p_total,sponsors);
END;
$$;

CREATE OR REPLACE FUNCTION public.autospy_v2_claim_collection(
 p_watchlist uuid,p_contract text,p_claim uuid,p_run_day date
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
   SELECT s.dealer_id,s.provider_dealer_id,s.member_state,
    jsonb_build_object('watchlistRevision',w.collection_scope_revision,
     'memberRevision',m.collection_scope_revision,'providerDealerId',s.provider_dealer_id) AS scope_snapshot
   FROM public.autospy_v2_collection_scope(p_contract) s
   JOIN public.autospy_watchlists w ON w.id=s.watchlist_id
   JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id AND m.dealer_id=s.dealer_id
   WHERE s.watchlist_id=p_watchlist
 ), claimed AS (
   INSERT INTO public.autospy_v2_daily_claim(dealer_id,run_day,claim_id,watchlist_id,contract_ref,scope_snapshot)
   SELECT s.dealer_id,p_run_day,p_claim,p_watchlist,p_contract,s.scope_snapshot FROM scoped s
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

DROP FUNCTION IF EXISTS public.autospy_v2_certified_rate(text);
DROP FUNCTION IF EXISTS public.autospy_v2_terms_verified(text);
REVOKE ALL ON FUNCTION public.autospy_v2_collection_scope(text),public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),public.autospy_v2_claim_collection(uuid,text,uuid,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_collection_scope(text),public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),public.autospy_v2_claim_collection(uuid,text,uuid,date) TO service_role;

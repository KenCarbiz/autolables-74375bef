-- Service-only collection scope. No rates, licenses, release or cron activation.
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
 AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||w.tenant_id::text AND NOT c.enabled)
 AND EXISTS(SELECT 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now());
$$;

-- The initiating watchlist must still cover every requested provider ID.
-- Derive sponsors inside the reservation transaction, never from client input.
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

-- A bounded, complete latest-per-listing history. Refuse rather than truncate.
CREATE OR REPLACE FUNCTION public.autospy_v2_previous_observations(p_watchlist uuid,p_contract text,p_dealer text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist AND s.dealer_id=p_dealer) THEN RETURN NULL; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'provider',o.provider,'competitorRooftopId',o.dealer_id,'listingInstanceId',o.listing_instance_id,'vin',o.vin,'observedAt',o.observed_at,'fetchedAt',o.fetched_at,'price',o.price)),'[]'::jsonb) INTO result
 FROM (
   SELECT DISTINCT ON (a.listing_instance_id) a.*
   FROM public.autospy_observations a JOIN public.autospy_v2_license l ON l.provider=a.provider
   WHERE a.dealer_id=p_dealer AND a.provider='marketcheck' AND a.v2_contract_ref=p_contract AND l.contract_ref=p_contract
   AND l.shared_cache_allowed AND l.valid_until>now() AND a.expires_at>now()
   AND a.observed_at<=now() AND a.fetched_at<=now() AND a.observed_at+make_interval(secs=>l.retention_seconds)>now()
   ORDER BY a.listing_instance_id,a.observed_at DESC,a.fetched_at DESC,a.id LIMIT 30001
 ) o;
 IF jsonb_array_length(result)>30000 THEN RAISE EXCEPTION 'previous_observation_limit'; END IF;
 RETURN result;
END;
$$;

-- Recheck the initiating authorization before the existing atomic writer.
CREATE OR REPLACE FUNCTION public.autospy_v2_persist_scoped_run(p_watchlist uuid,p_dealer text,p_contract text,p_run_key text,p_status text,p_observations jsonb,p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 RETURN public.autospy_v2_persist_run(p_dealer,p_contract,p_run_key,p_status,p_observations,p_events);
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_collection_scope(text),public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),public.autospy_v2_previous_observations(uuid,text,text),public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_collection_scope(text),public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[]),public.autospy_v2_previous_observations(uuid,text,text),public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb) TO service_role;

-- Transactional candidate writer. No scheduled caller or activation is added.
-- Existing shared observation storage remains authoritative.
ALTER TABLE public.autospy_observations ADD COLUMN IF NOT EXISTS msrp_cents bigint CHECK(msrp_cents IS NULL OR msrp_cents>0);
ALTER TABLE public.autospy_observations ADD COLUMN IF NOT EXISTS v2_contract_ref text;

CREATE OR REPLACE FUNCTION public.autospy_v2_persist_run(p_dealer text,p_contract text,p_run_key text,p_status text,p_observations jsonb,p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE l public.autospy_v2_license%ROWTYPE;
DECLARE o public.autospy_observations%ROWTYPE;
DECLARE e public.autospy_change_events%ROWTYPE;
DECLARE prior public.autospy_observations%ROWTYPE;
DECLARE nextrow public.autospy_observations%ROWTYPE;
DECLARE n integer:=0; m integer:=0;
BEGIN
 IF coalesce(trim(p_dealer),'')='' OR coalesce(trim(p_run_key),'')='' OR coalesce(p_status,'') NOT IN ('fresh','baseline_pending','no_new_observation') THEN RAISE EXCEPTION 'invalid_run'; END IF;
 IF jsonb_typeof(p_observations) IS DISTINCT FROM 'array' OR jsonb_typeof(p_events) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_payload'; END IF;
 IF jsonb_array_length(p_observations) NOT BETWEEN 1 AND 30000 OR jsonb_array_length(p_events)>jsonb_array_length(p_observations) OR (p_status<>'fresh' AND jsonb_array_length(p_events)>0) THEN RAISE EXCEPTION 'invalid_batch_size'; END IF;
 SELECT * INTO l FROM public.autospy_v2_license WHERE provider='marketcheck' AND contract_ref=p_contract AND shared_cache_allowed AND valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'storage_not_authorized'; END IF;
 PERFORM 1 FROM public.autospy_release_controls WHERE scope='global' AND enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'release_disabled'; END IF;
 PERFORM 1 FROM public.autospy_directory WHERE id=p_dealer AND provider='marketcheck';
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_dealer'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:persist:'||p_dealer,0));
 IF EXISTS(SELECT 1 FROM public.autospy_collection_runs WHERE run_key=p_run_key) THEN RAISE EXCEPTION 'run_key_exists'; END IF;
 IF (SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(p_observations) x)<>jsonb_array_length(p_observations) OR (SELECT count(DISTINCT x->>'listing_instance_id') FROM jsonb_array_elements(p_observations) x)<>jsonb_array_length(p_observations) THEN RAISE EXCEPTION 'duplicate_observation'; END IF;
 FOR o IN SELECT * FROM jsonb_populate_recordset(NULL::public.autospy_observations,p_observations) LOOP
   IF o.dealer_id IS DISTINCT FROM p_dealer OR o.provider IS DISTINCT FROM 'marketcheck' OR o.observed_at IS NULL OR o.fetched_at IS NULL OR o.observed_at>o.fetched_at OR o.fetched_at>now() OR o.expires_at IS NULL OR o.expires_at<=now() OR o.expires_at>least(l.valid_until,o.observed_at+make_interval(secs=>l.retention_seconds)) THEN RAISE EXCEPTION 'invalid_observation'; END IF;
   INSERT INTO public.autospy_observations(id,dealer_id,provider,listing_instance_id,vin,observed_at,fetched_at,price,build,stock,source_url,expires_at,msrp_cents,v2_contract_ref)
   VALUES(o.id,p_dealer,'marketcheck',o.listing_instance_id,o.vin,o.observed_at,o.fetched_at,o.price,o.build,o.stock,o.source_url,o.expires_at,o.msrp_cents,l.contract_ref)
   ON CONFLICT(id) DO NOTHING;
   IF NOT FOUND THEN
     PERFORM 1 FROM public.autospy_observations v WHERE v.id=o.id AND v.dealer_id=p_dealer AND v.provider='marketcheck' AND v.vin=o.vin AND v.listing_instance_id=o.listing_instance_id AND v.observed_at=o.observed_at AND v.price=o.price AND v.build=o.build AND v.msrp_cents IS NOT DISTINCT FROM o.msrp_cents AND v.v2_contract_ref=l.contract_ref AND v.expires_at>now();
     IF NOT FOUND THEN RAISE EXCEPTION 'conflicting_observation'; END IF;
   ELSE n:=n+1; END IF;
 END LOOP;
 FOR e IN SELECT * FROM jsonb_populate_recordset(NULL::public.autospy_change_events,p_events) LOOP
   IF e.dealer_id IS DISTINCT FROM p_dealer OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_observations) x WHERE x->>'id'=e.new_observation_id) THEN RAISE EXCEPTION 'invalid_event_scope'; END IF;
   SELECT * INTO prior FROM public.autospy_observations WHERE id=e.old_observation_id AND dealer_id=p_dealer AND v2_contract_ref=l.contract_ref AND expires_at>now();
   IF NOT FOUND THEN RAISE EXCEPTION 'prior_unavailable'; END IF;
   SELECT * INTO nextrow FROM public.autospy_observations WHERE id=e.new_observation_id AND dealer_id=p_dealer AND v2_contract_ref=l.contract_ref AND expires_at>now();
   IF NOT FOUND OR prior.vin IS DISTINCT FROM e.vin OR nextrow.vin IS DISTINCT FROM e.vin OR prior.listing_instance_id IS DISTINCT FROM e.listing_instance_id OR nextrow.listing_instance_id IS DISTINCT FROM e.listing_instance_id OR prior.observed_at IS DISTINCT FROM e.window_from OR nextrow.observed_at IS DISTINCT FROM e.window_to THEN RAISE EXCEPTION 'event_identity_mismatch'; END IF;
   IF e.metric IS NULL OR e.metric NOT IN ('advertised','verified_comparable_total') OR e.old_cents IS DISTINCT FROM (prior.price->>CASE WHEN e.metric='advertised' THEN 'advertisedCents' ELSE 'comparableTotalCents' END)::bigint OR e.new_cents IS DISTINCT FROM (nextrow.price->>CASE WHEN e.metric='advertised' THEN 'advertisedCents' ELSE 'comparableTotalCents' END)::bigint OR e.old_cents=e.new_cents THEN RAISE EXCEPTION 'event_price_mismatch'; END IF;
   INSERT INTO public.autospy_change_events(id,dealer_id,listing_instance_id,vin,metric,classification,old_cents,new_cents,window_from,window_to,basis_version,old_observation_id,new_observation_id)
   VALUES(e.id,p_dealer,e.listing_instance_id,e.vin,e.metric,e.classification,e.old_cents,e.new_cents,e.window_from,e.window_to,e.basis_version,e.old_observation_id,e.new_observation_id);
   m:=m+1;
 END LOOP;
 INSERT INTO public.autospy_collection_runs(dealer_id,provider,run_key,completed_at,status,row_count)
 VALUES(p_dealer,'marketcheck',p_run_key,now(),p_status,jsonb_array_length(p_observations));
 RETURN jsonb_build_object('observations_inserted',n,'events_inserted',m);
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_persist_run(text,text,text,text,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_persist_run(text,text,text,text,jsonb,jsonb) TO service_role;

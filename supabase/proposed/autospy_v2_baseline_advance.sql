-- Proposed V2 baseline advancement. NOT an automatic production migration.
-- Apply only after the current-pricing-evidence migration in a reviewed target.
-- No release, entitlement, license, provider, budget, schedule or grant changes.
-- A complete first run remains baseline_pending. Only its initiating, unchanged
-- pending membership becomes active for a later successful daily collection.
BEGIN;

-- Database revisions invalidate an in-flight claim even if a pause/resume or
-- delete/reinsert restores the old state, timestamps and application version.
ALTER TABLE public.autospy_watchlists
 ADD COLUMN IF NOT EXISTS collection_scope_revision uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();
ALTER TABLE public.autospy_watchlist_members
 ADD COLUMN IF NOT EXISTS collection_scope_revision uuid NOT NULL DEFAULT pg_catalog.gen_random_uuid();
ALTER TABLE public.autospy_v2_daily_claim
 ADD COLUMN IF NOT EXISTS scope_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.autospy_v2_rotate_collection_scope_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 NEW.collection_scope_revision:=pg_catalog.gen_random_uuid();
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_rotate_collection_scope_revision()
 FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS autospy_v2_watchlist_scope_revision ON public.autospy_watchlists;
CREATE TRIGGER autospy_v2_watchlist_scope_revision BEFORE INSERT OR UPDATE
 ON public.autospy_watchlists FOR EACH ROW
 EXECUTE FUNCTION public.autospy_v2_rotate_collection_scope_revision();
DROP TRIGGER IF EXISTS autospy_v2_member_scope_revision ON public.autospy_watchlist_members;
CREATE TRIGGER autospy_v2_member_scope_revision BEFORE INSERT OR UPDATE
 ON public.autospy_watchlist_members FOR EACH ROW
 EXECUTE FUNCTION public.autospy_v2_rotate_collection_scope_revision();

-- Preserve the existing durable one-attempt-per-dealer/day protocol. The
-- snapshot is derived while its rows are locked; callers cannot supply it.
-- Old claims are not backfilled and cannot authorize baseline advancement.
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

-- Keep observations, events, complete manifest and member transition in one
-- transaction. A pause/removal, any watchlist edit or a membership ABA after
-- the claim invalidates the write. Never revive a paused or sibling member.
CREATE OR REPLACE FUNCTION public.autospy_v2_persist_scoped_run(
 p_watchlist uuid,p_dealer text,p_contract text,p_run_key text,p_status text,
 p_observations jsonb,p_events jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; expected_snapshot jsonb; current_snapshot jsonb;
 member_state text; claimed boolean:=false; dated_run boolean;
BEGIN
 PERFORM 1 FROM public.autospy_v2_license l WHERE l.provider='marketcheck' AND l.contract_ref=p_contract AND l.shared_cache_allowed AND l.valid_until>now() FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'storage_not_authorized'; END IF;
 PERFORM 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'release_disabled'; END IF;
 -- Take the member write lock at once, avoiding a SHARE-to-UPDATE upgrade.
 -- The watchlist remains share-locked so other dealers in this batch can
 -- advance independently without changing its application version.
 SELECT m.state,jsonb_build_object('watchlistRevision',w.collection_scope_revision,
   'memberRevision',m.collection_scope_revision,'providerDealerId',d.provider_dealer_id)
 INTO member_state,current_snapshot
 FROM public.autospy_watchlists w
 JOIN public.autospy_watchlist_members m ON m.watchlist_id=w.id
 JOIN public.autospy_directory d ON d.id=m.dealer_id
 JOIN public.autospy_entitlements e ON e.tenant_id=w.tenant_id AND e.rooftop_id=w.rooftop_id AND e.oem=w.oem
 WHERE w.id=p_watchlist AND m.dealer_id=p_dealer
 FOR SHARE OF w,d,e FOR UPDATE OF m;
 IF NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope(p_contract) s WHERE s.watchlist_id=p_watchlist AND s.dealer_id=p_dealer) THEN RAISE EXCEPTION 'collection_scope_unavailable'; END IF;

 dated_run:=p_run_key='v2:'||p_dealer||':'||right(p_run_key,10)
  AND right(p_run_key,10) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
 IF dated_run THEN
   IF p_run_key IS DISTINCT FROM 'v2:'||p_dealer||':'||(now() AT TIME ZONE 'UTC')::date::text THEN RAISE EXCEPTION 'collection_day_changed'; END IF;
   SELECT c.scope_snapshot INTO expected_snapshot FROM public.autospy_v2_daily_claim c
   WHERE c.dealer_id=p_dealer AND c.run_day=(now() AT TIME ZONE 'UTC')::date
   AND c.watchlist_id=p_watchlist AND c.contract_ref=p_contract FOR SHARE;
   IF NOT FOUND OR expected_snapshot IS NULL THEN RAISE EXCEPTION 'collection_claim_unavailable'; END IF;
   IF current_snapshot IS DISTINCT FROM expected_snapshot THEN RAISE EXCEPTION 'collection_scope_changed'; END IF;
   claimed:=true;
 END IF;

 result:=public.autospy_v2_persist_run(p_dealer,p_contract,p_run_key,p_status,p_observations,p_events);
 INSERT INTO public.autospy_v2_run_observations(run_key,observation_id)
 SELECT p_run_key,x->>'id' FROM jsonb_array_elements(p_observations) x;

 IF claimed AND p_status='baseline_pending' AND member_state='pending' THEN
   UPDATE public.autospy_watchlist_members
   SET state='active',baseline_at=now(),changed_at=now()
   WHERE watchlist_id=p_watchlist AND dealer_id=p_dealer AND state='pending';
 END IF;
 RETURN result;
END;
$$;
-- CREATE OR REPLACE preserves the existing service-only RPC permissions.
-- Revoke browser/public privileges explicitly without adding any grant.
REVOKE ALL ON FUNCTION public.autospy_v2_claim_collection(uuid,text,uuid,date),
 public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb)
 FROM PUBLIC,anon,authenticated;
COMMIT;

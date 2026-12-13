-- Atomic, capacity-checked competitor selection for one watchlist.
-- Requires 20261212120000_autospy_v2_competitor_entitlements.sql.
-- NOT APPLIED: like every AutoSpy migration this needs its own owner approval.
--
-- The selection write, the settings patch and the version bump happen in one
-- transaction under the same per-rooftop lock the capacity configuration
-- takes, so two saves (or a save racing a downgrade) cannot both pass a check
-- that only one of them should. Distinct competitors are counted across all
-- of the rooftop's OEM watchlists, paused included; only removal frees a slot.
-- A save that reduces the count is always accepted, so a rooftop that is over
-- its allowance after a downgrade can get back under it.
CREATE OR REPLACE FUNCTION public.autospy_watchlist_select_competitors(
 p_tenant uuid,p_rooftop text,p_oem text,p_watchlist uuid,p_expected_version integer,
 p_dealer_ids text[],p_settings jsonb,p_actor uuid
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE w public.autospy_watchlists%ROWTYPE; cap jsonb; ids text[]; before_count integer; after_count integer;
 effective integer; prior text[]; added text[]; removed text[];
BEGIN
 IF p_tenant IS NULL OR p_rooftop IS NULL OR p_oem IS NULL OR p_watchlist IS NULL OR p_actor IS NULL
  OR p_dealer_ids IS NULL OR p_settings IS NULL OR jsonb_typeof(p_settings)<>'object'
  OR (p_settings - ARRAY['origin_kind','origin_zip','radius_miles','same_brand_only','hide_own_group'])<>'{}'::jsonb
 THEN RAISE EXCEPTION 'invalid_competitor_selection'; END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),'{}') INTO ids FROM unnest(p_dealer_ids) x WHERE x IS NOT NULL;
 IF cardinality(ids)<>cardinality(p_dealer_ids) OR p_rooftop=ANY(ids) THEN RAISE EXCEPTION 'invalid_competitor_selection'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy:competitor-rooftop:'||p_tenant::text||':'||p_rooftop,0));
 SELECT * INTO w FROM public.autospy_watchlists
  WHERE id=p_watchlist AND tenant_id=p_tenant AND rooftop_id=p_rooftop AND oem=p_oem FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'watchlist_not_found'; END IF;
 IF p_expected_version IS NOT NULL AND w.version<>p_expected_version THEN RAISE EXCEPTION 'version_conflict'; END IF;
 IF (SELECT count(*) FROM public.autospy_directory d WHERE d.id=ANY(ids))<>cardinality(ids) THEN RAISE EXCEPTION 'unknown_dealer'; END IF;

 -- Paid access and an enabled tier are required, exactly as for collection.
 cap:=public.autospy_v2_competitor_capacity(p_tenant,p_rooftop,p_oem);
 IF cap IS NULL THEN RAISE EXCEPTION 'competitor_capacity_unavailable'; END IF;
 effective:=(cap->>'effectiveAllowance')::int; before_count:=(cap->>'selectedCount')::int;
 SELECT count(DISTINCT x)::int INTO after_count FROM (
  SELECT m.dealer_id x FROM public.autospy_watchlists o JOIN public.autospy_watchlist_members m ON m.watchlist_id=o.id
  WHERE o.tenant_id=p_tenant AND o.rooftop_id=p_rooftop AND o.id<>w.id AND m.state<>'removed'
  UNION SELECT unnest(ids)) s;
 IF after_count>effective AND after_count>=before_count THEN
  RAISE EXCEPTION 'competitor_capacity_exceeded' USING DETAIL=jsonb_build_object('allowance',effective,'selected',after_count)::text;
 END IF;

 SELECT coalesce(array_agg(dealer_id ORDER BY dealer_id),'{}') INTO prior FROM public.autospy_watchlist_members
  WHERE watchlist_id=w.id AND state<>'removed';
 added:=ARRAY(SELECT unnest(ids) EXCEPT SELECT unnest(prior) ORDER BY 1);
 removed:=ARRAY(SELECT unnest(prior) EXCEPT SELECT unnest(ids) ORDER BY 1);
 INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state,added_by,added_at,baseline_at,changed_at)
 SELECT w.id,x,'pending',p_actor,now(),NULL,now() FROM unnest(added) x
 ON CONFLICT(watchlist_id,dealer_id) DO UPDATE SET state='pending',added_by=excluded.added_by,added_at=excluded.added_at,baseline_at=NULL,changed_at=excluded.changed_at;
 UPDATE public.autospy_watchlist_members SET state='removed',changed_at=now() WHERE watchlist_id=w.id AND dealer_id=ANY(removed);
 UPDATE public.autospy_watchlists SET
  origin_kind=coalesce(p_settings->>'origin_kind',origin_kind),
  origin_zip=CASE WHEN p_settings ? 'origin_zip' THEN p_settings->>'origin_zip' ELSE origin_zip END,
  radius_miles=coalesce((p_settings->>'radius_miles')::int,radius_miles),
  same_brand_only=coalesce((p_settings->>'same_brand_only')::boolean,same_brand_only),
  hide_own_group=coalesce((p_settings->>'hide_own_group')::boolean,hide_own_group),
  version=version+1,updated_by=p_actor,updated_at=now()
 WHERE id=w.id RETURNING * INTO w;
 INSERT INTO public.autospy_audit(tenant_id,rooftop_id,actor_id,actor_kind,action,subject,before,after)
 VALUES(p_tenant,p_rooftop,p_actor,'staff','watchlist_selection_saved',p_oem,
  jsonb_build_object('dealers',prior),jsonb_build_object('dealers',ids,'added',added,'removed',removed,'version',w.version));
 RETURN jsonb_build_object('version',w.version,'added',added,'removed',removed,
  'capacity',public.autospy_v2_competitor_capacity(p_tenant,p_rooftop,p_oem));
END $$;
REVOKE ALL ON FUNCTION public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid) TO service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid) FROM sandbox_exec';
 END IF;
END $$;
NOTIFY pgrst, 'reload schema';

-- Effective dealer media preferences. Stored preferences are wishes, not grants:
-- 20261210116900 records them against the control revisions of the moment, and
-- nothing re-derives them when Super Admin later withdraws a grant. This read
-- intersects what is stored with the CURRENT platform and rooftop controls and
-- the store's subscription, and degrades anything no longer granted to the safe
-- value (original photography, year-round, no channel). Stored rows and the
-- audit trail are never written, so a later re-grant does not silently
-- resurrect a choice: stale=true tells the caller to ask the dealer again.
-- fenceCurrent is true only when the stored revisions equal the current ones,
-- which is what the runtime control fence in 20261210117000 requires.
-- Service-callable only. Replay-safe.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_effective_dealer_media_preferences(p_tenant uuid, p_store uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
  f public.mp_dealer_media_preferences%ROWTYPE; sub boolean; stale boolean;
  used text; cpo text; newm text; season text; ch text[];
BEGIN
  IF p_tenant IS NULL OR p_store IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
  SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id = p_tenant AND store_id = p_store;
  SELECT * INTO f FROM public.mp_dealer_media_preferences WHERE tenant_id = p_tenant AND store_id = p_store;
  sub := EXISTS (SELECT 1 FROM public.dealer_stores d WHERE d.id = p_store AND d.tenant_id = p_tenant AND d.status = 'active' AND d.subscription_status = 'subscribed');
  IF f.tenant_id IS NULL OR r.tenant_id IS NULL OR g.singleton IS NOT TRUE OR sub IS NOT TRUE OR g.enabled IS NOT TRUE OR r.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('newMode','original','usedMode','original','cpoMode','original','seasonMode','year-round','channels','[]'::jsonb,
      'stale', f.tenant_id IS NOT NULL, 'fenceCurrent', false,
      'reason', CASE WHEN f.tenant_id IS NULL THEN 'no-preference' WHEN r.tenant_id IS NULL THEN 'no-rooftop-control'
                     WHEN sub IS NOT TRUE THEN 'not-subscribed' ELSE 'disabled' END);
  END IF;
  stale := f.platform_revision <> g.revision OR f.rooftop_revision <> r.revision;
  newm := CASE WHEN f.new_mode = 'factory' AND g.delivery THEN 'factory' ELSE 'original' END;
  used := CASE WHEN f.used_mode = 'original' OR (f.used_mode = 'actual-enhanced' AND r.used_enhancement) OR (f.used_mode = 'representative' AND r.representative_used)
    OR (f.used_mode = 'intelligent' AND (r.used_enhancement OR r.representative_used)) THEN f.used_mode ELSE 'original' END;
  cpo := CASE WHEN f.cpo_mode = 'original' THEN 'original' WHEN NOT r.cpo THEN 'original'
    WHEN (f.cpo_mode = 'actual-enhanced' AND r.used_enhancement) OR (f.cpo_mode = 'representative' AND r.representative_used)
      OR (f.cpo_mode = 'intelligent' AND (r.used_enhancement OR r.representative_used)) THEN f.cpo_mode ELSE 'original' END;
  season := CASE WHEN f.season_mode = 'automatic' AND g.preparation AND r.preparation AND r.geographic AND r.seasonal THEN 'automatic' ELSE 'year-round' END;
  SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) INTO ch FROM unnest(f.channels) c
   WHERE g.delivery AND CASE c WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room
     WHEN 'website-vdp' THEN r.website_inventory WHEN 'website-srp' THEN r.website_inventory WHEN 'inventory-feed' THEN r.inventory_feed
     WHEN 'my-domain-inventory' THEN r.my_domain_inventory ELSE r.marketing END;
  RETURN jsonb_build_object('newMode', newm, 'usedMode', used, 'cpoMode', cpo, 'seasonMode', season, 'channels', to_jsonb(ch),
    'stale', stale OR newm <> f.new_mode OR used <> f.used_mode OR cpo <> f.cpo_mode OR season <> f.season_mode OR ch <> (SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) FROM unnest(f.channels) c),
    'fenceCurrent', NOT stale, 'reason', 'resolved',
    'preferenceRevision', f.revision::text, 'platformRevision', g.revision::text, 'rooftopRevision', r.revision::text);
END $$;
REVOKE ALL ON FUNCTION public.mp_effective_dealer_media_preferences(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_effective_dealer_media_preferences(uuid, uuid) TO service_role;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.mp_effective_dealer_media_preferences(uuid, uuid) FROM sandbox_exec'; END IF; END $$;
COMMIT;

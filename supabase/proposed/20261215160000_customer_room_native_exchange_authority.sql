-- PROPOSED ONLY: native Customer Room grant/custody eligibility. Apply after #207.
-- Not a rendition lookup or byte grant. No changes to existing exchange routes.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_cr_native_exchange_authority(
 p_tenant uuid,p_store uuid,p_instance uuid,p_vin text,p_app text,p_channel text,p_profile text,p_grant uuid
) RETURNS TABLE(verified boolean,current boolean,entitled boolean,placement_authorized boolean,custody_verified boolean,
 in_stock boolean,grant_revision text,mapping_revision text,stay_id uuid,expires_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_now timestamptz:=clock_timestamp();
 v_cap timestamptz:=to_timestamp(floor(extract(epoch FROM clock_timestamp()+interval '30 seconds')/20)*20);
 v_wf boolean; v_ent integer; v_ent_ok integer; v_map integer; v_map_rev bigint;
 gr public.mp_artwork_placement_grants%ROWTYPE; v_have boolean;
 v_plat boolean; v_roof boolean; v_serve boolean; v_ctl integer; v_stays integer; v_stay uuid;
 v_entitled boolean; v_placement boolean; v_custody boolean; v_stock boolean; v_verified boolean;
BEGIN
 v_wf:=p_tenant IS NOT NULL AND p_store IS NOT NULL AND p_instance IS NOT NULL AND p_grant IS NOT NULL
  AND p_vin IS NOT NULL AND p_vin~'^[A-HJ-NPR-Z0-9]{17}$'
  AND p_app='autofilm' AND p_channel='customer-room'
  AND p_profile IN ('cr-desktop-wide','cr-desktop','cr-tablet','cr-mobile','cr-showroom');
 IF v_wf IS NOT TRUE THEN
  RETURN QUERY SELECT false,false,false,false,false,false,NULL::text,NULL::text,NULL::uuid,v_cap;
  RETURN;
 END IF;

 SELECT count(*),count(*) FILTER (WHERE e.status='active' AND (e.expires_at IS NULL OR e.expires_at>v_now))
  INTO v_ent,v_ent_ok FROM public.app_entitlements e WHERE e.tenant_id=p_tenant AND e.app_slug=p_app;
 SELECT count(*),max(m.revision) INTO v_map,v_map_rev FROM public.mp_autofilm_rooftop_stores m
  WHERE m.tenant_id=p_tenant AND m.store_id=p_store AND m.enabled;
 v_entitled:=v_ent=1 AND v_ent_ok=1 AND (p_app='autolabels' OR v_map=1);

 SELECT * INTO gr FROM public.mp_artwork_placement_grants g WHERE g.id=p_grant;
 v_have:=FOUND AND gr.tenant_id=p_tenant AND gr.store_id=p_store AND gr.app=p_app AND gr.channel=p_channel;
 SELECT c.enabled AND c.delivery INTO v_plat FROM public.mp_media_platform_control c WHERE c.singleton;
 SELECT r.enabled AND CASE p_channel WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room ELSE false END
  INTO v_roof FROM public.mp_media_rooftop_control r WHERE r.tenant_id=p_tenant AND r.store_id=p_store;
 SELECT NOT s.serving_paused,1 INTO v_serve,v_ctl FROM public.mp_snapshot_controls s WHERE s.id;
 v_placement:=v_have AND gr.status='active' AND gr.expires_at>v_now AND coalesce(v_plat,false) AND coalesce(v_roof,false) AND coalesce(v_serve,false)
  AND public.mp_customer_room_granted(p_tenant,p_store)
  AND EXISTS(SELECT 1 FROM public.mp_customer_room_settings d JOIN public.mp_cr_native_composition_review r
    ON r.composition_code=d.composition AND r.profile=p_profile AND r.status='approved'
    WHERE d.tenant_id=p_tenant AND d.store_id=p_store AND d.imagery='artwork'
    AND NOT public.mp_generation_digest_excluded(r.composition_sha)
    AND NOT public.mp_generation_digest_excluded(r.review_evidence_sha));

 SELECT count(*) INTO v_stays FROM public.mp_inventory_stays s
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.closed_at IS NULL;
 SELECT s.id INTO v_stay FROM public.mp_inventory_stays s
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.closed_at IS NULL AND s.instance_id=p_instance;
 v_custody:=v_stays=1 AND v_stay IS NOT NULL AND EXISTS(SELECT 1 FROM public.vehicle_instances vi
  WHERE vi.id=p_instance AND vi.tenant_id=p_tenant AND vi.vin=p_vin AND vi.status='active');
 v_stock:=EXISTS(SELECT 1 FROM public.mp_inventory_stays s
  JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
  JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
  WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.vin=p_vin AND s.instance_id=p_instance AND s.closed_at IS NULL
  AND i.presence='present' AND vi.status='active' AND vi.custody_state='in_stock' AND i.condition='new');

 v_verified:=v_ent<=1 AND v_map<=1 AND v_stays<=1 AND v_plat IS NOT NULL AND v_ctl IS NOT NULL;
 RETURN QUERY SELECT v_verified,
  v_verified AND v_entitled AND v_placement AND v_custody AND v_stock,
  v_entitled,v_placement,v_custody,v_stock,
  CASE WHEN v_have THEN gr.revision::text END,
  CASE WHEN p_app='autolabels' THEN 'not-applicable' WHEN v_map=1 THEN v_map_rev::text END,
  v_stay,
  CASE WHEN v_have THEN least(gr.expires_at,v_cap) ELSE v_cap END;
END $$;
REVOKE ALL ON FUNCTION public.mp_cr_native_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.mp_cr_native_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid) TO service_role;
COMMIT;

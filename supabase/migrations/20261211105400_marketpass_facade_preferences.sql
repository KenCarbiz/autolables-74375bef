-- Dealer preference extension only. No artwork approval, generation, delivery,
-- renderer selection, camera override or production switch is introduced.
-- The existing permission checks, audit, locks and revision remain authoritative.
BEGIN;
ALTER TABLE public.mp_dealer_studio_settings
 ADD COLUMN IF NOT EXISTS marketpass_facade text NOT NULL DEFAULT 'default' CHECK (marketpass_facade IN ('default','straight-on','angled')),
 ADD COLUMN IF NOT EXISTS retail_facade text NOT NULL DEFAULT 'default' CHECK (retail_facade IN ('default','straight-on','angled'));

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_limits(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; y public.mp_media_platform_policy%ROWTYPE; v public.mp_media_rooftop_privilege%ROWTYPE;
 r public.mp_media_rooftop_control%ROWTYPE; d public.dealer_stores%ROWTYPE; c public.mp_rooftop_climate%ROWTYPE;
 have_r boolean; have_v boolean; have_c boolean; ent boolean; base boolean; seasonal boolean; restr jsonb:='[]'::jsonb;
 used text[]; cpo text[]; seasons text[];
BEGIN
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT * INTO y FROM public.mp_media_platform_policy WHERE singleton;
 SELECT * INTO d FROM public.dealer_stores x WHERE x.id=p_store AND x.tenant_id=p_tenant;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO v FROM public.mp_media_rooftop_privilege x WHERE x.tenant_id=p_tenant AND x.store_id=p_store; have_v:=FOUND;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=p_tenant AND x.store_id=p_store; have_r:=FOUND;
 SELECT * INTO c FROM public.mp_rooftop_climate x WHERE x.store_id=p_store AND x.tenant_id=p_tenant; have_c:=FOUND;
 ent:=(SELECT count(*)=1 AND bool_and(e.status='active' AND (e.expires_at IS NULL OR e.expires_at>statement_timestamp()))
  FROM public.app_entitlements e WHERE e.tenant_id=p_tenant AND e.app_slug='autolabels');
 IF d.status<>'active' THEN restr:=restr||jsonb_build_object('code','store-inactive','message','This rooftop is inactive.'); END IF;
 IF d.subscription_status<>'subscribed' OR ent IS NOT TRUE THEN restr:=restr||jsonb_build_object('code','subscription','message','This rooftop has no active AutoLabels subscription.'); END IF;
 IF y.emergency_shutdown THEN restr:=restr||jsonb_build_object('code','emergency-shutdown','message','The Super Admin has engaged an emergency shutdown of MarketPASS imagery.');
 ELSIF NOT g.enabled THEN restr:=restr||jsonb_build_object('code','platform-off','message','MarketPASS imagery is turned off for the whole platform by the Super Admin.'); END IF;
 IF NOT have_v OR v.status<>'granted' THEN restr:=restr||jsonb_build_object('code','privilege','message',CASE coalesce(v.status,'none')
   WHEN 'suspended' THEN 'The Super Admin has suspended imagery for this rooftop.' WHEN 'revoked' THEN 'The Super Admin has revoked imagery for this rooftop.'
   ELSE 'The Super Admin has not granted imagery to this rooftop.' END);
 ELSIF NOT have_r OR NOT r.enabled THEN restr:=restr||jsonb_build_object('code','rooftop-off','message','The Super Admin has turned imagery off for this rooftop.'); END IF;
 IF NOT g.delivery THEN restr:=restr||jsonb_build_object('code','delivery-closed','message','Customer delivery is closed in this build. Saved choices take effect only when delivery is authorized.'); END IF;
 base:=d.status='active' AND d.subscription_status='subscribed' AND ent IS TRUE AND g.enabled AND NOT y.emergency_shutdown
  AND have_v AND v.status='granted' AND have_r AND r.enabled;
 used:=ARRAY['original']||CASE WHEN base AND y.condition_used AND r.used_enhancement THEN ARRAY['actual-enhanced'] ELSE ARRAY[]::text[] END
  ||CASE WHEN base AND y.condition_used AND r.representative_used THEN ARRAY['representative'] ELSE ARRAY[]::text[] END
  ||CASE WHEN base AND y.condition_used AND (r.used_enhancement OR r.representative_used) THEN ARRAY['intelligent'] ELSE ARRAY[]::text[] END;
 cpo:=ARRAY['original']||CASE WHEN base AND y.condition_cpo AND r.cpo THEN array_remove(used,'original') ELSE ARRAY[]::text[] END;
 seasonal:=base AND g.preparation AND r.preparation AND r.geographic AND r.seasonal AND have_c AND c.region<>'unknown';
 SELECT coalesce(array_agg(DISTINCT b.season ORDER BY b.season),ARRAY[]::text[]) INTO seasons
 FROM public.mp_background_masters b
 CROSS JOIN LATERAL public.mp_artwork_approval_state(b.tenant_id,'background',b.id,b.object_sha) s
 WHERE seasonal AND b.tenant_id=p_tenant AND b.family='signature-v1' AND b.season IN ('spring','summer','fall','winter') AND s.state='approved'
  AND (b.season<>'winter' OR c.region IN ('northeast','midwest','great-plains','mountain'));
 RETURN jsonb_build_object(
  'base',base,'restrictions',restr,
  'families',jsonb_build_object('cinematic',base AND v.cinematic,'retailInventory',base AND v.retail_inventory),
  'channels',to_jsonb(public.mp_rooftop_allowed_channels(p_tenant,p_store)),
  'facades',jsonb_build_object(
   'marketpass',to_jsonb(ARRAY['default']||CASE WHEN base AND v.cinematic AND 'marketpass'=ANY(public.mp_rooftop_allowed_channels(p_tenant,p_store)) THEN ARRAY['straight-on','angled'] ELSE ARRAY[]::text[] END),
   'retailInventory',to_jsonb(ARRAY['default']||CASE WHEN base AND v.retail_inventory AND public.mp_rooftop_allowed_channels(p_tenant,p_store)&&ARRAY['autolabels-inventory','autofilm-inventory','my-domain-inventory','website-vdp','website-srp','inventory-feed'] THEN ARRAY['straight-on','angled'] ELSE ARRAY[]::text[] END)),
  'newModes',to_jsonb(ARRAY['original']||CASE WHEN base AND y.condition_new AND (v.cinematic OR v.retail_inventory) THEN ARRAY['factory'] ELSE ARRAY[]::text[] END),
  'usedModes',to_jsonb(used),'cpoModes',to_jsonb(cpo),
  'seasonSelections',to_jsonb(ARRAY['year-round']||CASE WHEN seasonal THEN ARRAY['default','manual'] ELSE ARRAY[]::text[] END),
  'manualSeasons',to_jsonb(seasons),
  'signage',to_jsonb(ARRAY['none']||CASE WHEN base AND v.cinematic THEN ARRAY['dealer-name','dealer-logo'] ELSE ARRAY[]::text[] END),
  'showroomUltrawide',base AND v.cinematic,
  'vinOverrides',base,
  'climate',CASE WHEN have_c THEN jsonb_build_object('verified',true,'region',c.region,'timezone',c.timezone,'stateCode',c.state_code,
    'season',public.mp_climate_season(c.region,c.timezone,statement_timestamp()),'revision',c.revision::text,'verifiedAt',c.verified_at)
   ELSE jsonb_build_object('verified',false,'region',NULL,'timezone',NULL,'stateCode',NULL,'season','neutral','revision',NULL,'verifiedAt',NULL) END,
  'revisions',jsonb_build_object('platform',g.revision::text,'policy',y.revision::text,'rooftop',CASE WHEN have_r THEN r.revision::text END,
    'privilege',CASE WHEN have_v THEN v.revision::text END));
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_document(p_tenant uuid,p_store uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p.tenant_id IS NULL THEN NULL ELSE jsonb_build_object(
  'newMode',p.new_mode,'usedMode',p.used_mode,'cpoMode',p.cpo_mode,
  'channels',to_jsonb(coalesce(x.channels,p.channels)),
  'families',jsonb_build_object('cinematic',coalesce(x.cinematic,false),'retailInventory',coalesce(x.retail_inventory,false)),
  'season',jsonb_build_object('selection',coalesce(x.season_selection,CASE WHEN p.season_mode='automatic' THEN 'default' ELSE 'year-round' END),'manualSeason',x.manual_season),
  'branding',jsonb_build_object('signage',coalesce(x.signage,'none'),'showroomUltrawide',coalesce(x.showroom_ultrawide,false)),
  'facades',jsonb_build_object('marketpass',coalesce(x.marketpass_facade,'default'),'retailInventory',coalesce(x.retail_facade,'default')),
  'vinOverrides',coalesce(x.vin_overrides,'[]'::jsonb)) END
 FROM (SELECT 1) one
 LEFT JOIN public.mp_dealer_media_preferences p ON p.tenant_id=p_tenant AND p.store_id=p_store
 LEFT JOIN public.mp_dealer_studio_settings x ON x.tenant_id=p_tenant AND x.store_id=p_store
$$;

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_default_document() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT '{"newMode":"original","usedMode":"original","cpoMode":"original","channels":[],"families":{"cinematic":false,"retailInventory":false},
  "season":{"selection":"year-round","manualSeason":null},"branding":{"signage":"none","showroomUltrawide":false},"facades":{"marketpass":"default","retailInventory":"default"},"vinOverrides":[]}'::jsonb $$;


CREATE OR REPLACE FUNCTION public.mp_dealer_image_studio_save(p_store uuid,p_expected bigint,p_document jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); v_reason text:=public.mp_admin_check_reason(p_reason); a record; lim jsonb; doc jsonb:=p_document;
 g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE; o public.mp_dealer_media_preferences%ROWTYPE;
 n public.mp_dealer_media_preferences%ROWTYPE; have boolean; ch text[]; core_ch text[]; o_doc jsonb; e jsonb; k text; seen text[]:=ARRAY[]::text[];
 fam_c boolean; fam_r boolean; sel text; ms text; legacy_facades boolean;
BEGIN
 SELECT * INTO a FROM public.mp_dealer_studio_access(p_store);
 IF a.tenant_id IS NULL OR a.access IS DISTINCT FROM 'edit' THEN RAISE EXCEPTION 'not authorized: only a dealer administrator of this rooftop can save' USING ERRCODE='42501'; END IF;
 IF p_expected IS NULL OR p_expected<0 THEN PERFORM public.mp_dealer_studio_invalid('expectedRevision'); END IF;
 -- Shape: exactly the known keys, nothing else (no paid, budget or control field exists).
 IF doc IS NULL OR jsonb_typeof(doc)<>'object' THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 legacy_facades:=NOT (doc ? 'facades');
 IF legacy_facades THEN doc:=doc||'{"facades":{"marketpass":"default","retailInventory":"default"}}'::jsonb; END IF;
 SELECT k2 INTO k FROM jsonb_object_keys(doc) k2 WHERE k2 NOT IN ('newMode','usedMode','cpoMode','channels','families','season','branding','vinOverrides','facades') LIMIT 1;
 IF k IS NOT NULL THEN RAISE EXCEPTION 'unknown field: %',k USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(doc))<>9 THEN PERFORM public.mp_dealer_studio_invalid('document'); END IF;
 IF jsonb_typeof(doc->'channels')<>'array' OR EXISTS(SELECT 1 FROM jsonb_array_elements(doc->'channels') x WHERE jsonb_typeof(x)<>'string') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;
 IF jsonb_typeof(doc->'families')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'families') x)<>ARRAY['cinematic','retailInventory']
  OR jsonb_typeof(doc#>'{families,cinematic}')<>'boolean' OR jsonb_typeof(doc#>'{families,retailInventory}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('families'); END IF;
 IF jsonb_typeof(doc->'season')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'season') x)<>ARRAY['manualSeason','selection']
  OR NOT (doc#>>'{season,selection}' IN ('year-round','default','manual'))
  OR NOT (jsonb_typeof(doc#>'{season,manualSeason}')='null' OR doc#>>'{season,manualSeason}' IN ('spring','summer','fall','winter'))
  OR ((doc#>>'{season,selection}')='manual')<>(jsonb_typeof(doc#>'{season,manualSeason}')='string') THEN PERFORM public.mp_dealer_studio_invalid('season'); END IF;
 IF jsonb_typeof(doc->'branding')<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'branding') x)<>ARRAY['showroomUltrawide','signage']
  OR NOT (doc#>>'{branding,signage}' IN ('none','dealer-name','dealer-logo')) OR jsonb_typeof(doc#>'{branding,showroomUltrawide}')<>'boolean' THEN PERFORM public.mp_dealer_studio_invalid('branding'); END IF;
 IF jsonb_typeof(doc->'facades') IS DISTINCT FROM 'object' THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(doc->'facades') x) IS DISTINCT FROM ARRAY['marketpass','retailInventory']
  OR (doc#>>'{facades,marketpass}' IN ('default','straight-on','angled')) IS NOT TRUE
  OR (doc#>>'{facades,retailInventory}' IN ('default','straight-on','angled')) IS NOT TRUE THEN PERFORM public.mp_dealer_studio_invalid('facades'); END IF;
 IF NOT (doc->>'newMode' IN ('original','factory')) THEN PERFORM public.mp_dealer_studio_invalid('newMode'); END IF;
 IF NOT (doc->>'usedMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('usedMode'); END IF;
 IF NOT (doc->>'cpoMode' IN ('original','actual-enhanced','representative','intelligent')) THEN PERFORM public.mp_dealer_studio_invalid('cpoMode'); END IF;
 IF jsonb_typeof(doc->'vinOverrides')<>'array' OR jsonb_array_length(doc->'vinOverrides')>500 THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides'); END IF;
 SELECT coalesce(array_agg(DISTINCT x ORDER BY x),ARRAY[]::text[]) INTO ch FROM jsonb_array_elements_text(doc->'channels') x;
 IF cardinality(ch)<>jsonb_array_length(doc->'channels') THEN PERFORM public.mp_dealer_studio_invalid('channels'); END IF;

 -- Lock order: policy, platform, store, privilege, rooftop, preferences.
 PERFORM 1 FROM public.mp_media_platform_policy WHERE singleton FOR SHARE;
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton FOR SHARE;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=a.tenant_id FOR SHARE;
 PERFORM 1 FROM public.mp_media_rooftop_privilege v WHERE v.tenant_id=a.tenant_id AND v.store_id=p_store FOR SHARE;
 SELECT * INTO r FROM public.mp_media_rooftop_control x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR SHARE;
 SELECT * INTO o FROM public.mp_dealer_media_preferences x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store FOR UPDATE;
 have:=FOUND;
 IF (have AND o.revision<>p_expected) OR (NOT have AND p_expected<>0) THEN
  RAISE EXCEPTION 'stale revision: these settings were saved elsewhere' USING ERRCODE='40001';
 END IF;

 -- A legacy client cannot silently erase a selected facade.
 IF legacy_facades AND EXISTS(SELECT 1 FROM public.mp_dealer_studio_settings x WHERE x.tenant_id=a.tenant_id AND x.store_id=p_store AND (x.marketpass_facade<>'default' OR x.retail_facade<>'default')) THEN
  RAISE EXCEPTION 'stale document: reload Image Studio before changing these preferences' USING ERRCODE='40001';
 END IF;
 lim:=public.mp_dealer_studio_limits(a.tenant_id,p_store);
 IF ((lim#>'{facades,marketpass}') ? (doc#>>'{facades,marketpass}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.marketpass','MarketPASS background selection is not granted for this rooftop.');
 END IF;
 IF ((lim#>'{facades,retailInventory}') ? (doc#>>'{facades,retailInventory}')) IS NOT TRUE THEN
  PERFORM public.mp_dealer_studio_refuse('facades.retailInventory','Retail background selection is not granted for this rooftop.');
 END IF;
 fam_c:=(doc#>>'{families,cinematic}')::boolean; fam_r:=(doc#>>'{families,retailInventory}')::boolean;
 IF fam_c AND NOT (lim#>>'{families,cinematic}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.cinematic','The cinematic family is not enabled for this rooftop by the Super Admin.'); END IF;
 IF fam_r AND NOT (lim#>>'{families,retailInventory}')::boolean THEN PERFORM public.mp_dealer_studio_refuse('families.retailInventory','Retail inventory photography is not enabled for this rooftop by the Super Admin.'); END IF;
 IF NOT (lim->'newModes') ? (doc->>'newMode') THEN PERFORM public.mp_dealer_studio_refuse('newMode','This new-vehicle mode is not granted.'); END IF;
 IF NOT (lim->'usedModes') ? (doc->>'usedMode') THEN PERFORM public.mp_dealer_studio_refuse('usedMode','This pre-owned mode is not granted.'); END IF;
 IF NOT (lim->'cpoModes') ? (doc->>'cpoMode') THEN PERFORM public.mp_dealer_studio_refuse('cpoMode','This certified pre-owned mode is not granted.'); END IF;
 SELECT x INTO k FROM unnest(ch) x WHERE NOT (lim->'channels') ? x
  OR NOT EXISTS(SELECT 1 FROM public.mp_image_family_channels f WHERE f.channel=x AND ((f.family='cinematic' AND fam_c) OR (f.family='retail-inventory' AND fam_r))) LIMIT 1;
 IF k IS NOT NULL THEN PERFORM public.mp_dealer_studio_refuse('channels','Channel '||k||' is not authorized for this rooftop, or its image family is off.'); END IF;
 sel:=doc#>>'{season,selection}'; ms:=doc#>>'{season,manualSeason}';
 IF NOT (lim->'seasonSelections') ? sel THEN PERFORM public.mp_dealer_studio_refuse('season.selection','Seasonal scenery is not granted, or this rooftop has no verified climate.'); END IF;
 IF sel='manual' AND NOT (lim->'manualSeasons') ? ms THEN PERFORM public.mp_dealer_studio_refuse('season.manualSeason','No approved '||ms||' variant is available for this rooftop''s verified region.'); END IF;
 IF NOT (lim->'signage') ? (doc#>>'{branding,signage}') OR ((doc#>>'{branding,showroomUltrawide}')::boolean AND NOT (lim->>'showroomUltrawide')::boolean) THEN
  PERFORM public.mp_dealer_studio_refuse('branding','Showroom signage needs the cinematic family enabled for this rooftop.');
 END IF;
 IF jsonb_array_length(doc->'vinOverrides')>0 AND NOT (lim->>'vinOverrides')::boolean THEN
  PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN overrides are not available while this rooftop is restricted.');
 END IF;
 FOR e IN SELECT x FROM jsonb_array_elements(doc->'vinOverrides') x LOOP
  IF jsonb_typeof(e)<>'object' OR (SELECT array_agg(x ORDER BY x) FROM jsonb_object_keys(e) x)<>ARRAY['channel','choice','renditionId','stayId','vin']
   OR e->>'stayId' IS NULL OR e->>'stayId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR e->>'vin' IS NULL OR e->>'vin'!~'^[A-HJ-NPR-Z0-9]{17}$' OR NOT (e->>'choice' IN ('original','artwork'))
   OR ((e->>'choice')='original')<>(jsonb_typeof(e->'renditionId')='null')
   OR (jsonb_typeof(e->'renditionId')='string' AND e->>'renditionId'!~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
   PERFORM public.mp_dealer_studio_invalid('vinOverrides');
  END IF;
  IF (e->>'stayId')||'|'||(e->>'channel')=ANY(seen) THEN PERFORM public.mp_dealer_studio_invalid('vinOverrides (duplicate vehicle and channel)'); END IF;
  seen:=seen||((e->>'stayId')||'|'||(e->>'channel'));
  IF NOT EXISTS(SELECT 1 FROM public.mp_inventory_stays s JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
    WHERE s.id=(e->>'stayId')::uuid AND s.tenant_id=a.tenant_id AND s.store_id=p_store AND s.vin=e->>'vin' AND s.closed_at IS NULL AND i.presence='present') THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','VIN '||(e->>'vin')||' is not in this rooftop''s current inventory.');
  END IF;
  IF NOT (lim->'channels') ? (e->>'channel') THEN PERFORM public.mp_dealer_studio_refuse('vinOverrides','Channel '||(e->>'channel')||' is not authorized for this rooftop.'); END IF;
  IF e->>'choice'='artwork' AND NOT EXISTS(
    SELECT 1 FROM public.mp_media_renditions rr
    CROSS JOIN LATERAL public.mp_artwork_approval_state(rr.tenant_id,'rendition',rr.id,rr.object_sha) st
    WHERE rr.id=(e->>'renditionId')::uuid AND rr.tenant_id=a.tenant_id AND rr.store_id=p_store AND rr.stay_id=(e->>'stayId')::uuid
     AND rr.vin=e->>'vin' AND rr.channel=e->>'channel' AND st.state='approved'
     AND public.mp_rendition_approvals_current(rr.tenant_id,rr.id,st.policy_revision)) THEN
   PERFORM public.mp_dealer_studio_refuse('vinOverrides','Only already-approved artwork composed for this exact vehicle and channel can be chosen.');
  END IF;
 END LOOP;
 IF r.tenant_id IS NULL THEN PERFORM public.mp_dealer_studio_refuse('rooftop','The Super Admin has not set up imagery for this rooftop.'); END IF;

 core_ch:=ARRAY(SELECT x FROM unnest(ch) x WHERE x IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory') ORDER BY x);
 o_doc:=public.mp_dealer_studio_document(a.tenant_id,p_store);
 IF have AND o_doc IS NOT NULL AND o.platform_revision=g.revision AND o.rooftop_revision=r.revision
  AND o_doc=(doc||jsonb_build_object('channels',to_jsonb(ch))) THEN
  RETURN jsonb_build_object('changed',false,'revision',o.revision::text);
 END IF;
 IF NOT have THEN
  INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,platform_revision,rooftop_revision)
  VALUES(a.tenant_id,p_store,g.revision,r.revision) RETURNING * INTO o;
 END IF;
 UPDATE public.mp_dealer_media_preferences SET revision=o.revision+1,platform_revision=g.revision,rooftop_revision=r.revision,
  new_mode=doc->>'newMode',used_mode=doc->>'usedMode',cpo_mode=doc->>'cpoMode',
  season_mode=CASE WHEN sel='default' THEN 'automatic' ELSE 'year-round' END,channels=core_ch
 WHERE tenant_id=a.tenant_id AND store_id=p_store RETURNING * INTO n;
 INSERT INTO public.mp_dealer_media_preference_audit(tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,to_jsonb(o),to_jsonb(n));
 INSERT INTO public.mp_dealer_studio_settings AS x(tenant_id,store_id,preference_revision,channels,cinematic,retail_inventory,season_selection,manual_season,signage,showroom_ultrawide,vin_overrides,marketpass_facade,retail_facade)
 VALUES(a.tenant_id,p_store,n.revision,ch,fam_c,fam_r,sel,ms,doc#>>'{branding,signage}',(doc#>>'{branding,showroomUltrawide}')::boolean,doc->'vinOverrides',doc#>>'{facades,marketpass}',doc#>>'{facades,retailInventory}')
 ON CONFLICT (tenant_id,store_id) DO UPDATE SET preference_revision=EXCLUDED.preference_revision,channels=EXCLUDED.channels,cinematic=EXCLUDED.cinematic,
  retail_inventory=EXCLUDED.retail_inventory,season_selection=EXCLUDED.season_selection,manual_season=EXCLUDED.manual_season,signage=EXCLUDED.signage,
  showroom_ultrawide=EXCLUDED.showroom_ultrawide,vin_overrides=EXCLUDED.vin_overrides,
  marketpass_facade=EXCLUDED.marketpass_facade,retail_facade=EXCLUDED.retail_facade;
 INSERT INTO public.mp_dealer_studio_history(tenant_id,store_id,revision,actor_id,reason,document,platform_revision,rooftop_revision)
 VALUES(a.tenant_id,p_store,n.revision,v_actor,v_reason,public.mp_dealer_studio_document(a.tenant_id,p_store),g.revision,r.revision);
 RETURN jsonb_build_object('changed',true,'revision',n.revision::text);
END $$;


COMMIT;
NOTIFY pgrst, 'reload schema';

-- Dealer Image Studio persistence (20261211105300): dealer administrators save,
-- other members read; expected-revision concurrency; every field validated
-- against the current Super Admin limits, subscription and family enablement;
-- append-only history; manual seasons only among approved variants allowed for
-- the verified region (Florida never snow); VIN overrides only for open stays
-- and already-approved exact-match artwork; suspension and cross-rooftop effects.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.doc(p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.mp_dealer_studio_default_document()||p_patch $$;
CREATE FUNCTION pg_temp.save(p_store uuid,p_expected bigint,p_doc jsonb) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''t'')',p_store,p_expected,p_doc) $$;
DO $$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid();
 outsider uuid:=gen_random_uuid(); r jsonb; s jsonb; g bigint; rv bigint; good jsonb; n bigint;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'manager',now()),(w.tenant,sales,'sales',now()),(w2.tenant,outsider,'owner',now());

 -- Super Admin setup through the audited RPCs: Tampa, Florida; cinematic only.
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_platform_policy(0,'{"channels":["marketpass","customer-room","website-vdp"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}','policy');
 PERFORM public.mp_set_rooftop_climate(w.tenant,w.store,0,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals',1,'verified');
 PERFORM public.mp_admin_set_rooftop_privilege(w.tenant,w.store,0,'grant','pilot');
 PERFORM public.mp_admin_set_rooftop_families(w.tenant,w.store,1,true,false,'cinematic only');
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"geographic":true,"seasonal":true,"marketpass":true,"used_enhancement":true,"cpo":true}'),'pilot grants');
 PERFORM pg_temp.bg(w.tenant,'signature-v1','summer',repeat('c1',32));
 PERFORM pg_temp.bg(w.tenant,'signature-v1','winter',repeat('c2',32));
 -- The world's preference row is stale against the controls just written; re-align it the way 116900 would.
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g.revision,rooftop_revision=r2.revision
  FROM public.mp_media_platform_control g, public.mp_media_rooftop_control r2 WHERE g.singleton AND r2.tenant_id=w.tenant AND r2.store_id=w.store AND p.tenant_id=w.tenant AND p.store_id=w.store;

 -- Access.
 PERFORM pg_temp.act(outsider::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',w.store),'42501'),'a member of another dealership cannot read this rooftop');
 PERFORM pg_temp.act(sales::text);
 r:=public.mp_dealer_image_studio(w.store);
 PERFORM pg_temp.ok(NOT (r->>'canEdit')::boolean AND r->>'role'='sales' AND r->>'revision'='3','a non-administrator member reads the studio read-only');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc()),'42501','dealer administrator'),'a non-administrator member cannot save');
 PERFORM pg_temp.act(mgr::text);
 r:=public.mp_dealer_image_studio(w.store);
 PERFORM pg_temp.ok((r->>'canEdit')::boolean AND (r#>>'{limits,climate,verified}')::boolean AND r#>>'{limits,climate,region}'='florida-subtropical'
  AND r#>'{limits,manualSeasons}'='["summer"]'::jsonb AND r#>'{limits,channels}'='["marketpass"]'::jsonb,
  'a dealer administrator edits; limits come from the server (Florida: summer is approved, winter never offered)');
 PERFORM pg_temp.ok(jsonb_array_length(r->'inventory')=1 AND jsonb_array_length(r#>'{inventory,0,artwork}')=1,'the current inventory and its approved exact-match artwork are listed');

 -- Design freeze (20261211105500): MarketPASS keeps the angled background only.
 PERFORM pg_temp.ok(r#>'{limits,facades,marketpass}'='["default","angled"]'::jsonb
  AND r#>'{limits,facades,retailInventory}'='["default"]'::jsonb,'the rooftop receives the angled MarketPASS background but no unauthorized retail choice');
 PERFORM pg_temp.ok(r#>'{limits,compositions,marketpass}'='["default","MP-01","MP-02","MP-03","MP-04"]'::jsonb
  AND r#>'{limits,compositions,retailInventory}'='["default"]'::jsonb AND jsonb_array_length(r#>'{limits,compositionCatalog}')=8,
  'all four approved MarketPASS compositions are offered; no retail composition without the retail family');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"facades":{"marketpass":"straight-on","retailInventory":"default"}}')),'42501','facades.marketpass'),
  'a straight-on MarketPASS background is outside the approved set and refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"compositions":{"marketpass":"MP-09","retailInventory":"default"}}')),'22023','compositions.marketpass')
  AND pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"compositions":{"marketpass":"RI-01","retailInventory":"default"}}')),'22023','compositions.marketpass')
  AND pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"compositions":{"marketpass":"default"}}')),'22023','compositions'),
  'an unknown, cross-family or incomplete composition choice is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"compositions":{"marketpass":"default","retailInventory":"RI-02"}}')),'42501','compositions.retailInventory'),
  'a retail composition cannot widen the family or channel grant');

 -- Refusals against the limits.
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"facades":{"marketpass":"tilted","retailInventory":"default"}}')),'22023','facades'),'unrecognized facade is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"facades":{"marketpass":"default","retailInventory":"angled"}}')),'42501','facades.retailInventory'),'a facade preference cannot widen a family or channel grant');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"paidGeneration":true}')),'22023','unknown field'),'a dealer cannot enable paid generation: there is no such field and it is refused');
 PERFORM pg_temp.ok((SELECT NOT paid_generation FROM public.mp_media_platform_control WHERE singleton) AND (SELECT NOT paid_generation FROM public.mp_media_rooftop_control WHERE store_id=w.store),
  'paid generation stays off everywhere');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["customer-room"]}')),'42501','channels'),
  'a dealer cannot choose a channel the Super Admin did not grant to the rooftop');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":true}}')),'42501','retailInventory'),
  'a dealer cannot enable a family the Super Admin did not enable');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"channels":["marketpass"]}')),'42501','channels'),'a channel needs its family on in the document');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"season":{"selection":"manual","manualSeason":"winter"}}')),'42501','manualSeason'),
  'Florida never gets snow: a manual winter is refused even with an approved winter variant');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc('{"usedMode":"representative"}')),'42501','usedMode'),'a used mode the rooftop was not granted is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc(jsonb_build_object('families','{"cinematic":true,"retailInventory":false}'::jsonb,'channels','["marketpass"]'::jsonb,
   'vinOverrides',jsonb_build_array(jsonb_build_object('stayId',gen_random_uuid(),'vin','1HGCM82633A004352','channel','marketpass','choice','original','renditionId',NULL))))),'42501','current inventory'),
  'a VIN override for a vehicle that is not in current inventory is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,pg_temp.doc(jsonb_build_object('families','{"cinematic":true,"retailInventory":false}'::jsonb,'channels','["marketpass"]'::jsonb,
   'vinOverrides',jsonb_build_array(jsonb_build_object('stayId',w2.stay,'vin','1HGCM82633A004352','channel','marketpass','choice','artwork','renditionId',w2.rendition))))),'42501','current inventory'),
  'cross-rooftop isolation: another dealership''s vehicle and artwork cannot be chosen');

 -- A valid save, then stale.
 good:=pg_temp.doc(jsonb_build_object('newMode','factory','usedMode','actual-enhanced','families','{"cinematic":true,"retailInventory":false}'::jsonb,
  'channels','["marketpass"]'::jsonb,'season','{"selection":"manual","manualSeason":"summer"}'::jsonb,'branding','{"signage":"dealer-name","showroomUltrawide":true}'::jsonb,
  'facades','{"marketpass":"angled","retailInventory":"default"}'::jsonb,'compositions','{"marketpass":"MP-02","retailInventory":"default"}'::jsonb,
  'vinOverrides',jsonb_build_array(jsonb_build_object('stayId',w.stay,'vin','1HGCM82633A004352','channel','marketpass','choice','artwork','renditionId',w.rendition))));
 n:=(SELECT count(*) FROM public.mp_dealer_media_preference_audit WHERE store_id=w.store);
 s:=public.mp_dealer_image_studio_save(w.store,3,good,'studio launch');
 PERFORM pg_temp.ok(s->>'revision'='4' AND (s->>'changed')::boolean,'a valid document saves at the next revision');
 r:=public.mp_dealer_image_studio(w.store);
 PERFORM pg_temp.ok(r->'document'=good AND r->>'revision'='4' AND (r->>'current')::boolean,'the saved document reads back exactly, current against the controls');
 PERFORM pg_temp.ok((SELECT new_mode='factory' AND used_mode='actual-enhanced' AND season_mode='year-round' AND channels=ARRAY['marketpass'] FROM public.mp_dealer_media_preferences WHERE store_id=w.store),
  'the core preference row the runtime reads is written in the same transaction');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_dealer_media_preference_audit WHERE store_id=w.store)=n+1 AND jsonb_array_length(public.mp_dealer_image_studio_history(w.store))=1
  AND public.mp_dealer_image_studio_history(w.store)->0->>'reason'='studio launch','the save is audited and appended to the history');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,3,good),'40001','stale'),'a save from an older revision is refused as stale');
 PERFORM pg_temp.ok(NOT (public.mp_dealer_image_studio_save(w.store,4,good,'again')->>'changed')::boolean,'saving an unchanged document is a no-op');
 PERFORM pg_temp.ok((SELECT marketpass_facade='angled' AND retail_facade='default' AND marketpass_composition='MP-02' AND retail_composition IS NULL FROM public.mp_dealer_studio_settings WHERE store_id=w.store),
  'independent facade and composition preferences persist on this rooftop');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,4,good||'{"facades":{"marketpass":"straight-on","retailInventory":"default"}}'),'22023','conflicts with composition'),
  'a facade that contradicts the chosen composition is refused');
 PERFORM pg_temp.ok(NOT (public.mp_dealer_image_studio_save(w.store,4,good||'{"facades":{"marketpass":"default","retailInventory":"default"}}','t')->>'changed')::boolean,
  'a default facade takes the composition''s building angle (no change)');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,4,good-'compositions'),'40001','stale document'),'an older client cannot erase a saved composition');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,4,good-'facades'),'40001','stale document'),'an older client cannot erase a saved facade');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_dealer_studio_history SET reason=''x''','42501'),'the history is append-only');
 s:=public.mp_dealer_image_studio_save(w.store,4,pg_temp.doc(),'restore original photography');
 PERFORM pg_temp.ok(s->>'revision'='5' AND (SELECT new_mode='original' AND used_mode='original' AND channels='{}' FROM public.mp_dealer_media_preferences WHERE store_id=w.store),
  'restore original photography is a saved document like any other');
 PERFORM pg_temp.ok(public.mp_dealer_image_studio(w.store)#>'{document,facades}'='{"marketpass":"default","retailInventory":"default"}'::jsonb,
  'restore original clears both facade preferences');
 PERFORM pg_temp.ok(public.mp_dealer_image_studio(w.store)#>'{document,compositions}'='{"marketpass":"default","retailInventory":"default"}'::jsonb,
  'restore original clears both composition preferences');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_rooftop_privilege(%L,%L,2,''suspend'',''t'')',w.tenant,w.store),'42501'),'a dealer administrator cannot change Super Admin privileges');

 -- Suspension effect.
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_rooftop_privilege(w.tenant,w.store,2,'suspend','compliance hold');
 PERFORM pg_temp.act(mgr::text);
 r:=public.mp_dealer_image_studio(w.store);
 PERFORM pg_temp.ok(NOT (r#>>'{limits,base}')::boolean AND EXISTS(SELECT 1 FROM jsonb_array_elements(r#>'{limits,restrictions}') x WHERE x->>'code'='privilege')
  AND r#>'{limits,newModes}'='["original"]'::jsonb,'a suspended rooftop reads as restricted with only original photography allowed');
 PERFORM pg_temp.ok(r#>'{limits,facades,marketpass}'='["default"]'::jsonb AND r#>'{limits,facades,retailInventory}'='["default"]'::jsonb,
  'suspension removes both selectable facade options');
 PERFORM pg_temp.ok(r#>'{limits,compositions,marketpass}'='["default"]'::jsonb AND r#>'{limits,compositions,retailInventory}'='["default"]'::jsonb,
  'suspension removes every selectable composition');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.save(w.store,5,good),'42501'),'a suspended rooftop cannot save anything above original photography');

 -- Unknown stays NULL for a rooftop without a verified climate record.
 PERFORM pg_temp.act(outsider::text);
 r:=public.mp_dealer_image_studio(w2.store);
 PERFORM pg_temp.ok(NOT (r#>>'{limits,climate,verified}')::boolean AND jsonb_typeof(r#>'{limits,climate,region}')='null' AND jsonb_typeof(r#>'{limits,revisions,privilege}')='null',
  'no verified climate: region and privilege revision are NULL, never a guessed value');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',w.store),'42501'),'cross-rooftop isolation: the other owner cannot read this rooftop');
 PERFORM pg_temp.act(NULL);
END $$;
ROLLBACK;

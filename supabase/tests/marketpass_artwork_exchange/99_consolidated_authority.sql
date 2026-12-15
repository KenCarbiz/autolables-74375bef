-- Consolidated authority (20261215100000) on the full administration chain and
-- the generation lifecycle: the dealer preference guard, the Super Admin camera
-- as the only calibration source, OEM-specific Inventory plates, and the
-- independent Customer Room settings. Scratch only; everything rolls back.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.doc(p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.mp_dealer_studio_default_document()||p_patch $$;
CREATE FUNCTION pg_temp.save(p_store uuid,p_expected bigint,p_doc jsonb) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''t'')',p_store,p_expected,p_doc) $$;
CREATE FUNCTION pg_temp.rev(p_store uuid) RETURNS bigint LANGUAGE sql AS $$
 SELECT revision FROM public.mp_dealer_media_preferences WHERE store_id=p_store $$;
CREATE FUNCTION pg_temp.spec(p_oem text,p_code text,p_profile text,p_cfg text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem',p_oem,'destination',m.destination,'backgroundVersion',m.background_version,'compositionCode',p_code,
  'deviceProfile',p_profile,'width',n.width,'height',n.height,'configurationSha',p_cfg,'manifestRevision','2026-12-11-r2')
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING (device_profile)
 WHERE m.composition_code=p_code AND m.device_profile=p_profile $$;
CREATE FUNCTION pg_temp.slot(p_code text,p_profile text,p_bg text,p_oem text) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_generation_register_slot(%L,%L,%L,%L,%L,%s,%s,%L,%L,%L,%L)','2026-12-11-r2',m.destination,m.background_version,p_code,p_profile,
  n.width,n.height,m.composition_sha,p_bg,'test slot',p_oem)
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING (device_profile)
 WHERE m.composition_code=p_code AND m.device_profile=p_profile $$;
DO $$
DECLARE w record; admin text:='66000000-0000-4000-8000-000000000001'; mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid();
 own uuid:='73000000-0000-4000-8000-000000000001'; rv2 uuid:='73000000-0000-4000-8000-000000000002';
 g bigint; rv bigint; n bigint; r jsonb; fp text; fp2 text; s uuid; cfg text:=repeat('a7',32); plate text:=repeat('b7',32); plate2 text:=repeat('b8',32);
BEGIN
 SELECT * INTO w FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'manager',now()),(w.tenant,sales,'sales',now());
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_platform_policy(0,
  '{"channels":["marketpass","customer-room","website-vdp"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}','policy');
 PERFORM public.mp_set_rooftop_climate(w.tenant,w.store,0,27.95,-82.46,'FL','US','America/New_York','florida-subtropical','NOAA 1991-2020 normals',1,'verified');
 PERFORM public.mp_admin_set_rooftop_privilege(w.tenant,w.store,0,'grant','pilot');
 PERFORM public.mp_admin_set_rooftop_families(w.tenant,w.store,1,true,false,'cinematic only');
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"geographic":true,"seasonal":true,"marketpass":true,"customer_room":true,"used_enhancement":true,"representative_used":true,"cpo":true}'),'pilot grants');
 PERFORM pg_temp.bg(w.tenant,'signature-v1','summer',repeat('c1',32));
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g2.revision,rooftop_revision=r2.revision
  FROM public.mp_media_platform_control g2, public.mp_media_rooftop_control r2 WHERE g2.singleton AND r2.tenant_id=w.tenant AND r2.store_id=w.store AND p.tenant_id=w.tenant AND p.store_id=w.store;

 ---------------------------------------------------------------- 1. dealer preference guard
 PERFORM pg_temp.act(mgr::text);
 r:=public.mp_dealer_image_studio(w.store);
 PERFORM pg_temp.ok(r#>'{limits,channels}' ? 'customer-room' AND r#>'{limits,usedModes}' ? 'intelligent' AND r#>'{limits,cpoModes}' ? 'representative',
  'PREMISE: the Super Admin grants this rooftop Customer Room and the representative and intelligent modes, so only the guard can refuse them');
 n:=pg_temp.rev(w.store);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,n,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass","customer-room"]}')),
  '42501','Customer Room artwork is held'),'a new Customer Room channel is refused by the database even where it is granted');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,n,pg_temp.doc('{"usedMode":"intelligent"}')),'42501','usedMode: The new artwork program permits actual VIN photography')
  AND pg_temp.raises_like(pg_temp.save(w.store,n,pg_temp.doc('{"cpoMode":"representative"}')),'42501','cpoMode: The new artwork program permits actual VIN photography'),
  'a change to representative or intelligent used or CPO imagery is refused');
 PERFORM public.mp_dealer_image_studio_save(w.store,n,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"],"usedMode":"actual-enhanced"}'),'t');
 PERFORM pg_temp.ok(pg_temp.rev(w.store)=n+1,'an allowed change (MarketPASS, enhanced actual photography) saves');

 -- Historical state written before the guard existed is kept, never rewritten.
 ALTER TABLE public.mp_dealer_studio_settings DISABLE TRIGGER mp_dealer_studio_settings_guard;
 ALTER TABLE public.mp_dealer_media_preferences DISABLE TRIGGER mp_dealer_media_preferences_guard;
 UPDATE public.mp_dealer_studio_settings SET channels=ARRAY['customer-room'] WHERE store_id=w.store;
 UPDATE public.mp_dealer_media_preferences SET used_mode='intelligent',channels=ARRAY['customer-room'] WHERE store_id=w.store;
 ALTER TABLE public.mp_dealer_studio_settings ENABLE TRIGGER mp_dealer_studio_settings_guard;
 ALTER TABLE public.mp_dealer_media_preferences ENABLE TRIGGER mp_dealer_media_preferences_guard;
 n:=pg_temp.rev(w.store);
 PERFORM public.mp_dealer_image_studio_save(w.store,n,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["customer-room"],"usedMode":"intelligent","branding":{"signage":"dealer-name","showroomUltrawide":false}}'),'t');
 PERFORM pg_temp.ok(pg_temp.rev(w.store)=n+1 AND (SELECT used_mode='intelligent' FROM public.mp_dealer_media_preferences WHERE store_id=w.store)
  AND (SELECT channels=ARRAY['customer-room'] FROM public.mp_dealer_studio_settings WHERE store_id=w.store),
  'a saved Customer Room channel and intelligent mode are preserved for review while another field changes');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,n+1,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["customer-room"],"usedMode":"intelligent","compositions":{"marketpass":"MP-01","retailInventory":"default"}}')),
  '42501','Customer Room is not a substitute'),'a MarketPASS composition with only the Customer Room channel is refused');
 PERFORM public.mp_dealer_image_studio_save(w.store,n+1,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"],"usedMode":"original"}'),'t');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.save(w.store,n+2,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass","customer-room"]}')),
  '42501','Customer Room artwork is held')
  AND pg_temp.raises_like(pg_temp.save(w.store,n+2,pg_temp.doc('{"usedMode":"intelligent","families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"]}')),'42501','actual VIN photography'),
  'once dropped, neither the Customer Room channel nor the intelligent mode can come back');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_dealer_studio_settings SET channels=channels||ARRAY[''customer-room''] WHERE store_id=%L',w.store),'42501','Customer Room')
  AND pg_temp.raises_like(format('UPDATE public.mp_dealer_media_preferences SET cpo_mode=''representative'' WHERE store_id=%L',w.store),'42501','cpoMode'),
  'the guard holds on every write path, not only the save RPC');

 ---------------------------------------------------------------- 2. unified camera authority
 UPDATE public.mp_generation_control SET mode='mock',exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=2,
  exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32)||E'\n'||repeat('d2',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest'),(repeat('d2',32),'historical','synthetic manifest');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(rv2);
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_generation_record_calibration(''mp-locked-straight'',''straight'',35,1.2,50,0,''typed numbers'')','22023','copied from the Super Admin camera profile'),
  'numbers typed into the generation lane are refused: the Super Admin profile is the only source');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_calibration(%L,%L)','mp-locked-straight',repeat('0',64)),'55000','has not calibrated'),
  'an uncalibrated Super Admin profile cannot be recorded');
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',1,'{"vehicleYawDeg":35,"cameraHeightM":1.2,"lensMm":50,"steeringDeg":0,"specRef":"spec r1"}','t');
 PERFORM public.mp_admin_set_camera_geometry('ri-signature-straight',1,'{"vehicleYawDeg":30,"cameraHeightM":1.1,"lensMm":70,"steeringDeg":0,"specRef":"spec r1"}','t');
 fp:=public.mp_composition_camera_fingerprint('mp-locked-straight');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_calibration(%L,%L)','mp-locked-straight',repeat('0',64)),'40001','stale camera fingerprint'),
  'a fingerprint other than the current Super Admin geometry is refused');
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp);
 PERFORM public.mp_generation_record_calibration('ri-signature-straight',public.mp_composition_camera_fingerprint('ri-signature-straight'));
 PERFORM pg_temp.ok((SELECT vehicle_yaw_deg=35 AND camera_height_m=1.2 AND lens_mm=50 AND spec_ref='spec r1' AND source_fingerprint=fp AND source_revision=2 AND status='pending'
  FROM public.mp_generation_calibrations WHERE camera_profile='mp-locked-straight'),'the calibration is a copy of the Super Admin geometry pinned to its revision and fingerprint');
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_generation_approve_calibration(''mp-locked-straight'')','42501','reviewer'),
  'the recorder cannot approve it');
 PERFORM pg_temp.act(rv2::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_calibration('mp-locked-straight'),'an independent reviewer approves the copied calibration');
 PERFORM public.mp_generation_approve_calibration('ri-signature-straight');
 PERFORM pg_temp.ok(public.mp_generation_calibration_current('mp-locked-straight','straight'),'an independent reviewer approves; it is current');
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',2,'{"vehicleYawDeg":36,"cameraHeightM":1.2,"lensMm":50,"steeringDeg":0,"specRef":"spec r2"}','t');
 fp2:=public.mp_composition_camera_fingerprint('mp-locked-straight');
 PERFORM pg_temp.ok(fp2<>fp AND NOT public.mp_generation_calibration_current('mp-locked-straight','straight'),
  'a Super Admin geometry change makes the generation calibration stale at once');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('MP-01','mp-ref02-desktop',plate,NULL),'55000','current Super Admin geometry'),
  'no slot registers on a stale camera');
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp2);
 PERFORM pg_temp.act(rv2::text);
 PERFORM public.mp_generation_approve_calibration('mp-locked-straight');
 PERFORM pg_temp.ok(public.mp_generation_calibration_current('mp-locked-straight','straight'),'re-recording from the new geometry and approving restores it');

 ---------------------------------------------------------------- 3. OEM-specific Inventory plates
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_generation_record_oem_facade('nissan','inventory-oem-classic','sourced assignment');
 PERFORM public.mp_generation_record_oem_facade('hyundai','inventory-oem-signature','sourced assignment');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,NULL),'22023','must name its OEM')
  AND pg_temp.raises_like(pg_temp.slot('MP-01','mp-ref02-desktop',plate,'nissan'),'22023','not OEM-specific'),
  'an Inventory slot must name an OEM and a MarketPASS slot must not');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan'),'55000','no approved nissan plate'),
  'an Inventory slot needs an approved plate of that OEM');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_oem_background(%L,%L,%L,%L,%L)','hyundai','inventory-oem-classic','straight-on',plate,'plate evidence'),'22023','not assigned'),
  'a plate of a facade family the OEM does not use is refused');
 PERFORM public.mp_generation_record_oem_background('nissan','inventory-oem-classic','straight-on',plate,'plate evidence');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan'),'55000','no approved nissan plate')
  AND pg_temp.raises_like('SELECT public.mp_generation_approve_oem_background(''nissan'',''inventory-oem-classic'',''straight-on'')','42501','reviewer'),
  'a recorded plate is not usable until an independent reviewer approves it');
 PERFORM pg_temp.act(rv2::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_oem_background('nissan','inventory-oem-classic','straight-on'),'the reviewer approves the Nissan plate');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate2,'nissan'),'55000','no approved nissan plate'),
  'a different digest than the approved plate is refused');
 EXECUTE pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan') INTO s;
 PERFORM pg_temp.act(rv2::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_slot(s),'the Nissan Inventory slot registers on its plate and is approved');
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
  SELECT o,2027,'synthetic-model',repeat('f',64),'oem-order-guide','synthetic scratch fixture',own FROM unnest(ARRAY['nissan','hyundai']) o;
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  SELECT cfg,o,2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),own FROM unnest(ARRAY['nissan','hyundai']) o;
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-classic-3x2',cfg))='ok','a Nissan spec on the Nissan slot is admissible');
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_generation_record_oem_facade('volkswagen','inventory-oem-classic','sourced assignment');
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by) VALUES('volkswagen',2027,'synthetic-model',repeat('f',64),'oem-order-guide','synthetic',own);
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  VALUES(cfg,'volkswagen',2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),own);
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('volkswagen','RI-01','inventory-oem-classic-3x2',cfg))='slot-not-approved',
  'another OEM of the same facade family cannot use the Nissan slot');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_missing_slots_core('volkswagen',cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='inventory')=0
  AND (SELECT count(*) FROM public.mp_generation_missing_slots_core('nissan',cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='inventory')=1,
  'missing-slot planning lists only the OEM''s own Inventory slots');
 PERFORM pg_temp.act(rv2::text);
 PERFORM public.mp_generation_withdraw_oem_background('nissan','inventory-oem-classic','straight-on','plate retired');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-classic-3x2',cfg))='oem-background-not-approved',
  'withdrawing the plate stops its slot at the next admission check');
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_camera_geometry('ri-signature-straight',2,'{"vehicleYawDeg":31,"cameraHeightM":1.1,"lensMm":70,"steeringDeg":0,"specRef":"spec r2"}','t');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-classic-3x2',cfg))='camera-calibration-stale',
  'a Super Admin camera change stops admission before the slot is even read');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_generation_oem_backgrounds','SELECT')
  AND NOT has_function_privilege('authenticated','public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.mp_generation_record_calibration(text,text)','EXECUTE'),
  'plates are not directly readable and the numeric calibration entry is not executable');

 ---------------------------------------------------------------- 4. independent Customer Room settings
 PERFORM pg_temp.act(sales::text);
 r:=public.mp_dealer_customer_room(w.store);
 PERFORM pg_temp.ok(r->>'access'='read' AND (r->>'held')::boolean AND r->'compositions'='[]'::jsonb AND r#>>'{document,imagery}'='original' AND r->>'revision'='0',
  'Customer Room has its own document, held while no Customer Room composition is approved');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"original","composition":null}'),'42501','dealer administrator'),
  'a non-administrator cannot save it');
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"artwork","composition":"CR-01"}'),'42501','held until its separate native compositions'),
  'Customer Room artwork is refused while held');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"artwork","composition":"MP-01"}'),'22023','customerRoom')
  AND pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"original","composition":null,"marketpass":true}'),'22023','customerRoom'),
  'a MarketPASS composition or an unknown field is not a Customer Room setting');
 r:=public.mp_dealer_customer_room_save(w.store,0,'{"imagery":"original","composition":null}','first save');
 PERFORM pg_temp.ok(r->>'revision'='1' AND (r->>'changed')::boolean
  AND (SELECT count(*) FROM public.mp_customer_room_settings_history WHERE store_id=w.store)=1,'original photography saves at revision 1 with history');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"original","composition":null}'),'40001','stale'),
  'an out-of-date revision is refused');
 PERFORM pg_temp.ok(NOT (public.mp_dealer_customer_room_save(w.store,1,'{"imagery":"original","composition":null}','again')->>'changed')::boolean,
  'an unchanged save writes nothing');
 PERFORM pg_temp.ok((SELECT channels FROM public.mp_dealer_studio_settings WHERE store_id=w.store)=ARRAY['marketpass'] AND pg_temp.rev(w.store)=n+2,
  'saving Customer Room leaves the MarketPASS studio row untouched');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_customer_room_settings_history SET reason=''x'' WHERE store_id=%L',w.store),'42501')
  AND NOT has_table_privilege('authenticated','public.mp_customer_room_settings','SELECT')
  AND has_function_privilege('authenticated','public.mp_dealer_customer_room_save(uuid,bigint,jsonb,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_dealer_customer_room(uuid)','EXECUTE'),
  'history is append-only and the settings are reachable only through the RPCs');
END $$;
ROLLBACK;

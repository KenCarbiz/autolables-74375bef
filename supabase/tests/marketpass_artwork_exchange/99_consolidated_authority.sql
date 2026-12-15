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
CREATE FUNCTION pg_temp.plate(p_oem text,p_profile text,p_version text,p_sha text,p_dw integer DEFAULT 0) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_generation_record_oem_background(%L,%L,%L,%s,%s,%L,%L)',p_oem,p_profile,p_version,n.width+p_dw,n.height,p_sha,'plate evidence')
 FROM public.mp_generation_native_profiles n WHERE n.device_profile=p_profile $$;
-- Super Admin geometry, evidence by the editor, review by another Super Admin.
CREATE FUNCTION pg_temp.calibrate(p_profile text,p_geometry jsonb,p_editor text,p_reviewer text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE k bigint; fp text;
BEGIN
 PERFORM pg_temp.act(p_editor);
 SELECT revision INTO k FROM public.mp_composition_camera_profiles WHERE id=p_profile;
 PERFORM public.mp_admin_set_camera_geometry(p_profile,k,p_geometry,'t');
 fp:=public.mp_composition_camera_geometry_fingerprint(p_profile);
 PERFORM public.mp_admin_submit_camera_evidence(p_profile,k+1,fp,'measurement sheet '||p_profile,repeat('5',64),'t');
 PERFORM pg_temp.act(p_reviewer);
 PERFORM public.mp_admin_review_camera_evidence(p_profile,k+1,fp,'approved','t');
 RETURN fp;
END $$;
DO $$
DECLARE w record; w2 record; admin text:='66000000-0000-4000-8000-000000000001'; admin2 text:='66000000-0000-4000-8000-000000000002';
 mgr uuid:=gen_random_uuid(); sales uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); hist text; x jsonb;
 own uuid:='73000000-0000-4000-8000-000000000001'; rv2 uuid:='73000000-0000-4000-8000-000000000002';
 g bigint; rv bigint; n bigint; r jsonb; fp text; fp2 text; s uuid; s2 uuid; cfg text:=repeat('a7',32); plate text:=repeat('b7',32); plate2 text:=repeat('b8',32);
 pi text:=repeat('b1',32); ph text:=repeat('b2',32); pv text:=repeat('b3',32);
BEGIN
 SELECT * INTO w FROM alx_test.world();
 SELECT * INTO w2 FROM alx_test.world();
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'manager',now()),(w.tenant,sales,'sales',now()),(w2.tenant,outsider,'manager',now());
 INSERT INTO public.mp_test_global_admins(id) VALUES(admin2::uuid) ON CONFLICT DO NOTHING;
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
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.save(w.store,n+1,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"],"usedMode":"actual-enhanced"}')),'40001'),
  'revision protection: a Studio save against an out-of-date revision is refused');
 -- Rooftop isolation: a manager of another dealer group reaches nothing here.
 PERFORM pg_temp.act(outsider::text);
 PERFORM pg_temp.ok((public.mp_dealer_image_studio(w2.store)->>'canEdit')::boolean AND (public.mp_dealer_customer_room(w2.store)->>'access')='edit',
  'PREMISE: the outside manager administers their own rooftop');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_dealer_image_studio(%L)',w.store),'42501')
  AND pg_temp.raises(format('SELECT public.mp_dealer_image_studio_history(%L)',w.store),'42501')
  AND pg_temp.raises(pg_temp.save(w.store,n+2,pg_temp.doc('{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"]}')),'42501'),
  'rooftop isolation: another group''s manager can neither read nor save this rooftop''s Studio settings');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_dealer_customer_room(%L)',w.store),'42501')
  AND pg_temp.raises(format('SELECT public.mp_dealer_customer_room_history(%L)',w.store),'42501')
  AND pg_temp.raises(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"original","composition":null}'),'42501'),
  'rooftop isolation: another group''s manager can neither read nor save this rooftop''s Customer Room settings');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_customer_room_settings WHERE store_id=w.store) AND pg_temp.rev(w.store)=n+2,
  'a refused cross-store write leaves the other rooftop''s rows untouched');
 -- Safe removal of a held Customer Room VIN override.
 ALTER TABLE public.mp_dealer_studio_settings DISABLE TRIGGER mp_dealer_studio_settings_guard;
 UPDATE public.mp_dealer_studio_settings SET vin_overrides=jsonb_build_array(jsonb_build_object('stayId',w.stay,'vin','1HGCM82633A004352',
  'channel','customer-room','choice','artwork','renditionId',w.rendition)) WHERE store_id=w.store;
 ALTER TABLE public.mp_dealer_studio_settings ENABLE TRIGGER mp_dealer_studio_settings_guard;
 PERFORM pg_temp.act(NULL);
 UPDATE public.mp_dealer_studio_settings SET showroom_ultrawide=NOT showroom_ultrawide WHERE store_id=w.store;
 PERFORM pg_temp.ok((SELECT jsonb_array_length(vin_overrides)=1 FROM public.mp_dealer_studio_settings WHERE store_id=w.store),
  'a stored Customer Room VIN override is preserved by an unrelated write');
 UPDATE public.mp_dealer_studio_settings SET vin_overrides='[]' WHERE store_id=w.store;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('UPDATE public.mp_dealer_studio_settings SET vin_overrides=%L WHERE store_id=%L',
   jsonb_build_array(jsonb_build_object('stayId',w.stay,'vin','1HGCM82633A004352','channel','customer-room','choice','artwork','renditionId',w.rendition)),w.store),
  '42501','vinOverrides: Customer Room artwork is held'),'a removed Customer Room VIN override cannot be re-added');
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
 PERFORM pg_temp.ok((SELECT bool_and(calibration='pending-spec' AND vehicle_yaw_deg IS NULL AND camera_height_m IS NULL AND lens_mm IS NULL AND spec_ref IS NULL)
   FROM public.mp_composition_camera_profiles WHERE id IN ('mp-locked-straight','ri-signature-straight','ri-sport-turned'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_composition_camera_evidence),
  'shipped camera profiles carry no measured geometry and no evidence');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_generation_record_calibration(''mp-locked-straight'',''straight'',35,1.2,50,0,''typed numbers'')','22023','copied from the Super Admin camera profile'),
  'numbers typed into the generation lane are refused: the Super Admin profile is the only source');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_calibration(%L,%L)','mp-locked-straight',repeat('0',64)),'55000','has not calibrated'),
  'an uncalibrated Super Admin profile cannot be recorded');
 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok((SELECT bool_and(e->'missing' ? 'measured-geometry' AND e->'missing' ? 'independent-review') FROM jsonb_array_elements(public.mp_admin_camera_evidence()) e),
  'the Super Admin view lists measured geometry and independent review as missing for every shipped profile');
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',1,'{"vehicleYawDeg":35,"cameraHeightM":1.2,"lensMm":50,"steeringDeg":0,"specRef":"spec r1"}','t');
 fp:=public.mp_composition_camera_geometry_fingerprint('mp-locked-straight');
 PERFORM pg_temp.ok(fp IS NOT NULL AND public.mp_composition_camera_fingerprint('mp-locked-straight') IS NULL,
  'saved geometry has no usable calibration fingerprint until its evidence is independently reviewed');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_generation_record_calibration(%L,%L)','mp-locked-straight',fp),'55000','not been independently reviewed'),
  'generation cannot copy unreviewed geometry');
 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_submit_camera_evidence(%L,2,%L,%L,%L,''t'')','mp-locked-straight',fp,'',repeat('5',64)),'22023','reference')
  AND pg_temp.raises_like(format('SELECT public.mp_admin_submit_camera_evidence(%L,2,%L,%L,%L,''t'')','mp-locked-straight',repeat('0',64),'sheet',repeat('5',64)),'40001','stale camera fingerprint')
  AND pg_temp.raises_like(format('SELECT public.mp_admin_submit_camera_evidence(%L,1,%L,%L,%L,''t'')','mp-locked-straight',fp,'sheet',repeat('5',64)),'40001','stale revision'),
  'evidence needs a reference and digest, and names the exact revision and geometry fingerprint');
 PERFORM public.mp_admin_submit_camera_evidence('mp-locked-straight',2,fp,'measurement sheet r1',repeat('5',64),'t');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_review_camera_evidence(%L,2,%L,''approved'',''t'')','mp-locked-straight',fp),'42501','neither edited'),
  'the Super Admin who edited the geometry cannot approve its evidence');
 PERFORM pg_temp.act(admin2);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_review_camera_evidence(%L,2,%L,''approved'',''t'')','mp-locked-straight',repeat('0',64)),'40001','stale camera fingerprint'),
  'review names the exact geometry fingerprint');
 r:=public.mp_admin_review_camera_evidence('mp-locked-straight',2,fp,'approved','independent check');
 PERFORM pg_temp.ok(r->>'calibrationFingerprint'=fp AND public.mp_composition_camera_fingerprint('mp-locked-straight')=fp,
  'an independent Super Admin approves the evidence; the fingerprint becomes usable');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_composition_camera_evidence SET evidence_ref=''changed''','42501')
  AND pg_temp.raises('DELETE FROM public.mp_composition_camera_evidence','42501')
  AND (SELECT count(*) FROM public.mp_composition_admin_audit WHERE subject='mp-locked-straight' AND after_state ? 'evidence')=2,
  'evidence decisions are final, append-only and in the administrator audit');
 PERFORM pg_temp.calibrate('ri-signature-straight','{"vehicleYawDeg":30,"cameraHeightM":1.1,"lensMm":70,"steeringDeg":0,"specRef":"spec r1"}',admin2,admin);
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
 PERFORM pg_temp.ok(public.mp_composition_camera_fingerprint('mp-locked-straight') IS NULL AND NOT public.mp_generation_calibration_current('mp-locked-straight','straight'),
  'a Super Admin geometry change voids the reviewed fingerprint and makes the generation calibration stale at once');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('MP-01','mp-ref02-desktop',plate,NULL),'55000','current Super Admin geometry'),
  'no slot registers on a stale camera');
 PERFORM pg_temp.act(admin2);
 fp2:=public.mp_composition_camera_geometry_fingerprint('mp-locked-straight');
 PERFORM public.mp_admin_submit_camera_evidence('mp-locked-straight',3,fp2,'measurement sheet r2',repeat('6',64),'t');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_review_camera_evidence(%L,3,%L,''approved'',''t'')','mp-locked-straight',fp2),'42501','neither edited'),
  'the Super Admin who submitted the evidence cannot approve it either');
 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_review_camera_evidence(%L,3,%L,''approved'',''t'')','mp-locked-straight',fp2),'42501','neither edited'),
  'nor can the geometry editor');
 INSERT INTO public.mp_test_global_admins(id) VALUES('66000000-0000-4000-8000-000000000003');
 PERFORM pg_temp.act('66000000-0000-4000-8000-000000000003');
 PERFORM public.mp_admin_review_camera_evidence('mp-locked-straight',3,fp2,'approved','third admin');
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_generation_record_calibration('mp-locked-straight',fp2);
 PERFORM pg_temp.act(rv2::text);
 PERFORM public.mp_generation_approve_calibration('mp-locked-straight');
 PERFORM pg_temp.ok(fp2<>fp AND public.mp_generation_calibration_current('mp-locked-straight','straight'),'re-recording from the new reviewed geometry and approving restores it');

 ---------------------------------------------------------------- 3. OEM-specific Inventory plates
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_generation_record_oem_facade('nissan','inventory-oem-classic','sourced assignment');
 PERFORM public.mp_generation_record_oem_facade('volkswagen','inventory-oem-classic','sourced assignment');
 PERFORM public.mp_generation_record_oem_facade('hyundai','inventory-oem-signature','sourced assignment');
 PERFORM public.mp_generation_record_oem_facade('infiniti','inventory-oem-signature','sourced assignment');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,NULL),'22023','must name its OEM')
  AND pg_temp.raises_like(pg_temp.slot('MP-01','mp-ref02-desktop',plate,'nissan'),'22023','not OEM-specific'),
  'an Inventory slot must name an OEM and a MarketPASS slot must not');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan'),'55000','no approved nissan plate'),
  'an Inventory slot needs an approved plate of that OEM');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('hyundai','inventory-oem-classic-3x2','straight-on',plate),'22023','not assigned')
  AND pg_temp.raises_like(pg_temp.plate('infiniti','inventory-oem-classic-3x2','straight-on',plate),'22023','not assigned')
  AND pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-signature-3x2','straight-on',plate),'22023','not assigned')
  AND pg_temp.raises_like(pg_temp.plate('volkswagen','inventory-oem-signature-3x2','straight-on',plate),'22023','not assigned'),
  'facade family: each of the four OEMs is refused a plate of the family it is not assigned');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','straight-on',plate,1),'22023','not native')
  AND pg_temp.raises_like(pg_temp.plate('nissan','mp-ref02-desktop','cinematic',plate),'22023','not a native Inventory profile'),
  'native dimensions: a plate must be exactly its Inventory profile''s native size');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','daylight',plate),'22023','not in the Inventory composition matrix'),
  'background version: only a version of the composition matrix for that profile');
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests LIMIT 1;
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','straight-on',repeat('d1',32)),'22023','excluded')
  AND pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','straight-on',hist),'22023','excluded'),
  'historical reuse: an excluded or historical archive digest is refused as a plate');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,season,width,height,background_sha,evidence_ref,recorded_by) VALUES(''nissan'',''inventory-oem-classic-3x2'',''inventory-oem-classic'',''straight-on'',''winter'',1920,1280,%L,''x x'',%L)',repeat('c9',32),own),'23514'),
  'seasonal eligibility: a generation plate is year-round master only; a seasonal plate cannot exist');
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_generation_record_oem_background('nissan','inventory-oem-classic-3x2','straight-on',1920,1280,plate,'plate evidence');
 PERFORM public.mp_generation_record_oem_background('volkswagen','inventory-oem-classic-3x2','straight-on',1920,1280,pv,'plate evidence');
 PERFORM public.mp_generation_record_oem_background('hyundai','inventory-oem-signature-3x2','straight-on',1920,1280,ph,'plate evidence');
 PERFORM public.mp_generation_record_oem_background('infiniti','inventory-oem-signature-3x2','straight-on',1920,1280,pi,'plate evidence');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('volkswagen','inventory-oem-classic-4x3','straight-on',plate),'23505','never reused')
  AND pg_temp.raises_like(pg_temp.plate('hyundai','inventory-oem-signature-4x3','straight-on',pi),'23505','never reused')
  AND pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','straight-on',plate2),'23505','already exists'),
  'cross-OEM substitution: one OEM''s plate digest cannot be recorded for another, and a live cell takes one plate');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan'),'55000','no approved nissan plate')
  AND pg_temp.raises_like(format('SELECT public.mp_generation_approve_oem_background(%L)',plate),'42501','reviewer'),
  'a recorded plate is not usable until an independent reviewer approves it');
 PERFORM pg_temp.act(rv2::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_oem_background(plate) AND public.mp_generation_approve_oem_background(pv)
  AND public.mp_generation_approve_oem_background(ph) AND public.mp_generation_approve_oem_background(pi),'the reviewer approves one plate for each of the four OEMs');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate2,'nissan'),'55000','no approved nissan plate')
  AND pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',pv,'nissan'),'55000','no approved nissan plate')
  AND pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-signature-3x2',pi,'hyundai'),'55000','no approved hyundai plate')
  AND pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-signature-3x2',ph,'infiniti'),'55000','no approved infiniti plate')
  AND pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'volkswagen'),'55000','no approved volkswagen plate'),
  'no cross-OEM substitution: each OEM''s slot refuses another OEM''s approved plate, and an unknown digest');
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.slot('RI-01','inventory-oem-classic-4x3',plate,'nissan'),'55000','no approved nissan plate')
  AND pg_temp.raises_like(pg_temp.slot('RI-03','inventory-oem-classic-3x2',plate,'nissan'),'55000','no approved nissan plate'),
  'composition binding: a plate serves only its own native profile and background version');
 EXECUTE pg_temp.slot('RI-01','inventory-oem-classic-3x2',plate,'nissan') INTO s;
 EXECUTE pg_temp.slot('RI-01','inventory-oem-signature-3x2',pi,'infiniti') INTO s2;
 PERFORM pg_temp.act(rv2::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_slot(s) AND public.mp_generation_approve_slot(s2),'the Nissan and INFINITI Inventory slots register on their own plates and are approved');
 INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
  SELECT o,2027,'synthetic-model',repeat('f',64),'oem-order-guide','synthetic scratch fixture',own FROM unnest(ARRAY['nissan','hyundai','volkswagen','infiniti']) o;
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  SELECT cfg,o,2027,'synthetic-model',repeat('f',64),'oem-window-sticker',repeat('9',64),own FROM unnest(ARRAY['nissan','hyundai','volkswagen','infiniti']) o;
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-classic-3x2',cfg))='ok'
  AND public.mp_generation_spec_admissible(pg_temp.spec('infiniti','RI-01','inventory-oem-signature-3x2',cfg))='ok','a Nissan and an INFINITI spec on their own slots are admissible');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('volkswagen','RI-01','inventory-oem-classic-3x2',cfg))='slot-not-approved'
  AND public.mp_generation_spec_admissible(pg_temp.spec('hyundai','RI-01','inventory-oem-signature-3x2',cfg))='slot-not-approved'
  AND public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-signature-3x2',cfg))='oem-facade-not-assigned'
  AND public.mp_generation_spec_admissible(pg_temp.spec('infiniti','RI-01','inventory-oem-classic-3x2',cfg))='oem-facade-not-assigned',
  'another OEM, even of the same facade family, cannot use the Nissan or INFINITI slot');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_missing_slots_core('volkswagen',cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='inventory')=0
  AND (SELECT count(*) FROM public.mp_generation_missing_slots_core('nissan',cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='inventory')=1
  AND (SELECT count(*) FROM public.mp_generation_missing_slots_core('infiniti',cfg,'2026-12-11-r2') x WHERE x.spec->>'destination'='inventory')=1,
  'missing-slot planning lists only the OEM''s own Inventory slots');
 PERFORM pg_temp.act(rv2::text);
 PERFORM public.mp_generation_withdraw_oem_background(plate,'plate retired');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-01','inventory-oem-classic-3x2',cfg))='oem-background-not-approved',
  'withdrawing the plate stops its slot at the next admission check');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises_like(pg_temp.plate('nissan','inventory-oem-classic-3x2','straight-on',plate),'23505','never reused'),
  'a withdrawn plate''s digest can never be recorded again');
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(pi,'historical','late manifest entry');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('infiniti','RI-01','inventory-oem-signature-3x2',cfg))='oem-background-not-approved',
  'a plate digest excluded later stops its slot at the next admission check');
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_camera_geometry('ri-signature-straight',2,'{"vehicleYawDeg":31,"cameraHeightM":1.1,"lensMm":70,"steeringDeg":0,"specRef":"spec r2"}','t');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('infiniti','RI-01','inventory-oem-signature-3x2',cfg))='camera-calibration-stale',
  'a Super Admin camera change stops admission before the slot is even read');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_generation_oem_backgrounds','SELECT')
  AND NOT has_table_privilege('authenticated','public.mp_composition_camera_evidence','SELECT')
  AND NOT has_function_privilege('authenticated','public.mp_generation_record_calibration(text,text,numeric,numeric,numeric,numeric,text)','EXECUTE')
  AND has_function_privilege('authenticated','public.mp_generation_record_calibration(text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_composition_camera_geometry_fingerprint(text)','EXECUTE'),
  'plates and camera evidence are not directly readable and the numeric calibration entry is not executable');

 ---------------------------------------------------------------- 4. independent Customer Room settings
 PERFORM pg_temp.act(sales::text);
 r:=public.mp_dealer_customer_room(w.store);
 PERFORM pg_temp.ok(r->>'access'='read' AND (r->>'held')::boolean AND r->'compositions'='[]'::jsonb AND r#>>'{document,imagery}'='original' AND r->>'revision'='0',
  'Customer Room has its own document, held while no Customer Room composition is approved');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"original","composition":null}'),'42501','dealer administrator'),
  'a non-administrator cannot save it');
 PERFORM pg_temp.act(admin);
 SELECT revision INTO g FROM public.mp_media_platform_control WHERE singleton;
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"geographic":true,"seasonal":true,"marketpass":true,"customer_room":false,"used_enhancement":true,"representative_used":true,"cpo":true}'),'no customer room');
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.ok(NOT (public.mp_dealer_customer_room(w.store)->>'granted')::boolean
  AND pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"artwork","composition":"CR-01"}'),'42501','not granted for this rooftop'),
  'independent authorization: a MarketPASS grant without the Customer Room grant cannot save Customer Room artwork');
 PERFORM pg_temp.act(admin);
 SELECT revision INTO rv FROM public.mp_media_rooftop_control WHERE tenant_id=w.tenant AND store_id=w.store;
 PERFORM public.mp_admin_set_rooftop_controls(w.tenant,w.store,g,rv,pg_temp.flags('{"enabled":true,"preparation":true,"geographic":true,"seasonal":true,"marketpass":true,"customer_room":true,"used_enhancement":true,"representative_used":true,"cpo":true}'),'customer room back');
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.ok((public.mp_dealer_customer_room(w.store)->>'granted')::boolean
  AND pg_temp.raises_like(format('SELECT public.mp_dealer_customer_room_save(%L,0,%L,''t'')',w.store,'{"imagery":"artwork","composition":"CR-01"}'),'42501','held until its separate native compositions'),
  'with its own grant, Customer Room artwork is still refused while held');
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
 PERFORM pg_temp.act(admin);
 x:=public.mp_dealer_customer_room_history(w.store);
 PERFORM pg_temp.ok(jsonb_array_length(x)=1 AND x->0->>'actorId'=mgr::text AND x->0->>'reason'='first save' AND x->0->'before'='null'::jsonb
  AND x->0->'after'='{"imagery":"original","composition":null}'::jsonb,
  'administrator audit history: each Customer Room save records actor, reason, before and after, readable by the Super Admin');
 PERFORM pg_temp.ok(pg_temp.raises('INSERT INTO public.mp_customer_room_settings_history(tenant_id,store_id,revision,actor_id,reason,previous_document,document) SELECT tenant_id,store_id,2,actor_id,''x'',NULL,document FROM public.mp_customer_room_settings_history LIMIT 1','23514'),
  'a later history row must carry its before state');
 PERFORM pg_temp.act(mgr::text);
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

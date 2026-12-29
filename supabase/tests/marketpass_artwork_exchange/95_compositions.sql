-- Approved composition freeze (20261211105500): Super Admin owns enablement,
-- camera geometry and bindings; the design columns are frozen; historical
-- archive digests cannot become new masters; resolution per vehicle, channel and
-- native device profile fails closed with a named reason at every gate.
\set ON_ERROR_STOP 1
\ir 79_admin_helpers.sql
BEGIN;
CREATE TEMP TABLE cw(tenant uuid,store uuid,stay uuid);
CREATE FUNCTION pg_temp.res(p_channel text,p_device text) RETURNS jsonb LANGUAGE sql STABLE AS
 $$ SELECT public.mp_composition_resolve(cw.tenant,cw.store,cw.stay,p_channel,p_device) FROM cw $$;
-- Synthetic selections only; production writes must use the caller's read-back.
CREATE FUNCTION pg_temp.binding_selection(p_rendition uuid,p_code text) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('sha256',r.object_sha,'approvalRevision',st.decision_revision::text,
  'policyRevision',st.policy_revision,'compositionRevision',c.revision::text,'cameraRevision',k.revision::text,
  'cameraFingerprint',coalesce(public.mp_composition_camera_fingerprint(k.id),repeat('a',64)))
 FROM public.mp_media_renditions r CROSS JOIN public.mp_approved_compositions c
 JOIN public.mp_composition_camera_profiles k ON k.id=c.camera_profile
 CROSS JOIN LATERAL public.mp_artwork_approval_state(r.tenant_id,'rendition',r.id,r.object_sha) st
 WHERE r.id=p_rendition AND c.code=p_code
$$;
CREATE FUNCTION pg_temp.bind(p_tenant uuid,p_rendition uuid,p_code text,p_device text,p_reason text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.mp_admin_bind_composition(p_tenant,p_rendition,p_code,p_device,p_reason,pg_temp.binding_selection(p_rendition,p_code))
$$;
DO $$
DECLARE w record; admin text:='66000000-0000-4000-8000-000000000001'; mgr uuid:=gen_random_uuid(); r jsonb; s jsonb; g bigint; rv bigint;
 doc jsonb; bg uuid; v bigint; rev bigint; n_approved bigint; v_part text; selection jsonb; fp text;
 b uuid; bo uuid; b_sha text; a_sha text; b_rev bigint; rollback_result jsonb;
BEGIN
 SELECT * INTO w FROM alx_test.world();
 INSERT INTO cw VALUES(w.tenant,w.store,w.stay);
 INSERT INTO public.tenant_members(tenant_id,user_id,role,accepted_at) VALUES(w.tenant,mgr,'manager',now());

 -- Access: only the Super Admin reads or changes the program.
 PERFORM pg_temp.act(mgr::text);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_compositions()','42501')
  AND pg_temp.raises('SELECT public.mp_admin_set_composition_enabled(''MP-01'',1,false,''t'')','42501')
  AND pg_temp.raises('SELECT public.mp_admin_set_camera_geometry(''ri-sport-turned'',1,NULL,''t'')','42501')
  AND pg_temp.raises(format('SELECT pg_temp.bind(%L,%L,''MP-01'',''mp-ref02-desktop'',''t'')',w.tenant,w.rendition),'42501'),
  'a dealer administrator cannot read or change compositions, camera geometry or bindings');

 PERFORM pg_temp.act(admin);
 r:=public.mp_admin_compositions();
 PERFORM pg_temp.ok(jsonb_array_length(r->'compositions')=8 AND jsonb_array_length(r->'cameraProfiles')=3 AND jsonb_array_length(r->'deviceProfiles')=11
  AND (r->>'historicalDigests')::int=716 AND r->>'contractRevision'='2026-12-11-r1',
  'the program lists the eight approved compositions, three camera profiles, eleven native device profiles and 716 historical digests');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r->'cameraProfiles') k WHERE k->>'calibration'<>'pending-spec' OR k->'geometry'<>'null'::jsonb),
  'no camera geometry is invented: every profile starts pending its specification');
 PERFORM pg_temp.ok((SELECT bool_and(c->>'buildingAngle'='angled' AND c->>'cameraProfile'='mp-locked-straight' AND c->>'wheels'='straight' AND c->'requirements'='["visible-sky","regional-scenery"]'::jsonb)
   FROM jsonb_array_elements(r->'compositions') c WHERE c->>'family'='cinematic')
  AND (SELECT string_agg(c->>'code'||':'||(c->>'buildingAngle')||':'||(c->>'wheels'),',' ORDER BY c->>'code') FROM jsonb_array_elements(r->'compositions') c WHERE c->>'family'='retail-inventory')
   ='RI-01:straight-on:straight,RI-02:straight-on:turned,RI-03:angled:straight,RI-04:angled:turned',
  'MarketPASS: locked camera, straight wheels, angled background with sky; Retail: building angle and vehicle profile chosen independently');

 -- Design freeze.
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_approved_compositions SET label=''Other'' WHERE code=''MP-01''','42501')
  AND pg_temp.raises('UPDATE public.mp_approved_compositions SET camera_profile=''mp-locked-straight'',building_angle=''straight-on'' WHERE code=''RI-03''','42501')
  AND pg_temp.raises('DELETE FROM public.mp_approved_compositions WHERE code=''RI-04''','42501')
  AND pg_temp.raises('UPDATE public.mp_composition_camera_profiles SET wheels=''turned'' WHERE id=''ri-signature-straight''','42501'),
  'the approved design and camera identity cannot be edited or deleted, even by the table owner');

 -- Enablement.
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_set_composition_enabled(''MP-03'',7,false,''t'')','40001'),'a stale enablement change is refused');
 s:=public.mp_admin_set_composition_enabled('MP-03',1,false,'pilot scope');
 PERFORM pg_temp.ok(s->>'revision'='2' AND (SELECT count(*) FROM public.mp_composition_admin_audit WHERE subject='MP-03' AND reason='pilot scope')=1,'disabling a composition is revisioned and audited');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_composition_admin_audit SET reason=''x''','42501'),'the composition audit is append-only');

 -- Camera geometry: owned by the Super Admin, bounded by the wheel profile.
 PERFORM pg_temp.ok(pg_temp.raises_like('SELECT public.mp_admin_set_camera_geometry(''ri-signature-straight'',1,''{"vehicleYawDeg":30,"cameraHeightM":1.25,"lensMm":70,"steeringDeg":5,"specRef":"spec r1"}'',''t'')','22023','straight')
  AND pg_temp.raises_like('SELECT public.mp_admin_set_camera_geometry(''ri-sport-turned'',1,''{"vehicleYawDeg":30,"cameraHeightM":1.25,"lensMm":70,"steeringDeg":0,"specRef":"spec r1"}'',''t'')','22023','turned')
  AND pg_temp.raises_like('SELECT public.mp_admin_set_camera_geometry(''ri-sport-turned'',1,''{"vehicleYawDeg":30,"cameraHeightM":1.25,"lensMm":70}'',''t'')','22023','geometry')
  AND pg_temp.raises_like('SELECT public.mp_admin_set_camera_geometry(''ri-sport-turned'',1,''{"vehicleYawDeg":"30","cameraHeightM":1.25,"lensMm":70,"steeringDeg":12,"specRef":"s"}'',''t'')','22023','vehicleYawDeg'),
  'straight wheels must be 0 degrees, turned wheels non-zero, and every measurement is required and numeric');
 s:=public.mp_admin_set_camera_geometry('ri-sport-turned',1,'{"vehicleYawDeg":30,"cameraHeightM":1.25,"lensMm":70,"steeringDeg":-12,"specRef":"synthetic test spec"}','test calibration');
 PERFORM pg_temp.ok(s->>'calibration'='calibrated' AND (SELECT steering_deg=-12 AND revision=2 FROM public.mp_composition_camera_profiles WHERE id='ri-sport-turned'),'a complete geometry calibrates the profile');
 s:=public.mp_admin_set_camera_geometry('ri-sport-turned',2,NULL,'back to pending');
 PERFORM pg_temp.ok(s->>'calibration'='pending-spec' AND (SELECT steering_deg IS NULL FROM public.mp_composition_camera_profiles WHERE id='ri-sport-turned'),'NULL returns a profile to pending-spec');

 -- Bindings.
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-02'',''mp-ref02-desktop'',''legacy'')',w.tenant,w.rendition),'22023','exact revision'),'legacy unpinned binding is refused');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''RI-01'',''inventory-oem-classic-3x2'',''t'')',w.tenant,w.rendition),'22023','cross-family')
  AND pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''inventory-oem-classic-3x2'',''t'')',w.tenant,w.rendition),'22023','cross-family')
  AND pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''mp-layered-desktop'',''t'')',w.tenant,w.rendition),'22023','device profile'),
  'a cinematic rendition cannot be bound to a retail composition, a retail device profile or the excluded legacy layered profile');
 -- Test-only: the shared fixture's rendition object is 1600x900, which is no
 -- native profile. The immutable-catalog trigger is lifted for this one rewrite
 -- to 1920x1080 inside the rolled-back transaction, then restored.
 ALTER TABLE public.mp_media_objects DISABLE TRIGGER mp_immutable_catalog_rows;
 UPDATE public.mp_media_objects o SET width=1920,height=1080 FROM public.mp_media_renditions r2 WHERE r2.id=w.rendition AND o.id=r2.object_id;
 ALTER TABLE public.mp_media_objects ENABLE TRIGGER mp_immutable_catalog_rows;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''mp-ref02-ultrawide'',''t'')',w.tenant,w.rendition),'22023','native')
  AND pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''mp-ref02-mobile'',''t'')',w.tenant,w.rendition),'22023','native'),
  'NATIVE: a 1920x1080 master cannot be bound to the ultrawide or phone profile');
 -- Each lineage digest in turn is made historical inside a block that is then rolled back.
 FOR v_part IN SELECT unnest(ARRAY['object','master','background','master-source']) LOOP
  BEGIN
   INSERT INTO public.mp_historical_artwork_digests(sha256,source)
   SELECT CASE v_part WHEN 'object' THEN r2.object_sha WHEN 'master' THEN r2.master_sha WHEN 'background' THEN r2.background_sha ELSE m.source_sha END,'test'
   FROM public.mp_media_renditions r2 JOIN public.mp_vehicle_masters m ON m.id=r2.master_id WHERE r2.id=w.rendition
   ON CONFLICT DO NOTHING;
   PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''mp-ref02-desktop'',''t'')',w.tenant,w.rendition),'42501','historical'),
    'a rendition whose '||v_part||' digest is a historical archive digest cannot become a new production master');
   RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
  EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
  END;
 END LOOP;
 PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.mp_historical_artwork_digests WHERE sha256 IN (SELECT sha256 FROM public.mp_historical_artwork_digests LIMIT 1)','42501')
  AND pg_temp.raises('TRUNCATE public.mp_historical_artwork_digests','42501') AND pg_temp.raises('TRUNCATE public.mp_composition_bindings','42501')
  AND pg_temp.raises('UPDATE public.mp_composition_device_profiles SET width=640 WHERE id=''mp-ref02-ultrawide''','42501'),
  'the historical record, bindings, device profiles and compositions cannot be deleted, truncated or resized');

 -- Dealer setup (as in 90): Tampa, cinematic, MarketPASS channel.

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
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g.revision,rooftop_revision=r2.revision
  FROM public.mp_media_platform_control g, public.mp_media_rooftop_control r2 WHERE g.singleton AND r2.tenant_id=w.tenant AND r2.store_id=w.store AND p.tenant_id=w.tenant AND p.store_id=w.store;
 PERFORM pg_temp.act(NULL);

 -- Resolution: each gate names its reason and falls back; nothing is substituted.
 SELECT count(*) INTO n_approved FROM public.mp_media_review_decisions WHERE decision='approved';
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='no-composition-selected','no composition selected: fallback');
 PERFORM pg_temp.act(mgr::text);
 SELECT (public.mp_dealer_image_studio(w.store)->>'revision')::bigint INTO rev;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''t'')',w.store,rev,
   public.mp_dealer_studio_default_document()||'{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"],"compositions":{"marketpass":"MP-03","retailInventory":"default"}}'),'42501','compositions.marketpass'),
  'a composition the Super Admin disabled cannot be selected');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_dealer_image_studio_save(%L,%s,%L,''t'')',w.store,rev,
   public.mp_dealer_studio_default_document()||'{"compositions":{"marketpass":"MP-02","retailInventory":"default"}}'),'22023','turn on cinematic'),
  'a composition cannot be saved while its family is off or none of its channels is chosen');
 doc:=public.mp_dealer_studio_default_document()||'{"families":{"cinematic":true,"retailInventory":false},"channels":["marketpass"],"compositions":{"marketpass":"MP-02","retailInventory":"default"}}';
 s:=public.mp_dealer_image_studio_save(w.store,rev,doc,'choose MP-02');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='camera-uncalibrated','the locked camera has no geometry yet: fallback');
 PERFORM pg_temp.act(admin);
 PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',1,'{"vehicleYawDeg":30,"cameraHeightM":1.25,"lensMm":70,"steeringDeg":0,"specRef":"synthetic test spec"}','test calibration');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='master-unavailable','no bound master for this device profile: fallback');
 PERFORM pg_temp.act(admin);
 selection:=pg_temp.binding_selection(w.rendition,'MP-02');
 fp:=selection->>'cameraFingerprint';
 PERFORM pg_temp.ok(fp~'^[a-f0-9]{64}$','registered camera has a domain-separated SHA-256 fingerprint');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-02'',''mp-ref02-desktop'',''t'',%L)',w.tenant,w.rendition,selection||'{"cameraRevision":"999"}'),'40001','stale')
  AND pg_temp.raises_like(format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-02'',''mp-ref02-desktop'',''t'',%L)',w.tenant,w.rendition,selection||jsonb_build_object('sha256',repeat('a',64))),'40001','stale'),
  'stale camera revision and mismatched object SHA-256 are rejected');
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-02'',''mp-ref02-desktop'',''t'',%L)',w.tenant,w.rendition,selection),'42501','fingerprint'),
  'a master without exact camera fingerprint is refused');
 -- This fixture has synthetic geometry and no real artwork. Only in this rolled-back
 -- test, simulate the immutable master that a certified ingestion would need.
 ALTER TABLE public.mp_vehicle_masters DISABLE TRIGGER mp_immutable_catalog_rows;
 UPDATE public.mp_vehicle_masters m SET camera_revision=fp FROM public.mp_media_renditions r2 WHERE r2.id=w.rendition AND m.id=r2.master_id;
 ALTER TABLE public.mp_vehicle_masters ENABLE TRIGGER mp_immutable_catalog_rows;
 PERFORM pg_temp.ok(pg_temp.raises_like(format('SELECT public.mp_admin_bind_composition(%L,%L,''MP-02'',''mp-ref02-desktop'',''t'',%L)',w.tenant,w.rendition,selection||'{"approvalRevision":"999"}'),'40001','stale artwork approval'),
  'stale artwork approval revision is rejected');
 s:=pg_temp.bind(w.tenant,w.rendition,'MP-02','mp-ref02-desktop','bind desktop master');
 PERFORM pg_temp.ok(s @> jsonb_build_object('receiptVersion','1','bound',true,'tenantId',w.tenant,'renditionId',w.rendition,
   'sha256',selection->>'sha256','composition','MP-02','deviceProfile','mp-ref02-desktop',
   'cameraFingerprint',selection->>'cameraFingerprint','cameraRevision',selection->>'cameraRevision',
   'compositionRevision',selection->>'compositionRevision','approvalRevision',selection->>'approvalRevision','policyRevision',selection->>'policyRevision')
   AND EXISTS (SELECT 1 FROM public.mp_composition_bindings b WHERE b.tenant_id=w.tenant AND b.rendition_id=w.rendition
    AND b.object_sha=s->>'sha256' AND b.composition_revision::text=s->>'compositionRevision'
    AND b.approval_policy_revision=s->>'policyRevision'),'binding receipt identifies the actual immutable row and all selected revisions');
 PERFORM pg_temp.ok((s->>'bound')::boolean AND s->>'cameraProfile'='mp-locked-straight'
  AND (SELECT count(*) FROM public.mp_composition_admin_audit WHERE subject_kind='binding' AND subject=w.rendition::text)=1,'a binding records the composition, device and camera, and is audited');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT pg_temp.bind(%L,%L,''MP-01'',''mp-ref02-desktop'',''t'')',w.tenant,w.rendition),'23505')
  AND pg_temp.raises('UPDATE public.mp_composition_bindings SET composition_code=''MP-01''','42501')
  AND pg_temp.raises('DELETE FROM public.mp_composition_bindings','42501'),'a binding is immutable');
 PERFORM pg_temp.act(NULL);
 r:=pg_temp.res('marketpass','mp-ref02-desktop');
 PERFORM pg_temp.ok(r->>'status'='available' AND r->>'renditionId'=w.rendition::text AND r->>'composition'='MP-02','the exact composition, device profile and camera resolve to the bound master');
 PERFORM pg_temp.ok((SELECT b.camera_revision=2 AND b.camera_fingerprint=fp AND b.approval_revision=1 AND b.composition_revision=1
  FROM public.mp_composition_bindings b WHERE b.rendition_id=w.rendition),'binding records immutable camera, approval and composition revision pins');
 BEGIN
  PERFORM pg_temp.act(admin);
  PERFORM public.mp_admin_set_camera_geometry('mp-locked-straight',2,'{"vehicleYawDeg":31,"cameraHeightM":1.25,"lensMm":70,"steeringDeg":0,"specRef":"synthetic test spec r2"}','test new revision');
  PERFORM pg_temp.act(NULL);
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='master-unavailable','camera revision change invalidates existing binding');
  RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 BEGIN
  UPDATE public.mp_media_platform_policy SET emergency_shutdown=true WHERE singleton;
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='delivery-closed','emergency shutdown refuses even when delivery flag is true');
  RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 BEGIN
  UPDATE public.mp_dealer_studio_settings SET preference_revision=preference_revision+1 WHERE store_id=w.store AND tenant_id=w.tenant;
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='not-authorized','stale dealer studio preferences cannot authorize delivery');
  RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 UPDATE public.mp_media_platform_control SET delivery=false WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='delivery-closed','with customer delivery closed nothing resolves to artwork');
 UPDATE public.mp_media_platform_control SET delivery=true WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_dealer_studio_settings SET marketpass_facade=''straight-on'' WHERE store_id='''||w.store||'''','23514')
  AND pg_temp.raises('UPDATE public.mp_dealer_studio_settings SET marketpass_facade=''default'' WHERE store_id='''||w.store||'''','23514'),
  'the stored row cannot hold a straight-on MarketPASS facade or a facade that contradicts its composition');
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-mobile')->>'reason'='master-unavailable'
  AND pg_temp.res('marketpass','mp-ref02-mobile')->>'renditionId' IS NULL,'NATIVE: the desktop master is never substituted for the phone profile');
 PERFORM pg_temp.ok(pg_temp.res('marketpass','inventory-oem-classic-3x2')->>'reason'='device-profile-unsupported'
  AND pg_temp.res('marketpass','mp-layered-desktop')->>'reason'='device-profile-unsupported'
  AND pg_temp.res('poster','mp-ref02-desktop')->>'reason'='unknown-channel'
  AND pg_temp.res('customer-room','mp-ref02-desktop')->>'reason'='not-authorized','unsupported device, unknown channel and unauthorized channel all fall back');
 BEGIN
  PERFORM pg_temp.act(admin);
  PERFORM public.mp_admin_set_composition_enabled('MP-02',1,false,'pause');
  PERFORM pg_temp.act(NULL);
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='composition-disabled','a composition the Super Admin disables stops resolving at once');
  PERFORM pg_temp.act(admin);
  PERFORM public.mp_admin_set_composition_enabled('MP-02',2,true,'resume');
  PERFORM pg_temp.act(NULL);
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='master-unavailable','re-enabling a composition does not revive its stale binding');
  RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 -- Test-only second rendition for the exact same tenant/store/stay/channel,
 -- composition and native device. Authentic binding and approval RPCs are
 -- exercised against it; no catalog bindings or revisions are rewritten.
 BEGIN
  b_sha:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex');
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
   VALUES(w.tenant,b_sha,w.tenant::text||'/'||b_sha||'.webp','image/webp',3,1920,1080,statement_timestamp()-interval '1 second')
   RETURNING id INTO bo;
  INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,
   object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
   SELECT x.tenant_id,x.store_id,x.stay_id,x.vin,x.master_id,x.master_sha,x.background_id,x.background_sha,
    bo,b_sha,x.family,x.channel,x.profile,x.source_revision,x.publication_revision,x.media_revision,x.sign_revision,x.compositor_revision,b_sha
   FROM public.mp_media_renditions x WHERE x.id=w.rendition RETURNING id INTO b;
  SELECT object_sha INTO a_sha FROM public.mp_media_renditions WHERE id=w.rendition;
  BEGIN
   PERFORM pg_temp.act(admin);
   r:=public.mp_admin_artwork_replace(w.tenant,'rendition',w.rendition,1,a_sha,b,0,b_sha,'policy',clock_timestamp()+interval '1 hour','fixture A to B');
   PERFORM pg_temp.ok(r->>'oldDecisionRevision'='2' AND r->>'newDecisionRevision'='1','replacement changes approvals, not bindings');
   PERFORM pg_temp.act(NULL);
   r:=pg_temp.res('marketpass','mp-ref02-desktop');
   PERFORM pg_temp.ok(r->>'reason'='master-unavailable' AND r->>'renditionId' IS NULL,'after replacement, B is not selected until bound');
   PERFORM pg_temp.act(admin);
   PERFORM pg_temp.bind(w.tenant,b,'MP-02','mp-ref02-desktop','fixture bind B');
   PERFORM pg_temp.act(NULL);
   PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'renditionId'=b::text,'B is the sole current binding after B is bound');
   PERFORM pg_temp.act(admin);
   rollback_result:=public.mp_admin_artwork_rollback(w.tenant,'rendition',b,1,w.rendition,2,a_sha,'policy',clock_timestamp()+interval '1 hour','fixture approval rollback');
   PERFORM pg_temp.ok(rollback_result->>'previousDecisionRevision'='3' AND rollback_result->>'replacementDecisionRevision'='2'
    AND EXISTS(SELECT 1 FROM public.mp_composition_bindings x WHERE x.rendition_id=w.rendition AND x.approval_revision=1),
    'approval rollback records A revision 3 and leaves its immutable revision-1 binding unchanged');
   PERFORM pg_temp.ok(pg_temp.raises(format('SELECT pg_temp.bind(%L,%L,''MP-02'',''mp-ref02-desktop'',''fixture rebind A'')',w.tenant,w.rendition),'23505'),
    'approval rollback cannot silently rewrite or reinsert A binding');
   PERFORM pg_temp.act(NULL);
   r:=pg_temp.res('marketpass','mp-ref02-desktop');
   PERFORM pg_temp.ok(r->>'status'='fallback' AND r->>'reason'='master-unavailable' AND r->>'fallback'='original-photo-or-neutral'
    AND r->>'renditionId' IS NULL,'after approval rollback the current resolver uses fallback, not A or B');
   RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
  EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
  END;
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'renditionId'=w.rendition::text,'before the duplicate scenario, unchanged A is the only eligible binding');
  PERFORM pg_temp.act(admin);
  r:=public.mp_admin_artwork_approve(w.tenant,'rendition',b,0,b_sha,'policy',clock_timestamp()+interval '1 hour','synthetic','fixture independent approval');
  b_rev:=(r->>'decisionRevision')::bigint;
  PERFORM pg_temp.bind(w.tenant,b,'MP-02','mp-ref02-desktop','fixture competing current B binding');
  PERFORM pg_temp.act(NULL);
  r:=pg_temp.res('marketpass','mp-ref02-desktop');
  PERFORM pg_temp.ok(r->>'status'='fallback' AND r->>'reason'='master-unavailable' AND r->>'fallback'='original-photo-or-neutral'
   AND r->>'renditionId' IS NULL,'two current eligible bindings in the same exact slot fall back, never choose by recency');
  PERFORM pg_temp.act(admin);
  PERFORM public.mp_admin_artwork_revoke(w.tenant,'rendition',b,b_rev,b_sha,'policy','fixture withdraw B');
  PERFORM pg_temp.act(NULL);
  PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'renditionId'=w.rendition::text,
   'A resolves after B is revoked because A approval and binding never changed in the duplicate scenario');
  RAISE EXCEPTION 'probe rollback' USING ERRCODE='MPRB1';
 EXCEPTION WHEN SQLSTATE 'MPRB1' THEN NULL;
 END;
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'status'='available','original binding remains valid before the independent lineage revocation test');
 PERFORM pg_temp.act(admin);
 SELECT r2.background_id INTO bg FROM public.mp_media_renditions r2 WHERE r2.id=w.rendition;
 SELECT coalesce(max(d.decision_revision),0) INTO v FROM public.mp_media_review_decisions d WHERE d.tenant_id=w.tenant AND d.background_id=bg;
 PERFORM public.mp_admin_artwork_revoke(w.tenant,'background',bg,v,repeat('b',64),'policy','licence withdrawn');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.res('marketpass','mp-ref02-desktop')->>'reason'='master-unavailable','a revoked master no longer resolves');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_media_review_decisions WHERE decision='approved')=n_approved,
  'nothing in the composition program approves artwork');
END $$;
ROLLBACK;

-- Scratch database only, after every migration. Synthetic tenants, digests, codes and VIN; no real bytes.
\ir ../marketpass_artwork_exchange/01_fixture.sql
CREATE SCHEMA nd_test;
REVOKE ALL ON SCHEMA nd_test FROM public,anon,authenticated,service_role,sandbox_exec;
INSERT INTO public.mp_test_global_admins(id) VALUES('66000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
CREATE FUNCTION nd_test.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,false) $$;
CREATE FUNCTION nd_test.sha(p text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(p,'UTF8')),'hex') $$;

-- A certified camera target, written as the database owner; certification has its own suite.
INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
 yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by,status,certified_by,certified_at,certification_evidence_sha256)
VALUES('mp-locked-straight',1,'KenCarbiz/marketpass-artwork',repeat('9',40),repeat('6',64),repeat('7',64),'driver-side-front-three-quarter-nose-left',
 38,0.65,70,0,0,'synthetic native delivery target',gen_random_uuid(),'certified',gen_random_uuid(),clock_timestamp(),repeat('8',64));
-- Platform records: Super Admin policy, MarketPASS camera and layouts, through the real commands.
SELECT nd_test.act('66000000-0000-4000-8000-000000000001');
SELECT public.mp_admin_set_platform_policy(0,'{"channels":["marketpass","customer-room","website-vdp"],"conditions":{"new":true,"used":true,"cpo":true},"defaults":{"newMode":"original","usedMode":"original","cpoMode":"original","seasonMode":"year-round"}}','policy');
SELECT public.mp_admin_set_camera_geometry('mp-locked-straight',1,'{"vehicleYawDeg":38,"cameraHeightM":0.65,"lensMm":70,"steeringDeg":0,"specRef":"synthetic test spec"}','synthetic');
INSERT INTO public.mp_composition_camera_evidence(camera_profile,revision,geometry_fingerprint,evidence_ref,evidence_sha256,editor_id,submitted_by,status,reviewed_by,reviewed_at)
SELECT id,revision,public.mp_composition_camera_geometry_fingerprint(id),'synthetic sheet',repeat('5',64),updated_by,updated_by,'approved',gen_random_uuid(),clock_timestamp()
FROM public.mp_composition_camera_profiles WHERE id='mp-locked-straight';
SELECT public.mp_admin_set_marketpass_layouts('new',0,ARRAY['01-overview','07-dealership'],'synthetic');
SELECT public.mp_admin_set_marketpass_layouts('used',0,ARRAY['01-overview'],'synthetic');
SELECT public.mp_admin_set_marketpass_layouts('cpo',0,ARRAY['01-overview'],'synthetic');
SELECT nd_test.act(NULL);
-- The platform owner and one independent reviewer, through the real commands.
INSERT INTO public.mp_generation_owners(user_id) VALUES('66000000-0000-4000-8000-000000000001') ON CONFLICT DO NOTHING;
SELECT public.mp_platform_designate_owner('66000000-0000-4000-8000-000000000001','synthetic platform owner');
SELECT nd_test.act('66000000-0000-4000-8000-000000000001');
SELECT public.mp_provision_reviewer('66000000-0000-4000-8000-000000000002','synthetic independent reviewer',ARRAY['artwork-engineering-certification','oem-evidence-review'],clock_timestamp()+interval '30 days');
SELECT nd_test.act(NULL);
-- Two reviewed configurations, each the real digest of its document.
CREATE FUNCTION nd_test.document(p_trim text,p_paint text,p_roof text DEFAULT NULL) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT jsonb_build_object('schema','mp-generation-configuration-v1','visible_equipment',jsonb_build_array('E1','E2'),'identity',jsonb_build_object('oem','infiniti','model_year',2027,'model','QX60','trim',p_trim,
  'drivetrain','AWD','paint_code',p_paint,'roof_paint_code',p_roof,'body_style','SUV','powertrain_code','P1','appearance_package_code','A1','wheel_code','W21','oem_configuration_code','C1','production_revision','2027')) $$;
CREATE FUNCTION nd_test.cfg(p_which text DEFAULT 'main') RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT public.mp_artwork_configuration_digest(CASE p_which WHEN 'main' THEN nd_test.document('AUTOGRAPH','KAD','G41') ELSE nd_test.document('LUXE','QAB') END) $$;
INSERT INTO public.mp_generation_oem_catalogs(oem,model_year,model,catalog_sha256,source_kind,evidence_ref,pinned_by)
 VALUES('infiniti',2027,'QX60',nd_test.sha('catalog'),'oem-order-guide','synthetic order guide','66000000-0000-4000-8000-000000000001');
INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
 VALUES(nd_test.cfg(),'infiniti',2027,'QX60',nd_test.sha('catalog'),'oem-window-sticker',nd_test.sha('sticker'),'66000000-0000-4000-8000-000000000001'),
  (nd_test.cfg('other'),'infiniti',2027,'QX60',nd_test.sha('catalog'),'oem-window-sticker',nd_test.sha('sticker-2'),'66000000-0000-4000-8000-000000000001');
SELECT nd_test.act('66000000-0000-4000-8000-000000000001');
SELECT public.mp_admin_record_configuration_document(nd_test.document('AUTOGRAPH','KAD','G41')),public.mp_admin_record_configuration_document(nd_test.document('LUXE','QAB'));
SELECT nd_test.act('66000000-0000-4000-8000-000000000002');
SELECT public.mp_review_generation_evidence('catalog',nd_test.sha('catalog')),public.mp_review_generation_evidence('configuration',nd_test.cfg()),public.mp_review_generation_evidence('configuration',nd_test.cfg('other'));
SELECT nd_test.act(NULL);
CREATE FUNCTION nd_test.background(p_code text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT nd_test.sha(CASE WHEN p_code IN ('MP-01','MP-02') THEN 'background-dusk' ELSE 'background' END) $$;
-- The approved daylight and dusk backgrounds for both vehicle positions, written as the database owner; slot registration has its own suite.
INSERT INTO public.mp_generation_slots(manifest_revision,destination,background_version,composition_code,device_profile,width,height,composition_sha,background_sha,status,registered_by,approved_by,evidence_ref)
 SELECT '2026-12-11-r2','marketpass',m.background_version,m.composition_code,m.device_profile,1920,1080,m.composition_sha,nd_test.background(m.composition_code),'approved',gen_random_uuid(),gen_random_uuid(),'synthetic background'
 FROM public.mp_generation_composition_matrix m WHERE m.composition_code IN ('MP-01','MP-02','MP-03','MP-04') AND m.device_profile='mp-ref02-desktop';
-- The reviewer looks at a recorded digest and states what it is.
CREATE FUNCTION nd_test.verify(p_sha text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE g public.mp_artwork_digest_provenance%ROWTYPE; was text:=current_setting('request.jwt.claims',true); r text;
BEGIN
 SELECT * INTO g FROM public.mp_artwork_digest_provenance WHERE sha256=p_sha;
 IF NOT FOUND THEN RAISE EXCEPTION 'fixture digest % was not recorded automatically',p_sha; END IF;
 PERFORM nd_test.act('66000000-0000-4000-8000-000000000002');
 r:=public.mp_reviewer_verify_digest(p_sha,false,g.width,g.height,'synthetic look');
 PERFORM set_config('request.jwt.claims',coalesce(was,''),false);
 RETURN r;
END $$;
SELECT nd_test.verify(nd_test.sha('background')),nd_test.verify(nd_test.sha('background-dusk')),nd_test.verify(nd_test.sha('sticker')),nd_test.verify(nd_test.cfg());

-- A rooftop with one vehicle whose 1920x1080 artwork is approved, bound to p_code (MP-01 dusk centered, MP-02 dusk right, MP-03 daylight centered, MP-04 daylight right), assigned,
-- published, granted and fully recorded. Used and CPO carry this stay's own photograph.
CREATE FUNCTION nd_test.world(p_condition text DEFAULT 'new',p_object text DEFAULT NULL,p_bytes bigint DEFAULT 54,p_beside uuid DEFAULT NULL,p_code text DEFAULT 'MP-03')
RETURNS TABLE(tenant uuid,store uuid,stay uuid,instance uuid,version uuid,rendition uuid,grant_id uuid,approval uuid,photograph uuid,object_sha text,master_sha text,source_sha text,background_sha text,composition_sha text)
LANGUAGE plpgsql AS $$
DECLARE t uuid:=coalesce(p_beside,gen_random_uuid()); uq text:=gen_random_uuid()::text; ap uuid; ph uuid; rv2 text; st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid(); inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid();
 sy uuid; actor uuid:=gen_random_uuid(); admin text:='66000000-0000-4000-8000-000000000001'; mo uuid; bo uuid; ro uuid; master uuid; bg uuid; rend uuid; ver uuid; g uuid;
 v text:=CASE WHEN p_beside IS NULL THEN 'TESTCAR12V4567890' ELSE 'TESTCAR12V4567891' END; fp text:=public.mp_composition_camera_fingerprint('mp-locked-straight'); k text; h text; rv bigint; pr bigint; x text; settings text;
 ms text:=nd_test.sha('master'||uq); bs text:=nd_test.background(p_code); li text:=CASE WHEN p_code IN ('MP-01','MP-02') THEN 'dusk' ELSE 'daylight' END; os text:=coalesce(p_object,nd_test.sha('object'||uq)); src text; ident text:=nd_test.sha('composition'||uq);
BEGIN
 k:=CASE WHEN p_condition='new' THEN 'factory' ELSE 'actual-enhanced' END;
 src:=CASE WHEN p_condition='new' THEN nd_test.sha('sticker') ELSE nd_test.sha('photo'||uq) END;
 PERFORM mpi_test.set_platform(11,true,true,false,true);
 IF p_beside IS NULL THEN
  INSERT INTO public.tenants(id) VALUES(t);
  INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group');
 ELSE SELECT g2.id INTO grp FROM public.dealer_groups g2 WHERE g2.tenant_id=t; END IF;
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Synthetic store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition,year,make,model,trim) VALUES(inv,st,grp,v,p_condition,2027,'Infiniti','QX60','Autograph');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 sy:=public.mp_open_stay(t,st,inv,vi,'native-'||uq);
 IF sy IS NULL OR NOT public.mp_advance_snapshot(t,st,sy,1,'s1','p1','m1') THEN RAISE EXCEPTION 'native fixture scope failed'; END IF;
 PERFORM nd_test.act(admin);
 PERFORM public.mp_set_rooftop_climate(t,st,0,41.76,-72.67,'CT','US','America/New_York','northeast','synthetic normals',1,'verified');
 PERFORM public.mp_admin_set_rooftop_privilege(t,st,0,'grant','synthetic');
 PERFORM public.mp_admin_set_rooftop_families(t,st,1,true,false,'synthetic');
 PERFORM nd_test.act(NULL);
 DELETE FROM public.mp_media_rooftop_control WHERE tenant_id=t AND store_id=st;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass,used_enhancement,cpo) VALUES(t,st,7,true,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,channels)
  VALUES(t,st,3,11,7,'factory','actual-enhanced','actual-enhanced',ARRAY['marketpass']);
 INSERT INTO public.mp_dealer_studio_settings(tenant_id,store_id,preference_revision,channels,cinematic,marketpass_facade,marketpass_composition) VALUES(t,st,3,ARRAY['marketpass'],true,'angled',p_code);
 IF k<>'factory' THEN
  PERFORM nd_test.act(admin);
  ph:=public.mp_admin_intake_vehicle_photograph(sy,src,'image/jpeg',5000,4032,3024,'synthetic dealer upload','synthetic rights');
  PERFORM nd_test.act('66000000-0000-4000-8000-000000000002');
  PERFORM public.mp_reviewer_decide_vehicle_photograph(ph,'approved',v,'synthetic look');
  PERFORM nd_test.act(NULL);
 END IF;
 FOREACH x IN ARRAY ARRAY[ms,bs,os] LOOP
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
   VALUES(t,x,t::text||'/'||x||'.webp','image/webp',CASE WHEN x=os THEN p_bytes ELSE 54 END,1920,1080,statement_timestamp()-interval '1 second') ON CONFLICT DO NOTHING;
 END LOOP;
 SELECT o.id INTO mo FROM public.mp_media_objects o WHERE o.tenant_id=t AND o.sha256=ms;
 SELECT o.id INTO bo FROM public.mp_media_objects o WHERE o.tenant_id=t AND o.sha256=bs;
 SELECT o.id INTO ro FROM public.mp_media_objects o WHERE o.tenant_id=t AND o.sha256=os;
 INSERT INTO public.mp_vehicle_masters(tenant_id,stay_id,store_id,vin,source_kind,source_sha,exact_configuration_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
  VALUES(t,CASE WHEN k<>'factory' THEN sy END,CASE WHEN k<>'factory' THEN st END,CASE WHEN k<>'factory' THEN v END,k,src,CASE WHEN k='factory' THEN nd_test.cfg() END,
   fp,li,'design','proc',nd_test.sha('master-identity'||uq),mo,ms,'synthetic') RETURNING id INTO master;
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
  VALUES(t,'INFINITI','signature-v1','geo','col'||uq,'master',li,'wide-16x9',bo,bs,'synthetic','synthetic') RETURNING id INTO bg;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  VALUES(t,st,sy,v,master,ms,bg,bs,ro,os,'signature-v1','marketpass','wide-16x9','s1','p1','m1','sign','comp',ident) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,background_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(t,master,NULL,NULL,ms,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour'),
   (t,NULL,bg,NULL,bs,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour'),
   (t,NULL,NULL,rend,os,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 PERFORM nd_test.act(admin);
 PERFORM public.mp_admin_bind_composition(t,rend,p_code,'mp-ref02-desktop','synthetic',(SELECT jsonb_build_object('sha256',os,'approvalRevision','1','policyRevision','policy',
   'compositionRevision',c.revision::text,'cameraRevision',q.revision::text,'cameraFingerprint',fp)
  FROM public.mp_approved_compositions c JOIN public.mp_composition_camera_profiles q ON q.id=c.camera_profile WHERE c.code=p_code));
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=sy;
 SELECT c.settings_revision INTO settings FROM public.mp_media_control_context_candidate(t,st,sy,'marketpass') c;
 ver:=public.mp_stage_media_assignment(t,st,sy,'marketpass','wide-16x9',0,rv,'assign',rend,NULL,actor,'synthetic','policy',settings,'s1','p1','m1');
 IF ver IS NULL THEN RAISE EXCEPTION 'native fixture assignment failed'; END IF;
 SELECT q.revision INTO rv FROM public.mp_snapshot_state q WHERE q.stay_id=sy;
 h:=public.mp_publish_snapshot(t,st,sy,rv,'s1','p1','m1',jsonb_build_object('contractVersion','marketpass-shared-1.0.1','vehicle',jsonb_build_object('vin',v),
  'scope',jsonb_build_object('vin',v,'tenantId',t,'storeId',st,'instanceId',vi),'media',jsonb_build_object('hero',NULL)),clock_timestamp()+interval '10 minutes');
 IF h IS NULL THEN RAISE EXCEPTION 'native fixture snapshot not published'; END IF;
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 IF p_beside IS NULL THEN INSERT INTO public.app_entitlements(tenant_id,app_slug,status) VALUES(t,'autofilm','active'),(t,'autolabels','active'); END IF;
 INSERT INTO public.mp_autofilm_rooftop_stores(autofilm_rooftop_id,tenant_id,store_id,enabled) VALUES(gen_random_uuid(),t,st,true);
 g:=public.mp_issue_artwork_placement_grant(t,st,'autofilm','marketpass',clock_timestamp()+interval '1 hour','synthetic');
 IF k='factory' THEN
  INSERT INTO public.mp_appearance_evidence(tenant_id,stay_id,store_id,vin,source_revision,full_configuration_sha,appearance_kind,appearance_sha,profile_revision,evidence_ref,reviewer_ref,upholstery_visibility)
   VALUES(t,sy,st,v,'s1',nd_test.cfg(),'exterior',nd_test.sha('appearance'),'profile','synthetic','synthetic','not-material');
 END IF;
 INSERT INTO public.mp_generation_lineage_edges(child_sha,parent_sha,recorded_by) VALUES(os,ms,actor),(ms,src,actor),(os,bs,actor);
 -- Every digest was recorded by the triggers above; the reviewer then states what each one is.
 FOREACH x IN ARRAY ARRAY[os,ms,ident]||CASE WHEN k<>'factory' THEN ARRAY[src] ELSE ARRAY[]::text[] END LOOP
  rv2:=nd_test.verify(x); IF rv2<>'agrees' THEN RAISE EXCEPTION 'native fixture digest does not verify'; END IF;
 END LOOP;
 PERFORM nd_test.act(admin);
 ap:=public.mp_admin_approve_artwork_delivery(t,rend,os,ms,bs,CASE WHEN p_condition='new' THEN ARRAY['01-overview','07-dealership','03-verified'] ELSE ARRAY['01-overview'] END,'synthetic');
 PERFORM nd_test.act(NULL);
 RETURN QUERY SELECT t,st,sy,vi,ver,rend,g,ap,ph,os,ms,src,bs,ident;
END $$;

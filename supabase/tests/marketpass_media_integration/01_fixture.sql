-- Disposable database only, applied after every migration and after the schema
-- fingerprint is taken. Synthetic tenants and catalog rows; no real bytes.
CREATE SCHEMA mpi_test;
REVOKE ALL ON SCHEMA mpi_test FROM public,anon,authenticated,service_role;
INSERT INTO public.mp_test_global_admins(id) VALUES('66000000-0000-4000-8000-000000000001');

CREATE FUNCTION mpi_test.set_platform(p_revision bigint,p_enabled boolean,p_preparation boolean,p_paid boolean,p_delivery boolean)
RETURNS void LANGUAGE sql AS $$
 UPDATE public.mp_media_platform_control SET revision=p_revision,enabled=p_enabled,preparation=p_preparation,
  paid_generation=p_paid,delivery=p_delivery WHERE singleton $$;

-- A rooftop with one open stay, every grant on, preferences aligned to
-- platform revision p_platform (21 by default), rooftop revision 7, preference revision 3, and a
-- 100 cent budget for December 2026.
CREATE FUNCTION mpi_test.make_scope(p_condition text DEFAULT 'used',p_platform bigint DEFAULT 21)
RETURNS TABLE(tenant uuid,store uuid,stay uuid,instance uuid) LANGUAGE plpgsql AS $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); sy uuid;
BEGIN
 PERFORM mpi_test.set_platform(p_platform,true,true,true,true);
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Integration group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Integration store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,'1HGCM82633A004352',p_condition);
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,'1HGCM82633A004352');
 sy:=public.mp_open_stay(t,st,inv,vi,'integration-'||t::text);
 IF sy IS NULL OR NOT public.mp_advance_snapshot(t,st,sy,1,'s1','p1','m1') THEN RAISE EXCEPTION 'scope fixture failed'; END IF;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,paid_generation,marketpass,used_enhancement)
  VALUES(t,st,7,true,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
  VALUES(t,st,3,p_platform,7,'original','actual-enhanced','original','year-round',ARRAY['marketpass']);
 INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(t,st,'2026-12-01',100,true);
 RETURN QUERY SELECT t,st,sy,vi;
END $$;

CREATE FUNCTION mpi_test.settings(p_tenant uuid,p_store uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT 'mpc1:'||g.revision||':'||r.revision||':'||p.revision FROM public.mp_media_platform_control g,
  public.mp_media_rooftop_control r,public.mp_dealer_media_preferences p
 WHERE g.singleton AND r.tenant_id=p_tenant AND r.store_id=p_store AND p.tenant_id=p_tenant AND p.store_id=p_store $$;

CREATE FUNCTION mpi_test.reserve(p_tenant uuid,p_store uuid,p_stay uuid,p_identity text) RETURNS uuid LANGUAGE sql AS $$
 SELECT public.mp_reserve_controlled_media_job_candidate(p_tenant,p_store,p_stay,'2026-12-01',repeat(p_identity,64),
  'segment-actual-photo','inventory-upsert','s1','p1','m1','policy',mpi_test.settings(p_tenant,p_store),100,'marketpass','actual-enhanced') $$;

-- Turn grants off the way the owner setters do (one revision step) and keep
-- the stored preference aligned, so only the grant, never a stale revision,
-- decides what the next call does. p_what: platform, rooftop, platform-paid,
-- rooftop-paid, both.
CREATE FUNCTION mpi_test.switch_off(p_tenant uuid,p_store uuid,p_what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p_what IN ('platform','both') THEN
  UPDATE public.mp_media_platform_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 ELSIF p_what='platform-paid' THEN
  UPDATE public.mp_media_platform_control SET revision=revision+1,paid_generation=false WHERE singleton;
 END IF;
 IF p_what IN ('rooftop','both') THEN
  UPDATE public.mp_media_rooftop_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,marketpass=false,
   used_enhancement=false WHERE tenant_id=p_tenant AND store_id=p_store;
 ELSIF p_what='rooftop-paid' THEN
  UPDATE public.mp_media_rooftop_control SET revision=revision+1,paid_generation=false WHERE tenant_id=p_tenant AND store_id=p_store;
 END IF;
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g.revision,rooftop_revision=r.revision
  FROM public.mp_media_platform_control g,public.mp_media_rooftop_control r
  WHERE g.singleton AND r.tenant_id=p_tenant AND r.store_id=p_store AND p.tenant_id=p_tenant AND p.store_id=p_store;
END $$;

-- A servable assigned head for a new car on the marketpass channel
-- (platform 11, rooftop 7, preference 3). Single statement by design.
CREATE FUNCTION mpi_test.make_head(p_width integer DEFAULT 1600,p_height integer DEFAULT 900)
RETURNS TABLE(tenant uuid,store uuid,stay uuid,instance uuid,version uuid,rendition uuid) LANGUAGE plpgsql AS $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); sy uuid; actor uuid:=gen_random_uuid();
 mo uuid; bo uuid; ro uuid; master uuid; bg uuid; rend uuid; ver uuid;
 v text:='1HGCM82633A004352'; ms text:=repeat('a',64); bs text:=repeat('b',64); os text:=repeat('c',64);
 src text:=repeat('d',64); cfg text:=repeat('e',64);
BEGIN
 PERFORM mpi_test.set_platform(11,true,true,false,true);
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Head group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Head store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'new');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 sy:=public.mp_open_stay(t,st,inv,vi,'head-'||t::text);
 IF sy IS NULL OR NOT public.mp_advance_snapshot(t,st,sy,1,'s1','p1','m1') THEN RAISE EXCEPTION 'head fixture scope failed'; END IF;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass) VALUES(t,st,7,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,channels)
  VALUES(t,st,3,11,7,'factory',ARRAY['marketpass']);
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(t,ms,t::text||'/'||ms||'.webp','image/webp',3,p_width,p_height,statement_timestamp()-interval '1 second') RETURNING id INTO mo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(t,bs,t::text||'/'||bs||'.webp','image/webp',3,p_width,p_height,statement_timestamp()-interval '1 second') RETURNING id INTO bo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
  VALUES(t,os,t::text||'/'||os||'.webp','image/webp',3,p_width,p_height,statement_timestamp()-interval '1 second') RETURNING id INTO ro;
 INSERT INTO public.mp_vehicle_masters(tenant_id,source_kind,source_sha,exact_configuration_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
  VALUES(t,'factory',src,cfg,'cam','daylight','design','proc',repeat('f',64),mo,ms,'synthetic') RETURNING id INTO master;
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
  VALUES(t,'INFINITI','signature-v1','geo','col','master','daylight','wide-16x9',bo,bs,'synthetic','synthetic') RETURNING id INTO bg;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  VALUES(t,st,sy,v,master,ms,bg,bs,ro,os,'signature-v1','marketpass','wide-16x9','s1','p1','m1','sign','comp',repeat('1',64)) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(t,master,ms,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(t,bg,bs,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(t,rend,os,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 ver:=public.mp_stage_media_assignment(t,st,sy,'marketpass','wide-16x9',0,1,'assign',rend,NULL,actor,'synthetic','policy','mpc1:11:7:3','s1','p1','m1');
 IF ver IS NULL THEN RAISE EXCEPTION 'head fixture assignment failed'; END IF;
 RETURN QUERY SELECT t,st,sy,vi,ver,rend;
END $$;

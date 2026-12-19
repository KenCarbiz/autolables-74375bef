-- CERT3 test-only fixture helpers (schema cert3, owner-only). Disposable databases only.
-- Builds scopes through the chain's own functions (mp_open_stay, mp_advance_snapshot,
-- mp_stage_media_assignment, mp_reserve_controlled_media_job_candidate ...); catalog rows
-- (objects, masters, backgrounds, renditions, reviews) are owner inserts, as in their fixture 69.
\set ON_ERROR_STOP 1
CREATE SCHEMA IF NOT EXISTS cert3;
REVOKE ALL ON SCHEMA cert3 FROM public;
CREATE TABLE IF NOT EXISTS cert3.kv(k text PRIMARY KEY, v text);
CREATE OR REPLACE FUNCTION cert3.put(k text, v text) RETURNS text LANGUAGE sql AS
$$ INSERT INTO cert3.kv VALUES(k,v) ON CONFLICT (k) DO UPDATE SET v=excluded.v RETURNING v $$;
CREATE OR REPLACE FUNCTION cert3.get(k text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT v FROM cert3.kv WHERE kv.k=get.k $$;
CREATE OR REPLACE FUNCTION cert3.vin(n bigint) RETURNS text LANGUAGE sql IMMUTABLE AS
$$ SELECT '1HGCM'||lpad(upper(to_hex(n)),12,'0') $$;
CREATE OR REPLACE FUNCTION cert3.platform_on() RETURNS void LANGUAGE sql AS $$
 UPDATE public.mp_media_platform_control SET revision=greatest(revision,11),enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton $$;
CREATE OR REPLACE FUNCTION cert3.settings(t uuid, st uuid) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT 'mpc1:'||g.revision||':'||r.revision||':'||p.revision FROM public.mp_media_platform_control g, public.mp_media_rooftop_control r, public.mp_dealer_media_preferences p
 WHERE g.singleton AND r.tenant_id=t AND r.store_id=st AND p.tenant_id=t AND p.store_id=st $$;
-- a subscribed store with every control on, preferences current, and a 2026-12 budget
CREATE OR REPLACE FUNCTION cert3.mk_store(p_tenant uuid DEFAULT NULL, p_cap bigint DEFAULT 1000, OUT tenant uuid, OUT store uuid, OUT grp uuid)
LANGUAGE plpgsql AS $$
DECLARE g_rev bigint;
BEGIN
 PERFORM cert3.platform_on();
 SELECT revision INTO g_rev FROM public.mp_media_platform_control WHERE singleton;
 tenant:=coalesce(p_tenant,gen_random_uuid());
 IF p_tenant IS NULL THEN
  INSERT INTO public.tenants(id) VALUES(tenant);
  INSERT INTO public.dealer_groups(tenant_id,name) VALUES(tenant,'cert3 group') RETURNING id INTO grp;
 ELSE SELECT id INTO grp FROM public.dealer_groups WHERE tenant_id=tenant; END IF;
 INSERT INTO public.dealer_stores(group_id,tenant_id,display_name,status,subscription_status) VALUES(grp,tenant,'cert3 store','active','subscribed') RETURNING id INTO store;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,paid_generation,geographic,seasonal,marketpass,customer_room,used_enhancement,representative_used,cpo)
  VALUES(tenant,store,7,true,true,true,true,true,true,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
  VALUES(tenant,store,3,g_rev,7,'factory','actual-enhanced','actual-enhanced','automatic',ARRAY['marketpass','customer-room']);
 INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(tenant,store,'2026-12-01',p_cap,true);
END $$;
CREATE OR REPLACE FUNCTION cert3.mk_car(p_tenant uuid, p_store uuid, p_n bigint, p_cond text DEFAULT 'used', OUT stay uuid, OUT instance uuid, OUT inventory uuid, OUT vin text)
LANGUAGE plpgsql AS $$
DECLARE grp uuid;
BEGIN
 SELECT group_id INTO grp FROM public.dealer_stores WHERE id=p_store;
 vin:=cert3.vin(p_n);
 INSERT INTO public.store_inventory(store_id,group_id,vin,condition) VALUES(p_store,grp,vin,p_cond) RETURNING id INTO inventory;
 INSERT INTO public.vehicle_instances(tenant_id,store_id,vin) VALUES(p_tenant,p_store,vin) RETURNING id INTO instance;
 stay:=public.mp_open_stay(p_tenant,p_store,inventory,instance,'cert3-'||p_n);
 IF stay IS NULL OR NOT public.mp_advance_snapshot(p_tenant,p_store,stay,1,'s1','p1','m1') THEN RAISE EXCEPTION 'cert3 car fixture failed'; END IF;
END $$;
-- factory master + daylight background + approved rendition, assigned head for marketpass/wide-16x9,
-- and a ready facts snapshot (hero null) so the 117300 lookup can return the row.
CREATE OR REPLACE FUNCTION cert3.mk_head(p_tenant uuid, p_store uuid, p_stay uuid, p_obj_sha text, p_bytes bigint,
 p_rights interval DEFAULT interval '1 hour', p_snapshot interval DEFAULT interval '1 hour',
 OUT version uuid, OUT rendition uuid, OUT obj uuid, OUT master uuid, OUT background uuid, OUT rendition_review uuid)
LANGUAGE plpgsql AS $$
DECLARE ms text:=encode(sha256(convert_to('m'||p_tenant::text,'UTF8')),'hex'); bs text:=encode(sha256(convert_to('b'||p_tenant::text,'UTF8')),'hex');
 mo uuid; bo uuid; actor uuid:=gen_random_uuid(); v text; body jsonb; h text; vi uuid; st text;
BEGIN
 SELECT s.vin INTO v FROM public.mp_inventory_stays s WHERE s.id=p_stay;
 st:=cert3.settings(p_tenant,p_store);
 SELECT id INTO mo FROM public.mp_media_objects WHERE tenant_id=p_tenant AND sha256=ms;
 IF mo IS NULL THEN
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
   VALUES(p_tenant,ms,p_tenant::text||'/'||ms||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO mo;
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
   VALUES(p_tenant,bs,p_tenant::text||'/'||bs||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO bo;
  INSERT INTO public.mp_vehicle_masters(tenant_id,source_kind,source_sha,exact_configuration_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
   VALUES(p_tenant,'factory',repeat('d',64),repeat('e',64),'cam','daylight','design','proc',repeat('f',64),mo,ms,'cert3') RETURNING id INTO master;
  INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
   VALUES(p_tenant,'INFINITI','signature-v1','geo','col','master','daylight','wide-16x9',bo,bs,'cert3','cert3') RETURNING id INTO background;
  INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
   VALUES(p_tenant,master,ms,1,'approved',actor,'cert3','policy',clock_timestamp()+p_rights);
  INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
   VALUES(p_tenant,background,bs,1,'approved',actor,'cert3','policy',clock_timestamp()+p_rights);
 ELSE
  SELECT id INTO master FROM public.mp_vehicle_masters WHERE tenant_id=p_tenant AND object_sha=ms;
  SELECT id INTO background FROM public.mp_background_masters WHERE tenant_id=p_tenant AND object_sha=bs;
 END IF;
 SELECT id INTO obj FROM public.mp_media_objects WHERE tenant_id=p_tenant AND sha256=p_obj_sha;
 IF obj IS NULL THEN
  INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
   VALUES(p_tenant,p_obj_sha,p_tenant::text||'/'||p_obj_sha||'.png','image/png',p_bytes,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO obj;
 END IF;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  VALUES(p_tenant,p_store,p_stay,v,master,ms,background,bs,obj,p_obj_sha,'signature-v1','marketpass','wide-16x9','s1','p1','m1','sign','comp',encode(sha256(convert_to(p_stay::text,'UTF8')),'hex')) RETURNING id INTO rendition;
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(p_tenant,rendition,p_obj_sha,1,'approved',actor,'cert3','policy',clock_timestamp()+p_rights) RETURNING id INTO rendition_review;
 version:=public.mp_stage_media_assignment(p_tenant,p_store,p_stay,'marketpass','wide-16x9',0,1,'assign',rendition,NULL,actor,'cert3','policy',st,'s1','p1','m1');
 IF version IS NULL THEN RAISE EXCEPTION 'cert3 head assignment failed'; END IF;
 SELECT instance_id INTO vi FROM public.mp_inventory_stays WHERE id=p_stay;
 body:=jsonb_build_object('contractVersion','marketpass-shared-1.0.1','vehicle',jsonb_build_object('vin',v),'scope',jsonb_build_object('vin',v,'tenantId',p_tenant,'storeId',p_store,'instanceId',vi),'media',jsonb_build_object('hero',NULL));
 h:=encode(sha256(convert_to(body::text,'UTF8')),'hex');
 INSERT INTO public.mp_snapshot_content(stay_id,revision,sha,contract_version,body,expires_at)
  SELECT p_stay,q.revision,h,'marketpass-shared-1.0.1',body,statement_timestamp()+p_snapshot FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay;
 UPDATE public.mp_snapshot_state SET ready_sha=h WHERE stay_id=p_stay;
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
END $$;
-- the exact current lookup row (or none) for a car built by mk_head
CREATE OR REPLACE FUNCTION cert3.lookup(p_tenant uuid, p_store uuid, p_stay uuid, p_version uuid) RETURNS SETOF record LANGUAGE sql STABLE AS $$
 SELECT ROW(l.*) FROM public.mp_private_rendition_lookup_candidate(p_tenant,p_store,p_stay,'marketpass','wide-16x9','policy',cert3.settings(p_tenant,p_store),p_version,'factory',repeat('e',64),repeat('d',64),encode(sha256(convert_to('b'||p_tenant::text,'UTF8')),'hex')) l $$;
CREATE OR REPLACE FUNCTION cert3.servable(p_tenant uuid, p_store uuid, p_stay uuid, p_version uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT count(*)=1 FROM public.mp_private_rendition_lookup_candidate(p_tenant,p_store,p_stay,'marketpass','wide-16x9','policy',cert3.settings(p_tenant,p_store),p_version,'factory',repeat('e',64),repeat('d',64),encode(sha256(convert_to('b'||p_tenant::text,'UTF8')),'hex')) $$;
-- produce a ready facts snapshot (hero null) for the stay's current revision, as a producer would
CREATE OR REPLACE FUNCTION cert3.ready(p_stay uuid, p_ttl interval DEFAULT interval '1 hour') RETURNS void LANGUAGE plpgsql AS $$
DECLARE body jsonb; h text; q record; BEGIN
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=p_stay;
 body:=jsonb_build_object('contractVersion','marketpass-shared-1.0.1','vehicle',jsonb_build_object('vin',q.vin),'scope',jsonb_build_object('vin',q.vin,'tenantId',q.tenant_id,'storeId',q.store_id,'revision',q.revision),'media',jsonb_build_object('hero',NULL));
 h:=encode(sha256(convert_to(body::text,'UTF8')),'hex');
 INSERT INTO public.mp_snapshot_content(stay_id,revision,sha,contract_version,body,expires_at) VALUES(p_stay,q.revision,h,'marketpass-shared-1.0.1',body,statement_timestamp()+p_ttl) ON CONFLICT DO NOTHING;
 UPDATE public.mp_snapshot_state SET ready_sha=h WHERE stay_id=p_stay;
END $$;
CREATE OR REPLACE FUNCTION cert3.snaprev(p_stay uuid) RETURNS bigint LANGUAGE sql STABLE AS $$ SELECT revision FROM public.mp_snapshot_state WHERE stay_id=p_stay $$;
-- concurrency scopes: used car, actual-enhanced paid job ('segment-actual-photo', 100 cents) at a stage
-- stage: none | reserved | claimed | dispatched | zclaimed (zero-cost compose claimed)
CREATE OR REPLACE FUNCTION cert3.cscope(nm text, stage text, p_cap bigint DEFAULT 100, p_cost bigint DEFAULT 100) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s record; c record; j uuid; l uuid; sett text; n bigint; ok boolean;
BEGIN
 SELECT * INTO s FROM cert3.mk_store(NULL,p_cap);
 n:=100000+(SELECT count(*) FROM public.store_inventory);
 SELECT * INTO c FROM cert3.mk_car(s.tenant,s.store,n,'used');
 sett:=cert3.settings(s.tenant,s.store);
 PERFORM cert3.put(nm||'.t',s.tenant::text),cert3.put(nm||'.s',s.store::text),cert3.put(nm||'.stay',c.stay::text),cert3.put(nm||'.vi',c.instance::text),cert3.put(nm||'.inv',c.inventory::text),cert3.put(nm||'.sett',sett);
 IF stage='none' THEN RETURN; END IF;
 IF stage='zclaimed' THEN
  j:=public.mp_reserve_controlled_media_job_candidate(s.tenant,s.store,c.stay,'2026-12-01',encode(sha256(convert_to(nm||'job','UTF8')),'hex'),'compose-approved-master','inventory-upsert','s1','p1','m1','policy',sett,0,'marketpass','actual-enhanced');
 ELSE
  j:=public.mp_reserve_controlled_media_job_candidate(s.tenant,s.store,c.stay,'2026-12-01',encode(sha256(convert_to(nm||'job','UTF8')),'hex'),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy',sett,p_cost,'marketpass','actual-enhanced');
 END IF;
 IF j IS NULL THEN RAISE EXCEPTION 'cscope % reserve failed',nm; END IF;
 PERFORM cert3.put(nm||'.job',j::text);
 IF stage='reserved' THEN RETURN; END IF;
 l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
 IF l IS NULL THEN RAISE EXCEPTION 'cscope % claim failed',nm; END IF;
 PERFORM cert3.put(nm||'.lease',l::text);
 IF stage IN ('claimed','zclaimed') THEN RETURN; END IF;
 ok:=public.mp_stage_media_dispatch(s.tenant,s.store,j,l,'cert3-provider',nm||'-key');
 IF NOT ok THEN RAISE EXCEPTION 'cscope % dispatch failed',nm; END IF;
END $$;
-- re-enable the platform after a writer-driven stop and re-pin every preference to it (test-only owner write)
CREATE OR REPLACE FUNCTION cert3.realign() RETURNS void LANGUAGE sql AS $$
 UPDATE public.mp_media_platform_control SET enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;
 UPDATE public.mp_dealer_media_preferences p SET platform_revision=g.revision FROM public.mp_media_platform_control g WHERE g.singleton;
$$;
-- a new factory car with an approved head, a completed zero-cost local job and an approved local rendition
-- (reviewer differs from the releasing admin), ready for mp_release_local_rendition_candidate
CREATE OR REPLACE FUNCTION cert3.release_scope(nm text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE s record; c record; h record; j uuid; l uuid; o uuid; osha text:=encode(sha256(convert_to(nm||'local','UTF8')),'hex'); r uuid; rr uuid; n bigint;
BEGIN
 SELECT * INTO s FROM cert3.mk_store();
 n:=200000+(SELECT count(*) FROM public.store_inventory);
 SELECT * INTO c FROM cert3.mk_car(s.tenant,s.store,n,'new');
 SELECT * INTO h FROM cert3.mk_head(s.tenant,s.store,c.stay,encode(sha256(convert_to(nm||'head','UTF8')),'hex'),1000);
 j:=public.mp_reserve_controlled_media_job_candidate(s.tenant,s.store,c.stay,'2026-12-01',encode(sha256(convert_to(nm||'job','UTF8')),'hex'),'compose-approved-master','inventory-upsert','s1','p1','m1','policy',cert3.settings(s.tenant,s.store),0,'marketpass','factory');
 l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at) VALUES(s.tenant,osha,s.tenant||'/'||osha||'.png','image/png',1000,1600,900,clock_timestamp()-interval '1 second') RETURNING id INTO o;
 IF NOT public.mp_complete_local_media_candidate(s.tenant,s.store,j,l,o,osha) THEN RAISE EXCEPTION 'release_scope completion failed'; END IF;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
  SELECT tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,o,osha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,encode(sha256(convert_to(nm||'lrend','UTF8')),'hex')
  FROM public.mp_media_renditions WHERE id=h.rendition RETURNING id INTO r;
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(s.tenant,r,osha,1,'approved',gen_random_uuid(),'cert3','policy',clock_timestamp()+interval '1 hour') RETURNING id INTO rr;
 PERFORM cert3.put(nm||'.t',s.tenant::text),cert3.put(nm||'.s',s.store::text),cert3.put(nm||'.stay',c.stay::text),cert3.put(nm||'.vi',c.instance::text),
  cert3.put(nm||'.job',j::text),cert3.put(nm||'.rend',r::text),cert3.put(nm||'.review',rr::text),cert3.put(nm||'.master',h.master::text),cert3.put(nm||'.osha',osha),cert3.put(nm||'.sett',cert3.settings(s.tenant,s.store));
END $$;

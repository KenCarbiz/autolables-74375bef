-- Disposable owner-only synthetic positive and negative gateway metadata fixture.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.gateway_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid; actor uuid:=gen_random_uuid();
 mo uuid; bo uuid; ro uuid; master uuid; bg uuid; rend uuid; ver uuid; h text; body jsonb;
 v text:='1HGCM82633A004352'; ms text:=repeat('a',64); bs text:=repeat('b',64); os text:=repeat('c',64);
 src text:=repeat('d',64); cfg text:=repeat('e',64); expires timestamptz:=statement_timestamp()+interval '10 minutes';
BEGIN
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Synthetic store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'new');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'synthetic-gateway');
 PERFORM pg_temp.gateway_ok(stay IS NOT NULL,'open stay');
 PERFORM pg_temp.gateway_ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'advance');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,marketpass)
 VALUES(t,st,7,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,channels)
 VALUES(t,st,3,11,7,'factory',ARRAY['marketpass']);
 -- These are synthetic, already-verified catalog rows, not real storage bytes.
 -- The entire DO is a single statement: clock_timestamp() during registration
 -- would be later than statement_timestamp() in the gateway's read fence.
 -- Registration behavior is tested separately; keep the real time fence intact.
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,ms,t::text||'/'||ms||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO mo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,bs,t::text||'/'||bs||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO bo;
 INSERT INTO public.mp_media_objects(tenant_id,sha256,storage_key,mime_type,byte_count,width,height,verified_at)
 VALUES(t,os,t::text||'/'||os||'.webp','image/webp',3,1600,900,statement_timestamp()-interval '1 second') RETURNING id INTO ro;
 INSERT INTO public.mp_vehicle_masters(tenant_id,source_kind,source_sha,exact_configuration_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
 VALUES(t,'factory',src,cfg,'cam','daylight','design','proc',repeat('f',64),mo,ms,'synthetic') RETURNING id INTO master;
 INSERT INTO public.mp_background_masters(tenant_id,oem,family,geometry_id,collection_revision,season,lighting,profile,object_id,object_sha,facility_evidence_ref,rights_evidence_ref)
 VALUES(t,'INFINITI','signature-v1','geo','col','master','daylight','wide-16x9',bo,bs,'synthetic','synthetic') RETURNING id INTO bg;
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
 VALUES(t,st,stay,v,master,ms,bg,bs,ro,os,'signature-v1','marketpass','wide-16x9','s1','p1','m1','sign','comp',repeat('1',64)) RETURNING id INTO rend;
 INSERT INTO public.mp_media_review_decisions(tenant_id,master_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,master,ms,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,background_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,bg,bs,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
 VALUES(t,rend,os,1,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour');
 ver:=public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',0,1,'assign',rend,NULL,actor,'synthetic','policy','mpc1:11:7:3','s1','p1','m1');
 PERFORM pg_temp.gateway_ok(ver IS NOT NULL,'synthetic assigned head');
 -- R4: rejection must leave the existing head and snapshot untouched.
 PERFORM pg_temp.gateway_ok(public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,2,'assign',rend,NULL,actor,'stale','policy','mpc1:999:999:999','s1','p1','m1') IS NULL,'invented settings revision denied');
 UPDATE public.mp_media_platform_control SET enabled=false,preparation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.gateway_ok(public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,2,'assign',rend,NULL,actor,'stopped','policy','mpc1:11:7:3','s1','p1','m1') IS NULL,'stopped platform cannot replace head');
 UPDATE public.mp_media_platform_control SET enabled=true,preparation=true,delivery=true WHERE singleton;
 UPDATE public.mp_media_rooftop_control SET marketpass=false WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.gateway_ok(public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,2,'assign',rend,NULL,actor,'channel disabled','policy','mpc1:11:7:3','s1','p1','m1') IS NULL,'rooftop channel disabled');
 UPDATE public.mp_media_rooftop_control SET marketpass=true WHERE tenant_id=t AND store_id=st;
 UPDATE public.mp_dealer_media_preferences SET new_mode='original' WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.gateway_ok(public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,2,'assign',rend,NULL,actor,'wrong source','policy','mpc1:11:7:3','s1','p1','m1') IS NULL,'factory mode withdrawn');
 UPDATE public.mp_dealer_media_preferences SET new_mode='factory' WHERE tenant_id=t AND store_id=st;
 -- Refusals above do not themselves change snapshot or assignment state.
 PERFORM pg_temp.gateway_ok((SELECT revision=2 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id=stay) AND
 (SELECT version_id=ver AND revision=1 FROM public.mp_media_delivery_heads WHERE stay_id=stay AND channel='marketpass' AND profile='wide-16x9')
 AND (SELECT count(*)=1 FROM public.mp_media_delivery_versions WHERE stay_id=stay),'refused assignments preserve head and snapshot');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'unready snapshot denies');
 -- Synthetic facts-only snapshot, not a real approved asset or hero publication.
 body:=jsonb_build_object('contractVersion','marketpass-shared-1.0.1','vehicle',jsonb_build_object('vin',v),'scope',jsonb_build_object('vin',v,'tenantId',t,'storeId',st,'instanceId',vi),'media',jsonb_build_object('hero',NULL));
 h:=encode(sha256(convert_to(body::text,'UTF8')),'hex');
 INSERT INTO public.mp_snapshot_content(stay_id,revision,sha,contract_version,body,expires_at)
 VALUES(stay,2,h,'marketpass-shared-1.0.1',body,expires);
 UPDATE public.mp_snapshot_state SET ready_sha=h WHERE stay_id=stay;
 PERFORM pg_temp.gateway_ok(EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs) x WHERE x.object_sha=os AND x.snapshot_revision=2 AND x.snapshot_sha=h AND x.byte_count=3 AND x.tenant_id=t AND x.eligible_until=expires),'exact current scoped metadata and bounded expiry before suspension');

 -- Subscription changes independently invalidate the snapshot via the store
 -- trigger (116000). Test the current CAS revision, not a stale one, so the
 -- suspended assignment refusal cannot pass solely due to a stale revision.
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=st;
 PERFORM pg_temp.gateway_ok((SELECT revision=3 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id=stay)
 AND (SELECT reason='store' FROM public.mp_snapshot_outbox WHERE stay_id=stay),'suspension invalidates and queues refresh');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'suspended store cannot serve formerly ready snapshot');
 PERFORM pg_temp.gateway_ok(public.mp_stage_media_assignment(t,st,stay,'marketpass','wide-16x9',1,3,'suppress',NULL,NULL,actor,'suspended','policy','mpc1:11:7:3','s1','p1','m1') IS NULL,'suspended rooftop cannot mutate assignment at current snapshot revision');
 PERFORM pg_temp.gateway_ok((SELECT revision=3 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id=stay)
 AND (SELECT version_id=ver AND revision=1 FROM public.mp_media_delivery_heads WHERE stay_id=stay AND channel='marketpass' AND profile='wide-16x9')
 AND (SELECT count(*)=1 FROM public.mp_media_delivery_versions WHERE stay_id=stay),'suspended refusal leaves current snapshot and head unchanged');
 UPDATE public.dealer_stores SET subscription_status='subscribed' WHERE id=st;
 PERFORM pg_temp.gateway_ok((SELECT revision=4 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id=stay)
 AND (SELECT reason='store' FROM public.mp_snapshot_outbox WHERE stay_id=stay)
 AND (SELECT version_id=ver AND revision=1 FROM public.mp_media_delivery_heads WHERE stay_id=stay AND channel='marketpass' AND profile='wide-16x9')
 AND (SELECT count(*)=1 FROM public.mp_media_delivery_versions WHERE stay_id=stay),'resubscription invalidates again without mutating assignment');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'resubscription does not resurrect old ready snapshot');
 -- Only a newly prepared current revision may be read after resubscription.
 INSERT INTO public.mp_snapshot_content(stay_id,revision,sha,contract_version,body,expires_at)
 VALUES(stay,4,h,'marketpass-shared-1.0.1',body,expires);
 UPDATE public.mp_snapshot_state SET ready_sha=h WHERE stay_id=stay;
 PERFORM pg_temp.gateway_ok(EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs) x WHERE x.object_sha=os AND x.snapshot_revision=4 AND x.snapshot_sha=h AND x.byte_count=3 AND x.tenant_id=t AND x.eligible_until=expires),'exact current scoped metadata and bounded expiry after fresh snapshot');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(gen_random_uuid(),st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'wrong tenant denies');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'customer-room','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'wrong channel denies');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',repeat('9',64),src,bs)),'wrong configuration denies');
 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'snapshot pause denies');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 UPDATE public.mp_dealer_media_preferences SET revision=4 WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'preference revision denies');
 UPDATE public.mp_dealer_media_preferences SET revision=3 WHERE tenant_id=t AND store_id=st;
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision)
 VALUES(t,rend,os,2,'revoked',actor,'synthetic','policy');
 PERFORM pg_temp.gateway_ok(NOT EXISTS(SELECT 1 FROM public.mp_private_rendition_lookup_candidate(t,st,stay,'marketpass','wide-16x9','policy','mpc1:11:7:3',ver,'factory',cfg,src,bs)),'revoked digest denies');
END $$;
ROLLBACK;

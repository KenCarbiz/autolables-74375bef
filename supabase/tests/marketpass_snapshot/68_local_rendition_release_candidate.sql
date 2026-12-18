-- Disposable owner-only synthetic scoped release fixture.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.release_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid; actor uuid:=gen_random_uuid();
 mo uuid; bo uuid; ro uuid; master uuid; bg uuid; rend uuid; alt uuid; review_id uuid; job uuid; lease uuid; second_job uuid; second_lease uuid; admin uuid:=gen_random_uuid(); rr text;
 v text:='1HGCM82633A004352'; ms text:=repeat('a',64); bs text:=repeat('b',64); os text:=repeat('c',64);
 src text:=repeat('d',64); cfg text:=repeat('e',64); expires timestamptz:=statement_timestamp()+interval '10 minutes';
BEGIN
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Synthetic store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'new');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'synthetic-gateway');
 PERFORM pg_temp.release_ok(stay IS NOT NULL,'open stay');
 PERFORM pg_temp.release_ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'advance');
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
 SELECT id INTO review_id FROM public.mp_media_review_decisions WHERE rendition_id=rend;
 INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(t,st,'2026-12-01',0,true);
 job:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,'2026-12-01',repeat('2',64),'compose-approved-master','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',0,'marketpass','factory');
 lease:=public.mp_claim_media_job(t,st,job,60);
 PERFORM pg_temp.release_ok(job IS NOT NULL AND lease IS NOT NULL,'local composition lease');
 PERFORM pg_temp.release_ok(public.mp_complete_local_media_candidate(t,st,job,lease,ro,os),'local result held');
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'normal approval does not clear intake');
 PERFORM pg_temp.release_ok(NOT public.mp_release_local_rendition_candidate(t,st,job,rend,review_id,cfg,repeat('3',64),'synthetic','test'),'anonymous release denied');
 INSERT INTO public.mp_test_global_admins(id) VALUES(actor),(admin);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor)::text,true);
 PERFORM pg_temp.release_ok(NOT public.mp_release_local_rendition_candidate(t,st,job,rend,review_id,cfg,repeat('3',64),'synthetic','test'),'same reviewer cannot release');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin)::text,true);
 PERFORM pg_temp.release_ok(NOT public.mp_release_local_rendition_candidate(t,st,job,rend,review_id,repeat('9',64),repeat('3',64),'synthetic','test'),'wrong configuration denied');
 PERFORM pg_temp.release_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_local_release WHERE job_id=job),'denial leaves no release');
 PERFORM pg_temp.release_ok(NOT public.mp_release_local_rendition_candidate(t,st,job,rend,gen_random_uuid(),cfg,repeat('3',64),'synthetic','test'),'wrong review pin denied');
 PERFORM pg_temp.release_ok(public.mp_release_local_rendition_candidate(t,st,job,rend,review_id,cfg,repeat('3',64),'synthetic','test'),'independent admin release recorded');
 PERFORM pg_temp.release_ok(public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'only exact approved rendition is eligible');
 PERFORM pg_temp.release_ok((SELECT state='ready' FROM public.mp_media_jobs WHERE id=job),'local job marked ready candidate');
 PERFORM pg_temp.release_ok(NOT public.mp_release_local_rendition_candidate(t,st,job,rend,review_id,cfg,repeat('3',64),'synthetic','test'),'duplicate release denied');
 INSERT INTO public.mp_media_renditions(tenant_id,store_id,stay_id,vin,master_id,master_sha,background_id,background_sha,object_id,object_sha,family,channel,profile,source_revision,publication_revision,media_revision,sign_revision,compositor_revision,identity_sha)
 VALUES(t,st,stay,v,master,ms,bg,bs,ro,os,'signature-v1','customer-room','wide-16x9','s1','p1','m1','sign','comp',repeat('4',64)) RETURNING id INTO alt;
 PERFORM pg_temp.release_ok(public.mp_record_media_review(t,'rendition',alt,0,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour')=1,'alternate rendition reviewed');
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',alt,os,'policy'),'same digest on another channel remains held');
 second_job:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,'2026-12-01',repeat('5',64),'compose-approved-master','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',0,'marketpass','factory');
 second_lease:=public.mp_claim_media_job(t,st,second_job,60);
 PERFORM pg_temp.release_ok(public.mp_complete_local_media_candidate(t,st,second_job,second_lease,ro,os),'second independent intake');
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'new hold denies previously released digest');
 PERFORM pg_temp.release_ok(public.mp_release_local_rendition_candidate(t,st,second_job,rend,review_id,cfg,repeat('6',64),'synthetic','test'),'second intake independently released');
 PERFORM pg_temp.release_ok(public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'all matching holds cleared for exact rendition');
 UPDATE public.mp_dealer_media_preferences SET revision=4 WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'changed preference denies old release');
 UPDATE public.mp_dealer_media_preferences SET revision=3 WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.release_ok(public.mp_record_media_review(t,'master',master,1,'approved',actor,'synthetic changed','policy',clock_timestamp()+interval '1 hour')=2,'source review advanced');
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'source review change invalidates pinned release');
 PERFORM pg_temp.release_ok(public.mp_record_media_review(t,'rendition',rend,1,'revoked',actor,'synthetic revoked','policy',NULL)=2,'rendition revoked');
 PERFORM pg_temp.release_ok(NOT public.mp_media_approval_current(t,'rendition',rend,os,'policy'),'revocation denies');
 FOREACH rr IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rr) THEN
 PERFORM pg_temp.release_ok(NOT has_table_privilege(rr,'public.mp_media_local_release','SELECT') AND NOT has_table_privilege(rr,'public.mp_media_local_release','INSERT'),'release audit private '||rr);
 PERFORM pg_temp.release_ok(NOT has_function_privilege(rr,'public.mp_release_local_rendition_candidate(uuid,uuid,uuid,uuid,uuid,text,text,text,text)','EXECUTE'),'release command private '||rr);
 END IF;
 END LOOP;
END $$;
ROLLBACK;

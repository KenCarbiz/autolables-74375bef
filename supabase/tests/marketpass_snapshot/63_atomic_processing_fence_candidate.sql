-- Disposable owner-only fixture. No actual provider calls or production data.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.processing_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid; j uuid; j2 uuid; j3 uuid; legacy uuid; lease uuid;
 v text:='1HGCM82633A004352'; p date:='2026-12-01'; rr text;
BEGIN
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Synthetic store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'used');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'synthetic-processing');
 PERFORM pg_temp.processing_ok(stay IS NOT NULL,'open stay');
 PERFORM pg_temp.processing_ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'advance snapshot');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,paid_generation,marketpass,used_enhancement)
 VALUES(t,st,7,true,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
 VALUES(t,st,3,11,7,'original','actual-enhanced','original','year-round',ARRAY['marketpass']);
 INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(t,st,p,1000,true);
 PERFORM pg_temp.processing_ok(public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('a',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'customer-room','actual-enhanced') IS NULL,'wrong channel denied');
 PERFORM pg_temp.processing_ok(public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('a',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','factory') IS NULL,'wrong condition/source denied');
 PERFORM pg_temp.processing_ok(public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('a',64),'segment-actual-photo','season-prewarm','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','actual-enhanced') IS NULL,'season permission required');
 legacy:=public.mp_reserve_media_job(t,st,stay,p,repeat('b',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100);
 PERFORM pg_temp.processing_ok(legacy IS NOT NULL AND public.mp_claim_media_job(t,st,legacy,60) IS NULL,'unbound legacy job cannot claim');
 PERFORM pg_temp.processing_ok(public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('b',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','actual-enhanced') IS NULL,'legacy cannot silently acquire binding');
 PERFORM pg_temp.processing_ok(public.mp_cancel_undispatched_media_job(t,st,legacy),'legacy reservation can be released');
 j:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('c',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','actual-enhanced');
 PERFORM pg_temp.processing_ok(j IS NOT NULL,'reserve authorized job');
 PERFORM pg_temp.processing_ok(public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('c',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','actual-enhanced')=j,'idempotent reservation');
 PERFORM pg_temp.processing_ok((SELECT reserved_cents=100 FROM public.mp_media_budgets WHERE tenant_id=t AND store_id=st AND period_start=p),'no duplicate spend');
 UPDATE public.mp_media_budgets SET frozen=true WHERE tenant_id=t AND store_id=st AND period_start=p;
 PERFORM pg_temp.processing_ok(public.mp_claim_media_job(t,st,j,60) IS NULL,'frozen budget blocks claim');
 UPDATE public.mp_media_budgets SET frozen=false WHERE tenant_id=t AND store_id=st AND period_start=p;
 lease:=public.mp_claim_media_job(t,st,j,60);
 PERFORM pg_temp.processing_ok(lease IS NOT NULL,'authorized lease');
 UPDATE public.mp_media_budgets SET frozen=true WHERE tenant_id=t AND store_id=st AND period_start=p;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j,lease,'test','frozen'),'frozen budget blocks intent');
 UPDATE public.mp_media_budgets SET frozen=false WHERE tenant_id=t AND store_id=st AND period_start=p;
 UPDATE public.mp_media_platform_control SET revision=12,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j,lease,'test','paused'),'global stop blocks intent');
 UPDATE public.mp_media_platform_control SET revision=13,enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;
 UPDATE public.mp_dealer_media_preferences SET revision=4,platform_revision=13 WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j,lease,'test','old'),'old settings cannot resume');
 j2:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('d',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:13:7:4',100,'marketpass','actual-enhanced');
 PERFORM pg_temp.processing_ok(j2 IS NOT NULL,'fresh revision reserves');
 lease:=public.mp_claim_media_job(t,st,j2,60);
 PERFORM pg_temp.processing_ok(lease IS NOT NULL,'fresh revision claims');
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j2,gen_random_uuid(),'test','wrong'),'wrong lease denied');
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=st;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j2,lease,'test','suspended'),'suspended subscription blocks intent');
 UPDATE public.dealer_stores SET subscription_status='subscribed' WHERE id=st;
 PERFORM pg_temp.processing_ok(public.mp_stage_media_dispatch(t,st,j2,lease,'test','one-intent'),'fresh authorized intent');
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j2,lease,'test','another-intent'),'second intent denied');
 PERFORM pg_temp.processing_ok(NOT public.mp_cancel_undispatched_media_job(t,st,j2),'uncertain spend retained');
 j3:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('e',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:13:7:4',100,'marketpass','actual-enhanced');
 lease:=public.mp_claim_media_job(t,st,j3,60);
 PERFORM pg_temp.processing_ok(j3 IS NOT NULL AND lease IS NOT NULL,'lease before custody change');
 UPDATE public.vehicle_instances SET store_id=NULL WHERE id=vi;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j3,lease,'test','custody-lost'),'custody mismatch blocks intent');
 UPDATE public.vehicle_instances SET store_id=st WHERE id=vi;
 UPDATE public.mp_dealer_media_preferences SET revision=5,used_mode='original' WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.processing_ok(NOT public.mp_stage_media_dispatch(t,st,j3,lease,'test','original'),'original mode blocks intent');
 PERFORM pg_temp.processing_ok((SELECT dispatch_key IS NULL FROM public.mp_media_jobs WHERE id=j3),'denial wrote no intent');
 UPDATE public.mp_media_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=j3;
 PERFORM pg_temp.processing_ok(public.mp_cancel_undispatched_media_job(t,st,j3),'expired undispatched lease releases');
 FOREACH rr IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rr) THEN
   PERFORM pg_temp.processing_ok(NOT has_function_privilege(rr,'public.mp_reserve_controlled_media_job_candidate(uuid,uuid,uuid,date,text,text,text,text,text,text,text,text,bigint,text,text)','EXECUTE'),'reserve private '||rr);
   PERFORM pg_temp.processing_ok(NOT has_function_privilege(rr,'public.mp_claim_media_job(uuid,uuid,uuid,integer)','EXECUTE'),'claim private '||rr);
   PERFORM pg_temp.processing_ok(NOT has_function_privilege(rr,'public.mp_stage_media_dispatch(uuid,uuid,uuid,uuid,text,text)','EXECUTE'),'dispatch private '||rr);
  END IF;
 END LOOP;
END $$;
ROLLBACK;

-- Disposable owner-only result intake and accounting fixture.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.intake_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid(); inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid;
 v text:='1HGCM82633A004352'; p date:='2026-12-01'; paid uuid; local_job uuid; stale_job uuid; paid_lease uuid; local_lease uuid; stale_lease uuid;
 obj uuid; local_obj uuid; actor uuid:=gen_random_uuid(); master uuid; rr text; h text:=repeat('a',64); lh text:=repeat('b',64);
BEGIN
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Intake test group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Intake test store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'used');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'result-intake-test');
 PERFORM pg_temp.intake_ok(stay IS NOT NULL AND public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'open stay and advance');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,paid_generation,marketpass,used_enhancement) VALUES(t,st,7,true,true,true,true,true);
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
 VALUES(t,st,3,11,7,'original','actual-enhanced','original','year-round',ARRAY['marketpass']);
 INSERT INTO public.mp_media_budgets(tenant_id,store_id,period_start,cap_cents,enabled) VALUES(t,st,p,100,true);
 obj:=public.mp_register_verified_media_candidate(t,h,'image/webp',3,1600,900);
 local_obj:=public.mp_register_verified_media_candidate(t,lh,'image/webp',3,1600,900);
 INSERT INTO public.mp_vehicle_masters(tenant_id,stay_id,store_id,vin,source_kind,source_sha,camera_revision,lighting,design_revision,processor_revision,identity_sha,object_id,object_sha,rights_evidence_ref)
 VALUES(t,stay,st,v,'actual-enhanced',repeat('c',64),'cam','daylight','design','proc',repeat('d',64),obj,h,'synthetic') RETURNING id INTO master;
 PERFORM pg_temp.intake_ok(public.mp_record_media_review(t,'master',master,0,'approved',actor,'synthetic','policy',clock_timestamp()+interval '1 hour')=1,'synthetic review');
 PERFORM pg_temp.intake_ok(public.mp_media_approval_current(t,'master',master,h,'policy'),'prior digest approved before intake');
 local_job:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('e',64),'compose-approved-master','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',0,'marketpass','actual-enhanced');
 local_lease:=public.mp_claim_media_job(t,st,local_job,60);
 PERFORM pg_temp.intake_ok(local_job IS NOT NULL AND local_lease IS NOT NULL,'zero cost lease');
 PERFORM pg_temp.intake_ok(NOT public.mp_complete_local_media_candidate(t,st,local_job,gen_random_uuid(),local_obj,lh),'wrong local lease denied');
 PERFORM pg_temp.intake_ok(NOT public.mp_complete_local_media_candidate(t,st,local_job,local_lease,local_obj,h),'wrong object digest denied');
 PERFORM pg_temp.intake_ok(public.mp_complete_local_media_candidate(t,st,local_job,local_lease,local_obj,lh),'local result accepted for review only');
 PERFORM pg_temp.intake_ok(NOT public.mp_complete_local_media_candidate(t,st,local_job,local_lease,local_obj,lh),'finished local lease cannot complete twice');
 PERFORM pg_temp.intake_ok((SELECT state='review' AND actual_cost_cents=0 AND dispatch_key IS NULL FROM public.mp_media_jobs WHERE id=local_job),'local job is not ready and incurred zero cost');
 PERFORM pg_temp.intake_ok((SELECT disposition='local-review-required' FROM public.mp_media_result_intake WHERE job_id=local_job),'local review hold');
 PERFORM pg_temp.intake_ok((SELECT reserved_cents=0 AND settled_cents=0 FROM public.mp_media_budgets WHERE tenant_id=t AND store_id=st AND period_start=p),'zero cost ledger unchanged');
 paid:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('f',64),'segment-actual-photo','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',100,'marketpass','actual-enhanced');
 paid_lease:=public.mp_claim_media_job(t,st,paid,60);
 PERFORM pg_temp.intake_ok(public.mp_stage_media_dispatch(t,st,paid,paid_lease,'synthetic','receipt-test'),'paid intent staged');
 stale_job:=public.mp_reserve_controlled_media_job_candidate(t,st,stay,p,repeat('9',64),'compose-approved-master','inventory-upsert','s1','p1','m1','policy','mpc1:11:7:3',0,'marketpass','actual-enhanced');
 stale_lease:=public.mp_claim_media_job(t,st,stale_job,60);
 PERFORM pg_temp.intake_ok(stale_job IS NOT NULL AND stale_lease IS NOT NULL,'local lease before pause');
 UPDATE public.mp_media_platform_control SET revision=12,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.intake_ok(NOT public.mp_complete_local_media_candidate(t,st,stale_job,stale_lease,local_obj,lh),'stale local result denied after pause');
 PERFORM pg_temp.intake_ok(NOT public.mp_settle_media_job(t,st,paid,'wrong','receipt-1',125,obj,h),'wrong dispatch denied');
 PERFORM pg_temp.intake_ok(public.mp_settle_media_job(t,st,paid,'receipt-test','receipt-1',125,obj,h),'liability settles after pause');
 PERFORM pg_temp.intake_ok(public.mp_settle_media_job(t,st,paid,'receipt-test','receipt-1',125,obj,h),'identical receipt idempotent');
 PERFORM pg_temp.intake_ok(NOT public.mp_settle_media_job(t,st,paid,'receipt-test','receipt-1',124,obj,h),'conflicting receipt denied');
 PERFORM pg_temp.intake_ok((SELECT reserved_cents=0 AND settled_cents=125 AND frozen FROM public.mp_media_budgets WHERE tenant_id=t AND store_id=st AND period_start=p),'overage freezes budget exactly once');
 PERFORM pg_temp.intake_ok((SELECT count(*)=1 FROM public.mp_media_budget_events WHERE job_id=paid AND event_kind='overage' AND settled_delta=125),'one overage event');
 PERFORM pg_temp.intake_ok((SELECT disposition='provider-quarantine' FROM public.mp_media_result_intake WHERE job_id=paid),'paid result quarantined independently of settlement');
 PERFORM pg_temp.intake_ok(NOT public.mp_media_approval_current(t,'master',master,h,'policy'),'held digest cannot be used despite existing review');
 PERFORM pg_temp.intake_ok(public.mp_record_media_review(t,'master',master,1,'approved',actor,'new synthetic review','policy',clock_timestamp()+interval '1 hour')=2,'new normal review recorded');
 PERFORM pg_temp.intake_ok(NOT public.mp_media_approval_current(t,'master',master,h,'policy'),'new review cannot bypass hold');
 FOREACH rr IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rr) THEN
 PERFORM pg_temp.intake_ok(NOT has_table_privilege(rr,'public.mp_media_result_intake','SELECT') AND NOT has_table_privilege(rr,'public.mp_media_result_intake','INSERT'),'intake private '||rr);
 PERFORM pg_temp.intake_ok(NOT has_function_privilege(rr,'public.mp_complete_local_media_candidate(uuid,uuid,uuid,uuid,uuid,text)','EXECUTE'),'completion private '||rr);
 END IF;
 END LOOP;
END $$;
ROLLBACK;

-- Disposable group fixtures. No actual dealer or employee data.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
CREATE FUNCTION pg_temp.exec_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
-- Synthetic snapshots test reporting. The earlier ledger and feed suites
-- independently exercise the command and reconciliation paths.
CREATE FUNCTION pg_temp.exec_fixture(p_t uuid,p_s uuid,p_gm uuid,p_status text,p_oem text,p_at timestamptz,p_proof boolean,p_mismatch boolean)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE a uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); rev bigint; approved boolean; assigned boolean; implemented boolean;
BEGIN
 approved:=p_status IN ('approved','assigned','implementation_reported','verified');
 assigned:=p_status IN ('assigned','implementation_reported','verified');
 implemented:=p_status IN ('implementation_reported','verified');
 rev:=CASE WHEN p_status='verified' OR p_mismatch THEN 5 WHEN implemented THEN 4 WHEN assigned THEN 3 WHEN approved OR p_status='rejected' THEN 2 ELSE 1 END;
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at,approved_by,approved_at,assignee_id,implementation_reported_by,implementation_reported_at,implementation_ref,verified_at,verification_observation_id)
 VALUES(a,p_t,p_s,l,'1GCUYDED0PZ123456',p_oem,4999500,4944900,p_status,rev,p_gm,p_at,
 CASE WHEN approved THEN p_gm END,CASE WHEN approved THEN p_at+interval '5 minutes' END,
 CASE WHEN assigned THEN p_gm END,CASE WHEN implemented THEN p_gm END,
 CASE WHEN implemented THEN p_at+interval '15 minutes' END,CASE WHEN implemented THEN 'scratch receipt' END,
 CASE WHEN p_status='verified' THEN p_at+interval '20 minutes' END,
 CASE WHEN p_status='verified' THEN o END);
 INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,1,gen_random_uuid(),p_gm,'submit',p_at,NULL,'submitted','{}','{}');
 IF approved THEN INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,2,gen_random_uuid(),p_gm,'approve',p_at+interval '5 minutes','submitted','approved','{}','{}'); END IF;
 IF assigned THEN INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,3,gen_random_uuid(),p_gm,'assign',p_at+interval '10 minutes','approved','assigned','{}','{}'); END IF;
 IF implemented THEN INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,4,gen_random_uuid(),p_gm,'report_implementation',p_at+interval '15 minutes','assigned','implementation_reported','{}','{}'); END IF;
 IF p_status='rejected' THEN INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,2,gen_random_uuid(),p_gm,'reject',p_at+interval '5 minutes','submitted','rejected','{}','{}'); END IF;
 IF p_status='verified' AND p_proof THEN
  INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,5,gen_random_uuid(),NULL,'feed_match',p_at+interval '20 minutes','implementation_reported','verified',jsonb_build_object('feed_observation_id',o),jsonb_build_object('status','verified'));
 ELSIF p_mismatch THEN
  INSERT INTO public.autospy_pricing_event_candidate VALUES(p_t,p_s,a,5,gen_random_uuid(),NULL,'feed_mismatch',p_at+interval '20 minutes','implementation_reported','implementation_reported',jsonb_build_object('feed_observation_id',o),'{}');
 END IF;
 RETURN a;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; t2 uuid:='b0000000-0000-4000-8000-000000000002';
 s1 uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 s3 uuid:='10000000-0000-4000-8000-000000000003'; s4 uuid:='10000000-0000-4000-8000-000000000004'; foreign_store uuid:='20000000-0000-4000-8000-000000000001';
 gm uuid:='40000000-0000-4000-8000-000000000001'; gm2 uuid:='40000000-0000-4000-8000-000000000002';
 m uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); stamp timestamptz:=statement_timestamp(); a_time timestamptz:=stamp-interval '3 hours';
 r jsonb; q jsonb; out_of_head uuid; from_time timestamptz:=stamp-interval '7 days';
BEGIN
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 (m,t,gm,'general_manager',stamp-interval '1 day'),(m2,t,gm2,'general_manager',stamp-interval '1 day');
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT t,s,m,gm,stamp-interval '1 day','general_manager','read_management',true,gm,stamp+interval '1 day' FROM unnest(ARRAY[s1,s2,s3]) s;
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 VALUES(t,s1,m2,gm2,stamp-interval '1 day','general_manager','read_management',true,gm,stamp+interval '1 day');
 INSERT INTO public.autospy_executive_grant_candidate(tenant_id,user_id,member_id,member_accepted_at,member_role,enabled,granted_by,expires_at)
 VALUES(t,gm,m,stamp-interval '1 day','general_manager',true,gm,stamp+interval '1 day');
 PERFORM public.autospy_deadline_publish_candidate(t,s1,0,gm,60,60,60,60,30,'scratch');
 PERFORM pg_temp.exec_fixture(t,s1,gm,'submitted','CHEVROLET',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'assigned','CHEVROLET',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'implementation_reported','CHEVROLET',a_time,false,true);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'verified','CHEVROLET',a_time,true,false);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'verified','CHEVROLET',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'rejected','CHEVROLET',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t,s2,gm,'approved','CHEVROLET',a_time,false,false);
 out_of_head:=pg_temp.exec_fixture(t,s2,gm,'implementation_reported','CHEVROLET',a_time,false,false);
 -- An inconsistent later event must not be projected beyond the current head.
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s2,out_of_head,5,gen_random_uuid(),NULL,'feed_mismatch',a_time+interval '20 minutes','implementation_reported','implementation_reported',jsonb_build_object('feed_observation_id',gen_random_uuid()),'{}');
 PERFORM pg_temp.exec_fixture(t,s1,gm,'submitted','FORD',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t,s1,gm,'submitted','CHEVROLET',from_time-interval '1 day',false,false);
 PERFORM pg_temp.exec_fixture(t,s4,gm,'submitted','CHEVROLET',a_time,false,false);
 PERFORM pg_temp.exec_fixture(t2,foreign_store,gm,'submitted','CHEVROLET',a_time,false,false);
 r:=public.autospy_executive_report_candidate(gm,t,ARRAY[s1,s2,s3],from_time,stamp);
 q:=r->'totals';
 PERFORM pg_temp.exec_must((q->>'total')::int=8 AND jsonb_array_length(r->'stores')=3,'authorized store and OEM cohort only');
 PERFORM pg_temp.exec_must((q->>'approval_pending')::int=1 AND (q->>'assignment_pending')::int=1 AND (q->>'implementation_pending')::int=1,'distinct pending stages');
 PERFORM pg_temp.exec_must((q->>'implementation_reported')::int=4 AND (q->>'awaiting_verification')::int=2 AND (q->>'verified')::int=1,'reported implementation remains separate from proven verification');
 PERFORM pg_temp.exec_must((q->>'verification_integrity_exceptions')::int=1 AND (q->>'last_recorded_mismatches')::int=1,'missing proof and recorded mismatch explicitly identified');
 PERFORM pg_temp.exec_must((q->>'verification_rate_percent')::numeric=25,'group verification rate uses combined denominator, not average rooftop percentages');
 PERFORM pg_temp.exec_must((q->>'management_overdue')::int=1 AND (q->>'implementation_overdue')::int=1 AND (q->>'verification_overdue')::int=1,'overdue responsibility stays separate');
 PERFORM pg_temp.exec_must((q->>'deadline_unconfigured')::int=2 AND (q->>'deadline_unavailable')::int=1,'missing policy and invalid event head identified');
 PERFORM pg_temp.exec_must((SELECT (x->>'total')::int=0 AND x->>'verification_rate_percent' IS NULL FROM jsonb_array_elements(r->'stores') x WHERE x->>'store_id'=s3::text),'empty rooftop is explicit, not zero-percent performance');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm2,t,ARRAY[s1],from_time,stamp) IS NULL,'management read permission does not confer group permission');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,s4],from_time,stamp) IS NULL,'one unauthorized store denies entire selection');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,foreign_store],from_time,stamp) IS NULL,'cross-tenant selection denied');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,s1],from_time,stamp) IS NULL,'duplicate store rejected');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,NULL::uuid],from_time,stamp) IS NULL,'null store rejected');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[]::uuid[],from_time,stamp) IS NULL,'empty selection rejected');
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1],stamp,from_time) IS NULL,'invalid cohort denied');
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=gm AND store_id=s2;
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,s2],from_time,stamp) IS NULL,'revoked rooftop permission suppresses report');
 UPDATE public.autospy_accountability_grants SET enabled=true WHERE user_id=gm AND store_id=s2;
 UPDATE public.autospy_entitlements SET status='past_due' WHERE rooftop_id=s2::text;
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1,s2],from_time,stamp) IS NULL,'past-due rooftop subscription denies report');
 UPDATE public.autospy_entitlements SET status='active' WHERE rooftop_id=s2::text;
 UPDATE public.autospy_executive_grant_candidate SET enabled=false WHERE tenant_id=t AND user_id=gm;
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1],from_time,stamp) IS NULL,'revoked group permission denies report');
 UPDATE public.autospy_executive_grant_candidate SET enabled=true WHERE tenant_id=t AND user_id=gm;
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 PERFORM pg_temp.exec_must(public.autospy_executive_report_candidate(gm,t,ARRAY[s1],from_time,stamp) IS NULL,'release lock denies report');
 PERFORM pg_temp.exec_must(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) u
 WHERE has_function_privilege(u,'public.autospy_executive_report_candidate(uuid,uuid,uuid[],timestamptz,timestamptz)','EXECUTE')
 OR has_table_privilege(u,'public.autospy_executive_grant_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no application role can invoke candidate or provision group grants');
END $$;
ROLLBACK;

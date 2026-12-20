-- Disposable PostgreSQL only. No delivery or external recipients.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('30000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','general_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','inventory_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','inventory_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000004','general_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT m.tenant_id,CASE WHEN m.user_id='40000000-0000-4000-8000-000000000004' THEN '10000000-0000-4000-8000-000000000002'::uuid ELSE '10000000-0000-4000-8000-000000000001'::uuid END,
 m.id,m.user_id,m.accepted_at,m.role,k.action,true,'40000000-0000-4000-8000-000000000001',now()+interval '1 day'
 FROM public.tenant_members m CROSS JOIN LATERAL unnest(CASE WHEN m.role='general_manager'
 THEN ARRAY['approve','assign','read_management'] ELSE ARRAY['report_implementation','read_assigned'] END) k(action);
CREATE FUNCTION pg_temp.notification_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; t2 uuid:='b0000000-0000-4000-8000-000000000002';
 s uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 gm uuid:='40000000-0000-4000-8000-000000000001'; emp uuid:='40000000-0000-4000-8000-000000000002';
 emp2 uuid:='40000000-0000-4000-8000-000000000003'; sibling_gm uuid:='40000000-0000-4000-8000-000000000004';
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 anchor timestamptz:=statement_timestamp()-interval '10 minutes'; old_anchor timestamptz:=statement_timestamp()-interval '4 hours';
BEGIN
 -- Synthetic ledger rows test the notification projection; inherited tests
 -- certify that only the proposed command functions can admit lifecycle events.
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(c,t,s,gen_random_uuid(),'1GCUYDED0PZ123459','CHEVROLET',4999500,4900000,'submitted',1,gm,old_anchor);
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,c,1,gen_random_uuid(),gm,'submit',old_anchor,NULL,'submitted','{}','{}');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='approval_requested') FROM public.autospy_notification_plan_candidate(t,s,c,statement_timestamp())),'unconfigured store gets ordinary notice but no invented escalation');
 PERFORM public.autospy_deadline_publish_candidate(t,s,0,gm,60,30,60,60,30,'notification fixture');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(a,t,s,gen_random_uuid(),'1GCUYDED0PZ123456','CHEVROLET',4999500,4900000,'submitted',1,gm,anchor),
 (b,t,s,gen_random_uuid(),'1GCUYDED0PZ123457','CHEVROLET',4999500,4900000,'submitted',1,gm,old_anchor);
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,1,gen_random_uuid(),gm,'submit',anchor,NULL,'submitted','{}','{}'),
 (t,s,b,1,gen_random_uuid(),gm,'submit',old_anchor,NULL,'submitted','{}','{}');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=1,'one authorized approval notice');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=0,'repeat scan produces no duplicates');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='approval_requested') FROM public.autospy_notification_current_candidate(t,s,a,gm)),'manager can receive approval request');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,sibling_gm)),'sibling manager cannot receive notice');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s2,a)=0 AND public.autospy_notification_enqueue_candidate(t2,s,a)=0,'wrong scopes cannot enqueue');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_plan_candidate(t,s,a,statement_timestamp()+interval '1 day')),'future as-of denied');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='stage_overdue') FROM public.autospy_notification_plan_candidate(t,s,b,old_anchor+interval '61 minutes')),'overdue selects one urgency');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,b)=1,'overdue approval escalates once');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,b)=0,'escalation deduplicated');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='management_escalation') FROM public.autospy_notification_current_candidate(t,s,b,gm)),'escalation supersedes lower urgency');
 UPDATE public.autospy_pricing_assignment_candidate SET status='approved',revision=2,approved_by=gm,approved_at=anchor+interval '1 minute' WHERE id=a;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,a,2,gen_random_uuid(),gm,'approve',anchor+interval '1 minute','submitted','approved','{}','{}');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,gm)),'old approval notice disappears');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=1,'assignment-required notice');
 UPDATE public.autospy_pricing_assignment_candidate SET status='assigned',revision=3,assignee_id=emp WHERE id=a;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,a,3,gen_random_uuid(),gm,'assign',anchor+interval '2 minutes','approved','assigned','{}','{}');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=1,'assigned employee receives notice');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='implementation_assigned') FROM public.autospy_notification_current_candidate(t,s,a,emp)),'assigned employee only');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,emp2)),'unassigned employee denied');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=4,assignee_id=emp2 WHERE id=a;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,a,4,gen_random_uuid(),gm,'assign',anchor+interval '3 minutes','assigned','assigned','{}','{}');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,emp)),'reassignment suppresses old recipient');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=1,'new assignment episode creates new notice');
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=emp2 AND action='read_assigned';
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,emp2)),'revoked read authority suppresses stored intent');
 UPDATE public.autospy_accountability_grants SET enabled=true WHERE user_id=emp2 AND action='read_assigned';
 UPDATE public.autospy_pricing_assignment_candidate SET status='implementation_reported',revision=5,implementation_reported_by=emp2,
 implementation_reported_at=anchor+interval '4 minutes',implementation_ref='scratch receipt' WHERE id=a;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,a,5,gen_random_uuid(),emp2,'report_implementation',anchor+interval '4 minutes','assigned','implementation_reported','{}','{}');
 PERFORM pg_temp.notification_must(public.autospy_notification_enqueue_candidate(t,s,a)=1,'implementation report produces verification-pending notice only');
 PERFORM pg_temp.notification_must((SELECT count(*)=1 AND bool_and(kind='verification_pending' AND stage='verification') FROM public.autospy_notification_current_candidate(t,s,a,gm)),'management receives feed-pending status');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,emp2)),'implementation notice no longer current');
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,a,gm)),'release disabled suppresses stored notice');
 UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
 UPDATE public.autospy_pricing_assignment_candidate SET status='rejected',revision=2 WHERE id=b;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,b,2,gen_random_uuid(),gm,'reject',old_anchor+interval '2 hours','submitted','rejected','{}','{}');
 PERFORM pg_temp.notification_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(t,s,b,gm)),'closed work suppresses escalation');
 PERFORM pg_temp.notification_must((SELECT count(*)=6 FROM public.autospy_notification_intent_candidate WHERE assignment_id=a OR assignment_id=b),'historical intents retained without duplicates');
 BEGIN
  UPDATE public.autospy_notification_intent_candidate SET kind='stage_overdue' WHERE assignment_id=a;
  RAISE EXCEPTION 'intent mutation succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'passed: immutable intents'; END;
 PERFORM pg_temp.notification_must(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) u
 WHERE has_table_privilege(u,'public.autospy_notification_intent_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_function_privilege(u,'public.autospy_notification_plan_candidate(uuid,uuid,uuid,timestamptz)','EXECUTE')
 OR has_function_privilege(u,'public.autospy_notification_enqueue_candidate(uuid,uuid,uuid)','EXECUTE')
 OR has_function_privilege(u,'public.autospy_notification_current_candidate(uuid,uuid,uuid,uuid)','EXECUTE')),'application roles cannot access proposed notifications');
END $$;
ROLLBACK;

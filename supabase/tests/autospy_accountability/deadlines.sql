-- Disposable database only. Fixed past timestamps make boundary tests deterministic.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
CREATE FUNCTION pg_temp.deadline_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
CREATE FUNCTION pg_temp.deadline_fail(q text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE q;
 EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>expected THEN RAISE EXCEPTION 'failed: %, expected %, got %: %',label,expected,SQLSTATE,SQLERRM; END IF;
  RAISE NOTICE 'passed: %',label; RETURN;
 END;
 RAISE EXCEPTION 'failed: % (unexpected success)',label;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; t2 uuid:='b0000000-0000-4000-8000-000000000002';
 s uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 gm uuid:='40000000-0000-4000-8000-000000000001'; emp uuid:='40000000-0000-4000-8000-000000000002'; emp2 uuid:='40000000-0000-4000-8000-000000000003';
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
 anchor timestamptz:='2026-01-01 12:00:00+00'; r jsonb;
BEGIN
 -- Synthetic ledger events are written by the scratch database owner only;
 -- production event admission is covered by the inherited ledger tests.
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(a,t,s,gen_random_uuid(),'1GCUYDED0PZ123456','CHEVROLET',4999500,4900000,'submitted',1,gm,anchor);
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,a,1,gen_random_uuid(),gm,'submit',anchor,NULL,'submitted','{}','{}');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,a,anchor+interval '1 hour')->>'state'='configuration_required','unconfigured assignment has no invented default');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_publish_candidate(t,s,0,gm,60,30,120,240,30,'initial policy')=1,'first policy published');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_publish_candidate(t,s2,0,gm,120,60,240,480,60,'other rooftop')=1,'separate rooftop policy');
 PERFORM pg_temp.deadline_fail(format('SELECT public.autospy_deadline_publish_candidate(%L,%L,0,%L,60,30,120,240,30,%L)',t2,s,gm,'foreign'),'42501','cross-tenant policy write denied');
 PERFORM pg_temp.deadline_fail(format('SELECT public.autospy_deadline_publish_candidate(%L,%L,0,%L,60,30,120,240,30,%L)',t,s,gm,'stale'),'22023','stale policy revision denied');
 PERFORM pg_temp.deadline_fail(format('SELECT public.autospy_deadline_publish_candidate(%L,%L,1,%L,1,30,120,240,30,%L)',t,s,gm,'invalid'),'23514','invalid interval rejected');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(b,t,s,gen_random_uuid(),'1GCUYDED0PZ123457','CHEVROLET',4999500,4900000,'submitted',1,gm,anchor),
 (c,t,s2,gen_random_uuid(),'1GCUYDED0PZ123458','CHEVROLET',4999500,4900000,'submitted',1,gm,anchor);
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,b,1,gen_random_uuid(),gm,'submit',anchor,NULL,'submitted','{}','{}'),
 (t,s2,c,1,gen_random_uuid(),gm,'submit',anchor,NULL,'submitted','{}','{}');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '59 minutes')->>'state'='on_track','before approval deadline');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '1 hour')->>'state'='due','exact deadline boundary');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '61 minutes')->>'state'='overdue','after deadline boundary');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '90 minutes')->>'state'='escalate','exact escalation boundary');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s2,c,anchor+interval '90 minutes')->>'state'='on_track','second rooftop uses its own policy');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s2,b,anchor+interval '90 minutes') IS NULL,'sibling assignment lookup denied');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t2,s,b,anchor+interval '90 minutes') IS NULL,'cross-tenant assignment lookup denied');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,statement_timestamp()+interval '1 day') IS NULL,'future as-of rejected');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor-interval '1 minute') IS NULL,'pre-creation as-of rejected');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_publish_candidate(t,s,1,gm,180,60,240,480,60,'revised policy')=2,'publish new policy version');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '90 minutes')->>'state'='escalate','existing assignment retains prior policy');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,a,anchor+interval '90 minutes')->>'state'='configuration_required','no implicit retroactive policy');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(d,t,s,gen_random_uuid(),'1GCUYDED0PZ123459','CHEVROLET',4999500,4900000,'submitted',1,gm,anchor);
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,d,1,gen_random_uuid(),gm,'submit',anchor,NULL,'submitted','{}','{}');
 r:=public.autospy_deadline_status_candidate(t,s,d,anchor+interval '90 minutes');
 PERFORM pg_temp.deadline_must(r->>'state'='on_track' AND (r->>'policy_version')::int=2,'new assignment pins revised policy');
 UPDATE public.autospy_pricing_assignment_candidate SET status='approved',revision=2,approved_by=gm,approved_at=anchor+interval '10 minutes' WHERE id=b;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,b,2,gen_random_uuid(),gm,'approve',anchor+interval '10 minutes','submitted','approved','{}','{}');
 r:=public.autospy_deadline_status_candidate(t,s,b,anchor+interval '40 minutes');
 PERFORM pg_temp.deadline_must(r->>'stage'='assignment' AND r->>'state'='due' AND r->>'responsibility'='management','assignment clock starts at approval');
 UPDATE public.autospy_pricing_assignment_candidate SET status='assigned',revision=3,assignee_id=emp WHERE id=b;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,b,3,gen_random_uuid(),gm,'assign',anchor+interval '20 minutes','approved','assigned','{}','{}');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=4,assignee_id=emp2 WHERE id=b;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,b,4,gen_random_uuid(),gm,'assign',anchor+interval '100 minutes','assigned','assigned','{}','{}');
 r:=public.autospy_deadline_status_candidate(t,s,b,anchor+interval '141 minutes');
 PERFORM pg_temp.deadline_must(r->>'stage'='implementation' AND r->>'state'='overdue'
 AND (r->>'started_at')::timestamptz=anchor+interval '20 minutes'
 AND (r->>'current_owner_started_at')::timestamptz=anchor+interval '100 minutes'
 AND r->>'implementation_owner_id'=emp2::text,'reassignment does not reset rooftop clock');
 UPDATE public.autospy_pricing_assignment_candidate SET status='implementation_reported',revision=5,
 implementation_reported_by=emp2,implementation_reported_at=anchor+interval '150 minutes',implementation_ref='scratch receipt' WHERE id=b;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,b,5,gen_random_uuid(),emp2,'report_implementation',anchor+interval '150 minutes','assigned','implementation_reported','{}','{}');
 r:=public.autospy_deadline_status_candidate(t,s,b,anchor+interval '391 minutes');
 PERFORM pg_temp.deadline_must(r->>'stage'='verification' AND r->>'state'='overdue' AND r->>'responsibility'='feed_reconciliation' AND r->>'implementation_owner_id' IS NULL,'feed delay is not implementation delay');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,b,anchor+interval '149 minutes') IS NULL,'historical as-of cannot misstate current status');
 UPDATE public.autospy_pricing_assignment_candidate SET status='rejected',revision=2 WHERE id=d;
 INSERT INTO public.autospy_pricing_event_candidate VALUES(t,s,d,2,gen_random_uuid(),gm,'reject',anchor+interval '10 minutes','submitted','rejected','{}','{}');
 PERFORM pg_temp.deadline_must(public.autospy_deadline_status_candidate(t,s,d,anchor+interval '1 day')->>'state'='closed','closed rejection cannot escalate');
 PERFORM pg_temp.deadline_fail(format('UPDATE public.autospy_deadline_policy_candidate SET approval_minutes=999 WHERE store_id=%L',s),'42501','policy history immutable');
 PERFORM pg_temp.deadline_fail(format('DELETE FROM public.autospy_assignment_deadline_pin_candidate WHERE assignment_id=%L',b),'42501','assignment pin immutable');
 PERFORM pg_temp.deadline_fail('TRUNCATE public.autospy_assignment_deadline_pin_candidate','42501','pin truncate denied');
 PERFORM pg_temp.deadline_must(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) u
 WHERE has_table_privilege(u,'public.autospy_deadline_policy_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege(u,'public.autospy_deadline_head_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege(u,'public.autospy_assignment_deadline_pin_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_function_privilege(u,'public.autospy_deadline_publish_candidate(uuid,uuid,bigint,uuid,integer,integer,integer,integer,integer,text)','EXECUTE')
 OR has_function_privilege(u,'public.autospy_deadline_status_candidate(uuid,uuid,uuid,timestamptz)','EXECUTE')),'no application role can access proposed deadlines');
END $$;
ROLLBACK;

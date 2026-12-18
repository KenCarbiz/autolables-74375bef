-- Disposable PostgreSQL only; all data is fictional.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('30000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','general_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000002','inventory_manager',now()-interval '1 day'),
 ('30000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000003','inventory_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT m.tenant_id,'10000000-0000-4000-8000-000000000001',m.id,m.user_id,m.accepted_at,m.role,k.action,true,
 '40000000-0000-4000-8000-000000000001',now()+interval '1 day'
 FROM public.tenant_members m CROSS JOIN LATERAL unnest(CASE WHEN m.role='general_manager'
 THEN ARRAY['submit','approve','assign','reject','cancel'] ELSE ARRAY['report_implementation'] END) k(action);
INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm) VALUES
 ('50000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','1GCUYDED0PZ123456',49995,'new','active','2026 Chevrolet Silverado'),
 ('50000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000002','1GCUYDED0PZ123457',49995,'new','active','2026 Chevrolet Silverado'),
 ('50000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','1GCUYDED0PZ123458',49995,'new','active','2026 Chevrolet Silverado');

CREATE FUNCTION pg_temp.must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
CREATE FUNCTION pg_temp.must_fail(q text,expected text,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE q;
 EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE<>expected THEN RAISE EXCEPTION 'failed: %, expected %, got %: %',label,expected,SQLSTATE,SQLERRM; END IF;
  RAISE NOTICE 'passed: %',label; RETURN;
 END;
 RAISE EXCEPTION 'failed: % (unexpected success)',label;
END $$;

DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; s uuid:='10000000-0000-4000-8000-000000000001'; sibling uuid:='10000000-0000-4000-8000-000000000002';
 gm uuid:='40000000-0000-4000-8000-000000000001'; emp uuid:='40000000-0000-4000-8000-000000000002'; emp2 uuid:='40000000-0000-4000-8000-000000000003';
 l uuid:='50000000-0000-4000-8000-000000000001'; l2 uuid:='50000000-0000-4000-8000-000000000002'; l3 uuid:='50000000-0000-4000-8000-000000000003';
 a uuid:=gen_random_uuid(); a2 uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); k uuid; r jsonb; original_receipt jsonb;
BEGIN
 r:=public.autospy_pricing_submit_candidate(gm,t,s,'CHEVROLET',a,c,l,4999500,4944900,4950000,'recommendation-1');
 original_receipt:=r;
 PERFORM pg_temp.must(r->>'status'='submitted' AND (r->>'revision')::int=1 AND (r->>'recommended_cents')::bigint=4944900 AND (r->>'submitted_cents')::bigint=4950000,'preserves original recommendation and manager-submitted exact price');
 PERFORM pg_temp.must(public.autospy_pricing_submit_candidate(gm,t,s,'CHEVROLET',a,c,l,4999500,4944900,4950000,'recommendation-1')=original_receipt,'submission retry returns identical receipt');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_submit_candidate(%L,%L,%L,%L,%L,%L,%L,4999500,4944900,4900000,%L)',gm,t,s,'CHEVROLET',a,c,l,'recommendation-1'),'22023','same command cannot change payload');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_submit_candidate(%L,%L,%L,%L,%L,%L,%L,4999500,NULL,4900000,NULL)',gm,t,s,'CHEVROLET',a2,gen_random_uuid(),l),'23505','duplicate open listing rejected');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_submit_candidate(%L,%L,%L,%L,%L,%L,%L,4999500,NULL,4900000,NULL)',gm,t,s,'CHEVROLET',a2,gen_random_uuid(),l2),'22023','sibling rooftop listing rejected');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,1,%L,NULL,NULL,NULL,%L)',emp,t,s,'CHEVROLET',a,gen_random_uuid(),'report_implementation','receipt'),'42501','cannot report implementation before approval and assignment');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,1,%L,4944900,NULL,NULL,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'approve'),'22023','approval must match exact submitted cents');
 UPDATE public.vehicle_listings SET price=49895 WHERE id=l;
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,1,%L,4950000,NULL,NULL,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'approve'),'22023','changed baseline requires reapproval');
 UPDATE public.vehicle_listings SET price=49995 WHERE id=l;
 k:=gen_random_uuid();
 r:=public.autospy_pricing_transition_candidate(gm,t,s,'CHEVROLET',a,k,1,'approve',4950000,NULL,NULL,NULL);
 PERFORM pg_temp.must(r->>'status'='approved' AND (r->>'revision')::int=2,'exact manager approval recorded');
 PERFORM pg_temp.must(public.autospy_pricing_transition_candidate(gm,t,s,'CHEVROLET',a,k,1,'approve',4950000,NULL,NULL,NULL)=r,'transition replay returns original receipt');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,1,%L,NULL,%L,NULL,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'assign',emp),'22023','stale revision rejected');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,2,%L,NULL,%L,NULL,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'assign',gm),'22023','assignee needs explicit implementation grant');
 r:=public.autospy_pricing_transition_candidate(gm,t,s,'CHEVROLET',a,gen_random_uuid(),2,'assign',NULL,emp,NULL,NULL);
 PERFORM pg_temp.must(r->>'status'='assigned' AND r->>'assignee_id'=emp::text,'authorized employee assignment');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,3,%L,NULL,NULL,NULL,%L)',emp2,t,s,'CHEVROLET',a,gen_random_uuid(),'report_implementation','receipt'),'42501','other authorized employee cannot report on this assignment');
 r:=public.autospy_pricing_transition_candidate(gm,t,s,'CHEVROLET',a,gen_random_uuid(),3,'assign',NULL,emp2,'reassigned',NULL);
 PERFORM pg_temp.must(r->>'assignee_id'=emp2::text AND (r->>'revision')::int=4,'reassignment recorded as another revision');
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=emp2;
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,4,%L,NULL,NULL,NULL,%L)',emp2,t,s,'CHEVROLET',a,gen_random_uuid(),'report_implementation','receipt'),'42501','revoked assignee denied');
 UPDATE public.autospy_accountability_grants SET enabled=true WHERE user_id=emp2;
 r:=public.autospy_pricing_transition_candidate(emp2,t,s,'CHEVROLET',a,gen_random_uuid(),4,'report_implementation',NULL,NULL,NULL,'employee-receipt-1');
 PERFORM pg_temp.must(r->>'status'='implementation_reported' AND (r->>'revision')::int=5,'employee completion remains unverified');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,5,%L,NULL,NULL,NULL,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'verify'),'42501','employee cannot verify');
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,5,%L,NULL,NULL,%L,NULL)',gm,t,s,'CHEVROLET',a,gen_random_uuid(),'cancel','skip evidence'),'22023','reported work cannot be cancelled to evade verification');
 PERFORM pg_temp.must((SELECT price=49995 FROM public.vehicle_listings WHERE id=l),'workflow never changes inventory price');
 PERFORM pg_temp.must((SELECT count(*)=5 AND min(revision)=1 AND max(revision)=5 FROM public.autospy_pricing_event_candidate WHERE assignment_id=a),'five contiguous immutable events');
 PERFORM pg_temp.must((SELECT snapshot=original_receipt FROM public.autospy_pricing_event_candidate WHERE assignment_id=a AND revision=1),'historical submitted snapshot preserved');
 PERFORM pg_temp.must_fail(format('UPDATE public.autospy_pricing_event_candidate SET result_status=%L WHERE assignment_id=%L','verified',a),'42501','audit edits prohibited');
 PERFORM pg_temp.must_fail(format('DELETE FROM public.autospy_pricing_event_candidate WHERE assignment_id=%L',a),'42501','audit deletes prohibited');
 PERFORM pg_temp.must_fail('TRUNCATE public.autospy_pricing_event_candidate CASCADE','42501','audit cascading truncate prohibited');
 r:=public.autospy_pricing_submit_candidate(gm,t,s,'CHEVROLET',a2,gen_random_uuid(),l3,4999500,NULL,4900000,NULL);
 PERFORM pg_temp.must_fail(format('SELECT public.autospy_pricing_transition_candidate(%L,%L,%L,%L,%L,%L,1,%L,NULL,NULL,NULL,NULL)',gm,t,s,'CHEVROLET',a2,gen_random_uuid(),'reject'),'22023','rejection requires reason');
 r:=public.autospy_pricing_transition_candidate(gm,t,s,'CHEVROLET',a2,gen_random_uuid(),1,'reject',NULL,NULL,'retain price',NULL);
 PERFORM pg_temp.must(r->>'status'='rejected','manager rejection preserved');
 PERFORM pg_temp.must((SELECT count(*)=2 FROM public.autospy_pricing_event_candidate WHERE assignment_id=a2),'rejection history complete');
 PERFORM pg_temp.must(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) u
 WHERE has_table_privilege(u,'public.autospy_pricing_event_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_table_privilege(u,'public.autospy_pricing_assignment_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
 OR has_function_privilege(u,'public.autospy_pricing_submit_candidate(uuid,uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,bigint,text)','EXECUTE')
 OR has_function_privilege(u,'public.autospy_pricing_transition_candidate(uuid,uuid,uuid,text,uuid,uuid,bigint,text,bigint,uuid,text,text)','EXECUTE')),'application roles cannot read or invoke proposed ledger');
END $$;
ROLLBACK;

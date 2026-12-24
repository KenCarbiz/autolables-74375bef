-- Disposable evidence fixtures only. No provider access or production writes.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
CREATE FUNCTION pg_temp.identity_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; s uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 gm uuid:=gen_random_uuid(); emp uuid:=gen_random_uuid(); other_emp uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
 stamp timestamptz:=statement_timestamp(); r jsonb;
BEGIN
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 VALUES(gen_random_uuid(),t,gm,'general_manager',stamp-interval '1 day'),
 (gen_random_uuid(),t,emp,'inventory_manager',stamp-interval '1 day'),
 (gen_random_uuid(),t,other_emp,'inventory_manager',stamp-interval '1 day');
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT t,s,m.id,m.user_id,m.accepted_at,m.role,CASE WHEN m.user_id=gm THEN 'read_management' ELSE 'read_assigned' END,true,gm,stamp+interval '1 day'
 FROM public.tenant_members m WHERE m.user_id IN (gm,emp,other_emp);
 INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm)
 VALUES(l,t,s,'1GCUYDED0PZ123456',49995,'new','active','2026 Chevrolet Silverado');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at,approved_by,approved_at,assignee_id,implementation_reported_by,implementation_reported_at,implementation_ref)
 VALUES(a,t,s,l,'1GCUYDED0PZ123456','CHEVROLET',4999500,4944900,'implementation_reported',4,gm,stamp-interval '40 minutes',gm,stamp-interval '35 minutes',emp,emp,stamp-interval '30 minutes','private receipt');
 PERFORM set_config('request.jwt.claims','{}',true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s,'CHEVROLET',a) IS NULL,'no authenticated subject denies read');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',gm,'role','authenticated')::text,true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s,'CHEVROLET',a)->>'id'=a::text,'manager claim reads authorized assignment');
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s2,'CHEVROLET',a) IS NULL,'manager claim does not override rooftop');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',emp,'role','authenticated')::text,true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s,'CHEVROLET',a)->>'id'=a::text,'assigned employee claim reads own assignment');
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',other_emp,'role','authenticated','user_id',gm)::text,true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s,'CHEVROLET',a) IS NULL,'unrelated subject cannot substitute manager identity');
 PERFORM set_config('request.jwt.claims','{}',true);
 PERFORM pg_temp.identity_must(NOT has_function_privilege('anon','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE'),'anonymous invocation denied');
 PERFORM pg_temp.identity_must(NOT has_function_privilege('authenticated','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE'),'client execution held pending installed boundary');
 PERFORM pg_temp.identity_must(NOT has_function_privilege('service_role','public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)','EXECUTE'),'service role execution held');
 r:=public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a);
 PERFORM pg_temp.identity_must(r->>'status'='implementation_reported' AND r->>'verification_proven'='false','manager sees report not verified');
 PERFORM pg_temp.identity_must(NOT (r ? 'implementation_ref'),'private receipt omitted');
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(emp,t,s,'CHEVROLET',a)->>'id'=a::text,'assigned employee sees own record');
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(other_emp,t,s,'CHEVROLET',a) IS NULL,'other employee denied');
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(gm,t,s2,'CHEVROLET',a) IS NULL,'sibling store denied');
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(gm,t,s,'INFINITI',a) IS NULL,'wrong OEM denied');
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,5,gen_random_uuid(),NULL,'feed_mismatch',stamp-interval '20 minutes','implementation_reported','implementation_reported',jsonb_build_object('feed_observation_id',gen_random_uuid()),'{}');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=5 WHERE id=a;
 r:=public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a);
 PERFORM pg_temp.identity_must(r->>'status'='implementation_reported' AND r->>'last_feed_result'='feed_mismatch','mismatch stays pending');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=6,status='verified',verified_at=stamp,verification_observation_id=o WHERE id=a;
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a)->>'status'='verification_integrity_exception','unproven verified head rejected');
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,6,gen_random_uuid(),NULL,'feed_match',stamp,'implementation_reported','verified',jsonb_build_object('feed_observation_id',o),'{"status":"verified"}');
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a)->>'verification_proven'='true','matching system event establishes recorded verification');
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=emp;
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',emp,'role','authenticated')::text,true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_self_read_candidate(t,s,'CHEVROLET',a) IS NULL,'revoked subject denied');
 PERFORM set_config('request.jwt.claims','{}',true);
 PERFORM pg_temp.identity_must(public.autospy_assignment_read_candidate(emp,t,s,'CHEVROLET',a) IS NULL,'revoked employee denied');
 PERFORM pg_temp.identity_must(NOT has_function_privilege('authenticated','public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid)','EXECUTE'),'direct client denied');
 PERFORM pg_temp.identity_must(NOT has_function_privilege('service_role','public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid)','EXECUTE'),'service role not granted before integration');
END $$;
ROLLBACK;

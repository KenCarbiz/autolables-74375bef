-- Disposable evidence fixtures only. No provider access or production writes.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active'),
 ('20000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
CREATE FUNCTION pg_temp.queue_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; s uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 foreign_t uuid:='b0000000-0000-4000-8000-000000000002'; foreign_s uuid:='20000000-0000-4000-8000-000000000001'; foreign_gm uuid:=gen_random_uuid();
 gm uuid:=gen_random_uuid(); emp uuid:=gen_random_uuid(); other_emp uuid:=gen_random_uuid();
 a uuid:=gen_random_uuid(); l uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
 stamp timestamptz:=statement_timestamp(); r jsonb; q jsonb; a2 uuid:=gen_random_uuid(); l2 uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 VALUES(gen_random_uuid(),t,gm,'general_manager',stamp-interval '1 day'),
 (gen_random_uuid(),t,emp,'inventory_manager',stamp-interval '1 day'),
 (gen_random_uuid(),t,other_emp,'inventory_manager',stamp-interval '1 day');
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT t,s,m.id,m.user_id,m.accepted_at,m.role,CASE WHEN m.user_id=gm THEN 'read_management' ELSE 'read_assigned' END,true,gm,stamp+interval '1 day'
 FROM public.tenant_members m WHERE m.user_id IN (gm,emp,other_emp);
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES(gen_random_uuid(),foreign_t,foreign_gm,'general_manager',stamp-interval '1 day');
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT foreign_t,foreign_s,m.id,m.user_id,m.accepted_at,m.role,'read_management',true,foreign_gm,stamp+interval '1 day' FROM public.tenant_members m WHERE m.user_id=foreign_gm;
 INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm)
 VALUES(l,t,s,'1GCUYDED0PZ123456',49995,'new','active','2026 Chevrolet Silverado');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at,approved_by,approved_at,assignee_id,implementation_reported_by,implementation_reported_at,implementation_ref)
 VALUES(a,t,s,l,'1GCUYDED0PZ123456','CHEVROLET',4999500,4944900,'implementation_reported',4,gm,stamp-interval '40 minutes',gm,stamp-interval '35 minutes',emp,emp,stamp-interval '30 minutes','private receipt');
 r:=public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a);
 PERFORM pg_temp.queue_must(r->>'status'='implementation_reported' AND r->>'verification_proven'='false','manager sees report not verified');
 PERFORM pg_temp.queue_must(NOT (r ? 'implementation_ref'),'private receipt omitted');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(emp,t,s,'CHEVROLET',a)->>'id'=a::text,'assigned employee sees own record');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(other_emp,t,s,'CHEVROLET',a) IS NULL,'other employee denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(gm,t,s2,'CHEVROLET',a) IS NULL,'sibling store denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(gm,t,s,'INFINITI',a) IS NULL,'wrong OEM denied');
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,5,gen_random_uuid(),NULL,'feed_mismatch',stamp-interval '20 minutes','implementation_reported','implementation_reported',jsonb_build_object('feed_observation_id',gen_random_uuid()),'{}');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=5 WHERE id=a;
 r:=public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a);
 PERFORM pg_temp.queue_must(r->>'status'='implementation_reported' AND r->>'last_feed_result'='feed_mismatch','mismatch stays pending');
 UPDATE public.autospy_pricing_assignment_candidate SET revision=6,status='verified',verified_at=stamp,verification_observation_id=o WHERE id=a;
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a)->>'status'='verification_integrity_exception','unproven verified head rejected');
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,6,gen_random_uuid(),NULL,'feed_match',stamp,'implementation_reported','verified',jsonb_build_object('feed_observation_id',o),'{"status":"verified"}');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(gm,t,s,'CHEVROLET',a)->>'verification_proven'='true','matching system event establishes recorded verification');
 INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm)
 VALUES(l2,t,s,'1GCUYDED0PZ123457',49995,'new','active','2026 Chevrolet Silverado');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at)
 VALUES(a2,t,s,l2,'1GCUYDED0PZ123457','CHEVROLET',4999500,4944900,'submitted',1,gm,stamp-interval '10 minutes');
 q:=public.autospy_assignment_queue_candidate(gm,t,s,'CHEVROLET',1);
 PERFORM pg_temp.queue_must(jsonb_array_length(q->'items')=1 AND q#>>'{items,0,id}'=a2::text AND q->'next_cursor' IS NOT NULL,'bounded queue newest first');
 q:=public.autospy_assignment_queue_candidate(gm,t,s,'CHEVROLET',1,(q#>>'{next_cursor,before_at}')::timestamptz,(q#>>'{next_cursor,before_id}')::uuid);
 PERFORM pg_temp.queue_must(jsonb_array_length(q->'items')=1 AND q#>>'{items,0,id}'=a::text AND q->'next_cursor'='null'::jsonb,'keyset continuation without duplicates');
 q:=public.autospy_assignment_queue_candidate(emp,t,s,'CHEVROLET',100);
 PERFORM pg_temp.queue_must(q->>'scope'='assigned' AND jsonb_array_length(q->'items')=1 AND q#>>'{items,0,id}'=a::text,'employee queue contains only own assignment');
 q:=public.autospy_assignment_queue_candidate(other_emp,t,s,'CHEVROLET',100);
 PERFORM pg_temp.queue_must(jsonb_array_length(q->'items')=0,'authorized empty queue distinct from denial');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(gm,t,s2,'CHEVROLET',100) IS NULL,'wrong rooftop denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(foreign_gm,t,s,'CHEVROLET',a) IS NULL,'foreign manager cannot read victim assignment');
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(foreign_gm,foreign_t,foreign_s,'CHEVROLET',a) IS NULL,'foreign assignment id rejected even in own scope');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(foreign_gm,t,s,'CHEVROLET',100) IS NULL,'foreign manager cannot read victim queue');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(gm,foreign_t,foreign_s,'CHEVROLET',100) IS NULL,'manager cannot read foreign queue');
 q:=public.autospy_assignment_queue_candidate(foreign_gm,foreign_t,foreign_s,'CHEVROLET',100);
 PERFORM pg_temp.queue_must(q->>'scope'='management' AND jsonb_array_length(q->'items')=0,'foreign manager own queue is empty not leaked');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(gm,t,s,'INFINITI',100) IS NULL,'wrong OEM denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(gm,t,s,'CHEVROLET',101) IS NULL,'oversized page denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(gm,t,s,'CHEVROLET',1,stamp,NULL) IS NULL,'partial cursor denied');
 PERFORM pg_temp.queue_must(NOT has_function_privilege('authenticated','public.autospy_assignment_queue_candidate(uuid,uuid,uuid,text,integer,timestamptz,uuid)','EXECUTE'),'client cannot execute queue');
 UPDATE public.autospy_accountability_grants SET enabled=false WHERE user_id=emp;
 PERFORM pg_temp.queue_must(public.autospy_assignment_read_candidate(emp,t,s,'CHEVROLET',a) IS NULL,'revoked employee denied');
 PERFORM pg_temp.queue_must(public.autospy_assignment_queue_candidate(emp,t,s,'CHEVROLET',1) IS NULL,'revoked queue access denied');
 PERFORM pg_temp.queue_must(NOT has_function_privilege('authenticated','public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid)','EXECUTE'),'direct client denied');
 PERFORM pg_temp.queue_must(NOT has_function_privilege('service_role','public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid)','EXECUTE'),'service role not granted before integration');
END $$;
ROLLBACK;

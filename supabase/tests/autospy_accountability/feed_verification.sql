-- Disposable evidence fixtures only. No provider access or production writes.
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','active'),
 ('10000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source)
 SELECT tenant_id,id::text,'CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot' FROM public.dealer_stores;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
CREATE FUNCTION pg_temp.feed_must(p boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'failed: %',label; END IF;
 RAISE NOTICE 'passed: %',label;
END $$;
CREATE FUNCTION pg_temp.feed_fixture(p_t uuid,p_s uuid,p_l uuid,p_seq bigint,p_status text,p_scope text,p_vin text,
 p_provider_listing text,p_basis text,p_currency text,p_cents bigint,p_observed timestamptz,p_anchor timestamptz,p_expires timestamptz)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.autospy_own_feed_run_candidate(id,tenant_id,store_id,source_version,run_sequence,scope_ref,status,started_at,completed_at,receipt_sha256)
 VALUES(r,p_t,p_s,1,p_seq,p_scope,p_status,p_anchor,p_anchor+interval '2 minutes',repeat('a',64));
 INSERT INTO public.autospy_own_feed_observation_candidate(id,run_id,tenant_id,store_id,source_version,listing_id,vin,provider_listing_ref,price_basis,currency,observed_cents,source_observed_at,captured_at,expires_at,observation_sha256)
 VALUES(o,r,p_t,p_s,1,p_l,p_vin,p_provider_listing,p_basis,p_currency,p_cents,p_observed,p_anchor+interval '1 minute',p_expires,repeat('b',64));
 RETURN o;
END $$;
CREATE TEMP TABLE feed_test_ids(t uuid,s uuid,a uuid,gm uuid) ON COMMIT DROP;
DO $$
DECLARE t uuid:='a0000000-0000-4000-8000-000000000001'; s uuid:='10000000-0000-4000-8000-000000000001'; s2 uuid:='10000000-0000-4000-8000-000000000002';
 gm uuid:='40000000-0000-4000-8000-000000000001'; emp uuid:='40000000-0000-4000-8000-000000000002';
 l uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); o uuid; r jsonb;
 v text:='1GCUYDED0PZ123456'; stamp timestamptz:=statement_timestamp(); report_at timestamptz:=stamp-interval '30 minutes'; run_at timestamptz:=stamp-interval '20 minutes'; expiry timestamptz:=stamp+interval '1 hour';
BEGIN
 INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at)
 VALUES(gen_random_uuid(),t,gm,'general_manager',stamp-interval '1 day');
 INSERT INTO public.autospy_accountability_grants(tenant_id,store_id,member_id,user_id,member_accepted_at,member_role,action,enabled,granted_by,expires_at)
 SELECT t,s,m.id,gm,m.accepted_at,m.role,k,true,gm,stamp+interval '1 day'
 FROM public.tenant_members m CROSS JOIN unnest(ARRAY['read_management','approve']) k WHERE m.user_id=gm;
 PERFORM public.autospy_deadline_publish_candidate(t,s,0,gm,60,60,60,60,30,'scratch policy');
 INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm)
 VALUES(l,t,s,v,49995,'new','active','2026 Chevrolet Silverado');
 INSERT INTO public.autospy_pricing_assignment_candidate(id,tenant_id,store_id,listing_id,vin,oem,original_cents,submitted_cents,status,revision,submitted_by,submitted_at,approved_by,approved_at,assignee_id,implementation_reported_by,implementation_reported_at,implementation_ref)
 VALUES(a,t,s,l,v,'CHEVROLET',4999500,4944900,'implementation_reported',4,gm,report_at-interval '10 minutes',gm,report_at-interval '5 minutes',emp,emp,report_at,'employee receipt');
 INSERT INTO public.autospy_pricing_event_candidate VALUES
 (t,s,a,1,gen_random_uuid(),gm,'submit',report_at-interval '10 minutes',NULL,'submitted','{}','{}'),
 (t,s,a,2,gen_random_uuid(),gm,'approve',report_at-interval '5 minutes','submitted','approved','{}','{}'),
 (t,s,a,3,gen_random_uuid(),gm,'assign',report_at-interval '2 minutes','approved','assigned','{}','{}'),
 (t,s,a,4,gen_random_uuid(),emp,'report_implementation',report_at,'assigned','implementation_reported','{}','{}');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='source_unavailable','no source means no verification');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s2,a,4) IS NULL,'sibling assignment rejected');
 INSERT INTO public.autospy_own_feed_source_candidate VALUES(t,s,1,'marketcheck_syndication','verified-own-scope',true,stamp+interval '1 day',3600,86400);
 BEGIN
  INSERT INTO public.autospy_own_feed_source_candidate VALUES(t,s2,1,'marketcheck_syndication','verified-own-scope',true,stamp+interval '1 day',3600,86400);
  RAISE EXCEPTION 'duplicate source allowed';
 EXCEPTION WHEN unique_violation THEN RAISE NOTICE 'passed: duplicate enabled provider scope rejected'; END;
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='listing_mapping_unavailable','no listing mapping');
 INSERT INTO public.autospy_own_feed_listing_pin_candidate VALUES(t,s,1,l,v,'own-listing-1');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='current_run_unavailable','no completed run');
 PERFORM pg_temp.feed_fixture(t,s,l,1,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,report_at,run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='observation_unavailable','source timestamp must follow implementation');
 PERFORM pg_temp.feed_fixture(t,s,l,2,'complete','verified-own-scope',v,'own-listing-1','conditional','USD',4944900,run_at,run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='observation_unavailable','conditional price rejected');
 PERFORM pg_temp.feed_fixture(t,s,l,3,'complete','verified-own-scope',v,'other-listing','advertised','USD',4944900,run_at,run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='observation_unavailable','provider listing identity required');
 PERFORM pg_temp.feed_fixture(t,s,l,4,'complete','wrong-scope',v,'own-listing-1','advertised','USD',4944900,run_at,run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='current_run_unavailable','wrong provider scope rejected');
 PERFORM pg_temp.feed_fixture(t,s,l,5,'complete','verified-own-scope',v,'own-listing-1','advertised','CAD',4944900,run_at,run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='observation_unavailable','currency must match');
 PERFORM pg_temp.feed_fixture(t,s,l,6,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,run_at,run_at,stamp-interval '1 minute');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,4)->>'reason'='observation_unavailable','expired evidence rejected');
 o:=pg_temp.feed_fixture(t,s,l,7,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4999500,run_at,run_at,expiry);
 r:=public.autospy_feed_reconcile_candidate(t,s,a,4);
 PERFORM pg_temp.feed_must(r->>'state'='price_mismatch' AND (r->>'revision')::int=5,'mismatch is recorded but not verified');
 PERFORM pg_temp.feed_must((SELECT status='implementation_reported' AND verified_at IS NULL FROM public.autospy_pricing_assignment_candidate WHERE id=a),'mismatch leaves work open');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,5)->>'state'='already_reconciled','same observation is inert');
 PERFORM pg_temp.feed_fixture(t,s,l,8,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,run_at-interval '1 minute',run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,5)->>'reason'='out_of_order_observation','late older match rejected');
 PERFORM pg_temp.feed_fixture(t,s,l,9,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,run_at+interval '1 minute',run_at,expiry);
 PERFORM pg_temp.feed_fixture(t,s,l,10,'partial','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,run_at+interval '1 minute',run_at,expiry);
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,5)->>'reason'='current_run_unavailable','newer partial run blocks fallback');
 o:=pg_temp.feed_fixture(t,s,l,11,'complete','verified-own-scope',v,'own-listing-1','advertised','USD',4944900,run_at+interval '1 minute',run_at,expiry);
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,5)->>'reason'='authority_unavailable','release off denies reconciliation');
 UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
 r:=public.autospy_feed_reconcile_candidate(t,s,a,5);
 PERFORM pg_temp.feed_must(r->>'state'='verified' AND (r->>'revision')::int=6,'only exact fresh authorized evidence verifies');
 PERFORM pg_temp.feed_must((SELECT status='verified' AND verification_observation_id=o AND verified_at IS NOT NULL FROM public.autospy_pricing_assignment_candidate WHERE id=a),'durable verified record');
 PERFORM pg_temp.feed_must(public.autospy_feed_reconcile_candidate(t,s,a,6)->>'state'='verified','closed assignment is inert');
 PERFORM pg_temp.feed_must((SELECT count(*)=2 AND bool_and(actor_id IS NULL) FROM public.autospy_pricing_event_candidate WHERE assignment_id=a AND event_type IN ('feed_match','feed_mismatch')),'independent system events cannot masquerade as staff');
 PERFORM pg_temp.feed_must((SELECT bool_and(NOT (request ? 'observed_cents')) FROM public.autospy_pricing_event_candidate WHERE assignment_id=a),'no raw observed price retained in permanent events');
 PERFORM pg_temp.feed_must((SELECT price=49995 FROM public.vehicle_listings WHERE id=l),'verification never writes inventory');
 BEGIN
  UPDATE public.autospy_own_feed_observation_candidate SET observed_cents=4999500 WHERE id=o;
  RAISE EXCEPTION 'evidence update succeeded';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'passed: evidence immutable'; END;
 PERFORM pg_temp.feed_must(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) u
 WHERE has_function_privilege(u,'public.autospy_feed_reconcile_candidate(uuid,uuid,uuid,bigint)','EXECUTE')
 OR has_table_privilege(u,'public.autospy_own_feed_observation_candidate','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'application roles cannot admit or reconcile evidence');
 INSERT INTO feed_test_ids VALUES(t,s,a,gm);
END $$;
SELECT pg_temp.feed_must(public.autospy_deadline_status_candidate(t,s,a,statement_timestamp())->>'state'='closed','verified work closes deadlines') FROM feed_test_ids;
SELECT pg_temp.feed_must((SELECT count(*)=0 FROM public.autospy_notification_current_candidate(f.t,f.s,f.a,f.gm)),'verified work suppresses outstanding notices') FROM feed_test_ids f;
ROLLBACK;

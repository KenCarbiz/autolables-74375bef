-- Disposable, committed scene for SQL concurrency and the real TS RPC adapter.
-- Everything is synthetic. No HTTP, secrets, paid requests, sends or hosted DB.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'morning fixture requires disposable autospy_test as postgres';
 END IF;
 IF EXISTS(SELECT 1 FROM public.tenants WHERE id='e8100000-0000-4000-8000-000000000001') THEN
  RAISE EXCEPTION 'morning fixture requires a fresh dedicated scene';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS dblink;
BEGIN;
SET LOCAL TimeZone='UTC';
INSERT INTO public.tenants(id) VALUES
 ('e8100000-0000-4000-8000-000000000001'),('e8100000-0000-4000-8000-000000000002');
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('e8100000-0000-4000-8000-000000000011','e8100000-0000-4000-8000-000000000001','active'),
 ('e8100000-0000-4000-8000-000000000012','e8100000-0000-4000-8000-000000000001','active'),
 ('e8100000-0000-4000-8000-000000000013','e8100000-0000-4000-8000-000000000002','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('e8100000-0000-4000-8000-000000000021','e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000031','owner',now()-interval '1 day'),
 ('e8100000-0000-4000-8000-000000000022','e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000032','general_manager',now()-interval '1 day'),
 ('e8100000-0000-4000-8000-000000000023','e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000033','sales_manager',now()-interval '1 day'),
 ('e8100000-0000-4000-8000-000000000024','e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000034','sales_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011','CHEVROLET','autospy','active',now()+interval '2 days','operator_pilot');
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
 VALUES('marketcheck','morning-v2-synthetic-contract',true,now()+interval '18 hours',86400)
 ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=excluded.shared_cache_allowed,
 valid_until=excluded.valid_until,retention_seconds=excluded.retention_seconds;
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('e8100000-0000-4000-8000-000000000041','e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011','CHEVROLET','active');
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises)
 SELECT 'morning-v2-dealer-'||i,'marketcheck','morning_v2_provider_'||i,'Synthetic Chevrolet '||i,ARRAY['CHEVROLET']
 FROM generate_series(1,5) i;
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state)
 SELECT 'e8100000-0000-4000-8000-000000000041','morning-v2-dealer-'||i,CASE WHEN i=1 THEN 'active' ELSE 'pending' END
 FROM generate_series(1,5) i;
SELECT set_config('request.jwt.claims','{"sub":"e8100000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_management_grant_provision_candidate(
 'e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011','CHEVROLET',
 ('e8100000-0000-4000-8000-0000000000'||i)::uuid,'read_management',now()+interval '1 day',0,
 ('e8110000-0000-4000-8000-0000000000'||i)::uuid,'Synthetic morning fixture explicit employee grant')
 FROM generate_series(21,23) i;

-- Real V2 claim + transactional manifest. Five selected rooftops, one fresh
-- competitor, four pending. Zero change events is deliberate, not empty data.
SELECT public.autospy_v2_claim_collection('e8100000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','e8100000-0000-4000-8000-000000000091',(now() AT TIME ZONE 'UTC')::date);
SELECT public.autospy_v2_persist_scoped_run('e8100000-0000-4000-8000-000000000041','morning-v2-dealer-1',
 'morning-v2-synthetic-contract','v2:morning-v2-dealer-1:'||(now() AT TIME ZONE 'UTC')::date,'fresh',
 jsonb_build_array(jsonb_build_object('id','morning-v2-observation-1','dealer_id','morning-v2-dealer-1',
  'provider','marketcheck','listing_instance_id','morning-v2-rival-listing-1','vin','1GCZZZZ00TF810101',
  'observed_at',now()-interval '5 minutes','fetched_at',now()-interval '1 minute','expires_at',now()+interval '8 hours',
  'msrp_cents',5500000,'price',jsonb_build_object('currency','USD','advertisedCents',5000000,
   'comparableTotalCents',null,'scenario','cash','mandatoryChargesOutsideHeadlineCents',null,
   'conditionalDiscountsEmbeddedCents',null,'basis','ambiguous','basisVersion','synthetic/1',
   'reasons',jsonb_build_array('cash_terms_not_verified'),'governmentFeesIncluded',false),
  'build',jsonb_build_object('year',2026,'make','CHEVROLET','model','Silverado 1500','trim','LT',
   'drivetrain','4WD','powertrain','gas V8','body','crew cab short bed','options',null))), '[]'::jsonb);

INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw)
 SELECT ('e8100000-0000-4000-8000-00000000005'||i)::uuid,'e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011','1GCZZZZ00TF81000'||i,CASE i WHEN 1 THEN 50200 WHEN 2 THEN 50000 WHEN 3 THEN 49000 ELSE 48000 END,
 'new','active','2026 Chevrolet Silverado 1500',jsonb_build_object('build',jsonb_build_object('year',2026,'make','CHEVROLET',
 'model','Silverado 1500','trim','LT','drivetrain','4WD','powertrain','gas V8','body_type','crew cab short bed'))
 FROM generate_series(1,4) i;

-- Actual receipt admission API, with conspicuously synthetic attestation.
INSERT INTO public.autospy_own_price_source_policy_candidate(tenant_id,store_id,enabled,source_origin,
 extractor_revision,origin_auth_revision,max_age_seconds,valid_until,certification_ref,actor_id,reason)
 VALUES('e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011',true,
 'https://morning-synthetic.example','morning-fixture-extractor/1','morning-fixture-origin/1',86400,now()+interval '12 hours',
 'SYNTHETIC ONLY: independently seeded scratch capture proof, no hosted source certification',
 'e8100000-0000-4000-8000-000000000031','Scratch-only synthetic source policy');
INSERT INTO public.autospy_own_price_receipt_candidate(id,tenant_id,store_id,policy_version,listing_id,vin,
 source_event_id,outcome,event_at,source_url,extractor_revision,origin_auth_revision,artifact_ref,artifact_sha256,
 origin_proof_sha256,identity_proof_sha256,cash_proof_sha256,time_proof_sha256,origin_verified,identity_verified,
 cash_terms_verified,observation_time_verified,observed_vin,currency,advertised_cents,observed_at,source_expires_at,
 price_basis,conditional_discount_cents,finance_required,trade_required,membership_required,actor_id,reason)
 SELECT ('e8100000-0000-4000-8000-00000000006'||i)::uuid,'e8100000-0000-4000-8000-000000000001',
 'e8100000-0000-4000-8000-000000000011',1,('e8100000-0000-4000-8000-00000000005'||i)::uuid,
 '1GCZZZZ00TF81000'||i,('e8100000-0000-4000-8000-00000000007'||i)::uuid,'observed',now()-interval '5 minutes',
 'https://morning-synthetic.example/vin/1GCZZZZ00TF81000'||i,'morning-fixture-extractor/1','morning-fixture-origin/1',
 'fixture-only://synthetic-morning-capture-'||i,repeat('1',64),repeat('2',64),repeat('3',64),repeat('4',64),repeat('5',64),
 true,true,true,true,'1GCZZZZ00TF81000'||i,'USD',CASE i WHEN 1 THEN 5020000 WHEN 2 THEN 5000000 ELSE 4900000 END,
 now()-interval '5 minutes',now()+interval '6 hours','advertised_cash',0,false,false,false,
 'e8100000-0000-4000-8000-000000000031','Scratch-only synthetic authenticated advertised observation'
 FROM generate_series(1,3) i;
SELECT public.autospy_admit_own_price_receipt_candidate(('e8100000-0000-4000-8000-00000000006'||i)::uuid,
 'e8100000-0000-4000-8000-000000000031','Scratch-only synthetic receipt admission') FROM generate_series(1,3) i;
SELECT public.autospy_v2_cache_put(vin,'morning-v2-synthetic-decoder','morning-build/1','silverado-lt-4wd',ARRAY['PKG1'])
 FROM (SELECT '1GCZZZZ00TF81000'||i AS vin FROM generate_series(1,4) i UNION ALL SELECT '1GCZZZZ00TF810101') v;
SELECT public.autospy_morning_policy_configure_candidate('e8100000-0000-4000-8000-000000000041',true,
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder','e8100000-0000-4000-8000-000000000031',
 ARRAY['e8100000-0000-4000-8000-000000000033','e8100000-0000-4000-8000-000000000034']::uuid[],
 'America/New_York','07:00',ARRAY[1,2,3,4,5,6,7],now()+interval '12 hours',0,
 'e8100000-0000-4000-8000-000000000081','Scratch-only explicit morning policy; all intents held');
SELECT public.autospy_morning_report_publish_candidate('e8100000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder');
COMMIT;
DO $$ DECLARE packet jsonb; reports integer; intents integer; BEGIN
 packet:=public.autospy_live_inventory_bridge_candidate('e8100000-0000-4000-8000-000000000031',
 'e8100000-0000-4000-8000-000000000001','e8100000-0000-4000-8000-000000000011','CHEVROLET',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder');
 SELECT count(*) INTO reports FROM public.autospy_morning_reports_v2_candidate WHERE watchlist_id='e8100000-0000-4000-8000-000000000041';
 SELECT count(*) INTO intents FROM public.autospy_morning_notification_intents_v2_candidate i JOIN public.autospy_morning_reports_v2_candidate r USING(report_id)
  WHERE r.watchlist_id='e8100000-0000-4000-8000-000000000041';
 IF packet->>'state' IS DISTINCT FROM 'ready' OR jsonb_array_length(packet->'own')<>4
  OR jsonb_array_length(packet->'selectedDealers')<>5 OR jsonb_array_length(packet->'competitors')<>1
  OR reports<>1 OR intents<>1 THEN RAISE EXCEPTION 'morning fixture scene failed'; END IF;
END $$;

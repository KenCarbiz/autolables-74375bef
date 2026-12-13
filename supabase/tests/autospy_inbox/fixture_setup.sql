-- Disposable committed f810 scene for the real SQL-to-TypeScript inbox adapter.
-- Run after the previous morning suite and adapter, which mutate the e810 scene.
-- Everything is synthetic. No HTTP, secrets, paid requests, sends or hosted DB.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'inbox fixture requires disposable autospy_test as postgres';
 END IF;
 IF EXISTS(SELECT 1 FROM public.tenants WHERE id='f8100000-0000-4000-8000-000000000001') THEN
  RAISE EXCEPTION 'inbox fixture requires a fresh dedicated scene';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS dblink;
BEGIN;
SET LOCAL TimeZone='UTC';
INSERT INTO public.tenants(id) VALUES
 ('f8100000-0000-4000-8000-000000000001'),('f8100000-0000-4000-8000-000000000002');
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('f8100000-0000-4000-8000-000000000011','f8100000-0000-4000-8000-000000000001','active'),
 ('f8100000-0000-4000-8000-000000000012','f8100000-0000-4000-8000-000000000001','active'),
 ('f8100000-0000-4000-8000-000000000013','f8100000-0000-4000-8000-000000000002','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('f8100000-0000-4000-8000-000000000021','f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000031','owner',now()-interval '1 day'),
 ('f8100000-0000-4000-8000-000000000022','f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000032','general_manager',now()-interval '1 day'),
 ('f8100000-0000-4000-8000-000000000023','f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000033','sales_manager',now()-interval '1 day'),
 ('f8100000-0000-4000-8000-000000000024','f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000034','sales_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET','autospy','active',now()+interval '2 days','operator_pilot');
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
 VALUES('marketcheck','inbox-v2-synthetic-contract',true,now()+interval '18 hours',86400)
 ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=excluded.shared_cache_allowed,
 valid_until=excluded.valid_until,retention_seconds=excluded.retention_seconds;
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('f8100000-0000-4000-8000-000000000041','f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET','active');
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises)
 SELECT 'inbox-v2-dealer-'||i,'marketcheck','morning_v2_provider_'||i,'Synthetic Chevrolet '||i,ARRAY['CHEVROLET']
 FROM generate_series(1,5) i;
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state)
 SELECT 'f8100000-0000-4000-8000-000000000041','inbox-v2-dealer-'||i,CASE WHEN i=1 THEN 'active' ELSE 'pending' END
 FROM generate_series(1,5) i;
SELECT set_config('request.jwt.claims','{"sub":"f8100000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_management_grant_provision_candidate(
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 ('f8100000-0000-4000-8000-0000000000'||i)::uuid,'read_management',now()+interval '1 day',0,
 ('f8110000-0000-4000-8000-0000000000'||i)::uuid,'Synthetic inbox fixture explicit employee grant')
 FROM generate_series(21,23) i;

-- Real V2 claim + transactional manifest. Five selected rooftops, one fresh
-- competitor, four pending. Zero change events is deliberate, not empty data.
SELECT public.autospy_v2_claim_collection('f8100000-0000-4000-8000-000000000041',
 'inbox-v2-synthetic-contract','f8100000-0000-4000-8000-000000000091',(now() AT TIME ZONE 'UTC')::date);
SELECT public.autospy_v2_persist_scoped_run('f8100000-0000-4000-8000-000000000041','inbox-v2-dealer-1',
 'inbox-v2-synthetic-contract','v2:inbox-v2-dealer-1:'||(now() AT TIME ZONE 'UTC')::date,'fresh',
 jsonb_build_array(jsonb_build_object('id','inbox-v2-observation-1','dealer_id','inbox-v2-dealer-1',
  'provider','marketcheck','listing_instance_id','inbox-v2-rival-listing-1','vin','1GCZZZZ00TF910101',
  'observed_at',now()-interval '5 minutes','fetched_at',now()-interval '1 minute','expires_at',now()+interval '8 hours',
  'msrp_cents',5500000,'price',jsonb_build_object('currency','USD','advertisedCents',5000000,
   'comparableTotalCents',null,'scenario','cash','mandatoryChargesOutsideHeadlineCents',null,
   'conditionalDiscountsEmbeddedCents',null,'basis','ambiguous','basisVersion','synthetic/1',
   'reasons',jsonb_build_array('cash_terms_not_verified'),'governmentFeesIncluded',false),
  'build',jsonb_build_object('year',2026,'make','CHEVROLET','model','Silverado 1500','trim','LT',
   'drivetrain','4WD','powertrain','gas V8','body','crew cab short bed','options',null))), '[]'::jsonb);

INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw)
 SELECT ('f8100000-0000-4000-8000-00000000005'||i)::uuid,'f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000011','1GCZZZZ00TF91000'||i,CASE i WHEN 1 THEN 50200 WHEN 2 THEN 50000 WHEN 3 THEN 49000 ELSE 48000 END,
 'new','active','2026 Chevrolet Silverado 1500',jsonb_build_object('build',jsonb_build_object('year',2026,'make','CHEVROLET',
 'model','Silverado 1500','trim','LT','drivetrain','4WD','powertrain','gas V8','body_type','crew cab short bed'))
 FROM generate_series(1,4) i;

-- Actual receipt admission API, with conspicuously synthetic attestation.
INSERT INTO public.autospy_own_price_source_policy_candidate(tenant_id,store_id,enabled,source_origin,
 extractor_revision,origin_auth_revision,max_age_seconds,valid_until,certification_ref,actor_id,reason)
 VALUES('f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011',true,
 'https://inbox-synthetic.example','inbox-fixture-extractor/1','inbox-fixture-origin/1',86400,now()+interval '12 hours',
 'SYNTHETIC ONLY: independently seeded scratch capture proof, no hosted source certification',
 'f8100000-0000-4000-8000-000000000031','Scratch-only synthetic source policy');
INSERT INTO public.autospy_own_price_receipt_candidate(id,tenant_id,store_id,policy_version,listing_id,vin,
 source_event_id,outcome,event_at,source_url,extractor_revision,origin_auth_revision,artifact_ref,artifact_sha256,
 origin_proof_sha256,identity_proof_sha256,cash_proof_sha256,time_proof_sha256,origin_verified,identity_verified,
 cash_terms_verified,observation_time_verified,observed_vin,currency,advertised_cents,observed_at,source_expires_at,
 price_basis,conditional_discount_cents,finance_required,trade_required,membership_required,actor_id,reason)
 SELECT ('f8100000-0000-4000-8000-00000000006'||i)::uuid,'f8100000-0000-4000-8000-000000000001',
 'f8100000-0000-4000-8000-000000000011',1,('f8100000-0000-4000-8000-00000000005'||i)::uuid,
 '1GCZZZZ00TF91000'||i,('f8100000-0000-4000-8000-00000000007'||i)::uuid,'observed',now()-interval '5 minutes',
 'https://inbox-synthetic.example/vin/1GCZZZZ00TF91000'||i,'inbox-fixture-extractor/1','inbox-fixture-origin/1',
 'fixture-only://synthetic-inbox-capture-'||i,repeat('1',64),repeat('2',64),repeat('3',64),repeat('4',64),repeat('5',64),
 true,true,true,true,'1GCZZZZ00TF91000'||i,'USD',CASE i WHEN 1 THEN 5020000 WHEN 2 THEN 5000000 ELSE 4900000 END,
 now()-interval '5 minutes',now()+interval '6 hours','advertised_cash',0,false,false,false,
 'f8100000-0000-4000-8000-000000000031','Scratch-only synthetic authenticated advertised observation'
 FROM generate_series(1,3) i;
SELECT public.autospy_admit_own_price_receipt_candidate(('f8100000-0000-4000-8000-00000000006'||i)::uuid,
 'f8100000-0000-4000-8000-000000000031','Scratch-only synthetic receipt admission') FROM generate_series(1,3) i;
SELECT public.autospy_v2_cache_put(vin,'inbox-v2-synthetic-decoder','morning-build/1','silverado-lt-4wd',ARRAY['PKG1'])
 FROM (SELECT '1GCZZZZ00TF91000'||i AS vin FROM generate_series(1,4) i UNION ALL SELECT '1GCZZZZ00TF910101') v;
SELECT public.autospy_morning_policy_configure_candidate('f8100000-0000-4000-8000-000000000041',true,
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder','f8100000-0000-4000-8000-000000000031',
 ARRAY['f8100000-0000-4000-8000-000000000033','f8100000-0000-4000-8000-000000000034']::uuid[],
 'UTC',to_char(clock_timestamp() AT TIME ZONE 'UTC','HH24:MI'),ARRAY[1,2,3,4,5,6,7],now()+interval '12 hours',0,
 'f8100000-0000-4000-8000-000000000081','Scratch-only UTC morning policy for in-app notification fixture');
-- Explicit bounded enablement precedes publication. The minute-level due time
-- is already due; the allowed late window avoids a timer or fabricated clock.
SELECT public.autospy_morning_delivery_configure_candidate('f8100000-0000-4000-8000-000000000041',true,
 1,3600,now()+interval '2 hours',0,'f8100000-0000-4000-8000-000000000082',
 'Scratch-only inbox enablement before real publication');
SELECT public.autospy_morning_report_publish_candidate('f8100000-0000-4000-8000-000000000041',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder');
COMMIT;
DO $$ DECLARE packet jsonb; inbox jsonb; reports integer; intents integer; BEGIN
 packet:=public.autospy_live_inventory_bridge_candidate('f8100000-0000-4000-8000-000000000031',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder');
 SELECT count(*) INTO reports FROM public.autospy_morning_reports_v2_candidate WHERE watchlist_id='f8100000-0000-4000-8000-000000000041';
 SELECT count(*) INTO intents FROM public.autospy_morning_notification_intents_v2_candidate i JOIN public.autospy_morning_reports_v2_candidate r USING(report_id)
  WHERE r.watchlist_id='f8100000-0000-4000-8000-000000000041';
 inbox:=public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
  'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
  'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder');
 IF inbox->>'state' IS DISTINCT FROM 'ready' OR jsonb_array_length(inbox->'items')<>1
  OR inbox#>>'{items,0,seenAt}' IS NOT NULL
  OR (inbox#>>'{items,0,dueAt}')::timestamptz>clock_timestamp()
  OR (inbox#>>'{items,0,expiresAt}')::timestamptz>
   (inbox#>>'{items,0,dueAt}')::timestamptz+interval '1 hour'
 THEN RAISE EXCEPTION 'inbox fixture has no due, current, unseen item'; END IF;
 IF packet->>'state' IS DISTINCT FROM 'ready' OR jsonb_array_length(packet->'own')<>4
  OR jsonb_array_length(packet->'selectedDealers')<>5 OR jsonb_array_length(packet->'competitors')<>1
  OR reports<>1 OR intents<>1 THEN RAISE EXCEPTION 'inbox fixture scene failed'; END IF;
END $$;

\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES
 ('claim-a','marketcheck','claim-pa','Claim A','{INFINITI}'),('claim-b','marketcheck','claim-pb','Claim B','{INFINITI}');
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
VALUES('marketcheck','claim-fixture',true,now()+interval '2 days',86400)
ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','claim-own-a','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','claim-own-b','INFINITI','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('20000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','claim-own-a','INFINITI','active'),
 ('20000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','claim-own-b','INFINITI','active');
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES
 ('20000000-0000-4000-8000-000000000001','claim-a','active'),
 ('20000000-0000-4000-8000-000000000001','claim-b','paused'),
 ('20000000-0000-4000-8000-000000000002','claim-a','active'),
 ('20000000-0000-4000-8000-000000000002','claim-b','active');
DO $$
DECLARE a uuid:='20000000-0000-4000-8000-000000000001';
DECLARE b uuid:='20000000-0000-4000-8000-000000000002';
DECLARE d date:=(now() AT TIME ZONE 'UTC')::date;
DECLARE result jsonb;
BEGIN
 result:=public.autospy_v2_claim_collection(a,'claim-fixture',gen_random_uuid(),d);
 PERFORM pg_temp.ok((result->>'selected')::int=1 AND jsonb_array_length(result->'members')=1 AND result->'members'->0->>'rooftopId'='claim-a','only active or pending scoped dealers are claimed');
 result:=public.autospy_v2_claim_collection(a,'claim-fixture',gen_random_uuid(),d);
 PERFORM pg_temp.ok(jsonb_array_length(result->'members')=0,'same watchlist cannot repeat paid collection attempt');
 result:=public.autospy_v2_claim_collection(b,'claim-fixture',gen_random_uuid(),d);
 PERFORM pg_temp.ok((result->>'selected')::int=2 AND jsonb_array_length(result->'members')=1 AND result->'members'->0->>'rooftopId'='claim-b','second watchlist shares claim and can claim only new dealer');
 PERFORM pg_temp.ok((SELECT count(*)=2 FROM public.autospy_v2_daily_claim WHERE run_day=d AND dealer_id IN ('claim-a','claim-b')),'one claim per dealer per UTC day');
 BEGIN
  PERFORM public.autospy_v2_claim_collection(b,'claim-fixture',gen_random_uuid(),d+1);
  RAISE EXCEPTION 'FAILED: future claim accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
 END;
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 BEGIN
  PERFORM public.autospy_v2_claim_collection(b,'claim-fixture',gen_random_uuid(),d);
  RAISE EXCEPTION 'FAILED: disabled claim accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
 END;
END $$;
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_claim_collection(uuid,text,uuid,date)','EXECUTE'),'staff cannot claim collection work');
SELECT pg_temp.ok(NOT has_table_privilege('anon','public.autospy_v2_daily_claim','SELECT'),'anonymous cannot read claims');
ROLLBACK;

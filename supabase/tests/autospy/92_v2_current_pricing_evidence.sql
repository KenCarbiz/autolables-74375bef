\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES
 ('pricing-a','marketcheck','pricing-pa','Pricing A','{INFINITI,HYUNDAI}'),
 ('pricing-b','marketcheck','pricing-pb','Pricing B','{INFINITI}');
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
VALUES('marketcheck','pricing-fixture',true,now()+interval '2 days',86400)
ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','pricing-own-a','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','pricing-own-b','INFINITI','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('30000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','pricing-own-a','INFINITI','active'),
 ('30000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','pricing-own-b','INFINITI','active');
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES
 ('30000000-0000-4000-8000-000000000001','pricing-a','active'),
 ('30000000-0000-4000-8000-000000000001','pricing-b','active'),
 ('30000000-0000-4000-8000-000000000002','pricing-b','active');
CREATE OR REPLACE FUNCTION pg_temp.evidence(w uuid DEFAULT '30000000-0000-4000-8000-000000000001', dealer text DEFAULT 'pricing-a', tenant uuid DEFAULT 'a0000000-0000-4000-8000-000000000001', rooftop text DEFAULT 'pricing-own-a', oem text DEFAULT 'INFINITI', contract text DEFAULT 'pricing-fixture') RETURNS jsonb LANGUAGE sql AS $$
 SELECT public.autospy_v2_current_pricing_evidence(tenant,rooftop,oem,w,dealer,contract);
$$;
DO $$
DECLARE w uuid:='30000000-0000-4000-8000-000000000001';
DECLARE day date:=(now() AT TIME ZONE 'UTC')::date;
DECLARE k text:='v2:pricing-a:'||day::text;
DECLARE obs jsonb:=jsonb_build_object('id','pricing-o1','dealer_id','pricing-a','provider','marketcheck','listing_instance_id','pricing-l1','vin','5N1AL1F94VC000001','observed_at',now()-interval '1 hour','fetched_at',now()-interval '30 minutes','price',jsonb_build_object('advertisedCents',5000000),'build',jsonb_build_object('make','INFINITI'),'expires_at',now()+interval '12 hours','msrp_cents',5500000);
DECLARE other jsonb:=obs||jsonb_build_object('id','pricing-o2','listing_instance_id','pricing-l2','vin','5N1AL1F94VC000002','build',jsonb_build_object('make','HYUNDAI'));
DECLARE prior jsonb:=obs||jsonb_build_object('id','pricing-old','listing_instance_id','pricing-old-l','vin','5N1AL1F94VC000003');
DECLARE result jsonb;
BEGIN
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'no current claim returns no evidence');
 PERFORM public.autospy_v2_persist_scoped_run(w,'pricing-a','pricing-fixture','pricing-previous', 'fresh',jsonb_build_array(prior),'[]');
 PERFORM public.autospy_v2_claim_collection(w,'pricing-fixture',gen_random_uuid(),day);
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'claimed but uncompleted run never falls back to history');
 PERFORM public.autospy_v2_persist_scoped_run(w,'pricing-a','pricing-fixture',k,'fresh',jsonb_build_array(obs,other),'[]');
 result:=pg_temp.evidence();
 PERFORM pg_temp.ok(jsonb_array_length(result->'rows')=1 AND result->'rows'->0->>'evidenceId'='pricing-o1','exact run membership excludes removed inventory and wrong OEM');
 PERFORM pg_temp.ok((result->'rows'->0->>'msrpCents')::bigint=5500000,'licensed MSRP evidence preserved');
 PERFORM pg_temp.ok(pg_temp.evidence(dealer=>'pricing-b') IS NULL,'another claimed but uncompleted dealer is unavailable');
 PERFORM pg_temp.ok(pg_temp.evidence(tenant=>'b0000000-0000-4000-8000-000000000002') IS NULL,'foreign tenant denied');
 PERFORM pg_temp.ok(pg_temp.evidence(rooftop=>'pricing-own-b') IS NULL,'foreign rooftop denied');
 PERFORM pg_temp.ok(pg_temp.evidence(oem=>'HYUNDAI') IS NULL,'unentitled OEM denied');
 PERFORM pg_temp.ok(pg_temp.evidence(contract=>'wrong-contract') IS NULL,'wrong contract denied');
 UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=w AND dealer_id='pricing-a';
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'paused dealer denied');
 UPDATE public.autospy_watchlist_members SET state='pending' WHERE watchlist_id=w AND dealer_id='pricing-a';
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'pending baseline cannot be ranked');
 UPDATE public.autospy_watchlist_members SET state='active' WHERE watchlist_id=w AND dealer_id='pricing-a';
 UPDATE public.autospy_entitlements SET paid_through=now()-interval '1 minute' WHERE rooftop_id='pricing-own-a';
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'expired paid access denied');
 UPDATE public.autospy_entitlements SET paid_through=now()+interval '1 day' WHERE rooftop_id='pricing-own-a';
 UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global';
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'release disabled denies read');
 UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
 UPDATE public.autospy_v2_license SET retention_seconds=1800;
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'shortened retention invalidates existing data');
 UPDATE public.autospy_v2_license SET retention_seconds=86400;
 UPDATE public.autospy_v2_license SET shared_cache_allowed=false;
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'revoked license denies read');
 UPDATE public.autospy_v2_license SET shared_cache_allowed=true;
 DELETE FROM public.autospy_observations WHERE id='pricing-o2';
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_run_observations WHERE observation_id='pricing-o2'),'purged observation removes membership');
 PERFORM pg_temp.ok(pg_temp.evidence() IS NULL,'incomplete manifest fails closed even for a different OEM row');
END $$;
SELECT pg_temp.ok(NOT has_table_privilege('authenticated','public.autospy_v2_run_observations','SELECT'),'staff cannot access manifest');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text)','EXECUTE'),'anonymous cannot access reader');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text)','EXECUTE'),'staff must use authorized service');
SELECT pg_temp.ok(has_function_privilege('service_role','public.autospy_v2_current_pricing_evidence(uuid,text,text,uuid,text,text)','EXECUTE'),'service role can read scoped evidence');
ROLLBACK;

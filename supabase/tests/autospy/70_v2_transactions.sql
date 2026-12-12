\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean, msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES('v2-fixture','marketcheck','v2-fixture','V2 fixture','{INFINITI}');
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds) VALUES('marketcheck','v2-fixture',true,now()+interval '2 days',86400) ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','v2-a','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','v2-b','INFINITI','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(tenant_id,rooftop_id,oem,status) VALUES
 ('a0000000-0000-4000-8000-000000000001','v2-a','INFINITI','active'),
 ('b0000000-0000-4000-8000-000000000002','v2-b','INFINITI','active');
INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES
 ('a0000000-0000-4000-8000-000000000001','v2-a',date_trunc('month',now() AT TIME ZONE 'UTC')::date,1000000,true),
 ('b0000000-0000-4000-8000-000000000002','v2-b',date_trunc('month',now() AT TIME ZONE 'UTC')::date,100,true);
DO $$
DECLARE s jsonb:='[{"tenantId":"a0000000-0000-4000-8000-000000000001","rooftopId":"v2-a"},{"tenantId":"b0000000-0000-4000-8000-000000000002","rooftopId":"v2-b"}]';
DECLARE rid uuid:='12345678-1234-4234-8234-123456789abc';
BEGIN
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_shared(rid,'inventory_page',1000001,s),'insufficient sponsor budget refuses entire request');
 PERFORM pg_temp.ok((SELECT sum(reserved_microusd)=0 FROM public.autospy_v2_budget WHERE rooftop_id IN ('v2-a','v2-b')),'no partial debit');
 UPDATE public.autospy_v2_budget SET limit_microusd=1000000 WHERE rooftop_id='v2-b';
 PERFORM pg_temp.ok(public.autospy_v2_reserve_shared(rid,'inventory_page',1000001,s),'authorized shared reservation');
 PERFORM pg_temp.ok((SELECT sum(reserved_microusd)=1000001 FROM public.autospy_v2_shared_allocation WHERE request_id=rid),'exact shared allocation');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_shared(rid,'inventory_page',1000001,s),'duplicate request refused');
 PERFORM pg_temp.ok((SELECT sum(reserved_microusd)=1000001 FROM public.autospy_v2_budget WHERE rooftop_id IN ('v2-a','v2-b')),'duplicate does not debit budgets');
END $$;
DO $$
DECLARE o jsonb:=jsonb_build_array(jsonb_build_object('id','v2-o1','dealer_id','v2-fixture','provider','marketcheck','listing_instance_id','v2-l1','vin','5N1AL1F94VC000001','observed_at',now()-interval '1 hour','fetched_at',now()-interval '30 minutes','price',jsonb_build_object('advertisedCents',5000000),'build','{}'::jsonb,'expires_at',now()+interval '12 hours','msrp_cents',5500000));
DECLARE result jsonb;
BEGIN
 result:=public.autospy_v2_persist_run('v2-fixture','v2-fixture','v2-run1','baseline_pending',o,'[]');
 PERFORM pg_temp.ok((result->>'observations_inserted')::int=1,'valid observation persisted');
 PERFORM pg_temp.ok((SELECT msrp_cents=5500000 AND v2_contract_ref='v2-fixture' AND expires_at>now() AND expires_at<=observed_at+interval '1 day' FROM public.autospy_observations WHERE id='v2-o1'),'pricing evidence preserves MSRP, contract and expiry');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.autospy_observations','SELECT'),'pricing evidence is not directly readable by dealer users');

 BEGIN
  PERFORM public.autospy_v2_persist_run('v2-fixture','v2-fixture','v2-run2','baseline_pending',jsonb_set(o,'{0,id}','"v2-rollback"')||jsonb_build_array(jsonb_set(o->0,'{dealer_id}','"other-dealer"')),'[]');
  RAISE EXCEPTION 'FAILED: invalid batch accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_observations WHERE id='v2-rollback'),'invalid batch leaves no partial writes');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_collection_runs WHERE run_key='v2-run2'),'invalid batch leaves no run record');
END $$;
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_reserve_shared(uuid,text,bigint,jsonb)','EXECUTE'),'authenticated cannot reserve shared expense');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_persist_run(text,text,text,text,jsonb,jsonb)','EXECUTE'),'authenticated cannot persist provider data');
ROLLBACK;

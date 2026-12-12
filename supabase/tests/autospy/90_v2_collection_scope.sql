\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_directory(id,provider,provider_dealer_id,name,franchises) VALUES
 ('scope-a','marketcheck','scope-pa','Scope A','{INFINITI}'),
 ('scope-b','marketcheck','scope-pb','Scope B','{INFINITI}'),
 ('scope-foreign','marketcheck','scope-pc','Foreign OEM','{HYUNDAI}');
INSERT INTO public.autospy_v2_license(provider,contract_ref,shared_cache_allowed,valid_until,retention_seconds)
VALUES('marketcheck','scope-fixture',true,now()+interval '2 days',86400)
ON CONFLICT(provider) DO UPDATE SET contract_ref=excluded.contract_ref,shared_cache_allowed=true,valid_until=excluded.valid_until,retention_seconds=86400;
UPDATE public.autospy_release_controls SET enabled=true WHERE scope='global';
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('a0000000-0000-4000-8000-000000000001','scope-own-a','INFINITI','autospy','active',now()+interval '1 day','operator_pilot'),
 ('b0000000-0000-4000-8000-000000000002','scope-own-b','INFINITI','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('10000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','scope-own-a','INFINITI','active'),
 ('10000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','scope-own-b','INFINITI','active');
INSERT INTO public.autospy_watchlist_members(watchlist_id,dealer_id,state) VALUES
 ('10000000-0000-4000-8000-000000000001','scope-a','active'),
 ('10000000-0000-4000-8000-000000000001','scope-b','paused'),
 ('10000000-0000-4000-8000-000000000001','scope-foreign','active'),
 ('10000000-0000-4000-8000-000000000002','scope-a','active'),
 ('10000000-0000-4000-8000-000000000002','scope-b','active');
INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,enabled) VALUES
 ('a0000000-0000-4000-8000-000000000001','scope-own-a',date_trunc('month',now() AT TIME ZONE 'UTC')::date,1000000,true),
 ('b0000000-0000-4000-8000-000000000002','scope-own-b',date_trunc('month',now() AT TIME ZONE 'UTC')::date,1000000,true);
DO $$
DECLARE w uuid:='10000000-0000-4000-8000-000000000001';
DECLARE rid uuid:='12345678-1234-4234-8234-123456789c01';
DECLARE o jsonb:=jsonb_build_array(jsonb_build_object('id','scope-o1','dealer_id','scope-a','provider','marketcheck','listing_instance_id','scope-l1','vin','5N1AL1F94VC000001','observed_at',now()-interval '1 hour','fetched_at',now()-interval '30 minutes','price',jsonb_build_object('advertisedCents',5000000),'build','{}'::jsonb,'expires_at',now()+interval '12 hours','msrp_cents',5500000));
DECLARE result jsonb;
BEGIN
 PERFORM pg_temp.ok((SELECT count(*)=1 FROM public.autospy_v2_collection_scope('scope-fixture') s WHERE s.watchlist_id=w),'scope excludes paused and wrong-OEM dealers');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_v2_collection_scope('wrong-license')),'wrong license exposes no members');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'scope-fixture',rid,1000000,ARRAY['scope-pa','scope-pb']),'initiating list cannot reserve paused competitors');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'scope-fixture',rid,1000000,ARRAY['scope-pa','scope-pa']),'duplicate IDs refused');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'wrong-license',rid,1000000,ARRAY['scope-pa']),'wrong license cannot reserve');
 PERFORM pg_temp.ok((SELECT sum(reserved_microusd)=0 FROM public.autospy_v2_budget WHERE rooftop_id IN ('scope-own-a','scope-own-b')),'refusals leave budgets unchanged');
 PERFORM pg_temp.ok(public.autospy_v2_reserve_inventory_page(w,'scope-fixture',rid,1000000,ARRAY['scope-pa']),'selected dealer reservation');
 PERFORM pg_temp.ok((SELECT count(*)=2 AND min(reserved_microusd)=500000 AND sum(reserved_microusd)=1000000 FROM public.autospy_v2_shared_allocation WHERE request_id=rid),'cost allocated to current authorized sponsors');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'scope-fixture',rid,1000000,ARRAY['scope-pa']),'duplicate request cannot debit twice');
 result:=public.autospy_v2_persist_scoped_run(w,'scope-a','scope-fixture','v2:scope-a:fixture','baseline_pending',o,'[]');
 PERFORM pg_temp.ok((result->>'observations_inserted')::int=1,'scoped evidence persists transactionally');
 PERFORM pg_temp.ok(jsonb_array_length(public.autospy_v2_previous_observations(w,'scope-fixture','scope-a'))=1,'selected licensed evidence is readable');
 PERFORM pg_temp.ok(public.autospy_v2_previous_observations(w,'scope-fixture','scope-b') IS NULL,'paused evidence is inaccessible');
 UPDATE public.autospy_watchlist_members SET state='removed' WHERE watchlist_id=w AND dealer_id='scope-a';
 PERFORM pg_temp.ok(public.autospy_v2_previous_observations(w,'scope-fixture','scope-a') IS NULL,'removal invalidates history access');
 PERFORM pg_temp.ok(NOT public.autospy_v2_reserve_inventory_page(w,'scope-fixture','12345678-1234-4234-8234-123456789c02',1000000,ARRAY['scope-pa']),'removal refuses future reservations even with another sponsor');
 BEGIN
  PERFORM public.autospy_v2_persist_scoped_run(w,'scope-a','scope-fixture','v2:scope-a:removed','baseline_pending',o,'[]');
  RAISE EXCEPTION 'FAILED: removed dealer persisted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
 END;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.autospy_collection_runs WHERE run_key='v2:scope-a:removed'),'removed scope creates no run record');
END $$;
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_collection_scope(text)','EXECUTE'),'staff cannot read collection scope directly');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.autospy_v2_reserve_inventory_page(uuid,text,uuid,bigint,text[])','EXECUTE'),'anonymous cannot reserve inventory page');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_persist_scoped_run(uuid,text,text,text,text,jsonb,jsonb)','EXECUTE'),'staff cannot persist shared provider observations');
SELECT pg_temp.ok(has_function_privilege('service_role','public.autospy_v2_previous_observations(uuid,text,text)','EXECUTE'),'service role may read licensed history');
ROLLBACK;

\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
INSERT INTO public.autospy_v2_budget(tenant_id,rooftop_id,month_start,limit_microusd,reserved_microusd,enabled) VALUES
 ('a0000000-0000-4000-8000-000000000001','finance-v2',date_trunc('month',now() AT TIME ZONE 'UTC')::date,2000000,800000,true),
 ('b0000000-0000-4000-8000-000000000002','finance-v2',date_trunc('month',now() AT TIME ZONE 'UTC')::date,2000000,500000,true);
INSERT INTO public.autospy_v2_usage(request_id,tenant_id,rooftop_id,month_start,operation,reserved_microusd) VALUES
 ('12345678-1234-4234-8234-123456789aaa','a0000000-0000-4000-8000-000000000001','finance-v2',date_trunc('month',now() AT TIME ZONE 'UTC')::date,'enhanced_decode',300000);
INSERT INTO public.autospy_v2_shared_request(request_id,operation,total_microusd) VALUES ('12345678-1234-4234-8234-123456789bbb','inventory_page',1000000);
INSERT INTO public.autospy_v2_shared_allocation(request_id,tenant_id,rooftop_id,month_start,reserved_microusd) VALUES
 ('12345678-1234-4234-8234-123456789bbb','a0000000-0000-4000-8000-000000000001','finance-v2',date_trunc('month',now() AT TIME ZONE 'UTC')::date,500000),
 ('12345678-1234-4234-8234-123456789bbb','b0000000-0000-4000-8000-000000000002','finance-v2',date_trunc('month',now() AT TIME ZONE 'UTC')::date,500000);
DO $$
DECLARE m date:=date_trunc('month',now() AT TIME ZONE 'UTC')::date;
DECLARE s jsonb;
BEGIN
 s:=public.autospy_v2_financial_snapshot(m);
 PERFORM pg_temp.ok(s->>'evidence'='reserved_not_reconciled','financial snapshot labels evidence accurately');
 PERFORM pg_temp.ok((SELECT count(*)=2 FROM jsonb_array_elements(s->'budgets') x WHERE x->>'rooftopId'='finance-v2'),'same rooftop identifier in distinct tenants remains separate');
 PERFORM pg_temp.ok((SELECT count(*)=3 AND sum((x->>'reservedMicrousd')::bigint)=1300000 FROM jsonb_array_elements(s->'ledger') x WHERE x->>'rooftopId'='finance-v2'),'individual and shared allocation ledger totals exact');
 PERFORM pg_temp.ok((SELECT sum((x->>'reservedMicrousd')::bigint)=800000 FROM jsonb_array_elements(s->'ledger') x WHERE x->>'rooftopId'='finance-v2' AND x->>'tenantId'='a0000000-0000-4000-8000-000000000001'),'tenant A allocation isolated');
 PERFORM pg_temp.ok((SELECT sum((x->>'reservedMicrousd')::bigint)=500000 FROM jsonb_array_elements(s->'ledger') x WHERE x->>'rooftopId'='finance-v2' AND x->>'tenantId'='b0000000-0000-4000-8000-000000000002'),'tenant B allocation isolated');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.autospy_v2_financial_snapshot((m-interval '1 month')::date)->'ledger') x WHERE x->>'rooftopId'='finance-v2'),'report excludes other months');
 BEGIN
  PERFORM public.autospy_v2_financial_snapshot(m+1);
  RAISE EXCEPTION 'FAILED: invalid month accepted';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
 END;
END $$;
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.autospy_v2_financial_snapshot(date)','EXECUTE'),'anonymous cannot access financial snapshot');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated','public.autospy_v2_financial_snapshot(date)','EXECUTE'),'authenticated dealer users cannot access financial snapshot directly');
SELECT pg_temp.ok(has_function_privilege('service_role','public.autospy_v2_financial_snapshot(date)','EXECUTE'),'trusted service role can invoke reporting snapshot');
ROLLBACK;

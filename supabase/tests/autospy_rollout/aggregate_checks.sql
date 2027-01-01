-- Scratch only. Run after original rollout fixture and aggregate proposal.
\set ON_ERROR_STOP on
\i supabase/tests/autospy_rollout/fixture.sql
CREATE OR REPLACE FUNCTION pg_temp.reserve(id text, category text, units int, run_id text)
RETURNS jsonb LANGUAGE sql AS $$
SELECT public.autospy_rollout_reserve(id, CASE WHEN category LIKE '%enrichment' THEN 'autospy-enrich' ELSE 'autospy-collect' END,
'sandbox','autospy','T1','RT-0',CASE WHEN category LIKE '%enrichment' THEN '/v2/batch/neovin/decode/jobs' ELSE '/v2/dealerships/inventory' END,
category,run_id,units,'scheduled',0)
$$;
CREATE OR REPLACE FUNCTION pg_temp.assert_ok(v boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(v,false) THEN RAISE EXCEPTION 'FAIL %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
-- 925 VINs = $74; one $1 syndication page fills the combined cap exactly.
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-enrich','recurring_enrichment',925,'enrich')->>'granted'='true','74 recurring enrichment');
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-page','syndication',1,'page')->>'granted'='true','75 combined exact cap');
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-extra','syndication',1,'page2')->>'reason'='recurring_combined_ceiling','another page blocked by combined cap');
SELECT pg_temp.assert_ok(EXISTS(SELECT 1 FROM public.autospy_rollout_alert WHERE alert_key LIKE 'threshold:recurring_combined:100:%'),'aggregate alert');
-- Previous-month unresolved reservation still consumes headroom.
UPDATE public.autospy_rollout_ledger SET created_at=now()-interval '1 month' WHERE request_id='agg-enrich';
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-old-open','syndication',1,'page3')->>'reason'='recurring_combined_ceiling','prior month open exposure counted');
SELECT public.autospy_rollout_dispatch('agg-enrich');
SELECT public.autospy_rollout_settle('agg-enrich','no_answer');
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-uncertain','syndication',1,'page4')->>'reason'='recurring_combined_ceiling','prior month uncertain exposure counted');
SELECT public.autospy_rollout_reconcile('agg-enrich',74000000,'synthetic invoice','test');
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-after-reconcile','syndication',1,'page5')->>'granted'='true','prior month settled exposure no longer consumes recurring cap');
-- Startup closes after first UTC ledger month, even if previous startup was unused.
SELECT pg_temp.assert_ok(pg_temp.reserve('agg-late-startup','startup_enrichment',1,'startup')->>'reason'='startup_window_closed','startup not replenished next month');
\i supabase/tests/autospy_rollout/fixture.sql
SELECT pg_temp.assert_ok(pg_temp.reserve('startup-925','startup_enrichment',925,'startup1')->>'granted'='true','startup allowance 74');
SELECT pg_temp.assert_ok(pg_temp.reserve('startup-over','startup_enrichment',13,'startup2')->>'reason'='category_ceiling','startup category ceiling');
SELECT pg_temp.assert_ok(pg_temp.reserve('separate-recurring','recurring_enrichment',10,'recurring1')->>'granted'='true','startup and recurring separated');
SELECT pg_temp.assert_ok(NOT has_function_privilege('authenticated','public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)','EXECUTE'),'authenticated cannot reserve');

-- Versioned entry point and ACL: old service transport cannot bypass policy.
SELECT pg_temp.assert_ok(NOT has_function_privilege('service_role','public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)','EXECUTE'),'old service reservation revoked');
SELECT pg_temp.assert_ok(has_function_privilege('service_role','public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint)','EXECUTE') AND NOT has_function_privilege('authenticated','public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint)','EXECUTE'),'approved runtime role only');
\i supabase/tests/autospy_rollout/fixture.sql
UPDATE public.autospy_rollout_controls SET environment='production' WHERE id;
SELECT pg_temp.assert_ok(public.autospy_rollout_reserve_approved('legacy-id','autospy-collect','production','autospy','T1','RT-0','/v2/dealerships/inventory','syndication','legacy',1,'scheduled',0)->>'reason'='approved_transport_required','legacy request ID refused');
SELECT pg_temp.assert_ok(public.autospy_rollout_reserve('old-day-page','autospy-collect','production','autospy','T1','RT-0','/v2/dealerships/inventory','syndication','old',1,'scheduled',0)->>'granted'='true','synthetic existing legacy reservation');
SELECT pg_temp.assert_ok(public.autospy_rollout_reserve_approved('autospy:page:v1:'||repeat('a',64),'autospy-collect','production','autospy','T1','RT-0','/v2/dealerships/inventory','syndication','new',1,'scheduled',0)->>'reason'='legacy_cutover_requires_reconciliation','same-day cutover refuses');
\i supabase/tests/autospy_rollout/fixture.sql
UPDATE public.autospy_rollout_controls SET environment='production' WHERE id;
SET ROLE service_role;
SELECT pg_temp.assert_ok(public.autospy_rollout_reserve_approved('autospy:page:v1:'||repeat('b',64),'autospy-collect','production','autospy','T1','RT-0','/v2/dealerships/inventory','syndication','manual',1,'scheduled',0)->>'granted'='true','approved service transport');
SELECT pg_temp.assert_ok(public.autospy_rollout_reserve_approved('autospy:page:v1:'||repeat('b',64),'autospy-collect','production','autospy','T1','RT-0','/v2/dealerships/inventory','syndication','scheduled',1,'scheduled',0)->>'replay'='true','same page with new run ID replays');
RESET ROLE;

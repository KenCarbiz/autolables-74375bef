-- Real concurrent transactions in the same disposable PostgreSQL database.
-- Separate e820 physical store leaves the main e810 adapter scene unchanged.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'morning concurrency requires disposable autospy_test as postgres';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE FUNCTION pg_temp.mc_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'passed: %',label; END $$;
CREATE FUNCTION pg_temp.mc_wait_lock(app text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz:=clock_timestamp()+interval '3 seconds'; BEGIN
 LOOP
  PERFORM pg_stat_clear_snapshot();
  IF EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=app AND wait_event_type='Lock') THEN RETURN; END IF;
  IF clock_timestamp()>deadline THEN RAISE EXCEPTION 'expected morning transaction to wait on a real lock'; END IF;
  PERFORM pg_sleep(0.02);
 END LOOP;
END $$;
BEGIN;
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('e8200000-0000-4000-8000-000000000011','e8100000-0000-4000-8000-000000000001','active');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('e8100000-0000-4000-8000-000000000001','e8200000-0000-4000-8000-000000000011','CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('e8200000-0000-4000-8000-000000000041','e8100000-0000-4000-8000-000000000001','e8200000-0000-4000-8000-000000000011','CHEVROLET','active');
INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw)
 VALUES('e8200000-0000-4000-8000-000000000051','e8100000-0000-4000-8000-000000000001',
 'e8200000-0000-4000-8000-000000000011','1GCZZZZ00TF820001',50000,'new','active',
 '2026 Chevrolet Silverado 1500','{"build":{"year":2026,"make":"CHEVROLET","model":"Silverado 1500","trim":"LT","drivetrain":"4WD","powertrain":"gas V8","body_type":"crew cab short bed"}}');
SELECT set_config('request.jwt.claims','{"sub":"e8100000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_management_grant_provision_candidate('e8100000-0000-4000-8000-000000000001',
 'e8200000-0000-4000-8000-000000000011','CHEVROLET',('e8100000-0000-4000-8000-0000000000'||i)::uuid,
 'read_management',now()+interval '1 day',0,('e8210000-0000-4000-8000-0000000000'||i)::uuid,
 'Synthetic concurrent publication explicit grant') FROM generate_series(21,23) i;
SELECT public.autospy_morning_policy_configure_candidate('e8200000-0000-4000-8000-000000000041',true,
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder','e8100000-0000-4000-8000-000000000031',
 ARRAY['e8100000-0000-4000-8000-000000000033']::uuid[],'America/New_York','07:00',ARRAY[1,2,3,4,5,6,7],
 now()+interval '12 hours',0,'e8200000-0000-4000-8000-000000000081','Synthetic concurrency policy; no actual delivery');
COMMIT;

SELECT dblink_connect('morning_one','dbname=autospy_test application_name=autospy_morning_one');
SELECT dblink_connect('morning_two','dbname=autospy_test application_name=autospy_morning_two');
SELECT dblink_exec('morning_one','BEGIN');
SELECT dblink_exec('morning_two','BEGIN');
CREATE TEMP TABLE mc_first AS SELECT result FROM dblink('morning_one',$q$
 SELECT public.autospy_morning_report_publish_candidate('e8200000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$q$) AS t(result jsonb);
SELECT dblink_send_query('morning_two',$q$
 SELECT public.autospy_morning_report_publish_candidate('e8200000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$q$);
SELECT pg_temp.mc_wait_lock('autospy_morning_two');
SELECT pg_temp.mc_assert((SELECT count(*)=0 FROM public.autospy_morning_reports_v2_candidate
 WHERE watchlist_id='e8200000-0000-4000-8000-000000000041'),'uncommitted publication is not visible');
SELECT dblink_exec('morning_one','COMMIT');
CREATE TEMP TABLE mc_second AS SELECT result FROM dblink_get_result('morning_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('morning_two') AS t(result jsonb);
SELECT dblink_exec('morning_two','COMMIT');
SELECT pg_temp.mc_assert((SELECT a.result->>'state'='published' AND b.result->>'state'='replayed'
 AND a.result->>'reportId'=b.result->>'reportId' AND a.result->>'expiresAt'=b.result->>'expiresAt'
 AND a.result->>'notificationsHeld'='1' AND b.result->>'notificationsHeld'='1'
 FROM mc_first a CROSS JOIN mc_second b),'concurrent duplicate publication replays one immutable report and expiry');
SELECT pg_temp.mc_assert((SELECT count(*)=1 FROM public.autospy_morning_reports_v2_candidate
 WHERE watchlist_id='e8200000-0000-4000-8000-000000000041') AND (SELECT count(*)=1
 FROM public.autospy_morning_notification_intents_v2_candidate i JOIN public.autospy_morning_reports_v2_candidate r USING(report_id)
 WHERE r.watchlist_id='e8200000-0000-4000-8000-000000000041'),'concurrent attempt creates exactly one report and one held intent');

-- A policy stop that has the same watchlist lock wins before a queued publish.
SELECT dblink_exec('morning_one','BEGIN');
SELECT dblink_exec('morning_one',$q$SET LOCAL request.jwt.claims='{"sub":"e8100000-0000-4000-8000-000000000031"}'$q$);
SELECT * FROM dblink('morning_one',$q$
 SELECT public.autospy_morning_policy_configure_candidate('e8200000-0000-4000-8000-000000000041',false,
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder','e8100000-0000-4000-8000-000000000031',
 ARRAY['e8100000-0000-4000-8000-000000000033']::uuid[],'America/New_York','07:00',ARRAY[1,2,3,4,5,6,7],
 now()+interval '12 hours',1,'e8200000-0000-4000-8000-000000000082','Synthetic stop before queued publication')
$q$) AS t(result jsonb);
SELECT dblink_exec('morning_two','BEGIN');
SELECT dblink_send_query('morning_two',$q$
 SELECT public.autospy_morning_report_publish_candidate('e8200000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$q$);
SELECT pg_temp.mc_wait_lock('autospy_morning_two');
SELECT dblink_exec('morning_one','COMMIT');
CREATE TEMP TABLE mc_stopped AS SELECT result FROM dblink_get_result('morning_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('morning_two') AS t(result jsonb);
SELECT dblink_exec('morning_two','COMMIT');
SELECT pg_temp.mc_assert((SELECT result IS NULL FROM mc_stopped),'queued publisher observes committed stop instead of replaying enabled policy');

-- An outer failure after policy/report/intent insertion rolls all three back.
SELECT dblink_exec('morning_one','BEGIN');
SELECT dblink_exec('morning_one',$q$SET LOCAL request.jwt.claims='{"sub":"e8100000-0000-4000-8000-000000000031"}'$q$);
SELECT * FROM dblink('morning_one',$q$
 SELECT public.autospy_morning_policy_configure_candidate('e8200000-0000-4000-8000-000000000041',true,
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder','e8100000-0000-4000-8000-000000000031',
 ARRAY['e8100000-0000-4000-8000-000000000033']::uuid[],'America/New_York','07:00',ARRAY[1,2,3,4,5,6,7],
 now()+interval '12 hours',2,'e8200000-0000-4000-8000-000000000083','Synthetic command to roll back atomically')
$q$) AS t(result jsonb);
CREATE TEMP TABLE mc_rolled_back AS SELECT result FROM dblink('morning_one',$q$
 SELECT public.autospy_morning_report_publish_candidate('e8200000-0000-4000-8000-000000000041',
 'morning-v2-synthetic-contract','morning-v2-synthetic-decoder')
$q$) AS t(result jsonb);
SELECT pg_temp.mc_assert((SELECT result->>'state'='published' FROM mc_rolled_back),'rollback test actually creates a new report before aborting');
SELECT dblink_exec('morning_one','ROLLBACK');
SELECT pg_temp.mc_assert((SELECT count(*)=1 FROM public.autospy_morning_reports_v2_candidate
 WHERE watchlist_id='e8200000-0000-4000-8000-000000000041') AND (SELECT count(*)=1
 FROM public.autospy_morning_notification_intents_v2_candidate i JOIN public.autospy_morning_reports_v2_candidate r USING(report_id)
 WHERE r.watchlist_id='e8200000-0000-4000-8000-000000000041') AND (SELECT max(revision)=2
 FROM public.autospy_morning_policies_v2_candidate WHERE watchlist_id='e8200000-0000-4000-8000-000000000041'),
 'outer rollback leaves no report, intent or policy history residue');
SELECT pg_temp.mc_assert((SELECT NOT enabled FROM public.autospy_morning_policies_v2_candidate
 WHERE watchlist_id='e8200000-0000-4000-8000-000000000041' ORDER BY revision DESC LIMIT 1),
 'concurrency-only scene finishes disabled without changing main fixture');
SELECT dblink_disconnect('morning_one');
SELECT dblink_disconnect('morning_two');

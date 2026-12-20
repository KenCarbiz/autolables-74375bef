-- Actual concurrent transactions via local dblink, never mocked RPC outcomes.
-- Independent f820 tenant/member/store leaves the f810 adapter scene unchanged.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR current_user<>'postgres' THEN
  RAISE EXCEPTION 'inbox concurrency requires disposable autospy_test as postgres';
 END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE FUNCTION pg_temp.ic_assert(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'passed: %',label; END $$;
CREATE FUNCTION pg_temp.ic_wait_lock(app text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz:=clock_timestamp()+interval '3 seconds'; BEGIN
 LOOP
  PERFORM pg_stat_clear_snapshot();
  IF EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=app AND wait_event_type='Lock') THEN RETURN; END IF;
  IF clock_timestamp()>deadline THEN RAISE EXCEPTION 'expected inbox transaction to wait on a real lock'; END IF;
  PERFORM pg_sleep(0.02);
 END LOOP;
END $$;
CREATE FUNCTION pg_temp.ic_list() RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_inbox_list_candidate('f8200000-0000-4000-8000-000000000033',
 'f8200000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000011','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder')
$$;
CREATE FUNCTION pg_temp.ic_publish() RETURNS jsonb LANGUAGE sql VOLATILE AS $$
 SELECT public.autospy_morning_report_publish_candidate('f8200000-0000-4000-8000-000000000041',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder')
$$;
BEGIN;
INSERT INTO public.tenants(id) VALUES('f8200000-0000-4000-8000-000000000001');
INSERT INTO public.dealer_stores(id,tenant_id,status) VALUES
 ('f8200000-0000-4000-8000-000000000011','f8200000-0000-4000-8000-000000000001','active');
INSERT INTO public.tenant_members(id,tenant_id,user_id,role,accepted_at) VALUES
 ('f8200000-0000-4000-8000-000000000021','f8200000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000031','owner',now()-interval '1 day'),
 ('f8200000-0000-4000-8000-000000000023','f8200000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000033','sales_manager',now()-interval '1 day');
INSERT INTO public.autospy_entitlements(tenant_id,rooftop_id,oem,plan,status,paid_through,source) VALUES
 ('f8200000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000011','CHEVROLET','autospy','active',now()+interval '1 day','operator_pilot');
INSERT INTO public.autospy_watchlists(id,tenant_id,rooftop_id,oem,status) VALUES
 ('f8200000-0000-4000-8000-000000000041','f8200000-0000-4000-8000-000000000001','f8200000-0000-4000-8000-000000000011','CHEVROLET','active');
INSERT INTO public.vehicle_listings(id,tenant_id,owning_store_id,vin,price,condition,status,ymm,mc_raw)
 VALUES('f8200000-0000-4000-8000-000000000051','f8200000-0000-4000-8000-000000000001',
 'f8200000-0000-4000-8000-000000000011','1GCZZZZ00TF920001',50000,'new','active',
 '2026 Chevrolet Silverado 1500','{"build":{"year":2026,"make":"CHEVROLET","model":"Silverado 1500","trim":"LT","drivetrain":"4WD","powertrain":"gas V8","body_type":"crew cab short bed"}}');
SELECT set_config('request.jwt.claims','{"sub":"f8200000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_management_grant_provision_candidate('f8200000-0000-4000-8000-000000000001',
 'f8200000-0000-4000-8000-000000000011','CHEVROLET',('f8200000-0000-4000-8000-0000000000'||i)::uuid,
 'read_management',now()+interval '1 day',0,('f8210000-0000-4000-8000-0000000000'||i)::uuid,
 'Synthetic concurrent inbox explicit grant') FROM unnest(ARRAY[21,23]) i;
SELECT public.autospy_morning_policy_configure_candidate('f8200000-0000-4000-8000-000000000041',true,
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder','f8200000-0000-4000-8000-000000000031',
 ARRAY['f8200000-0000-4000-8000-000000000033']::uuid[],'UTC',to_char(clock_timestamp() AT TIME ZONE 'UTC','HH24:MI'),
 ARRAY[1,2,3,4,5,6,7],now()+interval '12 hours',0,'f8200000-0000-4000-8000-000000000081',
 'Synthetic inbox concurrency policy');
SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',true,
 1,3600,now()+interval '1 hour',0,'f8200000-0000-4000-8000-000000000082','Synthetic inbox concurrency delivery control');
SELECT pg_temp.ic_publish();
COMMIT;
CREATE TEMP TABLE ic_item AS SELECT pg_temp.ic_list()#>'{items,0}' AS value;
CREATE FUNCTION pg_temp.ic_seen_sql(p_command integer) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT format($q$SELECT public.autospy_morning_inbox_seen_candidate(
  'f8200000-0000-4000-8000-000000000033','f8200000-0000-4000-8000-000000000001',
  'f8200000-0000-4000-8000-000000000011','CHEVROLET','inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder',
  %L::uuid,%L,%L::uuid)$q$,value->>'reportId',value->>'itemVersion',
  'f8250000-0000-4000-8000-'||lpad(p_command::text,12,'0')) FROM pg_temp.ic_item
$$;
SELECT pg_temp.ic_assert((SELECT value->>'seenAt' IS NULL AND value->>'reportId' IS NOT NULL FROM ic_item),
 'independent concurrency scene begins with a real due unseen publication');
SELECT dblink_connect('inbox_one','dbname=autospy_test application_name=autospy_inbox_one');
SELECT dblink_connect('inbox_two','dbname=autospy_test application_name=autospy_inbox_two');
SELECT dblink_exec('inbox_one',$q$SET request.jwt.claims='{"sub":"f8200000-0000-4000-8000-000000000031"}'$q$);
SELECT dblink_exec('inbox_two',$q$SET request.jwt.claims='{"sub":"f8200000-0000-4000-8000-000000000031"}'$q$);

-- The same command waits for its first transaction and then replays exactly.
SELECT dblink_exec('inbox_one','BEGIN');
SELECT dblink_exec('inbox_two','BEGIN');
CREATE TEMP TABLE ic_first AS SELECT result FROM dblink('inbox_one',pg_temp.ic_seen_sql(1)) AS t(result jsonb);
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(1));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT pg_temp.ic_assert((SELECT count(*)=0 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE tenant_id='f8200000-0000-4000-8000-000000000001'),'uncommitted acknowledgement is invisible');
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_replay AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT a.result->>'state'='seen' AND a.result->>'replayed'='false'
 AND b.result->>'replayed'='true' AND a.result->>'seenAt'=b.result->>'seenAt'
 AND a.result->>'commandId'=b.result->>'commandId' FROM ic_first a CROSS JOIN ic_replay b)
 AND (SELECT count(*)=1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE tenant_id='f8200000-0000-4000-8000-000000000001'),
 'concurrent same-command acknowledgement creates one immutable receipt');

-- A real new source makes another unread publication. An outer failure must
-- roll back the first seen time as well as the command history row.
UPDATE public.vehicle_listings SET price=51000 WHERE id='f8200000-0000-4000-8000-000000000051';
SELECT pg_temp.ic_publish();
TRUNCATE ic_item;
INSERT INTO ic_item SELECT pg_temp.ic_list()#>'{items,0}';
SELECT dblink_exec('inbox_one','BEGIN');
CREATE TEMP TABLE ic_rollback AS SELECT result FROM dblink('inbox_one',pg_temp.ic_seen_sql(9)) AS t(result jsonb);
SELECT pg_temp.ic_assert((SELECT result->>'state'='seen' FROM ic_rollback),'rollback case actually appends an acknowledgement');
SELECT dblink_exec('inbox_one','ROLLBACK');
SELECT pg_temp.ic_assert(pg_temp.ic_list()#>>'{items,0,seenAt}' IS NULL
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000009'),'outer rollback leaves the new item unseen without receipt residue');

-- Different first commands serialize on the scoped item and retain the same
-- first seen timestamp even though each action has its own audit receipt.
SELECT dblink_exec('inbox_one','BEGIN');
SELECT dblink_exec('inbox_two','BEGIN');
CREATE TEMP TABLE ic_distinct_one AS SELECT result FROM dblink('inbox_one',pg_temp.ic_seen_sql(2)) AS t(result jsonb);
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(3));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_distinct_two AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT a.result->>'state'='seen' AND b.result->>'state'='seen'
 AND a.result->>'replayed'='false' AND b.result->>'replayed'='false'
 AND a.result->>'seenAt'=b.result->>'seenAt' AND a.result->>'commandId'<>b.result->>'commandId'
 FROM ic_distinct_one a CROSS JOIN ic_distinct_two b)
 AND (SELECT count(*)=2 AND count(DISTINCT seen_at)=1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE report_id=(SELECT (value->>'reportId')::uuid FROM ic_item)),
 'concurrent different first commands cannot create divergent first seen timestamps');

-- A committed stop owns the same watchlist lock before the queued seen action.
SELECT dblink_exec('inbox_one','BEGIN');
SELECT * FROM dblink('inbox_one',$q$
 SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',false,
 1,3600,clock_timestamp()+interval '1 hour',1,'f8200000-0000-4000-8000-000000000083','Synthetic stop before queued seen')
$q$) AS t(result jsonb);
SELECT dblink_exec('inbox_two','BEGIN');
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(4));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_stopped AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT result IS NULL FROM ic_stopped)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000004'),'queued acknowledgement observes committed delivery stop');

BEGIN;
SELECT set_config('request.jwt.claims','{"sub":"f8200000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',true,
 1,3600,clock_timestamp()+interval '1 hour',2,'f8200000-0000-4000-8000-000000000084','Synthetic reenable before new publication');
UPDATE public.vehicle_listings SET price=52000 WHERE id='f8200000-0000-4000-8000-000000000051';
SELECT pg_temp.ic_publish();
COMMIT;
TRUNCATE ic_item;
INSERT INTO ic_item SELECT pg_temp.ic_list()#>'{items,0}';
-- A source writer need not know the inbox advisory lock. The seen command
-- waits on its table lock and re-reads the committed bridge after that wait.
SELECT dblink_exec('inbox_one','BEGIN');
SELECT dblink_exec('inbox_one',$q$UPDATE public.vehicle_listings SET price=53000
 WHERE id='f8200000-0000-4000-8000-000000000051'$q$);
SELECT dblink_exec('inbox_two','BEGIN');
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(5));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_changed AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT result IS NULL FROM ic_changed)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000005'),'source change committed during a wait denies the stale item version');
SELECT pg_temp.ic_publish();
TRUNCATE ic_item;
INSERT INTO ic_item SELECT pg_temp.ic_list()#>'{items,0}';

-- Explicit grant revocation also wins while a command is waiting on authority.
SELECT dblink_exec('inbox_one','BEGIN');
SELECT * FROM dblink('inbox_one',$q$
 SELECT public.autospy_management_grant_revoke_candidate('f8200000-0000-4000-8000-000000000001',
 'f8200000-0000-4000-8000-000000000011','f8200000-0000-4000-8000-000000000033','read_management',1,
 'f8230000-0000-4000-8000-000000000001','Synthetic recipient revoke before queued seen')
$q$) AS t(result jsonb);
SELECT dblink_exec('inbox_two','BEGIN');
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(6));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_revoked AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT result IS NULL FROM ic_revoked)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000006'),'queued acknowledgement observes committed recipient revocation');

BEGIN;
SELECT set_config('request.jwt.claims','{"sub":"f8200000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_management_grant_provision_candidate('f8200000-0000-4000-8000-000000000001',
 'f8200000-0000-4000-8000-000000000011','CHEVROLET','f8200000-0000-4000-8000-000000000023',
 'read_management',clock_timestamp()+interval '1 day',2,'f8240000-0000-4000-8000-000000000001','Synthetic explicit recipient regrant');
SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',true,
 1,3600,clock_timestamp()+interval '3 seconds',3,'f8200000-0000-4000-8000-000000000085','Synthetic short control for actual expiry wait');
UPDATE public.vehicle_listings SET price=54000 WHERE id='f8200000-0000-4000-8000-000000000051';
SELECT pg_temp.ic_publish();
COMMIT;
TRUNCATE ic_item;
INSERT INTO ic_item SELECT pg_temp.ic_list()#>'{items,0}';
SELECT pg_temp.ic_assert((SELECT value->>'reportId' IS NOT NULL FROM ic_item),'clock test starts with a current item');
SELECT dblink_exec('inbox_one','BEGIN');
SELECT dblink_exec('inbox_one',$q$DO $lock$ BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:f8200000-0000-4000-8000-000000000041',0));
 END $lock$$q$);
SELECT dblink_exec('inbox_two','BEGIN');
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(7));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT pg_sleep(greatest(0,extract(epoch FROM (SELECT (value->>'expiresAt')::timestamptz FROM ic_item)-clock_timestamp()))+0.05);
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_expired AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT result IS NULL FROM ic_expired)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000007'),
 'delivery deadline that passes during a real lock wait cannot be revived by statement time');

-- Repeat with a recipient-grant deadline, independent of the delivery expiry.
BEGIN;
SELECT set_config('request.jwt.claims','{"sub":"f8200000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',true,
 1,3600,clock_timestamp()+interval '1 hour',4,'f8200000-0000-4000-8000-000000000086','Synthetic control for authority deadline wait');
SELECT public.autospy_management_grant_provision_candidate('f8200000-0000-4000-8000-000000000001',
 'f8200000-0000-4000-8000-000000000011','CHEVROLET','f8200000-0000-4000-8000-000000000023',
 'read_management',clock_timestamp()+interval '3 seconds',3,'f8240000-0000-4000-8000-000000000002','Synthetic short recipient authority');
UPDATE public.vehicle_listings SET price=55000 WHERE id='f8200000-0000-4000-8000-000000000051';
SELECT pg_temp.ic_publish();
COMMIT;
TRUNCATE ic_item;
INSERT INTO ic_item SELECT pg_temp.ic_list()#>'{items,0}';
SELECT pg_temp.ic_assert((SELECT value->>'reportId' IS NOT NULL FROM ic_item),'authority clock test starts with a current item');
SELECT dblink_exec('inbox_one','BEGIN');
SELECT dblink_exec('inbox_one',$q$DO $lock$ BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('autospy-morning-watchlist:f8200000-0000-4000-8000-000000000041',0));
 END $lock$$q$);
SELECT dblink_exec('inbox_two','BEGIN');
SELECT dblink_send_query('inbox_two',pg_temp.ic_seen_sql(8));
SELECT pg_temp.ic_wait_lock('autospy_inbox_two');
SELECT pg_sleep(greatest(0,extract(epoch FROM (SELECT expires_at FROM public.autospy_accountability_grants
 WHERE tenant_id='f8200000-0000-4000-8000-000000000001' AND store_id='f8200000-0000-4000-8000-000000000011'
 AND user_id='f8200000-0000-4000-8000-000000000033' AND action='read_management')-clock_timestamp()))+0.05);
SELECT dblink_exec('inbox_one','COMMIT');
CREATE TEMP TABLE ic_authority_expired AS SELECT result FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT * FROM dblink_get_result('inbox_two') AS t(result jsonb);
SELECT dblink_exec('inbox_two','COMMIT');
SELECT pg_temp.ic_assert((SELECT result IS NULL FROM ic_authority_expired)
 AND NOT EXISTS(SELECT 1 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE command_id='f8250000-0000-4000-8000-000000000008'),
 'authority deadline is checked against the actual clock after the lock wait');

-- Close the independent concurrency scene. These are real append-only stops.
BEGIN;
SELECT set_config('request.jwt.claims','{"sub":"f8200000-0000-4000-8000-000000000031"}',true);
SELECT public.autospy_morning_delivery_configure_candidate('f8200000-0000-4000-8000-000000000041',false,
 1,3600,clock_timestamp()+interval '1 hour',5,'f8200000-0000-4000-8000-000000000087','Synthetic concurrency scene final stop');
COMMIT;
SELECT dblink_disconnect('inbox_one');
SELECT dblink_disconnect('inbox_two');
SELECT pg_temp.ic_assert(pg_temp.ic_list() IS NULL,'concurrency-only scene finishes disabled');
SELECT pg_temp.ic_assert((SELECT count(*)=0 FROM public.autospy_morning_seen_commands_v2_candidate
 WHERE tenant_id='f8100000-0000-4000-8000-000000000001') AND jsonb_array_length(
 public.autospy_morning_inbox_list_candidate('f8100000-0000-4000-8000-000000000033',
 'f8100000-0000-4000-8000-000000000001','f8100000-0000-4000-8000-000000000011','CHEVROLET',
 'inbox-v2-synthetic-contract','inbox-v2-synthetic-decoder')->'items')=1,
 'independent concurrent source and authority changes leave f810 current and unseen');

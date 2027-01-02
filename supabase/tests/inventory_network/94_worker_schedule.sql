-- Files.com worker schedule: no credential in cron (drizzle 0087) and no
-- request while ingestion is paused or stopped
-- (proposed/20270102000000_files_inventory_worker_tick_controls). Stand-ins
-- for pg_net and pg_cron; no Vault anywhere. Synthetic values only.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.expect(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', label; END IF; RAISE NOTICE 'ok  %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.raises(sql text, expected text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE sql; EXCEPTION WHEN OTHERS THEN
    IF expected IS NOT NULL AND position(expected IN SQLERRM) = 0 THEN RAISE EXCEPTION 'FAILED: % (raised %, expected %)', label, SQLERRM, expected; END IF;
    RAISE NOTICE 'ok  % (%)', label, SQLERRM; RETURN; END;
  RAISE EXCEPTION 'FAILED: % (did not raise)', label;
END $$;

CREATE SCHEMA net;
CREATE TABLE net.requests (id bigserial PRIMARY KEY, url text, body jsonb, headers jsonb, timeout_milliseconds integer);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.requests (url, body, headers, timeout_milliseconds) VALUES (url, body, headers, timeout_milliseconds) RETURNING id $$;
CREATE SCHEMA cron;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text NOT NULL, command text NOT NULL, active boolean NOT NULL DEFAULT true);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command) RETURNING jobid $$;
CREATE FUNCTION cron.unschedule(job_id bigint) RETURNS boolean LANGUAGE sql AS $$ DELETE FROM cron.job WHERE jobid = job_id RETURNING true $$;

CREATE TEMP TABLE controls_before AS SELECT ingestion_paused, emergency_stop FROM inventory_feed_controls WHERE id = 1;
CREATE TEMP TABLE stores_before AS SELECT id, feed_import_paused FROM dealer_stores;

-- ── The tick makes no request while ingestion is paused or stopped ───────
-- Each tick is recorded first and checked in a later statement, so the check
-- sees any request the tick made.
CREATE TEMP TABLE ticks (step text PRIMARY KEY, id bigint);
UPDATE inventory_feed_controls SET ingestion_paused = true, emergency_stop = false WHERE id = 1;
INSERT INTO ticks SELECT 'paused', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT id IS NULL FROM ticks WHERE step = 'paused') AND NOT EXISTS (SELECT 1 FROM net.requests), 'paused ingestion: the tick makes no request');
UPDATE inventory_feed_controls SET ingestion_paused = false, emergency_stop = true WHERE id = 1;
INSERT INTO ticks SELECT 'stopped', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT id IS NULL FROM ticks WHERE step = 'stopped') AND NOT EXISTS (SELECT 1 FROM net.requests), 'emergency stop: the tick makes no request');
BEGIN;
DELETE FROM inventory_feed_controls;
INSERT INTO ticks SELECT 'no_controls', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT id IS NULL FROM ticks WHERE step = 'no_controls') AND NOT EXISTS (SELECT 1 FROM net.requests), 'no controls row: the tick makes no request');
ROLLBACK;
BEGIN;
DELETE FROM scheduler_config;
INSERT INTO ticks SELECT 'stopped_unconfigured', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT id IS NULL FROM ticks WHERE step = 'stopped_unconfigured'), 'stopped and unconfigured: the tick returns quietly');
UPDATE inventory_feed_controls SET emergency_stop = false WHERE id = 1;
SELECT pg_temp.raises($$SELECT files_inventory_worker_tick()$$, 'scheduler_not_configured', 'running but unconfigured: the tick fails in the database, visibly');
SELECT pg_temp.expect(NOT EXISTS (SELECT 1 FROM net.requests), 'and still makes no request');
ROLLBACK;

-- ── A live tick reads the secret at run time ─────────────────────────────
UPDATE inventory_feed_controls SET ingestion_paused = false, emergency_stop = false WHERE id = 1;
INSERT INTO ticks SELECT 'live', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT count(*) FROM net.requests) = 1 AND (SELECT id FROM ticks WHERE step = 'live') = (SELECT id FROM net.requests), 'a live tick makes exactly one request and returns its id');
SELECT pg_temp.expect((SELECT r.url = c.functions_base_url || '/functions/v1/files-inventory-worker' AND r.body = '{"reconcile":true}'::jsonb AND r.timeout_milliseconds = 120000
    FROM net.requests r, scheduler_config c), 'to files-inventory-worker, with reconcile, on the 120 second limit');
SELECT pg_temp.expect((SELECT r.headers->>'x-scheduler-secret' = c.invocation_secret AND r.headers->>'Authorization' = 'Bearer ' || c.gateway_key
      AND convert_from(decode(rpad(translate(split_part(c.gateway_key, '.', 2), '-_', '+/'), 4 * ceil(length(split_part(c.gateway_key, '.', 2)) / 4.0)::int, '='), 'base64'), 'utf8')::jsonb->>'role' = 'anon'
    FROM net.requests r, scheduler_config c), 'carrying the scheduler secret, and as bearer only the public anon key');
CREATE TEMP TABLE old_secret AS SELECT invocation_secret s FROM scheduler_config;
SELECT scheduler_rotate_secret();
INSERT INTO ticks SELECT 'rotated', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT r.headers->>'x-scheduler-secret' = c.invocation_secret AND r.headers->>'x-scheduler-secret' <> (SELECT s FROM old_secret)
    FROM net.requests r, scheduler_config c ORDER BY r.id DESC LIMIT 1), 'a rotated secret is sent on the next tick with no reschedule');

-- ── Scheduling stores no credential and replaces a job that did ──────────
INSERT INTO cron.job (jobname, schedule, command) VALUES ('files-inventory-worker', '*/10 * * * *',
  $c$SELECT net.http_post(url := 'https://x.supabase.co/functions/v1/files-inventory-worker', headers := jsonb_build_object('Authorization', 'Bearer eyJsynthetic', 'x-cron-secret', 'synthetic-plaintext-cron-secret'))$c$);
UPDATE inventory_feed_controls SET ingestion_paused = true WHERE id = 1;
SELECT pg_temp.raises($$SELECT schedule_files_inventory_worker('*/15 * * * *; DROP TABLE dealer_stores')$$, 'invalid_cron_expression', 'a malformed schedule is refused');
SELECT pg_temp.expect((SELECT command LIKE '%synthetic-plaintext-cron-secret%' FROM cron.job WHERE jobname = 'files-inventory-worker'), 'and a refused schedule leaves the existing job alone');
SELECT schedule_files_inventory_worker();
SELECT schedule_files_inventory_worker();
SELECT pg_temp.expect((SELECT count(*) FROM cron.job) = 1 AND (SELECT command = 'SELECT public.files_inventory_worker_tick()' AND schedule = '*/15 * * * *' AND active FROM cron.job WHERE jobname = 'files-inventory-worker'),
  'scheduling leaves one job whose command is only the tick call (the job that carried a secret is replaced)');
SELECT pg_temp.expect(NOT EXISTS (SELECT 1 FROM cron.job j, scheduler_config c, old_secret o
    WHERE j.command ~* '(bearer|eyJ|x-cron-secret|x-scheduler-secret|[0-9a-f]{64})' OR position(c.invocation_secret IN j.command) > 0 OR position(c.gateway_key IN j.command) > 0 OR position(o.s IN j.command) > 0),
  'no cron command holds a bearer token, a header or a secret');
SELECT pg_temp.expect((SELECT ingestion_paused FROM inventory_feed_controls WHERE id = 1)
    AND (SELECT bool_and(d.feed_import_paused = b.feed_import_paused) FROM dealer_stores d JOIN stores_before b USING (id)), 'scheduling resumes neither ingestion nor any store');
INSERT INTO ticks SELECT 'scheduled_paused', files_inventory_worker_tick();
SELECT pg_temp.expect((SELECT id IS NULL FROM ticks WHERE step = 'scheduled_paused') AND (SELECT count(*) FROM net.requests) = 2, 'a scheduled tick still makes no request while paused');

-- ── Dealers and the public cannot run any of it ──────────────────────────
SELECT pg_temp.expect((SELECT bool_and(NOT has_function_privilege(r, f, 'EXECUTE'))
    FROM unnest(ARRAY['anon', 'authenticated']) r,
         unnest(ARRAY['public.files_inventory_worker_tick()', 'public.schedule_files_inventory_worker(text)', 'public.unschedule_files_inventory_worker()',
                      'public.files_inventory_worker_prerequisites()', 'public.scheduler_post(text,jsonb,integer)', 'public.scheduler_rotate_secret()', 'public.scheduler_secret_matches(text)']) f),
  'dealers and anon cannot tick, schedule, unschedule, post, rotate or verify');
-- 10_behaviour.sql grants authenticated SELECT on every public table, so this
-- reads as each role instead of checking the grant: row security with no
-- policy must hide the row.
CREATE FUNCTION pg_temp.secret_rows_visible_to(p_role text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN SELECT count(*) INTO n FROM public.scheduler_config; EXCEPTION WHEN insufficient_privilege THEN n := 0; END;
  RESET ROLE;
  RETURN n;
END $$;
SELECT pg_temp.expect((SELECT count(*) FROM scheduler_config) = 1 AND pg_temp.secret_rows_visible_to('anon') = 0 AND pg_temp.secret_rows_visible_to('authenticated') = 0,
  'and cannot read the scheduler secret, with or without a table grant');

SELECT unschedule_files_inventory_worker();
SELECT pg_temp.expect(NOT EXISTS (SELECT 1 FROM cron.job), 'unschedule removes the job');

UPDATE inventory_feed_controls c SET ingestion_paused = b.ingestion_paused, emergency_stop = b.emergency_stop FROM controls_before b WHERE c.id = 1;
DROP SCHEMA cron CASCADE;
DROP SCHEMA net CASCADE;

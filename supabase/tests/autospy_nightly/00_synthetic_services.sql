\set ON_ERROR_STOP 1
-- SYNTHETIC SCRATCH SERVICES ONLY. These functions insert test rows; they
-- neither schedule workers nor perform HTTP requests nor access real Vault.
DO $$ BEGIN
 IF current_database()<>'autospy_test' THEN RAISE EXCEPTION 'synthetic_nightly_requires_autospy_test'; END IF;
 IF EXISTS(SELECT 1 FROM pg_extension WHERE extname IN ('pg_cron','pg_net','supabase_vault','vault'))
 OR to_regnamespace('cron') IS NOT NULL OR to_regnamespace('net') IS NOT NULL OR to_regnamespace('vault') IS NOT NULL
 THEN RAISE EXCEPTION 'synthetic_nightly_refuses_existing_services'; END IF;
 IF to_regclass('public.dealer_stores') IS NULL OR to_regclass('public.autospy_v2_budget') IS NULL
 THEN RAISE EXCEPTION 'synthetic_nightly_requires_existing_scratch_foundations'; END IF;
END $$;
CREATE SCHEMA cron;
CREATE SCHEMA net;
CREATE SCHEMA vault;
CREATE TABLE cron.synthetic_marker(label text NOT NULL CHECK(label='SYNTHETIC_NO_REAL_SCHEDULE_OR_NETWORK'));
INSERT INTO cron.synthetic_marker VALUES('SYNTHETIC_NO_REAL_SCHEDULE_OR_NETWORK');
CREATE TABLE cron.job(jobid bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,jobname text UNIQUE NOT NULL,
 schedule text NOT NULL,command text NOT NULL,username text NOT NULL DEFAULT current_user,active boolean NOT NULL DEFAULT true);
CREATE FUNCTION cron.schedule(job_name text,schedule text,command text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint;
BEGIN
 -- Positional references keep function arguments distinct from target columns.
 INSERT INTO cron.job(jobname,schedule,command) VALUES($1,$2,$3)
 ON CONFLICT(jobname) DO UPDATE SET schedule=excluded.schedule,command=excluded.command,active=true RETURNING jobid INTO result;
 RETURN result;
END $$;
CREATE FUNCTION cron.unschedule(job_id bigint) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN DELETE FROM cron.job WHERE jobid=job_id; RETURN FOUND; END $$;
CREATE TABLE vault.decrypted_secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,decrypted_secret text NOT NULL);
INSERT INTO vault.decrypted_secrets(name,decrypted_secret) VALUES
 ('supabase_url','https://onnbmmdbrsgytfozfozn.supabase.co'),
 ('service_role_key','SYNTHETIC_BEARER_NOT_A_REAL_SERVICE_KEY');
CREATE TABLE net.synthetic_requests(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,url text NOT NULL,
 body jsonb NOT NULL,authorization_hash text,timeout_ms integer NOT NULL,created timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE net._http_response(id bigint PRIMARY KEY,status_code integer,content_type text,headers jsonb,
 content text,timed_out boolean,error_msg text,created timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION net.http_post(url text,body jsonb DEFAULT '{}'::jsonb,params jsonb DEFAULT '{}'::jsonb,
 headers jsonb DEFAULT '{}'::jsonb,timeout_milliseconds integer DEFAULT 1000)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE result bigint;
BEGIN
 IF current_database()<>'autospy_test' THEN RAISE EXCEPTION 'synthetic_http_database_guard'; END IF;
 INSERT INTO net.synthetic_requests(url,body,authorization_hash,timeout_ms)
 VALUES($1,$2,md5($4->>'Authorization'),$5) RETURNING id INTO result;
 RETURN result;
END $$;
SELECT set_config('cron.timezone','UTC',false);

\set ON_ERROR_STOP on
-- Stand-ins for pg_cron and supabase_vault, enough for the file under test.
CREATE SCHEMA cron; CREATE SCHEMA vault;
CREATE TABLE cron.job(jobid bigint PRIMARY KEY, jobname text, command text);
CREATE FUNCTION cron.alter_job(job_id bigint, command text) RETURNS void LANGUAGE sql AS $$ UPDATE cron.job SET command=$2 WHERE jobid=$1 $$;
CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text UNIQUE, secret text, description text);
CREATE VIEW vault.decrypted_secrets AS SELECT id, name, secret AS decrypted_secret FROM vault.secrets;
CREATE FUNCTION vault.create_secret(s text, n text, d text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(name,secret,description) VALUES (n,s,d) RETURNING id $$;
INSERT INTO cron.job VALUES
 (2,'marketcheck-sync', $c$SELECT net.http_post(url:='https://x.supabase.co/functions/v1/marketcheck-sync', headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer eyJanon','x-cron-secret','S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), body:='{}'::jsonb)$c$),
 (33,'autospy-hartford-nightly-pilot', $c$SELECT net.http_post(url:='https://x.supabase.co/functions/v1/autospy-jobs/collect', headers:=jsonb_build_object('Content-Type','application/json','x-cron-secret','S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), body:='{}'::jsonb)$c$),
 (25,'specs-backfill', $c$SELECT net.http_post(url := 'https://x.supabase.co/functions/v1/specs-backfill', headers := '{"Content-Type": "application/json", "Authorization": "Bearer eyJanon", "x-cron-secret": "S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}'::jsonb, body := '{"depth":0}'::jsonb, timeout_milliseconds := 120000);$c$),
 (34,'autospy-hartford-nightly-pilot-end', $c$SELECT cron.unschedule('autospy-hartford-nightly-pilot')$c$);
\i supabase/manual/cron_secret_to_vault.sql
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM cron.job WHERE command LIKE '%S3cret%') THEN RAISE EXCEPTION 'plaintext left'; END IF;
  IF (SELECT count(*) FROM cron.job WHERE command LIKE '%''x-cron-secret'',public.cron_secret_header()%' OR command LIKE '%''x-cron-secret'', public.cron_secret_header()%') <> 3 THEN RAISE EXCEPTION 'jobs not rewritten'; END IF;
  IF (SELECT count(*) FROM cron.job WHERE command LIKE '%public.cron_secret_header()%') <> 3 THEN RAISE EXCEPTION 'json-shape job not rewritten'; END IF;
  IF (SELECT command FROM cron.job WHERE jobid=34) <> $c$SELECT cron.unschedule('autospy-hartford-nightly-pilot')$c$ THEN RAISE EXCEPTION 'unrelated job changed'; END IF;
  IF public.cron_secret_header() <> 'S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' THEN RAISE EXCEPTION 'vault value wrong'; END IF;
  IF has_function_privilege('authenticated','public.cron_secret_header()','EXECUTE') OR has_function_privilege('anon','public.cron_secret_header()','EXECUTE') THEN RAISE EXCEPTION 'header fn exposed'; END IF;
END $$;
-- A rewritten command must still be valid SQL: evaluate its headers expression.
DO $$ DECLARE h jsonb; BEGIN
  EXECUTE 'SELECT ' || substring((SELECT command FROM cron.job WHERE jobid=33) from 'headers:=(jsonb_build_object\(.*?\)), body') INTO h;
  IF h->>'x-cron-secret' <> 'S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' THEN RAISE EXCEPTION 'rewritten header does not evaluate'; END IF;
END $$;
DO $$ DECLARE h jsonb; BEGIN
  EXECUTE 'SELECT ' || substring((SELECT command FROM cron.job WHERE jobid=25) from 'headers := (.*?), body :=') INTO h;
  IF h->>'x-cron-secret' <> 'S3cret-48-chars-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' OR h->>'Authorization' <> 'Bearer eyJanon' THEN RAISE EXCEPTION 'json-shape header does not evaluate'; END IF;
END $$;
-- Rerun is a no-op; a second distinct literal is refused.
\i supabase/manual/cron_secret_to_vault.sql
INSERT INTO cron.job VALUES (40,'a',$c$jsonb_build_object('x-cron-secret','one')$c$),(41,'b',$c$jsonb_build_object('x-cron-secret','two')$c$);
\set ON_ERROR_STOP off
\i supabase/manual/cron_secret_to_vault.sql
\set ON_ERROR_STOP on
DO $$ BEGIN IF (SELECT count(*) FROM cron.job WHERE jobid IN (40,41) AND command LIKE '%public.cron_secret_header()%')<>0 THEN RAISE EXCEPTION 'two-literal run changed jobs'; END IF; END $$;
SELECT 'PASS cron secret moves to vault; jobs rewritten, unrelated jobs untouched, header evaluates, rerun safe, conflicting values refused';

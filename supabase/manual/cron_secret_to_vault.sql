-- Owner-run in the Lovable Cloud SQL editor. Resolves #59 for every scheduled
-- edge call: the shared x-cron-secret moves from plaintext cron.job commands
-- into Vault, read at run time. Lovable's migration tool refuses Vault SQL, so
-- this cannot be a migration. Nothing here prints or returns the secret.
-- Safe to rerun. Rotation is a separate step (see the end of this file).
CREATE OR REPLACE FUNCTION public.cron_secret_header()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret'
$$;
REVOKE ALL ON FUNCTION public.cron_secret_header() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE lit text; n_distinct int; j record; n_left int;
BEGIN
  SELECT count(DISTINCT v) INTO n_distinct FROM (
    SELECT m[1] v FROM cron.job, regexp_matches(command, '''x-cron-secret''\s*,\s*''([^'']+)''', 'gi') m
    UNION ALL SELECT m[1] FROM cron.job, regexp_matches(command, '"x-cron-secret":\s*"([^"]+)"', 'gi') m) x;
  IF n_distinct > 1 THEN RAISE EXCEPTION 'cron jobs carry % different x-cron-secret values; refusing', n_distinct; END IF;
  SELECT coalesce((regexp_match(command, '''x-cron-secret''\s*,\s*''([^'']+)''', 'i'))[1],
                  (regexp_match(command, '"x-cron-secret":\s*"([^"]+)"', 'i'))[1]) INTO lit
    FROM cron.job WHERE command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")' LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_secret') THEN
    IF lit IS NULL THEN RAISE EXCEPTION 'no plaintext cron secret to move and no vault secret cron_secret'; END IF;
    PERFORM vault.create_secret(lit, 'cron_secret', 'x-cron-secret for scheduled edge function calls');
  ELSIF lit IS NOT NULL AND (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'cron_secret') IS DISTINCT FROM lit THEN
    RAISE EXCEPTION 'vault cron_secret differs from the value the jobs still use; rotate only after every job reads vault';
  END IF;
  IF lit IS NOT NULL THEN
    FOR j IN SELECT jobid, command FROM cron.job WHERE position(lit IN command) > 0 LOOP
      -- Two shapes on AL production: jsonb_build_object('x-cron-secret','<v>')
      -- and a JSON text literal '{..., "x-cron-secret": "<v>"}'::jsonb.
      PERFORM cron.alter_job(j.jobid, command := replace(replace(j.command,
        quote_literal(lit), 'public.cron_secret_header()'),
        ', "x-cron-secret": "' || lit || '"}''::jsonb',
        '}''::jsonb || jsonb_build_object(''x-cron-secret'', public.cron_secret_header())'));
    END LOOP;
  END IF;
  SELECT count(*) INTO n_left FROM cron.job WHERE lit IS NOT NULL AND position(lit IN command) > 0;
  IF n_left > 0 THEN RAISE EXCEPTION '% cron jobs still carry the plaintext secret', n_left; END IF;
END $$;

-- Readback. Expected: plaintext_jobs 0, vault_jobs = the jobs that used it,
-- secret_present true. Never select decrypted_secret here.
SELECT
  (SELECT count(*) FROM cron.job WHERE command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")') AS plaintext_jobs,
  (SELECT count(*) FROM cron.job WHERE command LIKE '%public.cron_secret_header()%') AS vault_jobs,
  EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'cron_secret') AS secret_present;

-- Rotation, after the readback is clean (the old value sat in plaintext):
--   1. In the Lovable editor, set the edge secret CRON_SECRET to a new value.
--   2. Immediately run: SELECT vault.update_secret((SELECT id FROM vault.secrets
--      WHERE name='cron_secret'), '<the same new value>');
-- Jobs that fire between the two steps get 401 and run again on their next tick.

-- AutoSpy daily cycle schedule. PREPARED, NOT ACTIVE. Owner-run only, and only
-- after all of these are true:
--   1. Ken has approved live collection in writing.
--   2. ChatGPT's financial protection (PR #279) is merged and deployed, with
--      AUTOSPY_ROLLOUT_LEDGER=enforce confirmed.
--   3. supabase/manual/cron_secret_to_vault.sql has run (public.cron_secret_header exists).
--   4. supabase/proposed/autospy_rollout_cycle_store.sql is installed.
--   5. The integrated /cycle endpoint and #280 approved gateway are deployed,
--      exclusively selected, provider/retention rights and freshness certified.
--
-- Combined cycle candidate: 11:30 UTC, after the documented 11:00 UTC provider
-- refresh window (06:30 EST / 07:30 EDT). This time is not proof of freshness.
-- A verified freshness and retry policy is still required before activation.
-- A separate no-spend 04:30 local preflight remains to be connected.
--
-- Run with: psql -v confirm=SCHEDULE-AUTOSPY-DAILY-CYCLE -f supabase/manual/autospy_rollout_schedule.sql
\set ON_ERROR_STOP on

\if :{?confirm}
\else
  \echo 'Refusing: pass -v confirm=SCHEDULE-AUTOSPY-DAILY-CYCLE after the five conditions above are met.'
  \quit
\endif

SELECT :'confirm' = 'SCHEDULE-AUTOSPY-DAILY-CYCLE' AS confirmed \gset
\if :confirmed
\else
  \echo 'Refusing: pass -v confirm=SCHEDULE-AUTOSPY-DAILY-CYCLE after the five conditions above are met.'
  \quit
\endif

DO $$
BEGIN
  IF to_regprocedure('public.autospy_rollout_reserve_approved(text,text,text,text,text,text,text,text,text,integer,text,bigint)') IS NULL THEN
    RAISE EXCEPTION 'approved aggregate financial gateway not installed';
  END IF;
  IF to_regprocedure('public.cron_secret_header()') IS NULL THEN
    RAISE EXCEPTION 'cron_secret_header() missing: run cron_secret_to_vault.sql first';
  END IF;
  IF to_regprocedure('public.autospy_rollout_cycle_claim(text,text,timestamptz,integer)') IS NULL THEN
    RAISE EXCEPTION 'cycle store not installed';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'autospy-daily-cycle') THEN
    RAISE EXCEPTION 'autospy-daily-cycle already scheduled';
  END IF;
  IF (SELECT setting FROM pg_settings WHERE name = 'cron.timezone') NOT IN ('GMT', 'UTC', 'Etc/UTC') THEN
    RAISE EXCEPTION 'cron.timezone is not UTC';
  END IF;
END $$;

SELECT cron.schedule(
  'autospy-daily-cycle',
  '30 11 * * *',
  $cmd$SELECT net.http_post(
    url := 'https://onnbmmdbrsgytfozfozn.supabase.co/functions/v1/autospy-jobs/cycle',
    headers := jsonb_build_object('Content-Type', 'application/json') || jsonb_build_object('x-cron-secret', public.cron_secret_header()),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )$cmd$
);

-- Readback: one job, no secret literal in its command.
SELECT jobid, jobname, schedule, active, position('x-cron-secret": "' IN command) = 0 AS no_literal_secret
  FROM cron.job WHERE jobname = 'autospy-daily-cycle';

-- Stop (any time): SELECT cron.unschedule('autospy-daily-cycle');
-- The emergency stop does not depend on this: autospy_operator_release_stop() blocks
-- collection at the function even while the job keeps firing.

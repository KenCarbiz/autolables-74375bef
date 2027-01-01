-- Per-job verification for the cron secret move and rotation. Read-only; never
-- selects a secret. Plain SQL, so it runs in the Lovable SQL editor. Run after
-- cron_secret_to_vault.sql, and again after rotation with the rotation time
-- (UTC) put in place of 1970-01-01 in parts 2 and 3.
-- Expected: every row in part 1 has reads_vault = true and plaintext = false;
-- part 2 shows no 401 after the rotation; part 3 shows no failed job runs.

-- 1. The 17 jobs that carried the plaintext secret on 31 Dec 2026.
WITH expected(jobname) AS (VALUES
  ('autolabels_crawl_advertised_prices'), ('marketcheck-sync'), ('title-reminders-sweep'), ('price-drop-reengage'),
  ('ingest-orchestrate-sweep'), ('passport-lead-escalation-every-5-min'), ('epa-fuel-economy-sweep'), ('enrich-sweep-nightly'),
  ('passport-delivery-flush'), ('description-reconcile-nightly'), ('compliance-forms-sweep'), ('oem-document-copy-sweep'),
  ('specs-backfill'), ('carfax-link-sweep'), ('packet-backfill'), ('ct-compliance-digests'), ('files-inventory-worker'))
SELECT e.jobname, j.jobid, j.active, j.schedule,
       j.jobid IS NOT NULL AS present,
       coalesce(j.command LIKE '%public.cron_secret_header()%', false) AS reads_vault,
       coalesce(j.command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")', false) AS plaintext
  FROM expected e LEFT JOIN cron.job j USING (jobname)
 ORDER BY e.jobname;

-- Any other job still holding a literal secret (expected: none).
SELECT jobid, jobname FROM cron.job
 WHERE command ~* '(''x-cron-secret''\s*,\s*''[^'']+''|"x-cron-secret":\s*"[^"]+")';

-- 2. Edge responses since the given time, by status (401 means a job sent the old secret).
SELECT status_code, count(*) AS responses, min(created) AS first_seen, max(created) AS last_seen
  FROM net._http_response WHERE created >= timestamptz '1970-01-01T00:00:00Z'
 GROUP BY status_code ORDER BY status_code;

-- 3. Job runs since the given time that failed in the database.
SELECT j.jobname, d.status, count(*) AS runs, max(d.start_time) AS last_run
  FROM cron.job_run_details d JOIN cron.job j USING (jobid)
 WHERE d.start_time >= timestamptz '1970-01-01T00:00:00Z' AND d.status <> 'succeeded'
 GROUP BY 1, 2 ORDER BY 1;

-- Behaviour checks for supabase/proposed/autospy_rollout_backend.sql.
-- Each block raises on failure and prints "ok <name>" on success.
\i supabase/tests/autospy_rollout/fixture.sql

CREATE OR REPLACE FUNCTION pg_temp.res(p_id text, p_endpoint text DEFAULT '/v2/dealerships/inventory', p_category text DEFAULT 'syndication', p_units integer DEFAULT 1, p_run text DEFAULT 'run-1', p_priority text DEFAULT 'scheduled', p_env text DEFAULT 'sandbox', p_caller text DEFAULT 'autospy-collect', p_rooftop text DEFAULT 'RT-0', p_estimate bigint DEFAULT 0)
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.autospy_rollout_reserve(p_id, p_caller, p_env, 'autospy', 'T1', p_rooftop, p_endpoint, p_category, p_run, p_units, p_priority, p_estimate) $$;
CREATE OR REPLACE FUNCTION pg_temp.check(ok boolean, name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF NOT coalesce(ok, false) THEN RAISE EXCEPTION 'FAIL %', name; END IF; RAISE NOTICE 'ok %', name; END $$;

SELECT pg_temp.check((pg_temp.res('req-unknown-rate', '/v2/unknown'))->>'reason' = 'unknown_rate', 'unknown rate refuses');
SELECT pg_temp.check((pg_temp.res('req-env-mismatch', p_env => 'local'))->>'reason' = 'environment_mismatch', 'development traffic refused by the sandbox gateway');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.autospy_rollout_alert WHERE kind = 'environment_mismatch'), 'environment mismatch alerted');
SELECT pg_temp.check((pg_temp.res('req-caller', p_caller => 'browser'))->>'reason' = 'caller_not_authorized', 'unknown caller refused');
SELECT pg_temp.check((pg_temp.res('req-size', '/v2/batch/neovin/decode/jobs', 'startup_enrichment', 3001))->>'reason' = 'request_size', 'oversized batch refused');
SELECT pg_temp.check((pg_temp.res('req-rooftop', p_rooftop => 'RT-9'))->>'reason' = 'rooftop_ceiling_unconfigured', 'rooftop without an allowance refused');

UPDATE public.autospy_rollout_controls SET release_enabled = false WHERE id;
SELECT pg_temp.check((pg_temp.res('req-closed'))->>'reason' = 'release_closed', 'closed release refuses');
UPDATE public.autospy_rollout_controls SET release_enabled = true WHERE id;

-- Page one is granted, replayed without a second row, dispatched and settled.
SELECT pg_temp.check((pg_temp.res('req-page-1'))->>'granted' = 'true', 'first page reserved');
SELECT pg_temp.check((pg_temp.res('req-page-1'))->>'replay' = 'true', 'duplicate retry replays');
SELECT pg_temp.check((SELECT count(*) FROM public.autospy_rollout_ledger WHERE request_id = 'req-page-1') = 1, 'one ledger row per request');
SELECT pg_temp.check(public.autospy_rollout_dispatch('req-page-1'), 'dispatch rechecks controls');
SELECT pg_temp.check(public.autospy_rollout_settle('req-page-1', 'answered', 1000000) = 'settled', 'settled at the contract rate');

-- Page two times out: the exposure stays reserved as billing_uncertain.
SELECT pg_temp.check((pg_temp.res('req-page-2', p_run => 'run-2'))->>'granted' = 'true', 'second page reserved');
SELECT public.autospy_rollout_dispatch('req-page-2');
SELECT pg_temp.check(public.autospy_rollout_settle('req-page-2', 'no_answer') = 'billing_uncertain', 'timeout keeps billing uncertain');
SELECT pg_temp.check((pg_temp.res('req-page-3', p_run => 'run-3'))->>'reason' = 'page_ceiling', 'third syndication page of the day refused');
SELECT pg_temp.check(NOT public.autospy_rollout_reconcile('req-page-2', 0, '', 'owner'), 'reconcile needs evidence');
SELECT pg_temp.check(public.autospy_rollout_reconcile('req-page-2', 1000000, 'INV-1', 'owner'), 'reconcile with evidence');

-- The run ceiling ($2) refuses a third page in the same run even on a new day budget.
DELETE FROM public.autospy_rollout_ledger WHERE category = 'syndication';
UPDATE public.autospy_rollout_ceiling SET cap_count = 5, approved_by = 'owner', reason = 'raise pages for test' WHERE scope_kind = 'syndication_pages';
SELECT pg_temp.check((pg_temp.res('run-a-1', p_run => 'run-a'))->>'granted' = 'true' AND (pg_temp.res('run-a-2', p_run => 'run-a'))->>'granted' = 'true', 'two pages in one run');
SELECT pg_temp.check((pg_temp.res('run-a-3', p_run => 'run-a'))->>'reason' = 'run_ceiling', 'run ceiling refuses a third page');

-- Underestimates are reserved at the contract rate; larger estimates win.
SELECT pg_temp.check(((pg_temp.res('est-low', '/v2/decode/car/neovin/specs', 'recurring_enrichment', 1, 'e1', p_estimate => 1))->>'reserved_microusd')::bigint = 80000, 'underestimate reserved at contract rate');
SELECT pg_temp.check(((pg_temp.res('est-high', '/v2/decode/car/neovin/specs', 'recurring_enrichment', 1, 'e1', p_estimate => 90000))->>'reserved_microusd')::bigint = 90000, 'higher estimate reserved');

-- Startup and recurring enrichment are separate ledgers.
DELETE FROM public.autospy_rollout_ledger;
SELECT pg_temp.check((pg_temp.res('startup-750', '/v2/batch/neovin/decode/jobs', 'startup_enrichment', 750, 'job-1'))->>'granted' = 'true', 'cold start 750 VINs = $60 reserved');
SELECT pg_temp.check((pg_temp.res('startup-200', '/v2/batch/neovin/decode/jobs', 'startup_enrichment', 200, 'job-2'))->>'reason' = 'category_ceiling', 'startup ceiling $75 refuses $16 more');
-- Discretionary work stops at 90% of a ceiling ($68 of $75).
SELECT pg_temp.check((pg_temp.res('disc-1', '/v2/batch/neovin/decode/jobs', 'startup_enrichment', 100, 'job-4', 'discretionary'))->>'reason' = 'critical_threshold_discretionary', 'discretionary stops above 90%');
SELECT pg_temp.check((pg_temp.res('recurring-200', '/v2/batch/neovin/decode/jobs', 'recurring_enrichment', 200, 'job-3'))->>'granted' = 'true', 'recurring allowance is separate');
SELECT pg_temp.check(EXISTS (SELECT 1 FROM public.autospy_rollout_alert WHERE alert_key LIKE 'threshold:category:startup_enrichment:75:%'), '75% startup alert raised');
SELECT public.autospy_rollout_note('dedupe-probe', 'probe', 'info', 'test', 'first');
SELECT public.autospy_rollout_note('dedupe-probe', 'probe', 'info', 'test', 'second');
SELECT pg_temp.check((SELECT count(*) = 1 AND max(occurrences) = 2 FROM public.autospy_rollout_alert WHERE alert_key = 'dedupe-probe'), 'alerts are deduplicated by key');


-- Emergency stop: no new reservations, a queued reservation cannot dispatch, in-flight stays accounted.
SELECT pg_temp.check((pg_temp.res('queued-1', '/v2/decode/car/neovin/specs', 'recurring_enrichment', 1, 'job-5'))->>'granted' = 'true', 'queued reservation');
SELECT public.autospy_rollout_emergency_stop('owner');
SELECT pg_temp.check(NOT public.autospy_rollout_dispatch('queued-1'), 'stop blocks dispatch');
SELECT pg_temp.check((SELECT state FROM public.autospy_rollout_ledger WHERE request_id = 'queued-1') = 'released', 'queued reservation released');
SELECT pg_temp.check((pg_temp.res('after-stop', '/v2/decode/car/neovin/specs', 'recurring_enrichment', 1, 'job-6'))->>'reason' = 'emergency_stop', 'stop refuses new work');
SELECT pg_temp.check((public.autospy_rollout_summary())->>'emergency_stop' = 'true', 'summary shows the stop');

-- Ceiling changes need a fresh approver and reason, and are audited.
DO $$ BEGIN
  BEGIN
    UPDATE public.autospy_rollout_ceiling SET cap_microusd = 999000000 WHERE scope_kind = 'category' AND scope_key = 'syndication';
    RAISE EXCEPTION 'FAIL ceiling raised without approval';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'ceiling_change_needs_new_approval_and_reason' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'ok ceiling change without approval refused';
END $$;
SELECT pg_temp.check((SELECT count(*) FROM public.autospy_rollout_ceiling_history) >= 11, 'ceiling history recorded');

-- Registry claims: concurrent planners never claim the same VIN; sufficient rows are reused.
DELETE FROM public.autospy_vin_enrichment_claim;
DELETE FROM public.autospy_vin_registry;
INSERT INTO public.autospy_vin_registry (vin, model_year, make, model, trim_name, drivetrain, package_codes, total_msrp_cents, completeness, verified_at, reuse_scope)
VALUES ('JN8AZ2NE0R9000001', 2027, 'INFINITI', 'QX60', 'LUXE', 'AWD', ARRAY['P1'], 6000000, 'exact_build', now(), ARRAY['autospy','marketpass']),
       ('JN8AZ2NE0R9000002', 2027, 'INFINITI', 'QX60', 'LUXE', 'AWD', NULL, 6000000, 'model_comparison', now(), ARRAY['autospy']),
       ('JN8AZ2NE0R9000003', 2027, 'LEXUS', 'RX', 'BASE', 'AWD', NULL, 5000000, 'model_comparison', now(), ARRAY['autospy']),
       ('JN8AZ2NE0R9000004', 2027, 'INFINITI', 'QX60', 'LUXE', 'AWD', ARRAY['P1'], 6000000, 'exact_build', now() - interval '400 days', ARRAY['autospy']);
UPDATE public.autospy_vin_registry SET retain_until = now() - interval '1 day' WHERE vin = 'JN8AZ2NE0R9000004';
SELECT pg_temp.check((SELECT array_agg(vin ORDER BY vin) FROM public.autospy_claim_vin_enrichment(ARRAY['JN8AZ2NE0R9000001','JN8AZ2NE0R9000002','JN8AZ2NE0R9000003','JN8AZ2NE0R9000004','jn8az2ne0r9000005','bad'], gen_random_uuid(), 'exact_build'))
  = ARRAY['JN8AZ2NE0R9000003','JN8AZ2NE0R9000004','JN8AZ2NE0R9000005'], 'claims only missing, expired or decodable VINs');
SELECT pg_temp.check((SELECT count(*) FROM public.autospy_claim_vin_enrichment(ARRAY['JN8AZ2NE0R9000003','JN8AZ2NE0R9000005'], gen_random_uuid(), 'exact_build')) = 0, 'a second planner claims nothing already claimed');
SELECT pg_temp.check((SELECT count(*) FROM public.autospy_claim_vin_enrichment(ARRAY['JN8AZ2NE0R9000001','JN8AZ2NE0R9000002'], gen_random_uuid(), 'model_comparison')) = 0, 'model comparison reuses partial evidence');

-- No runtime role but service_role reaches the tables or functions.
SELECT pg_temp.check(NOT has_table_privilege('anon', 'public.autospy_rollout_ledger', 'SELECT') AND NOT has_table_privilege('authenticated', 'public.autospy_vin_registry', 'SELECT'), 'tables closed to anon and authenticated');
SELECT pg_temp.check(NOT has_function_privilege('authenticated', 'public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.autospy_rollout_emergency_stop(text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.autospy_rollout_reserve(text,text,text,text,text,text,text,text,text,integer,text,bigint)', 'EXECUTE'), 'functions are service_role only');
SELECT pg_temp.check((SELECT bool_and(relrowsecurity) FROM pg_class WHERE relname LIKE 'autospy_rollout_%' AND relkind = 'r') AND (SELECT relrowsecurity FROM pg_class WHERE relname = 'autospy_vin_registry'), 'row level security on every table');
SELECT pg_temp.check((SELECT bool_and(p.prosecdef AND p.proconfig::text LIKE '%search_path=public, pg_temp%') FROM pg_proc p WHERE p.proname LIKE 'autospy_rollout_%' OR p.proname = 'autospy_claim_vin_enrichment'), 'definer functions pin search_path');

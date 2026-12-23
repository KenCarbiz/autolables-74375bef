-- Behaviour of the PROPOSED Instant VIN pull ledger v2 (20261223090000) on top
-- of 0093 as applied. Applied twice: the migration must be re-runnable.
\ir ../../proposed/20261223090000_instant_vin_pull_ledger_v2.sql
\ir ../../proposed/20261223090000_instant_vin_pull_ledger_v2.sql

CREATE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION pg_temp.expect_error(sql text, needle text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL expected error containing "%": %', needle, sql;
EXCEPTION WHEN raise_exception OR insufficient_privilege OR check_violation OR unique_violation THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in SQLERRM) = 0 THEN RAISE EXCEPTION 'FAIL wrong error "%" for %', SQLERRM, sql; END IF;
  RAISE NOTICE 'PASS refused: %', needle;
END $$;

-- The production settings, nothing recorded.
CREATE FUNCTION pg_temp.reset() RETURNS void LANGUAGE sql AS $$
  DELETE FROM public.instant_vin_pulls;
  UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 100, per_tenant_monthly_cap = 100,
    emergency_stop = false, emergency_note = NULL, daily_pull_cap = NULL, per_tenant_daily_cap = NULL,
    duplicate_window_minutes = 60, product_autolabels = true, product_autofilm = true WHERE id = 1;
$$;
CREATE FUNCTION pg_temp.vin(n integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'TESTVXN' || lpad(n::text, 10, '0') $$;
CREATE FUNCTION pg_temp.auth(p_tenant uuid, p_vin text, p_via text DEFAULT 'member', p_product text DEFAULT 'autolabels', p_rid uuid DEFAULT gen_random_uuid())
RETURNS TABLE (authorized boolean, reason text, pull_id bigint, month_pulls integer, monthly_pull_cap integer, day_pulls integer, daily_pull_cap integer, retry_after_seconds integer)
LANGUAGE sql AS $$ SELECT * FROM public.instant_vin_authorize_pull_v2(p_tenant, p_vin, p_via, p_product, p_rid) $$;
CREATE FUNCTION pg_temp.seed(p_tenant uuid, p_vin text, p_at timestamptz, p_outcome text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, product, outcome, at) VALUES (p_tenant, p_vin, 'member', 'autolabels', p_outcome, p_at) $$;
CREATE FUNCTION pg_temp.why(p_tenant uuid, p_vin text, p_product text DEFAULT 'autolabels') RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(reason, 'authorized') FROM pg_temp.auth(p_tenant, p_vin, 'member', p_product) $$;
\set A '\'11111111-1111-1111-1111-111111111111\''
\set B '\'22222222-2222-2222-2222-222222222222\''

-- L1 the new columns exist; the existing row takes the defaults, which keep today's limits.
SELECT pg_temp.ok((SELECT NOT emergency_stop AND emergency_note IS NULL AND daily_pull_cap IS NULL AND per_tenant_daily_cap IS NULL
    AND duplicate_window_minutes = 60 AND product_autolabels AND product_autofilm AND updated_by IS NULL
    AND enabled AND monthly_pull_cap = 100 AND per_tenant_monthly_cap = 100
  FROM public.instant_vin_authorization WHERE id = 1), 'L1 production row keeps its caps and takes the v2 defaults');
SELECT pg_temp.ok((SELECT count(*) = 6 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'instant_vin_pulls'
  AND column_name IN ('product', 'request_id', 'outcome', 'http_status', 'latency_ms', 'finished_at')), 'L1 six pull columns');
SELECT pg_temp.ok(to_regclass('public.instant_vin_pulls_request_id_key') IS NOT NULL AND to_regclass('public.instant_vin_pulls_tenant_vin_at_idx') IS NOT NULL, 'L1 both indexes');
SELECT pg_temp.expect_error($$UPDATE public.instant_vin_authorization SET daily_pull_cap = -1$$, 'daily_pull_cap');
SELECT pg_temp.expect_error($$UPDATE public.instant_vin_authorization SET per_tenant_daily_cap = -1$$, 'per_tenant_daily_cap');
SELECT pg_temp.expect_error($$UPDATE public.instant_vin_authorization SET duplicate_window_minutes = 10081$$, 'duplicate_window_minutes');
SELECT pg_temp.expect_error($$UPDATE public.instant_vin_authorization SET duplicate_window_minutes = -1$$, 'duplicate_window_minutes');
SELECT pg_temp.expect_error($$INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, product) VALUES ('11111111-1111-1111-1111-111111111111', 'TESTVXN0000000001', 'member', 'autospy')$$, 'product');
SELECT pg_temp.expect_error($$INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, outcome) VALUES ('11111111-1111-1111-1111-111111111111', 'TESTVXN0000000001', 'member', 'maybe')$$, 'outcome');

-- L2 v1 is unchanged, byte for byte and in its grants, and still answers as before.
SELECT pg_temp.ok((SELECT f.def = md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid, text, text)'::regprocedure))
    AND f.acl = (SELECT proacl::text FROM pg_proc WHERE oid = 'public.instant_vin_authorize_pull(uuid, text, text)'::regprocedure)
  FROM public.v1_fingerprint f), 'L2 v1 definition and grants unchanged');
SELECT pg_temp.reset();
SELECT pg_temp.ok((SELECT authorized AND reason IS NULL AND month_pulls = 1 AND monthly_pull_cap = 100
  FROM public.instant_vin_authorize_pull(:A, '5n1dl1fs7tc000017', 'member')), 'L2 v1 still authorizes');
SELECT pg_temp.ok((SELECT count(*) = 1 AND bool_and(product IS NULL AND request_id IS NULL AND outcome IS NULL AND vin = '5N1DL1FS7TC000017')
  FROM public.instant_vin_pulls), 'L2 v1 row has no v2 fields');

-- L3 an authorized pull is recorded once, with its product and request id.
SELECT pg_temp.reset();
SELECT pg_temp.ok((SELECT authorized AND reason IS NULL AND pull_id IS NOT NULL AND month_pulls = 1 AND monthly_pull_cap = 100
    AND day_pulls = 1 AND daily_pull_cap IS NULL AND retry_after_seconds IS NULL
  FROM pg_temp.auth(:A, ' 5n1dl1fs7tc000017 ', 'sister_app', 'autofilm', 'aaaaaaaa-0000-0000-0000-000000000001')), 'L3 authorizes and reports the counts');
SELECT pg_temp.ok((SELECT count(*) = 1 AND bool_and(tenant_id = :A AND vin = '5N1DL1FS7TC000017' AND requested_via = 'sister_app'
    AND product = 'autofilm' AND request_id = 'aaaaaaaa-0000-0000-0000-000000000001' AND outcome IS NULL AND finished_at IS NULL)
  FROM public.instant_vin_pulls), 'L3 one row, VIN normalized, outcome pending');

-- L4 invalid_request comes first and records nothing.
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET emergency_stop = true, enabled = false WHERE id = 1;
SELECT pg_temp.ok((SELECT reason = 'invalid_request' AND NOT authorized AND pull_id IS NULL FROM pg_temp.auth(NULL, pg_temp.vin(1))), 'L4 no tenant');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, 'TESTVXN000000001')), 'L4 short VIN');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, 'TESTVXN000000000O')), 'L4 O in VIN');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, NULL)), 'L4 no VIN');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, pg_temp.vin(1), 'browser')), 'L4 unknown via');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, pg_temp.vin(1), NULL)), 'L4 no via');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, pg_temp.vin(1), 'member', 'autospy')), 'L4 unknown product');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:A, pg_temp.vin(1), 'member', NULL)), 'L4 no product');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM public.instant_vin_authorize_pull_v2(:A, pg_temp.vin(1), 'member', 'autolabels', NULL)), 'L4 no request id');
SELECT pg_temp.reset();
SELECT pg_temp.ok((SELECT authorized FROM pg_temp.auth(:A, pg_temp.vin(1), 'member', 'autolabels', 'bbbbbbbb-0000-0000-0000-000000000001')), 'L4 first use of a request id');
SELECT pg_temp.ok((SELECT reason = 'invalid_request' FROM pg_temp.auth(:B, pg_temp.vin(2), 'member', 'autolabels', 'bbbbbbbb-0000-0000-0000-000000000001')), 'L4 a reused request id');
SELECT pg_temp.ok((SELECT count(*) = 1 FROM public.instant_vin_pulls), 'L4 refusals record nothing');

-- L5 the emergency stop wins over every later check, the switch included.
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET emergency_stop = true, emergency_note = 'test', enabled = false, product_autolabels = false, monthly_pull_cap = 0 WHERE id = 1;
SELECT pg_temp.ok((SELECT reason = 'emergency_stop' AND NOT authorized AND pull_id IS NULL AND monthly_pull_cap = 0 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L5 emergency_stop first');
UPDATE public.instant_vin_authorization SET enabled = true, product_autolabels = true, monthly_pull_cap = 100 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'emergency_stop', 'L5 emergency_stop alone refuses an enabled ledger');
SELECT pg_temp.ok((SELECT count(*) = 0 FROM public.instant_vin_pulls), 'L5 nothing recorded');

-- L6 not_authorized when the owner's switch is off, before the product switch.
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET enabled = false, product_autolabels = false WHERE id = 1;
SELECT pg_temp.ok((SELECT reason = 'not_authorized' AND monthly_pull_cap = 100 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L6 not_authorized before product_disabled');

-- L7 product_disabled refuses one product only, before the in-flight check.
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET product_autofilm = false WHERE id = 1;
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '5 seconds');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1), 'autofilm') = 'product_disabled', 'L7 product_disabled before in_flight');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(2), 'autolabels') = 'authorized', 'L7 the other product still pulls');
UPDATE public.instant_vin_authorization SET product_autofilm = true, product_autolabels = false WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(3), 'autolabels') = 'product_disabled' AND pg_temp.why(:A, pg_temp.vin(3), 'autofilm') = 'authorized', 'L7 each product switch is separate');

-- L8 in_flight: an unfinished pull for the same rooftop and VIN younger than 120 s.
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '10 seconds');
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '20 minutes', 'ok');
SELECT pg_temp.ok((SELECT reason = 'in_flight' AND NOT authorized AND retry_after_seconds BETWEEN 109 AND 110 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L8 in_flight before duplicate, retry when the 120 s lapse');
SELECT pg_temp.ok(pg_temp.why(:B, pg_temp.vin(1)) = 'authorized', 'L8 another rooftop is not held');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(2)) = 'authorized', 'L8 another VIN is not held');
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '119 seconds');
SELECT pg_temp.ok((SELECT reason = 'in_flight' AND retry_after_seconds BETWEEN 1 AND 2 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L8 still in flight at 119 s');
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '121 seconds');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L8 in flight expires after 120 s');
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '5 seconds', 'error');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L8 a finished failure is neither in flight nor a duplicate');

-- L9 duplicate_recent_pull: a successful decode for the same rooftop and VIN inside the window.
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '10 minutes', 'ok');
SELECT pg_temp.ok((SELECT reason = 'duplicate_recent_pull' AND NOT authorized AND retry_after_seconds BETWEEN 2999 AND 3000 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L9 duplicate, retry when the 60 minutes lapse');
SELECT pg_temp.ok(pg_temp.why(:B, pg_temp.vin(1)) = 'authorized', 'L9 another rooftop may buy the same VIN');
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '2 minutes', 'unsupported');
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '3 minutes', 'rate_limited');
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '4 minutes', 'timeout');
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '5 minutes', 'error');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L9 only an ok outcome is a duplicate');
SELECT pg_temp.reset();
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '61 minutes', 'ok');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L9 outside the window');
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET duplicate_window_minutes = 5 WHERE id = 1;
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '10 minutes', 'ok');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L9 the window is the configured one');
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET duplicate_window_minutes = 0 WHERE id = 1;
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '1 second', 'ok');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L9 a window of 0 is off');
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET duplicate_window_minutes = 10080, daily_pull_cap = 0 WHERE id = 1;
SELECT pg_temp.seed(:A, pg_temp.vin(1), now() - interval '6 days', 'ok');
SELECT pg_temp.ok((SELECT reason = 'duplicate_recent_pull' AND retry_after_seconds BETWEEN 86399 AND 86400 FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L9 a week-long window, duplicate before daily_cap');

-- L10 caps: daily before monthly, all rooftops before one rooftop; every row counts whatever its outcome.
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET daily_pull_cap = 2 WHERE id = 1;
SELECT pg_temp.seed(:B, pg_temp.vin(11), now() - interval '10 minutes', 'error');
SELECT pg_temp.seed(:B, pg_temp.vin(12), now() - interval '11 minutes', 'unsupported');
SELECT pg_temp.seed(:B, pg_temp.vin(13), date_trunc('day', now()) - interval '1 second', 'ok');
SELECT pg_temp.ok((SELECT reason = 'daily_cap' AND NOT authorized AND day_pulls = 2 AND daily_pull_cap = 2 AND retry_after_seconds IS NULL
  FROM pg_temp.auth(:A, pg_temp.vin(1))), 'L10 daily_cap counts failed rows and only today');
UPDATE public.instant_vin_authorization SET per_tenant_daily_cap = 0 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'daily_cap', 'L10 daily_cap before tenant_daily_cap');
UPDATE public.instant_vin_authorization SET daily_pull_cap = 3, per_tenant_daily_cap = 2 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:B, pg_temp.vin(1)) = 'tenant_daily_cap', 'L10 tenant_daily_cap for the rooftop that used its day');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L10 another rooftop still pulls');
SELECT pg_temp.ok((SELECT reason = 'daily_cap' AND day_pulls = 3 FROM pg_temp.auth(:A, pg_temp.vin(2))), 'L10 and that pull counts toward the day');
UPDATE public.instant_vin_authorization SET daily_pull_cap = NULL, per_tenant_daily_cap = 2,
  monthly_pull_cap = (SELECT count(*) FROM public.instant_vin_pulls WHERE at >= date_trunc('month', now())) WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:B, pg_temp.vin(1)) = 'tenant_daily_cap', 'L10 tenant_daily_cap before monthly_cap');

SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 3 WHERE id = 1;
SELECT pg_temp.seed(:B, pg_temp.vin(21), date_trunc('month', now()) + interval '1 second', 'ok');
SELECT pg_temp.seed(:B, pg_temp.vin(22), now() - interval '1 hour', 'error');
SELECT pg_temp.seed(:B, pg_temp.vin(23), date_trunc('month', now()) - interval '1 second', 'ok');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'authorized', 'L10 a row from last month does not count');
SELECT pg_temp.ok((SELECT reason = 'monthly_cap' AND month_pulls = 3 AND monthly_pull_cap = 3 FROM pg_temp.auth(:A, pg_temp.vin(2))), 'L10 monthly_cap at the cap');
UPDATE public.instant_vin_authorization SET per_tenant_monthly_cap = 0 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(2)) = 'monthly_cap', 'L10 monthly_cap before tenant_monthly_cap');
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 100, per_tenant_monthly_cap = 2 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:B, pg_temp.vin(2)) = 'tenant_monthly_cap', 'L10 tenant_monthly_cap for the rooftop that used its month');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(2)) = 'authorized', 'L10 another rooftop still pulls');
SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 0 WHERE id = 1;
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'monthly_cap', 'L10 a cap of 0 refuses');

-- L11 finish_pull records the provider's answer once.
SELECT pg_temp.reset();
SELECT pull_id AS pid FROM pg_temp.auth(:A, pg_temp.vin(1)) \gset
SELECT pg_temp.ok(public.instant_vin_finish_pull(:pid, 'ok', 200, 812), 'L11 finish');
SELECT pg_temp.ok(NOT public.instant_vin_finish_pull(:pid, 'error', 500, 5), 'L11 a second finish changes nothing');
SELECT pg_temp.ok((SELECT outcome = 'ok' AND http_status = 200 AND latency_ms = 812 AND finished_at IS NOT NULL FROM public.instant_vin_pulls WHERE id = :pid), 'L11 the first answer stands');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(1)) = 'duplicate_recent_pull', 'L11 a finished ok pull makes the next one a duplicate');
SELECT pull_id AS pid2 FROM pg_temp.auth(:A, pg_temp.vin(2)) \gset
SELECT pg_temp.ok(NOT public.instant_vin_finish_pull(:pid2, 'bogus', 200, 1) AND NOT public.instant_vin_finish_pull(:pid2, NULL, 200, 1), 'L11 an unknown outcome is refused');
SELECT pg_temp.ok(NOT public.instant_vin_finish_pull(NULL, 'ok', 200, 1) AND NOT public.instant_vin_finish_pull(987654321, 'ok', 200, 1), 'L11 an unknown pull is refused');
SELECT pg_temp.ok((SELECT outcome IS NULL AND finished_at IS NULL FROM public.instant_vin_pulls WHERE id = :pid2), 'L11 refused finishes leave the row pending');
SELECT pg_temp.ok(public.instant_vin_finish_pull(:pid2, 'timeout', NULL, -3), 'L11 finish a timeout');
SELECT pg_temp.ok((SELECT outcome = 'timeout' AND http_status IS NULL AND latency_ms IS NULL FROM public.instant_vin_pulls WHERE id = :pid2), 'L11 no status, a negative latency is not stored');
SELECT pg_temp.ok(pg_temp.why(:A, pg_temp.vin(2)) = 'authorized', 'L11 a timed-out pull may be retried at once');

-- L12 two sessions racing: the advisory lock serializes them, so a cap of 1 admits one pull.
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE SCHEMA ivtest;
CREATE FUNCTION ivtest.authorize_and_hold(p_tenant uuid, p_vin text, p_hold double precision)
RETURNS TABLE (authorized boolean, reason text, done timestamptz) LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.instant_vin_authorize_pull_v2(p_tenant, p_vin, 'member', 'autolabels', gen_random_uuid());
  PERFORM pg_sleep(p_hold);
  RETURN QUERY SELECT r.authorized, r.reason, clock_timestamp();
END $$;
CREATE TEMP TABLE race (label text, session text, authorized boolean, reason text, done timestamptz, started timestamptz);
CREATE FUNCTION pg_temp.race(label text, a_tenant uuid, a_vin text, b_tenant uuid, b_vin text, conn text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE t0 timestamptz := clock_timestamp();
BEGIN
  PERFORM dblink_connect('ra', conn);
  PERFORM dblink_connect('rb', conn);
  PERFORM dblink_send_query('ra', format('SELECT * FROM ivtest.authorize_and_hold(%L, %L, 1.5)', a_tenant, a_vin));
  PERFORM pg_sleep(0.3);
  PERFORM dblink_send_query('rb', format('SELECT * FROM ivtest.authorize_and_hold(%L, %L, 0)', b_tenant, b_vin));
  INSERT INTO race SELECT label, 'a', x.authorized, x.reason, x.done, t0 FROM dblink_get_result('ra') AS x(authorized boolean, reason text, done timestamptz);
  INSERT INTO race SELECT label, 'b', x.authorized, x.reason, x.done, t0 FROM dblink_get_result('rb') AS x(authorized boolean, reason text, done timestamptz);
  PERFORM dblink_disconnect('ra');
  PERFORM dblink_disconnect('rb');
END $$;
SELECT format('host=%s port=%s dbname=%s user=%s', :'pghost', :'pgport', current_database(), current_user) AS conn \gset

SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 1 WHERE id = 1;
SELECT pg_temp.race('monthly', :A, pg_temp.vin(1), :B, pg_temp.vin(2), :'conn');
SELECT pg_temp.ok((SELECT bool_and(authorized) FROM race WHERE label = 'monthly' AND session = 'a')
  AND (SELECT NOT authorized AND reason = 'monthly_cap' FROM race WHERE label = 'monthly' AND session = 'b'), 'L12 cap of 1: the first session pulls, the second is refused monthly_cap');
SELECT pg_temp.ok((SELECT b.done >= b.started + interval '1.5 seconds' FROM race b WHERE b.label = 'monthly' AND b.session = 'b'), 'L12 the second session waited for the first to commit');
SELECT pg_temp.ok((SELECT count(*) = 1 FROM public.instant_vin_pulls), 'L12 one pull recorded');

SELECT pg_temp.reset();
UPDATE public.instant_vin_authorization SET per_tenant_daily_cap = 1 WHERE id = 1;
SELECT pg_temp.race('tenant_daily', :A, pg_temp.vin(1), :A, pg_temp.vin(2), :'conn');
SELECT pg_temp.ok((SELECT authorized FROM race WHERE label = 'tenant_daily' AND session = 'a')
  AND (SELECT NOT authorized AND reason = 'tenant_daily_cap' FROM race WHERE label = 'tenant_daily' AND session = 'b'), 'L12 rooftop daily cap of 1 holds under a race');

SELECT pg_temp.reset();
SELECT pg_temp.race('same_vin', :A, pg_temp.vin(1), :A, pg_temp.vin(1), :'conn');
SELECT pg_temp.ok((SELECT authorized FROM race WHERE label = 'same_vin' AND session = 'a')
  AND (SELECT NOT authorized AND reason = 'in_flight' FROM race WHERE label = 'same_vin' AND session = 'b'), 'L12 the same VIN from another session reads in_flight');
SELECT pg_temp.ok((SELECT count(*) = 1 FROM public.instant_vin_pulls), 'L12 one decode bought for two scans');

-- L13 privileges: only the service role authorizes and finishes; definer rights with a pinned search path.
SELECT pg_temp.ok(NOT has_function_privilege('anon', 'public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.instant_vin_finish_pull(bigint, text, integer, integer)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.instant_vin_finish_pull(bigint, text, integer, integer)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.instant_vin_finish_pull(bigint, text, integer, integer)', 'EXECUTE'), 'L13 execute is service_role only');
SELECT pg_temp.ok(NOT EXISTS (SELECT 1 FROM pg_proc p, aclexplode(p.proacl) x
  WHERE p.proname IN ('instant_vin_authorize_pull_v2', 'instant_vin_finish_pull') AND x.grantee = 0), 'L13 nothing granted to PUBLIC');
SELECT pg_temp.ok((SELECT bool_and(prosecdef AND proconfig = ARRAY['search_path=pg_catalog, public'])
  FROM pg_proc WHERE proname IN ('instant_vin_authorize_pull_v2', 'instant_vin_finish_pull') AND pronamespace = 'public'::regnamespace), 'L13 security definer, pinned search_path');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.instant_vin_pulls', 'SELECT')
  AND NOT has_table_privilege('anon', 'public.instant_vin_pulls', 'SELECT')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.instant_vin_authorization', 'UPDATE'), 'L13 table grants unchanged');
SELECT pg_temp.reset();
SET ROLE service_role;
SELECT pg_temp.ok((SELECT authorized FROM public.instant_vin_authorize_pull_v2('11111111-1111-1111-1111-111111111111', 'TESTVXN0000000001', 'member', 'autolabels', gen_random_uuid())), 'L13 service_role authorizes');
SELECT pg_temp.ok(public.instant_vin_finish_pull((SELECT max(id) FROM public.instant_vin_pulls), 'ok', 200, 10), 'L13 service_role finishes without an UPDATE grant');
RESET ROLE;
SET ROLE authenticated;
SELECT pg_temp.expect_error($$SELECT * FROM public.instant_vin_authorize_pull_v2('11111111-1111-1111-1111-111111111111', 'TESTVXN0000000002', 'member', 'autolabels', gen_random_uuid())$$, 'permission denied');
SELECT pg_temp.expect_error($$SELECT public.instant_vin_finish_pull(1, 'ok', 200, 1)$$, 'permission denied');
RESET ROLE;
SET ROLE anon;
SELECT pg_temp.expect_error($$SELECT * FROM public.instant_vin_authorize_pull_v2('11111111-1111-1111-1111-111111111111', 'TESTVXN0000000002', 'member', 'autolabels', gen_random_uuid())$$, 'permission denied');
RESET ROLE;

-- L14 rollback removes v2 and leaves 0093 working; the migration re-applies cleanly afterwards.
\ir ../../proposed/20261223090000_instant_vin_pull_ledger_v2.rollback.sql
SELECT pg_temp.ok(to_regprocedure('public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)') IS NULL
  AND to_regprocedure('public.instant_vin_finish_pull(bigint, text, integer, integer)') IS NULL
  AND to_regclass('public.instant_vin_pulls_request_id_key') IS NULL AND to_regclass('public.instant_vin_pulls_tenant_vin_at_idx') IS NULL, 'L14 v2 functions and indexes gone');
SELECT pg_temp.ok((SELECT count(*) = 0 FROM information_schema.columns WHERE table_schema = 'public'
  AND ((table_name = 'instant_vin_pulls' AND column_name IN ('product', 'request_id', 'outcome', 'http_status', 'latency_ms', 'finished_at'))
    OR (table_name = 'instant_vin_authorization' AND column_name IN ('emergency_stop', 'emergency_note', 'daily_pull_cap', 'per_tenant_daily_cap',
      'duplicate_window_minutes', 'product_autolabels', 'product_autofilm', 'updated_by')))), 'L14 v2 columns gone');
SELECT pg_temp.ok((SELECT f.def = md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid, text, text)'::regprocedure)) FROM public.v1_fingerprint f)
  AND (SELECT authorized FROM public.instant_vin_authorize_pull(:A, pg_temp.vin(9), 'member'))
  AND (SELECT enabled AND monthly_pull_cap = 100 FROM public.instant_vin_authorization WHERE id = 1), 'L14 v1, its row and its ledger still work');
\ir ../../proposed/20261223090000_instant_vin_pull_ledger_v2.sql
SELECT pg_temp.ok(to_regprocedure('public.instant_vin_authorize_pull_v2(uuid, text, text, text, uuid)') IS NOT NULL, 'L14 re-applies after rollback');

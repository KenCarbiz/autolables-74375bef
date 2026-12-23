-- Concurrent races for the PROPOSED claim ledger and Super Admin controls,
-- through dblink: every racer is its own session and transaction, as PostgREST
-- calls are. Runs after 00_stub.sql on a throwaway database; needs -v dsn=...
-- naming that same database. Every line that does not print PASS raises.
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql

SELECT set_config('t.dsn', :'dsn', false);
CREATE SCHEMA t;
CREATE FUNCTION t.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
-- One text answer from a query on a named dblink connection.
CREATE FUNCTION t.q(p_conn text, p_sql text) RETURNS text LANGUAGE sql AS $$ SELECT x FROM dblink(p_conn, p_sql) AS d(x text) LIMIT 1 $$;
CREATE FUNCTION t.vin(n integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '1FTFW1E5' || lpad(n::text, 9, '0') $$;
-- Racers wait on this gate so they all start together once the coordinator lets go.
CREATE FUNCTION t.gate() RETURNS void LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_advisory_lock_shared(4242); PERFORM pg_advisory_unlock_shared(4242); END $$;
CREATE FUNCTION t.race_claim(p_tenant uuid, p_vin text, p_via text DEFAULT 'member', p_roof uuid DEFAULT NULL, p_confirm boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.gate();
  RETURN (SELECT 'claim:' || decision FROM public.instant_vin_claim_decode(p_tenant, p_vin, p_via, NULL, NULL, p_roof, p_confirm));
END $$;
CREATE FUNCTION t.race_sclaim(p_tenant uuid, p_vin text, p_store uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.gate();
  RETURN (SELECT 'claim:' || decision FROM public.instant_vin_claim_decode(p_tenant, p_vin, 'member', NULL, NULL, NULL, false, p_store));
END $$;
CREATE FUNCTION t.race_set_store(p_tenant uuid, p_store uuid, p_enabled boolean, p_monthly integer) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.gate();
  RETURN 'store:' || (public.instant_vin_admin_set_store(p_tenant, p_store, p_enabled, p_monthly, 0, false, 'race: store change') ->> 'changed');
END $$;
CREATE FUNCTION t.race_v1(p_tenant uuid, p_vin text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.gate();
  RETURN (SELECT 'v1:' || CASE WHEN authorized THEN 'authorized' ELSE reason END FROM public.instant_vin_authorize_pull(p_tenant, p_vin, 'member'));
END $$;
CREATE FUNCTION t.race_revoke(p_id bigint) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM t.gate();
  RETURN 'revoke:' || (public.instant_vin_admin_revoke_approval(p_id, 'race') ->> 'changed');
END $$;
-- Sends each query on its own connection, releases the gate, and returns every answer.
CREATE FUNCTION t.race(p_queries text[]) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE i integer; v_out text[] := ARRAY[]::text[]; v_r text;
BEGIN
  PERFORM pg_advisory_lock(4242);
  FOR i IN 1 .. array_length(p_queries, 1) LOOP
    PERFORM dblink_connect('r' || i, current_setting('t.dsn'));
    PERFORM dblink_exec('r' || i, $s$SET request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001"}'$s$);
    PERFORM dblink_send_query('r' || i, p_queries[i]);
  END LOOP;
  PERFORM pg_sleep(0.3);
  PERFORM pg_advisory_unlock(4242);
  FOR i IN 1 .. array_length(p_queries, 1) LOOP
    SELECT x INTO v_r FROM dblink_get_result('r' || i) AS d(x text);
    v_out := v_out || v_r;
    PERFORM * FROM dblink_get_result('r' || i) AS d(x text);
    PERFORM dblink_disconnect('r' || i);
  END LOOP;
  RETURN v_out;
END $$;
CREATE FUNCTION t.n(p_answers text[], p_answer text) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT count(*)::integer FROM unnest(p_answers) a WHERE a = p_answer $$;
CREATE TABLE t.answers (scenario text, answers text[]);

INSERT INTO auth.users (id, email) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.tenants (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Race North', 'race-north'),
  ('22222222-2222-4222-8222-222222222222', 'Race South', 'race-south'),
  ('33333333-3333-4333-8333-333333333333', 'Race Group (three stores)', 'race-group');
INSERT INTO public.dealer_stores (id, tenant_id, display_name) VALUES
  ('d1111111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Race North Store'),
  ('d2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Race South Store'),
  ('d3333333-0000-4000-8000-00000000000a', '33333333-3333-4333-8333-333333333333', 'Race Group Store A'),
  ('d3333333-0000-4000-8000-00000000000b', '33333333-3333-4333-8333-333333333333', 'Race Group Store B'),
  ('d3333333-0000-4000-8000-00000000000c', '33333333-3333-4333-8333-333333333333', 'Race Group Store C');
SELECT set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001"}', false);
SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111',
  '{"enabled":true,"monthly_cap":1000,"daily_cap":1000,"reason":"race harness rooftop"}') IS NOT NULL;
SELECT public.instant_vin_admin_set_rooftop('22222222-2222-4222-8222-222222222222',
  '{"enabled":true,"monthly_cap":1000,"daily_cap":1000,"reason":"race harness rooftop"}') IS NOT NULL;
SELECT public.instant_vin_admin_set_rooftop('33333333-3333-4333-8333-333333333333',
  '{"enabled":true,"monthly_cap":1000,"daily_cap":1000,"reason":"race harness rooftop group"}') IS NOT NULL;
SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', true, 0, 0, false, 'race harness store') IS NOT NULL;
SELECT public.instant_vin_admin_set_store('22222222-2222-4222-8222-222222222222', 'd2222222-0000-4000-8000-000000000001', true, 0, 0, false, 'race harness store') IS NOT NULL;
SELECT set_config('request.jwt.claims', '', false);

-- R1 claims and v1 share one lock: with 3 slots left in the month, 20 claims
-- and 20 live v1 pulls racing together buy exactly 3 between them.
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via) SELECT '22222222-2222-4222-8222-222222222222', t.vin(g), 'member' FROM generate_series(1, 7) g;
UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 10, per_tenant_monthly_cap = 10, daily_pull_cap = 1000;
INSERT INTO t.answers SELECT 'R1', t.race(
  (SELECT array_agg(format('SELECT t.race_claim(%L, %L)', '11111111-1111-4111-8111-111111111111', t.vin(100 + g)) ORDER BY g) FROM generate_series(1, 20) g)
  || (SELECT array_agg(format('SELECT t.race_v1(%L, %L)', '11111111-1111-4111-8111-111111111111', t.vin(200 + g)) ORDER BY g) FROM generate_series(1, 20) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') + t.n(answers, 'v1:authorized') = 3
                    AND t.n(answers, 'claim:monthly_cap') + t.n(answers, 'v1:monthly_cap') = 37 FROM t.answers WHERE scenario = 'R1'),
  'R1 40 racers (20 claims, 20 v1) against 3 remaining monthly slots: exactly 3 authorized, 37 refused monthly_cap');
SELECT t.ok((SELECT count(*) = 10 FROM public.instant_vin_pulls), 'R1 the live ledger holds exactly the cap');
SELECT format('R1 split: %s by claims, %s by v1', t.n(answers, 'claim:authorized'), t.n(answers, 'v1:authorized')) FROM t.answers WHERE scenario = 'R1';

-- R2 one VIN, 30 racers: one purchase, every other racer is told it is in flight.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000;
INSERT INTO t.answers SELECT 'R2', t.race(
  (SELECT array_agg(format('SELECT t.race_claim(%L, %L)', '11111111-1111-4111-8111-111111111111', '5N1DL1FS7TC000017') ORDER BY g) FROM generate_series(1, 30) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') = 1 AND t.n(answers, 'claim:in_flight') = 29 FROM t.answers WHERE scenario = 'R2'),
  'R2 30 racers for one VIN: 1 authorized, 29 in_flight');
SELECT t.ok((SELECT count(*) = 1 FROM public.instant_vin_claims WHERE status = 'pending') AND (SELECT count(*) = 1 FROM public.instant_vin_pulls),
  'R2 one pending claim and one live-ledger row');

-- R3 per-rooftop cap boundary: each rooftop has 2 slots; 15 racers each.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 2;
INSERT INTO t.answers SELECT 'R3', t.race(
  (SELECT array_agg(format('SELECT t.race_claim(%L, %L)',
     CASE WHEN g % 2 = 0 THEN '11111111-1111-4111-8111-111111111111' ELSE '22222222-2222-4222-8222-222222222222' END, t.vin(300 + g)) ORDER BY g)
     FROM generate_series(1, 30) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') = 4 AND t.n(answers, 'claim:tenant_monthly_cap') = 26 FROM t.answers WHERE scenario = 'R3'),
  'R3 30 racers over two rooftops with 2 slots each: exactly 4 authorized, 26 refused tenant_monthly_cap');
SELECT t.ok((SELECT bool_and(n = 2) FROM (SELECT count(*) AS n FROM public.instant_vin_claims WHERE decision = 'authorized' GROUP BY tenant_id) x),
  'R3 two per rooftop');
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 1000;

-- R4a a claim holds the lock: the emergency stop waits for it (lock_timeout), then applies.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
SELECT dblink_connect('holder', current_setting('t.dsn'));
SELECT dblink_exec('holder', 'BEGIN');
SELECT t.q('holder', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)', '11111111-1111-4111-8111-111111111111', t.vin(400), 'member'));
SELECT dblink_connect('stopper', current_setting('t.dsn'));
SELECT dblink_exec('stopper', $s$SET request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001"}'$s$);
SELECT dblink_exec('stopper', $s$SET lock_timeout = '400ms'$s$);
DO $$
BEGIN
  PERFORM t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"emergency_stop":true,"emergency_note":"race: must wait"}')$s$);
  RAISE EXCEPTION 'FAIL R4a the stop did not wait for the claim holding the lock';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  PERFORM t.ok(SQLERRM LIKE '%lock timeout%', 'R4a while a claim holds the lock, the emergency stop waits (lock timeout after 400 ms)');
END $$;
SELECT dblink_exec('stopper', 'RESET lock_timeout');
SELECT dblink_send_query('stopper', $s$SELECT public.instant_vin_admin_update('{"emergency_stop":true,"emergency_note":"race: applies after the claim"}') ->> 'ok'$s$);
SELECT pg_sleep(0.3);
SELECT t.ok(dblink_is_busy('stopper') = 1, 'R4a the stop is still waiting while the claim transaction is open');
SELECT dblink_exec('holder', 'COMMIT');
SELECT t.ok((SELECT x = 'true' FROM dblink_get_result('stopper') AS d(x text)), 'R4a once the claim commits, the stop applies');
SELECT * FROM dblink_get_result('stopper') AS d(x text);
SELECT dblink_disconnect('holder');
SELECT t.ok((SELECT decision = 'emergency_stop' FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(401), 'member', NULL, NULL, NULL, false)),
  'R4a and the next claim is refused emergency_stop');

-- R4b the stop holds the lock: 12 claims sent meanwhile all wait, then read the stop.
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"emergency_stop":false,"reason":"race: release"}')$s$);
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"enabled":true,"reason":"race: reopen"}')$s$);
SELECT t.ok((SELECT enabled AND NOT emergency_stop FROM public.instant_vin_authorization), 'R4b pulls reopened before the second race');
SELECT dblink_exec('stopper', 'BEGIN');
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"emergency_stop":true,"emergency_note":"race: stop in progress"}')$s$);
DO $$
DECLARE i integer;
BEGIN
  FOR i IN 1 .. 12 LOOP
    PERFORM dblink_connect('c' || i, current_setting('t.dsn'));
    PERFORM dblink_send_query('c' || i, format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)',
                                               '11111111-1111-4111-8111-111111111111', t.vin(500 + i), 'member'));
  END LOOP;
END $$;
SELECT pg_sleep(0.5);
SELECT t.ok((SELECT bool_and(dblink_is_busy('c' || i) = 1) FROM generate_series(1, 12) i), 'R4b while the stop transaction is open, every claim waits on the lock');
SELECT dblink_exec('stopper', 'COMMIT');
DO $$
DECLARE i integer; v text; v_all text[] := ARRAY[]::text[];
BEGIN
  FOR i IN 1 .. 12 LOOP
    SELECT x INTO v FROM dblink_get_result('c' || i) AS d(x text);
    v_all := v_all || v;
    PERFORM * FROM dblink_get_result('c' || i) AS d(x text);
    PERFORM dblink_disconnect('c' || i);
  END LOOP;
  INSERT INTO t.answers VALUES ('R4b', v_all);
END $$;
SELECT t.ok((SELECT t.n(answers, 'emergency_stop') = 12 FROM t.answers WHERE scenario = 'R4b'),
  'R4b all 12 claims that raced the stop were refused emergency_stop; none was authorized against the row as it was');
SELECT t.ok((SELECT count(*) = 0 FROM public.instant_vin_claims WHERE decision = 'authorized' AND vin LIKE '1FTFW1E500000050%'), 'R4b no claim spent');
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"emergency_stop":false,"reason":"race: release again"}')$s$);
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_update('{"enabled":true,"reason":"race: reopen again"}')$s$);

-- R5 one approval, 20 racers for the approved VIN and 20 for VINs no one approved: one purchase.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
SELECT t.q('stopper', $s$SELECT public.instant_vin_admin_set_rooftop('22222222-2222-4222-8222-222222222222', '{"approval_mode":"approval_required"}')$s$);
SELECT t.q('stopper', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 10, %L)', '22222222-2222-4222-8222-222222222222', t.vin(600), 'race'));
INSERT INTO t.answers SELECT 'R5', t.race(
  (SELECT array_agg(format('SELECT t.race_claim(%L, %L)', '22222222-2222-4222-8222-222222222222', CASE WHEN g <= 20 THEN t.vin(600) ELSE t.vin(600 + g) END) ORDER BY g)
     FROM generate_series(1, 40) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') = 1 AND t.n(answers, 'claim:in_flight') = 19 AND t.n(answers, 'claim:approval_required') = 20 FROM t.answers WHERE scenario = 'R5'),
  'R5 40 racers, one approval: 1 authorized, 19 in_flight for the same VIN, 20 approval_required');
SELECT t.ok((SELECT consumed_claim_id = (SELECT id FROM public.instant_vin_claims WHERE decision = 'authorized') FROM public.instant_vin_pull_approvals WHERE vin = t.vin(600))
            AND (SELECT count(*) = 0 FROM public.instant_vin_pull_approvals WHERE consumed_at IS NULL AND revoked_at IS NULL),
  'R5 the approval was consumed exactly once, by the one authorized claim');
-- After the purchase settles, a confirmed repurchase racing 10 times buys nothing: the approval is spent.
SELECT public.instant_vin_settle_claim((SELECT id FROM public.instant_vin_claims WHERE decision = 'authorized'), 'succeeded', 200, 900, NULL);
INSERT INTO t.answers SELECT 'R5b', t.race(
  (SELECT array_agg(format('SELECT t.race_claim(%L, %L, %L, NULL, true)', '22222222-2222-4222-8222-222222222222', t.vin(600), 'member') ORDER BY g) FROM generate_series(1, 10) g));
SELECT t.ok((SELECT t.n(answers, 'claim:approval_required') = 10 FROM t.answers WHERE scenario = 'R5b'), 'R5b 10 confirmed repurchases racing a spent approval: none authorized');

-- R6 revoke against claim, 10 rounds: the approval ends one way only.
DO $$
DECLARE r integer; v_id bigint; v text[]; v_claimed integer := 0; v_revoked integer := 0;
BEGIN
  FOR r IN 1 .. 10 LOOP
    PERFORM t.q('stopper', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 10, %L)', '22222222-2222-4222-8222-222222222222', t.vin(700 + r), 'race'));
    SELECT id INTO v_id FROM public.instant_vin_pull_approvals WHERE vin = t.vin(700 + r) AND consumed_at IS NULL AND revoked_at IS NULL;
    v := t.race(ARRAY[format('SELECT t.race_claim(%L, %L)', '22222222-2222-4222-8222-222222222222', t.vin(700 + r)), format('SELECT t.race_revoke(%s)', v_id)]);
    IF v[1] = 'claim:authorized' AND v[2] = 'revoke:false' THEN v_claimed := v_claimed + 1;
    ELSIF v[1] = 'claim:approval_required' AND v[2] = 'revoke:true' THEN v_revoked := v_revoked + 1;
    ELSE RAISE EXCEPTION 'FAIL R6 round % ended both ways or neither: %', r, v; END IF;
    IF (SELECT (consumed_at IS NOT NULL)::int + (revoked_at IS NOT NULL)::int FROM public.instant_vin_pull_approvals WHERE id = v_id) <> 1 THEN
      RAISE EXCEPTION 'FAIL R6 round % approval % is not ended exactly once', r, v_id;
    END IF;
  END LOOP;
  PERFORM t.ok(v_claimed + v_revoked = 10, format('R6 10 revoke-vs-claim rounds: each approval was either spent (%s) or revoked (%s), never both', v_claimed, v_revoked));
END $$;
SELECT dblink_disconnect('stopper');

-- R7 sensitivity: with v1 and claims on different locks, the R1 race can over-admit.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_tenant_authorization SET approval_mode = 'automatic';
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via) SELECT '22222222-2222-4222-8222-222222222222', t.vin(g), 'member' FROM generate_series(1, 7) g;
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 10, per_tenant_monthly_cap = 10;
SELECT set_config('t.claim_src', pg_get_functiondef('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)'::regprocedure), false);
DO $$
DECLARE v_src text := current_setting('t.claim_src');
BEGIN
  IF position($k$pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'))$k$ IN v_src) = 0 THEN RAISE EXCEPTION 'FAIL R7 lock call not found'; END IF;
  EXECUTE replace(v_src, $k$pg_advisory_xact_lock(hashtext('instant_vin_authorize_pull'))$k$, $k$pg_advisory_xact_lock(hashtext('instant_vin_plant'))$k$);
END $$;
INSERT INTO t.answers SELECT 'R7', t.race(
  (SELECT array_agg(CASE WHEN g % 2 = 0 THEN format('SELECT t.race_claim(%L, %L)', '11111111-1111-4111-8111-111111111111', t.vin(800 + g))
                         ELSE format('SELECT t.race_v1(%L, %L)', '11111111-1111-4111-8111-111111111111', t.vin(800 + g)) END ORDER BY g) FROM generate_series(1, 40) g));
SELECT format('OBSERVED R7 plant (separate locks): %s authorized against 3 slots, %s live-ledger rows (the shared lock gave exactly 3)',
              t.n(answers, 'claim:authorized') + t.n(answers, 'v1:authorized'), (SELECT count(*) - 7 FROM public.instant_vin_pulls))
  FROM t.answers WHERE scenario = 'R7';
-- Put the real function back (the claim ledger file, then the follow-up on top of it again).
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT t.ok(position($k$hashtext('instant_vin_authorize_pull')$k$ IN pg_get_functiondef('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)'::regprocedure)) > 0,
  'R7 the shared lock is back after the plant');
SELECT t.ok(NOT has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
            AND position('unique_violation' IN pg_get_functiondef('public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)'::regprocedure)) > 0,
  'R7 and the follow-up is back on top of it');

-- ── Stores: a dealer group's rooftops under the same lock ───────────────
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000, daily_pull_cap = 1000;
SELECT dblink_connect('admin', current_setting('t.dsn'));
SELECT dblink_exec('admin', $s$SET request.jwt.claims = '{"sub":"aaaaaaaa-0000-4000-8000-000000000001"}'$s$);
SELECT t.q('admin', format('SELECT public.instant_vin_admin_set_store(%L, %L, true, 2, 0, false, %L)', '33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-00000000000a', 'race: store A, 2 a month'));
SELECT t.q('admin', format('SELECT public.instant_vin_admin_set_store(%L, %L, true, 2, 0, false, %L)', '33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-00000000000b', 'race: store B, 2 a month'));

-- R8 two stores of one group, each with its own cap of 2, and a third store
-- that is not on: 15 racers each, plus 10 that name no store.
INSERT INTO t.answers SELECT 'R8', t.race(
  (SELECT array_agg(format('SELECT t.race_sclaim(%L, %L, %L)', '33333333-3333-4333-8333-333333333333', t.vin(900 + g),
     CASE g % 3 WHEN 0 THEN 'd3333333-0000-4000-8000-00000000000a' WHEN 1 THEN 'd3333333-0000-4000-8000-00000000000b' ELSE 'd3333333-0000-4000-8000-00000000000c' END) ORDER BY g)
     FROM generate_series(1, 45) g)
  || (SELECT array_agg(format('SELECT t.race_sclaim(%L, %L, NULL)', '33333333-3333-4333-8333-333333333333', t.vin(1000 + g)) ORDER BY g) FROM generate_series(1, 10) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') = 4 AND t.n(answers, 'claim:store_monthly_cap') = 26
                    AND t.n(answers, 'claim:store_not_enabled') = 15 AND t.n(answers, 'claim:store_required') = 10 FROM t.answers WHERE scenario = 'R8'),
  'R8 55 racers over a three-store group (A and B on with 2 a month each, C off, 10 naming no store): exactly 4 authorized, 26 store_monthly_cap, 15 store_not_enabled, 10 store_required');
SELECT t.ok((SELECT array_agg(store_id::text || ':' || n ORDER BY store_id) = ARRAY['d3333333-0000-4000-8000-00000000000a:2', 'd3333333-0000-4000-8000-00000000000b:2']
             FROM (SELECT store_id, count(*) AS n FROM public.instant_vin_claims WHERE decision = 'authorized' GROUP BY store_id) x),
  'R8 two purchases per store, each recorded with its store');

-- R9 the tenant cap binds before the stores' own: the group has 3 slots left,
-- stores A and B have 10 each; 20 racers split over them buy exactly 3.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 3 WHERE tenant_id = '33333333-3333-4333-8333-333333333333';
UPDATE public.instant_vin_store_authorization SET monthly_cap = 10 WHERE tenant_id = '33333333-3333-4333-8333-333333333333';
INSERT INTO t.answers SELECT 'R9', t.race(
  (SELECT array_agg(format('SELECT t.race_sclaim(%L, %L, %L)', '33333333-3333-4333-8333-333333333333', t.vin(1100 + g),
     CASE WHEN g % 2 = 0 THEN 'd3333333-0000-4000-8000-00000000000a' ELSE 'd3333333-0000-4000-8000-00000000000b' END) ORDER BY g) FROM generate_series(1, 20) g));
SELECT t.ok((SELECT t.n(answers, 'claim:authorized') = 3 AND t.n(answers, 'claim:tenant_monthly_cap') = 17 FROM t.answers WHERE scenario = 'R9'),
  'R9 20 racers over two stores with 10 slots each but 3 left for the group: exactly 3 authorized, 17 tenant_monthly_cap');
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 1000 WHERE tenant_id = '33333333-3333-4333-8333-333333333333';

-- R10 a store switched off mid-flight: while the switch-off transaction holds
-- the lock, 12 claims for that store wait, then all read it off.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
SELECT dblink_exec('admin', 'BEGIN');
SELECT t.q('admin', format('SELECT public.instant_vin_admin_set_store(%L, %L, false, 10, 0, false, %L) ->> %L', '33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-00000000000a', 'race: switch A off', 'changed'));
DO $$
DECLARE i integer;
BEGIN
  FOR i IN 1 .. 12 LOOP
    PERFORM dblink_connect('s' || i, current_setting('t.dsn'));
    PERFORM dblink_send_query('s' || i, format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false, %L)',
      '33333333-3333-4333-8333-333333333333', t.vin(1200 + i), 'member', 'd3333333-0000-4000-8000-00000000000a'));
  END LOOP;
END $$;
SELECT pg_sleep(0.5);
SELECT t.ok((SELECT bool_and(dblink_is_busy('s' || i) = 1) FROM generate_series(1, 12) i), 'R10 while the switch-off is open, every claim for that store waits on the lock');
SELECT dblink_exec('admin', 'COMMIT');
DO $$
DECLARE i integer; v text; v_all text[] := ARRAY[]::text[];
BEGIN
  FOR i IN 1 .. 12 LOOP
    SELECT x INTO v FROM dblink_get_result('s' || i) AS d(x text);
    v_all := v_all || v;
    PERFORM * FROM dblink_get_result('s' || i) AS d(x text);
    PERFORM dblink_disconnect('s' || i);
  END LOOP;
  INSERT INTO t.answers VALUES ('R10', v_all);
END $$;
SELECT t.ok((SELECT t.n(answers, 'store_not_enabled') = 12 FROM t.answers WHERE scenario = 'R10'),
  'R10 all 12 claims that raced the switch-off were refused store_not_enabled; none bought against the store as it was');
SELECT t.ok((SELECT count(*) = 0 FROM public.instant_vin_claims WHERE decision = 'authorized') AND (SELECT count(*) = 0 FROM public.instant_vin_pulls),
  'R10 nothing spent');
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = '["d3333333-0000-4000-8000-00000000000b"]'::jsonb FROM public.dealer_profiles
              WHERE tenant_id = '33333333-3333-4333-8333-333333333333'), 'R10 and the list the edge reads names only store B');

-- R11 a switch-on and a switch-off of two stores race 20 claims for each: every
-- claim is decided against one state of its store, none against a half-written one.
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_store_authorization SET monthly_cap = 0, daily_cap = 0 WHERE tenant_id = '33333333-3333-4333-8333-333333333333';
INSERT INTO t.answers SELECT 'R11', t.race(
  ARRAY[format('SELECT t.race_set_store(%L, %L, true, 0)', '33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-00000000000a'),
        format('SELECT t.race_set_store(%L, %L, false, 0)', '33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-00000000000b')]
  || (SELECT array_agg(format('SELECT t.race_sclaim(%L, %L, %L)', '33333333-3333-4333-8333-333333333333', t.vin(1300 + g),
       CASE WHEN g % 2 = 0 THEN 'd3333333-0000-4000-8000-00000000000a' ELSE 'd3333333-0000-4000-8000-00000000000b' END) ORDER BY g) FROM generate_series(1, 40) g));
SELECT t.ok((SELECT answers[1] = 'store:true' AND answers[2] = 'store:true'
                    AND t.n(answers, 'claim:authorized') + t.n(answers, 'claim:store_not_enabled') = 40 FROM t.answers WHERE scenario = 'R11'),
  'R11 both switches applied and every one of the 40 racing claims was authorized or refused store_not_enabled');
SELECT t.ok((SELECT bool_and(store_id IN ('d3333333-0000-4000-8000-00000000000a', 'd3333333-0000-4000-8000-00000000000b')) FROM public.instant_vin_claims WHERE decision = 'authorized')
            AND (SELECT count(*) = 40 FROM public.instant_vin_claims WHERE store_id IS NOT NULL),
  'R11 every claim is recorded with the store it named');
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = '["d3333333-0000-4000-8000-00000000000a"]'::jsonb FROM public.dealer_profiles
              WHERE tenant_id = '33333333-3333-4333-8333-333333333333'), 'R11 the list the edge reads matches the ledger after the race');
SELECT dblink_disconnect('admin');

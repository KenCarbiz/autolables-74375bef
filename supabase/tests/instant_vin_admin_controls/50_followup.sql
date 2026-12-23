-- The findings 20261223100000_instant_vin_followup.sql fixes, each reproduced
-- on the three applied files first (lines "before:") and then shown fixed
-- (lines "after:"), with the definitions before, after and after the rollback.
-- Concurrent sessions go through dblink, one connection and transaction each,
-- as PostgREST calls are. Runs after 00_stub.sql on a throwaway database; needs
-- -v dsn=... naming that same database. Every line that does not print PASS raises.
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir 05_fingerprint.sql
SELECT fingerprint.take('applied') > 0;

SELECT set_config('t.dsn', :'dsn', false);
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE FUNCTION t.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION t.refused(sql text, needle text, label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_detail text;
BEGIN
  EXECUTE sql;
  RAISE EXCEPTION 'FAIL % (expected an error containing "%")', label, needle;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_detail = PG_EXCEPTION_DETAIL;
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  IF position(needle in (SQLERRM || ' ' || COALESCE(v_detail, ''))) = 0 THEN
    RAISE EXCEPTION 'FAIL % wrong error "%" / "%"', label, SQLERRM, v_detail;
  END IF;
  RAISE NOTICE 'PASS % (refused: %)', label, needle;
END $$;
CREATE FUNCTION t.vin(n integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '1FTFW1E5' || lpad(n::text, 9, '0') $$;
CREATE FUNCTION t.md5(p_fn text) RETURNS text LANGUAGE sql AS $$ SELECT md5(pg_get_functiondef(p_fn::regprocedure)) $$;
-- A connection that carries a user's JWT, as a PostgREST request does.
CREATE FUNCTION t.connect(p_conn text, p_sub uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM dblink_connect(p_conn, current_setting('t.dsn'));
  IF p_sub IS NOT NULL THEN
    PERFORM dblink_exec(p_conn, format('SET request.jwt.claims = %L', jsonb_build_object('sub', p_sub)::text));
  END IF;
END $$;
CREATE FUNCTION t.q(p_conn text, p_sql text) RETURNS text LANGUAGE sql AS $$ SELECT x FROM dblink(p_conn, p_sql) AS d(x text) LIMIT 1 $$;
-- The answer to a query sent with dblink_send_query, or the error it ended in.
CREATE FUNCTION t.answer(p_conn text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text; v_state text;
BEGIN
  BEGIN
    SELECT x INTO v FROM dblink_get_result(p_conn) AS d(x text);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
    v := format('%s %s', v_state, SQLERRM);
  END;
  BEGIN
    PERFORM * FROM dblink_get_result(p_conn) AS d(x text);
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN v;
END $$;
CREATE FUNCTION t.try(p_conn text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM dblink_send_query(p_conn, p_sql);
  RETURN t.answer(p_conn);
END $$;
-- A dealer's settings save racing a console change for the same tenant, while
-- a third session holds the newest row of the tenant's audit chain: the save
-- queues on the chain first, the console call second, then the holder commits.
CREATE FUNCTION t.settings_race(p_tenant uuid, p_save text, p_console text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v_save text; v_console text;
BEGIN
  PERFORM dblink_exec('holder', 'BEGIN');
  PERFORM t.q('holder', format('SELECT id::text FROM public.audit_log WHERE store_id = %L ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE', p_tenant));
  PERFORM dblink_send_query('owner', p_save);
  PERFORM pg_sleep(0.3);
  PERFORM dblink_send_query('admin', p_console);
  PERFORM pg_sleep(0.3);
  IF dblink_is_busy('owner') <> 1 OR dblink_is_busy('admin') <> 1 THEN
    RAISE EXCEPTION 'FAIL the settings race did not queue behind the audit chain holder';
  END IF;
  PERFORM dblink_exec('holder', 'COMMIT');
  v_save := t.answer('owner');
  v_console := t.answer('admin');
  RETURN ARRAY[v_save, v_console];
END $$;
-- The order every other writer takes: the profile row first, the audit chain
-- second. A session holds the tenant's profile row, the other call starts, and
-- the holder then does what puts a row on the tenant's audit chain.
-- p_then is a write the settings guard refuses (the guard audits the refusal)
-- or an audit row written directly, as admin_doc_fee_change_apply writes its
-- own after updating the profile and the tenant's listings.
CREATE FUNCTION t.profile_first_race(p_tenant uuid, p_other_conn text, p_other text, p_then text) RETURNS text[] LANGUAGE plpgsql AS $$
DECLARE v_holder text; v_other text;
BEGIN
  PERFORM dblink_exec('holder', 'BEGIN');
  PERFORM t.q('holder', format('SELECT tenant_id::text FROM public.dealer_profiles WHERE tenant_id = %L FOR UPDATE', p_tenant));
  PERFORM dblink_send_query(p_other_conn, p_other);
  PERFORM pg_sleep(0.3);
  IF dblink_is_busy(p_other_conn) <> 1 THEN RAISE EXCEPTION 'FAIL the other call did not wait for the profile row'; END IF;
  PERFORM dblink_send_query('holder', p_then);
  v_holder := t.answer('holder');
  PERFORM dblink_exec('holder', 'COMMIT');
  v_other := t.answer(p_other_conn);
  RETURN ARRAY[v_holder, v_other];
END $$;
CREATE FUNCTION t.refused_write(p_tenant uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format($u$UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,enabled}', 'false') WHERE tenant_id = %L RETURNING 'kept'$u$, p_tenant) $$;
CREATE FUNCTION t.audit_write(p_tenant uuid) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT format($u$INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details) VALUES ('doc_fee_policy_applied', 'tenant', %L, %L, '{"harness":true}') RETURNING 'audited'$u$, p_tenant, p_tenant) $$;
CREATE FUNCTION t.deadlocks(p_answers text[]) RETURNS integer LANGUAGE sql IMMUTABLE AS $$
  SELECT count(*)::integer FROM unnest(p_answers) a WHERE a LIKE '40P01 %' $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;
CREATE TABLE t.answers (scenario text PRIMARY KEY, answers text[]);

INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'dealer.owner@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.tenants (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Follow-up Group', 'followup-group'),
  ('22222222-2222-4222-8222-222222222222', 'Never Activated Motors', 'never-activated');
INSERT INTO public.dealer_stores (id, tenant_id, display_name) VALUES
  ('d1111111-0000-4000-8000-00000000000a', '11111111-1111-4111-8111-111111111111', 'Group Store A'),
  ('d1111111-0000-4000-8000-00000000000b', '11111111-1111-4111-8111-111111111111', 'Group Store B'),
  ('d2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'Never Activated Store');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner', now());
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Group","doc_fee_amount":499}');

SELECT t.connect('admin', 'aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.connect('owner', 'bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.connect('holder', NULL);
SELECT t.connect('second', 'aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.connect('edge', NULL);
SELECT dblink_exec('edge', 'SET ROLE service_role');
-- The owner's activation path: the platform-admin functions, in the order the runbook gives.
SELECT t.q('admin', $s$SELECT public.instant_vin_admin_update('{"daily_pull_cap":100}') ->> 'ok'$s$);
SELECT t.q('admin', $s$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111',
  '{"enabled":true,"monthly_cap":100,"daily_cap":100,"approval_mode":"approval_required","reason":"follow-up harness rooftop"}') ->> 'ok'$s$);
SELECT t.q('admin', $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000a', true, 0, 0, false, 'follow-up harness store A') ->> 'ok'$s$);

SELECT 'NOTE definition as applied: ' || s.obj || ' ' || s.item FROM fingerprint.snapshot s
 WHERE s.tag = 'applied' AND s.kind = 'definition'
   AND s.obj IN ('dealer_profiles_instant_vin_guard()', 'instant_vin_settle_claim(bigint,text,integer,integer,bigint)',
                 'instant_vin_admin_set_rooftop(uuid,jsonb)', 'instant_vin_admin_set_store(uuid,uuid,boolean,integer,integer,boolean,text)',
                 'instant_vin_authorize_pull(uuid,text,text)', 'merge_dealer_settings(uuid,jsonb)')
 ORDER BY s.obj;
SELECT t.ok(fingerprint.md5_of('applied', 'dealer_profiles_instant_vin_guard()') = 'cf773821d68edb2432ab0a7973b90c80'
            AND fingerprint.md5_of('applied', 'instant_vin_settle_claim(bigint,text,integer,integer,bigint)') = 'febeda9b245cda7ecac4cbeb27316df0'
            AND fingerprint.md5_of('applied', 'instant_vin_admin_set_rooftop(uuid,jsonb)') = '8b456511d5d2b1153259069c00d3c714'
            AND fingerprint.md5_of('applied', 'instant_vin_admin_set_store(uuid,uuid,boolean,integer,integer,boolean,text)') = 'dcb8abe5fb07c25bbf3167a9ff271e64'
            AND fingerprint.md5_of('applied', 'instant_vin_authorize_pull(uuid,text,text)') = 'd7839ed482951fcd89722658987b0368'
            AND fingerprint.md5_of('applied', 'merge_dealer_settings(uuid,jsonb)') = '6a11bb8aa67545e8366febe77abe7528',
  'M1 the three applied files give the recorded definitions (md5 of pg_get_functiondef): the three the follow-up redefines, v1 and the two console functions it leaves alone');

-- ── Before the follow-up: each finding as certified ─────────────────────
-- SQL2-02. An approval is spent on a claim; the provider gate then refuses the
-- call (not_sent) at the moment a platform admin approves that VIN again.
SELECT t.q('admin', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(1), 'first approval', 'ok'));
SELECT claim_id AS claim_before FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(1), 'member', NULL, NULL, NULL, false, 'd1111111-0000-4000-8000-00000000000a') \gset
SELECT dblink_exec('second', 'BEGIN');
SELECT t.q('second', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(1), 'second approval', 'ok'));
SELECT dblink_send_query('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, NULL, NULL, NULL)::text', :claim_before, 'not_sent'));
SELECT pg_sleep(0.4);
SELECT t.ok(dblink_is_busy('edge') = 1, 'SQL2-02 before: the not_sent settlement waits on the approval being granted');
SELECT dblink_exec('second', 'COMMIT');
INSERT INTO t.answers SELECT 'settle before', ARRAY[t.answer('edge')];
SELECT t.ok((SELECT answers[1] LIKE '23505 %instant_vin_pull_approvals_one_open%' FROM t.answers WHERE scenario = 'settle before'),
  'SQL2-02 before: the settlement fails with 23505 on instant_vin_pull_approvals_one_open (finding reproduced)');
SELECT t.ok((SELECT status = 'pending' AND settled_at IS NULL FROM public.instant_vin_claims WHERE id = :claim_before),
  'SQL2-02 before: and the claim that was never sent stays pending, on its way to uncertain');

-- SQL2-03. A dealer saves a pricing setting while the console changes a store,
-- then a rooftop, of the same tenant: merge_dealer_settings takes the audit
-- chain and then the profile row, the console functions the other way round.
INSERT INTO t.answers SELECT 'store before', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":599}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 5, 0, false, 'race: store B on') ->> 'ok'$s$);
SELECT t.ok((SELECT t.deadlocks(answers) = 1 FROM t.answers WHERE scenario = 'store before'),
  'SQL2-03 before: a settings save racing instant_vin_admin_set_store ends one of the two with 40P01 deadlock detected (finding reproduced)');
INSERT INTO t.answers SELECT 'rooftop before', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":699}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"daily_cap":90}') ->> 'ok'$s$);
SELECT t.ok((SELECT t.deadlocks(answers) = 1 FROM t.answers WHERE scenario = 'rooftop before'),
  'SQL2-03 before: a settings save racing instant_vin_admin_set_rooftop ends one of the two with 40P01 deadlock detected (finding reproduced)');
-- The same inversion against the writers that take the profile row first and
-- audit second, the order admin_doc_fee_change_apply and the settings guard use.
INSERT INTO t.answers SELECT 'profile first before', t.profile_first_race('11111111-1111-4111-8111-111111111111', 'owner',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":749}')::text$s$,
  t.audit_write('11111111-1111-4111-8111-111111111111'));
SELECT t.ok((SELECT t.deadlocks(answers) = 1 FROM t.answers WHERE scenario = 'profile first before'),
  'SQL2-03 before: a settings save also deadlocks with a writer that holds the profile row and then audits, the order of admin_doc_fee_change_apply (same inversion, not in the finding)');
-- The console functions take the profile row first too, so they do not deadlock with such writers.
INSERT INTO t.answers SELECT 'console and refused write before', t.profile_first_race('11111111-1111-4111-8111-111111111111', 'admin',
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 6, 0, false, 'race: refused write') ->> 'ok'$s$,
  t.refused_write('11111111-1111-4111-8111-111111111111'));
SELECT t.ok((SELECT answers = ARRAY['kept', 'true'] FROM t.answers WHERE scenario = 'console and refused write before'),
  'SQL2-03 before: a console change does not deadlock with a write the guard refuses: both take the profile row first');
SELECT 'NOTE SQL2-03 before, ' || scenario || ': "' || left(answers[1], 23) || '" and "' || left(answers[2], 23) || '"' FROM t.answers
 WHERE scenario IN ('store before', 'rooftop before', 'profile first before') ORDER BY scenario;

-- SEC2-03. The live v1 gate is still open to the edge, and authorizes what the ledger refuses.
SELECT t.ok(has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE'),
  'SEC2-03 before: service_role may execute the v1 gate after the ledger is installed');
SELECT t.ok(t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)', '22222222-2222-4222-8222-222222222222', t.vin(20), 'member')) = 'tenant_not_authorized'
            AND t.q('edge', format('SELECT authorized::text FROM public.instant_vin_authorize_pull(%L, %L, %L)', '22222222-2222-4222-8222-222222222222', t.vin(20), 'member')) = 'true',
  'SEC2-03 before: the ledger refuses a tenant no platform admin activated, and v1 authorizes the same pull (finding reproduced)');

-- SEC2-08. The edge role writes the activation tables directly.
SELECT t.ok(t.q('edge', format('INSERT INTO public.instant_vin_store_authorization (store_id, tenant_id, enabled) VALUES (%L, %L, true) RETURNING enabled::text',
                              'd2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222')) = 'true'
            AND t.q('edge', format('INSERT INTO public.instant_vin_tenant_authorization (tenant_id, enabled, monthly_cap, daily_cap) VALUES (%L, true, 100, 100) RETURNING enabled::text',
                                   '22222222-2222-4222-8222-222222222222')) = 'true'
            AND t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)', '22222222-2222-4222-8222-222222222222', t.vin(21), 'member')) = 'authorized',
  'SEC2-08 before: service_role activates a tenant and its store by direct writes, and that tenant then buys (finding reproduced)');
DELETE FROM public.instant_vin_claims WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
DELETE FROM public.instant_vin_pulls WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
DELETE FROM public.instant_vin_store_authorization WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
DELETE FROM public.instant_vin_tenant_authorization WHERE tenant_id = '22222222-2222-4222-8222-222222222222';

-- ── The follow-up, twice ────────────────────────────────────────────────
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT fingerprint.take('followup') > 0;
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT t.ok(fingerprint.diff('followup') IS NULL, 'M2 applying the follow-up a second time changes nothing (' || COALESCE(fingerprint.diff('followup'), 'no difference') || ')');
SELECT 'NOTE definition after the follow-up: ' || s.obj || ' ' || s.item FROM fingerprint.snapshot s
 WHERE s.tag = 'followup' AND s.kind = 'definition'
   AND s.obj IN ('dealer_profiles_instant_vin_guard()', 'instant_vin_settle_claim(bigint,text,integer,integer,bigint)',
                 'instant_vin_admin_set_rooftop(uuid,jsonb)', 'instant_vin_admin_set_store(uuid,uuid,boolean,integer,integer,boolean,text)',
                 'instant_vin_authorize_pull(uuid,text,text)', 'merge_dealer_settings(uuid,jsonb)')
 ORDER BY s.obj;
SELECT t.ok((SELECT string_agg(d.obj, ', ' ORDER BY d.obj COLLATE "C") FROM (
               SELECT a.obj FROM fingerprint.snapshot a JOIN fingerprint.snapshot f ON f.tag = 'followup' AND f.kind = a.kind AND f.obj = a.obj
                WHERE a.tag = 'applied' AND a.kind = 'definition' AND a.item <> f.item) d)
            = 'dealer_profiles_instant_vin_guard(), instant_vin_settle_claim(bigint,text,integer,integer,bigint), merge_dealer_settings(uuid,jsonb)',
  'M2 the follow-up redefines exactly three functions; v1, the console functions and every other definition are untouched');
SELECT t.ok((SELECT string_agg(d.x, '; ' ORDER BY d.x COLLATE "C") FROM (
               (SELECT 'lost ' || kind || ' ' || obj || ' ' || item AS x FROM fingerprint.snapshot WHERE tag = 'applied' AND kind <> 'definition'
                EXCEPT SELECT 'lost ' || kind || ' ' || obj || ' ' || item FROM fingerprint.snapshot WHERE tag = 'followup')
               UNION ALL
               (SELECT 'gained ' || kind || ' ' || obj || ' ' || item FROM fingerprint.snapshot WHERE tag = 'followup' AND kind <> 'definition'
                EXCEPT SELECT 'gained ' || kind || ' ' || obj || ' ' || item FROM fingerprint.snapshot WHERE tag = 'applied')) d)
            = 'lost execute instant_vin_authorize_pull(uuid,text,text) service_role; lost privilege instant_vin_store_authorization service_role INSERT; '
              || 'lost privilege instant_vin_store_authorization service_role UPDATE; lost privilege instant_vin_tenant_authorization service_role INSERT; '
              || 'lost privilege instant_vin_tenant_authorization service_role UPDATE',
  'M2 the only privileges that change: service_role loses EXECUTE on v1 and INSERT, UPDATE on the two activation tables; no trigger changes');

-- ── After the follow-up ─────────────────────────────────────────────────
-- SQL2-02, the same race on a second VIN.
SELECT t.q('admin', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(2), 'first approval', 'ok'));
SELECT claim_id AS claim_after FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(2), 'member', NULL, NULL, NULL, false, 'd1111111-0000-4000-8000-00000000000a') \gset
SELECT dblink_exec('second', 'BEGIN');
SELECT t.q('second', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(2), 'second approval', 'ok'));
SELECT dblink_send_query('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, NULL, NULL, NULL)::text', :claim_after, 'not_sent'));
SELECT pg_sleep(0.4);
SELECT t.ok(dblink_is_busy('edge') = 1, 'SQL2-02 after: the not_sent settlement still waits on the approval being granted');
SELECT dblink_exec('second', 'COMMIT');
INSERT INTO t.answers SELECT 'settle after', ARRAY[t.answer('edge')];
SELECT t.ok((SELECT answers[1] = 'true' FROM t.answers WHERE scenario = 'settle after'), 'SQL2-02 after: the settlement succeeds once the newer approval commits');
SELECT t.ok((SELECT status = 'not_sent' AND settled_by = 'provider' AND settled_at IS NOT NULL FROM public.instant_vin_claims WHERE id = :claim_after),
  'SQL2-02 after: the claim is settled not_sent, so it frees its slot');
SELECT t.ok((SELECT count(*) = 1 AND bool_and(note = 'second approval') FROM public.instant_vin_pull_approvals
              WHERE tenant_id = '11111111-1111-4111-8111-111111111111' AND vin = t.vin(2) AND consumed_at IS NULL AND revoked_at IS NULL)
            AND (SELECT consumed_claim_id = :claim_after FROM public.instant_vin_pull_approvals WHERE vin = t.vin(2) AND note = 'first approval'),
  'SQL2-02 after: the newer approval is the one open approval; the one the claim spent stays spent');
SELECT t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false, %L)', '11111111-1111-4111-8111-111111111111', t.vin(2), 'member', 'd1111111-0000-4000-8000-00000000000a')) AS next_scan \gset
SELECT t.ok(:'next_scan' = 'authorized'
            AND (SELECT count(*) = 0 FROM public.instant_vin_pull_approvals WHERE vin = t.vin(2) AND consumed_at IS NULL AND revoked_at IS NULL),
  'SQL2-02 after: and the next scan of that VIN buys once, on the newer approval');
-- The approval that raced is withdrawn instead: the spent approval is given back, as before.
SELECT t.q('admin', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(3), 'first approval', 'ok'));
SELECT claim_id AS claim_back FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(3), 'member', NULL, NULL, NULL, false, 'd1111111-0000-4000-8000-00000000000a') \gset
SELECT dblink_exec('second', 'BEGIN');
SELECT t.q('second', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(3), 'second approval', 'ok'));
SELECT dblink_send_query('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, NULL, NULL, NULL)::text', :claim_back, 'not_sent'));
SELECT pg_sleep(0.4);
SELECT dblink_exec('second', 'ROLLBACK');
SELECT t.answer('edge') AS settle_back \gset
SELECT t.ok(:'settle_back' = 'true'
            AND (SELECT count(*) = 1 AND bool_and(note = 'first approval' AND consumed_claim_id IS NULL) FROM public.instant_vin_pull_approvals
                  WHERE vin = t.vin(3) AND consumed_at IS NULL AND revoked_at IS NULL),
  'SQL2-02 after: when the racing approval is rolled back instead, the settlement gives the spent approval back');
-- With no race at all the give-back is unchanged.
SELECT t.q('admin', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(4), 'only approval', 'ok'));
SELECT claim_id AS claim_plain FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(4), 'member', NULL, NULL, NULL, false, 'd1111111-0000-4000-8000-00000000000a') \gset
SELECT t.q('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, NULL, NULL, NULL)::text', :claim_plain, 'not_sent')) AS settle_plain \gset
SELECT t.q('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, 200, 800, NULL)::text', :claim_plain, 'succeeded')) AS settle_again \gset
SELECT t.ok(:'settle_plain' = 'true' AND :'settle_again' = 'false'
            AND (SELECT consumed_at IS NULL AND consumed_claim_id IS NULL FROM public.instant_vin_pull_approvals WHERE vin = t.vin(4))
            AND (SELECT status = 'not_sent' FROM public.instant_vin_claims WHERE id = :claim_plain),
  'SQL2-02 after: without a race the approval is given back, and a claim still settles only once');

-- SQL2-03, the same races: merge_dealer_settings now takes the profile row first.
SELECT settings ->> 'doc_fee_amount' AS fee_before FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111' \gset
INSERT INTO t.answers SELECT 'store after', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":799}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 7, 0, false, 'race: store B on, after') ->> 'ok'$s$);
SELECT t.ok((SELECT answers = ARRAY['true', 'true'] FROM t.answers WHERE scenario = 'store after'),
  'SQL2-03 after: the settings save and instant_vin_admin_set_store both succeed, no deadlock');
SELECT t.ok((SELECT settings ->> 'doc_fee_amount' = '799' AND settings -> 'instant_vin' -> 'stores' = '["d1111111-0000-4000-8000-00000000000a", "d1111111-0000-4000-8000-00000000000b"]'::jsonb
               FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111')
            AND (SELECT enabled AND monthly_cap = 7 FROM public.instant_vin_store_authorization WHERE store_id = 'd1111111-0000-4000-8000-00000000000b'),
  'SQL2-03 after: both changes are stored: the fee, the store row and the stores list');
INSERT INTO t.answers SELECT 'rooftop after', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":899}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"daily_cap":80,"autofilm":true,"reason":"race: AutoFilm on, after"}') ->> 'ok'$s$);
SELECT t.ok((SELECT answers = ARRAY['true', 'true'] FROM t.answers WHERE scenario = 'rooftop after'),
  'SQL2-03 after: the settings save and instant_vin_admin_set_rooftop both succeed, no deadlock');
SELECT t.ok((SELECT settings ->> 'doc_fee_amount' = '899' AND settings -> 'instant_vin' -> 'sister_apps' -> 'autofilm' = 'true'::jsonb
               FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111')
            AND (SELECT daily_cap = 80 AND autofilm_enabled FROM public.instant_vin_tenant_authorization WHERE tenant_id = '11111111-1111-4111-8111-111111111111'),
  'SQL2-03 after: both changes are stored: the fee, the ledger row and the settings mirror');
SELECT t.ok((SELECT count(*) = 2 FROM public.audit_log WHERE action = 'pricing_policy_changed' AND details -> 'next' ->> 'doc_fee_amount' IN ('799', '899'))
            AND (SELECT details -> 'prev' ->> 'doc_fee_amount' = :'fee_before' FROM public.audit_log WHERE action = 'pricing_policy_changed' AND details -> 'next' ->> 'doc_fee_amount' = '799')
            AND (SELECT details -> 'prev' ->> 'doc_fee_amount' = '799' FROM public.audit_log WHERE action = 'pricing_policy_changed' AND details -> 'next' ->> 'doc_fee_amount' = '899')
            AND (SELECT count(*) = 1 FROM public.audit_log WHERE action = 'instant_vin_store_changed' AND details ->> 'note' = 'race: store B on, after')
            AND (SELECT count(*) = 1 FROM public.audit_log WHERE action = 'instant_vin_rooftop_changed' AND details ->> 'reason' = 'race: AutoFilm on, after'),
  'SQL2-03 after: every one of the four changes left its audit row, and each save recorded the fee it replaced');
INSERT INTO t.answers SELECT 'profile first after', t.profile_first_race('11111111-1111-4111-8111-111111111111', 'owner',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":949}')::text$s$,
  t.audit_write('11111111-1111-4111-8111-111111111111'));
SELECT t.ok((SELECT answers = ARRAY['audited', 'true'] FROM t.answers WHERE scenario = 'profile first after'),
  'SQL2-03 after: a settings save no longer deadlocks with a writer that holds the profile row and then audits (the order of admin_doc_fee_change_apply)');
INSERT INTO t.answers SELECT 'save and refused write after', t.profile_first_race('11111111-1111-4111-8111-111111111111', 'owner',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":959}')::text$s$,
  t.refused_write('11111111-1111-4111-8111-111111111111'));
SELECT t.ok((SELECT answers = ARRAY['kept', 'true'] FROM t.answers WHERE scenario = 'save and refused write after'),
  'SQL2-03 after: nor with a write the settings guard refuses and audits');
INSERT INTO t.answers SELECT 'console and refused write after', t.profile_first_race('11111111-1111-4111-8111-111111111111', 'admin',
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 8, 0, false, 'race: refused write, after') ->> 'ok'$s$,
  t.refused_write('11111111-1111-4111-8111-111111111111'));
SELECT t.ok((SELECT answers = ARRAY['kept', 'true'] FROM t.answers WHERE scenario = 'console and refused write after'),
  'SQL2-03 after: and a console change still does not deadlock with such a write: every writer now takes the profile row, then the audit chain');
SELECT t.ok((SELECT settings ->> 'doc_fee_amount' = '959' AND (settings -> 'instant_vin' ->> 'enabled')::boolean FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'),
  'SQL2-03 after: the saves are stored and the refused writes changed nothing');
-- A tenant that never saved settings has no profile row to lock: the first save creates it.
INSERT INTO public.tenants (id, name, slug) VALUES ('44444444-4444-4444-8444-444444444444', 'First Save Motors', 'first-save');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES ('44444444-4444-4444-8444-444444444444', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner', now());
SELECT t.q('owner', $s$SELECT public.merge_dealer_settings('44444444-4444-4444-8444-444444444444', '{"dealer_name":"First Save","doc_fee_amount":399}')::text$s$) AS first_save \gset
SELECT t.ok(:'first_save' = 'true'
            AND (SELECT settings = '{"dealer_name":"First Save","doc_fee_amount":399}'::jsonb AND updated_by = 'bbbbbbbb-0000-4000-8000-000000000001'
                   FROM public.dealer_profiles WHERE tenant_id = '44444444-4444-4444-8444-444444444444')
            AND (SELECT count(*) = 1 AND bool_and(details -> 'keys' = '["doc_fee_amount"]'::jsonb AND details ->> 'prev' IS NULL AND details -> 'next' ->> 'doc_fee_amount' = '399')
                   FROM public.audit_log WHERE action = 'pricing_policy_changed' AND store_id = '44444444-4444-4444-8444-444444444444'),
  'SQL2-03 after: a first save for a tenant with no profile row creates it and audits the policy key, as before');
-- The console functions are the applied ones: a tenant with no audit row yet is activated as before.
INSERT INTO public.tenants (id, name, slug) VALUES ('33333333-3333-4333-8333-333333333333', 'First Change Motors', 'first-change');
INSERT INTO public.dealer_stores (id, tenant_id, display_name) VALUES ('d3333333-0000-4000-8000-000000000001', '33333333-3333-4333-8333-333333333333', 'First Change Store');
SELECT count(*) AS chain_before FROM public.audit_log WHERE store_id = '33333333-3333-4333-8333-333333333333' \gset
SELECT t.q('admin', $s$SELECT public.instant_vin_admin_set_rooftop('33333333-3333-4333-8333-333333333333', '{"enabled":true,"monthly_cap":10,"daily_cap":5,"reason":"first change for this tenant"}') ->> 'changed'$s$) AS first_rooftop \gset
SELECT t.q('admin', $s$SELECT public.instant_vin_admin_set_store('33333333-3333-4333-8333-333333333333', 'd3333333-0000-4000-8000-000000000001', true, 0, 0, false, 'first store change') ->> 'changed'$s$) AS first_store \gset
SELECT t.ok(:chain_before = 0 AND :'first_rooftop' = 'true' AND :'first_store' = 'true'
            AND (SELECT count(*) = 2 FROM public.audit_log WHERE store_id = '33333333-3333-4333-8333-333333333333'),
  'the console functions are untouched: a tenant with no audit row yet is activated as before (rooftop, then store), each change audited');

-- SEC2-03.
SELECT t.ok(NOT has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
            AND NOT has_function_privilege('anon', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
            AND NOT has_function_privilege('authenticated', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE'),
  'SEC2-03 after: no API role may execute the v1 gate');
INSERT INTO t.answers SELECT 'v1 after', ARRAY[t.try('edge', format('SELECT authorized::text FROM public.instant_vin_authorize_pull(%L, %L, %L)', '22222222-2222-4222-8222-222222222222', t.vin(22), 'member'))];
SELECT t.ok((SELECT answers[1] LIKE '42501 %permission denied for function instant_vin_authorize_pull%' FROM t.answers WHERE scenario = 'v1 after')
            AND (SELECT count(*) = 0 FROM public.instant_vin_pulls WHERE vin = t.vin(22)),
  'SEC2-03 after: the edge role calling v1 gets 42501 and nothing is recorded, so the fallback buys nothing');
SELECT t.ok(t.md5('public.instant_vin_authorize_pull(uuid,text,text)') = 'd7839ed482951fcd89722658987b0368'
            AND (SELECT reason = 'tenant_monthly_cap' OR authorized FROM public.instant_vin_authorize_pull('22222222-2222-4222-8222-222222222222', t.vin(23), 'member')),
  'SEC2-03 after: v1 itself is untouched (md5 d7839ed482951fcd89722658987b0368) and still answers its owner');
-- The live path, as the edge calls it: claim, settle, the System Controls summary.
SELECT t.q('admin', format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 30, %L) ->> %L', '11111111-1111-4111-8111-111111111111', t.vin(5), 'live path', 'ok'));
SELECT t.q('edge', format('SELECT claim_id::text FROM public.instant_vin_claim_decode(%L, %L, %L, %L, NULL, NULL, false, %L)', '11111111-1111-4111-8111-111111111111', t.vin(5), 'member',
                          'eeeeeeee-0000-4000-8000-000000000005', 'd1111111-0000-4000-8000-00000000000a')) AS claim_live \gset
SELECT t.ok(:'claim_live' ~ '^[0-9]+$'
            AND t.q('edge', format('SELECT public.instant_vin_settle_claim(%s, %L, 200, 950, NULL)::text', :'claim_live', 'succeeded')) = 'true'
            AND t.q('edge', format('SELECT status FROM public.instant_vin_claims WHERE request_id = %L', 'eeeeeeee-0000-4000-8000-000000000005')) = 'succeeded'
            AND t.q('edge', 'SELECT ((public.instant_vin_admin_summary(30) -> $j$spend_this_month$j$ ->> $j$total$j$)::int > 0)::text') = 'true'
            AND t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, %L, NULL, NULL, false, %L)', '11111111-1111-4111-8111-111111111111', t.vin(5), 'member',
                                   'eeeeeeee-0000-4000-8000-000000000005', 'd1111111-0000-4000-8000-00000000000a')) = 'recently_decoded',
  'SEC2-03 after: the paid path is unchanged for service_role: claim authorized, settled succeeded, read back, summarized, and its request id answers recently_decoded');

-- SEC2-08.
SELECT t.ok((SELECT bool_and(has_table_privilege('service_role', tbl, 'SELECT') AND NOT has_table_privilege('service_role', tbl, 'INSERT')
                             AND NOT has_table_privilege('service_role', tbl, 'UPDATE') AND NOT has_table_privilege('service_role', tbl, 'DELETE')
                             AND NOT has_table_privilege('service_role', tbl, 'TRUNCATE'))
               FROM (VALUES ('public.instant_vin_tenant_authorization'), ('public.instant_vin_store_authorization')) a(tbl)),
  'SEC2-08 after: service_role reads the two activation tables and can no longer write them');
SET ROLE service_role;
SELECT t.refused($q$INSERT INTO public.instant_vin_store_authorization (store_id, tenant_id, enabled) VALUES ('d2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', true)$q$,
  'permission denied for table instant_vin_store_authorization', 'SEC2-08 after: service_role cannot switch a store on by a direct insert');
SELECT t.refused($q$INSERT INTO public.instant_vin_tenant_authorization (tenant_id, enabled, monthly_cap, daily_cap) VALUES ('22222222-2222-4222-8222-222222222222', true, 100, 100)$q$,
  'permission denied for table instant_vin_tenant_authorization', 'SEC2-08 after: service_role cannot activate a tenant by a direct insert');
SELECT t.refused($q$UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 100000 WHERE tenant_id = '11111111-1111-4111-8111-111111111111'$q$,
  'permission denied for table instant_vin_tenant_authorization', 'SEC2-08 after: service_role cannot raise a tenant''s caps');
SELECT t.refused($q$UPDATE public.instant_vin_store_authorization SET autofilm_enabled = true WHERE store_id = 'd1111111-0000-4000-8000-00000000000a'$q$,
  'permission denied for table instant_vin_store_authorization', 'SEC2-08 after: service_role cannot switch AutoFilm on for a store');
SELECT t.ok((SELECT count(*) = 2 FROM public.instant_vin_tenant_authorization) AND (SELECT count(*) = 3 FROM public.instant_vin_store_authorization),
  'SEC2-08 after: service_role still reads both tables');
RESET ROLE;
SELECT t.ok(t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)', '22222222-2222-4222-8222-222222222222', t.vin(24), 'member')) = 'tenant_not_authorized',
  'SEC2-08 after: so a tenant no platform admin activated stays unable to buy');
-- The owner's path is the platform-admin functions, as an authenticated platform admin.
SET ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"aaaaaaaa-0000-4000-8000-000000000001"}', false) IS NOT NULL;
SELECT t.ok((public.instant_vin_admin_update('{"daily_pull_cap":90}') -> 'changed') = '["daily_pull_cap"]'::jsonb
            AND (public.instant_vin_admin_set_rooftop('22222222-2222-4222-8222-222222222222', '{"enabled":true,"monthly_cap":20,"daily_cap":10,"reason":"activated through the console"}') ->> 'changed')::boolean
            AND (public.instant_vin_admin_set_store('22222222-2222-4222-8222-222222222222', 'd2222222-0000-4000-8000-000000000001', true, 0, 0, false, 'activated through the console') ->> 'changed')::boolean,
  'the owner''s activation path still works after the follow-up: instant_vin_admin_update, instant_vin_admin_set_rooftop, instant_vin_admin_set_store as a platform admin');
SELECT set_config('request.jwt.claims', '', false) IS NOT NULL;
RESET ROLE;
SELECT t.ok(t.q('edge', format('SELECT decision FROM public.instant_vin_claim_decode(%L, %L, %L, NULL, NULL, NULL, false)', '22222222-2222-4222-8222-222222222222', t.vin(25), 'member')) = 'authorized'
            AND (SELECT settings -> 'instant_vin' = '{"enabled":true,"automatic_miss":false,"sister_apps":{"autofilm":false},"stores":["d2222222-0000-4000-8000-000000000001"]}'::jsonb
                   FROM public.dealer_profiles WHERE tenant_id = '22222222-2222-4222-8222-222222222222')
            AND (SELECT count(*) = 2 FROM public.instant_vin_authorization_audit WHERE row_key IN ('22222222-2222-4222-8222-222222222222', 'd2222222-0000-4000-8000-000000000001')
                  AND changed_by = 'aaaaaaaa-0000-4000-8000-000000000001'),
  'and a tenant activated that way buys: ledger rows, settings mirror and the ledger audit are written by the definer functions');

-- ── Rollback of the follow-up alone, twice ──────────────────────────────
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.ok(fingerprint.diff('applied') IS NULL,
  'M3 the follow-up rollback restores every definition, privilege and trigger of the three applied files exactly (' || COALESCE(fingerprint.diff('applied'), 'no difference') || ')');
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.ok(fingerprint.diff('applied') IS NULL, 'M3 running the rollback a second time changes nothing');
SELECT 'NOTE definition after the rollback: ' || n.obj || ' ' || n.item FROM fingerprint.now_state n
 WHERE n.kind = 'definition'
   AND n.obj IN ('dealer_profiles_instant_vin_guard()', 'instant_vin_settle_claim(bigint,text,integer,integer,bigint)',
                 'instant_vin_admin_set_rooftop(uuid,jsonb)', 'instant_vin_admin_set_store(uuid,uuid,boolean,integer,integer,boolean,text)',
                 'instant_vin_authorize_pull(uuid,text,text)', 'merge_dealer_settings(uuid,jsonb)')
 ORDER BY n.obj;
SELECT t.ok(t.md5('public.dealer_profiles_instant_vin_guard()') = 'cf773821d68edb2432ab0a7973b90c80'
            AND t.md5('public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)') = 'febeda9b245cda7ecac4cbeb27316df0'
            AND t.md5('public.merge_dealer_settings(uuid,jsonb)') = '6a11bb8aa67545e8366febe77abe7528',
  'M3 the three functions have the md5 of the applied definitions again');
SELECT t.ok(has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
            AND has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'UPDATE')
            AND has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'INSERT')
            AND t.q('edge', format('SELECT (authorized IS NOT NULL)::text FROM public.instant_vin_authorize_pull(%L, %L, %L)', '22222222-2222-4222-8222-222222222222', t.vin(26), 'member')) = 'true',
  'M3 service_role has EXECUTE on v1 and INSERT, UPDATE on the activation tables back, so the edge can fall back to v1 once the ledger is rolled back');
INSERT INTO t.answers SELECT 'store rolled back', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":999}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 9, 0, false, 'race: rolled back') ->> 'ok'$s$);
SELECT t.ok((SELECT t.deadlocks(answers) = 1 FROM t.answers WHERE scenario = 'store rolled back'),
  'M3 with the follow-up rolled back the settings race deadlocks again, so the rollback really is the applied behaviour');
-- ── And the follow-up again, on the data left behind ────────────────────
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT t.ok(fingerprint.diff('followup') IS NULL, 'M4 re-applying the follow-up lands on the same definitions and privileges (' || COALESCE(fingerprint.diff('followup'), 'no difference') || ')');
INSERT INTO t.answers SELECT 'store re-applied', t.settings_race('11111111-1111-4111-8111-111111111111',
  $s$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":1099}')::text$s$,
  $s$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-00000000000b', true, 11, 0, false, 'race: re-applied') ->> 'ok'$s$);
SELECT t.ok((SELECT answers = ARRAY['true', 'true'] FROM t.answers WHERE scenario = 'store re-applied'), 'M4 and the settings race is clean again');
SELECT dblink_disconnect(c) FROM unnest(ARRAY['admin', 'owner', 'holder', 'second', 'edge']) c;

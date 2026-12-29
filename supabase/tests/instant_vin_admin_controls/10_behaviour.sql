-- Behaviour of the PROPOSED Instant VIN Super Admin controls on the claim
-- ledger: instant_vin_decode_claims.sql, 20261223090100, 20261223090200 and
-- the follow-up 20261223100000, applied in that order, each twice. Runs after
-- 00_stub.sql on a throwaway database. Every line that does not print PASS raises.

-- Seed data the way production holds it, before the settings guard exists.
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'dealer.owner@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'dealer.manager@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'user');
INSERT INTO public.tenants (id, name, slug, is_active) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Sample Rooftop North', 'north', true),
  ('22222222-2222-4222-8222-222222222222', 'Sample Rooftop South', 'south', true),
  ('33333333-3333-4333-8333-333333333333', 'Dormant Dealer', 'dormant', false),
  ('44444444-4444-4444-8444-444444444444', 'Odd Settings Motors', 'odd', true),
  ('55555555-5555-4555-8555-555555555555', 'Pilot Rooftop (production shape)', 'pilot', true),
  ('66666666-6666-4666-8666-666666666666', 'Broken Settings Motors', 'broken', true);
-- One rooftop each for the dealers that buy below (Harte-shaped groups are in 15_stores.sql).
INSERT INTO public.dealer_stores (id, tenant_id, display_name, status) VALUES
  ('d1111111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'North Main Street', 'active'),
  ('d2222222-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'South Avenue', 'active'),
  ('d5555555-0000-4000-8000-000000000001', '55555555-5555-4555-8555-555555555555', 'Pilot Rooftop Store', 'active');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner', now()),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000002', 'manager', now());
INSERT INTO public.app_entitlements (tenant_id, app_slug, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'autolabels', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'autolabels', 'trial'),
  ('33333333-3333-4333-8333-333333333333', 'autolabels', 'canceled'),
  ('55555555-5555-4555-8555-555555555555', 'autolabels', 'active');
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', '{"dealer_name":"North","doc_fee_amount":499,"instant_vin":{"enabled":true,"automatic_miss":true,"pilot_note":"keep me","sister_apps":{"autoframe":true}}}'),
  ('33333333-3333-4333-8333-333333333333', '{"dealer_name":"Dormant"}'),
  ('44444444-4444-4444-8444-444444444444', '{"dealer_name":"Odd","instant_vin":"on"}'),
  ('55555555-5555-4555-8555-555555555555', '{"dealer_name":"Pilot","instant_vin":{"automatic_miss":true,"enabled":true}}'),
  ('66666666-6666-4666-8666-666666666666', '["not", "an", "object"]');

\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
-- What the three applied files leave, for the follow-up's rollback check in 40_rollback.sql.
\ir 05_fingerprint.sql
SELECT fingerprint.take('applied') > 0;
\ir ../../proposed/20261223100000_instant_vin_followup.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT fingerprint.take('followup') > 0;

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
CREATE FUNCTION t.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claims', CASE WHEN p_uid IS NULL THEN '' ELSE jsonb_build_object('sub', p_uid)::text END, false) $$;
CREATE FUNCTION t.admin() RETURNS void LANGUAGE sql AS $$ SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001') $$;
CREATE FUNCTION t.upd(p jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.instant_vin_admin_update(p) $$;
CREATE FUNCTION t.roof(p_tenant uuid, p jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.instant_vin_admin_set_rooftop(p_tenant, p) $$;
CREATE FUNCTION t.claim(p_tenant uuid, p_vin text, p_via text DEFAULT 'member', p_rid uuid DEFAULT NULL, p_rep uuid DEFAULT NULL,
                        p_roof uuid DEFAULT NULL, p_confirm boolean DEFAULT false) RETURNS text LANGUAGE sql AS $$
  SELECT decision FROM public.instant_vin_claim_decode(p_tenant, p_vin, p_via, p_rid, p_rep, p_roof, p_confirm) $$;
CREATE FUNCTION t.claim_id(p_tenant uuid, p_vin text, p_via text DEFAULT 'member', p_rep uuid DEFAULT NULL, p_confirm boolean DEFAULT false)
  RETURNS bigint LANGUAGE sql AS $$
  SELECT claim_id FROM public.instant_vin_claim_decode(p_tenant, p_vin, p_via, NULL, p_rep, NULL, p_confirm) $$;
CREATE FUNCTION t.n(p_action text) RETURNS integer LANGUAGE sql AS $$ SELECT count(*)::integer FROM public.audit_log WHERE action = p_action $$;
CREATE FUNCTION t.vin(n integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '1FTFW1E5' || lpad(n::text, 9, '0') $$;
CREATE FUNCTION t.ov() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.instant_vin_admin_overview() $$;
CREATE FUNCTION t.rooftop(p_tenant uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT r FROM jsonb_array_elements(t.ov() -> 'rooftops') r WHERE r ->> 'tenant_id' = p_tenant::text $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- ── A. Who may call what ────────────────────────────────────────────────
SET ROLE anon;
SELECT t.as_user(NULL);
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'permission denied', 'A1 anon cannot run the overview');
SELECT t.refused($q$SELECT public.instant_vin_admin_update('{"enabled":false}')$q$, 'permission denied', 'A1 anon cannot run the update');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"enabled":false}')$q$, 'permission denied', 'A1 anon cannot set a rooftop');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', false, 0, 0, false, NULL)$q$, 'permission denied', 'A1 anon cannot set a store');
SELECT t.refused($q$SELECT public.instant_vin_admin_approve_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS7TC000017', 10)$q$, 'permission denied', 'A1 anon cannot approve a pull');
SELECT t.refused('SELECT public.instant_vin_admin_reconcile(false)', 'permission denied', 'A1 anon cannot reconcile');
RESET ROLE;

SET ROLE authenticated;
DO $$
DECLARE
  v_call text;
  v_who record;
BEGIN
  FOR v_who IN SELECT * FROM (VALUES
      (NULL::uuid, 'no session'), ('cccccccc-0000-4000-8000-00000000dead'::uuid, 'a sub with no user'),
      ('bbbbbbbb-0000-4000-8000-000000000001'::uuid, 'a dealer owner'), ('bbbbbbbb-0000-4000-8000-000000000002'::uuid, 'a user_roles user and dealer manager')) x(uid, label) LOOP
    PERFORM t.as_user(v_who.uid);
    FOREACH v_call IN ARRAY ARRAY[
      'SELECT public.instant_vin_admin_overview()',
      $q$SELECT public.instant_vin_admin_update('{"enabled":false,"reason":"not allowed"}')$q$,
      $q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"enabled":true,"reason":"self activation"}')$q$,
      $q$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', true, 0, 0, true, 'self activation')$q$,
      $q$SELECT public.instant_vin_admin_approve_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS7TC000017', 10)$q$,
      'SELECT public.instant_vin_admin_revoke_approval(1)',
      'SELECT public.instant_vin_admin_reconcile(true)'] LOOP
      PERFORM t.refused(v_call, 'platform admin required', format('A2 %s is refused: %s', v_who.label, left(v_call, 48)));
    END LOOP;
  END LOOP;
END $$;
RESET ROLE;
SET ROLE service_role;
SELECT t.as_user(NULL);
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'permission denied', 'A3 service_role cannot run the admin overview');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"enabled":true}')$q$, 'permission denied', 'A3 service_role cannot set a rooftop');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', true, 0, 0, false, 'service key')$q$, 'permission denied', 'A3 service_role cannot set a store');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM public.audit_log), 'A4 refused calls wrote no audit row');

SELECT t.ok(
  has_function_privilege('service_role', 'public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)', 'EXECUTE')
  AND NOT has_function_privilege('sandbox_exec', 'public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)', 'EXECUTE')
  AND to_regprocedure('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean)') IS NULL,
  'A5 only service_role claims and settles, and only the signature with p_store_id exists');
SELECT t.ok((SELECT bool_and(NOT has_function_privilege(r, 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE'))
             FROM (VALUES ('anon'), ('authenticated'), ('service_role'), ('sandbox_exec')) a(r))
            AND has_function_privilege('service_role', 'public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)', 'EXECUTE')
            AND has_function_privilege('service_role', 'public.instant_vin_admin_summary(integer)', 'EXECUTE'),
  'A5 with the ledger in place no API role may call the v1 gate; the edge keeps claim, settle and summary');
SELECT t.ok((SELECT bool_and(NOT has_function_privilege(r, f, 'EXECUTE'))
             FROM (VALUES ('anon'), ('authenticated'), ('service_role'), ('sandbox_exec')) a(r)
             CROSS JOIN (VALUES ('public.instant_vin_require_platform_admin()'), ('public.instant_vin_spend(timestamptz,timestamptz)'),
                                ('public.instant_vin_admin_audit(text,text,text,text,uuid,jsonb)'), ('public.instant_vin_settings_sanctioned()'),
                                ('public.dealer_profiles_instant_vin_guard()'), ('public.instant_vin_claim_is_spend(text,text)'), ('public.instant_vin_bounded_spend(uuid,timestamptz,timestamptz,integer)'),
                                ('public.instant_vin_store_bounded_spend(uuid,timestamptz,timestamptz,integer)'), ('public.instant_vin_store_authorization_bind()')) b(f)),
  'A5 the internal helpers are executable by no API role');
SELECT t.ok((SELECT count(*) = 0 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace
                AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%')
                AND p.proname <> 'instant_vin_authorize_pull'
                AND (p.proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee = 0))),
  'A6 no proposed function is executable by PUBLIC');
SELECT t.ok((SELECT count(*) = 0 FROM pg_proc p
              WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
                AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%')
                AND NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search\_path=%')),
  'A6 every SECURITY DEFINER function pins its search_path');
SELECT t.ok((SELECT bool_and(NOT has_table_privilege('service_role', tbl, p))
             FROM (VALUES ('public.instant_vin_claims'), ('public.instant_vin_pull_approvals'), ('public.instant_vin_authorization_audit'), ('public.instant_vin_admin_write_marks')) a(tbl)
             CROSS JOIN (VALUES ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) b(p))
  AND NOT has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'DELETE')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'TRUNCATE')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'INSERT')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'UPDATE')
  AND has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'SELECT')
  AND has_table_privilege('service_role', 'public.instant_vin_claims', 'SELECT'),
  'A7 service_role reads the claim ledger, cannot write or erase it, and reads a rooftop allowlist row without being able to write or delete it');
-- Lovable reserves its read role and refuses migrations that change it, so the files leave it at the
-- platform default (SELECT, INSERT, as on the 0093 tables); it can never update or delete a ledger row.
SELECT t.ok((SELECT bool_and(has_table_privilege('sandbox_exec', tbl, 'SELECT') AND has_table_privilege('sandbox_exec', tbl, 'INSERT')
                             AND NOT has_table_privilege('sandbox_exec', tbl, 'UPDATE') AND NOT has_table_privilege('sandbox_exec', tbl, 'DELETE'))
             FROM (VALUES ('public.instant_vin_claims'), ('public.instant_vin_pull_approvals'), ('public.instant_vin_tenant_authorization'),
                          ('public.instant_vin_request_metrics'), ('public.instant_vin_authorization_audit'), ('public.instant_vin_admin_write_marks')) a(tbl)),
  'A7 Lovable''s reserved read role keeps its platform default on the ledger tables and can update or delete none');
SELECT t.ok((SELECT bool_and(NOT has_table_privilege(r, tbl, 'SELECT'))
             FROM (VALUES ('anon'), ('authenticated')) a(r)
             CROSS JOIN (VALUES ('public.instant_vin_claims'), ('public.instant_vin_tenant_authorization'), ('public.instant_vin_pull_approvals'),
                                ('public.instant_vin_request_metrics'), ('public.instant_vin_authorization_audit'), ('public.instant_vin_admin_write_marks')) b(tbl))
  AND NOT has_sequence_privilege('service_role', pg_get_serial_sequence('public.instant_vin_claims', 'id'), 'USAGE')
  AND NOT has_sequence_privilege('authenticated', pg_get_serial_sequence('public.instant_vin_request_metrics', 'id'), 'USAGE'),
  'A7 anon and authenticated reach no claim table or sequence');
SET ROLE service_role;
INSERT INTO public.instant_vin_request_metrics (tenant_id, want, state, total_ms) VALUES (NULL, 'preview', 'ready', 1);
RESET ROLE;
SELECT t.ok((SELECT count(*) = 1 FROM public.instant_vin_request_metrics), 'A8 the edge can still write a latency row with no sequence privilege');
DELETE FROM public.instant_vin_request_metrics;

-- ── B. instant_vin_admin_update ─────────────────────────────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused('SELECT t.upd(NULL)', 'invalid_patch', 'B1 a null patch');
SELECT t.refused($q$SELECT t.upd('[]')$q$, 'invalid_patch', 'B1 an array patch');
SELECT t.refused($q$SELECT t.upd('{}')$q$, 'nothing to change', 'B1 an empty patch');
SELECT t.refused($q$SELECT t.upd('{"reason":"only a reason"}')$q$, 'nothing to change', 'B1 a reason alone');
SELECT t.refused($q$SELECT t.upd('{"monthly_cap":5}')$q$, 'unknown_key', 'B1 an unknown key');
SELECT t.refused($q$SELECT t.upd('{"duplicate_window_minutes":60}')$q$, 'unknown_key', 'B1 the ledger v2 key is gone');
SELECT t.refused($q$SELECT t.upd('{"enabled":"false","reason":"string bool"}')$q$, 'enabled must be true or false', 'B1 a string boolean');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":-1}')$q$, 'from 0 to 100000', 'B1 a negative cap');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":1.5}')$q$, 'from 0 to 100000', 'B1 a fractional cap');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":null}')$q$, 'must be a whole number', 'B1 a null cap');
SELECT t.refused($q$SELECT t.upd('{"daily_pull_cap":"10"}')$q$, 'must be a whole number', 'B1 a string cap');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":100001}')$q$, 'from 0 to 100000', 'B1 a cap over the limit');
SELECT t.refused($q$SELECT t.upd('{"reuse_window_seconds":86401}')$q$, 'from 0 to 86400', 'B1 a reuse window over a day');
SELECT t.refused($q$SELECT t.upd('{"pending_timeout_seconds":4}')$q$, 'from 5 to 600', 'B1 a pending timeout under 5 s');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_monthly_cap":101}')$q$, 'per-rooftop monthly cap is above', 'B1 per-rooftop cap above the monthly cap');
SELECT t.refused($q$SELECT t.upd('{"daily_pull_cap":101}')$q$, 'daily cap is above the monthly cap', 'B1 daily cap above the monthly cap');
SELECT t.refused($q$SELECT t.upd('{"note":42}')$q$, 'note must be text', 'B1 a numeric note');
SELECT t.refused(format('SELECT t.upd(%L)', jsonb_build_object('note', repeat('x', 501))), 'longer than 500', 'B1 a note over 500 characters');
SELECT t.refused($q$SELECT t.upd('{"emergency_note":"no stop here"}')$q$, 'emergency_note_requires_stop', 'B1 a note without a stop');
SELECT t.refused($q$SELECT t.upd('{"enabled":false}')$q$, 'reason_required', 'B2 switching pull authorization off needs a reason');
SELECT t.refused($q$SELECT t.upd('{"enabled":false,"reason":"no"}')$q$, 'reason_required', 'B2 a reason under 5 characters');
SELECT t.ok((SELECT (t.upd('{"monthly_pull_cap":100}') -> 'changed') = '[]'::jsonb), 'B3 an unchanged value changes nothing');
RESET ROLE;
SELECT t.ok(t.n('instant_vin_authorization_changed') = 0, 'B3 refusals and the no-op wrote no audit row');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (t.upd('{"daily_pull_cap":20,"reuse_window_seconds":3600,"pending_timeout_seconds":45,"note":"Pilot budget","reason":"set the pilot day budget"}') -> 'changed')
             = '["daily_pull_cap","note","pending_timeout_seconds","reuse_window_seconds"]'::jsonb), 'B4 a patch changes exactly its keys');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 1 AND bool_and(user_id = 'aaaaaaaa-0000-4000-8000-000000000001'
                    AND details -> 'before' = '{"daily_pull_cap":0,"note":"Owner decision 2026-12-22: 100 pulls a month for the Harte INFINITI pilot. Not enabled.","pending_timeout_seconds":30,"reuse_window_seconds":1800}'::jsonb
                    AND details -> 'after' ->> 'daily_pull_cap' = '20' AND details ->> 'reason' = 'set the pilot day budget')
             FROM public.audit_log WHERE action = 'instant_vin_authorization_changed'), 'B4 one audit row with the values before and after, the admin and the reason');
SELECT t.ok((SELECT changed_by = 'aaaaaaaa-0000-4000-8000-000000000001' AND jwt_sub = 'aaaaaaaa-0000-4000-8000-000000000001'
             FROM public.instant_vin_authorization_audit WHERE table_name = 'instant_vin_authorization' ORDER BY id DESC LIMIT 1),
  'B4 the ledger audit trigger names the admin too');

-- ── C. Rooftop activation: ledger row and settings together ─────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.roof('22222222-2222-4222-8222-222222222222', '{"monthly_cap":10}')$q$, 'enabled_required', 'C1 a first change must say whether the rooftop is on');
SELECT t.refused($q$SELECT t.roof('22222222-2222-4222-8222-222222222222', '{"enabled":true}')$q$, 'reason_required', 'C1 turning a rooftop on needs a reason');
SELECT t.refused($q$SELECT t.roof('99999999-9999-4999-8999-999999999999', '{"enabled":false}')$q$, 'unknown_tenant', 'C1 an unknown tenant');
SELECT t.refused($q$SELECT t.roof(NULL, '{"enabled":false}')$q$, 'invalid_tenant', 'C1 no tenant');
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":true,"mode":"x"}')$q$, 'unknown_key', 'C1 an unknown key');
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"autofilm_rooftop_id":"not-a-uuid","enabled":false}')$q$, 'autofilm_rooftop_id must be', 'C1 a malformed AutoFilm rooftop id');
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"approval_mode":"sometimes","enabled":false}')$q$, 'approval_mode must be', 'C1 an unknown approval mode');
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":false,"monthly_cap":5,"daily_cap":6}')$q$, 'daily cap is above its monthly cap', 'C1 a rooftop daily cap above its monthly cap');
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":false,"monthly_cap":10,"daily_cap":2,"per_employee_daily_cap":3}')$q$, 'per-employee daily cap is above', 'C1 a per-employee cap above the rooftop daily cap');
SELECT t.refused($q$SELECT t.roof('66666666-6666-4666-8666-666666666666', '{"enabled":false}')$q$, 'settings_unreadable', 'C1 settings that are not an object are refused, not overwritten');
-- The production shape: settings say on, and there is no ledger row.
RESET ROLE;
SELECT t.ok((SELECT (r -> 'in_sync') = 'false'::jsonb AND r -> 'ledger' = 'null'::jsonb AND (r -> 'settings' ->> 'enabled')::boolean
             FROM (SELECT t.rooftop('55555555-5555-4555-8555-555555555555') AS r) x), 'C2 the overview flags a rooftop whose settings say on with no ledger row');
SELECT t.ok(t.claim('55555555-5555-4555-8555-555555555555', '5N1DL1FS7TC000017') = 'tenant_not_authorized', 'C2 and such a rooftop cannot buy: settings never activate the ledger');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (j ->> 'changed')::boolean AND j -> 'instant_vin' = '{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":false}}'::jsonb
             FROM (SELECT t.roof('55555555-5555-4555-8555-555555555555', '{"enabled":true,"monthly_cap":100,"daily_cap":20,"reason":"pilot start, owner approved"}') AS j) x),
  'C3 activation writes the ledger and mirrors it into settings, keeping automatic_miss');
RESET ROLE;
SELECT t.ok((SELECT enabled AND monthly_cap = 100 AND daily_cap = 20 AND NOT autofilm_enabled AND approval_mode = 'automatic'
             FROM public.instant_vin_tenant_authorization WHERE tenant_id = '55555555-5555-4555-8555-555555555555'), 'C3 the ledger row holds what was set');
SELECT t.ok((SELECT settings = '{"dealer_name":"Pilot","instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":false}}}'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '55555555-5555-4555-8555-555555555555'), 'C3 every other settings key is kept');
SELECT t.ok((SELECT (r -> 'in_sync')::boolean FROM (SELECT t.rooftop('55555555-5555-4555-8555-555555555555') AS r) x), 'C3 the overview now reads the rooftop in sync');
SELECT t.ok(t.n('instant_vin_rooftop_changed') = 1 AND t.n('instant_vin_settings_changed') = 0, 'C3 one audit row, not two: the settings trigger defers to the RPC');
SELECT t.ok((SELECT details -> 'ledger_before' = 'null'::jsonb AND details -> 'settings_before' = '{"automatic_miss":true,"enabled":true}'::jsonb
                    AND details -> 'ledger_after' ->> 'enabled' = 'true' AND details ->> 'reason' = 'pilot start, owner approved'
             FROM public.audit_log WHERE action = 'instant_vin_rooftop_changed'), 'C3 the audit row holds ledger and settings, before and after');
SELECT t.ok((SELECT count(*) = 0 FROM public.instant_vin_admin_write_marks), 'C3 the write mark is gone once the RPC returns');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT NOT (t.roof('55555555-5555-4555-8555-555555555555', '{"enabled":true,"daily_cap":20}') ->> 'changed')::boolean), 'C4 the same values again change nothing');
RESET ROLE;
SELECT t.ok(t.n('instant_vin_rooftop_changed') = 1, 'C4 and write no audit row');
-- North: unknown keys inside instant_vin and sister_apps survive, AutoFilm binding needs a reason.
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":false,"autofilm":true}')$q$, 'reason_required', 'C5 binding AutoFilm needs a reason');
SELECT t.ok((SELECT j -> 'instant_vin' = '{"enabled":true,"automatic_miss":true,"pilot_note":"keep me","sister_apps":{"autoframe":true,"autofilm":true}}'::jsonb
             FROM (SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":true,"autofilm":true,"autofilm_rooftop_id":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","monthly_cap":60,"daily_cap":10,"per_employee_daily_cap":2,"reason":"North joins the pilot with AutoFilm"}') AS j) x),
  'C5 North on with AutoFilm bound: unknown keys inside instant_vin and sister_apps are kept');
SELECT t.ok((SELECT j -> 'instant_vin' = '{"enabled":true,"automatic_miss":false,"sister_apps":{"autofilm":false}}'::jsonb
             FROM (SELECT t.roof('44444444-4444-4444-8444-444444444444', '{"enabled":true,"daily_cap":5,"monthly_cap":5,"reason":"odd settings rewritten"}') AS j) x),
  'C5 an instant_vin value that is not an object is rewritten from the ledger');
RESET ROLE;
SELECT t.ok((SELECT settings ->> 'dealer_name' = 'North' AND settings ->> 'doc_fee_amount' = '499' FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'), 'C5 North keeps its other settings');
-- Atomic: when the settings write fails, the ledger change is undone with it.
CREATE FUNCTION t.fail_profile_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected settings failure'; END $$;
CREATE TRIGGER zz_fail BEFORE UPDATE ON public.dealer_profiles FOR EACH ROW WHEN (NEW.tenant_id = '11111111-1111-4111-8111-111111111111') EXECUTE FUNCTION t.fail_profile_write();
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.roof('11111111-1111-4111-8111-111111111111', '{"enabled":false}')$q$, 'injected settings failure', 'C6 a failing settings write fails the call');
RESET ROLE;
DROP TRIGGER zz_fail ON public.dealer_profiles;
SELECT t.ok((SELECT enabled FROM public.instant_vin_tenant_authorization WHERE tenant_id = '11111111-1111-4111-8111-111111111111')
            AND (SELECT (settings -> 'instant_vin' ->> 'enabled')::boolean FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'),
  'C6 and leaves the ledger and the settings as they were, together');
SELECT t.ok((SELECT count(*) = 0 FROM public.instant_vin_admin_write_marks), 'C6 no write mark survives a failed call');
-- Each of these dealers has one store; it buys only once its store row is on (15_stores.sql covers groups of stores).
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(1)) = 'store_not_enabled', 'C7 a rooftop that is on buys nothing until its store is on');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', true, 0, 0, true, 'North store joins the pilot') ->> 'changed')::boolean
            AND (public.instant_vin_admin_set_store('22222222-2222-4222-8222-222222222222', 'd2222222-0000-4000-8000-000000000001', true, 0, 0, false, 'South store joins the pilot') ->> 'changed')::boolean
            AND (public.instant_vin_admin_set_store('55555555-5555-4555-8555-555555555555', 'd5555555-0000-4000-8000-000000000001', true, 0, 0, false, 'Pilot store joins the pilot') ->> 'changed')::boolean,
  'C7 the three single stores are turned on, AutoFilm for North');
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = '["d1111111-0000-4000-8000-000000000001"]'::jsonb
                    AND settings -> 'instant_vin' ->> 'pilot_note' = 'keep me' AND settings ->> 'doc_fee_amount' = '499'
             FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'),
  'C7 North''s settings list its one store and keep every other key');
SELECT t.ok((SELECT settings -> 'instant_vin' = '{"stores":["d2222222-0000-4000-8000-000000000001"]}'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '22222222-2222-4222-8222-222222222222'),
  'C7 a dealer with no instant_vin settings gets the stores list only (Instant VIN stays off in its settings)');

-- ── D. The claim decision reads the switches ────────────────────────────
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(1), 'sister_app', NULL, NULL, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'authorized', 'D1 a bound AutoFilm claim is authorized');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(2), 'sister_app', NULL, NULL, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') = 'rooftop_mismatch', 'D1 another AutoFilm rooftop is refused');
SELECT t.ok(t.claim('55555555-5555-4555-8555-555555555555', t.vin(3), 'sister_app') = 'sister_app_not_enabled', 'D1 AutoFilm off for the rooftop refuses a sister claim');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"product_autofilm":false}');
RESET ROLE;
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(4), 'sister_app', NULL, NULL, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'product_disabled', 'D2 AutoFilm switched off refuses AutoFilm claims');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(4), 'member') = 'authorized', 'D2 and AutoLabels members still buy');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"product_autofilm":true,"product_autolabels":false}');
RESET ROLE;
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(5), 'member') = 'product_disabled', 'D2 AutoLabels switched off refuses member claims');
SELECT t.ok((SELECT count(*) = 1 FROM pg_proc WHERE proname = 'instant_vin_claim_decode'
              AND pg_get_function_identity_arguments(oid) = 'p_tenant_id uuid, p_vin text, p_via text, p_request_id uuid, p_actor_rep_id uuid, p_actor_rooftop_id uuid, p_confirm_repurchase boolean, p_store_id uuid'),
  'D2 the product is derived from the caller: the claim takes no product argument (the store is its last argument)');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"product_autolabels":true}');
RESET ROLE;

-- ── E. Emergency stop ───────────────────────────────────────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true}')$q$, 'emergency_note_required', 'E1 a stop needs a note');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true,"emergency_note":"abc"}')$q$, 'emergency_note_required', 'E1 a note under 5 characters');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true,"emergency_note":"stop and start","enabled":true}')$q$, 'cannot be turned on in the same change', 'E1 a stop cannot turn pulls on');
SELECT t.ok((SELECT (t.upd('{"emergency_stop":true,"emergency_note":"  provider billing anomaly "}') -> 'changed') = '["emergency_note","emergency_stop","enabled"]'::jsonb), 'E2 the stop changes stop, note and pull authorization');
RESET ROLE;
SELECT t.ok((SELECT emergency_stop AND NOT enabled AND emergency_note = 'provider billing anomaly' AND emergency_at IS NOT NULL FROM public.instant_vin_authorization), 'E2 the row is stopped and off');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(6)) = 'emergency_stop', 'E2 claims are refused emergency_stop');
SELECT t.ok((SELECT reason = 'not_authorized' FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', t.vin(6), 'member')), 'E2 the live v1 gate refuses too');
SELECT t.ok(t.n('instant_vin_emergency_stop_engaged') = 1, 'E2 one audit row for the stop');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.upd('{"enabled":true,"reason":"reopen while stopped"}')$q$, 'emergency_stop_engaged', 'E3 pulls cannot be turned on while stopped');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":false}')$q$, 'reason_required', 'E3 releasing needs a reason');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":false,"enabled":true,"reason":"release and enable together"}')$q$, 'release the emergency stop first', 'E3 release and turn on in one patch is refused');
SELECT t.ok((SELECT (t.upd('{"emergency_stop":false,"reason":"provider confirmed the fix"}') -> 'changed') = '["emergency_note","emergency_stop"]'::jsonb), 'E4 the release clears the stop only');
RESET ROLE;
SELECT t.ok((SELECT NOT emergency_stop AND NOT enabled AND emergency_note IS NULL AND emergency_at IS NULL FROM public.instant_vin_authorization), 'E4 pull authorization stays off after the release');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(6)) = 'not_authorized', 'E4 so claims are still refused');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"enabled":true,"reason":"reopen after the incident"}');
RESET ROLE;
SELECT t.ok((SELECT array_agg(action || ':' || (details ->> 'changed') ORDER BY created_at, id)
               FROM (SELECT * FROM public.audit_log WHERE entity_type = 'instant_vin_authorization' ORDER BY created_at DESC, id DESC LIMIT 2) x)
            = ARRAY['instant_vin_emergency_stop_released:["emergency_note", "emergency_stop"]', 'instant_vin_authorization_changed:["enabled"]']
            AND t.n('instant_vin_emergency_stop_released') = 1,
  'E4 the release and the reopening are audited separately, in that order');
-- A stop written straight to the table still turns pull authorization off (v1 reads only enabled).
UPDATE public.instant_vin_authorization SET emergency_stop = true, emergency_note = 'direct SQL stop';
SELECT t.ok((SELECT NOT enabled FROM public.instant_vin_authorization), 'E5 a direct-SQL stop forces enabled off');
SELECT t.ok((SELECT reason = 'not_authorized' FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', t.vin(7), 'member')), 'E5 and v1 refuses');
SELECT t.ok((SELECT count(*) >= 1 FROM public.instant_vin_authorization_audit WHERE table_name = 'instant_vin_authorization'
              AND new_row ->> 'emergency_note' = 'direct SQL stop' AND changed_by IS NULL AND db_role IS NOT NULL), 'E5 the direct write is audited with the database role and no claimed author');
UPDATE public.instant_vin_authorization SET emergency_stop = false, emergency_note = NULL, enabled = true;

-- ── F. Spend: what the overview shows is what the claim enforces ────────
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET daily_pull_cap = 1000, monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000, reuse_window_seconds = 1800;
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 1000, daily_cap = 1000, per_employee_daily_cap = 0 WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
DO $$
DECLARE v_id bigint; v_out text; i integer := 0;
BEGIN
  FOREACH v_out IN ARRAY ARRAY['succeeded', 'rejected', 'error', 'rate_limited', 'uncertain', 'not_sent', 'pending'] LOOP
    i := i + 1;
    v_id := t.claim_id('11111111-1111-4111-8111-111111111111', t.vin(100 + i), 'member');
    IF v_out <> 'pending' THEN PERFORM public.instant_vin_settle_claim(v_id, v_out, 200, 800 + i * 100, NULL); END IF;
  END LOOP;
  -- Two refusals: never spend.
  PERFORM t.claim('11111111-1111-4111-8111-111111111111', t.vin(101), 'member');
  PERFORM t.claim('11111111-1111-4111-8111-111111111111', t.vin(102), 'sister_app', NULL, NULL, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
  -- Three pulls the live v1 gate wrote, one of them yesterday or earlier this month.
  PERFORM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', t.vin(200), 'member');
  PERFORM public.instant_vin_authorize_pull('22222222-2222-4222-8222-222222222222', t.vin(201), 'sister_app');
  INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, at)
  VALUES ('22222222-2222-4222-8222-222222222222', t.vin(202), 'member', date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
END $$;
SELECT t.ok((SELECT count(*) = 7 FROM public.instant_vin_pulls p WHERE EXISTS (SELECT 1 FROM public.instant_vin_claims c WHERE c.legacy_pull_id = p.id)),
  'F1 every authorized claim also wrote one live-ledger row, so v1 sees claim spend');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT s -> 'month' ->> 'claims' = '6' AND s -> 'month' ->> 'legacy' = '3' AND s -> 'month' ->> 'total' = '9'
             FROM (SELECT t.ov() -> 'spend' AS s) x), 'F2 month spend: 6 claims (not_sent excluded, rate_limited and uncertain counted) + 3 v1 pulls, each once');
SELECT t.ok((SELECT s -> 'month' -> 'by_product' = '{"autolabels":7,"autofilm":2}'::jsonb OR s -> 'month' -> 'by_product' = '{"autolabels":8,"autofilm":1}'::jsonb
             FROM (SELECT t.ov() -> 'spend' AS s) x), 'F2 spend by product follows the caller');
SELECT t.ok((SELECT (d -> 'today' ->> 'authorized')::int = 7 AND (d -> 'today' ->> 'rooftop_mismatch')::int = 1 AND (d -> 'today' ->> 'recently_decoded')::int = 1
                    AND d -> 'status_today' = '{"error":1,"pending":1,"rejected":1,"not_sent":1,"succeeded":1,"uncertain":1,"rate_limited":1}'::jsonb
             FROM (SELECT t.ov() -> 'decisions' AS d) x), 'F3 decisions and outcomes are counted per value');
SELECT t.ok((SELECT (r -> 'spend' ->> 'month')::int = 7 AND (r -> 'spend' ->> 'month_cap')::int = 1000 FROM (SELECT t.rooftop('11111111-1111-4111-8111-111111111111') AS r) x),
  'F4 a rooftop''s spend is its claims plus its own v1 pulls');
RESET ROLE;
-- Under the same windows, the claim refuses exactly at the number the overview shows.
UPDATE public.instant_vin_authorization SET daily_pull_cap = 1000, monthly_pull_cap = 9, per_tenant_monthly_cap = 9;
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(300)) = 'monthly_cap', 'F5 with the monthly cap at the shown total, the next claim is refused');
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 10, per_tenant_monthly_cap = 10;
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(300)) = 'authorized', 'F5 one more slot authorizes exactly one');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(301)) = 'monthly_cap', 'F5 and then refuses');
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000;
-- Latency and provider health.
INSERT INTO public.instant_vin_request_metrics (tenant_id, want, state, decoded, reused_session, total_ms)
SELECT '11111111-1111-4111-8111-111111111111', 'preview', 'ready', g <= 10, g > 10, g * 100 FROM generate_series(1, 20) g;
INSERT INTO public.provider_call_events (provider, product, caller, tenant_id, vin, outcome, http_status, at) VALUES
  ('marketcheck', 'neovin', 'instant-vin', '11111111-1111-4111-8111-111111111111', t.vin(101), 'ok', 200, now() - interval '1 hour'),
  ('marketcheck', 'neovin', 'instant-vin', '11111111-1111-4111-8111-111111111111', t.vin(103), 'provider_error', 500, now() - interval '2 hours'),
  ('marketcheck', 'neovin', 'instant-vin', '11111111-1111-4111-8111-111111111111', t.vin(104), 'refused_rate', 429, now() - interval '3 days'),
  ('marketcheck', 'neovin', 'instant-vin', '11111111-1111-4111-8111-111111111111', t.vin(106), 'budget_denied', NULL, now() - interval '1 hour'),
  ('marketcheck', 'neovin', 'vehicle-lookup', NULL, NULL, 'ok', 200, now() - interval '1 hour');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT l -> '24h' -> 'decoded' = '{"n":10,"p50":550,"p95":955}'::jsonb AND l -> '24h' -> 'reused' = '{"n":10,"p50":1550,"p95":1955}'::jsonb
                    AND (l -> '24h' -> 'provider' ->> 'n')::int = 5
             FROM (SELECT t.ov() -> 'latency' AS l) x), 'F6 latency p50 and p95 from the request metrics and the settled claims');
SELECT t.ok((SELECT (p ->> 'available')::boolean AND p -> '24h' ->> 'total' = '3' AND p -> '24h' ->> 'errors' = '1' AND p -> '24h' ->> 'refused' = '1'
                    AND p -> '7d' ->> 'total' = '4' AND p -> 'account' ->> 'monthly_call_cap' = '5000'
             FROM (SELECT t.ov() -> 'provider' AS p) x), 'F7 provider health reads instant-vin events only, from the shared call ledger');
RESET ROLE;

-- ── G. Individual pull approval ─────────────────────────────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.roof('22222222-2222-4222-8222-222222222222', '{"enabled":true,"monthly_cap":50,"daily_cap":10,"approval_mode":"approval_required","reason":"South buys only with approval"}');
RESET ROLE;
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(400)) = 'approval_required', 'G1 approval mode refuses a VIN no one approved');
SELECT t.ok((SELECT status = 'prevented' FROM public.instant_vin_claims ORDER BY id DESC LIMIT 1), 'G1 the refusal is recorded and spends nothing');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (a -> 'approval_requests' -> 0 ->> 'vin') = t.vin(400) AND NOT (a -> 'approval_requests' -> 0 ->> 'open_approval')::boolean
                    AND (SELECT (r ->> 'awaiting_approval')::int FROM jsonb_array_elements(a -> 'rooftops') r WHERE r ->> 'tenant_id' = '22222222-2222-4222-8222-222222222222') = 1
             FROM (SELECT t.ov() AS a) x), 'G1 the overview lists the request waiting for approval');
SELECT t.refused(format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 0)', '22222222-2222-4222-8222-222222222222', t.vin(400)), '1 to 1440 minutes', 'G2 zero minutes');
SELECT t.refused(format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 1441)', '22222222-2222-4222-8222-222222222222', t.vin(400)), '1 to 1440 minutes', 'G2 over a day');
SELECT t.refused(format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 10)', '22222222-2222-4222-8222-222222222222', 'IOQ12345678901234'), 'without I, O or Q', 'G2 a bad VIN');
SELECT t.refused(format('SELECT public.instant_vin_admin_approve_pull(%L, %L, 10)', '99999999-9999-4999-8999-999999999999', t.vin(400)), 'unknown_tenant', 'G2 an unknown tenant');
SELECT t.ok((SELECT (j ->> 'approval_mode') = 'approval_required' FROM (SELECT public.instant_vin_admin_approve_pull('22222222-2222-4222-8222-222222222222', lower(t.vin(400)), 15, 'customer on the lot') AS j) x),
  'G3 an admin approves the VIN for 15 minutes');
RESET ROLE;
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(400)) = 'authorized' AND t.claim('22222222-2222-4222-8222-222222222222', t.vin(401)) = 'approval_required',
  'G3 the approval is for that rooftop and that VIN only');
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(400)) = 'authorized', 'G3 the approved VIN is authorized');
SELECT t.ok((SELECT consumed_claim_id = (SELECT max(id) FROM public.instant_vin_claims WHERE tenant_id = '22222222-2222-4222-8222-222222222222' AND decision = 'authorized')
             FROM public.instant_vin_pull_approvals WHERE vin = t.vin(400)), 'G3 and the claim consumed the approval');
SELECT public.instant_vin_settle_claim((SELECT max(id) FROM public.instant_vin_claims WHERE tenant_id = '22222222-2222-4222-8222-222222222222' AND decision = 'authorized'), 'succeeded', 200, 900, NULL);
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(400)) = 'recently_decoded', 'G4 a repeat inside the reuse window reuses the decode');
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(400), 'member', NULL, NULL, NULL, true) = 'approval_required', 'G4 a confirmed repurchase needs a new approval: one approval, one pull');
-- A claim the provider gate refused before sending gives the approval back.
SET ROLE authenticated;
SELECT t.admin();
SELECT public.instant_vin_admin_approve_pull('22222222-2222-4222-8222-222222222222', t.vin(402), 30);
RESET ROLE;
SELECT public.instant_vin_settle_claim(t.claim_id('22222222-2222-4222-8222-222222222222', t.vin(402)), 'not_sent', NULL, NULL, NULL);
SELECT t.ok((SELECT consumed_at IS NULL AND revoked_at IS NULL FROM public.instant_vin_pull_approvals WHERE vin = t.vin(402)), 'G5 not_sent gives the approval back');
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(402)) = 'authorized', 'G5 so the next attempt still buys once');
-- Expired, revoked and superseded approvals.
SET ROLE authenticated;
SELECT t.admin();
SELECT public.instant_vin_admin_approve_pull('22222222-2222-4222-8222-222222222222', t.vin(403), 5);
SELECT public.instant_vin_admin_approve_pull('22222222-2222-4222-8222-222222222222', t.vin(404), 5);
SELECT t.ok((SELECT jsonb_array_length(j -> 'superseded') = 1 FROM (SELECT public.instant_vin_admin_approve_pull('22222222-2222-4222-8222-222222222222', t.vin(404), 20) AS j) x),
  'G6 a new approval replaces the open one for the same VIN');
RESET ROLE;
SELECT id AS open404 FROM public.instant_vin_pull_approvals WHERE vin = t.vin(404) AND revoked_at IS NULL \gset
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((public.instant_vin_admin_revoke_approval(:open404, 'customer left') ->> 'changed')::boolean, 'G6 an admin revokes an approval');
SELECT t.ok(NOT (public.instant_vin_admin_revoke_approval(:open404) ->> 'changed')::boolean, 'G6 revoking twice changes nothing');
SELECT t.refused('SELECT count(*) FROM public.instant_vin_pull_approvals', 'permission denied', 'G6 an admin session reads approvals only through the overview');
RESET ROLE;
UPDATE public.instant_vin_pull_approvals SET granted_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' WHERE vin = t.vin(403);
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(403)) = 'approval_required', 'G6 an expired approval is not used');
SELECT t.ok(t.claim('22222222-2222-4222-8222-222222222222', t.vin(404)) = 'approval_required', 'G6 a revoked approval is not used');
SELECT t.ok(t.n('instant_vin_pull_approved') = 5 AND t.n('instant_vin_pull_approval_revoked') = 1, 'G6 every approval and revocation is audited');
SELECT t.refused($q$INSERT INTO public.instant_vin_pull_approvals (tenant_id, vin, granted_by, expires_at) VALUES ('22222222-2222-4222-8222-222222222222', '1FTFW1E50000004IO', 'x', now() + interval '1 hour')$q$,
  'violates check constraint', 'G7 the table refuses a malformed VIN even from the owner');

-- ── H. Reconciliation ───────────────────────────────────────────────────
UPDATE public.instant_vin_authorization SET pending_timeout_seconds = 5;
-- Every claim still pending here is older than the timeout; one is fresh and must be left alone.
UPDATE public.instant_vin_claims SET at = now() - interval '1 minute' WHERE status = 'pending';
SELECT count(*) AS stale_n FROM public.instant_vin_claims WHERE status = 'pending' \gset
SELECT t.ok(:stale_n >= 2, 'H0 several abandoned pending claims to reconcile');
UPDATE public.instant_vin_tenant_authorization SET approval_mode = 'automatic' WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
SELECT t.claim_id('22222222-2222-4222-8222-222222222222', t.vin(405)) AS fresh_id \gset
SELECT t.ok(:'fresh_id' <> '', 'H0 a fresh claim is authorized');
SELECT t.claim_id('22222222-2222-4222-8222-222222222222', t.vin(405)) IS NULL AS fresh_is_in_flight \gset
SELECT t.ok(:'fresh_is_in_flight'::boolean, 'H0 a fresh pending claim is in flight');
SELECT count(*) AS fresh_n FROM public.instant_vin_claims WHERE status = 'pending' AND at > now() - interval '5 seconds' \gset
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (r -> 'stale_pending' ->> 'count')::int = :stale_n AND NOT (r ->> 'applied')::boolean AND (r ->> 'settled')::int = 0
                    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'stale_pending' -> 'claims') e WHERE e ->> 'vin' = t.vin(405))
             FROM (SELECT public.instant_vin_admin_reconcile() AS r) x), 'H1 a dry run lists exactly the stale pending claims, not the fresh one');
RESET ROLE;
SELECT t.ok((SELECT count(*) = :stale_n + :fresh_n FROM public.instant_vin_claims WHERE status = 'pending') AND t.n('instant_vin_reconciled') = 0,
  'H1 and changes nothing, writes no audit row');
UPDATE public.instant_vin_claims SET provider_event_id = (SELECT id FROM public.provider_call_events WHERE vin = t.vin(101) AND outcome = 'ok')
 WHERE vin = t.vin(101) AND status = 'succeeded';
SELECT count(*) AS noevent_n FROM public.instant_vin_claims c
 WHERE c.decision = 'authorized' AND c.status IN ('succeeded', 'rejected', 'error', 'rate_limited', 'uncertain') AND c.provider_event_id IS NULL
   AND c.at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' \gset
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (r -> 'claims_without_event' ->> 'count')::int = :noevent_n
                    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'claims_without_event' -> 'claims') e WHERE e ->> 'vin' = t.vin(101))
                    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r -> 'claims_without_event' -> 'claims') e WHERE e ->> 'status' = 'not_sent')
             FROM (SELECT public.instant_vin_admin_reconcile(false) AS r) x), 'H2 claims that went out with no provider event are listed; matched and not_sent ones are not');
SELECT t.ok((SELECT (r -> 'events_without_claim' ->> 'count')::int = 2
             FROM (SELECT public.instant_vin_admin_reconcile(false) AS r) x), 'H2 instant-vin provider events no claim names are listed (budget refusals and other callers are not)');
SELECT t.ok((SELECT (r -> 'stale_pending' ->> 'count')::int = :stale_n AND (r ->> 'applied')::boolean AND (r ->> 'settled')::int = :stale_n
             FROM (SELECT public.instant_vin_admin_reconcile(true) AS r) x), 'H3 apply settles every stale claim');
RESET ROLE;
SELECT t.ok((SELECT count(*) = :fresh_n FROM public.instant_vin_claims WHERE status = 'pending')
            AND (SELECT status = 'uncertain' AND settled_by = 'reconcile' FROM public.instant_vin_claims WHERE vin = t.vin(107))
            AND (SELECT status = 'pending' FROM public.instant_vin_claims WHERE id = :fresh_id),
  'H3 as uncertain: a possible charge, still counted; the fresh claim is untouched');
SELECT t.ok((SELECT (details ->> 'settled')::int = :stale_n AND jsonb_array_length(details -> 'claim_ids') = :stale_n
             FROM public.audit_log WHERE action = 'instant_vin_reconciled'), 'H3 the audit row names every settled claim');
SELECT public.instant_vin_settle_claim(:fresh_id, 'succeeded', 200, 700, NULL);
SELECT t.ok(t.n('instant_vin_reconciled') = 1, 'H3 one audit row');
SELECT t.ok(public.instant_vin_settle_claim((SELECT id FROM public.instant_vin_claims WHERE vin = t.vin(107)), 'succeeded', 200, 1200, NULL),
  'H4 a late provider answer may still replace the uncertain reconciliation wrote');
SELECT t.ok(NOT public.instant_vin_settle_claim((SELECT id FROM public.instant_vin_claims WHERE vin = t.vin(107)), 'error', 500, 1, NULL), 'H4 but only once');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (r -> 'totals' -> 'month' ->> 'total')::int = (r -> 'totals' -> 'month' ->> 'claims')::int + (r -> 'totals' -> 'month' ->> 'legacy_unlinked')::int
                    AND (r -> 'totals' -> 'month' ->> 'legacy_rows')::int = (r -> 'totals' -> 'month' ->> 'legacy_unlinked')::int + (r -> 'totals' -> 'month' ->> 'legacy_linked')::int
                    AND (r -> 'totals' -> 'month' ->> 'total')::int = (t.ov() -> 'spend' -> 'month' ->> 'total')::int
             FROM (SELECT public.instant_vin_admin_reconcile(false) AS r) x), 'H5 month totals per ledger add up, and match the overview');
RESET ROLE;

-- ── I. UTC windows, whatever the session TimeZone ───────────────────────
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET daily_pull_cap = 1, monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000;
UPDATE public.instant_vin_tenant_authorization SET daily_cap = 1000, monthly_cap = 1000, per_employee_daily_cap = 0, approval_mode = 'automatic';
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, at)
VALUES ('22222222-2222-4222-8222-222222222222', t.vin(500), 'member', (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 microsecond');
DO $$
DECLARE v_tz text;
BEGIN
  FOREACH v_tz IN ARRAY ARRAY['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata'] LOOP
    PERFORM set_config('TimeZone', v_tz, true);
    PERFORM t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(501)) = 'authorized',
                 format('I1 under %s a pull one microsecond before 00:00 UTC is yesterday', v_tz));
    DELETE FROM public.instant_vin_claims WHERE vin = t.vin(501);
    DELETE FROM public.instant_vin_pulls WHERE vin = t.vin(501);
  END LOOP;
END $$;
UPDATE public.instant_vin_pulls SET at = date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' WHERE vin = t.vin(500);
DO $$
DECLARE v_tz text;
BEGIN
  FOREACH v_tz IN ARRAY ARRAY['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati', 'Asia/Kolkata'] LOOP
    PERFORM set_config('TimeZone', v_tz, true);
    PERFORM t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(501)) = 'daily_cap',
                 format('I1 under %s a pull at exactly 00:00:00 UTC is today and fills the daily cap of 1', v_tz));
  END LOOP;
END $$;
UPDATE public.instant_vin_authorization SET daily_pull_cap = 1000, per_tenant_monthly_cap = 1, monthly_pull_cap = 1;
UPDATE public.instant_vin_pulls SET at = (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 microsecond' WHERE vin = t.vin(500);
DO $$
DECLARE v_tz text;
BEGIN
  FOREACH v_tz IN ARRAY ARRAY['UTC', 'America/New_York', 'Pacific/Kiritimati'] LOOP
    PERFORM set_config('TimeZone', v_tz, true);
    PERFORM t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(502)) = 'authorized',
                 format('I2 under %s last month''s final microsecond is not this month', v_tz));
    DELETE FROM public.instant_vin_claims WHERE vin = t.vin(502);
    DELETE FROM public.instant_vin_pulls WHERE vin = t.vin(502);
  END LOOP;
END $$;
-- Rows dated in a later month never count against this one.
UPDATE public.instant_vin_pulls SET at = now() + interval '40 days' WHERE vin = t.vin(500);
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(503)) = 'authorized', 'I3 a forward-dated row does not use up this month');
SET TimeZone = 'Pacific/Kiritimati';
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT w ->> 'timezone' = 'UTC' AND (w ->> 'day_start')::timestamptz = date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
                    AND (w ->> 'month_start')::timestamptz = date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
             FROM (SELECT t.ov() -> 'window' AS w) x), 'I4 the overview shows the UTC windows under a +14 session');
RESET ROLE;
SET TimeZone = 'UTC';

-- ── J. The claim refuses a snapshot older than its lock ─────────────────
BEGIN ISOLATION LEVEL REPEATABLE READ;
SELECT t.ok((SELECT decision = 'invalid_request' AND reason = 'isolation_not_read_committed'
             FROM public.instant_vin_claim_decode('11111111-1111-4111-8111-111111111111', t.vin(600), 'member', NULL, NULL, NULL, false)),
  'J1 a REPEATABLE READ caller is refused rather than counted against a stale snapshot');
COMMIT;

-- ── K. Deleting a tenant cannot free its spend ──────────────────────────
SELECT t.refused($q$DELETE FROM public.tenants WHERE id = '11111111-1111-4111-8111-111111111111'$q$, 'violates foreign key constraint', 'K1 a tenant with pulls and claims cannot be deleted');
SELECT t.ok((SELECT confdeltype = 'r' FROM pg_constraint WHERE conrelid = 'public.instant_vin_pulls'::regclass AND contype = 'f'), 'K1 instant_vin_pulls references tenants ON DELETE RESTRICT');
SELECT t.ok((SELECT bool_and(confdeltype = 'r') FROM pg_constraint
              WHERE contype = 'f' AND conrelid IN ('public.instant_vin_claims'::regclass, 'public.instant_vin_pull_approvals'::regclass,
                                                   'public.instant_vin_tenant_authorization'::regclass, 'public.instant_vin_store_authorization'::regclass))
            AND (SELECT count(*) = 1 FROM pg_constraint WHERE contype = 'f' AND conrelid = 'public.instant_vin_claims'::regclass
                   AND confrelid = 'public.dealer_stores'::regclass AND confdeltype = 'r'),
  'K1 every claim ledger foreign key is ON DELETE RESTRICT, the claim''s store included');
SELECT t.refused($q$DELETE FROM public.dealer_stores WHERE id = 'd1111111-0000-4000-8000-000000000001'$q$, 'violates foreign key constraint', 'K1 a store with a ledger row and claims cannot be deleted');

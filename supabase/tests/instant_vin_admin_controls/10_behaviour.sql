-- Behaviour of the PROPOSED Instant VIN admin controls (20261223090100).
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
-- Applying it twice must be harmless.
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql

-- Helpers live in their own schema so they can run as authenticated.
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
CREATE FUNCTION t.upd(p jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.instant_vin_admin_update(p) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- Users, tenants, settings and pulls.
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'dealer.manager@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'admin'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'user');
INSERT INTO public.tenants (id, name, slug, is_active) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Sample Rooftop North', 'north', true),
  ('22222222-2222-4222-8222-222222222222', 'Sample Rooftop South', 'south', true),
  ('33333333-3333-4333-8333-333333333333', 'Dormant Dealer', 'dormant', false),
  ('44444444-4444-4444-8444-444444444444', 'Odd Settings Motors', 'odd', true);
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000002', 'manager', now());
INSERT INTO public.app_entitlements (tenant_id, app_slug, status) VALUES
  ('11111111-1111-4111-8111-111111111111', 'autolabels', 'active'),
  ('22222222-2222-4222-8222-222222222222', 'autolabels', 'trial'),
  ('33333333-3333-4333-8333-333333333333', 'autolabels', 'canceled');
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', '{"dealer_name":"North","doc_fee_amount":499,"instant_vin":{"enabled":true,"automatic_miss":true,"pilot_note":"keep me","sister_apps":{"autoframe":true}}}'),
  ('33333333-3333-4333-8333-333333333333', '{"dealer_name":"Dormant"}'),
  ('44444444-4444-4444-8444-444444444444', '{"dealer_name":"Odd","instant_vin":"on"}');

-- Pulls with known outcomes and latencies. 24 h: five finished (latency 100,
-- 200, 300, 400, 5000), one in flight, one never finished. 7 d adds two.
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, at, product, outcome, http_status, latency_ms, finished_at)
SELECT '11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', v.via, now() - v.age, v.product, v.outcome, v.status, v.latency,
       CASE WHEN v.outcome IS NULL THEN NULL ELSE now() - v.age + interval '1 second' END
FROM (VALUES
  ('member', interval '1 hour', 'autolabels', 'ok', 200, 100),
  ('member', interval '2 hours', 'autolabels', 'ok', 200, 200),
  ('sister_app', interval '3 hours', 'autofilm', 'unsupported', 404, 300),
  ('member', interval '4 hours', 'autolabels', 'rate_limited', 429, 400),
  ('member', interval '5 hours', 'autolabels', 'timeout', NULL, 5000),
  ('member', interval '10 seconds', 'autolabels', NULL, NULL, NULL),
  ('member', interval '10 minutes', NULL, NULL, NULL, NULL),
  ('member', interval '3 days', 'autolabels', 'error', 500, 900),
  ('sister_app', interval '6 days', 'autofilm', 'ok', 200, 700)
) AS v(via, age, product, outcome, status, latency);
-- 40 days ago: outside both health windows and the month.
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, at, outcome, http_status, latency_ms)
VALUES ('22222222-2222-4222-8222-222222222222', '5N1DL1FS0TC330899', 'member', now() - interval '40 days', 'ok', 200, 50);

-- A grants: anon cannot execute; authenticated can, and is then checked.
SET ROLE anon;
SELECT t.as_user(NULL);
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'permission denied', 'A1 anon cannot run the overview');
SELECT t.refused($q$SELECT public.instant_vin_admin_update('{"enabled":false}')$q$, 'permission denied', 'A1 anon cannot run the update');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', false, NULL, NULL)$q$, 'permission denied', 'A1 anon cannot set a rooftop');
RESET ROLE;

SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000002');
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'platform admin required', 'A2 a dealer manager cannot read the overview');
SELECT t.refused($q$SELECT public.instant_vin_admin_update('{"emergency_stop":true,"emergency_note":"testing a refusal"}')$q$, 'platform admin required', 'A2 a dealer manager cannot stop pulls');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', true, true, true)$q$, 'platform admin required', 'A2 a dealer manager cannot grant AutoFilm access to their own rooftop');
SELECT t.as_user(NULL);
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'platform admin required', 'A3 no JWT subject is refused');
SELECT t.refused('SELECT count(*) FROM public.instant_vin_authorization', 'permission denied', 'A4 authenticated still cannot read the authorization table directly');
SELECT t.refused('SELECT count(*) FROM public.instant_vin_pulls', 'permission denied', 'A4 authenticated still cannot read the pull ledger directly');
RESET ROLE;
SET ROLE service_role;
SELECT t.as_user(NULL);
SELECT t.refused('SELECT public.instant_vin_admin_overview()', 'platform admin required', 'A5 the service role without a platform-admin subject is refused');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM public.audit_log), 'A6 refusals wrote nothing');
SELECT t.ok((SELECT NOT has_function_privilege('anon', 'public.instant_vin_admin_overview()', 'EXECUTE')
              AND has_function_privilege('authenticated', 'public.instant_vin_admin_overview()', 'EXECUTE')
              AND NOT has_function_privilege('anon', 'public.instant_vin_admin_update(jsonb)', 'EXECUTE')
              AND NOT has_function_privilege('anon', 'public.instant_vin_admin_set_rooftop(uuid,boolean,boolean,boolean)', 'EXECUTE')), 'A7 EXECUTE: authenticated yes, anon no');
SELECT t.ok((SELECT bool_and(p.prosecdef AND p.proconfig = ARRAY['search_path=pg_catalog, public'])
               FROM pg_proc p WHERE p.proname IN ('instant_vin_admin_overview', 'instant_vin_admin_update', 'instant_vin_admin_set_rooftop')), 'A8 all three are SECURITY DEFINER with search_path pg_catalog, public');

-- B overview as a platform admin.
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE ov AS SELECT public.instant_vin_admin_overview() AS j;
RESET ROLE;
SELECT t.ok((SELECT j->>'schema' = '1' AND j->'window'->>'timezone' = 'UTC' FROM ov), 'B1 schema 1, window in UTC');
SELECT t.ok((SELECT (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(j->'authorization') k) =
    ARRAY['daily_pull_cap','duplicate_window_minutes','emergency_note','emergency_stop','enabled','id','monthly_pull_cap',
          'note','per_tenant_daily_cap','per_tenant_monthly_cap','product_autofilm','product_autolabels','updated_at','updated_by'] FROM ov),
  'B2 the authorization row carries every 0093 and D3 column');
SELECT t.ok((SELECT (j->'authorization'->>'enabled')::boolean AND (j->'authorization'->>'monthly_pull_cap')::int = 100 FROM ov), 'B2 reads enabled at 100 a month');
SELECT t.ok((SELECT (j->'pulls'->>'month')::int = (SELECT count(*) FROM public.instant_vin_pulls WHERE at >= date_trunc('month', now()))
               AND (j->'pulls'->>'day')::int = (SELECT count(*) FROM public.instant_vin_pulls WHERE at >= date_trunc('day', now())) FROM ov),
  'B3 month and day counts match the enforced windows');
SELECT t.ok((SELECT (j->'health'->'24h'->>'total')::int = 7 AND (j->'health'->'24h'->>'finished')::int = 5
               AND (j->'health'->'24h'->>'in_flight')::int = 1 AND (j->'health'->'24h'->>'unrecorded')::int = 1 FROM ov), 'B4 24 h: 7 pulls, 5 finished, 1 in flight, 1 never finished');
SELECT t.ok((SELECT j->'health'->'24h'->'by_outcome' = '{"ok":2,"unsupported":1,"rate_limited":1,"timeout":1,"in_flight":1,"unrecorded":1}'::jsonb FROM ov), 'B4 24 h counts by outcome');
SELECT t.ok((SELECT j->'health'->'24h'->'by_http_status' = '{"200":2,"404":1,"429":1,"none":1}'::jsonb FROM ov), 'B4 24 h counts by HTTP status');
SELECT t.ok((SELECT j->'health'->'24h'->'latency_ms' = '{"samples":5,"p50":300,"p95":4080}'::jsonb FROM ov), 'B5 24 h latency p50 300 ms, p95 4080 ms over 5 samples');
SELECT t.ok((SELECT (j->'health'->'7d'->>'total')::int = 9 AND j->'health'->'7d'->'by_outcome'->>'error' = '1'
               AND j->'health'->'7d'->'latency_ms' = '{"samples":7,"p50":400,"p95":3770}'::jsonb FROM ov), 'B5 7 d adds the two older pulls');
SELECT t.ok((SELECT (j->'health'->'24h'->>'last_error_at')::timestamptz BETWEEN now() - interval '4 hours 1 minute' AND now() - interval '3 hours 59 minutes'
               AND (j->'health'->'7d'->>'last_error_at')::timestamptz = (j->'health'->'24h'->>'last_error_at')::timestamptz FROM ov), 'B6 last error is the 429 four hours ago');
SELECT t.ok((SELECT jsonb_array_length(j->'rooftops') = 3 AND (j->>'rooftops_total')::int = 3
               AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Dormant Dealer') FROM ov),
  'B7 rooftops: settings, plan or pulls; a dormant tenant with neither is left out');
SELECT t.ok((SELECT r->>'enabled' = 'true' AND r->>'automatic_miss' = 'true' AND r->>'autofilm' = 'false' AND r->>'autolabels_status' = 'active'
               AND (r->>'month_pulls')::int >= 7 AND r = (j->'rooftops'->0)
             FROM ov, jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Sample Rooftop North'), 'B7 the enabled rooftop is listed first with its switches and counts');
SELECT t.ok((SELECT r->>'settings_present' = 'false' AND r->>'enabled' = 'false' AND r->>'autolabels_status' = 'trial'
             FROM ov, jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Sample Rooftop South'), 'B7 a trial rooftop with no settings reads off');
SELECT t.ok((SELECT r->>'settings_valid' = 'false' AND r->>'enabled' = 'false'
             FROM ov, jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Odd Settings Motors'), 'B7 settings that are not an object read invalid and off');
SELECT t.ok((SELECT jsonb_array_length(j->'recent_pulls') = 10 AND (j->'recent_pulls'->0->>'id')::bigint > (j->'recent_pulls'->1->>'id')::bigint
               AND j->'recent_pulls'->0->>'tenant_name' IS NOT NULL FROM ov), 'B8 recent pulls, newest first, with tenant names');
SELECT t.ok((SELECT j->'functions' = '{"authorize_pull_v1":true,"authorize_pull_v2":false,"finish_pull":false}'::jsonb FROM ov), 'B9 reports which pull functions are installed');

-- C update: every key validated.
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.refused($q$SELECT t.upd('[]')$q$, 'invalid_patch', 'C1 an array is not a patch');
SELECT t.refused($q$SELECT t.upd('null')$q$, 'invalid_patch', 'C1 JSON null is not a patch');
SELECT t.refused($q$SELECT t.upd(NULL)$q$, 'invalid_patch', 'C1 SQL NULL is not a patch');
SELECT t.refused($q$SELECT t.upd('{}')$q$, 'nothing to change', 'C1 an empty patch');
SELECT t.refused($q$SELECT t.upd('{"reason":"only a reason here"}')$q$, 'nothing to change', 'C1 a reason alone changes nothing');
SELECT t.refused($q$SELECT t.upd('{"enabled":false,"monthly_cap":5}')$q$, 'monthly_cap', 'C2 an unknown key is named and refused');
SELECT t.refused($q$SELECT t.upd('{"id":2}')$q$, 'unknown_key', 'C2 id is not writable');
SELECT t.refused($q$SELECT t.upd('{"updated_by":"aaaaaaaa-0000-4000-8000-000000000001"}')$q$, 'unknown_key', 'C2 updated_by is not writable');
SELECT t.refused($q$SELECT t.upd('{"enabled":"false","reason":"string boolean"}')$q$, 'enabled must be true or false', 'C3 enabled must be a JSON boolean');
SELECT t.refused($q$SELECT t.upd('{"enabled":false}')$q$, 'reason_required', 'C3 switching pull authorization needs a reason');
SELECT t.refused($q$SELECT t.upd('{"enabled":false,"reason":"no"}')$q$, 'reason_required', 'C3 a reason under five characters is refused');
SELECT t.refused($q$SELECT t.upd('{"product_autolabels":1}')$q$, 'product_autolabels must be true or false', 'C4 product_autolabels must be a boolean');
SELECT t.refused($q$SELECT t.upd('{"product_autofilm":null}')$q$, 'product_autofilm must be true or false', 'C4 product_autofilm must be a boolean');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":"yes","emergency_note":"string stop"}')$q$, 'emergency_stop must be true or false', 'C4 emergency_stop must be a boolean');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":-1}')$q$, 'monthly_pull_cap must be a whole number from 0 to 100000', 'C5 a negative cap');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":1.5}')$q$, 'whole number', 'C5 a fractional cap');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":"100"}')$q$, 'monthly_pull_cap must be a whole number', 'C5 a cap written as text');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":null}')$q$, 'monthly_pull_cap cannot be empty', 'C5 the monthly cap cannot be cleared');
SELECT t.refused($q$SELECT t.upd('{"monthly_pull_cap":100001}')$q$, 'from 0 to 100000', 'C5 a cap above the ceiling');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_monthly_cap":101}')$q$, 'per-rooftop monthly cap is above the monthly cap', 'C6 per-rooftop monthly above the monthly cap');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_monthly_cap":true}')$q$, 'per_tenant_monthly_cap must be a whole number', 'C6 per-rooftop monthly cap type');
SELECT t.refused($q$SELECT t.upd('{"daily_pull_cap":101}')$q$, 'daily cap is above the monthly cap', 'C7 daily above monthly');
SELECT t.refused($q$SELECT t.upd('{"daily_pull_cap":-3}')$q$, 'daily_pull_cap must be a whole number', 'C7 negative daily cap');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_daily_cap":101}')$q$, 'per-rooftop daily cap is above the per-rooftop monthly cap', 'C8 per-rooftop daily above per-rooftop monthly');
SELECT t.refused($q$SELECT t.upd('{"daily_pull_cap":10,"per_tenant_daily_cap":20}')$q$, 'per-rooftop daily cap is above the daily cap', 'C8 per-rooftop daily above daily');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_daily_cap":"5"}')$q$, 'per_tenant_daily_cap must be a whole number', 'C8 per-rooftop daily cap type');
SELECT t.refused($q$SELECT t.upd('{"duplicate_window_minutes":10081}')$q$, 'from 0 to 10080', 'C9 duplicate window above a week');
SELECT t.refused($q$SELECT t.upd('{"duplicate_window_minutes":null}')$q$, 'duplicate_window_minutes cannot be empty', 'C9 duplicate window cannot be cleared');
SELECT t.refused($q$SELECT t.upd('{"note":42}')$q$, 'note must be text', 'C10 note must be text');
SELECT t.refused(format('SELECT t.upd(%L)', jsonb_build_object('note', repeat('x', 501))), 'note is longer than 500 characters', 'C10 note over 500 characters');
SELECT t.refused(format('SELECT t.upd(%L)', jsonb_build_object('enabled', false, 'reason', repeat('y', 501))), 'reason is longer than 500 characters', 'C10 reason over 500 characters');
SELECT t.refused($q$SELECT t.upd('{"emergency_note":"a note without a stop"}')$q$, 'emergency_note_requires_stop', 'C11 an emergency note alone is refused');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":false,"emergency_note":"a note with a release"}')$q$, 'emergency_note_requires_stop', 'C11 an emergency note with a release is refused');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM public.audit_log), 'C12 no refused patch wrote an audit row');
SELECT t.ok((SELECT enabled AND monthly_pull_cap = 100 AND per_tenant_monthly_cap = 100 AND NOT emergency_stop AND updated_by IS NULL
             FROM public.instant_vin_authorization), 'C12 no refused patch changed the row');

-- D accepted patches, each audited once.
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE r1 AS SELECT t.upd('{"monthly_pull_cap":200,"per_tenant_monthly_cap":50,"daily_pull_cap":20,"per_tenant_daily_cap":null,"duplicate_window_minutes":0,"note":"  pilot  "}') AS j;
RESET ROLE;
SELECT t.ok((SELECT j->'changed' = '["daily_pull_cap","duplicate_window_minutes","monthly_pull_cap","note","per_tenant_monthly_cap"]'::jsonb FROM r1), 'D1 changed keys listed; an unchanged null is not');
SELECT t.ok((SELECT monthly_pull_cap = 200 AND per_tenant_monthly_cap = 50 AND daily_pull_cap = 20 AND per_tenant_daily_cap IS NULL
               AND duplicate_window_minutes = 0 AND note = 'pilot' AND updated_by = 'aaaaaaaa-0000-4000-8000-000000000001'
             FROM public.instant_vin_authorization), 'D1 the row holds the new budgets, the trimmed note and who changed it');
SELECT t.ok((SELECT count(*) = 1 AND bool_and(action = 'instant_vin_authorization_changed' AND entity_type = 'instant_vin_authorization' AND entity_id = '1'
               AND user_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND details->'before'->>'monthly_pull_cap' = '100'
               AND details->'after'->>'monthly_pull_cap' = '200' AND NOT (details->'after' ? 'enabled') AND row_hash IS NOT NULL)
             FROM public.audit_log), 'D1 one audit row with before and after of the changed keys only, on the hash chain');

SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE r2 AS SELECT t.upd('{"monthly_pull_cap":200,"note":"pilot"}') AS j;
RESET ROLE;
SELECT t.ok((SELECT j->'changed' = '[]'::jsonb FROM r2) AND (SELECT count(*) = 1 FROM public.audit_log), 'D2 a patch that changes nothing is not audited');

SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.upd('{"duplicate_window_minutes":10080,"product_autofilm":false,"note":""}');
RESET ROLE;
SELECT t.ok((SELECT duplicate_window_minutes = 10080 AND NOT product_autofilm AND product_autolabels AND note IS NULL FROM public.instant_vin_authorization),
  'D3 a week-long duplicate window, AutoFilm off by product, an empty note clears');

SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.upd('{"enabled":false,"reason":"pausing the pilot over the holiday"}');
RESET ROLE;
SELECT t.ok((SELECT NOT enabled FROM public.instant_vin_authorization)
  AND (SELECT details->>'reason' = 'pausing the pilot over the holiday' AND details->'after'->>'enabled' = 'false'
       FROM public.audit_log ORDER BY created_at DESC, id DESC LIMIT 1), 'D4 pull authorization off with its reason in the audit row');

SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.upd('{"enabled":true,"reason":"pilot resumes after the holiday"}');
RESET ROLE;
SELECT t.ok((SELECT enabled FROM public.instant_vin_authorization), 'D5 pull authorization back on with a reason');

-- E emergency stop: a note is required, the stop wins over any old value and
-- it also closes v1, which reads only enabled.
UPDATE public.instant_vin_authorization SET per_tenant_monthly_cap = 500 WHERE id = 1;  -- an inconsistent value left by hand
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true}')$q$, 'emergency_note_required', 'E1 a stop without a note is refused');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true,"emergency_note":"   "}')$q$, 'emergency_note_required', 'E1 a blank note is refused');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true,"emergency_note":"abc"}')$q$, 'at least 5 characters', 'E1 a note under five characters is refused');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":true,"emergency_note":"stop and start","enabled":true}')$q$, 'cannot be turned on in the same change', 'E1 a stop cannot also turn pulls on');
CREATE TEMP TABLE r3 AS SELECT t.upd('{"emergency_stop":true,"emergency_note":"  provider billing anomaly  "}') AS j;
RESET ROLE;
SELECT t.ok((SELECT emergency_stop AND emergency_note = 'provider billing anomaly' AND NOT enabled FROM public.instant_vin_authorization), 'E2 the stop is engaged with its trimmed note and pull authorization is off');
SELECT t.ok((SELECT action = 'instant_vin_emergency_stop_engaged' AND details->'after'->>'emergency_note' = 'provider billing anomaly'
               AND details->'before'->>'enabled' = 'true' AND details->'after'->>'enabled' = 'false'
             FROM public.audit_log ORDER BY created_at DESC, id DESC LIMIT 1), 'E2 audited as engaged with the note and the switch it turned off');
SELECT t.ok((SELECT j->'changed' = '["emergency_note","emergency_stop","enabled"]'::jsonb FROM r3), 'E2 an inconsistent old budget did not block the stop');
SELECT t.ok((SELECT NOT authorized AND reason = 'not_authorized' FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')),
  'E2 v1 refuses the next pull while the stop is engaged');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.refused($q$SELECT t.upd('{"enabled":true,"reason":"trying to reopen early"}')$q$, 'emergency_stop_engaged', 'E3 pulls cannot be turned on while the stop is engaged');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":false}')$q$, 'reason_required', 'E3 a release without a reason is refused');
SELECT t.refused($q$SELECT t.upd('{"emergency_stop":false,"reason":"ok"}')$q$, 'reason_required', 'E3 a release with a reason under five characters is refused');
SELECT t.refused($q$SELECT t.upd('{"per_tenant_monthly_cap":499}')$q$, 'per-rooftop monthly cap is above the monthly cap', 'E4 a budget edit is still checked while stopped');
SELECT t.upd('{"emergency_stop":false,"reason":"provider confirmed the billing fix"}');
RESET ROLE;
SELECT t.ok((SELECT NOT emergency_stop AND emergency_note IS NULL AND NOT enabled FROM public.instant_vin_authorization), 'E5 released: stop off, note cleared, pull authorization still off');
SELECT t.ok((SELECT action = 'instant_vin_emergency_stop_released' AND details->>'reason' = 'provider confirmed the billing fix'
               AND details->'before'->>'emergency_note' = 'provider billing anomaly'
             FROM public.audit_log ORDER BY created_at DESC, id DESC LIMIT 1), 'E5 audited as released with the reason and the old note');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE r4 AS SELECT t.upd('{"emergency_stop":false,"product_autofilm":false}') AS j;
RESET ROLE;
SELECT t.ok((SELECT j->'changed' = '[]'::jsonb FROM r4), 'E6 releasing a stop that is not engaged changes nothing and needs no reason');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.upd('{"emergency_stop":true,"emergency_note":"second drill stop"}');
SELECT t.upd('{"emergency_stop":false,"enabled":true,"reason":"drill finished, reopening"}');
RESET ROLE;
SELECT t.ok((SELECT NOT emergency_stop AND enabled FROM public.instant_vin_authorization), 'E7 one change can release the stop and turn pulls back on, with one reason');
SELECT t.ok((SELECT count(*) = 8 FROM public.audit_log WHERE entity_type = 'instant_vin_authorization'), 'E8 eight accepted changes, eight audit rows');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.upd('{"enabled":false,"reason":"leave off for the rooftop tests"}');
RESET ROLE;

-- F set_rooftop writes the D4 JSON and keeps everything else.
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop(NULL, true, true, true)$q$, 'invalid_tenant', 'F1 a tenant is required');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', NULL, NULL, NULL)$q$, 'nothing to change', 'F1 all-null changes nothing');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_rooftop('99999999-9999-4999-8999-999999999999', true, true, false)$q$, 'unknown_tenant', 'F1 an unknown tenant is refused');
CREATE TEMP TABLE f2 AS SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', NULL, NULL, true) AS j;
RESET ROLE;
SELECT t.ok((SELECT settings = '{"dealer_name":"North","doc_fee_amount":499,"instant_vin":{"enabled":true,"automatic_miss":true,"pilot_note":"keep me","sister_apps":{"autoframe":true,"autofilm":true}}}'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'), 'F2 AutoFilm on: other settings keys, instant_vin keys and sister_apps keys kept');
SELECT t.ok((SELECT action = 'instant_vin_rooftop_changed' AND entity_type = 'tenant' AND entity_id = '11111111-1111-4111-8111-111111111111'
               AND store_id = '11111111-1111-4111-8111-111111111111' AND details->'before'->'sister_apps' = '{"autoframe":true}'::jsonb
               AND details->'after'->'sister_apps' = '{"autoframe":true,"autofilm":true}'::jsonb
             FROM public.audit_log WHERE action = 'instant_vin_rooftop_changed' ORDER BY created_at DESC, id DESC LIMIT 1), 'F2 audited with before and after');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', false, NULL, NULL);
RESET ROLE;
SELECT t.ok((SELECT settings->'instant_vin' = '{"enabled":false,"automatic_miss":true,"pilot_note":"keep me","sister_apps":{"autoframe":true,"autofilm":true}}'::jsonb
               AND settings->>'dealer_name' = 'North' AND (settings->>'doc_fee_amount')::int = 499 AND updated_by = 'aaaaaaaa-0000-4000-8000-000000000001'
             FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'), 'F3 rooftop off: automatic miss and AutoFilm kept as they were');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE f4 AS SELECT public.instant_vin_admin_set_rooftop('22222222-2222-4222-8222-222222222222', true, NULL, NULL) AS j;
RESET ROLE;
SELECT t.ok((SELECT settings = '{"instant_vin":{"enabled":true,"automatic_miss":false}}'::jsonb FROM public.dealer_profiles WHERE tenant_id = '22222222-2222-4222-8222-222222222222'),
  'F4 a rooftop with no profile gets one holding only instant_vin, both switches explicit');
SELECT t.ok((SELECT j->'before' = 'null'::jsonb OR NOT (j ? 'before') OR j->'before' IS NULL FROM f4), 'F4 before is empty');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.instant_vin_admin_set_rooftop('44444444-4444-4444-8444-444444444444', NULL, true, false);
RESET ROLE;
SELECT t.ok((SELECT settings = '{"dealer_name":"Odd","instant_vin":{"enabled":false,"automatic_miss":true,"sister_apps":{"autofilm":false}}}'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '44444444-4444-4444-8444-444444444444'), 'F5 a non-object instant_vin is replaced by the D4 shape');
SELECT t.ok((SELECT details->'before' = '"on"'::jsonb FROM public.audit_log WHERE entity_id = '44444444-4444-4444-8444-444444444444'), 'F5 the old value is in the audit row');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,enabled}', '"true"') WHERE tenant_id = '44444444-4444-4444-8444-444444444444';
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.instant_vin_admin_set_rooftop('44444444-4444-4444-8444-444444444444', NULL, NULL, true);
RESET ROLE;
SELECT t.ok((SELECT settings->'instant_vin'->'enabled' = 'false'::jsonb FROM public.dealer_profiles WHERE tenant_id = '44444444-4444-4444-8444-444444444444'),
  'F6 a string "true" the edge would not honour is written as false');
CREATE TEMP TABLE before_count AS SELECT count(*) AS n FROM public.audit_log;
CREATE TEMP TABLE pv AS SELECT policy_version FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE f7 AS SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', false, true, true) AS j;
RESET ROLE;
SELECT t.ok((SELECT j->>'changed' = 'false' FROM f7) AND (SELECT count(*) FROM public.audit_log) = (SELECT n FROM before_count), 'F7 setting the same values changes nothing and is not audited');
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', true, NULL, NULL);
RESET ROLE;
SELECT t.ok((SELECT dp.policy_version = pv.policy_version + 1 FROM public.dealer_profiles dp, pv WHERE dp.tenant_id = '11111111-1111-4111-8111-111111111111'),
  'F8 side effect, recorded: a rooftop change bumps dealer_profiles.policy_version like any settings write');
SELECT t.ok((SELECT count(*) = 6 FROM public.audit_log WHERE action = 'instant_vin_rooftop_changed'), 'F9 six rooftop changes, six audit rows');

-- G the overview reads the rooftop switches back exactly as the edge would.
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
CREATE TEMP TABLE ov2 AS SELECT public.instant_vin_admin_overview() AS j;
RESET ROLE;
SELECT t.ok((SELECT r->>'enabled' = 'true' AND r->>'automatic_miss' = 'true' AND r->>'autofilm' = 'true'
             FROM ov2, jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Sample Rooftop North'), 'G1 North reads enabled, automatic miss and AutoFilm');
SELECT t.ok((SELECT r->>'settings_present' = 'true' AND r->>'enabled' = 'true' AND r->>'automatic_miss' = 'false'
             FROM ov2, jsonb_array_elements(j->'rooftops') r WHERE r->>'name' = 'Sample Rooftop South'), 'G1 South reads enabled without automatic miss');
SELECT t.ok((SELECT j->'authorization'->>'product_autofilm' = 'false' AND j->'authorization'->>'enabled' = 'false' FROM ov2), 'G2 the overview reflects the updates');

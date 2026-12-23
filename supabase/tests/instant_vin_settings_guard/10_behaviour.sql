-- Behaviour of the PROPOSED Instant VIN settings guard (20261223090200).
-- Before the guard: the production merge_dealer_settings, from the rollback.
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql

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
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'owner@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'manager@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'staff@example.com'),
  ('cccccccc-0000-4000-8000-000000000001', 'other.owner@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.tenants (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Pilot Rooftop', 'pilot'),
  ('22222222-2222-4222-8222-222222222222', 'Other Rooftop', 'other');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner', now()),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000002', 'manager', now()),
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000003', 'staff', now()),
  ('22222222-2222-4222-8222-222222222222', 'cccccccc-0000-4000-8000-000000000001', 'owner', now());
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Pilot","instant_vin":{"enabled":false}}');

-- The gap as it stands in production: a rooftop manager binds AutoFilm to their own rooftop.
SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000002');
SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true}}}');
RESET ROLE;
SELECT t.ok((SELECT settings->'instant_vin'->'sister_apps'->>'autofilm' FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111') = 'true',
  'before the guard: a rooftop manager can bind AutoFilm and enable Instant VIN through merge_dealer_settings');
SELECT t.ok((SELECT count(*) FROM public.audit_log WHERE action = 'instant_vin_policy_changed') = 0, 'before the guard: that change leaves no audit row');
UPDATE public.dealer_profiles SET settings = '{"dealer_name":"Pilot","instant_vin":{"enabled":false}}' WHERE tenant_id = '11111111-1111-4111-8111-111111111111';

\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
-- Applying it twice must be harmless.
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql

SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000002');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true,"sister_apps":{"autofilm":true}}}')$$, 'instant_vin', 'a rooftop manager cannot change instant_vin');
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true}}')$$, 'instant_vin', 'a rooftop owner cannot change instant_vin');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Renamed","instant_vin":{"enabled":true}}')$$, 'instant_vin', 'instant_vin mixed with an ordinary key is refused as a whole');
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000003');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true}}')$$, 'instant_vin', 'staff cannot change instant_vin');
SELECT t.as_user('cccccccc-0000-4000-8000-000000000001');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true}}')$$, 'not authorized', 'an owner of another rooftop is refused');
SELECT t.as_user(NULL);
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true}}')$$, 'not authorized', 'no session is refused');
RESET ROLE;
SELECT t.ok((SELECT settings FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111') = '{"dealer_name":"Pilot","instant_vin":{"enabled":false}}',
  'every refusal left the settings untouched');

-- Ordinary settings still work for the roles that held them.
SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000002');
SELECT t.ok(public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Pilot Motors"}'), 'a manager still saves an ordinary settings key');
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.ok(public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"doc_fee_amount":499}'), 'an owner still saves a pricing key');
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000003');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Staff rename"}')$$, 'not_authorized_for_settings_keys', 'staff are still refused ordinary settings keys');
SELECT t.ok(public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"label_defaults":{"size":"4x6"}}'), 'staff still save a member preference');

-- A platform admin changes instant_vin, and the change is audited.
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.ok(public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true}}}'), 'a platform admin changes instant_vin');
RESET ROLE;
SELECT t.ok((SELECT settings->'instant_vin' FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111') = '{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true}}',
  'the admin change is stored');
SELECT t.ok((SELECT settings->>'dealer_name' FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111') = 'Pilot Motors', 'other keys are kept');
SELECT t.ok((SELECT count(*) FROM public.audit_log WHERE action = 'instant_vin_policy_changed' AND entity_id = '11111111-1111-4111-8111-111111111111'
  AND user_id = 'aaaaaaaa-0000-4000-8000-000000000001'
  AND details->'prev'->'instant_vin' = '{"enabled":false}'
  AND details->'next'->'instant_vin'->'sister_apps'->>'autofilm' = 'true') = 1, 'the admin change leaves one audit row with the values before and after');

-- Grants on the 0093 objects.
SELECT t.ok(NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'UPDATE')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'DELETE')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'TRUNCATE')
  AND has_table_privilege('service_role', 'public.instant_vin_pulls', 'SELECT'), 'service_role reads the pull ledger but cannot change or erase it');
SELECT t.ok(NOT has_table_privilege('service_role', 'public.instant_vin_authorization', 'DELETE')
  AND NOT has_table_privilege('service_role', 'public.instant_vin_authorization', 'TRUNCATE')
  AND has_table_privilege('service_role', 'public.instant_vin_authorization', 'UPDATE'), 'service_role cannot delete the authorization row and can still update it');
SELECT t.ok(NOT has_sequence_privilege('anon', 'public.instant_vin_pulls_id_seq', 'USAGE')
  AND NOT has_sequence_privilege('authenticated', 'public.instant_vin_pulls_id_seq', 'UPDATE'), 'anon and authenticated lose the pulls sequence');
SELECT t.ok(NOT has_function_privilege('anon', 'public.merge_dealer_settings(uuid, jsonb)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.merge_dealer_settings(uuid, jsonb)', 'EXECUTE'), 'merge_dealer_settings stays callable by authenticated only');

-- A v1 pull still records through its SECURITY DEFINER RPC with the narrower grants.
SET ROLE service_role;
SELECT t.ok((SELECT authorized FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')) IS NOT NULL, 'the v1 pull RPC still runs as service_role');
RESET ROLE;

-- Rollback restores the production definition byte for byte and the grants.
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql
SELECT t.ok(md5(pg_get_functiondef('public.merge_dealer_settings(uuid,jsonb)'::regprocedure)) = 'd10f008ed8da583f91d4d2b519e7b708',
  'rollback restores merge_dealer_settings exactly as production has it (md5 of pg_get_functiondef)');
SELECT t.ok(has_table_privilege('service_role', 'public.instant_vin_pulls', 'DELETE') AND has_sequence_privilege('authenticated', 'public.instant_vin_pulls_id_seq', 'USAGE'), 'rollback restores the 0093 grants');
SELECT t.ok((SELECT count(*) FROM public.audit_log WHERE action = 'instant_vin_policy_changed') = 1, 'rollback keeps the audit rows');

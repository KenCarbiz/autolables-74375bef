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

-- The trigger closes every path around merge_dealer_settings.
CREATE FUNCTION t.iv(p_tenant uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT settings -> 'instant_vin' FROM public.dealer_profiles WHERE tenant_id = p_tenant $$;
CREATE FUNCTION t.n(p_action text) RETURNS integer LANGUAGE sql AS $$ SELECT count(*)::integer FROM public.audit_log WHERE action = p_action $$;
-- SEC-06: google-reviews and lead-alert read settings, call out, then write the whole object back as the service role.
SELECT settings AS stale FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111' \gset
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":false,"automatic_miss":false,"sister_apps":{"autofilm":false}}}');
SELECT t.as_user(NULL);
RESET ROLE;
SET ROLE service_role;
UPDATE public.dealer_profiles SET settings = :'stale'::jsonb || '{"google_reviews":{"rating":4.8}}' WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
RESET ROLE;
SELECT t.ok(t.iv('11111111-1111-4111-8111-111111111111') = '{"enabled":false,"automatic_miss":false,"sister_apps":{"autofilm":false}}'
            AND (SELECT settings -> 'google_reviews' ->> 'rating' = '4.8' FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111'),
  'SEC-06 a stale whole-settings write by the service role keeps the revoked binding off and still saves its own key');
SELECT t.ok((SELECT count(*) = 1 FROM public.audit_log WHERE action = 'instant_vin_settings_change_refused'
              AND details -> 'refused' -> 'sister_apps' ->> 'autofilm' = 'true' AND details ->> 'db_role' = 'service_role'),
  'SEC-06 the refused value is recorded with the database role');
SET ROLE service_role;
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES ('22222222-2222-4222-8222-222222222222', '{"dealer_name":"Other","instant_vin":{"enabled":true}}');
RESET ROLE;
SELECT t.ok((SELECT settings = '{"dealer_name":"Other"}'::jsonb FROM public.dealer_profiles WHERE tenant_id = '22222222-2222-4222-8222-222222222222'),
  'a service-role insert cannot create a rooftop with instant_vin on');
-- SEC-03 and SQL-04: platform admins may still write, through admin_set_tenant_features or the table, and every change is audited.
SELECT t.n('instant_vin_settings_changed') AS changed_before \gset
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT public.admin_set_tenant_features('22222222-2222-4222-8222-222222222222', '{"instant_vin":{"enabled":true,"sister_apps":{"autofilm":true}}}');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,enabled}', 'false') WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
SELECT t.as_user(NULL);
RESET ROLE;
SELECT t.ok(t.iv('22222222-2222-4222-8222-222222222222') = '{"enabled":false,"sister_apps":{"autofilm":true}}', 'SEC-03 a platform admin still writes through admin_set_tenant_features and the table');
SELECT t.ok(t.n('instant_vin_settings_changed') = :changed_before + 2
            AND (SELECT bool_and(user_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND (details ->> 'platform_admin')::boolean)
                   FROM (SELECT * FROM public.audit_log WHERE action = 'instant_vin_settings_changed' ORDER BY created_at DESC, id DESC LIMIT 2) x)
            AND (SELECT details ->> 'before' IS NULL AND details -> 'after' ->> 'enabled' = 'true'
                   FROM public.audit_log WHERE action = 'instant_vin_settings_changed' ORDER BY created_at, id OFFSET :changed_before LIMIT 1),
  'SEC-03 / SQL-04 both admin writes left an audit row naming the admin, with before and after');
SELECT t.ok((SELECT count(*) = 0 FROM public.audit_log WHERE action = 'instant_vin_settings_changed' AND details ->> 'after' IS NULL AND details ->> 'before' IS NULL),
  'no empty audit rows');
UPDATE public.dealer_profiles SET settings = settings || '{"dealer_name":"Other Motors"}' WHERE tenant_id = '22222222-2222-4222-8222-222222222222';
SELECT t.ok(t.n('instant_vin_settings_changed') = :changed_before + 2, 'a write that leaves instant_vin alone is not audited as an instant_vin change');
SELECT t.ok((SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger WHERE tgrelid = 'public.dealer_profiles'::regclass AND NOT tgisinternal AND tgtype & 2 = 2)
            = ARRAY['dealer_profiles_00_instant_vin_guard', 'dealer_profiles_bump_policy_version', 'update_dealer_profiles_updated_at'],
  'the guard runs first among the BEFORE triggers (name order), so the policy version sees the stored settings');
SELECT t.ok((SELECT policy_version FROM public.dealer_profiles WHERE tenant_id = '11111111-1111-4111-8111-111111111111') > 1, 'policy_version still moves on real changes');

-- Stores: settings.instant_vin.stores is inside the guarded key. Without the
-- Super Admin functions (and their write-mark table) nothing is sanctioned, so
-- naming instant_vin_admin_set_store in the session does not open the key.
SELECT t.iv('11111111-1111-4111-8111-111111111111') AS iv_before \gset
SET ROLE service_role;
SELECT set_config('instant_vin.admin_rpc', 'instant_vin_admin_set_store', false) IS NOT NULL;
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '["d1111111-0000-4000-8000-000000000001"]') WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
SELECT set_config('instant_vin.admin_rpc', 'instant_vin_admin_set_rooftop', false) IS NOT NULL;
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '["d1111111-0000-4000-8000-000000000002"]') WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
SELECT set_config('instant_vin.admin_rpc', '', false) IS NOT NULL;
RESET ROLE;
SELECT t.ok(t.iv('11111111-1111-4111-8111-111111111111') = :'iv_before'::jsonb, 'a service-role write of the stores list is kept as it was, whatever function the session names');
SELECT t.ok(NOT public.instant_vin_settings_sanctioned(), 'nothing is sanctioned without the write-mark table');
SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"stores":["d1111111-0000-4000-8000-000000000001"]}}')$$, 'instant_vin', 'a rooftop owner cannot write the stores list');
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '["d1111111-0000-4000-8000-000000000001"]') WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
SELECT t.as_user(NULL);
RESET ROLE;
SELECT t.ok(t.iv('11111111-1111-4111-8111-111111111111') -> 'stores' = '["d1111111-0000-4000-8000-000000000001"]'::jsonb
            AND (SELECT details -> 'after' -> 'stores' ->> 0 = 'd1111111-0000-4000-8000-000000000001' FROM public.audit_log
                  WHERE action = 'instant_vin_settings_changed' ORDER BY created_at DESC, id DESC LIMIT 1),
  'a platform admin writes the stores list, and the change is audited');

-- SEC-10, SQL-09 and SQL-02.
SELECT t.ok((SELECT bool_and(has_table_privilege('sandbox_exec', tbl, 'SELECT') AND has_table_privilege('sandbox_exec', tbl, 'INSERT')
                             AND NOT has_table_privilege('sandbox_exec', tbl, 'UPDATE') AND NOT has_table_privilege('sandbox_exec', tbl, 'DELETE'))
             FROM (VALUES ('public.instant_vin_pulls'), ('public.instant_vin_authorization')) a(tbl)),
  'SEC-10 Lovable''s reserved read role is left as production has it on the 0093 tables (it refuses migrations that change it)');
SELECT t.ok(NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'INSERT'), 'service_role cannot forge a pull row; only the SECURITY DEFINER functions write');
SELECT CASE WHEN current_setting('server_version_num')::int >= 170000
            THEN (SELECT CASE WHEN NOT has_table_privilege('service_role', 'public.instant_vin_pulls', 'MAINTAIN') THEN 'PASS SQL-09 MAINTAIN revoked from service_role'
                              ELSE 'FAIL SQL-09 service_role keeps MAINTAIN' END)
            ELSE 'NOTE SQL-09 PostgreSQL ' || current_setting('server_version') || ' has no MAINTAIN privilege; the revoke runs only on 17 and later' END;
SELECT t.ok((SELECT confdeltype = 'r' FROM pg_constraint WHERE conrelid = 'public.instant_vin_pulls'::regclass AND contype = 'f'), 'SQL-02 instant_vin_pulls references tenants ON DELETE RESTRICT');
SELECT t.ok((SELECT count(*) > 0 FROM public.instant_vin_pulls WHERE tenant_id = '11111111-1111-4111-8111-111111111111'), 'SQL-02 the pilot rooftop has spend');
SELECT t.refused($$DELETE FROM public.tenants WHERE id = '11111111-1111-4111-8111-111111111111'$$, 'violates foreign key constraint', 'SQL-02 deleting a rooftop with spend is refused');

-- Rollback restores the production definition byte for byte and the grants.
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql
SELECT t.ok(md5(pg_get_functiondef('public.merge_dealer_settings(uuid,jsonb)'::regprocedure)) = 'd10f008ed8da583f91d4d2b519e7b708',
  'rollback restores merge_dealer_settings exactly as production has it (md5 of pg_get_functiondef)');
SELECT t.ok(md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure)) = 'd7839ed482951fcd89722658987b0368',
  'instant_vin_authorize_pull is untouched (md5 of pg_get_functiondef)');
SELECT t.ok(has_table_privilege('service_role', 'public.instant_vin_pulls', 'DELETE') AND has_sequence_privilege('authenticated', 'public.instant_vin_pulls_id_seq', 'USAGE'), 'rollback restores the 0093 grants');
SELECT t.ok((SELECT count(*) = 0 FROM (
               (SELECT * FROM baseline.acl EXCEPT SELECT * FROM baseline.now_acl) UNION ALL (SELECT * FROM baseline.now_acl EXCEPT SELECT * FROM baseline.acl)) d),
  'rollback restores every privilege on the 0093 tables, the pulls sequence, dealer_profiles, v1 and merge_dealer_settings, compared as aclexplode sets');
SELECT t.ok((SELECT count(*) = 0 FROM (
               (SELECT * FROM baseline.shape EXCEPT SELECT * FROM baseline.now_shape) UNION ALL (SELECT * FROM baseline.now_shape EXCEPT SELECT * FROM baseline.shape)) d),
  'rollback restores the CASCADE foreign key and removes both dealer_profiles triggers');
SELECT t.ok((SELECT count(*) FROM public.audit_log WHERE action = 'instant_vin_policy_changed') = 2 AND t.n('instant_vin_settings_changed') > 0, 'rollback keeps the audit rows');

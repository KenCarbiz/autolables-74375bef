-- The settings guard after the follow-up (20261223100000): finding SQL2-01.
-- The guard kept settings.instant_vin as it was and said nothing, so a data
-- migration that wrote the store list reported success. It now raises a
-- WARNING; nothing else about it changes. Apply order: 0093 ->
-- instant_vin_decode_claims -> 20261223090100 -> 20261223090200 ->
-- 20261223100000, each twice, then the full rollback in reverse and a re-apply.
-- Runs after ../instant_vin_admin_controls/00_stub.sql on a throwaway database.
-- A WARNING cannot be read back in SQL: each statement under test sits between
-- two MARK notices, and run.sh counts the warnings psql printed between them.

-- Seeded before the files, the way production held it: Instant VIN on, no store list.
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'platform.admin@example.com'),
  ('bbbbbbbb-0000-4000-8000-000000000001', 'owner@example.com');
INSERT INTO public.user_roles (user_id, role) VALUES ('aaaaaaaa-0000-4000-8000-000000000001', 'admin');
INSERT INTO public.tenants (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Pilot Group', 'pilot-group'),
  ('22222222-2222-4222-8222-222222222222', 'Other Rooftop', 'other');
INSERT INTO public.dealer_stores (id, tenant_id, display_name) VALUES
  ('d1111111-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'Pilot Store'),
  ('d1111111-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'Second Store');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('11111111-1111-4111-8111-111111111111', 'bbbbbbbb-0000-4000-8000-000000000001', 'owner', now());
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('11111111-1111-4111-8111-111111111111', '{"dealer_name":"Pilot","instant_vin":{"enabled":true,"automatic_miss":true}}');

\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../instant_vin_admin_controls/05_fingerprint.sql
SELECT fingerprint.take('applied') > 0;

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
CREATE FUNCTION t.iv(p_tenant uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT settings -> 'instant_vin' FROM public.dealer_profiles WHERE tenant_id = p_tenant $$;
CREATE FUNCTION t.n(p_action text) RETURNS integer LANGUAGE sql AS $$ SELECT count(*)::integer FROM public.audit_log WHERE action = p_action $$;
-- The statement under test follows t.mark; t.expect says how many warnings it
-- must have raised for which tenant, and what that shows.
CREATE FUNCTION t.mark(p_id text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE NOTICE 'MARK % BEGIN', p_id; END $$;
CREATE FUNCTION t.expect(p_id text, p_warnings integer, p_tenant uuid, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN RAISE NOTICE 'MARK % END expect=% tenant=% :: %', p_id, p_warnings, p_tenant, p_label; END $$;
-- A whole-settings writer that runs as its owner, called by a dealer.
CREATE FUNCTION t.definer_writer(p_tenant uuid, p_patch jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER AS $$
  UPDATE public.dealer_profiles SET settings = settings || p_patch WHERE tenant_id = p_tenant $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;
\set P '''11111111-1111-4111-8111-111111111111'''
\set Q '''22222222-2222-4222-8222-222222222222'''
\set LIST '''["d1111111-0000-4000-8000-000000000001"]'''

-- ── Before the follow-up: the finding ───────────────────────────────────
-- The rollout write of the store list, as a data migration runs it: the
-- migration owner, no JWT.
SELECT t.as_user(NULL);
SELECT t.mark('W0');
WITH u AS (UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', :LIST, true) WHERE tenant_id = :P RETURNING 1)
SELECT count(*) AS rows_before FROM u \gset
SELECT t.expect('W0', 0, :P, 'SQL2-01 before: the store-list write by the migration owner raises no warning (finding reproduced)');
SELECT t.ok(:rows_before = 1 AND t.iv(:P) = '{"enabled":true,"automatic_miss":true}'::jsonb AND t.n('instant_vin_settings_change_refused') = 1,
  'SQL2-01 before: that write reports one row updated, the list stays absent, and one audit row is the only trace');
SELECT details AS refusal_before FROM public.audit_log WHERE action = 'instant_vin_settings_change_refused' ORDER BY created_at DESC, id DESC LIMIT 1 \gset

-- ── The follow-up, twice ────────────────────────────────────────────────
\ir ../../proposed/20261223100000_instant_vin_followup.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT fingerprint.take('followup') > 0;
SELECT t.ok(md5(pg_get_functiondef('public.dealer_profiles_instant_vin_guard()'::regprocedure)) <> fingerprint.md5_of('applied', 'dealer_profiles_instant_vin_guard()')
            AND fingerprint.md5_of('applied', 'dealer_profiles_instant_vin_guard()') = 'cf773821d68edb2432ab0a7973b90c80'
            AND md5(pg_get_functiondef('public.merge_dealer_settings(uuid,jsonb)'::regprocedure)) <> fingerprint.md5_of('applied', 'merge_dealer_settings(uuid,jsonb)')
            AND fingerprint.md5_of('applied', 'merge_dealer_settings(uuid,jsonb)') = '6a11bb8aa67545e8366febe77abe7528'
            AND md5(pg_get_functiondef('public.dealer_profiles_instant_vin_audit()'::regprocedure)) = fingerprint.md5_of('applied', 'dealer_profiles_instant_vin_audit()')
            AND md5(pg_get_functiondef('public.instant_vin_settings_sanctioned()'::regprocedure)) = fingerprint.md5_of('applied', 'instant_vin_settings_sanctioned()'),
  'of the settings guard''s functions the follow-up redefines the guard trigger function and merge_dealer_settings; the audit trigger and the sanction check keep their definitions');
SELECT t.ok((SELECT array_agg(tgname::text ORDER BY tgname) FROM pg_trigger WHERE tgrelid = 'public.dealer_profiles'::regclass AND NOT tgisinternal)
            = ARRAY['dealer_profiles_00_instant_vin_guard', 'dealer_profiles_bump_policy_version', 'dealer_profiles_instant_vin_audit', 'update_dealer_profiles_updated_at']
            AND (SELECT bool_and(NOT has_function_privilege(r, 'public.dealer_profiles_instant_vin_guard()', 'EXECUTE'))
                   FROM (VALUES ('anon'), ('authenticated'), ('service_role')) a(r)),
  'the triggers on dealer_profiles are the same four, and the guard function is still executable by no API role');

-- ── After: the guard says so, and does exactly what it did ──────────────
SELECT t.mark('W1');
WITH u AS (UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', :LIST, true) WHERE tenant_id = :P RETURNING 1)
SELECT count(*) AS rows_after FROM u \gset
SELECT t.expect('W1', 1, :P, 'SQL2-01 after: the same store-list write by the migration owner raises the warning, naming the tenant and the way to change it');
SELECT t.ok(:rows_after = 1 AND t.iv(:P) = '{"enabled":true,"automatic_miss":true}'::jsonb AND t.n('instant_vin_settings_change_refused') = 2,
  'SQL2-01 after: the write still reports one row updated, the list still stays absent, and the refusal is still audited');
SELECT t.ok((SELECT details = :'refusal_before'::jsonb AND details = jsonb_build_object('kept', '{"enabled":true,"automatic_miss":true}'::jsonb,
                      'refused', '{"enabled":true,"automatic_miss":true,"stores":["d1111111-0000-4000-8000-000000000001"]}'::jsonb, 'op', 'UPDATE', 'db_role', session_user::text)
               FROM public.audit_log WHERE action = 'instant_vin_settings_change_refused' ORDER BY created_at DESC, id DESC LIMIT 1),
  'SQL2-01 after: the audit row is the one the applied guard wrote: kept, refused, op and database role');

-- A stale whole-settings write by the service role (google-reviews, lead-alert).
SET ROLE service_role;
SELECT t.mark('W2');
UPDATE public.dealer_profiles SET settings = '{"dealer_name":"Pilot","instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true}},"google_reviews":{"rating":4.8}}' WHERE tenant_id = :P;
SELECT t.expect('W2', 1, :P, 'a stale whole-settings write by the service role is warned about');
RESET ROLE;
SELECT t.ok(t.iv(:P) = '{"enabled":true,"automatic_miss":true}'::jsonb
            AND (SELECT settings -> 'google_reviews' ->> 'rating' = '4.8' FROM public.dealer_profiles WHERE tenant_id = :P)
            AND (SELECT details ->> 'db_role' = 'service_role' AND details -> 'refused' -> 'sister_apps' ->> 'autofilm' = 'true'
                   FROM public.audit_log WHERE action = 'instant_vin_settings_change_refused' ORDER BY created_at DESC, id DESC LIMIT 1),
  'and still keeps instant_vin, saves its own key and records the refused value with the database role');
-- Removing the key, and creating a profile with it.
SET ROLE service_role;
SELECT t.mark('W3');
UPDATE public.dealer_profiles SET settings = settings - 'instant_vin' WHERE tenant_id = :P;
SELECT t.expect('W3', 1, :P, 'removing instant_vin is warned about');
SELECT t.mark('W4');
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES (:Q, '{"dealer_name":"Other","instant_vin":{"enabled":true}}');
SELECT t.expect('W4', 1, :Q, 'a new profile created with instant_vin on is warned about, for its own tenant');
RESET ROLE;
SELECT t.ok(t.iv(:P) = '{"enabled":true,"automatic_miss":true}'::jsonb
            AND (SELECT settings = '{"dealer_name":"Other"}'::jsonb FROM public.dealer_profiles WHERE tenant_id = :Q)
            AND (SELECT details ->> 'op' = 'INSERT' AND details ->> 'kept' IS NULL FROM public.audit_log
                  WHERE action = 'instant_vin_settings_change_refused' AND entity_id = '22222222-2222-4222-8222-222222222222'),
  'and the key is still put back on the update and still left out of the insert');
-- A dealer through a SECURITY DEFINER writer.
SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.mark('W5');
SELECT t.definer_writer(:P, '{"instant_vin":{"enabled":true,"stores":["d1111111-0000-4000-8000-000000000002"]},"brand":{"color":"#123"}}');
SELECT t.expect('W5', 1, :P, 'a dealer writing through a definer function is warned about');
SELECT t.mark('W6');
SELECT t.refused($$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"stores":["d1111111-0000-4000-8000-000000000002"]}}')$$,
  'not_authorized_for_policy_keys', 'a dealer naming instant_vin in merge_dealer_settings is still refused outright with 42501');
SELECT t.expect('W6', 0, :P, 'that refusal is an error, not a warning');
SELECT t.as_user(NULL);
RESET ROLE;
SELECT t.ok(t.iv(:P) = '{"enabled":true,"automatic_miss":true}'::jsonb
            AND (SELECT settings -> 'brand' ->> 'color' = '#123' FROM public.dealer_profiles WHERE tenant_id = :P)
            AND (SELECT user_id = 'bbbbbbbb-0000-4000-8000-000000000001' FROM public.audit_log
                  WHERE action = 'instant_vin_settings_change_refused' ORDER BY created_at DESC, id DESC LIMIT 1),
  'the definer writer''s own key is saved, instant_vin is kept, and the refusal names the dealer');

-- No warning where nothing is refused.
SELECT t.n('instant_vin_settings_change_refused') AS refused_so_far \gset
SET ROLE service_role;
SELECT t.mark('W7');
UPDATE public.dealer_profiles SET settings = settings || '{"lead_alert":{"last_run":"2026-12-23"}}' WHERE tenant_id = :P;
SELECT t.expect('W7', 0, :P, 'a write that leaves instant_vin alone raises no warning');
RESET ROLE;
SET ROLE authenticated;
SELECT t.as_user('aaaaaaaa-0000-4000-8000-000000000001');
SELECT t.mark('W8');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,automatic_miss}', 'false') WHERE tenant_id = :P;
SELECT t.expect('W8', 0, :P, 'a platform admin writing the table raises no warning');
SELECT t.mark('W9');
SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"enabled":true,"automatic_miss":true}}');
SELECT t.expect('W9', 0, :P, 'a platform admin through merge_dealer_settings raises no warning');
SELECT t.mark('W10');
SELECT public.instant_vin_admin_set_rooftop('11111111-1111-4111-8111-111111111111', '{"enabled":true,"monthly_cap":100,"daily_cap":20,"reason":"pilot start, owner approved"}') ->> 'changed';
SELECT t.expect('W10', 0, :P, 'instant_vin_admin_set_rooftop raises no warning');
SELECT t.mark('W11');
SELECT public.instant_vin_admin_set_store('11111111-1111-4111-8111-111111111111', 'd1111111-0000-4000-8000-000000000001', true, 0, 0, false, 'pilot store, owner approved') ->> 'changed';
SELECT t.expect('W11', 0, :P, 'instant_vin_admin_set_store raises no warning');
SELECT t.as_user(NULL);
RESET ROLE;
SELECT t.ok(t.n('instant_vin_settings_change_refused') = :refused_so_far
            AND t.iv(:P) = '{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":false},"stores":["d1111111-0000-4000-8000-000000000001"]}'::jsonb,
  'none of those five writes was refused, and the store list is now what the console wrote');

-- ── Rollback of the follow-up alone: the applied guard, silent again ────
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.ok(fingerprint.diff('applied') IS NULL,
  'the follow-up rollback (run twice) restores every definition, privilege and trigger of the three applied files (' || COALESCE(fingerprint.diff('applied'), 'no difference') || ')');
SELECT t.mark('W12');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '[]', true) WHERE tenant_id = :P;
SELECT t.expect('W12', 0, :P, 'with the follow-up rolled back the guard keeps the value silently again');
SELECT t.ok(t.iv(:P) -> 'stores' = :LIST::jsonb AND t.n('instant_vin_settings_change_refused') = :refused_so_far + 1,
  'and still keeps it and audits the refusal');

-- ── The full rollback in reverse, then everything again ─────────────────
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.rollback.sql
\ir ../../proposed/instant_vin_decode_claims.rollback.sql
SELECT t.ok((SELECT count(*) = 0 FROM (
               (SELECT * FROM baseline.acl EXCEPT SELECT * FROM baseline.now_acl) UNION ALL (SELECT * FROM baseline.now_acl EXCEPT SELECT * FROM baseline.acl)) d)
            AND (SELECT count(*) = 0 FROM (
               (SELECT * FROM baseline.shape EXCEPT SELECT * FROM baseline.now_shape) UNION ALL (SELECT * FROM baseline.now_shape EXCEPT SELECT * FROM baseline.shape)) d),
  'the four rollbacks in reverse order land on production: privileges, the pulls foreign key, the dealer_profiles triggers and both function fingerprints');
SELECT t.ok((SELECT count(*) = 0 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
               AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%') AND p.proname <> 'instant_vin_authorize_pull'),
  'no Instant VIN function but v1 is left');
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT t.ok(fingerprint.diff('followup') IS NULL,
  'the four files re-applied on the data left behind give the same definitions and privileges (' || COALESCE(fingerprint.diff('followup'), 'no difference') || ')');
SELECT t.mark('W13');
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '[]', true) WHERE tenant_id = :P;
SELECT t.expect('W13', 1, :P, 'and the guard warns again');
SELECT t.ok(t.iv(:P) -> 'stores' = :LIST::jsonb, 'with the store list the console wrote still in force');

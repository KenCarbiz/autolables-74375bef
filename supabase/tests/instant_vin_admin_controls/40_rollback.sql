-- Full rollback of the PROPOSED Instant VIN files in reverse order
-- (20261223100000, 20261223090200, 20261223090100, instant_vin_decode_claims),
-- checked against the production fingerprint 00_stub.sql recorded before any of
-- them, then an idempotent re-apply on the data left behind and a second
-- rollback, that one with the follow-up's rollback run last instead of first.
-- Runs after 10_behaviour.sql on the same database (it uses schema t).

CREATE FUNCTION t.matches_baseline(p_label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_acl text; v_shape text;
BEGIN
  SELECT string_agg(format('%s %s %s %s', side, obj, grantee, priv), '; ') INTO v_acl FROM (
    (SELECT 'missing' AS side, * FROM baseline.acl EXCEPT SELECT 'missing', * FROM baseline.now_acl)
    UNION ALL
    (SELECT 'extra', * FROM baseline.now_acl EXCEPT SELECT 'extra', * FROM baseline.acl)) d;
  SELECT string_agg(format('%s %s %s', side, kind, item), '; ') INTO v_shape FROM (
    (SELECT 'missing' AS side, * FROM baseline.shape EXCEPT SELECT 'missing', * FROM baseline.now_shape)
    UNION ALL
    (SELECT 'extra', * FROM baseline.now_shape EXCEPT SELECT 'extra', * FROM baseline.shape)) d;
  PERFORM t.ok(v_acl IS NULL, format('%s: privileges on the 0093 tables, the pulls sequence, dealer_profiles, v1 and merge_dealer_settings equal production (%s)', p_label, COALESCE(v_acl, 'no difference')));
  PERFORM t.ok(v_shape IS NULL, format('%s: the pulls foreign key, the dealer_profiles and authorization triggers equal production (%s)', p_label, COALESCE(v_shape, 'no difference')));
  PERFORM t.ok(md5(pg_get_functiondef('public.merge_dealer_settings(uuid,jsonb)'::regprocedure)) = 'd10f008ed8da583f91d4d2b519e7b708',
               p_label || ': merge_dealer_settings md5 d10f008ed8da583f91d4d2b519e7b708');
  PERFORM t.ok(md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure)) = 'd7839ed482951fcd89722658987b0368',
               p_label || ': instant_vin_authorize_pull md5 d7839ed482951fcd89722658987b0368');
  PERFORM t.ok((SELECT count(*) = 0 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
                  AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%')
                  AND p.proname <> 'instant_vin_authorize_pull'),
               p_label || ': no proposed function is left');
  PERFORM t.ok(to_regclass('public.instant_vin_admin_write_marks') IS NULL, p_label || ': the write-mark table is gone');
END $$;

-- An emergency stop engaged through the console before the rollback.
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"emergency_stop":true,"emergency_note":"stop before rolling back"}') ->> 'ok';
RESET ROLE;
SELECT count(*) AS claims_before FROM public.instant_vin_claims \gset
SELECT count(*) AS store_rows_before FROM public.instant_vin_store_authorization \gset
SELECT count(*) AS store_claims_before FROM public.instant_vin_claims WHERE store_id IS NOT NULL \gset
SELECT count(*) AS audit_before FROM public.audit_log \gset

SELECT t.ok(fingerprint.diff('followup') IS NULL,
  'RB0 every test above ran on the follow-up as applied (' || COALESCE(fingerprint.diff('followup'), 'no difference') || ')');
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.ok(fingerprint.diff('applied') IS NULL,
  'RB0 the follow-up rollback alone restores every definition, privilege and trigger of the three applied files (' || COALESCE(fingerprint.diff('applied'), 'no difference') || ')');
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.rollback.sql
\ir ../../proposed/instant_vin_decode_claims.rollback.sql
SELECT t.matches_baseline('RB1 after the full rollback');
SET ROLE service_role;
SELECT t.ok((SELECT reason = 'not_authorized' FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', t.vin(906), 'member')),
  'RB1 service_role calls the v1 gate again, which the edge falls back to once the ledger is gone');
RESET ROLE;
SELECT t.ok((SELECT reason = 'not_authorized' FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', t.vin(900), 'member')),
  'RB1 the engaged stop still holds for v1 after the rollback (enabled stays false)');
SELECT t.ok((SELECT count(*) = :claims_before FROM public.instant_vin_claims) AND (SELECT count(*) >= :audit_before FROM public.audit_log)
            AND to_regclass('public.instant_vin_pull_approvals') IS NOT NULL AND to_regclass('public.instant_vin_tenant_authorization') IS NOT NULL
            AND to_regclass('public.instant_vin_request_metrics') IS NOT NULL AND to_regclass('public.instant_vin_authorization_audit') IS NOT NULL,
  'RB1 the paid-call records are kept: claims, approvals, rooftop rows, metrics, both audit trails');
SELECT t.ok((SELECT count(*) = :store_rows_before FROM public.instant_vin_store_authorization)
            AND (SELECT count(*) = :store_claims_before FROM public.instant_vin_claims WHERE store_id IS NOT NULL)
            AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.instant_vin_store_authorization'::regclass AND NOT tgisinternal),
  'RB1 the store rows and every claim''s store are kept; no trigger is left on the store table');
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = '["a7000000-0000-4000-8000-000000000001"]'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777'),
  'RB1 the stores list a Super Admin wrote stays in force for the edge');
SELECT 'NOTE RB1 kept on instant_vin_authorization (nothing reads them once the functions are gone): '
       || string_agg(column_name, ', ' ORDER BY ordinal_position)
  FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'instant_vin_authorization'
   AND column_name NOT IN ('id', 'enabled', 'monthly_pull_cap', 'per_tenant_monthly_cap', 'note', 'updated_at');
-- With the guard gone, a service-role whole-settings write reaches instant_vin again, as in production today.
SELECT t.as_user(NULL);
SET ROLE service_role;
UPDATE public.dealer_profiles SET settings = settings || '{"instant_vin":{"enabled":false}}' WHERE tenant_id = '55555555-5555-4555-8555-555555555555';
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' = '{"enabled":false}'::jsonb FROM public.dealer_profiles WHERE tenant_id = '55555555-5555-4555-8555-555555555555'),
  'RB1 production behaviour is back: nothing guards settings.instant_vin');

-- Re-apply on the data the rollback kept, twice each, in the documented order.
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/instant_vin_decode_claims.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
\ir ../../proposed/20261223090200_instant_vin_settings_guard.sql
SELECT t.ok(fingerprint.diff('applied') IS NULL,
  'RA1 the three files re-applied give the definitions and privileges they gave the first time (' || COALESCE(fingerprint.diff('applied'), 'no difference') || ')');
\ir ../../proposed/20261223100000_instant_vin_followup.sql
\ir ../../proposed/20261223100000_instant_vin_followup.sql
SELECT t.ok(fingerprint.diff('followup') IS NULL,
  'RA1 and the follow-up re-applied lands on the same state as the first time (' || COALESCE(fingerprint.diff('followup'), 'no difference') || ')');
SELECT t.ok((SELECT count(*) = :claims_before FROM public.instant_vin_claims), 'RA1 re-apply keeps every claim');
SELECT t.ok((SELECT emergency_stop AND NOT enabled FROM public.instant_vin_authorization), 'RA1 the stop is still engaged after the re-apply');
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(901)) = 'emergency_stop', 'RA1 so claims are refused emergency_stop');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.upd('{"emergency_stop":false,"reason":"re-applied, release"}') ->> 'ok';
SELECT t.upd('{"enabled":true,"reason":"re-applied, reopen"}') ->> 'ok';
SELECT t.ok((SELECT (o -> 'spend' -> 'month' ->> 'total')::int >= 0 AND jsonb_typeof(o -> 'rooftops') = 'array' FROM (SELECT t.ov() AS o) x), 'RA1 the overview reads the kept data');
RESET ROLE;
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 100000, per_tenant_monthly_cap = 100000, daily_pull_cap = 100000;
UPDATE public.instant_vin_tenant_authorization SET monthly_cap = 100000, daily_cap = 100000 WHERE tenant_id = '11111111-1111-4111-8111-111111111111';
SELECT t.ok(t.claim('11111111-1111-4111-8111-111111111111', t.vin(902)) = 'authorized', 'RA1 claims are authorized again once released and reopened');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(903), 'a7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(904), 'a7000000-0000-4000-8000-000000000002') = 'store_not_enabled'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(905), NULL) = 'store_required',
  'RA1 the kept store rows are in force again after the re-apply');
SELECT t.ok(EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.instant_vin_store_authorization'::regclass AND tgname = 'instant_vin_store_authorization_bind'),
  'RA1 the store row tenant check is back');
SELECT t.as_user(NULL);
SET ROLE service_role;
UPDATE public.dealer_profiles SET settings = settings || '{"instant_vin":{"enabled":true,"sister_apps":{"autofilm":true}}}' WHERE tenant_id = '55555555-5555-4555-8555-555555555555';
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' = '{"enabled":false}'::jsonb FROM public.dealer_profiles WHERE tenant_id = '55555555-5555-4555-8555-555555555555'),
  'RA1 the guard is back: a service-role write cannot change instant_vin');

-- And a second rollback lands on production again, this time in the wrong
-- order: the three earlier files first, the follow-up's rollback last.
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql
\ir ../../proposed/20261223090100_instant_vin_admin_controls.rollback.sql
\ir ../../proposed/instant_vin_decode_claims.rollback.sql
\ir ../../proposed/instant_vin_decode_claims.rollback.sql
SELECT t.ok((SELECT string_agg(format('%s %s %s', d.obj, d.grantee, d.priv), '; ') FROM (SELECT * FROM baseline.acl EXCEPT SELECT * FROM baseline.now_acl) d)
            = 'instant_vin_authorize_pull(uuid,text,text) service_role EXECUTE'
            AND NOT EXISTS (SELECT * FROM baseline.now_acl EXCEPT SELECT * FROM baseline.acl)
            AND NOT has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'UPDATE'),
  'RB2 with the follow-up''s rollback skipped, the earlier rollbacks leave service_role without the v1 gate and without writes to the kept activation tables: the edge fails closed, it does not buy');
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.matches_baseline('RB2 after the second rollback (claims rollback run twice, the follow-up''s rollback last)');
SELECT t.ok(has_table_privilege('service_role', 'public.instant_vin_tenant_authorization', 'UPDATE')
            AND has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'INSERT'),
  'RB2 run last, the follow-up''s rollback still gives service_role its writes to the kept activation tables back, and creates no function again');
\ir ../../proposed/20261223100000_instant_vin_followup.rollback.sql
SELECT t.matches_baseline('RB3 the follow-up''s rollback run once more on production as it was');

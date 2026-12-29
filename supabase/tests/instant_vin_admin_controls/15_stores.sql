-- Store-level (rooftop) activation for the PROPOSED claim ledger and Super
-- Admin controls: instant_vin_store_authorization, the store checks inside
-- instant_vin_claim_decode, per-store caps and instant_vin_admin_set_store
-- with dealer_profiles.settings.instant_vin.stores. Runs after 10_behaviour.sql
-- on the same database (schema t, every proposal applied twice, the settings
-- guard on). Every line that does not print PASS raises.

CREATE FUNCTION t.sclaim(p_tenant uuid, p_vin text, p_store uuid, p_via text DEFAULT 'member', p_rid uuid DEFAULT NULL,
                         p_roof uuid DEFAULT NULL, p_confirm boolean DEFAULT false) RETURNS text LANGUAGE sql AS $$
  SELECT decision FROM public.instant_vin_claim_decode(p_tenant, p_vin, p_via, p_rid, NULL, p_roof, p_confirm, p_store) $$;
CREATE FUNCTION t.sreason(p_tenant uuid, p_vin text, p_store uuid, p_via text DEFAULT 'member', p_roof uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
  SELECT decision || '/' || reason FROM public.instant_vin_claim_decode(p_tenant, p_vin, p_via, NULL, NULL, p_roof, false, p_store) $$;
CREATE FUNCTION t.sclaim_id(p_tenant uuid, p_vin text, p_store uuid) RETURNS bigint LANGUAGE sql AS $$
  SELECT claim_id FROM public.instant_vin_claim_decode(p_tenant, p_vin, 'member', NULL, NULL, NULL, false, p_store) $$;
CREATE FUNCTION t.store(p_tenant uuid, p_store uuid, p_enabled boolean, p_monthly integer DEFAULT 0, p_daily integer DEFAULT 0,
                        p_autofilm boolean DEFAULT false, p_note text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT public.instant_vin_admin_set_store(p_tenant, p_store, p_enabled, p_monthly, p_daily, p_autofilm, p_note) $$;
CREATE FUNCTION t.group_row() RETURNS jsonb LANGUAGE sql AS $$ SELECT t.rooftop('77777777-7777-4777-8777-777777777777') $$;
CREATE FUNCTION t.store_entry(p_tenant uuid, p_store uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT s FROM jsonb_array_elements(t.rooftop(p_tenant) -> 'stores') s WHERE s ->> 'store_id' = p_store::text $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;

-- A dealer group shaped like the pilot's: one tenant, six active stores and a
-- closed one. Plus a one-store dealer, a dealer with no store, a dealer with no
-- profile row and a dealer whose instant_vin setting is not an object.
INSERT INTO public.tenants (id, name, slug) VALUES
  ('77777777-7777-4777-8777-777777777777', 'Sample Auto Group (six stores)', 'group-six'),
  ('88888888-8888-4888-8888-888888888888', 'Sample Single Store Motors', 'single-store'),
  ('99999999-9999-4999-8999-999999999999', 'Sample No Store Motors', 'no-store'),
  ('abababab-abab-4bab-8bab-abababababab', 'Sample No Profile Motors', 'no-profile'),
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', 'Sample String Setting Motors', 'string-setting');
INSERT INTO public.dealer_stores (id, tenant_id, display_name, status) VALUES
  ('a7000000-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777', 'Group INFINITI', 'active'),
  ('a7000000-0000-4000-8000-000000000002', '77777777-7777-4777-8777-777777777777', 'Group Nissan', 'active'),
  ('a7000000-0000-4000-8000-000000000003', '77777777-7777-4777-8777-777777777777', 'Group Honda', 'active'),
  ('a7000000-0000-4000-8000-000000000004', '77777777-7777-4777-8777-777777777777', 'Group Hyundai', 'active'),
  ('a7000000-0000-4000-8000-000000000005', '77777777-7777-4777-8777-777777777777', 'Group Kia', 'active'),
  ('a7000000-0000-4000-8000-000000000006', '77777777-7777-4777-8777-777777777777', 'Group Used Cars', 'active'),
  ('a7000000-0000-4000-8000-000000000007', '77777777-7777-4777-8777-777777777777', 'Group Closed Store', 'inactive'),
  ('a8000000-0000-4000-8000-000000000001', '88888888-8888-4888-8888-888888888888', 'Single Store Main', 'active'),
  ('abab0000-0000-4000-8000-000000000001', 'abababab-abab-4bab-8bab-abababababab', 'No Profile Main', 'active'),
  ('cdcd0000-0000-4000-8000-000000000001', 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', 'String Setting Main', 'active'),
  ('a6000000-0000-4000-8000-000000000001', '66666666-6666-4666-8666-666666666666', 'Broken Settings Main', 'active');
-- Written as a platform admin, as the guard requires.
SELECT t.admin();
INSERT INTO public.dealer_profiles (tenant_id, settings) VALUES
  ('77777777-7777-4777-8777-777777777777', '{"dealer_name":"Group","instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true}}}'),
  ('99999999-9999-4999-8999-999999999999', '{"dealer_name":"No Store"}'),
  ('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', '{"dealer_name":"String","instant_vin":"on"}');
SELECT t.as_user(NULL);
UPDATE public.instant_vin_authorization SET enabled = true, emergency_stop = false, emergency_note = NULL, monthly_pull_cap = 100000,
  per_tenant_monthly_cap = 100000, daily_pull_cap = 100000, product_autolabels = true, product_autofilm = true, reuse_window_seconds = 1800;
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
SELECT count(*) AS store_audit0 FROM public.audit_log WHERE action = 'instant_vin_store_changed' \gset

SET ROLE authenticated;
SELECT t.admin();
SELECT t.roof('77777777-7777-4777-8777-777777777777', '{"enabled":true,"automatic_miss":true,"autofilm":true,"autofilm_rooftop_id":"af000000-0000-4000-8000-000000000077","monthly_cap":1000,"daily_cap":1000,"reason":"the group joins the pilot"}') ->> 'ok';
SELECT t.roof('88888888-8888-4888-8888-888888888888', '{"enabled":true,"monthly_cap":100,"daily_cap":100,"reason":"single store dealer joins"}') ->> 'ok';
SELECT t.roof('99999999-9999-4999-8999-999999999999', '{"enabled":true,"monthly_cap":100,"daily_cap":100,"reason":"no store dealer joins"}') ->> 'ok';

-- ── S1. instant_vin_admin_set_store refuses what the server would not hold ──
SELECT t.refused($q$SELECT t.store(NULL, 'a7000000-0000-4000-8000-000000000001', false)$q$, 'invalid_tenant', 'S1 no tenant');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', NULL, false)$q$, 'invalid_store', 'S1 no store');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', NULL, 0, 0, false, NULL)$q$, 'must be true or false', 'S1 a null switch');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, 0, 0, NULL, NULL)$q$, 'must be true or false', 'S1 a null AutoFilm switch');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, -1)$q$, 'monthly_cap must be a whole number from 0 to 100000', 'S1 a negative monthly cap');
SELECT t.refused($q$SELECT public.instant_vin_admin_set_store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, NULL, 0, false, NULL)$q$, 'monthly_cap must be', 'S1 a null monthly cap');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, 0, 100001)$q$, 'daily_cap must be a whole number from 0 to 100000', 'S1 a daily cap over the limit');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, 5, 6)$q$, 'the store daily cap is above its monthly cap', 'S1 a daily cap above the monthly cap');
SELECT t.refused(format('SELECT t.store(%L, %L, false, 0, 0, false, %L)', '77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', repeat('x', 501)), 'longer than 500', 'S1 a note over 500 characters');
SELECT t.refused($q$SELECT t.store('12121212-1212-4212-8212-121212121212', 'a7000000-0000-4000-8000-000000000001', false)$q$, 'unknown_tenant', 'S1 an unknown tenant');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'd1111111-0000-4000-8000-000000000001', false)$q$, 'store_not_in_tenant', 'S1 a store of another tenant');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'eeeeeeee-0000-4000-8000-000000000000', false)$q$, 'store_not_in_tenant', 'S1 a store that does not exist');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000007', true, 0, 0, false, 'closed store on')$q$, 'store_inactive', 'S1 an inactive store cannot be turned on');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true)$q$, 'reason_required', 'S1 turning a store on needs a note');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, false, ' abc ')$q$, 'reason_required', 'S1 a note under 5 characters');
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, 0, 0, true)$q$, 'reason_required', 'S1 turning AutoFilm on for a store needs a note');
SELECT t.refused($q$SELECT t.store('cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd', 'cdcd0000-0000-4000-8000-000000000001', true, 0, 0, false, 'string settings')$q$, 'save the rooftop first', 'S1 an instant_vin setting that is not an object is refused, not overwritten');
SELECT t.refused($q$SELECT t.store('66666666-6666-4666-8666-666666666666', 'a6000000-0000-4000-8000-000000000001', true, 0, 0, false, 'broken settings')$q$, 'settings_unreadable', 'S1 settings that are not an object are refused');
RESET ROLE;
SELECT t.ok((SELECT count(*) = :store_audit0 FROM public.audit_log WHERE action = 'instant_vin_store_changed')
            AND (SELECT count(*) = 3 FROM public.instant_vin_store_authorization), 'S1 the refusals wrote no store row and no audit row');

-- ── S2. One store of the group, and only its list key ───────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (j ->> 'changed')::boolean AND j -> 'stores' = '["a7000000-0000-4000-8000-000000000001"]'::jsonb AND j -> 'stores_before' = 'null'::jsonb
             FROM (SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, false, 'Pilot store, owner approved') AS j) x),
  'S2 the pilot store is turned on and the list names it alone');
RESET ROLE;
SELECT t.ok((SELECT enabled AND monthly_cap = 0 AND daily_cap = 0 AND NOT autofilm_enabled AND note = 'Pilot store, owner approved'
                    AND updated_by = 'aaaaaaaa-0000-4000-8000-000000000001' AND tenant_id = '77777777-7777-4777-8777-777777777777'
             FROM public.instant_vin_store_authorization WHERE store_id = 'a7000000-0000-4000-8000-000000000001'), 'S2 the store row holds what was set');
SELECT t.ok((SELECT settings = '{"dealer_name":"Group","instant_vin":{"enabled":true,"automatic_miss":true,"sister_apps":{"autofilm":true},"stores":["a7000000-0000-4000-8000-000000000001"]}}'::jsonb
             FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777'),
  'S2 only settings.instant_vin.stores changed; every other key is kept');
SELECT t.ok((SELECT count(*) = :store_audit0 + 1 FROM public.audit_log WHERE action = 'instant_vin_store_changed')
            AND (SELECT count(*) = 0 FROM public.audit_log WHERE action = 'instant_vin_settings_changed' AND entity_id = '77777777-7777-4777-8777-777777777777'
                   AND created_at >= (SELECT max(created_at) FROM public.audit_log WHERE action = 'instant_vin_store_changed')),
  'S2 one audit row, not two: the settings trigger defers to the RPC');
SELECT t.ok((SELECT entity_type = 'dealer_store' AND entity_id = 'a7000000-0000-4000-8000-000000000001' AND store_id = '77777777-7777-4777-8777-777777777777'
                    AND user_id = 'aaaaaaaa-0000-4000-8000-000000000001' AND details -> 'before' = 'null'::jsonb AND details -> 'after' ->> 'enabled' = 'true'
                    AND details -> 'stores_before' = 'null'::jsonb AND details -> 'stores_after' = '["a7000000-0000-4000-8000-000000000001"]'::jsonb
                    AND details ->> 'note' = 'Pilot store, owner approved' AND details ->> 'store_name' = 'Group INFINITI'
             FROM public.audit_log WHERE action = 'instant_vin_store_changed' ORDER BY created_at DESC, id DESC LIMIT 1),
  'S2 the audit row holds the store row and the list, before and after, the admin and the note');
SELECT t.ok((SELECT count(*) = 0 FROM public.instant_vin_admin_write_marks), 'S2 the write mark is gone once the RPC returns');
SELECT t.ok((SELECT changed_by = 'aaaaaaaa-0000-4000-8000-000000000001' AND row_key = 'a7000000-0000-4000-8000-000000000001'
             FROM public.instant_vin_authorization_audit WHERE table_name = 'instant_vin_store_authorization' ORDER BY id DESC LIMIT 1),
  'S2 the ledger audit trigger records the store row under its store id');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok(NOT (t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, false, NULL) ->> 'changed')::boolean,
  'S3 the same values again, with no note given, change nothing');
SELECT t.ok((SELECT (j ->> 'changed')::boolean AND j -> 'store' ->> 'note' = 'Pilot store, owner approved' AND (j -> 'store' ->> 'daily_cap')::int = 6
             FROM (SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 6) AS j) x),
  'S3 a daily cap with no monthly cap of its own is accepted, and a note not given is kept');
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0) ->> 'ok';
RESET ROLE;
SELECT t.ok((SELECT count(*) = :store_audit0 + 3 FROM public.audit_log WHERE action = 'instant_vin_store_changed'), 'S3 the no-op wrote no audit row; the two changes wrote one each');

-- ── S4. The group buys only for the one store on its list ───────────────
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2000), NULL) = 'store_required', 'S4 a group with six active stores must name one');
SELECT t.ok(t.sreason('77777777-7777-4777-8777-777777777777', t.vin(2001), 'a7000000-0000-4000-8000-000000000002') = 'store_not_enabled/store_not_enabled', 'S4 an active store with no row is not enabled');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2002), 'a7000000-0000-4000-8000-000000000007') = 'store_not_in_tenant', 'S4 the closed store is not a store the group buys for');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2003), 'd1111111-0000-4000-8000-000000000001') = 'store_not_in_tenant', 'S4 another dealer''s store is refused');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2004), 'eeeeeeee-0000-4000-8000-000000000000') = 'store_not_in_tenant', 'S4 a store id that names no store is refused');
SELECT t.ok((SELECT store_id IS NULL AND status = 'prevented' FROM public.instant_vin_claims WHERE vin = t.vin(2004)), 'S4 and its refusal is recorded with no store');
SELECT t.ok(t.sclaim('11111111-1111-4111-8111-111111111111', t.vin(2005), 'a7000000-0000-4000-8000-000000000001') = 'store_not_in_tenant', 'S4 the group''s store cannot be named by another dealer');
DO $$
DECLARE v_store uuid; v_answer text; v_authorized text[] := ARRAY[]::text[]; v_refused integer := 0; i integer := 0;
BEGIN
  FOR v_store IN SELECT id FROM public.dealer_stores WHERE tenant_id = '77777777-7777-4777-8777-777777777777' AND status = 'active' ORDER BY id LOOP
    i := i + 1;
    v_answer := t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2100 + i), v_store);
    IF v_answer = 'authorized' THEN v_authorized := v_authorized || v_store::text;
    ELSIF v_answer = 'store_not_enabled' THEN v_refused := v_refused + 1;
    ELSE RAISE EXCEPTION 'FAIL S4 store % answered %', v_store, v_answer; END IF;
  END LOOP;
  PERFORM t.ok(i = 6 AND v_authorized = ARRAY['a7000000-0000-4000-8000-000000000001'] AND v_refused = 5,
               'S4 a group with 6 active stores and stores = [one id] buys only for that one store: 1 authorized, 5 store_not_enabled');
END $$;
SELECT t.ok((SELECT count(*) = 1 AND bool_and(store_id = 'a7000000-0000-4000-8000-000000000001') FROM public.instant_vin_claims
              WHERE tenant_id = '77777777-7777-4777-8777-777777777777' AND decision = 'authorized'),
  'S4 the one purchase is recorded with its store');
SELECT t.ok((SELECT count(*) = 5 FROM public.instant_vin_claims WHERE decision = 'store_not_enabled' AND store_id IS NOT NULL AND vin LIKE '1FTFW1E50000021%'),
  'S4 each refusal is recorded with the store that asked');
SELECT t.ok((SELECT count(*) = 1 FROM public.instant_vin_pulls WHERE tenant_id = '77777777-7777-4777-8777-777777777777'), 'S4 one live-ledger row: refusals spend nothing');

-- ── S5. AutoFilm per store ──────────────────────────────────────────────
SELECT t.ok(t.sreason('77777777-7777-4777-8777-777777777777', t.vin(2200), 'a7000000-0000-4000-8000-000000000001', 'sister_app', 'af000000-0000-4000-8000-000000000077')
            = 'sister_app_not_enabled/store_autofilm_off', 'S5 AutoFilm on for the group but off for the store refuses a sister claim');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, true, 'AutoFilm for the pilot store') ->> 'ok';
RESET ROLE;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2200), 'a7000000-0000-4000-8000-000000000001', 'sister_app', NULL, 'af000000-0000-4000-8000-000000000077') = 'authorized',
  'S5 with the store''s AutoFilm switch on, the sister claim is authorized');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2201), 'a7000000-0000-4000-8000-000000000001', 'sister_app', NULL, 'bf000000-0000-4000-8000-000000000077') = 'rooftop_mismatch',
  'S5 the AutoFilm rooftop binding still applies');

-- ── S6. Per-store caps, under every other cap ───────────────────────────
TRUNCATE public.instant_vin_pull_approvals, public.instant_vin_claims, public.instant_vin_pulls;
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 2, true) ->> 'ok';
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000003', true, 1, 0, false, 'Honda store, one a month') ->> 'ok';
RESET ROLE;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2300), 'a7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2301), 'a7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2302), 'a7000000-0000-4000-8000-000000000001') = 'store_daily_cap',
  'S6 a store daily cap of 2: two authorized, the third store_daily_cap');
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2303), 'a7000000-0000-4000-8000-000000000003') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2304), 'a7000000-0000-4000-8000-000000000003') = 'store_monthly_cap',
  'S6 another store counts only its own claims: its monthly cap of 1 allows one, then store_monthly_cap');
SELECT public.instant_vin_settle_claim((SELECT id FROM public.instant_vin_claims WHERE vin = t.vin(2301)), 'not_sent', NULL, NULL, NULL);
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2305), 'a7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2306), 'a7000000-0000-4000-8000-000000000001') = 'store_daily_cap',
  'S6 a claim the provider gate never sent gives its store slot back');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 3, 0, true) ->> 'ok';
RESET ROLE;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2307), 'a7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2314), 'a7000000-0000-4000-8000-000000000001') = 'store_monthly_cap',
  'S6 a store monthly cap of 3 counts the month (2 spent, the not_sent claim excluded): one more, then store_monthly_cap');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, true) ->> 'ok';
RESET ROLE;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2308), 'a7000000-0000-4000-8000-000000000001') = 'authorized', 'S6 caps of 0 are no cap of the store''s own');
UPDATE public.instant_vin_tenant_authorization SET daily_cap = 5 WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2309), 'a7000000-0000-4000-8000-000000000001') = 'tenant_daily_cap',
  'S6 the group''s own daily cap still applies across its stores (5 spent: 4 at the pilot store, 1 at Honda)');
UPDATE public.instant_vin_tenant_authorization SET daily_cap = 1000 WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
UPDATE public.instant_vin_authorization SET daily_pull_cap = 5;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2310), 'a7000000-0000-4000-8000-000000000001') = 'daily_cap', 'S6 the global daily cap still applies');
UPDATE public.instant_vin_authorization SET daily_pull_cap = 100000;
UPDATE public.instant_vin_authorization SET product_autolabels = false;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2311), 'a7000000-0000-4000-8000-000000000001') = 'product_disabled', 'S6 the product switch still applies');
UPDATE public.instant_vin_authorization SET product_autolabels = true, emergency_stop = true, emergency_note = 'store test stop';
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2312), 'eeeeeeee-0000-4000-8000-000000000000') = 'emergency_stop', 'S6 the emergency stop is answered before any store check');
UPDATE public.instant_vin_authorization SET emergency_stop = false, emergency_note = NULL, enabled = true;
UPDATE public.instant_vin_tenant_authorization SET approval_mode = 'approval_required' WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2313), 'a7000000-0000-4000-8000-000000000001') = 'approval_required', 'S6 approval mode still applies at a store that is on');
UPDATE public.instant_vin_tenant_authorization SET approval_mode = 'automatic' WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2308), 'a7000000-0000-4000-8000-000000000001') = 'in_flight'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2308), 'a7000000-0000-4000-8000-000000000003') = 'in_flight',
  'S6 one decode per dealer and VIN: a second store asking for a VIN being bought is told it is in flight');

-- ── S7. A request id belongs to one store ───────────────────────────────
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2400), 'a7000000-0000-4000-8000-000000000001', 'member', 'c7000000-0000-4000-8000-000000000001') = 'authorized'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2400), 'a7000000-0000-4000-8000-000000000001', 'member', 'c7000000-0000-4000-8000-000000000001') = 'in_flight'
            AND t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2400), 'a7000000-0000-4000-8000-000000000003', 'member', 'c7000000-0000-4000-8000-000000000001') = 'invalid_request',
  'S7 a request id repeats its answer for its store and is refused for another');

-- ── S8. A one-store dealer and a dealer with no store ───────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT (e -> 'listed') = 'null'::jsonb AND NOT (e ->> 'in_sync')::boolean AND e -> 'ledger' = 'null'::jsonb
             FROM (SELECT t.store_entry('88888888-8888-4888-8888-888888888888', 'a8000000-0000-4000-8000-000000000001') AS e) x),
  'S8 with no stores list in its settings, a store with no row is flagged: the edge lets it through, the ledger does not');
RESET ROLE;
SELECT t.ok(t.sclaim('88888888-8888-4888-8888-888888888888', t.vin(2500), NULL) = 'store_not_enabled', 'S8 the one store is implied, and it is not on yet');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('88888888-8888-4888-8888-888888888888', 'a8000000-0000-4000-8000-000000000001', true, 0, 0, false, 'single store on') ->> 'ok';
RESET ROLE;
SELECT t.ok(t.sclaim('88888888-8888-4888-8888-888888888888', t.vin(2501), NULL) = 'authorized', 'S8 once on, a request that names no store buys');
SELECT t.ok((SELECT store_id = 'a8000000-0000-4000-8000-000000000001' FROM public.instant_vin_claims WHERE vin = t.vin(2501) AND decision = 'authorized'),
  'S8 for the dealer''s only store');
SELECT t.ok(t.sclaim('88888888-8888-4888-8888-888888888888', t.vin(2502), 'a8000000-0000-4000-8000-000000000001') = 'authorized', 'S8 naming that store works the same');
SELECT t.ok(t.sreason('99999999-9999-4999-8999-999999999999', t.vin(2503), NULL) = 'store_not_enabled/no_active_store', 'S8 a dealer with no active store buys nothing');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT j -> 'stores' = '["abab0000-0000-4000-8000-000000000001"]'::jsonb FROM (SELECT t.store('abababab-abab-4bab-8bab-abababababab', 'abab0000-0000-4000-8000-000000000001', true, 0, 0, false, 'no profile yet') AS j) x),
  'S8 a dealer with no profile row gets one');
RESET ROLE;
SELECT t.ok((SELECT settings = '{"instant_vin":{"stores":["abab0000-0000-4000-8000-000000000001"]}}'::jsonb FROM public.dealer_profiles WHERE tenant_id = 'abababab-abab-4bab-8bab-abababababab'),
  'S8 holding only the stores list');

-- ── S9. Switching the store off ─────────────────────────────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT j -> 'stores' = '["a7000000-0000-4000-8000-000000000003"]'::jsonb
             FROM (SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', false, 0, 0, false) AS j) x),
  'S9 switching the pilot store off needs no note and drops it from the list');
RESET ROLE;
SELECT t.ok(t.sclaim('77777777-7777-4777-8777-777777777777', t.vin(2600), 'a7000000-0000-4000-8000-000000000001') = 'store_not_enabled', 'S9 and the store buys nothing');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000003', false, 1, 0) ->> 'ok';
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = '[]'::jsonb FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777'),
  'S9 with every store off the list is present and empty, which the edge reads as no store on (not as every store)');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001', true, 0, 0, true, 'pilot store back on') ->> 'ok';
RESET ROLE;

-- ── S10. The overview lists every store of every group ──────────────────
SET ROLE authenticated;
SELECT t.admin();
SELECT t.ok((SELECT jsonb_array_length(r -> 'stores') = 7 AND (r ->> 'active_stores')::int = 6 AND (r ->> 'enabled_stores')::int = 1
                    AND (r ->> 'store_required')::boolean AND r -> 'store_list' = '{"present":true,"valid":true}'::jsonb
             FROM (SELECT t.group_row() AS r) x), 'S10 the group shows its seven stores, six active, one on, store_id required');
SELECT t.ok((SELECT e ->> 'name' = 'Group INFINITI' AND (e -> 'ledger' ->> 'enabled')::boolean AND (e -> 'ledger' ->> 'autofilm_enabled')::boolean
                    AND (e ->> 'listed')::boolean AND (e ->> 'in_sync')::boolean
                    AND (e -> 'spend' ->> 'month')::int = 5 AND (e -> 'spend' ->> 'day')::int = 5 AND (e -> 'spend' ->> 'month_cap')::int = 0
             FROM (SELECT t.store_entry('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000001') AS e) x),
  'S10 the pilot store: on, AutoFilm on, listed, in sync, and its month and day spend from its own claims');
SELECT t.ok((SELECT (e -> 'ledger' ->> 'monthly_cap')::int = 1 AND NOT (e -> 'ledger' ->> 'enabled')::boolean AND NOT (e ->> 'listed')::boolean
                    AND (e ->> 'in_sync')::boolean AND (e -> 'spend' ->> 'month')::int = 1
             FROM (SELECT t.store_entry('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000003') AS e) x),
  'S10 a store switched off keeps its row, its caps and its spend');
SELECT t.ok((SELECT e ->> 'status' = 'inactive' AND e -> 'ledger' = 'null'::jsonb AND (e ->> 'in_sync')::boolean
             FROM (SELECT t.store_entry('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000007') AS e) x),
  'S10 the closed store is listed as inactive');
SELECT t.ok((SELECT (r -> 'stores' -> 0 ->> 'status') = 'active' AND (r -> 'stores' -> 6 ->> 'status') = 'inactive' FROM (SELECT t.group_row() AS r) x),
  'S10 active stores come first');
SELECT t.ok((SELECT NOT (r ->> 'store_required')::boolean AND (r ->> 'active_stores')::int = 1 FROM (SELECT t.rooftop('11111111-1111-4111-8111-111111111111') AS r) x),
  'S10 a one-store dealer needs no store_id');
RESET ROLE;

-- ── S11. Only the definer functions write the store table ───────────────
SELECT t.ok(has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'SELECT')
            AND NOT has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'INSERT')
            AND NOT has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'UPDATE')
            AND NOT has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'DELETE')
            AND NOT has_table_privilege('service_role', 'public.instant_vin_store_authorization', 'TRUNCATE')
            AND NOT has_table_privilege('anon', 'public.instant_vin_store_authorization', 'SELECT')
            AND NOT has_table_privilege('authenticated', 'public.instant_vin_store_authorization', 'SELECT')
            AND has_table_privilege('sandbox_exec', 'public.instant_vin_store_authorization', 'SELECT')
            AND NOT has_table_privilege('sandbox_exec', 'public.instant_vin_store_authorization', 'UPDATE')
            AND NOT has_table_privilege('sandbox_exec', 'public.instant_vin_store_authorization', 'DELETE'),
  'S11 service_role reads store rows and cannot write or delete them; anon and authenticated reach nothing; Lovable''s read role keeps its default');
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused('SELECT count(*) FROM public.instant_vin_store_authorization', 'permission denied', 'S11 an admin session reads store rows only through the overview');
RESET ROLE;
SELECT t.refused($q$INSERT INTO public.instant_vin_store_authorization (store_id, tenant_id, enabled) VALUES ('d1111111-0000-4000-8000-000000000001', '77777777-7777-4777-8777-777777777777', true)$q$,
  'store_not_in_tenant', 'S11 a row naming another dealer''s store is refused even from the owner');
SELECT t.refused($q$UPDATE public.instant_vin_store_authorization SET tenant_id = '11111111-1111-4111-8111-111111111111' WHERE store_id = 'a7000000-0000-4000-8000-000000000001'$q$,
  'store_not_in_tenant', 'S11 a row cannot be moved to another dealer');
SELECT t.refused($q$DELETE FROM public.dealer_stores WHERE id = 'a7000000-0000-4000-8000-000000000003'$q$, 'violates foreign key constraint',
  'S11 a store with a ledger row and claims cannot be deleted');

-- ── S12. The settings guard protects the list ───────────────────────────
SELECT settings -> 'instant_vin' -> 'stores' AS list_before FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777' \gset
SELECT t.as_user(NULL);
SET ROLE service_role;
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}',
  '["a7000000-0000-4000-8000-000000000001","a7000000-0000-4000-8000-000000000002","a7000000-0000-4000-8000-000000000003"]')
 WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = :'list_before'::jsonb FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777')
            AND (SELECT details -> 'refused' -> 'stores' ->> 1 = 'a7000000-0000-4000-8000-000000000002' FROM public.audit_log
                  WHERE action = 'instant_vin_settings_change_refused' ORDER BY created_at DESC, id DESC LIMIT 1),
  'S12 a service-role write that adds stores to the list is kept as it was, and recorded');
SET ROLE service_role;
SELECT set_config('instant_vin.admin_rpc', 'instant_vin_admin_set_store', false);
UPDATE public.dealer_profiles SET settings = jsonb_set(settings, '{instant_vin,stores}', '[]') WHERE tenant_id = '77777777-7777-4777-8777-777777777777';
SELECT set_config('instant_vin.admin_rpc', '', false);
RESET ROLE;
SELECT t.ok((SELECT settings -> 'instant_vin' -> 'stores' = :'list_before'::jsonb FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777'),
  'S12 naming instant_vin_admin_set_store in the session without its write mark changes nothing');
SET ROLE authenticated;
SELECT t.as_user('bbbbbbbb-0000-4000-8000-000000000001');
SELECT t.refused($q$SELECT public.merge_dealer_settings('11111111-1111-4111-8111-111111111111', '{"instant_vin":{"stores":["d1111111-0000-4000-8000-000000000001"]}}')$q$,
  'not_authorized_for_policy_keys', 'S12 a dealer owner cannot write the list through merge_dealer_settings');
RESET ROLE;
-- Atomic: when the settings write fails, the store row change is undone with it.
CREATE FUNCTION t.fail_group_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected settings failure'; END $$;
CREATE TRIGGER zz_fail_group BEFORE UPDATE ON public.dealer_profiles FOR EACH ROW WHEN (NEW.tenant_id = '77777777-7777-4777-8777-777777777777') EXECUTE FUNCTION t.fail_group_write();
SET ROLE authenticated;
SELECT t.admin();
SELECT t.refused($q$SELECT t.store('77777777-7777-4777-8777-777777777777', 'a7000000-0000-4000-8000-000000000002', true, 0, 0, false, 'second store on')$q$,
  'injected settings failure', 'S12 a failing settings write fails the call');
RESET ROLE;
DROP TRIGGER zz_fail_group ON public.dealer_profiles;
SELECT t.ok(NOT EXISTS (SELECT 1 FROM public.instant_vin_store_authorization WHERE store_id = 'a7000000-0000-4000-8000-000000000002')
            AND (SELECT settings -> 'instant_vin' -> 'stores' = :'list_before'::jsonb FROM public.dealer_profiles WHERE tenant_id = '77777777-7777-4777-8777-777777777777')
            AND (SELECT count(*) = 0 FROM public.instant_vin_admin_write_marks),
  'S12 and leaves the store row and the list as they were, together, with no write mark');

-- Independent review of 0093 (instant_vin_authorize_pull v1) as applied.
-- Each check records how v1 behaves on this stub; "OBSERVED" lines are
-- findings, not failures. Runs on a fresh database after 00_stub.sql.
CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE FUNCTION t.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL %', label; END IF; RAISE NOTICE 'PASS %', label; END $$;
CREATE FUNCTION t.pull(p_tenant uuid, p_vin text, p_via text) RETURNS TABLE (authorized boolean, reason text, month_pulls integer, monthly_pull_cap integer)
  LANGUAGE sql AS $$ SELECT * FROM public.instant_vin_authorize_pull(p_tenant, p_vin, p_via) $$;

INSERT INTO public.tenants (id, name, slug) VALUES
  ('11111111-1111-4111-8111-111111111111', 'Pilot Rooftop', 'pilot'),
  ('22222222-2222-4222-8222-222222222222', 'Second Rooftop', 'second');

-- R1 grants as applied.
SELECT t.ok((SELECT NOT has_function_privilege('anon', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
              AND NOT has_function_privilege('authenticated', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')
              AND has_function_privilege('service_role', 'public.instant_vin_authorize_pull(uuid,text,text)', 'EXECUTE')),
  'R1 only service_role can execute v1');
SELECT t.ok((SELECT bool_and(NOT has_table_privilege(r, tbl, p))
             FROM (VALUES ('anon'), ('authenticated')) a(r)
             CROSS JOIN (VALUES ('public.instant_vin_pulls'), ('public.instant_vin_authorization')) b(tbl)
             CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) c(p)),
  'R1 tables: no anon or authenticated access');
DO $$
DECLARE v_extra text;
BEGIN
  SELECT string_agg(tbl || ':' || p, ', ' ORDER BY tbl, p) INTO v_extra
    FROM (VALUES ('instant_vin_pulls'), ('instant_vin_authorization')) b(tbl)
    CROSS JOIN (VALUES ('UPDATE'), ('DELETE'), ('TRUNCATE')) c(p)
   WHERE has_table_privilege('service_role', 'public.' || tbl, p)
     AND NOT (tbl = 'instant_vin_authorization' AND p = 'UPDATE');
  IF v_extra IS NOT NULL THEN
    RAISE NOTICE 'OBSERVED R1a under Supabase-style default privileges the service role keeps %: GRANT SELECT, INSERT does not take back the default ALL, so the pull ledger is not append-only for a service-role caller and deleting rows would reset the month count.', v_extra;
  ELSE
    RAISE NOTICE 'PASS R1a the service role holds only the privileges 0093 grants';
  END IF;
END $$;
SELECT t.ok((SELECT relrowsecurity AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid = c.oid)
             FROM pg_class c WHERE c.oid = 'public.instant_vin_pulls'::regclass), 'R1 RLS on, no policies: nothing reaches the ledger through the API but the service role');
DO $$ BEGIN
  IF has_sequence_privilege('anon', 'public.instant_vin_pulls_id_seq', 'USAGE') THEN
    RAISE NOTICE 'OBSERVED R1b the identity sequence instant_vin_pulls_id_seq keeps USAGE for anon and authenticated under Supabase-style default privileges; REVOKE ALL ON the table does not cover it. Impact: a caller with SQL access could burn ids, nothing more.';
  ELSE
    RAISE NOTICE 'PASS R1b the identity sequence is not usable by anon';
  END IF;
END $$;

-- R2 invalid input.
SELECT t.ok((SELECT NOT authorized AND reason = 'invalid_request' FROM t.pull(NULL, '5N1DL1FS0TC330815', 'member')), 'R2 a null tenant is invalid_request');
SELECT t.ok((SELECT NOT authorized AND reason = 'invalid_request' FROM t.pull('11111111-1111-4111-8111-111111111111', 'NOTAVIN', 'member')), 'R2 a malformed VIN is invalid_request');
DO $$ BEGIN
  PERFORM * FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', NULL);
  RAISE NOTICE 'PASS R2b a null via was refused cleanly';
EXCEPTION WHEN not_null_violation THEN
  RAISE NOTICE 'OBSERVED R2b a null p_via passes the validation (NULL NOT IN (...) is NULL) and fails on the NOT NULL column: an error, not invalid_request. Fails closed; the edge maps it to pull_gate_unavailable.';
END $$;

-- R3 what enabled = true allows at the production values (100 a month, 100 per tenant).
SELECT t.ok((SELECT enabled AND monthly_pull_cap = 100 AND per_tenant_monthly_cap = 100 FROM public.instant_vin_authorization), 'R3 stub holds the production values');
DO $$
DECLARE i integer; v_ok integer := 0; r record;
BEGIN
  FOR i IN 1..100 LOOP
    SELECT * INTO r FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'sister_app');
    IF r.authorized THEN v_ok := v_ok + 1; END IF;
  END LOOP;
  SELECT * INTO r FROM public.instant_vin_authorize_pull('22222222-2222-4222-8222-222222222222', '5N1DL1FS0TC330899', 'member');
  IF v_ok = 100 AND NOT r.authorized AND r.reason = 'monthly_cap' THEN
    RAISE NOTICE 'OBSERVED R3 one tenant, one VIN, all via sister_app: 100 of 100 pulls authorized; the next tenant is refused monthly_cap. The per-tenant cap equals the global cap, and nothing in v1 refuses a repeated VIN.';
  ELSE
    RAISE EXCEPTION 'FAIL R3 unexpected: % authorized, next %', v_ok, r.reason;
  END IF;
END $$;
SELECT t.ok((SELECT count(*) = 100 AND count(DISTINCT vin) = 1 FROM public.instant_vin_pulls), 'R3 the ledger holds 100 rows for one VIN');
SELECT t.ok((SELECT NOT authorized AND reason = 'monthly_cap' AND month_pulls = 100 FROM t.pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')), 'R3 the 101st is refused and writes nothing');
SELECT t.ok((SELECT count(*) = 100 FROM public.instant_vin_pulls), 'R3 refusals add no row');

-- R4 the month window follows the session TimeZone.
TRUNCATE public.instant_vin_pulls;
UPDATE public.instant_vin_authorization SET monthly_pull_cap = 1, per_tenant_monthly_cap = 1;
SET TimeZone = 'UTC';
INSERT INTO public.instant_vin_pulls (tenant_id, vin, requested_via, at)
VALUES ('22222222-2222-4222-8222-222222222222', '5N1DL1FS0TC330899', 'member', date_trunc('month', now()) + interval '1 minute');
SELECT t.ok((SELECT NOT authorized AND reason = 'monthly_cap' FROM t.pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')), 'R4 under UTC a pull one minute into the month counts and the cap of 1 refuses');
SET TimeZone = 'America/New_York';
DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.instant_vin_authorize_pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member');
  IF r.authorized THEN
    RAISE NOTICE 'OBSERVED R4 the same ledger under TimeZone America/New_York authorizes: the month starts at local midnight, so the UTC-month pull is last month. v1 depends on the session time zone; on a UTC database (the Supabase default, not verified on production) the month turns at 7 p.m. Eastern (8 p.m. in daylight time) on the last day of the month.';
  ELSE
    RAISE EXCEPTION 'FAIL R4 expected the New York session to authorize, got %', r.reason;
  END IF;
END $$;
SET TimeZone = 'UTC';
SELECT t.ok((SELECT count(*) = 2 FROM public.instant_vin_pulls), 'R4 the cap of 1 now holds 2 rows in the UTC month');

-- R5 the disabled path.
UPDATE public.instant_vin_authorization SET enabled = false, monthly_pull_cap = 100, per_tenant_monthly_cap = 100;
SELECT t.ok((SELECT NOT authorized AND reason = 'not_authorized' AND monthly_pull_cap = 100 FROM t.pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')), 'R5 disabled refuses not_authorized');
DELETE FROM public.instant_vin_authorization;
SELECT t.ok((SELECT NOT authorized AND reason = 'not_authorized' AND monthly_pull_cap = 0 FROM t.pull('11111111-1111-4111-8111-111111111111', '5N1DL1FS0TC330815', 'member')), 'R5 a missing row refuses not_authorized');
INSERT INTO public.instant_vin_authorization (id, enabled, monthly_pull_cap, per_tenant_monthly_cap) VALUES (1, true, 100, 100);

-- R6 an unknown tenant id under an enabled row.
DO $$ BEGIN
  PERFORM * FROM public.instant_vin_authorize_pull('99999999-9999-4999-8999-999999999999', '5N1DL1FS0TC330815', 'sister_app');
  RAISE NOTICE 'OBSERVED R6 an unknown tenant was authorized';
EXCEPTION WHEN foreign_key_violation THEN
  RAISE NOTICE 'PASS R6 an unknown tenant id fails on the tenants foreign key (an error, which the edge reads as pull_gate_unavailable)';
END $$;

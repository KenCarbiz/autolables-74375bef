-- AutoSpy access foundation behaviour. Each check raises on failure.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.bill(p_id text, p_status text, p_at text, p_paid text DEFAULT '2027-01-31T00:00:00Z') RETURNS text LANGUAGE plpgsql AS $$
DECLARE r text;
BEGIN
  SET LOCAL ROLE service_role;
  r := public.autospy_apply_billing_event(p_id, 'a0000000-0000-4000-8000-000000000001', 'store-1', 'infiniti', 'autospy',
        p_status, p_paid::timestamptz, false, 'sub_test', p_at::timestamptz, repeat('a', 64));
  RESET ROLE;
  RETURN r;
END $$;

SELECT pg_temp.ok((SELECT enabled FROM public.autospy_release_controls WHERE scope = 'global') = false, 'release switch ships off');
SELECT pg_temp.ok(pg_temp.bill('evt_1', 'active', '2026-12-01T10:00:00Z') = 'applied', 'first billing event applies');
SELECT pg_temp.ok((SELECT oem FROM public.autospy_entitlements) = 'INFINITI', 'OEM stored upper case');
SELECT pg_temp.ok(pg_temp.bill('evt_1', 'revoked', '2026-12-02T10:00:00Z') = 'duplicate', 'duplicate event id ignored');
SELECT pg_temp.ok((SELECT status FROM public.autospy_entitlements) = 'active', 'duplicate did not change status');
SELECT pg_temp.ok(pg_temp.bill('evt_3', 'past_due', '2026-12-03T10:00:00Z') = 'applied', 'newer event applies');
SELECT pg_temp.ok(pg_temp.bill('evt_2', 'active', '2026-12-02T10:00:00Z') = 'stale_ignored', 'out-of-order older event ignored');
SELECT pg_temp.ok((SELECT status FROM public.autospy_entitlements) = 'past_due', 'older event did not roll status back');
SELECT pg_temp.ok((SELECT version FROM public.autospy_entitlements) = 2, 'version counts applied events');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_audit) = 3, 'every applied or ignored event audited, duplicates not');

DO $$ BEGIN
  BEGIN
    DELETE FROM public.autospy_audit;
    RAISE EXCEPTION 'FAILED: audit delete allowed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok  audit is append-only';
  END;
END $$;

DO $$
DECLARE n int;
BEGIN
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-000000000003"}', true);
  BEGIN
    SELECT count(*) INTO n FROM public.autospy_entitlements;
    RAISE EXCEPTION 'FAILED: authenticated read entitlements (% rows)', n;
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  authenticated cannot read entitlements';
  END;
  BEGIN
    PERFORM public.autospy_apply_billing_event('x', 'a0000000-0000-4000-8000-000000000001', 's', 'X1', 'autospy', 'active', now() + interval '1 year', false, null, now(), repeat('a', 64));
    RAISE EXCEPTION 'FAILED: authenticated applied a billing event';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok  authenticated cannot apply billing events';
  END;
  RESET ROLE;
END $$;

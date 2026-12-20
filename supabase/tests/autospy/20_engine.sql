-- AutoSpy engine tables behaviour. Each check raises on failure.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
INSERT INTO public.autospy_directory (id, provider, provider_dealer_id, name, franchises) VALUES ('dA', 'marketcheck', 'A', 'Dealer A', '{INFINITI}');
INSERT INTO public.autospy_observations (id, dealer_id, provider, listing_instance_id, vin, observed_at, fetched_at, price, build, expires_at) VALUES
 ('o1', 'dA', 'marketcheck', 'L1', '5N1AL1F94VC000001', '2026-12-08T11:00Z', '2026-12-08T11:30Z', '{}', '{}', '2026-12-20T00:00Z'),
 ('o2', 'dA', 'marketcheck', 'L1', '5N1AL1F94VC000001', '2026-12-09T11:00Z', '2026-12-09T11:30Z', '{}', '{}', '2027-01-20T00:00Z');
INSERT INTO public.autospy_change_events (id, dealer_id, listing_instance_id, vin, metric, classification, old_cents, new_cents, window_from, window_to, basis_version, old_observation_id, new_observation_id)
VALUES ('e1', 'dA', 'L1', '5N1AL1F94VC000001', 'advertised', 'price_decrease', 6600000, 6520000, '2026-12-08T11:00Z', '2026-12-09T11:00Z', 'nvc-1', 'o1', 'o2');

DO $$ BEGIN
  BEGIN
    INSERT INTO public.autospy_change_events (id, dealer_id, listing_instance_id, vin, metric, classification, old_cents, new_cents, window_from, window_to, basis_version, old_observation_id, new_observation_id)
    VALUES ('e0', 'dA', 'L1', '5N1AL1F94VC000001', 'advertised', 'price_decrease', 0, 6520000, '2026-12-08T11:00Z', '2026-12-09T11:00Z', 'nvc-1', 'o1', 'o2');
    RAISE EXCEPTION 'FAILED: zero old price accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  a zero price cannot be a change event';
  END;
  BEGIN
    INSERT INTO public.autospy_observations (id, dealer_id, provider, listing_instance_id, vin, fetched_at, price, build, source_url)
    VALUES ('ox', 'dA', 'marketcheck', 'L9', '5N1AL1F94VC000009', now(), '{}', '{}', 'http://insecure.example');
    RAISE EXCEPTION 'FAILED: http source accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  only https source URLs are stored';
  END;
END $$;

INSERT INTO public.autospy_reports (id, version, tenant_id, rooftop_id, oem, local_date, coverage, report, generated_at)
VALUES ('rpt:1', 1, 'a0000000-0000-4000-8000-000000000001', 'store-1', 'INFINITI', '2026-12-09', 'complete', '{}', now());
DO $$ BEGIN
  BEGIN
    UPDATE public.autospy_reports SET coverage = 'partial' WHERE id = 'rpt:1';
    RAISE EXCEPTION 'FAILED: report version updated';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM LIKE 'FAILED%' THEN RAISE; END IF;
    RAISE NOTICE 'ok  report versions are immutable';
  END;
END $$;

INSERT INTO public.autospy_outbox (tenant_id, rooftop_id, report_id, report_version, recipient_user_id, channel, idempotency_key)
VALUES ('a0000000-0000-4000-8000-000000000001', 'store-1', 'rpt:1', 1, 'c0000000-0000-4000-8000-000000000003', 'email', 'rpt:1:1:c0000000:email');
INSERT INTO public.autospy_outbox (tenant_id, rooftop_id, report_id, report_version, recipient_user_id, channel, idempotency_key)
VALUES ('a0000000-0000-4000-8000-000000000001', 'store-1', 'rpt:1', 1, 'c0000000-0000-4000-8000-000000000003', 'email', 'rpt:1:1:c0000000:email')
ON CONFLICT (idempotency_key) DO NOTHING;
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_outbox) = 1, 'outbox enqueues one row per report, recipient and channel');

DO $$ BEGIN
  BEGIN
    INSERT INTO public.autospy_outbox (tenant_id, rooftop_id, report_id, report_version, recipient_user_id, channel, idempotency_key)
    VALUES ('a0000000-0000-4000-8000-000000000001', 'store-1', 'rpt:1', 1, 'c0000000-0000-4000-8000-000000000003', 'sms', 'k2');
    RAISE EXCEPTION 'FAILED: sms channel accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'ok  no channel without an approved sender';
  END;
END $$;

DO $$
DECLARE n int; t text;
BEGIN
  SET LOCAL ROLE authenticated;
  FOREACH t IN ARRAY ARRAY['autospy_observations', 'autospy_watchlists', 'autospy_reports', 'autospy_positions', 'autospy_outbox'] LOOP
    BEGIN
      EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
      RAISE EXCEPTION 'FAILED: authenticated read %', t;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
  END LOOP;
  RESET ROLE;
  RAISE NOTICE 'ok  authenticated cannot read engine tables';
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  r := public.autospy_purge_expired('2026-12-21T00:00Z');
  RESET ROLE;
  PERFORM pg_temp.ok((r->>'observations')::int = 1 AND (r->>'events')::int = 1, 'retention purge removes expired observations and their events');
END $$;
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_observations) = 1, 'unexpired observation kept');

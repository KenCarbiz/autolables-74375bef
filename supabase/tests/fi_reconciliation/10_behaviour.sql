-- Behaviour tests for 20261207000000_fi_price_reconciliation.sql.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

INSERT INTO public.tenants VALUES ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'finance_manager'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'salesperson'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003', 'finance_manager');
INSERT INTO public.addendums (id, tenant_id, vehicle_vin) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '1hgcm82633a004352'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '5YJ3E1EA7KF000000');
INSERT INTO public.advertised_prices (tenant_id, vin, advertised_price, source_channel, captured_method, captured_at) VALUES
  ('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 33995.00, 'website', 'dealer_vdp_observation', now() - interval '20 days'),
  ('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 32995.10, 'website', 'dealer_vdp_observation', now() - interval '1 day'),
  ('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 31000.00, 'feed', 'marketcheck_syndication', now()),
  ('10000000-0000-4000-8000-000000000001', '5YJ3E1EA7KF000000', 41000.00, 'feed', 'marketcheck_syndication', now());

CREATE FUNCTION pg_temp.rec(p_add text, p_agreed bigint, p_reason text DEFAULT NULL, p_charges jsonb DEFAULT '[{"label":"Doc fee","cents":49900}]')
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  RETURN public.fi_record_price_reconciliation(p_add::uuid, p_agreed, p_charges, p_reason);
EXCEPTION WHEN OTHERS THEN
  RETURN jsonb_build_object('error', SQLERRM);
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510);
  IF r->>'outcome' <> 'matches_advertised' OR (r->>'advertised_cents')::bigint <> 3299510
     OR r->>'evidence_basis' <> 'dealer_page_observation' OR (r->>'blocks_finalization')::boolean
     OR (r->>'mandatory_charges_cents')::bigint <> 49900 THEN
    RAISE EXCEPTION 'FAILED exact match (newest fresh observation, cents): %', r;
  END IF;
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3199510);
  IF r->>'outcome' <> 'below_advertised' OR (r->>'difference_cents')::bigint <> -100000 OR (r->>'blocks_finalization')::boolean THEN
    RAISE EXCEPTION 'FAILED negotiated reduction: %', r;
  END IF;
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299511, 'General manager approved the increase in writing');
  IF r->>'outcome' <> 'above_advertised' OR NOT (r->>'blocks_finalization')::boolean THEN
    RAISE EXCEPTION 'FAILED a reason legitimised an increase: %', r;
  END IF;
  IF NOT (public.fi_price_blocks('30000000-0000-4000-8000-000000000001')->>'blocks_finalization')::boolean THEN
    RAISE EXCEPTION 'FAILED latest reconciliation does not decide';
  END IF;
  RAISE NOTICE 'ok  match, reduction and increase classified in cents; an increase always blocks';
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000002', 4100000);
  IF r->>'outcome' <> 'no_website_evidence' OR r->>'evidence_basis' <> 'feed_reference_only'
     OR r->>'advertised_cents' IS NOT NULL OR (r->>'feed_reference_cents')::bigint <> 4100000
     OR NOT (r->>'blocks_finalization')::boolean THEN
    RAISE EXCEPTION 'FAILED feed price treated as website proof: %', r;
  END IF;
  r := pg_temp.rec('30000000-0000-4000-8000-000000000002', 4100000, 'Site outage; dealer printout dated today on file');
  IF (r->>'blocks_finalization')::boolean THEN RAISE EXCEPTION 'FAILED documented resolution not accepted: %', r; END IF;
  r := pg_temp.rec('30000000-0000-4000-8000-000000000002', 4100000, 'ok');
  IF NOT (r->>'blocks_finalization')::boolean THEN RAISE EXCEPTION 'FAILED a token reason cleared missing evidence'; END IF;
  RAISE NOTICE 'ok  feed price is reference only; missing evidence needs a documented resolution';
END $$;

DO $$
DECLARE r jsonb;
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510);
  IF r->>'error' <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED salesperson recorded a reconciliation: %', r; END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000003', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510);
  IF r->>'error' <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED other tenant recorded a reconciliation: %', r; END IF;
  IF (public.fi_price_blocks('30000000-0000-4000-8000-000000000001')->>'reconciled')::boolean THEN
    RAISE EXCEPTION 'FAILED other tenant can read the reconciliation state';
  END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510, NULL, '[{"label":"Doc fee","cents":499.5}]');
  IF r->>'error' <> 'mandatory_charges_invalid' THEN RAISE EXCEPTION 'FAILED fractional cents accepted: %', r; END IF;
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510, NULL, '[{"label":"","cents":100}]');
  IF r->>'error' <> 'mandatory_charges_invalid' THEN RAISE EXCEPTION 'FAILED unlabeled charge accepted: %', r; END IF;
  RAISE NOTICE 'ok  finance roles of the same tenant only; charges must be labeled whole cents';
END $$;

DO $$
DECLARE r jsonb; n int;
BEGIN
  PERFORM set_config('test.enforced', 'on', false);
  PERFORM set_config('test.instance', '70000000-0000-4000-8000-000000000001', false);
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  r := pg_temp.rec('30000000-0000-4000-8000-000000000001', 3299510);
  IF r->>'outcome' <> 'no_website_evidence' THEN RAISE EXCEPTION 'FAILED prior-episode price used as evidence: %', r; END IF;
  PERFORM set_config('test.enforced', '', false);
  BEGIN
    UPDATE public.deal_price_reconciliations SET agreed_cents = 1;
    RAISE EXCEPTION 'FAILED reconciliation editable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  SELECT count(*) INTO n FROM public.evidence_ledger WHERE source_table = 'deal_price_reconciliations';
  IF n <> (SELECT count(*) FROM public.deal_price_reconciliations) THEN RAISE EXCEPTION 'FAILED reconciliations not in the ledger'; END IF;
  RAISE NOTICE 'ok  current episode only when enforced; reconciliations are append-only and ledgered';
END $$;

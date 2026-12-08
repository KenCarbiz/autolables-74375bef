-- Behaviour of 20261207110000_signing_evidence_checks.sql (main's drizzle 0031
-- refusals kept on this branch's record_customer_signing). Runs on a fresh
-- addendum so it does not depend on 10_behaviour.sql.
SET session_replication_role = replica;
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_state, vehicle_price, products_snapshot) VALUES
  ('a0000000-0000-4000-8000-000000000009', '00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332076', 'CT', 52000,
   '[{"id":"p-doc","name":"Documentation Fee","badge_type":"installed","price":85}]');
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.ev(p_sig text, p_hash text, p_consent jsonb) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.record_customer_signing(
    (SELECT signing_token::text FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000009'),
    'customer', 'Pat Buyer', NULL, NULL, p_sig, 'type', NULL, 'agent', NULL, p_hash, p_consent,
    (SELECT jsonb_build_object('products_snapshot', products_snapshot, 'vehicle_price', vehicle_price)
       FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000009'),
    '{"optional_selections":{}}'::jsonb, NULL, NULL);
  RETURN 'ok';
EXCEPTION WHEN others THEN RETURN SQLERRM;
END $$;

DO $$
DECLARE r text;
BEGIN
  r := pg_temp.ev('   ', 'h', '{}'::jsonb);
  IF r <> 'signature data is required' THEN RAISE EXCEPTION 'FAILED blank signature accepted: %', r; END IF;
  r := pg_temp.ev('sig', NULL, '{}'::jsonb);
  IF r <> 'customer consent and content evidence are required' THEN RAISE EXCEPTION 'FAILED missing content hash accepted: %', r; END IF;
  r := pg_temp.ev('sig', 'h', NULL);
  IF r <> 'customer consent and content evidence are required' THEN RAISE EXCEPTION 'FAILED missing e-sign consent accepted: %', r; END IF;
  r := pg_temp.ev('sig', 'h', '[]'::jsonb);
  IF r <> 'customer consent and content evidence are required' THEN RAISE EXCEPTION 'FAILED non-object consent accepted: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.addendum_signings s WHERE s.addendum_id = 'a0000000-0000-4000-8000-000000000009') THEN
    RAISE EXCEPTION 'FAILED a refused signing left a row';
  END IF;
  r := pg_temp.ev('sig', 'h', '{}'::jsonb);
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED complete evidence refused: %', r; END IF;
  RAISE NOTICE 'ok  evidence checks: blank signature, missing hash or consent refused; complete evidence signs';
END $$;

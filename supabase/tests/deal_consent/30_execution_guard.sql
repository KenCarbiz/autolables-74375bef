-- Behaviour of 20261208120000_signing_paths_under_execution_guard.sql: the
-- branch's record_customer_signing signs under main's execution guard
-- (drizzle 0033) and carries main's staff attribution (drizzle 0035).
SET session_replication_role = replica;
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_state, vehicle_price, products_snapshot) VALUES
  ('a0000000-0000-4000-8000-000000000031', '00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332031', 'CT', 52000,
   '[{"id":"p-doc","name":"Documentation Fee","badge_type":"installed","price":85}]'),
  ('a0000000-0000-4000-8000-000000000032', '00000000-0000-0000-0000-0000000000a1', '5N1AL1F83VC332032', 'CT', 52000,
   '[{"id":"p-doc","name":"Documentation Fee","badge_type":"installed","price":85}]');
SET session_replication_role = origin;

CREATE FUNCTION pg_temp.sign(p_id uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.record_customer_signing(
    (SELECT signing_token::text FROM public.addendums WHERE id = p_id),
    'customer', 'Pat Buyer', NULL, NULL, 'sig', 'type', NULL, 'agent', NULL, 'h', '{"accepted":true}'::jsonb,
    (SELECT jsonb_build_object('products_snapshot', products_snapshot, 'vehicle_price', vehicle_price)
       FROM public.addendums WHERE id = p_id),
    '{"optional_selections":{}}'::jsonb, NULL, NULL);
  RETURN 'ok';
EXCEPTION WHEN others THEN RETURN SQLERRM;
END $$;

DO $$
DECLARE r text; a jsonb; u uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_enforce_price_verified' AND NOT tgisinternal) THEN
    RAISE EXCEPTION 'FAILED main execution guard is not installed';
  END IF;
  BEGIN
    UPDATE public.addendums SET status = 'signed', customer_signature_data = 'x', customer_signed_at = now(),
      content_hash = 'h', esign_consent = '{}'::jsonb WHERE id = 'a0000000-0000-4000-8000-000000000032';
    RAISE EXCEPTION 'FAILED guard let a direct update execute an addendum';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  PERFORM set_config('test.uid', '', false);
  r := pg_temp.sign('a0000000-0000-4000-8000-000000000031');
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED customer-link signing refused under the guard: %', r; END IF;
  IF (SELECT status FROM public.addendums WHERE id = 'a0000000-0000-4000-8000-000000000031') <> 'signed' THEN
    RAISE EXCEPTION 'FAILED addendum not executed';
  END IF;
  SELECT details, user_id INTO a, u FROM public.audit_log
   WHERE action = 'addendum_signed' AND entity_id = 'a0000000-0000-4000-8000-000000000031';
  IF a->>'capture_channel' IS DISTINCT FROM 'customer_link' OR u IS NOT NULL OR a ? 'deal_version_id' IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED customer-link attribution or deal version missing: % %', a, u;
  END IF;

  PERFORM set_config('test.uid', 'b0000000-0000-4000-8000-0000000000f1', false);
  r := pg_temp.sign('a0000000-0000-4000-8000-000000000032');
  PERFORM set_config('test.uid', '', false);
  IF r <> 'ok' THEN RAISE EXCEPTION 'FAILED staff-session signing refused under the guard: %', r; END IF;
  SELECT details, user_id INTO a, u FROM public.audit_log
   WHERE action = 'addendum_signed' AND entity_id = 'a0000000-0000-4000-8000-000000000032';
  IF a->>'capture_channel' IS DISTINCT FROM 'staff_session' OR u IS DISTINCT FROM 'b0000000-0000-4000-8000-0000000000f1'
     OR a->>'captured_by_user_id' IS DISTINCT FROM 'b0000000-0000-4000-8000-0000000000f1' THEN
    RAISE EXCEPTION 'FAILED staff attribution missing: % %', a, u;
  END IF;
  RAISE NOTICE 'ok  under main''s guard: direct execution refused; link and staff signings execute with attribution';
END $$;

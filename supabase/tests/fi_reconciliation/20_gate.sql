-- Behaviour tests for 20261207020000_fi_price_gate.sql (runs after 10_behaviour).
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000009', 'general_manager');
-- A revision of addendum ...001, whose earlier checks therefore no longer decide clearance.
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, revised_from_id) VALUES
  ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', '30000000-0000-4000-8000-000000000001');

CREATE FUNCTION pg_temp.sign(p_add text, p_type text DEFAULT 'customer') RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.addendum_signings (tenant_id, addendum_id, vin, signer_type)
  VALUES ('10000000-0000-4000-8000-000000000001', p_add::uuid, '1HGCM82633A004352', p_type);
  RETURN 'signed';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.approve(p_rec uuid, p_reason text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.fi_approve_price_reconciliation(p_rec, p_reason);
  RETURN 'approved';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.clearance() RETURNS text LANGUAGE sql AS $$
  SELECT state || ':' || array_to_string(reason_codes, ',') FROM public.vehicle_delivery_clearance
   WHERE tenant_id = '10000000-0000-4000-8000-000000000001' AND vin = '1HGCM82633A004352';
$$;

DO $$
DECLARE r jsonb; v text; rec uuid;
BEGIN
  SET LOCAL session_replication_role = replica;
  DELETE FROM public.addendum_signings;
  SET LOCAL session_replication_role = origin;

  -- No reconciliation: not blocked by this gate.
  v := pg_temp.sign('30000000-0000-4000-8000-000000000009');
  IF v <> 'signed' THEN RAISE EXCEPTION 'FAILED unreconciled deal was blocked: %', v; END IF;

  -- Above the advertised price: signing refused and clearance blocked.
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  r := public.fi_record_price_reconciliation('30000000-0000-4000-8000-000000000009', 3399510, '[]'::jsonb, NULL);
  IF r->>'outcome' <> 'above_advertised' THEN RAISE EXCEPTION 'FAILED setup: %', r; END IF;
  rec := (r->>'id')::uuid;
  v := pg_temp.sign('30000000-0000-4000-8000-000000000009');
  IF v NOT LIKE 'price_reconciliation_blocked%' THEN RAISE EXCEPTION 'FAILED customer signed over a blocking check: %', v; END IF;
  v := pg_temp.sign('30000000-0000-4000-8000-000000000009', 'cobuyer');
  IF v NOT LIKE 'price_reconciliation_blocked%' THEN RAISE EXCEPTION 'FAILED co-buyer signed over a blocking check: %', v; END IF;
  IF pg_temp.clearance() <> 'blocked_failed_items:PRICE_RECONCILIATION_BLOCKED' THEN
    RAISE EXCEPTION 'FAILED clearance not blocked: %', pg_temp.clearance();
  END IF;
  IF (public.fi_price_blocks('30000000-0000-4000-8000-000000000009')->>'blocks_finalization')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FAILED fi_price_blocks disagrees';
  END IF;
  RAISE NOTICE 'ok  a blocking price check stops customer and co-buyer signing and delivery clearance';

  -- Approval: wrong role, same person, short reason all refused.
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
  IF pg_temp.approve(rec, 'Customer added a paid accessory at the desk') <> 'not_authorized' THEN RAISE EXCEPTION 'FAILED salesperson approved'; END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
    ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'general_manager');
  IF pg_temp.approve(rec, 'Customer added a paid accessory at the desk') <> 'approver_must_differ_from_recorder' THEN
    RAISE EXCEPTION 'FAILED recorder approved their own reconciliation';
  END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000009', false);
  IF pg_temp.approve(rec, 'ok') <> 'approval_reason_required' THEN RAISE EXCEPTION 'FAILED short reason accepted'; END IF;
  v := pg_temp.approve(rec, 'Customer added a paid accessory at the desk; buyer order signed');
  IF v <> 'approved' THEN RAISE EXCEPTION 'FAILED documented approval refused: %', v; END IF;
  IF pg_temp.approve(rec, 'Customer added a paid accessory at the desk; second try') = 'approved' THEN RAISE EXCEPTION 'FAILED approved twice'; END IF;
  v := pg_temp.sign('30000000-0000-4000-8000-000000000009');
  IF v <> 'signed' THEN RAISE EXCEPTION 'FAILED approved deal still blocked: %', v; END IF;
  IF pg_temp.clearance() <> 'cleared_for_delivery:' THEN RAISE EXCEPTION 'FAILED clearance not restored: %', pg_temp.clearance(); END IF;
  RAISE NOTICE 'ok  only a different authorized manager with a documented reason clears the block';

  -- A newer blocking reconciliation blocks again; the old approval does not carry over.
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  PERFORM public.fi_record_price_reconciliation('30000000-0000-4000-8000-000000000009', 3499510, '[]'::jsonb, NULL);
  v := pg_temp.sign('30000000-0000-4000-8000-000000000009');
  IF v NOT LIKE 'price_reconciliation_blocked%' THEN RAISE EXCEPTION 'FAILED old approval carried to a new check: %', v; END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000009', false);
  IF pg_temp.approve(rec, 'Trying to approve a superseded reconciliation') = 'approved' THEN RAISE EXCEPTION 'FAILED superseded approval'; END IF;
  -- Dealer staff signatures (installers, managers) are not customer signing.
  IF pg_temp.sign('30000000-0000-4000-8000-000000000009', 'dealer') <> 'signed' THEN RAISE EXCEPTION 'FAILED dealer signature blocked'; END IF;
  BEGIN
    UPDATE public.deal_price_reconciliation_approvals SET reason = 'x';
    RAISE EXCEPTION 'FAILED approval editable';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'ok  a new check needs its own approval; approvals are append-only; dealer signatures unaffected';
END $$;

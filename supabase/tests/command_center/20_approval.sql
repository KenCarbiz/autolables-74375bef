-- An approved price difference leaves the price exceptions and counts as
-- delivery ready (20261207030000).
DO $$
DECLARE s jsonb; r uuid;
BEGIN
  INSERT INTO public.deal_price_reconciliations (tenant_id, addendum_id, vin, outcome, blocks_finalization)
  VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'VIN0000000000000B', 'above_advertised', true)
  RETURNING id INTO r;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  IF (s->'kpis'->>'delivery_ready')::int <> 0 OR jsonb_array_length(s->'exceptions'->'price_mismatch') <> 2 THEN
    RAISE EXCEPTION 'FAILED an unapproved blocking check must stay an exception and not delivery ready: %', s;
  END IF;
  INSERT INTO public.deal_price_reconciliation_approvals (tenant_id, reconciliation_id, addendum_id, vin, approved_by, approver_role, reason)
  VALUES ('10000000-0000-4000-8000-000000000001', r, '30000000-0000-4000-8000-000000000002', 'VIN0000000000000B',
          '20000000-0000-4000-8000-000000000009', 'gsm', 'Customer added a dealer-installed hitch after the ad');
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  IF (s->'kpis'->>'delivery_ready')::int <> 1 OR jsonb_array_length(s->'exceptions'->'price_mismatch') <> 1 THEN
    RAISE EXCEPTION 'FAILED an approved difference must leave the exceptions and count as delivery ready: %', s;
  END IF;
  RAISE NOTICE 'ok  an approved price difference is resolved in the Command Center';
END $$;

-- Behaviour tests for 20261207010000_command_center.sql.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'general_manager'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'detail'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'finance_manager'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000004', 'general_manager');
INSERT INTO public.tenant_members (tenant_id, user_id, role, accepted_at) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000005', 'general_manager', NULL);

INSERT INTO public.vehicle_listings (tenant_id, vin, status) VALUES
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000A', 'published'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000B', 'published'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000C', 'archived'),
  ('10000000-0000-4000-8000-000000000002', 'VIN0000000000000Z', 'published');
INSERT INTO public.vehicle_lifecycle (tenant_id, vin, state, state_changed_at) VALUES
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000A', 'WAITING_FOR_MANAGER_DECISION', now() - interval '30 hours'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000B', 'DETAIL_PENDING', now() - interval '2 hours'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000D', 'K208_IN_PROGRESS', now() - interval '5 hours'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000E', 'RETAIL_READY', now());
INSERT INTO public.vehicle_delivery_clearance (tenant_id, vin, state) VALUES
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000A', 'blocked_failed_items'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000C', 'blocked_failed_items'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000B', 'cleared_for_delivery');
INSERT INTO public.install_blocks VALUES ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000B');
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, lifecycle_status, customer_signed_at, price_verification_status, price_verification_delta) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'VIN0000000000000A', 'awaiting_customer', NULL, 'mismatch', 250),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'VIN0000000000000B', 'fully_executed', now(), 'verified', 0),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', 'VIN0000000000000E', 'fully_executed', now(), 'verified', 0);
UPDATE public.addendums SET revision_required_at = now(), revision_reason = 'Service contract price changed'
 WHERE id = '30000000-0000-4000-8000-000000000003';
INSERT INTO public.deal_price_reconciliations (tenant_id, addendum_id, vin, outcome, blocks_finalization) VALUES
  ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'VIN0000000000000B', 'above_advertised', true);
INSERT INTO public.vehicle_reappearance_reviews (tenant_id, vin, status) VALUES
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000F', 'open'),
  ('10000000-0000-4000-8000-000000000001', 'VIN0000000000000G', 'resolved');
INSERT INTO public.dealer_stores (id, tenant_id) VALUES ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001');
INSERT INTO public.inventory_store_snapshots (store_id, status, reason) VALUES
  ('40000000-0000-4000-8000-000000000001', 'held', 'shrink_guard'),
  ('40000000-0000-4000-8000-000000000001', 'applied', NULL);

DO $$
DECLARE s jsonb; k jsonb;
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  k := s->'kpis';
  IF (k->>'inventory')::int <> 2 OR (k->>'get_ready')::int <> 3 OR (k->>'awaiting_approval')::int <> 1
     OR (k->>'safety_pending')::int <> 1 OR (k->>'detail_pending')::int <> 1 OR (k->>'installation_proof')::int <> 1
     OR (k->>'consent_pending')::int <> 1 OR (k->>'delivery_ready')::int <> 0 THEN
    RAISE EXCEPTION 'FAILED manager KPIs wrong: %', k;
  END IF;
  IF jsonb_array_length(s->'queues') <> 3 OR (s->'queues'->0->>'vin') <> 'VIN0000000000000A'
     OR (s->'queues'->0->>'department') <> 'used_car_manager' OR (s->'queues'->0->>'age_hours')::int < 29 THEN
    RAISE EXCEPTION 'FAILED queues not oldest-first with departments: %', s->'queues';
  END IF;
  IF jsonb_array_length(s->'exceptions'->'price_mismatch') <> 2
     OR jsonb_array_length(s->'exceptions'->'installation_evidence_missing') <> 1
     OR jsonb_array_length(s->'exceptions'->'reconsent_required') <> 1
     OR jsonb_array_length(s->'exceptions'->'feed_conflicts') <> 2 THEN
    RAISE EXCEPTION 'FAILED exceptions wrong: %', s->'exceptions';
  END IF;
  RAISE NOTICE 'ok  manager sees all eight tiles, oldest-first department queues and the four exception lists';
END $$;

DO $$
DECLARE s jsonb;
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  IF s->'kpis'->>'detail_pending' <> '1' OR s->'kpis'->>'installation_proof' <> '1'
     OR (s->'kpis'->'inventory') <> 'null'::jsonb OR (s->'kpis'->'consent_pending') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAILED detail role tiles: %', s->'kpis';
  END IF;
  IF jsonb_array_length(s->'queues') <> 1 OR s->'queues'->0->>'department' <> 'detail' THEN
    RAISE EXCEPTION 'FAILED detail role saw other departments: %', s->'queues';
  END IF;
  IF (s->'exceptions'->'price_mismatch') <> 'null'::jsonb OR (s->'exceptions'->'feed_conflicts') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAILED detail role saw deal or feed exceptions';
  END IF;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000003', false);
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  IF jsonb_array_length(s->'queues') <> 0 OR jsonb_array_length(s->'exceptions'->'price_mismatch') <> 2
     OR (s->'kpis'->'get_ready') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAILED finance role scope: %', s;
  END IF;
  RAISE NOTICE 'ok  department roles get only their own tiles, queues and exceptions; the rest is null, not zero';
END $$;

DO $$
BEGIN
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000004', false);
  BEGIN
    PERFORM public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAILED another tenant read the Command Center';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'not_a_member' THEN RAISE; END IF;
  END;
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000005', false);
  BEGIN
    PERFORM public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
    RAISE EXCEPTION 'FAILED an unaccepted invite read the Command Center';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'not_a_member' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'ok  other tenants and unaccepted invites are refused';
END $$;

DO $$
DECLARE s jsonb;
BEGIN
  UPDATE public.vehicle_lifecycle SET state = 'RETAIL_READY', state_changed_at = now() WHERE vin = 'VIN0000000000000B';
  DELETE FROM public.install_blocks;
  UPDATE public.vehicle_reappearance_reviews SET status = 'resolved';
  INSERT INTO public.deal_price_reconciliations (tenant_id, addendum_id, vin, outcome, blocks_finalization) VALUES
    ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'VIN0000000000000B', 'below_advertised', false);
  PERFORM set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);
  s := public.command_center_snapshot('10000000-0000-4000-8000-000000000001');
  IF (s->'kpis'->>'detail_pending')::int <> 0 OR (s->'kpis'->>'installation_proof')::int <> 0
     OR jsonb_array_length(s->'exceptions'->'installation_evidence_missing') <> 0
     OR jsonb_array_length(s->'exceptions'->'feed_conflicts') <> 1
     OR (s->'kpis'->>'delivery_ready')::int <> 1 OR jsonb_array_length(s->'exceptions'->'price_mismatch') <> 1 THEN
    RAISE EXCEPTION 'FAILED items did not leave their queues when the work was done: %', s;
  END IF;
  RAISE NOTICE 'ok  queues resolve themselves when the underlying work is done';
END $$;

-- Behaviour of autofilm_ownership_apply over the foundation stand-in.
-- Each check raises on failure; the runner prints ok lines.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.ev(p_id text, p_type text, p_sale text, p_vin text,
  p_tenant text DEFAULT 'a0000000-0000-4000-8000-000000000001', p_rooftop text DEFAULT 'f0000000-0000-4000-8000-000000000001',
  p_sold text DEFAULT '2026-12-01T15:00:00Z', p_delivered text DEFAULT NULL, p_rev int DEFAULT 1) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('event_id', p_id, 'event_type', p_type, 'tenant_id', p_tenant, 'rooftop_id', p_rooftop,
    'sale_ref', p_sale, 'customer_ref', 'cust-' || p_sale, 'vin', p_vin, 'revision', p_rev, 'sold_at', p_sold, 'delivered_at', p_delivered)) $$;
CREATE OR REPLACE FUNCTION pg_temp.apply(p jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  r := public.autofilm_ownership_apply(p);
  RESET ROLE;
  RETURN r;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.state(p_vin text) RETURNS text LANGUAGE sql AS $$
  SELECT custody_state FROM public.vehicle_instances WHERE vin = p_vin ORDER BY created_at DESC LIMIT 1 $$;

INSERT INTO public.tenants VALUES ('a0000000-0000-4000-8000-000000000001'), ('b0000000-0000-4000-8000-000000000002');
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES
  ('a0000000-0000-4000-8000-000000000001', '5N1AL1F83VC332076'),
  ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100001'),
  ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100003'),
  ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100004'),
  ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100005');

-- 1. Tenancy comes from an enabled connection, never the VIN.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076'));
  PERFORM pg_temp.ok(r->>'code' = 'connection_not_enabled' AND pg_temp.state('5N1AL1F83VC332076') = 'in_stock', 'no connection: rejected, custody unchanged');
END $$;
INSERT INTO public.autofilm_ownership_connections (tenant_id, autofilm_rooftop_id, enabled) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000001', false),
  ('b0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000002', true);
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076'));
  PERFORM pg_temp.ok(r->>'code' = 'connection_not_enabled', 'disabled connection: rejected');
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076', p_rooftop => 'f0000000-0000-4000-8000-000000000002'));
  PERFORM pg_temp.ok(r->>'code' = 'connection_not_enabled', 'another tenant''s rooftop id: rejected');
END $$;
UPDATE public.autofilm_ownership_connections SET enabled = true;

-- 2. Malformed input never reaches custody.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('m1', 'sale.recorded', 'S1', 'BADVIN'));
  PERFORM pg_temp.ok(r->>'code' = 'malformed', 'bad VIN: malformed');
  r := pg_temp.apply(pg_temp.ev('m2', 'delivery.confirmed', 'S1', '5N1AL1F83VC332076'));
  PERFORM pg_temp.ok(r->>'code' = 'malformed', 'delivery without delivered_at: malformed');
  r := pg_temp.apply(pg_temp.ev('m3', 'sale.recorded', 'S1', '5N1AL1F83VC332076', p_delivered => '2026-12-02T15:00:00Z'));
  PERFORM pg_temp.ok(r->>'code' = 'malformed', 'sale carrying delivered_at: malformed');
END $$;

-- 3. Sale -> Sold pending delivery, once.
DO $$ DECLARE r jsonb; n int; BEGIN
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076'));
  PERFORM pg_temp.ok(r->>'status' = 'applied' AND r->>'ownership_state' = 'sold_pending_delivery' AND pg_temp.state('5N1AL1F83VC332076') = 'sold', 'sale: Sold pending delivery');
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076'));
  SELECT count(*) INTO n FROM public.vehicle_custody_milestones WHERE vin = '5N1AL1F83VC332076';
  PERFORM pg_temp.ok((r->>'replay')::boolean AND r->>'status' = 'applied' AND n = 1, 'sale replay: same receipt, one milestone');
  r := pg_temp.apply(pg_temp.ev('s1', 'sale.recorded', 'S1', '5N1AL1F83VC332076', p_sold => '2026-12-01T16:00:00Z'));
  PERFORM pg_temp.ok(r->>'code' = 'event_id_reused', 'same event id, different body: conflict');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.vehicle_ownership_links), 'sale alone creates no ownership link');
END $$;

-- 4. Confirmed delivery -> Retired to Ownership; replays keep one vehicle, one link.
DO $$ DECLARE r jsonb; n int; l int; BEGIN
  r := pg_temp.apply(pg_temp.ev('d1', 'delivery.confirmed', 'S1', '5N1AL1F83VC332076', p_delivered => '2026-12-02T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'status' = 'applied' AND r->>'ownership_state' = 'retired_to_ownership' AND pg_temp.state('5N1AL1F83VC332076') = 'delivered', 'delivery: Retired to Ownership');
  r := pg_temp.apply(pg_temp.ev('d1', 'delivery.confirmed', 'S1', '5N1AL1F83VC332076', p_delivered => '2026-12-02T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok((r->>'replay')::boolean, 'delivery replay: same receipt');
  r := pg_temp.apply(pg_temp.ev('d1-again', 'delivery.confirmed', 'S1', '5N1AL1F83VC332076', p_delivered => '2026-12-02T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'status' = 'already' AND r->>'ownership_state' = 'retired_to_ownership', 'delivery resent under a new id: already');
  r := pg_temp.apply(pg_temp.ev('s1-late', 'sale.recorded', 'S1', '5N1AL1F83VC332076'));
  PERFORM pg_temp.ok(r->>'status' = 'already', 'late sale after delivery: already, nothing moves');
  SELECT count(*) INTO n FROM public.vehicle_custody_milestones WHERE vin = '5N1AL1F83VC332076' AND milestone = 'delivered';
  SELECT count(*) INTO l FROM public.vehicle_ownership_links WHERE vin = '5N1AL1F83VC332076';
  PERFORM pg_temp.ok(n = 1 AND l = 1, 'one delivered milestone, one ownership link');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.vehicle_instances WHERE vin = '5N1AL1F83VC332076') = 1, 'one vehicle episode');
END $$;

-- 5. Out of order: delivery before its sale records Sold then Delivered atomically.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('d2', 'delivery.confirmed', 'S2', 'JN1BJ1AW4PW100001', p_delivered => '2026-12-02T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'status' = 'applied' AND pg_temp.state('JN1BJ1AW4PW100001') = 'delivered'
    AND (SELECT array_agg(milestone ORDER BY seq) FROM public.vehicle_custody_milestones WHERE vin = 'JN1BJ1AW4PW100001') = ARRAY['sold','delivered'],
    'delivery first: sold then delivered');
END $$;

-- 6. No current episode: unmatched, retried later, applied once the car exists.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('s9', 'sale.recorded', 'S9', 'JN1BJ1AW4PW100009'));
  PERFORM pg_temp.ok(r->>'status' = 'unmatched' AND r->>'code' = 'no_current_episode', 'unknown VIN: unmatched');
  INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100009');
  r := pg_temp.apply(pg_temp.ev('s9', 'sale.recorded', 'S9', 'JN1BJ1AW4PW100009'));
  PERFORM pg_temp.ok(r->>'status' = 'applied' AND pg_temp.state('JN1BJ1AW4PW100009') = 'sold', 'retry after the car arrives: applied');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.autofilm_ownership_events WHERE event_id = 's9') = 2, 'both attempts kept as history');
END $$;

-- 7. Another sale owns the episode: conflict, custody untouched.
DO $$ DECLARE r jsonb; BEGIN
  PERFORM pg_temp.apply(pg_temp.ev('s3', 'sale.recorded', 'S3', 'JN1BJ1AW4PW100003'));
  r := pg_temp.apply(pg_temp.ev('d3x', 'delivery.confirmed', 'S3X', 'JN1BJ1AW4PW100003', p_delivered => '2026-12-02T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'code' = 'episode_sold_on_another_sale' AND pg_temp.state('JN1BJ1AW4PW100003') = 'sold', 'delivery from another sale: conflict');
END $$;

-- 8. Out-of-order time: a delivery dated before the sale never moves custody.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('d3', 'delivery.confirmed', 'S3', 'JN1BJ1AW4PW100003', p_delivered => '2026-11-30T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'status' = 'conflict' AND r->>'code' = 'stale_occurred_at' AND pg_temp.state('JN1BJ1AW4PW100003') = 'sold', 'delivery dated before the sale: refused');
END $$;

-- 9. Emergency hold: held, retried, then applied.
DO $$ DECLARE r jsonb; BEGIN
  PERFORM set_config('test.hold', 'on', false);
  r := pg_temp.apply(pg_temp.ev('s4', 'sale.recorded', 'S4', 'JN1BJ1AW4PW100004'));
  PERFORM pg_temp.ok(r->>'status' = 'held' AND pg_temp.state('JN1BJ1AW4PW100004') = 'in_stock', 'emergency hold: held');
  PERFORM set_config('test.hold', 'off', false);
  r := pg_temp.apply(pg_temp.ev('s4', 'sale.recorded', 'S4', 'JN1BJ1AW4PW100004'));
  PERFORM pg_temp.ok(r->>'status' = 'applied', 'hold cleared: applied on retry');
END $$;

-- 10. Reacquisition: the old link stays, the new episode gets its own.
DO $$ DECLARE r jsonb; BEGIN
  INSERT INTO public.vehicle_instances (tenant_id, vin, opened_reason, previous_instance_id)
  SELECT tenant_id, vin, 'reacquisition', id FROM public.vehicle_instances WHERE vin = '5N1AL1F83VC332076';
  r := pg_temp.apply(pg_temp.ev('d5', 'delivery.confirmed', 'S5', '5N1AL1F83VC332076', p_sold => '2026-12-05T15:00:00Z', p_delivered => '2026-12-06T15:00:00Z', p_rev => 2));
  PERFORM pg_temp.ok(r->>'status' = 'applied'
    AND (SELECT count(DISTINCT instance_id) FROM public.vehicle_ownership_links WHERE vin = '5N1AL1F83VC332076') = 2,
    'reacquired car: second episode, second link, first kept');
END $$;

-- 11. Another tenant's connection cannot reach this tenant's car.
DO $$ DECLARE r jsonb; BEGIN
  r := pg_temp.apply(pg_temp.ev('x1', 'sale.recorded', 'X1', 'JN1BJ1AW4PW100005', p_tenant => 'b0000000-0000-4000-8000-000000000002', p_rooftop => 'f0000000-0000-4000-8000-000000000002'));
  PERFORM pg_temp.ok(r->>'status' = 'unmatched' AND pg_temp.state('JN1BJ1AW4PW100005') = 'in_stock', 'cross-tenant VIN: unmatched, untouched');
END $$;

-- 12. Only the service role may apply; history is append-only; staff read their own tenant only.
DO $$ BEGIN
  BEGIN PERFORM public.autofilm_ownership_apply(pg_temp.ev('z', 'sale.recorded', 'Z', 'JN1BJ1AW4PW100005'));
    RAISE EXCEPTION 'FAILED: owner role applied';
  EXCEPTION WHEN others THEN PERFORM pg_temp.ok(SQLERRM = 'not_authorized', 'non-service caller: not_authorized'); END;
  BEGIN SET LOCAL ROLE authenticated; PERFORM public.autofilm_ownership_apply('{}'::jsonb); RESET ROLE;
    RAISE EXCEPTION 'FAILED: authenticated executed';
  EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; PERFORM pg_temp.ok(true, 'authenticated has no EXECUTE'); END;
  BEGIN UPDATE public.autofilm_ownership_events SET status = 'applied';
    RAISE EXCEPTION 'FAILED: ledger updated';
  EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true, 'ledger is append-only'); END;
  BEGIN DELETE FROM public.vehicle_ownership_links;
    RAISE EXCEPTION 'FAILED: link deleted';
  EXCEPTION WHEN check_violation THEN PERFORM pg_temp.ok(true, 'ownership links are append-only'); END;
END $$;
INSERT INTO public.tenant_members VALUES ('b0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-0000000000bb');
DO $$ DECLARE n int; BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"c0000000-0000-4000-8000-0000000000bb","role":"authenticated"}', true);
  SET LOCAL ROLE authenticated;
  SELECT count(*) INTO n FROM public.vehicle_ownership_links;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM pg_temp.ok(n = 0, 'staff of another tenant read no links');
END $$;

-- One tenant, several AutoFilm rooftops (after 20261208200000).
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
INSERT INTO public.vehicle_instances (tenant_id, vin) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'JN1BJ1AW4PW100009');
INSERT INTO public.autofilm_ownership_connections (tenant_id, autofilm_rooftop_id, enabled)
VALUES ('a0000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-000000000009', true);
DO $$ DECLARE n int; BEGIN
  SELECT count(*) INTO n FROM public.autofilm_ownership_connections WHERE tenant_id = 'a0000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(n = 2, 'second rooftop connects to the same tenant');
END $$;
DO $$ BEGIN
  BEGIN
    INSERT INTO public.autofilm_ownership_connections (tenant_id, autofilm_rooftop_id, enabled)
    VALUES ('b0000000-0000-4000-8000-000000000002', 'f0000000-0000-4000-8000-000000000009', true);
    RAISE EXCEPTION 'FAILED: rooftop reused by another tenant';
  EXCEPTION WHEN unique_violation THEN
    RAISE NOTICE 'ok  a rooftop cannot belong to two tenants';
  END;
END $$;
DO $$ DECLARE r jsonb; BEGIN
  SET LOCAL ROLE service_role;
  r := public.autofilm_ownership_apply(jsonb_build_object('event_id', 'mr1', 'event_type', 'sale.recorded',
    'tenant_id', 'a0000000-0000-4000-8000-000000000001', 'rooftop_id', 'f0000000-0000-4000-8000-000000000009',
    'sale_ref', 'MR1', 'vin', 'JN1BJ1AW4PW100009', 'revision', 1, 'sold_at', '2026-12-01T15:00:00Z'));
  RESET ROLE;
  PERFORM pg_temp.ok(r->>'status' = 'applied', 'sale from the second rooftop applies');
END $$;

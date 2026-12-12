-- Behaviour checks for 20261210116000 (invalidation, queue, rooftop read).
-- DISPOSABLE DATABASE ONLY. Runs after 20_custody_binding.sql on the same database.
CREATE OR REPLACE FUNCTION pg_temp.ok(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', label; END IF; RAISE NOTICE 'ok  %', label; END $$;
CREATE OR REPLACE FUNCTION pg_temp.body(p_stay uuid, p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
    'scope', jsonb_build_object('tenantId', s.tenant_id, 'storeId', s.store_id, 'instanceId', s.instance_id, 'vin', s.vin),
    'vehicle', jsonb_build_object('vin', s.vin), 'media', jsonb_build_object('hero', NULL)) || p_extra
  FROM public.mp_inventory_stays s WHERE s.id = p_stay $$;
-- Every call below runs as service_role, the only role the functions are granted to.
CREATE OR REPLACE FUNCTION pg_temp.rd(p_rooftop uuid, p_vin text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer; BEGIN SET LOCAL ROLE service_role;
  SELECT count(*) INTO n FROM public.mp_read_rooftop_snapshot(p_rooftop, p_vin); RESET ROLE; RETURN n; END $$;
-- Advances to the next revision and publishes; returns the sha or NULL.
CREATE OR REPLACE FUNCTION pg_temp.prep(p_stay uuid, p_tag text, p_ttl interval DEFAULT '10 minutes') RETURNS text LANGUAGE plpgsql AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE; rev bigint; h text;
BEGIN
  SELECT * INTO s FROM public.mp_inventory_stays WHERE id = p_stay;
  SELECT coalesce(max(revision), 0) + 1 INTO rev FROM public.mp_snapshot_state WHERE stay_id = p_stay;
  SET LOCAL ROLE service_role;
  IF NOT public.mp_advance_snapshot(s.tenant_id, s.store_id, s.id, rev, p_tag, p_tag, 'none') THEN RESET ROLE; RETURN NULL; END IF;
  h := public.mp_publish_snapshot(s.tenant_id, s.store_id, s.id, rev, p_tag, p_tag, 'none',
         pg_temp.body(p_stay, jsonb_build_object('tag', p_tag)), clock_timestamp() + p_ttl);
  RESET ROLE; RETURN h;
END $$;

INSERT INTO public.tenants VALUES ('c0000000-0000-4000-8000-000000000001'), ('d0000000-0000-4000-8000-000000000001');
INSERT INTO public.dealer_groups (id, tenant_id, name) VALUES
  ('c1000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Group C'),
  ('d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Group D');
INSERT INTO public.dealer_stores (id, group_id, tenant_id, display_name, status, subscription_status) VALUES
  ('c2000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Store C1','active','subscribed'),
  ('c2000000-0000-4000-8000-000000000002','c1000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','Store C2','active','subscribed'),
  ('d2000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Store D1','active','subscribed');
INSERT INTO public.store_inventory (id, store_id, group_id, vin, feed_price, feed_price_status) VALUES
  ('c3000000-0000-4000-8000-000000000001','c2000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','1HGCM82633A004352', 30000, 'known'),
  ('c3000000-0000-4000-8000-000000000002','c2000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','1HGCM82633A004353', 31000, 'known'),
  ('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','d1000000-0000-4000-8000-000000000001','1HGCM82633A004352', 99000, 'known');
INSERT INTO public.vehicle_instances (id, tenant_id, vin) VALUES
  ('c4000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','1HGCM82633A004352'),
  ('c4000000-0000-4000-8000-000000000002','c0000000-0000-4000-8000-000000000001','1HGCM82633A004353'),
  ('d4000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','1HGCM82633A004352');
INSERT INTO public.vehicle_listings (id, tenant_id, vin, slug, price) VALUES
  ('c5000000-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','1HGCM82633A004352','c-accord', 30000),
  ('d5000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','1HGCM82633A004352','d-accord', 99000);
CREATE TABLE IF NOT EXISTS public.autofilm_ownership_connections (autofilm_rooftop_id uuid PRIMARY KEY, tenant_id uuid NOT NULL);
INSERT INTO public.autofilm_ownership_connections VALUES ('ee000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001');
INSERT INTO public.dealer_profiles VALUES ('c0000000-0000-4000-8000-000000000001','{}'), ('d0000000-0000-4000-8000-000000000001','{}');

DO $$
DECLARE
  tc uuid := 'c0000000-0000-4000-8000-000000000001'; td uuid := 'd0000000-0000-4000-8000-000000000001';
  c1 uuid := 'c2000000-0000-4000-8000-000000000001'; c2 uuid := 'c2000000-0000-4000-8000-000000000002';
  d1 uuid := 'd2000000-0000-4000-8000-000000000001';
  rc uuid := 'ec000000-0000-4000-8000-000000000001'; rd uuid := 'ed000000-0000-4000-8000-000000000001';
  v1 text := '1HGCM82633A004352'; v2 text := '1HGCM82633A004353';
  st1 uuid; st2 uuid; std uuid; n integer; h text; rev bigint; w record; w2 record; res text; b boolean;
BEGIN
  -- Privileges.
  PERFORM pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM unnest(ARRAY['mp_snapshot_controls','mp_snapshot_outbox','mp_autofilm_rooftop_stores']) t,
      unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE']) p
    WHERE has_table_privilege(r, 'public.' || t, p)), 'queue, controls and mapping tables are closed to every API role and sandbox_exec');
  PERFORM pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p, unnest(ARRAY['anon','authenticated','sandbox_exec']) r
     WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_%' AND has_function_privilege(r, p.oid, 'EXECUTE')),
    'no mp_ function is executable by anon, authenticated or sandbox_exec');
  PERFORM pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
      ('mp_invalidate_stays','mp_on_store_inventory_change','mp_on_vehicle_listing_change','mp_on_dealer_store_change',
       'mp_on_dealer_profile_change','mp_on_custody_milestone','mp_servable_snapshots','mp_custody_seq')
      AND has_function_privilege('service_role', p.oid, 'EXECUTE')), 'internal functions are not callable by service_role');
  PERFORM pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'mp\_%' AND p.prosecdef
      AND NOT coalesce(p.proconfig, '{}') @> ARRAY['search_path=pg_catalog']), 'every SECURITY DEFINER mp_ function pins search_path');
  PERFORM pg_temp.ok((SELECT serving_paused AND producing_paused FROM public.mp_snapshot_controls), 'controls are seeded paused');
  PERFORM pg_temp.ok((SELECT p.proconfig IS NULL AND NOT p.prosecdef AND p.prolang = (SELECT oid FROM pg_language WHERE lanname = 'sql')
      FROM pg_proc p WHERE p.oid = 'public.mp_servable_snapshots()'::regprocedure),
    'the shared read gate stays inlinable (no SET clause, invoker, SQL)');

  -- Mapping.
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.ok(NOT public.mp_set_rooftop_store(rc, tc, d1, true), 'mapping refuses a store of another tenant');
  PERFORM pg_temp.ok(public.mp_set_rooftop_store(rc, tc, c1, false), 'mapping saved, not enabled');
  PERFORM pg_temp.ok(public.mp_set_rooftop_store(rd, td, d1, true), 'second tenant mapped');
  PERFORM pg_temp.ok(NOT public.mp_set_rooftop_store('ee000000-0000-4000-8000-000000000001', tc, c1, true)
    AND public.mp_set_rooftop_store('ee000000-0000-4000-8000-000000000001', td, d1, false),
    'a rooftop already tied to a tenant by the ownership handoff cannot be mapped to another tenant');
  PERFORM pg_temp.ok(public.mp_sync_open_stays(50) = 0, 'sync opens nothing while producing is paused');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_claim_snapshot_work(10, 60)) = 0, 'claim returns nothing while producing is paused');
  PERFORM public.mp_set_snapshot_controls(true, false);
  n := public.mp_sync_open_stays(50);
  RESET ROLE;
  PERFORM pg_temp.ok(n = 1 AND NOT EXISTS (SELECT 1 FROM public.mp_inventory_stays WHERE tenant_id = tc),
    'sync opens stays only for enabled rooftops');
  BEGIN
    UPDATE public.mp_autofilm_rooftop_stores SET store_id = d1 WHERE autofilm_rooftop_id = rc; b := false;
  EXCEPTION WHEN check_violation THEN b := true; END;
  PERFORM pg_temp.ok(b, 'mapping guard refuses a cross-tenant store even for a direct writer');
  SET LOCAL ROLE service_role;
  PERFORM public.mp_set_rooftop_store(rc, tc, c1, true);
  n := public.mp_sync_open_stays(50);
  PERFORM pg_temp.ok(n = 2 AND public.mp_sync_open_stays(50) = 0, 'sync opens both in-stock vehicles once');
  RESET ROLE;
  SELECT id INTO st1 FROM public.mp_inventory_stays WHERE tenant_id = tc AND vin = v1 AND closed_at IS NULL;
  SELECT id INTO st2 FROM public.mp_inventory_stays WHERE tenant_id = tc AND vin = v2 AND closed_at IS NULL;
  SELECT id INTO std FROM public.mp_inventory_stays WHERE tenant_id = td AND vin = v1 AND closed_at IS NULL;
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_snapshot_outbox WHERE stay_id IN (st1, st2, std)) = 3, 'each new stay queues its first snapshot');
  BEGIN
    UPDATE public.mp_inventory_stays SET tenant_id = td WHERE id = st1; b := false;
  EXCEPTION WHEN check_violation OR foreign_key_violation THEN b := true; END;
  PERFORM pg_temp.ok(b, 'a stay cannot be re-pointed at another tenant');

  -- Prepare and read.
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'a') IS NOT NULL AND pg_temp.prep(st2, 'a') IS NOT NULL AND pg_temp.prep(std, 'a') IS NOT NULL, 'three snapshots prepared');
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'nothing is served while serving is paused');
  SET LOCAL ROLE service_role; PERFORM public.mp_set_snapshot_controls(false, false); RESET ROLE;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 1 AND pg_temp.rd(rc, lower(v1)) = 1 AND pg_temp.rd(rc, v2) = 1, 'rooftop read serves its mapped store');
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.ok((SELECT r.tenant_id = td AND r.body #>> '{scope,tenantId}' = td::text FROM public.mp_read_rooftop_snapshot(rd, v1) r),
    'same VIN at another tenant: each rooftop reads only its own tenant');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_read_rooftop_snapshot('ef000000-0000-4000-8000-000000000001', v1)) = 0, 'unmapped rooftop reads nothing');
  PERFORM public.mp_set_rooftop_store(rc, tc, c2, true); RESET ROLE;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'rooftop mapped to a sister store does not read the first store');
  SET LOCAL ROLE service_role; PERFORM public.mp_set_rooftop_store(rc, tc, c1, false); RESET ROLE;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'disabled mapping reads nothing');
  SET LOCAL ROLE service_role; PERFORM public.mp_set_rooftop_store(rc, tc, c1, true); RESET ROLE;

  -- Drain the queue so the invalidation checks start clean.
  DELETE FROM public.mp_snapshot_outbox;

  -- Inventory change.
  SELECT revision INTO rev FROM public.mp_snapshot_state WHERE stay_id = st1;
  UPDATE public.store_inventory SET presence = presence WHERE id = 'c3000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 1 AND NOT EXISTS (SELECT 1 FROM public.mp_snapshot_outbox), 'a feed pass that changes nothing does not invalidate');
  UPDATE public.store_inventory SET feed_price = 29500 WHERE id = 'c3000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'price change: old snapshot is not served');
  PERFORM pg_temp.ok(pg_temp.rd(rc, v2) = 1 AND pg_temp.rd(rd, v1) = 1, 'other vehicle and other tenant are untouched');
  PERFORM pg_temp.ok((SELECT revision = rev + 1 AND ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id = st1)
    AND (SELECT reason = 'inventory' FROM public.mp_snapshot_outbox WHERE stay_id = st1), 'revision moved on and a refresh is queued');
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.ok(public.mp_publish_snapshot(tc, c1, st1, rev, 'a', 'a', 'none', pg_temp.body(st1, '{"tag":"a"}'), clock_timestamp() + interval '5 minutes') IS NULL
    AND NOT public.mp_advance_snapshot(tc, c1, st1, rev, 'a', 'a', 'none'), 'late worker cannot publish or advance the invalidated revision');
  RESET ROLE;

  -- Queue.
  SET LOCAL ROLE service_role;
  SELECT * INTO w FROM public.mp_claim_snapshot_work(10, 60);
  PERFORM pg_temp.ok(w.stay_id = st1 AND w.revision = rev + 1 AND NOT w.ready AND w.tenant_id = tc, 'claim hands out the queued stay with its scope');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_claim_snapshot_work(10, 60)) = 0, 'a claimed request is not handed out twice');
  RESET ROLE;
  UPDATE public.store_inventory SET feed_price = 29000 WHERE id = 'c3000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'b') IS NOT NULL, 'worker publishes a fresh revision');
  SET LOCAL ROLE service_role;
  PERFORM pg_temp.ok(public.mp_complete_snapshot_work(st1, gen_random_uuid(), w.seq, true) = 'unknown', 'completion with a foreign token is refused');
  res := public.mp_complete_snapshot_work(st1, w.claim_token, w.seq, true);
  RESET ROLE;
  PERFORM pg_temp.ok(res = 'requeued' AND EXISTS (SELECT 1 FROM public.mp_snapshot_outbox WHERE stay_id = st1 AND claim_token IS NULL),
    'a change that arrived during the work keeps the request queued');
  SET LOCAL ROLE service_role;
  SELECT * INTO w FROM public.mp_claim_snapshot_work(10, 60);
  PERFORM pg_temp.ok(public.mp_complete_snapshot_work(st1, w.claim_token, w.seq, false) = 'retry', 'failure backs off');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_claim_snapshot_work(10, 60)) = 0, 'backed-off request is not due');
  RESET ROLE;
  UPDATE public.mp_snapshot_outbox SET next_attempt_at = clock_timestamp() WHERE stay_id = st1;
  SET LOCAL ROLE service_role;
  SELECT * INTO w FROM public.mp_claim_snapshot_work(10, 60);
  PERFORM pg_temp.ok(public.mp_complete_snapshot_work(st1, w.claim_token, w.seq, true) = 'done', 'done clears the request');
  RESET ROLE;
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM public.mp_snapshot_outbox WHERE stay_id = st1) AND pg_temp.rd(rc, v1) = 1, 'queue empty and the new revision is served');

  -- Listing.
  UPDATE public.vehicle_listings SET view_count = view_count + 1, updated_at = now() WHERE id = 'c5000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 1, 'a page view does not invalidate');
  UPDATE public.vehicle_listings SET price = 28900 WHERE id = 'c5000000-0000-4000-8000-000000000001';
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0 AND pg_temp.rd(rd, v1) = 1, 'listing change invalidates that tenant''s vehicle only');
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'c') IS NOT NULL AND pg_temp.rd(rc, v1) = 1, 'republished after the listing change');

  -- Dealer settings and store status.
  UPDATE public.dealer_profiles SET settings = '{"price":"off"}' WHERE tenant_id = tc;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0 AND pg_temp.rd(rc, v2) = 0 AND pg_temp.rd(rd, v1) = 1, 'dealer settings change invalidates every vehicle of that tenant only');
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'd') IS NOT NULL AND pg_temp.prep(st2, 'd') IS NOT NULL, 'republished after the settings change');
  UPDATE public.dealer_stores SET subscription_status = 'suspended' WHERE id = c1;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'suspended store is not served');
  UPDATE public.dealer_stores SET subscription_status = 'subscribed' WHERE id = c1;
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'resubscribing does not bring the old snapshot back');
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'e') IS NOT NULL AND pg_temp.rd(rc, v1) = 1, 'a fresh snapshot is served after resubscribing');

  -- Custody: fence refuses at once, refresh queued, no state lock taken.
  DELETE FROM public.mp_snapshot_outbox;
  SELECT revision INTO rev FROM public.mp_snapshot_state WHERE stay_id = st1;
  UPDATE public.vehicle_instances SET custody_state = 'sold' WHERE id = 'c4000000-0000-4000-8000-000000000001';
  INSERT INTO public.vehicle_custody_milestones (tenant_id, instance_id, vin, milestone, from_state, to_state, occurred_at, source)
  VALUES (tc, 'c4000000-0000-4000-8000-000000000001', v1, 'sold', 'in_stock', 'sold', now(), 'staff');
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0 AND (SELECT reason = 'custody' FROM public.mp_snapshot_outbox WHERE stay_id = st1)
    AND (SELECT revision = rev FROM public.mp_snapshot_state WHERE stay_id = st1), 'sale: not served, refresh queued, revision untouched');
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'f') IS NULL, 'a sold vehicle cannot be prepared');
  UPDATE public.vehicle_instances SET custody_state = 'in_stock' WHERE id = 'c4000000-0000-4000-8000-000000000001';
  INSERT INTO public.vehicle_custody_milestones (tenant_id, instance_id, vin, milestone, from_state, to_state, occurred_at, source)
  VALUES (tc, 'c4000000-0000-4000-8000-000000000001', v1, 'sale_voided', 'sold', 'in_stock', now(), 'staff');
  PERFORM pg_temp.ok(pg_temp.rd(rc, v1) = 0, 'voided sale: the snapshot from before the sale stays fenced');
  PERFORM pg_temp.ok(pg_temp.prep(st1, 'g') IS NOT NULL AND pg_temp.rd(rc, v1) = 1, 'a snapshot prepared after the void is served');

  -- Renewal before expiry.
  DELETE FROM public.mp_snapshot_outbox;
  SET LOCAL ROLE service_role; n := public.mp_enqueue_expiring(60); RESET ROLE;
  PERFORM pg_temp.ok(n = 0, 'nothing is queued for renewal while every window is long');
  UPDATE public.mp_snapshot_content SET expires_at = clock_timestamp() + interval '30 seconds' WHERE stay_id = st1;
  SET LOCAL ROLE service_role; n := public.mp_enqueue_expiring(60); RESET ROLE;
  PERFORM pg_temp.ok(n = 1 AND (SELECT reason = 'renew' FROM public.mp_snapshot_outbox WHERE stay_id = st1) AND pg_temp.rd(rc, v1) = 1,
    'a snapshot about to lapse is queued for renewal and still served');
  SELECT revision INTO rev FROM public.mp_snapshot_state WHERE stay_id = st1;
  SET LOCAL ROLE service_role;
  h := public.mp_publish_snapshot(tc, c1, st1, rev, 'g', 'g', 'none', pg_temp.body(st1, '{"tag":"g"}'), clock_timestamp() + interval '14 minutes');
  RESET ROLE;
  PERFORM pg_temp.ok(h IS NOT NULL AND (SELECT expires_at > clock_timestamp() + interval '13 minutes' FROM public.mp_snapshot_content WHERE stay_id = st1 AND revision = rev),
    'renewal extends the window without a new revision');

  -- Generated artwork stays closed.
  SELECT revision + 1 INTO rev FROM public.mp_snapshot_state WHERE stay_id = st2;
  SET LOCAL ROLE service_role;
  PERFORM public.mp_advance_snapshot(tc, c1, st2, rev, 'h', 'h', 'm1');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(tc, c1, st2, rev, 'h', 'h', 'm1',
      pg_temp.body(st2, '{"media":{"hero":{"family":"signature-v1"}}}'), clock_timestamp() + interval '5 minutes') IS NULL
    AND public.mp_publish_snapshot(tc, c1, st2, rev, 'h', 'h', 'm1',
      pg_temp.body(st2) - 'media', clock_timestamp() + interval '5 minutes') IS NULL,
    'a body carrying generated artwork, or no media block, cannot be published');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(tc, c1, st2, rev, 'h', 'h', 'm1', pg_temp.body(st2),
      clock_timestamp() + interval '5 minutes') IS NOT NULL, 'the same revision publishes with no hero');
  RESET ROLE;

  -- Existing custody history is untouched by all of the above.
  PERFORM pg_temp.ok((SELECT count(*) FROM public.vehicle_custody_milestones WHERE tenant_id = tc) = 2
    AND (SELECT count(*) FROM public.vehicle_instances WHERE tenant_id = tc) = 2, 'no custody row was added or duplicated by the snapshot layer');
END $$;

-- MarketPASS snapshot stays over the vehicle history foundation. Each check
-- raises on failure; the runner prints the ok lines.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
-- Custody writes go through the real writer, as the integration service would.
CREATE OR REPLACE FUNCTION pg_temp.ms(p_instance uuid, p_milestone text, p_corrects uuid DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  SET LOCAL ROLE service_role;
  r := public.vehicle_history_record_milestone(p_instance, p_milestone, clock_timestamp(), NULL, 'integration', NULL,
         CASE WHEN p_corrects IS NULL THEN NULL ELSE 'test correction' END, p_corrects,
         CASE WHEN p_corrects IS NULL THEN NULL ELSE gen_random_uuid() END);
  RESET ROLE;
  RETURN (r->>'milestone_id')::uuid;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.cur(p_tenant uuid, p_store uuid, p_vin text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
  SET LOCAL ROLE service_role;
  SELECT count(*) INTO n FROM public.mp_read_current_snapshot(p_tenant, p_store, p_vin);
  RESET ROLE;
  RETURN n;
END $$;
-- The body carries the scope of the stay it was prepared for.
CREATE OR REPLACE FUNCTION pg_temp.body(p_stay uuid, p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('contractVersion','marketpass-shared-1.0.1',
    'scope', jsonb_build_object('tenantId', s.tenant_id, 'storeId', s.store_id, 'instanceId', s.instance_id, 'vin', s.vin),
    'vehicle', jsonb_build_object('vin', s.vin), 'media', jsonb_build_object('hero', NULL)) || p_extra
  FROM public.mp_inventory_stays s WHERE s.id = p_stay $$;

-- Fixtures: tenant A with two subscribed stores in one group, tenant B.
INSERT INTO public.tenants VALUES ('a0000000-0000-4000-8000-000000000001'), ('b0000000-0000-4000-8000-000000000002');
INSERT INTO public.dealer_groups (id, tenant_id, name) VALUES
  ('a1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Group A'),
  ('b1000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','Group B');
INSERT INTO public.dealer_stores (id, group_id, tenant_id, display_name, status, subscription_status) VALUES
  ('a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Store A1','active','subscribed'),
  ('a2000000-0000-4000-8000-000000000002','a1000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','Store A2','active','subscribed'),
  ('b2000000-0000-4000-8000-000000000001','b1000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000002','Store B1','active','subscribed');
INSERT INTO public.store_inventory (id, store_id, group_id, vin) VALUES
  ('a3000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','JN8AZ3CC0T9622822'),
  ('a3000000-0000-4000-8000-000000000003','a2000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','5N1AL1F83VC332076');
INSERT INTO public.vehicle_instances (id, tenant_id, vin, store_id) VALUES
  ('a4000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','JN8AZ3CC0T9622822',NULL),
  ('a4000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','5N1AL1F83VC332076','a2000000-0000-4000-8000-000000000002'),
  ('b4000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000002','JN8AZ3CC0T9622822',NULL);

-- Privileges, as the hosted defaults would leave them after the migrations.
SELECT pg_temp.ok(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['mp_inventory_stays','mp_snapshot_state','mp_snapshot_content','mp_media_objects',
      'mp_vehicle_masters','mp_background_masters','mp_media_renditions']) t,
    unnest(ARRAY['anon','authenticated','service_role']) r, unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p
  WHERE has_table_privilege(r, 'public.' || t, p)), 'no direct table access for anon, authenticated or service_role');
SELECT pg_temp.ok(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['mp_inventory_stays','mp_snapshot_state','mp_snapshot_content','mp_media_objects',
      'mp_vehicle_masters','mp_background_masters','mp_media_renditions']) t, unnest(ARRAY['INSERT','UPDATE','DELETE']) p
  WHERE has_table_privilege('sandbox_exec', 'public.' || t, p)), 'sandbox_exec cannot write any MarketPASS table');
SELECT pg_temp.ok(NOT has_function_privilege('sandbox_exec','public.mp_publish_snapshot(uuid,uuid,uuid,bigint,text,text,text,jsonb,timestamptz)','EXECUTE')
  AND NOT has_function_privilege('sandbox_exec','public.mp_open_stay(uuid,uuid,uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('sandbox_exec','public.mp_close_stay(uuid,uuid,uuid)','EXECUTE'), 'sandbox_exec cannot run MarketPASS RPCs');
SELECT pg_temp.ok(NOT has_function_privilege('anon','public.mp_read_current_snapshot(uuid,uuid,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_read_current_snapshot(uuid,uuid,text)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_read_current_snapshot(uuid,uuid,text)','EXECUTE'), 'current read is service-only');
SELECT pg_temp.ok(NOT has_function_privilege('service_role','public.mp_servable_snapshots()','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_custody_seq(uuid)','EXECUTE'), 'internal gate functions are not callable');
SELECT pg_temp.ok(to_regprocedure('public.mp_open_stay(uuid,uuid,uuid,text)') IS NULL, 'unbound stay opener removed');

DO $$
DECLARE
  ta uuid := 'a0000000-0000-4000-8000-000000000001'; tb uuid := 'b0000000-0000-4000-8000-000000000002';
  a1 uuid := 'a2000000-0000-4000-8000-000000000001'; a2 uuid := 'a2000000-0000-4000-8000-000000000002';
  inv uuid := 'a3000000-0000-4000-8000-000000000001'; inv3 uuid := 'a3000000-0000-4000-8000-000000000003';
  vi uuid := 'a4000000-0000-4000-8000-000000000001'; vi3 uuid := 'a4000000-0000-4000-8000-000000000003';
  vib uuid := 'b4000000-0000-4000-8000-000000000001';
  v text := 'JN8AZ3CC0T9622822';
  s uuid; s2 uuid; s3 uuid; sold uuid; h text; h2 text; e1 timestamptz; e2 timestamptz; vnew uuid; inv2 uuid;
BEGIN
  PERFORM pg_temp.ok(public.mp_open_stay(ta,a1,inv,vib,'ep-1') IS NULL, 'open refuses another tenant''s custody instance');
  PERFORM pg_temp.ok(public.mp_open_stay(ta,a1,inv3,vi,'ep-x') IS NULL, 'open refuses an instance for a different VIN');
  PERFORM pg_temp.ok(public.mp_open_stay(ta,a1,inv3,vi3,'ep-x') IS NULL, 'open refuses an instance recorded at another store');
  PERFORM pg_temp.ok(public.mp_open_stay(tb,a1,inv,vib,'ep-1') IS NULL, 'open refuses a store outside the tenant');
  s := public.mp_open_stay(ta,a1,inv,vi,'ep-1');
  PERFORM pg_temp.ok(s IS NOT NULL AND public.mp_open_stay(ta,a1,inv,vi,'ep-1') = s, 'open binds the in-stock instance and is idempotent');
  PERFORM pg_temp.ok(public.mp_open_stay(ta,a1,inv,vi,'ep-2') IS NULL, 'second open stay for a live row and active instance refused');
  PERFORM pg_temp.ok((SELECT instance_id FROM public.mp_inventory_stays WHERE id = s) = vi, 'stay records its custody instance');

  PERFORM pg_temp.ok(public.mp_advance_snapshot(ta,a1,s,1,'s1','p1','m1'), 'advance revision 1');
  PERFORM pg_temp.ok((SELECT custody_seq FROM public.mp_snapshot_state WHERE stay_id = s) = 0, 'revision records custody sequence 0');
  e1 := clock_timestamp() + interval '5 minutes';
  h := public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e1);
  PERFORM pg_temp.ok(h ~ '^[a-f0-9]{64}$', 'publish returns the server digest');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',
      jsonb_set(pg_temp.body(s),'{scope,instanceId}',to_jsonb(vib::text)),e1) IS NULL, 'body scoped to another custody instance refused');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',
      jsonb_set(pg_temp.body(s),'{scope,storeId}',to_jsonb(a2::text)),e1) IS NULL, 'body scoped to another store refused');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 1, 'current read returns the ready snapshot as service_role');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,lower(v)) = 1, 'current read normalises VIN case');
  PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_read_snapshot(ta,a1,s,1,'s1','p1','m1')) = 1, 'revision-bound read still works');
  PERFORM pg_temp.ok(pg_temp.cur(tb,a1,v) = 0 AND pg_temp.cur(ta,a2,v) = 0 AND pg_temp.cur(tb,'b2000000-0000-4000-8000-000000000001',v) = 0,
    'no cross-tenant or cross-store read');

  -- Renewal: same bytes extend the window; different bytes never replace.
  e2 := clock_timestamp() + interval '10 minutes';
  h2 := public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2);
  PERFORM pg_temp.ok(h2 = h AND (SELECT expires_at FROM public.mp_snapshot_content WHERE stay_id = s AND revision = 1) = e2,
    'republishing identical content renews the window');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e1) = h
    AND (SELECT expires_at FROM public.mp_snapshot_content WHERE stay_id = s AND revision = 1) = e2, 'renewal never shortens the window');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s,'{"x":1}'),e2) IS NULL, 'different content at the same revision refused');
  UPDATE public.mp_snapshot_content SET expires_at = clock_timestamp() - interval '1 second' WHERE stay_id = s;
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'expired snapshot is not served');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2) = h AND pg_temp.cur(ta,a1,v) = 1,
    'expired snapshot can be renewed without a new revision');

  -- Feed gap: temporary missing hides the car; present again serves the same revision.
  UPDATE public.store_inventory SET presence = 'missing' WHERE id = inv;
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'missing inventory is not served');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2) IS NULL, 'missing inventory cannot publish');
  UPDATE public.store_inventory SET presence = 'present' WHERE id = inv;
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 1, 'present again serves the same revision');

  UPDATE public.dealer_stores SET subscription_status = 'suspended' WHERE id = a1;
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'suspended store is not served');
  UPDATE public.dealer_stores SET subscription_status = 'subscribed' WHERE id = a1;

  -- Sale, then void: the custody fence holds until a new revision is prepared.
  sold := pg_temp.ms(vi,'sold');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'sold car is not served');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2) IS NULL, 'sold car cannot publish or renew');
  PERFORM pg_temp.ms(vi,'sale_voided',sold);
  PERFORM pg_temp.ok((SELECT custody_state FROM public.vehicle_instances WHERE id = vi) = 'in_stock', 'void returns custody to in stock');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'snapshot prepared before the sale stays fenced after the void');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2) IS NULL, 'pre-sale revision cannot be renewed after the void');
  PERFORM pg_temp.ok(public.mp_advance_snapshot(ta,a1,s,2,'s2','p2','m2'), 'advance revision 2 after the void');
  PERFORM pg_temp.ok((SELECT custody_seq FROM public.mp_snapshot_state WHERE stay_id = s) = public.mp_custody_seq(vi)
    AND public.mp_custody_seq(vi) > 0, 'revision 2 records the current custody sequence');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'advance clears the ready pointer');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,1,'s1','p1','m1',pg_temp.body(s),e2) IS NULL, 'late worker for revision 1 refused');
  PERFORM pg_temp.ok(public.mp_publish_snapshot(ta,a1,s,2,'s2','p2','m2',pg_temp.body(s),e2) IS NOT NULL AND pg_temp.cur(ta,a1,v) = 1,
    'revision 2 publishes and serves');

  -- Sister-store move inside the group: the old row is transferred, the same
  -- custody instance opens a new stay at the new store and the old one ends.
  UPDATE public.store_inventory SET presence = 'transferred' WHERE id = inv;
  PERFORM pg_temp.ok(pg_temp.cur(ta,a1,v) = 0, 'transferred row is not served');
  INSERT INTO public.store_inventory (store_id, group_id, vin) VALUES (a2,'a1000000-0000-4000-8000-000000000001',v) RETURNING id INTO inv2;
  s2 := public.mp_open_stay(ta,a2,inv2,vi,'ep-a2');
  PERFORM pg_temp.ok(s2 IS NOT NULL AND s2 <> s, 'same instance opens a new stay at the sister store');
  PERFORM pg_temp.ok((SELECT closed_at IS NOT NULL FROM public.mp_inventory_stays WHERE id = s)
    AND (SELECT ready_sha IS NULL FROM public.mp_snapshot_state WHERE stay_id = s), 'old store stay closed and unpointed in the same transaction');
  PERFORM pg_temp.ok(public.mp_advance_snapshot(ta,a1,s,3,'s3','p3','m3') = false, 'closed stay cannot advance');
  PERFORM pg_temp.ok(public.mp_open_stay(ta,a1,inv,vi,'ep-1') IS NULL, 'closed stay never reopens');

  -- Delivery disposes the instance; a re-acquired car is a new instance and a new stay.
  PERFORM pg_temp.ok(public.mp_advance_snapshot(ta,a2,s2,1,'s1','p1','m1')
    AND public.mp_publish_snapshot(ta,a2,s2,1,'s1','p1','m1',pg_temp.body(s2),e2) IS NOT NULL AND pg_temp.cur(ta,a2,v) = 1, 'sister store serves');
  PERFORM pg_temp.ms(vi,'sold'); PERFORM pg_temp.ms(vi,'delivered');
  PERFORM pg_temp.ok((SELECT status FROM public.vehicle_instances WHERE id = vi) = 'disposed' AND pg_temp.cur(ta,a2,v) = 0, 'delivered car is not served');
  PERFORM pg_temp.ok(public.mp_advance_snapshot(ta,a2,s2,2,'s2','p2','m2') = false, 'disposed instance cannot advance');
  INSERT INTO public.vehicle_instances (tenant_id, vin, opened_reason, previous_instance_id) VALUES (ta, v, 'reacquired', vi) RETURNING id INTO vnew;
  s3 := public.mp_open_stay(ta,a2,inv2,vnew,'ep-return');
  PERFORM pg_temp.ok(s3 IS NOT NULL AND s3 <> s2 AND (SELECT closed_at IS NOT NULL FROM public.mp_inventory_stays WHERE id = s2),
    'trade-back opens a new stay and retires the disposed instance''s stay');
  PERFORM pg_temp.ok(pg_temp.cur(ta,a2,v) = 0, 'new stay serves nothing until prepared');
END $$;

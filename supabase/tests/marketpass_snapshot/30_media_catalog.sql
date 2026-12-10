-- Constraint behaviour of the draft media catalog (20261210113000). Runs after
-- 20_custody_binding.sql in the same database and reuses its fixtures.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.rejects(p_sql text, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE p_sql; EXCEPTION WHEN integrity_constraint_violation OR check_violation OR foreign_key_violation OR unique_violation OR not_null_violation THEN
    RAISE NOTICE 'ok  %', p_name; RETURN; END;
  RAISE EXCEPTION 'FAILED (accepted): %', p_name;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.sha(p text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to(p,'UTF8')),'hex') $$;

DO $$
DECLARE ta uuid := 'a0000000-0000-4000-8000-000000000001'; tb uuid := 'b0000000-0000-4000-8000-000000000002';
  o1 uuid; o2 uuid; o3 uuid; ob uuid; m uuid; bg uuid; st record;
BEGIN
  INSERT INTO public.mp_media_objects (tenant_id, sha256, storage_key, mime_type, byte_count, width, height, verified_at)
  VALUES (ta, pg_temp.sha('master'), ta || '/' || pg_temp.sha('master') || '.webp', 'image/webp', 1000, 3200, 1800, now()) RETURNING id INTO o1;
  INSERT INTO public.mp_media_objects (tenant_id, sha256, storage_key, mime_type, byte_count, width, height, verified_at)
  VALUES (ta, pg_temp.sha('bg'), ta || '/' || pg_temp.sha('bg') || '.png', 'image/png', 1000, 3200, 1800, now()) RETURNING id INTO o2;
  INSERT INTO public.mp_media_objects (tenant_id, sha256, storage_key, mime_type, byte_count, width, height, verified_at)
  VALUES (ta, pg_temp.sha('out'), ta || '/' || pg_temp.sha('out') || '.jpg', 'image/jpeg', 1000, 1600, 900, now()) RETURNING id INTO o3;
  INSERT INTO public.mp_media_objects (tenant_id, sha256, storage_key, mime_type, byte_count, width, height, verified_at)
  VALUES (tb, pg_temp.sha('bg'), tb || '/' || pg_temp.sha('bg') || '.png', 'image/png', 1000, 3200, 1800, now()) RETURNING id INTO ob;
  PERFORM pg_temp.ok(true, 'media objects accept tenant/sha storage keys');
  INSERT INTO public.mp_vehicle_masters (tenant_id, source_kind, source_sha, exact_configuration_sha, camera_revision, lighting,
    design_revision, processor_revision, identity_sha, object_id, object_sha, rights_evidence_ref)
  VALUES (ta, 'factory', pg_temp.sha('src'), pg_temp.sha('cfg'), 'cam-1', 'dusk', 'd-1', 'p-1', pg_temp.sha('id1'), o1, pg_temp.sha('master'), 'rights/1') RETURNING id INTO m;
  INSERT INTO public.mp_background_masters (tenant_id, oem, family, geometry_id, collection_revision, season, lighting, profile,
    object_id, object_sha, facility_evidence_ref, rights_evidence_ref)
  VALUES (ta, 'INFINITI', 'signature-v1', 'g-1', 'c-1', 'master', 'dusk', 'wide-16x9', o2, pg_temp.sha('bg'), 'facility/1', 'rights/1') RETURNING id INTO bg;
  SELECT s.id, s.store_id, s.vin FROM public.mp_inventory_stays s WHERE s.closed_at IS NULL AND s.tenant_id = ta LIMIT 1 INTO st;
  INSERT INTO public.mp_media_renditions (tenant_id, store_id, stay_id, vin, master_id, master_sha, background_id, background_sha, object_id, object_sha,
    family, channel, profile, source_revision, publication_revision, media_revision, sign_revision, compositor_revision, identity_sha)
  VALUES (ta, st.store_id, st.id, st.vin, m, pg_temp.sha('master'), bg, pg_temp.sha('bg'), o3, pg_temp.sha('out'),
    'signature-v1', 'marketpass', 'wide-16x9', 's1', 'p1', 'm1', 'sign-1', 'comp-1', pg_temp.sha('r1'));
  PERFORM pg_temp.ok(true, 'signature rendition for marketpass accepted');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_media_objects (tenant_id, sha256, storage_key, mime_type, byte_count, width, height, verified_at)
    VALUES (%L, %L, 'other/key.webp', 'image/webp', 1, 1, 1, now())$q$, ta, pg_temp.sha('x')), 'storage key must be tenant/sha');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_vehicle_masters (tenant_id, stay_id, store_id, vin, source_kind, source_sha, exact_configuration_sha, camera_revision, lighting,
    design_revision, processor_revision, identity_sha, object_id, object_sha, rights_evidence_ref)
    VALUES (%L, %L, %L, %L, 'factory', %L, %L, 'c', 'dusk', 'd', 'p', %L, %L, %L, 'r')$q$, ta, st.id, st.store_id, st.vin,
    pg_temp.sha('s'), pg_temp.sha('c'), pg_temp.sha('id2'), o1, pg_temp.sha('master')), 'factory master cannot be bound to one stay');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_vehicle_masters (tenant_id, source_kind, source_sha, camera_revision, lighting,
    design_revision, processor_revision, identity_sha, object_id, object_sha, rights_evidence_ref)
    VALUES (%L, 'representative', %L, 'c', 'dusk', 'd', 'p', %L, %L, %L, 'r')$q$, ta, pg_temp.sha('s'), pg_temp.sha('id3'), o1, pg_temp.sha('master')),
    'representative master needs exact configuration evidence');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_background_masters (tenant_id, oem, family, geometry_id, collection_revision, season, lighting, profile,
    object_id, object_sha, facility_evidence_ref, rights_evidence_ref)
    VALUES (%L, 'INFINITI', 'retail-inventory-v1', 'g', 'c', 'master', 'dusk', 'landscape-4x3', %L, %L, 'f', 'r')$q$, ta, o2, pg_temp.sha('bg')),
    'retail background cannot be dusk');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_background_masters (tenant_id, oem, family, geometry_id, collection_revision, season, lighting, profile,
    object_id, object_sha, facility_evidence_ref, rights_evidence_ref)
    VALUES (%L, 'INFINITI', 'signature-v1', 'g', 'c', 'master', 'dusk', 'wide-16x9', %L, %L, 'f', 'r')$q$, ta, ob, pg_temp.sha('bg')),
    'background cannot use another tenant''s object');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_media_renditions (tenant_id, store_id, stay_id, vin, master_id, master_sha, background_id, background_sha, object_id, object_sha,
    family, channel, profile, source_revision, publication_revision, media_revision, sign_revision, compositor_revision, identity_sha)
    VALUES (%L, %L, %L, %L, %L, %L, %L, %L, %L, %L, 'signature-v1', 'website-vdp', 'p', 's', 'p', 'm', 'g', 'c', %L)$q$,
    ta, st.store_id, st.id, st.vin, m, pg_temp.sha('master'), bg, pg_temp.sha('bg'), o3, pg_temp.sha('out'), pg_temp.sha('r2')),
    'signature family cannot render to a website channel');
  PERFORM pg_temp.rejects(format($q$INSERT INTO public.mp_media_renditions (tenant_id, store_id, stay_id, vin, master_id, master_sha, background_id, background_sha, object_id, object_sha,
    family, channel, profile, source_revision, publication_revision, media_revision, sign_revision, compositor_revision, identity_sha)
    VALUES (%L, %L, %L, 'AAAAAAAAAAAAAAAAA', %L, %L, %L, %L, %L, %L, 'signature-v1', 'marketpass', 'p', 's', 'p', 'm', 'g', 'c', %L)$q$,
    ta, st.store_id, st.id, m, pg_temp.sha('master'), bg, pg_temp.sha('bg'), o3, pg_temp.sha('out'), pg_temp.sha('r3')),
    'rendition VIN must match its stay');
END $$;

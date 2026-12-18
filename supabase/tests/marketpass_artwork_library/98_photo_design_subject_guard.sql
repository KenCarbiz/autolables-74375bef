-- Proposed 20261217110000: an infiniti-* building subject carries only an INFINITI building. Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',json_build_object('sub',p_user)::text,true) $$;
CREATE FUNCTION pg_temp.spec(p_oem text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('family','inventory-frontal','oem',p_oem,'facadeYawToImagePlaneDeg',0.0,'projectedRooflineDeg',0.0,'heightM',7.0,'referenceSha256',repeat('5',64)) $$;
DO $$
DECLARE a text:='98000000-0000-4000-8000-00000000000a';
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (a::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(a);
 BEGIN
  PERFORM public.mp_admin_propose_photo_design('building','infiniti-inventory-frontal',0,pg_temp.spec('hyundai'),'guard test');
  RAISE EXCEPTION 'FAILED a hyundai building was accepted under an infiniti subject';
 EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'ok a hyundai building is refused under an infiniti subject'; END;
 BEGIN
  PERFORM public.mp_admin_propose_photo_design('building','infiniti-inventory-frontal',0,pg_temp.spec('synthetic'),'guard test');
  RAISE EXCEPTION 'FAILED a synthetic building was accepted under an infiniti subject';
 EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'ok a synthetic building is refused under an infiniti subject'; END;
 PERFORM public.mp_admin_propose_photo_design('building','infiniti-inventory-frontal',0,pg_temp.spec('infiniti'),'guard test');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions WHERE subject='infiniti-inventory-frontal' AND spec->>'oem'='infiniti'),
  'an infiniti building is accepted under an infiniti subject');
 BEGIN
  PERFORM public.mp_admin_propose_photo_design('building','hyundai-inventory-frontal',0,pg_temp.spec('hyundai'),'guard test');
  RAISE EXCEPTION 'FAILED a hyundai building was accepted under a non-infiniti subject';
 EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'ok a non-INFINITI building is refused under any product subject'; END;
 BEGIN
  PERFORM public.mp_admin_propose_photo_design('building','synthetic-inventory-frontal',0,pg_temp.spec('synthetic'),'guard test');
  RAISE EXCEPTION 'FAILED a synthetic subject was accepted outside a scratch test';
 EXCEPTION WHEN SQLSTATE '22023' THEN RAISE NOTICE 'ok a synthetic subject is refused outside a scratch test'; END;
 PERFORM set_config('mp.scratch_fixture','on',true);
 PERFORM public.mp_admin_propose_photo_design('building','synthetic-inventory-frontal',0,pg_temp.spec('synthetic'),'guard test');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_photographic_design_revisions WHERE subject='synthetic-inventory-frontal'),'a synthetic subject is accepted only in a scratch test');
 PERFORM set_config('mp.scratch_fixture','',true);
END $$;
ROLLBACK;

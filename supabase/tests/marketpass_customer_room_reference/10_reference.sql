-- Customer Room per-layout camera profiles (reference for ChatGPT adoption). Scratch database only; rolls back.
\set ON_ERROR_STOP 1
CREATE FUNCTION pg_temp.ok(p_cond boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok  %',p_name; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but it succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.comp(p_camera text,p_lighting text,p_placement text DEFAULT 'reference-right') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('cameraProfile',p_camera,'cameraRevision',1,'buildingSubject','infiniti-customer-room','buildingRevision',1,'steeringSubject',NULL,'steeringRevision',NULL,
  'nativeProfile','cr-mobile','placement',p_placement,'lighting',p_lighting,'lightingRevision',1,'nativeProfileRevision',1,'proofSha256',repeat('cd',32)) $$;
BEGIN;
DO $$
DECLARE adm uuid:='72000000-0000-4000-8000-000000000001'; r jsonb; t record;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES(adm);
 PERFORM pg_temp.act(adm::text);

 -- 1. Each Customer Room composition binds its own layout camera as a dependency.
 r:=public.mp_admin_propose_photo_design('composition','CR-01',0,pg_temp.comp('cr-g01-dusk','dusk'),'CR-01 on its own camera');
 PERFORM pg_temp.ok(r->'dependsOn' @> '[{"kind":"camera","subject":"cr-g01-dusk","revision":1}]'::jsonb,'CR-01 depends on the cr-g01-dusk camera');
 r:=public.mp_admin_propose_photo_design('composition','CR-02',0,pg_temp.comp('cr-g02-daylight','daylight'),'CR-02 on its own camera');
 PERFORM pg_temp.ok(r->'dependsOn' @> '[{"kind":"camera","subject":"cr-g02-daylight","revision":1}]'::jsonb
  AND NOT (r->'dependsOn' @> '[{"kind":"camera","subject":"cr-g01-dusk"}]'::jsonb),'CR-02 depends on the cr-g02-daylight camera only');

 -- 2. No borrowed, swapped, retired or MarketPASS camera.
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-01',pg_temp.comp('cr-g02-daylight','dusk'))$q$,'22023','cr-g01-dusk only')
  AND pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-02',pg_temp.comp('cr-g01-dusk','daylight'))$q$,'22023','cr-g02-daylight only'),
  'the two Customer Room layouts never share or swap a camera');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-01',pg_temp.comp('cr-independent','dusk'))$q$,'22023','cr-g01-dusk only'),
  'cr-independent is retired for Customer Room compositions');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-01',pg_temp.comp('mp-locked-straight','dusk'))$q$,'22023','cr-g01-dusk only')
  AND pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-02',pg_temp.comp('ri-signature-straight','daylight'))$q$,'22023','cr-g02-daylight only'),
  'a Customer Room composition never binds the MarketPASS or an Inventory camera');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-01',pg_temp.comp('cr-g01-dusk','daylight'))$q$,'22023','identity'),
  'the base identity rules still apply (CR-01 is dusk)');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','CR-01',jsonb_set(pg_temp.comp('cr-g01-dusk','dusk'),'{cameraRevision}','0'))$q$,'22023','camera revision'),
  'a Customer Room composition names a camera revision');

 -- 3. Other compositions are validated by the base unchanged.
 PERFORM pg_temp.ok(public.mp_photo_design_validate('composition','MP-01',jsonb_set(pg_temp.comp('mp-locked-straight','dusk','centered'),'{nativeProfile}','"mp-ref02-desktop"'))
  @> '[{"kind":"camera","subject":"mp-locked-straight"}]'::jsonb,'MarketPASS compositions keep the standardized camera through the base');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_photo_design_validate('composition','MP-01',pg_temp.comp('cr-g01-dusk','dusk','centered'))$q$,'22023','MarketPASS'),
  'MarketPASS never binds a Customer Room camera');

 -- 4. Held and uncalibrated: nothing becomes eligible.
 PERFORM pg_temp.ok((SELECT calibration FROM public.mp_composition_camera_profiles WHERE id='cr-g01-dusk')='pending-spec'
  AND (SELECT calibration FROM public.mp_composition_camera_profiles WHERE id='cr-g02-daylight')='pending-spec','both profiles start uncalibrated');
 PERFORM pg_temp.ok(NOT (public.mp_composition_design_state('CR-01')->>'eligible')::boolean AND public.mp_composition_design_state('CR-01')->'blockers' ? 'customer-room-held',
  'Customer Room stays held and ineligible');

 -- 5. Owner design targets: exact values, independent of MarketPASS, write-once.
 SELECT * INTO t FROM public.mp_customer_room_camera_targets WHERE camera_profile='cr-g01-dusk';
 PERFORM pg_temp.ok((t.camera_height_m,t.focal_mm,t.vehicle_yaw_deg,t.pitch_deg_up_positive,t.roll_deg,t.mobile_vehicle_width_pct,t.mobile_vehicle_width_tolerance_pct)
  =(1.25,55::numeric,30::numeric,0.6,0::numeric,72::numeric,5::numeric) AND t.class='visual-design-target','CR-G01 targets are the owner values');
 SELECT * INTO t FROM public.mp_customer_room_camera_targets WHERE camera_profile='cr-g02-daylight';
 PERFORM pg_temp.ok((t.camera_height_m,t.focal_mm,t.vehicle_yaw_deg,t.pitch_deg_up_positive,t.roll_deg,t.mobile_vehicle_width_pct,t.mobile_vehicle_width_tolerance_pct)
  =(1.15,50::numeric,24::numeric,0.4,0::numeric,70::numeric,5::numeric),'CR-G02 targets are the owner values');
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_customer_room_camera_targets SET camera_height_m=0.65 WHERE camera_profile='cr-g01-dusk'$q$,'55000')
  AND pg_temp.raises($q$DELETE FROM public.mp_customer_room_camera_targets WHERE camera_profile='cr-g02-daylight'$q$,'55000'),'the targets are write-once');
 PERFORM set_config('session_replication_role','replica',true);
 DELETE FROM public.mp_customer_room_camera_targets WHERE camera_profile='cr-g01-dusk';
 PERFORM pg_temp.ok(pg_temp.raises($q$INSERT INTO public.mp_customer_room_camera_targets(camera_profile,layout,composition,lighting,camera_height_m,focal_mm,vehicle_yaw_deg,
   pitch_deg_up_positive,roll_deg,mobile_vehicle_width_pct,mobile_vehicle_width_tolerance_pct,width_profile,source)
   VALUES('cr-g01-dusk','CR-G01','CR-01','dusk',0.65,70,38,0,0,72,5,'cr-mobile','inherited MarketPASS camera')$q$,'23514'),
  'a Customer Room target equal to the MarketPASS camera is refused');
 PERFORM set_config('session_replication_role','origin',true);

 -- 6. Not exposed.
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_customer_room_camera_targets','SELECT')
  AND NOT has_function_privilege('anon','public.mp_photo_design_validate(text,text,jsonb)','EXECUTE'),'targets and validation are not exposed to anon or authenticated');
END $$;
ROLLBACK;

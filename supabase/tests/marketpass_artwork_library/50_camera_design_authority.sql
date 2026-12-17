-- Camera design authority (proposed 20261215200000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE NOTICE 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
-- Ken's MarketPASS Signature targets, pinned to the governing contract and the scene contract.
CREATE FUNCTION pg_temp.targets(p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('contractRepository','KenCarbiz/marketpass-artwork','contractCommit','9fa920f588501a066151f4467d9970898c1a6c1a',
  'contractSha256','6565f821c9d845a8686f59705a39fa870e14a1b9df57bc5e5974e13973201de1','sceneContractSha256',repeat('5c',32),
  'orientation','driver-side-front-three-quarter-nose-left','yawDegFromHeadOn',38,'cameraHeightM',1.10,'lensEquivalentMm',70,'rollDeg',0,'wheelSteeringDeg',0)||p_patch $$;
CREATE FUNCTION pg_temp.geom(p_h numeric,p_y numeric DEFAULT 38,p_l numeric DEFAULT 70,p_s numeric DEFAULT 0) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('vehicleYawDeg',p_y,'cameraHeightM',p_h,'lensMm',p_l,'steeringDeg',p_s,'specRef','virtual scene packet') $$;
CREATE FUNCTION pg_temp.tsha(p text,r integer) RETURNS text LANGUAGE sql AS $$ SELECT public.mp_camera_targets_sha256(t) FROM public.mp_camera_design_targets t WHERE camera_profile=p AND revision=r $$;
CREATE FUNCTION pg_temp.rev(p text) RETURNS bigint LANGUAGE sql AS $$ SELECT revision FROM public.mp_composition_camera_profiles WHERE id=p $$;
DO $$
DECLARE a text:='74000000-0000-4000-8000-00000000000a'; b text:='74000000-0000-4000-8000-00000000000b'; dealer text:='74000000-0000-4000-8000-00000000000d';
 cam text:='mp-locked-straight'; r jsonb; p jsonb;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (a::uuid),(b::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(dealer);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,0,%L,''test'')',cam,pg_temp.targets()),'42501','not authorized'),'a rooftop user cannot propose camera targets');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')',cam,pg_temp.rev(cam),pg_temp.geom(1.10)),'42501','not authorized'),'a rooftop user cannot set camera geometry');
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')',cam,pg_temp.rev(cam),pg_temp.geom(1.10)),'42501','no certified design targets'),
  'even a Super Admin cannot calibrate a camera without certified targets');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,0,%L,''test'')',cam,pg_temp.targets('{"pitchDeg":0}')),'22023','invalid camera targets'),'targets carry exactly the design fields');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,0,%L,''test'')',cam,pg_temp.targets('{"wheelSteeringDeg":5}')),'22023','steering'),'a straight-wheel camera cannot have steering');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,0,%L,''test'')','ri-sport-turned',pg_temp.targets()),'22023','non-zero'),'a turned-wheel camera needs steering');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,0,%L,''test'')',cam,pg_temp.targets('{"rollDeg":1}')),'23514',''),'roll must be 0');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,1,%L,''test'')',cam,pg_temp.targets()),'40001','stale'),'a stale expected revision is refused');
 r:=public.mp_admin_propose_camera_targets(cam,0,pg_temp.targets(),'Ken design targets 2026-12-15');
 PERFORM pg_temp.ok(r->>'status'='proposed' AND (r->>'revision')::int=1,'Ken''s Signature targets are proposed as revision 1');
 PERFORM pg_temp.ok((SELECT standing='proposed-design-specification' AND contract_commit='9fa920f588501a066151f4467d9970898c1a6c1a' FROM public.mp_camera_design_targets WHERE camera_profile=cam),
  'the revision is pinned to the governing contract and stands as a design specification');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_camera_targets(%L,1,%L,''test'')',cam,pg_temp.targets('{"cameraHeightM":0.53}')),'23505',''),'only one proposal is open at a time');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,1,''certified'',%L,%L)',cam,pg_temp.tsha(cam,1),repeat('e',64)),'42501','independent'),'the author cannot certify');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,1,''certified'',%L,NULL)',cam,pg_temp.tsha(cam,1)),'22023','evidence'),'certification names its evidence');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,1,''certified'',%L,%L)',cam,repeat('ab',32),repeat('e',64)),'40001','reviewed targets digest'),
  'certification names the exact digest of the reviewed revision');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,1,''certified'',NULL,%L)',cam,repeat('e',64)),'40001','reviewed targets digest'),
  'a certification without a reviewed digest is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,1,''certified'',%L,%L)',cam,pg_temp.tsha(cam,1),pg_temp.tsha(cam,1)),'22023','separate document'),
  'the evidence cannot be the targets digest itself');
 PERFORM pg_temp.ok((public.mp_admin_camera_targets_for_review(cam,1)->>'targetsSha256')=pg_temp.tsha(cam,1),'the reviewer reads the digest it will certify');
 PERFORM pg_temp.ok(public.mp_admin_certify_camera_targets(cam,1,'certified',pg_temp.tsha(cam,1),repeat('e',64))->>'targetsSha256'=pg_temp.tsha(cam,1),'a second Super Admin certifies the digest they reviewed');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_camera_design_targets SET camera_height_m=0.53 WHERE camera_profile=%L',cam),'42501','immutable')
  AND pg_temp.raises(format('UPDATE public.mp_camera_design_targets SET status=''proposed'',certified_by=NULL,certified_at=NULL,certification_evidence_sha256=NULL WHERE camera_profile=%L',cam),'42501','immutable')
  AND pg_temp.raises('DELETE FROM public.mp_camera_design_targets','42501','immutable')
  AND pg_temp.raises('TRUNCATE public.mp_camera_design_targets','42501',''),'a certified revision cannot be edited, reopened, deleted or truncated');

 -- The geometry lock
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')',cam,pg_temp.rev(cam),pg_temp.geom(0.53)),'42501','must equal the certified'),
  'the estimated 0.53 m height cannot replace the certified 1.10 m');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')',cam,pg_temp.rev(cam),pg_temp.geom(1.10,38,85)),'42501','must equal'),'the lens cannot be changed');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')',cam,pg_temp.rev(cam),pg_temp.geom(1.10,30)),'42501','must equal'),'the angle cannot be changed');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_composition_camera_profiles SET calibration=''calibrated'',vehicle_yaw_deg=38,camera_height_m=1.2,lens_mm=70,steering_deg=0,spec_ref=''x'' WHERE id=%L',cam),'42501','must equal'),
  'not even a direct write can change the geometry');
 PERFORM public.mp_admin_set_camera_geometry(cam,pg_temp.rev(cam),pg_temp.geom(1.10),'calibrate to certified targets');
 PERFORM pg_temp.ok((SELECT calibration='calibrated' AND camera_height_m=1.10 AND vehicle_yaw_deg=38 AND lens_mm=70 AND steering_deg=0 FROM public.mp_composition_camera_profiles WHERE id=cam),
  'the camera calibrates to exactly the certified targets');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_set_camera_geometry(%L,%s,%L,''t'')','ri-sport-turned',pg_temp.rev('ri-sport-turned'),pg_temp.geom(1.25,30,70,12)),'42501','no certified design targets'),
  'Retail Sport inherits nothing from Signature');

 -- A new certified revision supersedes and sends the camera back to pending
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_propose_camera_targets(cam,1,pg_temp.targets('{"cameraHeightM":1.15}'),'revised height');
 PERFORM pg_temp.act(b);
 PERFORM public.mp_admin_certify_camera_targets(cam,2,'certified',pg_temp.tsha(cam,2),repeat('f',64));
 PERFORM pg_temp.ok((SELECT array_agg(status ORDER BY revision) FROM public.mp_camera_design_targets WHERE camera_profile=cam)=ARRAY['superseded','certified'],'the old revision is superseded and kept');
 PERFORM pg_temp.ok((SELECT calibration='pending-spec' FROM public.mp_composition_camera_profiles WHERE id=cam) AND public.mp_composition_camera_fingerprint(cam) IS NULL,
  'certifying new targets withdraws the old calibration');
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_propose_camera_targets(cam,2,pg_temp.targets('{"cameraHeightM":0.53}'),'try estimate');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_camera_targets(%L,3,''certified'',%L,%L)',cam,pg_temp.tsha(cam,2),repeat('e',64)),'40001','reviewed targets digest'),
  'the digest of an earlier revision cannot certify a later one');
 PERFORM pg_temp.ok(public.mp_admin_certify_camera_targets(cam,3,'rejected',pg_temp.tsha(cam,3),NULL)->>'status'='rejected','a reviewer can reject a proposal');
 PERFORM pg_temp.ok((SELECT camera_height_m FROM public.mp_camera_design_target(cam))=1.15,'a rejected proposal never becomes the target');

 -- Rooftop settings and providers cannot carry geometry
 PERFORM pg_temp.ok(public.mp_jsonb_has_geometry('[{"vin":"X","overrides":{"cameraHeightM":0.5}}]') AND public.mp_jsonb_has_geometry('{"a":[{"b":{"lens":70}}]}')
  AND NOT public.mp_jsonb_has_geometry('[{"vin":"X","mode":"original"}]'),'nested geometry keys are detected anywhere in a document');
 PERFORM pg_temp.ok((SELECT count(DISTINCT tgrelid) FROM pg_trigger WHERE tgname='mp_rooftop_geometry_guard')=3,'rooftop studio, media preference and Customer Room settings are guarded');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_record_provider_request(%L,%L,''r1'',%L)','mpg:72000000-0000-4000-8000-0000000000a1',repeat('5a',32),
   jsonb_build_object('oem','infiniti','cameraHeightM',0.53)),'42501','unexpected fields'),'a provider request cannot carry geometry of its own');
 PERFORM pg_temp.act(a);
 p:=public.mp_admin_generation_projection();
 PERFORM pg_temp.ok((SELECT (c->'designTarget'->>'cameraHeightM')::numeric=1.15 AND (c->'designTarget'->>'revision')::int=2 FROM jsonb_array_elements(p->'cameras') c WHERE c->>'profile'=cam),
  'the Admin projection shows the certified design target');
 PERFORM pg_temp.ok((SELECT bool_or(x->>'id'='camera-design-not-certified:ri-sport-turned') FROM jsonb_array_elements(p->'releaseBlockers') x),'an uncertified camera is a named release blocker');
END $$;
ROLLBACK;

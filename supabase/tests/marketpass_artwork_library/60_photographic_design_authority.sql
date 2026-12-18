-- Photographic design authority (proposed 20261215220000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.dig(p_kind text,p_subject text,p_rev int) RETURNS text LANGUAGE sql AS $$
 SELECT spec_sha256 FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject AND revision=p_rev $$;
CREATE FUNCTION pg_temp.bld(p_family text,p_yaw numeric,p_roof numeric,p_patch jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('family',p_family,'oem','infiniti','facadeYawToImagePlaneDeg',p_yaw,'projectedRooflineDeg',p_roof,'heightM',6.0,'referenceSha256',repeat('ab',32))||p_patch $$;
CREATE FUNCTION pg_temp.steer(p_outer numeric,p_inner numeric DEFAULT NULL,p_rear numeric DEFAULT 0) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('outerDeg',p_outer,'innerDeg',coalesce(p_inner,round(degrees(atan(2.9/(2.9/tan(radians(p_outer))-1.7)))::numeric,4)),
  'rearDeg',p_rear,'wheelbaseM',2.9,'trackM',1.7) $$;
CREATE FUNCTION pg_temp.comp(p_camera text,p_cam_rev int,p_bsub text,p_brev int,p_lighting text,p_placement text,p_ssub text DEFAULT NULL,p_srev int DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('cameraProfile',p_camera,'cameraRevision',p_cam_rev,'buildingSubject',p_bsub,'buildingRevision',p_brev,'steeringSubject',p_ssub,'steeringRevision',p_srev,
  'nativeProfile','inventory-oem-signature-3x2','placement',p_placement,'lighting',p_lighting,'lightingRevision',1,'nativeProfileRevision',1,'proofSha256',repeat('cd',32)) $$;
CREATE FUNCTION pg_temp.evid(p_kind text,p_subject text,p_rev int,p_outcome text DEFAULT 'reproduced',p_patch jsonb DEFAULT '{}') RETURNS text LANGUAGE plpgsql AS $$
DECLARE t public.mp_photographic_design_revisions%ROWTYPE; prev text:=current_setting('request.jwt.claims',true); other text; rp jsonb; v text;
BEGIN
 SELECT * INTO t FROM public.mp_photographic_design_revisions WHERE kind=p_kind AND subject=p_subject AND revision=p_rev;
 other:=CASE WHEN t.authored_by='75000000-0000-4000-8000-00000000000a' THEN '75000000-0000-4000-8000-00000000000b' ELSE '75000000-0000-4000-8000-00000000000a' END;
 rp:=CASE p_kind WHEN 'building' THEN jsonb_build_object('reproducedHeightM',t.spec->'heightM','reproducedRooflineDeg',t.spec->'projectedRooflineDeg','reproducedFacadeYawDeg',t.spec->'facadeYawToImagePlaneDeg')
                 WHEN 'steering' THEN jsonb_build_object('reproducedInnerDeg',t.spec->'innerDeg')
                 WHEN 'lighting' THEN jsonb_build_object('reproducedSunAzimuthDeg',t.spec->'sunAzimuthDeg','reproducedSunElevationDeg',t.spec->'sunElevationDeg')
                 WHEN 'native-profile' THEN jsonb_build_object('reproducedWidth',t.spec->'width','reproducedHeight',t.spec->'height')
                 WHEN 'composition' THEN jsonb_build_object('reproducedProofSha256',t.spec->'proofSha256') ELSE '{}'::jsonb END||p_patch;
 PERFORM set_config('request.jwt.claims',json_build_object('sub',other)::text,true);
 v:=public.mp_admin_register_photo_evidence(jsonb_build_object('subjectKind',p_kind,'subject',p_subject,'revision',p_rev,'specSha256',t.spec_sha256,'outcome',p_outcome,
   'reproduction',rp,'method','independent scratch reproduction (test fixture)','reviewer','test reviewer','artifacts',jsonb_build_array(repeat('f',64))));
 PERFORM set_config('request.jwt.claims',coalesce(prev,''),true);
 RETURN v;
END $$;
DO $$
DECLARE a text:='75000000-0000-4000-8000-00000000000a'; b text:='75000000-0000-4000-8000-00000000000b'; dealer text:='75000000-0000-4000-8000-00000000000d';
 cr int; s jsonb; ev text:=repeat('e',64);
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (a::uuid),(b::uuid) ON CONFLICT DO NOTHING;
 SELECT revision INTO cr FROM public.mp_camera_design_targets WHERE camera_profile='ri-signature-straight' AND status='certified';
 PERFORM pg_temp.ok(cr IS NOT NULL,'the fixture has certified Retail Signature camera targets');

 PERFORM pg_temp.act(dealer);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-marketpass'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',72,15)),'42501','not authorized'),
  'a rooftop user cannot propose a design');
 PERFORM pg_temp.act(a);

 -- Building families keep their appearance
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-marketpass'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',72,-15)),'22023','rising to the upper right'),
  'a MarketPASS building whose roofline falls to the right is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-marketpass'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',20,15)),'22023','rear-right'),
  'a nearly frontal facade is not the MarketPASS building');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-inv-frontal'',0,%L,''test'')',pg_temp.bld('inventory-frontal',20,0)),'22023','faces the camera'),
  'the Inventory frontal building must face the camera');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-inv-off'',0,%L,''test'')',pg_temp.bld('inventory-off-angle',20,12)),'22023','receding right'),
  'the Inventory off-angle building cannot reuse the MarketPASS rising roofline');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''x-bld'',0,%L,''test'')',pg_temp.bld('generic-flat',0,0)),'22023','unknown building family'),'unknown building families are refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''x-bld'',0,%L,''test'')',pg_temp.bld('inventory-frontal',0,0,'{"cameraHeightM":1.1}')),'22023','invalid building spec'),
  'a building spec cannot smuggle camera geometry');
 s:=public.mp_admin_propose_photo_design('building','infiniti-inv-frontal',0,pg_temp.bld('inventory-frontal',0,0),'frontal building r1');
 PERFORM pg_temp.ok(s->>'status'='proposed' AND (s->>'revision')::int=1,'an Inventory frontal building is proposed');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''building'',''infiniti-inv-frontal'',1,pg_temp.dig(''building'',''infiniti-inv-frontal'',1),''certified'',pg_temp.evid(''building'',''infiniti-inv-frontal'',1))','42501','independent'),'the author cannot certify');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-inv-frontal'',0,%L,''test'')',pg_temp.bld('inventory-frontal',0,0)),'40001','stale'),'a stale expected revision is refused');
 PERFORM public.mp_admin_propose_photo_design('building','infiniti-marketpass',0,pg_temp.bld('marketpass-rear-right',71.5,15.3),'MarketPASS rear-right r1');

 -- Steering
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''steering'',''sport-17'',0,%L,''test'')',pg_temp.steer(17)),'22023','12, 15, 20 and 22'),'only the four Sport candidates exist');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''steering'',''sport-15'',0,%L,''test'')',pg_temp.steer(15,NULL,3)),'22023','rear wheels'),'rear wheels stay aligned');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''steering'',''sport-15'',0,%L,''test'')',pg_temp.steer(15,15)),'22023','Ackermann'),
  'both front wheels at the same angle is not Ackermann geometry');
 PERFORM public.mp_admin_propose_photo_design('steering','sport-15',0,pg_temp.steer(15),'Sport 15 r1');
 PERFORM public.mp_admin_propose_photo_design('steering','sport-20',0,pg_temp.steer(20),'Sport 20 r1');

 -- Composition identity
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''RI-01'',0,%L,''test'')',pg_temp.comp('ri-signature-straight',cr,'infiniti-inv-frontal',1,'neutral-daylight','centered','sport-15',1)),'22023','only the Sport'),
  'a straight composition cannot name steering');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''RI-02'',0,%L,''test'')',pg_temp.comp('ri-sport-turned',1,'infiniti-inv-frontal',1,'neutral-daylight','centered')),'22023','only the Sport'),
  'a Sport composition must name steering');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''RI-01'',0,%L,''test'')',pg_temp.comp('ri-signature-straight',cr,'infiniti-inv-frontal',1,'dusk','centered')),'22023','Inventory'),
  'Inventory is neutral daylight only');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''MP-01'',0,%L,''test'')',pg_temp.comp('mp-locked-straight',1,'infiniti-marketpass',1,'dusk','right')),'22023','MarketPASS'),
  'MP-01 is dusk and centred, not right');
 s:=public.mp_admin_propose_photo_design('composition','RI-01',0,pg_temp.comp('ri-signature-straight',cr,'infiniti-inv-frontal',1,'neutral-daylight','centered'),'RI-01 r1');
 PERFORM pg_temp.ok(s->'dependsOn' @> jsonb_build_array(jsonb_build_object('kind','camera','subject','ri-signature-straight','revision',cr),jsonb_build_object('kind','building','subject','infiniti-inv-frontal','revision',1)),
  'a composition records the camera and building revisions it depends on');
 PERFORM public.mp_admin_propose_photo_design('composition','CR-01',0,jsonb_set(pg_temp.comp('cr-independent',0,'infiniti-marketpass',1,'dusk','centered'),'{nativeProfile}','"cr-original-3x1"'),'CR-01 r1');

 -- lighting and native profile the Inventory compositions depend on
 PERFORM public.mp_admin_propose_photo_design('lighting','inventory-neutral-daylight',0,'{"destination":"inventory","timeOfDay":"neutral-daylight","sunAzimuthDeg":70,"sunElevationDeg":55,"reflection":0.05}','Inventory light r1');
 PERFORM public.mp_admin_propose_photo_design('native-profile','inventory-oem-signature-3x2',0,'{"destination":"inventory","width":1920,"height":1280,"anchors":{"centered":{"vehicleX":0.5}},"safeAreas":{"cardBadges":[0,0,1,0.08]}}','Inventory 3x2 r1');
 PERFORM pg_temp.ok(public.mp_admin_propose_photo_design('composition','RI-03',0,pg_temp.comp('ri-signature-straight',cr,'infiniti-inv-frontal',1,'neutral-daylight','centered'),'RI-03 withdrawn')->>'status'='proposed'
  AND public.mp_admin_certify_photo_design('composition','RI-03',1,pg_temp.dig('composition','RI-03',1),'rejected',NULL)->>'status'='rejected','an author can withdraw their own proposal (rejection only)');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''composition'',''RI-01'',1,pg_temp.dig(''composition'',''RI-01'',1),''certified'',pg_temp.evid(''composition'',''RI-01'',1))','55000','dependencies are not the certified'),
  'a composition cannot be certified before its building');
 PERFORM pg_temp.ok(public.mp_admin_certify_photo_design('building','infiniti-inv-frontal',1,pg_temp.dig('building','infiniti-inv-frontal',1),'certified',pg_temp.evid('building','infiniti-inv-frontal',1))->>'status'='certified','a second Super Admin certifies the building');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''building'',''infiniti-inv-frontal'',1,pg_temp.dig(''building'',''infiniti-inv-frontal'',1),''certified'',NULL)','55000','no proposed'),'a decided revision cannot be decided again');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''composition'',''RI-01'',1,pg_temp.dig(''composition'',''RI-01'',1),''certified'',pg_temp.evid(''composition'',''RI-01'',1))','55000','lighting:inventory-neutral-daylight@r1'),
  'a composition cannot be certified before its lighting and native profile');
 PERFORM public.mp_admin_certify_photo_design('lighting','inventory-neutral-daylight',1,pg_temp.dig('lighting','inventory-neutral-daylight',1),'certified',pg_temp.evid('lighting','inventory-neutral-daylight',1));
 PERFORM public.mp_admin_certify_photo_design('native-profile','inventory-oem-signature-3x2',1,pg_temp.dig('native-profile','inventory-oem-signature-3x2',1),'certified',pg_temp.evid('native-profile','inventory-oem-signature-3x2',1));
 PERFORM pg_temp.ok(public.mp_admin_certify_photo_design('composition','RI-01',1,pg_temp.dig('composition','RI-01',1),'certified',pg_temp.evid('composition','RI-01',1))->>'status'='certified','with its dependencies certified, the composition is certified');
 PERFORM pg_temp.ok((public.mp_composition_design_state('RI-01')->>'eligible')::boolean,'RI-01 is eligible in the scratch fixture (calibrated camera, current dependencies)');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''composition'',''CR-01'',1,pg_temp.dig(''composition'',''CR-01'',1),''certified'',pg_temp.evid(''composition'',''CR-01'',1))','55000','held'),'Customer Room compositions stay held');
 PERFORM pg_temp.ok(public.mp_composition_design_state('CR-01')->'blockers' ? 'customer-room-held','the held reason is reported');
 PERFORM pg_temp.ok(public.mp_composition_design_state('MP-03')->'blockers' ? 'composition-not-certified','an uncertified composition is not eligible');

 -- Dependency change invalidates; rollback is a new revision
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_propose_photo_design('building','infiniti-inv-frontal',1,pg_temp.bld('inventory-frontal',0,0,'{"heightM":7.0}'),'frontal building r2');
 PERFORM pg_temp.act(b);
 PERFORM public.mp_admin_certify_photo_design('building','infiniti-inv-frontal',2,pg_temp.dig('building','infiniti-inv-frontal',2),'certified',pg_temp.evid('building','infiniti-inv-frontal',2));
 s:=public.mp_composition_design_state('RI-01');
 PERFORM pg_temp.ok(NOT (s->>'eligible')::boolean AND s->'blockers' ? 'dependency-superseded:building:infiniti-inv-frontal@r1','superseding the building makes RI-01 ineligible until it is recertified');
 PERFORM pg_temp.act(a);
 s:=public.mp_admin_restore_photo_design('building','infiniti-inv-frontal',1,2,'restore r1 design');
 PERFORM pg_temp.ok((s->>'revision')::int=3 AND s->>'status'='proposed'
  AND (SELECT restored_from=1 AND spec=(SELECT spec FROM public.mp_photographic_design_revisions WHERE kind='building' AND subject='infiniti-inv-frontal' AND revision=1)
       FROM public.mp_photographic_design_revisions WHERE kind='building' AND subject='infiniti-inv-frontal' AND revision=3),
  'restoring r1 creates r3 with the same content, proposed, not certified');
 PERFORM pg_temp.ok((SELECT status FROM public.mp_photographic_design_revisions WHERE kind='building' AND subject='infiniti-inv-frontal' AND revision=1)='superseded',
  'the old revision itself stays superseded');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_restore_photo_design(''building'',''infiniti-marketpass'',1,1,''test'')','55000','previously certified'),'an uncertified revision cannot be restored');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_certify_photo_design(''building'',''infiniti-inv-frontal'',3,pg_temp.dig(''building'',''infiniti-inv-frontal'',3),''certified'',pg_temp.evid(''building'',''infiniti-inv-frontal'',3))','42501','independent'),
  'the restorer cannot certify the restore');

 -- Immutability
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_photographic_design_revisions SET spec=''{}''::jsonb WHERE subject=''infiniti-inv-frontal'' AND revision=2','42501','immutable')
  AND pg_temp.raises('UPDATE public.mp_photographic_design_revisions SET status=''certified'' WHERE subject=''infiniti-inv-frontal'' AND revision=1','42501','immutable')
  AND pg_temp.raises('DELETE FROM public.mp_photographic_design_revisions','42501','immutable')
  AND pg_temp.raises('TRUNCATE public.mp_photographic_design_revisions CASCADE','42501',''),'revisions cannot be edited, revived, deleted or truncated');

 -- Dealer selections resolve to composition IDs only
 PERFORM pg_temp.ok(public.mp_composition_for_selection('marketpass','dusk','centered')='MP-01' AND public.mp_composition_for_selection('marketpass','dusk','right')='MP-02'
  AND public.mp_composition_for_selection('marketpass','daylight','centered')='MP-03' AND public.mp_composition_for_selection('marketpass','daylight','right')='MP-04'
  AND public.mp_composition_for_selection('customer-room','dusk')='CR-01' AND public.mp_composition_for_selection('customer-room','daylight')='CR-02'
  AND public.mp_composition_for_selection('inventory',NULL,NULL,'frontal','straight')='RI-01' AND public.mp_composition_for_selection('inventory',NULL,NULL,'frontal','sport')='RI-02'
  AND public.mp_composition_for_selection('inventory',NULL,NULL,'off-angle','straight')='RI-03' AND public.mp_composition_for_selection('inventory',NULL,NULL,'off-angle','sport')='RI-04'
  AND public.mp_composition_for_selection('marketpass','noon','centered') IS NULL,'every dealer selection maps to exactly one of the ten compositions');
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_admin_certify_photo_design(text,text,integer,text,text,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_composition_design_state(text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_composition_for_selection(text,text,text,text,text)','EXECUTE'),'anonymous callers have no access');

 -- Lighting, season and native-profile authority; showroom height envelope
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''tall-mp'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',66,15,'{"heightM":41.8}')),'22023','4-12 m'),
  'a 41.8 m MarketPASS facade is refused as a showroom');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''lighting'',''inv-dusk'',0,''{"destination":"inventory","timeOfDay":"dusk","sunAzimuthDeg":70,"sunElevationDeg":-4,"reflection":0.1}'',''test'')','22023','neutral daylight'),
  'Inventory lighting cannot be dusk');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''season'',''inv-winter'',0,''{"destination":"inventory","season":"winter","climateRule":"snow"}'',''test'')','22023','no seasonal'),
  'Inventory has no seasonal variants');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''native-profile'',''mp-ref02-desktop'',0,''{"destination":"marketpass","width":1920,"height":1080,"anchors":{"centered":{"vehicleX":0.5,"yaw":30}},"safeAreas":{}}'',''test'')','22023','native profile'),
  'a native profile cannot carry camera geometry in its anchors');
 s:=public.mp_admin_propose_photo_design('lighting','mp-dusk',0,'{"destination":"marketpass","timeOfDay":"dusk","sunAzimuthDeg":250,"sunElevationDeg":-4,"reflection":0.18}','MarketPASS dusk r1');
 PERFORM pg_temp.ok(s->>'status'='proposed','MarketPASS dusk lighting is a Super Admin design revision');
 s:=public.mp_admin_propose_photo_design('native-profile','mp-ref02-desktop',0,'{"destination":"marketpass","width":1920,"height":1080,"anchors":{"centered":{"vehicleX":0.5},"right":{"vehicleX":0.66}},"safeAreas":{"leftInfo":[0,0,0.34,1]}}','REF-02 desktop r1');
 PERFORM pg_temp.ok(s->>'status'='proposed','native profiles with anchors and safe areas are Super Admin design revisions');
 PERFORM pg_temp.act(dealer);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''season'',''mp-winter'',0,''{"destination":"marketpass","season":"winter","climateRule":"rooftop-aware"}'',''test'')','42501','not authorized'),
  'a rooftop user cannot define seasons');

 -- JSON nulls and type confusion fail closed (third review)
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''null-height'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',66,15,'{"heightM":null}')),'22023','invalid building spec')
  AND pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''null-roof'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',66,15,'{"projectedRooflineDeg":null}')),'22023','invalid building spec')
  AND pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''str-height'',0,%L,''test'')',pg_temp.bld('marketpass-rear-right',66,15,'{"heightM":"41.8"}')),'22023','invalid building spec'),
  'a JSON null or string cannot skip the building checks');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''steering'',''sport-null'',0,''{"outerDeg":null,"innerDeg":1,"rearDeg":0,"wheelbaseM":2.9,"trackM":1.7}'',''test'')','22023','invalid steering spec')
  AND pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''lighting'',''null-light'',0,''{"destination":"marketpass","timeOfDay":"dusk","sunAzimuthDeg":"west","sunElevationDeg":null,"reflection":null}'',''test'')','22023','invalid lighting spec')
  AND pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''season'',''null-season'',0,''{"destination":"marketpass","season":null,"climateRule":null}'',''test'')','22023','invalid season spec')
  AND pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''native-profile'',''null-profile'',0,''{"destination":"marketpass","width":null,"height":null,"anchors":{},"safeAreas":{}}'',''test'')','22023','invalid native profile spec')
  AND pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''MP-04'',0,%L,''test'')',jsonb_set(pg_temp.comp('mp-locked-straight',1,'infiniti-marketpass',1,'daylight','right'),'{proofSha256}','null')),'22023','invalid composition spec'),
  'JSON nulls fail closed for steering, lighting, season, native profile and composition');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''lighting'',''bright-dusk'',0,''{"destination":"marketpass","timeOfDay":"dusk","sunAzimuthDeg":250,"sunElevationDeg":80,"reflection":0.2}'',''test'')','22023','time of day'),
  'dusk lighting cannot have the sun high in the sky');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_propose_photo_design(''native-profile'',''sneaky-profile'',0,''{"destination":"marketpass","width":1920,"height":1080,"anchors":{},"safeAreas":{"leftInfo":{"cameraHeightM":1.1}}}'',''test'')','22023','invalid native profile spec'),
  'camera geometry cannot ride in a native profile''s safe areas');

 -- Evidence packages: stored, immutable, independent, and reproducing the declared values
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_propose_photo_design('building','evidence-bld',0,pg_temp.bld('marketpass-rear-right',68.7,15.05,'{"heightM":8.0}'),'evidence building r1');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_register_photo_evidence(%L)',jsonb_build_object('subjectKind','building','subject','evidence-bld','revision',1,
   'specSha256',pg_temp.dig('building','evidence-bld',1),'outcome','reproduced','reproduction',jsonb_build_object('reproducedHeightM',8,'reproducedRooflineDeg',15.05,'reproducedFacadeYawDeg',68.7),
   'method','self-review by the author','reviewer','author','artifacts',jsonb_build_array(repeat('f',64)))),'42501','other than the author'),'the author cannot register evidence for their own revision');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''building'',''evidence-bld'',1,%L,''certified'',%L)',pg_temp.dig('building','evidence-bld',1),
   pg_temp.evid('building','evidence-bld',1,'reproduced','{"reproducedHeightM":41.8}')),'55000','not reproduced'),
  'a declared building height that the independent reproduction did not reach is not certified');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''building'',''evidence-bld'',1,%L,''certified'',%L)',pg_temp.dig('building','evidence-bld',1),
   pg_temp.evid('building','evidence-bld',1,'not-reproduced')),'55000','did not reproduce'),'a not-reproduced package cannot certify');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''building'',''evidence-bld'',1,%L,''certified'',%L)',pg_temp.dig('building','evidence-bld',1),
   pg_temp.evid('building','infiniti-inv-frontal',2)),'22023','different revision'),'evidence for another revision cannot certify this one');
 PERFORM pg_temp.ok(public.mp_admin_certify_photo_design('building','evidence-bld',1,pg_temp.dig('building','evidence-bld',1),'certified',pg_temp.evid('building','evidence-bld',1))->>'status'='certified',
  'a matching independent reproduction certifies the building');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_photo_evidence_packages SET outcome=''reproduced''','42501','immutable')
  AND pg_temp.raises('DELETE FROM public.mp_photo_evidence_packages','42501','immutable') AND pg_temp.raises('TRUNCATE public.mp_photo_evidence_packages','42501','immutable'),
  'evidence packages cannot be edited, deleted or truncated');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''native-profile'',''mp-ref02-desktop'',1,%L,''certified'',%L)',pg_temp.dig('native-profile','mp-ref02-desktop',1),
  pg_temp.evid('native-profile','mp-ref02-desktop',1,'reproduced','{"reproducedWidth":1920,"reproducedHeight":1088}')),'55000','native canvas'),'a native profile is certified only on an exact reproduced canvas');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''lighting'',''mp-dusk'',1,%L,''certified'',%L)',pg_temp.dig('lighting','mp-dusk',1),
  pg_temp.evid('lighting','mp-dusk',1,'reproduced','{"reproducedSunAzimuthDeg":245}')),'55000','sun direction'),'lighting is certified only on a reproduced sun direction');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT pg_temp.evid(''lighting'',''mp-dusk'',1,''reproduced'',''{"reproducedSunElevationDeg":"low"}'')','22023','reproduced values'),
  'lighting evidence must carry numeric reproduced values, not a bare outcome');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''lighting'',''mp-dusk'',1,%L,''certified'',%L)',pg_temp.dig('lighting','mp-dusk',1),repeat('9',64)),'22023','registered evidence package'),
  'an unregistered digest is not evidence');

 -- Composition-selection runtime with seasonal intelligence
 s:=public.mp_resolve_composition('{"destination":"inventory","condition":"used","inventory":{"building":"frontal","wheels":"sport"}}');
 PERFORM pg_temp.ok(s->>'source'='vin-photography' AND s->'composition'='null'::jsonb,'used and CPO inventory keep VIN photography');
 s:=public.mp_resolve_composition('{"destination":"inventory","condition":"new","inventory":{"building":"frontal","wheels":"straight"},"date":"2027-01-15"}');
 PERFORM pg_temp.ok(s->>'composition'='RI-01' AND s->>'lighting'='neutral-daylight' AND s->>'season'='neutral','new inventory resolves to RI-01, neutral daylight, no season');
 s:=public.mp_resolve_composition('{"destination":"marketpass","marketpass":{"lighting":"dusk","placement":"right","seasonMode":"auto"},"rooftop":{"state":"FL"},"date":"2027-01-15"}');
 PERFORM pg_temp.ok(s->>'composition'='MP-02' AND s->>'season'='neutral' AND NOT (s->>'eligible')::boolean AND s->>'fallback'='current-approved-artwork',
  'a Florida rooftop in January gets no winter variant; an uncertified MarketPASS composition falls back explicitly');
 s:=public.mp_resolve_composition('{"destination":"marketpass","marketpass":{"lighting":"daylight","placement":"centered","seasonMode":"seasonal"},"rooftop":{"state":"CT"},"date":"2027-01-15"}');
 PERFORM pg_temp.ok(s->>'season'='neutral' AND s->'reasons' ? 'season-not-certified:winter','a Connecticut rooftop in January asks for winter, which is not certified yet');
 PERFORM pg_temp.act(a);
 PERFORM public.mp_admin_propose_photo_design('season','marketpass-winter',0,'{"destination":"marketpass","season":"winter","climateRule":"rooftop climate allows seasonal snow"}','winter r1');
 PERFORM pg_temp.act(b);
 PERFORM public.mp_admin_certify_photo_design('season','marketpass-winter',1,pg_temp.dig('season','marketpass-winter',1),'certified',pg_temp.evid('season','marketpass-winter',1));
 s:=public.mp_resolve_composition('{"destination":"marketpass","marketpass":{"lighting":"daylight","placement":"centered","seasonMode":"seasonal"},"rooftop":{"state":"CT"},"date":"2027-01-15"}');
 PERFORM pg_temp.ok(s->>'season'='winter','once certified, Connecticut gets the winter variant in January');
 s:=public.mp_resolve_composition('{"destination":"marketpass","marketpass":{"lighting":"daylight","placement":"centered","seasonMode":"locked","lockedSeason":"winter"},"rooftop":{"state":"HI"},"date":"2027-07-15"}');
 PERFORM pg_temp.ok(s->>'season'='neutral' AND s->'reasons' ? 'winter-not-available-in-this-climate','a locked winter season is refused for Hawaii');
 s:=public.mp_resolve_composition('{"destination":"marketpass","marketpass":{"lighting":"daylight","placement":"centered","seasonMode":"auto"},"rooftop":{"state":"CT"},"date":"2027-07-15"}');
 PERFORM pg_temp.ok(s->>'season'='neutral' AND s->'reasons' ? 'season-not-certified:summer','summer resolves through the same certification gate');
 s:=public.mp_resolve_composition('{"destination":"customer-room","customerRoom":{"lighting":"dusk","fallback":"marketpass-gallery"}}');
 PERFORM pg_temp.ok(s->>'composition'='CR-01' AND NOT (s->>'eligible')::boolean AND s->'reasons' ? 'customer-room-held' AND s->>'fallback'='marketpass-gallery','Customer Room stays held and falls back');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_resolve_composition(''{"destination":"marketpass","marketpass":{"lighting":"daylight","placement":"centered","cameraHeightM":1.1}}'')','22023','invalid selection'),
  'a selection request cannot carry geometry');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_resolve_composition(''{"destination":"marketpass","marketpass":{"lighting":"noon"}}'')','22023','invalid selection'),'unknown options are refused');

 -- Super Admin projection is read-only and complete
 PERFORM pg_temp.act(dealer);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_photographic_design_projection(''v1'')','42501','not authorized'),'a rooftop user cannot read the photographic authority projection');
 PERFORM pg_temp.act(a);
 s:=public.mp_admin_photographic_design_projection('v1');
 PERFORM pg_temp.ok(jsonb_array_length(s->'compositions')=10 AND s->>'readOnly'='true' AND s->>'customerRoom'='held','the projection lists all ten compositions, read-only');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM jsonb_array_elements(s->'compositions') c WHERE c->>'composition'='RI-01' AND NOT (c->>'eligible')::boolean)
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(s->'designs') d WHERE d->>'subject'='RI-01' AND d->'staleDependencies' ? 'building:infiniti-inv-frontal@r1'),
  'the projection shows RI-01 blocked by its superseded building');
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_photographic_design_projection(''v2'')','22023','unsupported'),'unknown projection versions are refused');

 -- Review findings (independent reproduction, second round)
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''composition'',''cr-01'',0,%L,''test'')',pg_temp.comp('cr-independent',0,'infiniti-marketpass',1,'dusk','centered')),'22023','compositions are'),
  'a lowercase composition subject cannot dodge the Customer Room hold or identity rules');
 PERFORM pg_temp.ok(pg_temp.raises('INSERT INTO public.mp_photographic_design_revisions(kind,subject,revision,spec,spec_sha256,reason,authored_by,status,certified_by,certified_at,certification_evidence_sha256) '||
  'VALUES (''building'',''forged-bld'',1,''{}''::jsonb,encode(sha256(''{}''::bytea),''hex''),''forged'','''||a||''',''certified'','''||b||''',now(),repeat(''e'',64))','42501','starts as a proposal'),
  'a row cannot be inserted already certified, even by the table owner');
 PERFORM pg_temp.ok(pg_temp.raises('INSERT INTO public.mp_photographic_design_revisions(kind,subject,revision,spec,spec_sha256,reason,authored_by) '||
  'VALUES (''building'',''infiniti-inv-frontal'',9,''{}''::jsonb,encode(sha256(convert_to(''{}'',''UTF8'')),''hex''),''skip'','''||a||''')','42501','consecutively'),'revision numbers cannot skip');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_propose_photo_design(''building'',''infiniti-marketpass'',1,%L,''test'',1)',pg_temp.bld('marketpass-rear-right',60,10)),'42501','copy a previously certified'),
  'a proposal cannot claim to restore a revision it does not copy');
 PERFORM public.mp_admin_propose_photo_design('composition','MP-03',0,jsonb_set(pg_temp.comp('mp-locked-straight',1,'infiniti-inv-frontal',2,'daylight','centered'),'{nativeProfile}','"mp-ref02-desktop"'),'MP-03 on the wrong building');
 PERFORM pg_temp.act(b);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''building'',''infiniti-marketpass'',1,%L,''certified'',%L)',repeat('0',64),ev),'22023','exact spec digest'),
  'a certifier must name the exact spec digest reviewed');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''building'',''infiniti-marketpass'',1,%L,''certified'',%L)',pg_temp.dig('building','infiniti-marketpass',1),pg_temp.dig('building','infiniti-marketpass',1)),'22023','registered evidence package'),
  'the proposal''s own digest is not evidence');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_admin_certify_photo_design(''composition'',''MP-03'',1,%L,''certified'',%L)',pg_temp.dig('composition','MP-03',1),pg_temp.evid('composition','MP-03',1)),'55000','building:infiniti-inv-frontal'),
  'a MarketPASS composition cannot be certified on an Inventory building');
END $$;
ROLLBACK;

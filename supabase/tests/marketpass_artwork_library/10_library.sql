-- Central artwork library (proposed 20261215180000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE NOTICE 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,p_sql; RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
-- register(kind, sha, oem, destination, profile, w, h, config, camera, background, parent, provenance, supersedes)
CREATE FUNCTION pg_temp.reg(p_actor text,p_kind text,p_sha text,p_oem text,p_dest text,p_profile text,p_w int,p_h int,p_cfg text,p_cam text,
 p_bg text,p_parent uuid,p_prov jsonb,p_sup uuid DEFAULT NULL) RETURNS text LANGUAGE sql AS $$
 SELECT format('SELECT public.mp_library_register(%L,%L,%L,%L,%L,%L,%s,%s,1000,%L,%L,%L,%L,%L,%L)',p_actor,p_kind,p_sha,p_oem,p_dest,p_profile,p_w,p_h,
  p_cfg,p_cam,p_bg,p_parent,p_prov,p_sup) $$;
CREATE FUNCTION pg_temp.go(p_sql text) RETURNS uuid LANGUAGE plpgsql AS $$ DECLARE v uuid; BEGIN EXECUTE p_sql INTO v; RETURN v; END $$;
CREATE FUNCTION pg_temp.intake(p_ref text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('source','manual-intake','evidence_sha256',repeat('9',64),'intake_ref','intake '||p_ref) $$;
CREATE FUNCTION pg_temp.derived(p_parent uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('source','derived','parent_sha',(SELECT sha256 FROM public.mp_library_assets WHERE id=p_parent)) $$;
CREATE FUNCTION pg_temp.accept(p_asset uuid,p_reg text,p_rev text) RETURNS text LANGUAGE sql AS $$
 SELECT public.mp_library_record_readback(p_reg::uuid,p_asset,(SELECT sha256 FROM public.mp_library_assets WHERE id=p_asset),1000)||'/'||public.mp_library_approve(p_rev::uuid,p_asset) $$;

DO $$
DECLARE a text:='71000000-0000-4000-8000-00000000000a'; b text:='71000000-0000-4000-8000-00000000000b';
 cam text:='ri-signature-straight'; cfg text:=repeat('a1',32); cfg2 text:=repeat('a2',32);
 bg uuid; bg2 uuid; bgn uuid; vm uuid; vm2 uuid; cmp uuid; cmp2 uuid; rnd uuid; lay uuid; hist text; s text; n int;
BEGIN
 SELECT sha256 INTO hist FROM public.mp_historical_artwork_digests ORDER BY sha256 LIMIT 1;
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_historical_artwork_digests)=716,'the 716 historical digests are preserved');

 -- Admission
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',hist,'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('h')),'42501','historical-or-excluded'),
  'a historical archive digest can never be registered');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('ee',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('h')),'42501','historical-or-excluded'),
  'an excluded generation digest can never be registered');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,
   jsonb_build_object('source','manual-intake','evidence_sha256',hist,'intake_ref','intake x')),'42501','historical-or-excluded'),
  'historical evidence cannot launder an asset in');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','customer-room','cr-desktop',1536,382,NULL,NULL,NULL,NULL,pg_temp.intake('cr')),'42501','Customer Room is held'),
  'Customer Room assets are not admitted');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'nissan','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('p')),'42501','no approved OEM plate'),
  'an INFINITI plate cannot be registered as a Nissan background');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-4x3',1920,1440,NULL,NULL,NULL,NULL,pg_temp.intake('p')),'42501','no approved OEM plate'),
  'a plate is bound to its native profile');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1281,NULL,NULL,NULL,NULL,pg_temp.intake('p')),'22023','native canvas'),
  'non-native dimensions are refused');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,'{"source":"generation-output"}'),'22023','provenance route'),
  'a background master only enters by manual intake');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,'{"source":"manual-intake"}'),'22023','evidence digest'),
  'manual intake needs evidence');

 bg:=pg_temp.go(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b1')));
 PERFORM pg_temp.ok((SELECT state='registered' AND version=1 AND storage_key='mp-private/library/oem-background-master/'||repeat('b1',32)||'.webp' FROM public.mp_library_assets WHERE id=bg),
  'a background master registers privately at version 1');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('again'),bg),'23505',''),
  'the same digest can never be registered twice');

 -- Readback and approval
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_library_approve(%L,%L)',b,bg),'55000','read-back'),'an unread asset cannot be approved');
 PERFORM pg_temp.ok(public.mp_library_record_readback(a::uuid,bg,repeat('00',32),1000)='mismatch','a wrong readback digest is recorded as a mismatch');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_library_assets WHERE id=bg)='registered','a mismatch does not verify');
 PERFORM pg_temp.ok(public.mp_library_record_readback(a::uuid,bg,repeat('b1',32),999)='mismatch','a wrong readback size is a mismatch');
 PERFORM pg_temp.ok(public.mp_library_record_readback(a::uuid,bg,repeat('b1',32),1000)='verified','an exact readback verifies');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_library_approve(%L,%L)',a,bg),'42501','independent'),'the registrar cannot approve');
 PERFORM pg_temp.ok(public.mp_library_approve(b::uuid,bg)='approved','an independent reviewer approves');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_library_storage_checks WHERE asset_id=bg)=3,'every readback check is kept');
 bgn:=pg_temp.go(pg_temp.reg(a,'oem-background-master',repeat('b2',32),'nissan','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b2')));
 PERFORM pg_temp.accept(bgn,a,b);

 -- Vehicle masters
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg,'mp-locked-straight',NULL,NULL,pg_temp.intake('v')),'42501','camera-not-calibrated'),
  'a vehicle master needs an independently calibrated camera');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg2,cam,NULL,NULL,pg_temp.intake('v')),'42501','configuration not verified'),
  'a Nissan configuration cannot back an INFINITI vehicle master');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,repeat('a9',32),cam,NULL,NULL,pg_temp.intake('v')),'42501','configuration not verified'),
  'an unverified configuration is refused');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,jsonb_build_object('source','generation-output','output_id',gen_random_uuid())),'42501','no approved generation output'),
  'a generation provenance must name an approved output of the same digest');
 vm:=pg_temp.go(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('verified capture')));
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f5',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('dup')),'23505','duplicate master'),
  'a second live vehicle master for one configuration and camera is refused');
 PERFORM pg_temp.ok((SELECT camera_revision=(SELECT revision FROM public.mp_composition_camera_profiles WHERE id=cam)
   AND camera_fingerprint=public.mp_composition_camera_fingerprint(cam) FROM public.mp_library_assets WHERE id=vm),'the vehicle master records the calibration revision and fingerprint');

 -- Derivatives
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b1',32),vm,pg_temp.intake('c')),'42501','parent not approved'),
  'a composition cannot derive from an unapproved vehicle master');
 PERFORM pg_temp.accept(vm,a,b);
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b2',32),vm,pg_temp.intake('c')),'42501','cross-OEM'),
  'an INFINITI vehicle cannot be composed on a Nissan plate');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'native-composition',repeat('c5',32),'nissan','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b2',32),vm,pg_temp.intake('c')),'42501',''),
  'an INFINITI master cannot be relabelled as Nissan');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-4x3',1920,1440,cfg,cam,repeat('b1',32),vm,pg_temp.intake('c')),'42501','cross-OEM or cross-profile'),
  'a 3x2 plate cannot back a 4x3 composition');
 cmp:=pg_temp.go(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b1',32),vm,pg_temp.intake('composition c5')));
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',960,640,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)),'42501','parent not approved'),
  'no rendition from an unapproved composition');
 PERFORM pg_temp.accept(cmp,a,b);
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',960,700,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)),'22023','aspect ratio'),
  'a rendition cannot change the aspect ratio');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',3840,2560,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)),'22023','scale down'),
  'a rendition cannot upscale');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-4x3',960,720,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)),'42501','keeps its composition profile'),
  'a rendition cannot move to another native profile');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',960,640,cfg,cam,repeat('b1',32),cmp,jsonb_build_object('source','derived','parent_sha',repeat('00',32))),'22023','parent digest'),
  'a derivation must name its real parent digest');
 rnd:=pg_temp.go(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',960,640,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)));
 PERFORM pg_temp.accept(rnd,a,b);
 PERFORM pg_temp.ok(public.mp_library_usable(rnd),'an approved rendition over an approved chain is usable');
 lay:=pg_temp.go(pg_temp.reg(a,'vehicle-layer',repeat('e5',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,vm,pg_temp.derived(vm)));
 PERFORM pg_temp.ok((SELECT parent_id=vm AND state='registered' FROM public.mp_library_assets WHERE id=lay),'a transparent vehicle layer derives from its approved master');

 -- Immutability
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_library_assets SET sha256=%L WHERE id=%L',repeat('ab',32),bg),'42501','immutable'),'a digest cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_library_assets SET oem=''nissan'' WHERE id=%L',bg),'42501','immutable'),'an OEM cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format('UPDATE public.mp_library_assets SET state=''verified'' WHERE id=%L',bg),'42501','immutable'),'approval cannot be walked back');
 PERFORM pg_temp.ok(pg_temp.raises(format('DELETE FROM public.mp_library_assets WHERE id=%L',rnd),'42501','never deleted'),'assets are never deleted');
 PERFORM pg_temp.ok(pg_temp.raises('TRUNCATE public.mp_library_assets CASCADE','42501',''),'the library cannot be truncated');
 PERFORM pg_temp.ok(pg_temp.raises('DELETE FROM public.mp_library_storage_checks','42501','append-only'),'storage checks are append-only');

 -- Replacement without deletion
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b3',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('v2'),bg),'22023','same lineage'),
  'an angled plate cannot replace a straight-on plate');
 vm2:=pg_temp.go(pg_temp.reg(a,'vehicle-master',repeat('f3',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('recapture'),vm));
 PERFORM pg_temp.ok((SELECT version=2 AND supersedes=vm FROM public.mp_library_assets WHERE id=vm2),'a vehicle master replacement is the next version');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f4',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('again'),vm),'23505','already pending'),
  'only one pending replacement per lineage');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'oem-background-master',repeat('b4',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b4'),bg),'42501','no approved OEM plate'),
  'a replacement plate must itself be approved by the plate authority');
 UPDATE public.mp_generation_oem_backgrounds SET status='withdrawn' WHERE background_sha=repeat('b1',32);
 PERFORM pg_temp.ok(NOT public.mp_library_usable(bg) AND NOT public.mp_library_usable(rnd),'withdrawing the plate makes its library master and everything on it unusable');
 INSERT INTO public.mp_plate_provenance(background_sha,source,oem,device_profile,background_version,master_spec_id,master_spec_sha256,licence_evidence_sha256,recorded_by)
 VALUES (repeat('b4',32),'supplied','infiniti','inventory-oem-classic-3x2','straight-on','infiniti-inventory-straight-on-inventory-oem-classic-3x2',repeat('9f',32),repeat('9e',32),a::uuid);
 INSERT INTO public.mp_generation_oem_backgrounds(oem,device_profile,facade_family,background_version,width,height,background_sha,evidence_ref,status,recorded_by,approved_by)
 VALUES ('infiniti','inventory-oem-classic-3x2','inventory-oem-classic','straight-on',1920,1280,repeat('b4',32),'replacement plate','approved',a::uuid,b::uuid);
 bg2:=pg_temp.go(pg_temp.reg(a,'oem-background-master',repeat('b4',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b4'),bg));
 PERFORM pg_temp.ok((SELECT version=2 AND supersedes=bg FROM public.mp_library_assets WHERE id=bg2),'a replacement is the next version of the lineage');
 PERFORM pg_temp.accept(bg2,a,b);
 PERFORM pg_temp.ok((SELECT state='retired' AND retired_reason='superseded by '||bg2::text FROM public.mp_library_assets WHERE id=bg),'approving the replacement retires the old master');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_library_assets WHERE lineage=(SELECT lineage FROM public.mp_library_assets WHERE id=bg))=2,'both versions are kept');
 PERFORM pg_temp.ok(NOT public.mp_library_usable(rnd),'artwork over a superseded background stays unusable');

 -- Retirement and calibration change
 PERFORM pg_temp.ok(public.mp_library_retire(b::uuid,cmp,'reshoot requested')='retired','a composition retires with a reason');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_library_assets WHERE id=cmp)='retired' AND NOT public.mp_library_usable(cmp),'a retired composition stays recorded and unusable');
 PERFORM pg_temp.ok(public.mp_library_record_readback(a::uuid,lay,repeat('e5',32),1000)='verified','the vehicle layer reads back');
 INSERT INTO public.mp_camera_design_targets(camera_profile,revision,contract_repository,contract_commit,contract_sha256,scene_contract_sha256,orientation,
  yaw_deg_from_head_on,camera_height_m,lens_equivalent_mm,roll_deg,wheel_steering_deg,reason,authored_by)
 VALUES (cam,2,'KenCarbiz/marketpass-artwork',repeat('9',40),repeat('6',64),repeat('7',64),'driver-side-front-three-quarter-nose-left',30,1.1,85,0,0,'synthetic lens change',a::uuid);
 UPDATE public.mp_camera_design_targets SET status='superseded' WHERE camera_profile=cam AND revision=1;
 UPDATE public.mp_camera_design_targets SET status='certified',certified_by=b::uuid,certified_at=clock_timestamp(),certification_evidence_sha256=repeat('8',64) WHERE camera_profile=cam AND revision=2;
 UPDATE public.mp_composition_camera_profiles SET lens_mm=85,revision=revision+1,updated_by='70000000-0000-4000-8000-00000000000e' WHERE id=cam;
 PERFORM pg_temp.ok(NOT public.mp_library_usable(vm),'a calibration change makes earlier vehicle masters unusable');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_library_approve(%L,%L)',b,lay),'55000','calibration-superseded'),'an asset made under a superseded calibration cannot be approved');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'vehicle-master',repeat('f2',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('v')),'42501','camera-not-calibrated'),
  'an unreviewed new calibration admits nothing');

 -- Orphan reconciliation (report only)
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_library_reconcile_storage('[]'::jsonb) WHERE finding='missing-object')=(SELECT count(*) FROM public.mp_library_assets),
  'with an empty listing every asset, retired ones included, is reported missing');
 SELECT count(*) INTO n FROM public.mp_library_reconcile_storage(
  (SELECT jsonb_agg(jsonb_build_object('key',storage_key,'sha256',sha256,'byte_count',byte_count)) FROM public.mp_library_assets)
  ||jsonb_build_array(jsonb_build_object('key','mp-private/library/native-composition/'||repeat('77',32)||'.webp','sha256',repeat('77',32),'byte_count',5),
                      jsonb_build_object('key','other/prefix.webp','sha256',repeat('78',32),'byte_count',5)));
 PERFORM pg_temp.ok(n=1,'a complete listing reports only the unregistered library object');
 PERFORM pg_temp.ok((SELECT finding FROM public.mp_library_reconcile_storage(
  (SELECT jsonb_agg(jsonb_build_object('key',storage_key,'sha256',CASE WHEN id=rnd THEN repeat('00',32) ELSE sha256 END,'byte_count',byte_count)) FROM public.mp_library_assets)))='digest-mismatch',
  'a stored object whose digest changed is reported');

 -- Privileges and generation state
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_library_register(uuid,text,text,text,text,text,integer,integer,bigint,text,text,text,uuid,jsonb,uuid)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_library_approve(uuid,uuid)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_library_approve(uuid,uuid)','EXECUTE'),'only the service role can run the library');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_library_assets','SELECT') AND NOT has_table_privilege('anon','public.mp_library_storage_checks','SELECT'),
  'browsers cannot read the library');
 PERFORM pg_temp.ok((SELECT mode FROM public.mp_generation_control)='disabled','generation stays disabled');
END $$;
ROLLBACK;

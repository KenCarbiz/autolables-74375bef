-- Post-approval storage integrity on the artwork library (proposed 20261215180000).
-- An approved asset whose latest physical readback fails is unusable at once,
-- and so is everything composed on it. Scratch only; rolls back.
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

CREATE FUNCTION pg_temp.read(p_asset uuid,p_ok boolean DEFAULT true) RETURNS text LANGUAGE sql AS $$
 SELECT public.mp_library_record_readback('71000000-0000-4000-8000-00000000000a',p_asset,
  CASE WHEN p_ok THEN (SELECT sha256 FROM public.mp_library_assets WHERE id=p_asset) ELSE repeat('00',32) END,1000) $$;
CREATE FUNCTION pg_temp.listing(p_skip uuid[] DEFAULT '{}',p_bad uuid[] DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',storage_key,'sha256',CASE WHEN id=ANY(p_bad) THEN repeat('00',32) ELSE sha256 END,'byte_count',byte_count)),'[]'::jsonb)
 FROM public.mp_library_assets WHERE NOT id=ANY(p_skip) $$;
DO $$
DECLARE a text:='71000000-0000-4000-8000-00000000000a'; b text:='71000000-0000-4000-8000-00000000000b';
 cam text:='ri-signature-straight'; cfg text:=repeat('a1',32); bg uuid; vm uuid; cmp uuid; rnd uuid; rnd2 uuid; n bigint; r jsonb;
BEGIN
 bg:=pg_temp.go(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b1')));
 PERFORM pg_temp.accept(bg,a,b);
 vm:=pg_temp.go(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('capture')));
 PERFORM pg_temp.accept(vm,a,b);
 cmp:=pg_temp.go(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b1',32),vm,pg_temp.intake('composition')));
 PERFORM pg_temp.accept(cmp,a,b);
 rnd:=pg_temp.go(pg_temp.reg(a,'delivery-rendition',repeat('d5',32),'infiniti','inventory','inventory-oem-classic-3x2',960,640,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)));
 PERFORM pg_temp.accept(rnd,a,b);
 rnd2:=pg_temp.go(pg_temp.reg(a,'delivery-rendition',repeat('d6',32),'infiniti','inventory','inventory-oem-classic-3x2',480,320,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)));
 PERFORM pg_temp.read(rnd2);
 PERFORM pg_temp.ok(public.mp_library_usable(rnd) AND public.mp_library_blocker(rnd) IS NULL,'a fully verified chain is usable');

 -- Corruption of an approved composition after approval
 PERFORM pg_temp.ok(pg_temp.read(cmp,false)='mismatch','a corrupted readback of an approved composition is recorded');
 PERFORM pg_temp.ok((SELECT state FROM public.mp_library_assets WHERE id=cmp)='approved','approval is not rewritten; the record stays immutable');
 PERFORM pg_temp.ok(public.mp_library_blocker(cmp)='storage-unverified','the composition is unusable at once');
 PERFORM pg_temp.ok(public.mp_library_blocker(rnd)='storage-unverified:parent:native-composition','its delivery rendition is unusable through the parent');
 PERFORM pg_temp.ok(public.mp_library_usable(vm) AND public.mp_library_usable(bg),'the vehicle master and background are unaffected');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_library_approve(%L,%L)',b,rnd2),'55000','parent no longer usable'),'a pending rendition of a corrupted composition cannot be approved');
 PERFORM pg_temp.ok(pg_temp.raises(pg_temp.reg(a,'delivery-rendition',repeat('d7',32),'infiniti','inventory','inventory-oem-classic-3x2',240,160,cfg,cam,repeat('b1',32),cmp,pg_temp.derived(cmp)),'42501','parent not usable'),
  'no new derivative from a corrupted composition');
 PERFORM pg_temp.ok(pg_temp.read(cmp)='verified','an exact readback of the restored object is recorded');
 PERFORM pg_temp.ok(public.mp_library_usable(cmp) AND public.mp_library_usable(rnd),'the restored composition and its rendition are usable again');
 PERFORM pg_temp.ok(public.mp_library_approve(b::uuid,rnd2)='approved','after recovery the pending rendition can be approved');

 -- Corruption of the background a composition is built on
 PERFORM pg_temp.read(bg,false);
 PERFORM pg_temp.ok(public.mp_library_blocker(bg)='storage-unverified','a corrupted background master is unusable');
 PERFORM pg_temp.ok(public.mp_library_blocker(cmp)='storage-unverified:background:oem-background-master','its composition is unusable through the background');
 PERFORM pg_temp.ok(public.mp_library_blocker(rnd)='storage-unverified:background:oem-background-master'
  OR public.mp_library_blocker(rnd) LIKE 'storage-unverified:%','its renditions are unusable too');
 PERFORM pg_temp.ok(public.mp_library_usable(vm),'the vehicle master does not depend on the background');
 PERFORM pg_temp.read(bg);

 -- Missing objects from a storage listing
 r:=public.mp_library_record_listing(a::uuid,pg_temp.listing(ARRAY[vm]));
 PERFORM pg_temp.ok((r->>'missing')::int=1 AND (r->>'mismatch')::int=0 AND (r->>'matched')::int=(SELECT count(*)-1 FROM public.mp_library_assets WHERE state<>'retired'),
  'a listing without the vehicle master records it missing and the rest matched');
 PERFORM pg_temp.ok(public.mp_library_blocker(vm)='storage-unverified' AND public.mp_library_blocker(cmp)='storage-unverified:parent:vehicle-master'
  AND public.mp_library_blocker(rnd) LIKE 'storage-unverified:parent:%','a missing vehicle master blocks every composition and rendition made from it');
 PERFORM pg_temp.ok((SELECT outcome='missing' AND observed_sha IS NULL FROM public.mp_library_storage_checks WHERE asset_id=vm ORDER BY id DESC LIMIT 1),'the missing check is recorded as missing');
 r:=public.mp_library_record_listing(a::uuid,pg_temp.listing('{}',ARRAY[rnd]));
 PERFORM pg_temp.ok((r->>'mismatch')::int=1 AND NOT public.mp_library_usable(rnd) AND public.mp_library_usable(cmp),'a listing with a changed rendition blocks only that rendition');
 r:=public.mp_library_record_listing(a::uuid,pg_temp.listing());
 PERFORM pg_temp.ok((r->>'missing')::int=0 AND (r->>'mismatch')::int=0 AND public.mp_library_usable(rnd) AND public.mp_library_usable(rnd2),'a complete exact listing recovers everything');

 -- Exclusion after approval
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES (repeat('f1',32),'rejected-result','post-approval exclusion test');
 PERFORM pg_temp.ok(public.mp_library_blocker(vm)='excluded-digest' AND public.mp_library_blocker(rnd) LIKE 'excluded-digest:parent:%','excluding a digest after approval blocks it and its dependents');
 DELETE FROM public.mp_generation_excluded_digests WHERE sha256=repeat('f1',32);

 -- History
 SELECT count(*) INTO n FROM public.mp_library_storage_checks;
 PERFORM pg_temp.ok(n>=20 AND (SELECT count(*) FROM public.mp_library_storage_checks WHERE outcome<>'matched')=4,'every readback, failed ones included, is kept');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_library_storage_checks SET outcome=''matched''','42501','append-only'),'a failed readback cannot be rewritten as matched');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_library_record_readback(%L,%L,%L,NULL)',a,cmp,repeat('c5',32)),'22023','digest and a size'),'a half readback is refused');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_library_assets)=5,'no asset was deleted');
END $$;
ROLLBACK;

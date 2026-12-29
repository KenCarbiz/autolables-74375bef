-- Read-only Super Admin generation projection (proposed 20261215210000). Scratch; rolls back.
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

CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.rows() RETURNS text LANGUAGE sql AS $$
 SELECT concat_ws('|',(SELECT count(*) FROM public.mp_library_assets),(SELECT count(*) FROM public.mp_library_storage_checks),
  (SELECT count(*) FROM public.mp_generation_jobs),(SELECT count(*) FROM public.mp_generation_provider_requests),(SELECT count(*) FROM public.mp_generation_provider_charges),
  (SELECT count(*) FROM public.mp_media_admin_audit),(SELECT count(*) FROM public.mp_generation_events),(SELECT md5(row(c.*)::text) FROM public.mp_generation_control c)) $$;
DO $$
DECLARE a text:='71000000-0000-4000-8000-00000000000a'; b text:='71000000-0000-4000-8000-00000000000b';
 admin text:='71000000-0000-4000-8000-0000000000ad'; cam text:='ri-signature-straight'; cfg text:=repeat('a1',32);
 bg uuid; vm uuid; cmp uuid; p jsonb; before text; k text:='mpg:72000000-0000-4000-8000-0000000000a1';
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (admin::uuid) ON CONFLICT DO NOTHING;
 bg:=pg_temp.go(pg_temp.reg(a,'oem-background-master',repeat('b1',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,NULL,NULL,NULL,NULL,pg_temp.intake('plate b1')));
 PERFORM pg_temp.accept(bg,a,b);
 vm:=pg_temp.go(pg_temp.reg(a,'vehicle-master',repeat('f1',32),'infiniti','inventory',NULL,2400,1200,cfg,cam,NULL,NULL,pg_temp.intake('capture')));
 PERFORM pg_temp.accept(vm,a,b);
 cmp:=pg_temp.go(pg_temp.reg(a,'native-composition',repeat('c5',32),'infiniti','inventory','inventory-oem-classic-3x2',1920,1280,cfg,cam,repeat('b1',32),vm,pg_temp.intake('composition')));
 PERFORM pg_temp.accept(cmp,a,b);
 PERFORM public.mp_library_record_readback(a::uuid,cmp,repeat('00',32),1000);

 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_generation_projection()','42501','not authorized'),'an anonymous caller is refused');
 PERFORM pg_temp.act(a);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_generation_projection()','42501','not authorized'),'a non-Super Admin is refused');
 PERFORM pg_temp.act(admin);
 PERFORM pg_temp.ok(pg_temp.raises('SELECT public.mp_admin_generation_projection(''v2'')','22023','unsupported projection version'),'an unknown version is refused');
 before:=pg_temp.rows();
 p:=public.mp_admin_generation_projection();
 PERFORM pg_temp.ok(pg_temp.rows()=before,'the projection writes nothing, not even an audit row');
 PERFORM pg_temp.ok(p->>'schema'='mp-admin-generation-projection-v1' AND p->>'version'='v1' AND (p->>'readOnly')::boolean,'the contract is versioned and read-only');
 PERFORM pg_temp.ok((SELECT array_agg(kk ORDER BY kk) FROM jsonb_object_keys(p) kk)=ARRAY['backgroundMasters','cameras','control','generatedAt','jobs','library','missingArtwork',
  'oemCoverage','readOnly','releaseBlockers','schema','spend','version'],'every contract section is present');
 PERFORM pg_temp.ok(p->'control'->>'mode'='disabled' AND (p->'control'->>'realProviderLocked')::boolean,'control shows generation disabled and the provider locked');
 PERFORM pg_temp.ok((SELECT bool_and(CASE WHEN c->>'profile'=cam THEN (c->>'ready')::boolean ELSE NOT (c->>'ready')::boolean END) FROM jsonb_array_elements(p->'cameras') c)
  AND (SELECT (c->'latestEvidence'->>'independentReview')::boolean FROM jsonb_array_elements(p->'cameras') c WHERE c->>'profile'=cam),'camera readiness reflects independently reviewed evidence only');
 PERFORM pg_temp.ok((SELECT jsonb_array_length(o->'catalogs')=1 AND jsonb_array_length(o->'configurations')=1 FROM jsonb_array_elements(p->'oemCoverage') o WHERE o->>'oem'='infiniti')
  AND (SELECT jsonb_array_length(o->'catalogs')=0 FROM jsonb_array_elements(p->'oemCoverage') o WHERE o->>'oem'='hyundai'),'OEM coverage shows catalogs and verified configurations per OEM');
 PERFORM pg_temp.ok((SELECT (x->>'libraryAssetId')::uuid=bg FROM jsonb_array_elements(p->'backgroundMasters') x WHERE x->>'backgroundSha256'=repeat('b1',32)),'approved plates link to their library record');
 PERFORM pg_temp.ok((SELECT x->>'blocker'='storage-unverified' AND x->'latestStorage'->>'outcome'='mismatch' AND x->>'state'='approved' AND NOT (x->>'usable')::boolean
   FROM jsonb_array_elements(p->'library') x WHERE (x->>'id')::uuid=cmp),'the library shows the failed latest readback and the blocker');
 PERFORM pg_temp.ok((SELECT (x->>'parentId')::uuid=vm AND x->>'backgroundSha256'=repeat('b1',32) AND x->>'lineage' ~ '^[a-f0-9]{64}$' FROM jsonb_array_elements(p->'library') x WHERE (x->>'id')::uuid=cmp),
  'the library shows lineage, parent and background');
 PERFORM pg_temp.ok((p->'jobs'->'byState'->>'dispatched')::int=1 AND (SELECT x->>'dispatchKey'=k FROM jsonb_array_elements(p->'jobs'->'recent') x),'job states and dispatch keys are shown');
 PERFORM pg_temp.ok(jsonb_array_length(p->'spend'->'budgets')=1 AND (p->'spend'->'authorizations'->0->>'maxTotalCents')::int=1000,'budgets and reservations are shown');
 PERFORM pg_temp.ok((SELECT array_agg(x->>'id' ORDER BY x->>'id') FROM jsonb_array_elements(p->'releaseBlockers') x) @> ARRAY['camera-not-calibrated:mp-locked-straight',
  'customer-room-held','generation-disabled','library-asset-blocked:'||cmp::text,'oem-catalog-missing:hyundai','oem-background-missing:volkswagen','real-provider-locked'],
  'individual release blockers are named');
 PERFORM pg_temp.ok(NOT (SELECT bool_or(x->>'id'='camera-not-calibrated:'||cam) FROM jsonb_array_elements(p->'releaseBlockers') x),'a calibrated camera is not a blocker');
 -- Reconciliation shown once evidence exists (written as the service path, then read as the admin)
 PERFORM public.mp_generation_record_provider_request(k,repeat('5a',32),'r1',
  (SELECT jsonb_build_object('oem','infiniti','configurationSha',cfg,'compositionSha',m.composition_sha,'backgroundSha',repeat('b3',32),
   'cameraFingerprint',public.mp_composition_camera_fingerprint(cam),'deviceProfile','inventory-oem-classic-3x2','width',1920,'height',1280,
   'provider','test-provider','model','test-model','modelRevision','r1','seed',7,'output',jsonb_build_object('format','webp','lossless',true,'width',1920,'height',1280),'maxChargeCents',40)
   FROM public.mp_generation_composition_matrix m WHERE m.composition_code='RI-03' AND m.device_profile='inventory-oem-classic-3x2'));
 p:=public.mp_admin_generation_projection();
 PERFORM pg_temp.ok((p->'spend'->'reconciledCharges'->0->>'status')='unreconciled','a recorded request without a charge is unreconciled');
 PERFORM public.mp_generation_claim_provider_charge(k,'ch_1',30);
 p:=public.mp_admin_generation_projection();
 PERFORM pg_temp.ok((p->'spend'->'reconciledCharges'->0->>'status')='charged-not-settled' AND (p->'spend'->'reconciledCharges'->0->>'chargedCents')::int=30,
  'a charged dispatch not yet settled is shown as such');
 PERFORM pg_temp.ok(has_function_privilege('authenticated','public.mp_admin_generation_projection(text)','EXECUTE') AND NOT has_function_privilege('anon','public.mp_admin_generation_projection(text)','EXECUTE'),
  'authenticated callers reach the function, which then requires Super Admin');
 PERFORM pg_temp.ok((SELECT provolatile='s' FROM pg_proc WHERE oid='public.mp_admin_generation_projection(text)'::regprocedure),'the projection is declared STABLE (read-only)');
END $$;
ROLLBACK;

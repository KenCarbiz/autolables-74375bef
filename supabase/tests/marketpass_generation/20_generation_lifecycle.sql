-- Generation lifecycle (20261214110000) on the single #197 queue. Scratch only;
-- runs after 05_lifecycle_fixture.sql. The database owner switches to mock mode
-- inside the transaction and rolls everything back.
\set ON_ERROR_STOP 1
CREATE FUNCTION pg_temp.ok(p_cond boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',p_name; END IF; RAISE NOTICE 'ok  %',p_name; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS
 $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but it succeeded: %',p_state,p_sql; RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
-- A spec for one matrix cell; the background version comes from the matrix.
CREATE FUNCTION pg_temp.spec(p_oem text,p_code text,p_profile text,p_cfg text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem',p_oem,'destination',m.destination,'backgroundVersion',m.background_version,'compositionCode',p_code,
  'deviceProfile',p_profile,'width',n.width,'height',n.height,'configurationSha',p_cfg,'manifestRevision','2026-12-11-r2')
 FROM public.mp_generation_composition_matrix m JOIN public.mp_generation_native_profiles n USING (device_profile)
 WHERE m.composition_code=p_code AND m.device_profile=p_profile $$;
CREATE FUNCTION pg_temp.q(p_auth uuid,p_key text,p_spec jsonb) RETURNS uuid LANGUAGE sql AS $$ SELECT job_id FROM public.mp_generation_enqueue(p_auth,p_key,p_spec) $$;
CREATE FUNCTION pg_temp.lease(p_worker text) RETURNS TABLE(job_id uuid,lease_token uuid) LANGUAGE sql AS
 $$ SELECT c.job_id,c.lease_token FROM public.mp_generation_claim(p_worker,60) c $$;
CREATE FUNCTION pg_temp.finish(p_job uuid,p_lease uuid,p_result text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE j jsonb; BEGIN SELECT spec INTO j FROM public.mp_generation_jobs WHERE id=p_job;
 RETURN public.mp_generation_complete_private(p_job,p_lease,p_result,4,'mock-'||left(p_result,8),'mp-private/generation/'||p_result||'.webp',10,
  (j->>'width')::int,(j->>'height')::int,public.mp_generation_required_lineage(j)); END $$;
BEGIN;
DO $$
DECLARE own uuid:='72000000-0000-4000-8000-000000000001'; rev uuid:='72000000-0000-4000-8000-000000000002'; dual uuid:='72000000-0000-4000-8000-000000000003';
 cfg text:=repeat('a1',32); doc text:=repeat('b2',32); a uuid; s uuid; j uuid; l uuid; c record; o uuid; o2 uuid; k text; v bigint; n integer; t text; lin jsonb;
 per date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
 synth text[]:=ARRAY[repeat('d1',32),repeat('d2',32)];
BEGIN
 ------------------------------------------------------------------ shipped state
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_native_profiles)=11 AND NOT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles WHERE device_profile LIKE 'cr-%')
  AND (SELECT bool_and(manifest_blob='8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c' AND manifest_revision='2026-12-11-r2') FROM public.mp_generation_native_profiles),
  'native geometry is the pinned r2 manifest: 11 MarketPASS and Inventory profiles, no Customer Room');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_composition_matrix)=36
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_composition_matrix WHERE device_profile LIKE '%square' OR device_profile LIKE 'cr-%')
  AND (SELECT count(DISTINCT composition_code) FROM public.mp_generation_composition_matrix)=8,
  'the composition matrix is MP-01..04 x 5 MarketPASS profiles and RI-01..04 x 4 non-square Inventory profiles');
 PERFORM pg_temp.ok((SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-01' AND device_profile='mp-ref02-desktop')
  ='c65a1d27dd51e7df6fe68495ad7bb765aec4be13c189af2125b053f0a77d3928','composition hashes are the canonical SHA-256 of the contract entries');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_generation_oem_facades WHERE evidence_ref<>'synthetic'),'no unsourced OEM facade assignment ships');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own),(dual);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(rev),(dual);

 ------------------------------------------------------------------ disabled: only the stop
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(
  pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','MP-01','mp-ref02-desktop',1920,1080,repeat('e',64),repeat('f0',32),'t')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_pin_catalog('nissan',2026,'x',repeat('f',64),'oem-order-guide','test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_revoke_catalog('nissan',2026,'x','test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_configuration(repeat('a',64),'nissan',2026,'x','oem-window-sticker',repeat('b',64))$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_record_calibration('mp-locked-straight','straight',0,1,50,0,'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_record_oem_facade('nissan','inventory-oem-classic','test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_import_exclusions(repeat('e0',32),ARRAY[repeat('d1',32)])$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_exclude_digests(ARRAY[repeat('d3',32)],'historical','test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_withdraw_slot(gen_random_uuid(),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_retire(gen_random_uuid(),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_emergency_release(1,'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_enqueue_replacement(gen_random_uuid(),'key-rep-0001',gen_random_uuid(),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_complete_private(gen_random_uuid(),gen_random_uuid(),repeat('a',64),1,'r','k',1,1,1,'{}'::jsonb)$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_job_lineage(gen_random_uuid(),gen_random_uuid())$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_reconcile_storage('[]'::jsonb)$q$,'42501','disabled'),
  'while disabled every owner and worker lifecycle mutation refuses');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_review(gen_random_uuid(),'approved','looks right')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_approve_slot(gen_random_uuid())$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_approve_calibration('mp-locked-straight')$q$,'42501','disabled'),'while disabled review and approvals refuse');
 PERFORM pg_temp.act(own::text);
 v:=public.mp_generation_emergency_stop('stop works while disabled');
 PERFORM pg_temp.ok(v>=1,'the emergency stop is the one mutation allowed while disabled');
 UPDATE public.mp_generation_control SET emergency_stop=false;

 UPDATE public.mp_generation_control SET mode='mock';
 INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(per,1000) ON CONFLICT (period_start) DO UPDATE SET cap_cents=1000,reserved_cents=0,settled_cents=0,frozen=false;

 ------------------------------------------------------------------ 3. historical exclusion manifest
 UPDATE public.mp_generation_control SET exclusion_manifest_sha='d834862b5547f037cbfa046bd56b12c74397b93de985de7770dfe70f8b57cea0',exclusion_record_count=716,
  exclusion_set_sha='63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86',exclusions_imported=false;
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['nissan'],5,20,100,clock_timestamp()+interval '1 day','before manifest')$q$,'55000','not imported')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_claim('w0',60)$q$,'55000','not imported'),'no authorization, enqueue or lease before the historical manifest is imported');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_import_exclusions(repeat('00',32),ARRAY[repeat('d1',32)])$q$,'22023','pinned historical manifest')
  AND pg_temp.raises($q$SELECT public.mp_generation_import_exclusions('d834862b5547f037cbfa046bd56b12c74397b93de985de7770dfe70f8b57cea0',ARRAY[repeat('d1',32),repeat('d2',32)])$q$,'22023','incomplete'),
  'only the pinned manifest, complete and unaltered, can be imported (716 records required)');
 PERFORM pg_temp.ok((SELECT NOT exclusions_imported FROM public.mp_generation_control),'a refused import leaves generation locked');
 UPDATE public.mp_generation_control SET exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=2,
  exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32)||E'\n'||repeat('d2',32),'UTF8')),'hex');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_import_exclusions(%L,%L)',repeat('e0',32),ARRAY[repeat('d1',32),repeat('d3',32)]),'22023','altered'),
  'a same-size list with a different digest is refused');
 PERFORM pg_temp.ok(public.mp_generation_import_exclusions(repeat('e0',32),synth||ARRAY[repeat('d2',32)])=2,'a complete manifest (duplicates tolerated) imports');
 PERFORM pg_temp.ok((SELECT exclusions_imported FROM public.mp_generation_control),'the import unlocks authorization');

 ------------------------------------------------------------------ catalog and evidence for this suite
 PERFORM public.mp_generation_pin_catalog('nissan',2026,'lc-model',repeat('f1',32),'oem-order-guide','synthetic order guide digest');
 PERFORM public.mp_generation_register_configuration(cfg,'nissan',2026,'lc-model','oem-window-sticker',doc);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_register_configuration(%L,%L,%s,%L,%L,%L)',repeat('a3',32),'nissan',2026,'lc-model','dealer-entry',repeat('b3',32)),'23514'),
  'a dealer entry is not authoritative configuration evidence');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_register_configuration(%L,%L,%s,%L,%L,%L)',repeat('a3',32),'nissan',2026,'lc-model','oem-window-sticker',repeat('d1',32)),'22023','excluded'),
  'a historical digest cannot be a configuration source document');
 a:=public.mp_generation_authorize(ARRAY['nissan'],40,20,1000,clock_timestamp()+interval '1 day','lifecycle test');

 ------------------------------------------------------------------ 1. composition authority
 DELETE FROM public.mp_generation_slots WHERE composition_code='MP-04' AND device_profile='mp-ref02-ultrawide';
 PERFORM pg_temp.ok(
  pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-1','mp-ref02-desktop',1920,1080,repeat('e',64),repeat('f0',32),'t')$q$,'22023','composition matrix')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','inventory','angled','RI-03','inventory-oem-classic-square',1280,1280,repeat('e',64),repeat('f0',32),'t')$q$,'22023','composition matrix')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','MP-04','mp-ref02-ultrawide',3440,1440,(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('f0',32),'t')$q$,'22023','composition matrix')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','mp-ref02-ultrawide',3440,1440,repeat('e',64),repeat('f0',32),'t')$q$,'22023','hash')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','mp-ref02-ultrawide',1920,1080,(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('f0',32),'t')$q$,'22023','native')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','cr-desktop',1536,382,(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('f0',32),'t')$q$,'22023','native')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','mp-ref02-ultrawide',3440,1440,(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('d1',32),'t')$q$,'22023','excluded'),
  'registration refuses an arbitrary code, a square, the wrong background, a wrong hash, non-native size, Customer Room and an excluded plate');
 UPDATE public.mp_generation_calibrations SET status='pending',approved_by=NULL WHERE camera_profile='mp-locked-straight';
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','mp-ref02-ultrawide',3440,1440,(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('f0',32),'t')$q$,'55000','not calibrated')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-cal-0001',pg_temp.spec('nissan','MP-01','mp-ref02-desktop',cfg)),'22023','camera-not-calibrated'),
  'an uncalibrated camera blocks registration and admission');
 DELETE FROM public.mp_generation_calibrations WHERE camera_profile='mp-locked-straight';
 PERFORM public.mp_generation_record_calibration('mp-locked-straight','straight',35,1.2,50,0,'measured spec v1');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_record_calibration('ri-sport-turned','straight',0,1,50,0,'wrong wheels')$q$,'22023','matrix')
  AND pg_temp.raises($q$SELECT public.mp_generation_record_calibration('nope','straight',0,1,50,0,'x spec')$q$,'22023','matrix'),'calibration must name a matrix camera with its wheels');
 PERFORM pg_temp.act(dual::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_calibration('mp-locked-straight'),'a reviewer other than the recorder approves the calibration');
 PERFORM pg_temp.act(own::text);
 s:=public.mp_generation_register_slot('2026-12-11-r2','marketpass','daylight','MP-04','mp-ref02-ultrawide',3440,1440,
  (SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-04' LIMIT 1),repeat('f0',32),'composition review MP-04');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-slot-0001',pg_temp.spec('nissan','MP-04','mp-ref02-ultrawide',cfg)),'22023','slot-not-approved'),
  'a registered slot is not admissible until approved');
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_approve_slot(%L)',s),'42501','independent'),'the registrant cannot approve their own slot');
 DELETE FROM public.mp_generation_reviewers WHERE user_id=own;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_approve_slot(s); PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok((SELECT job_id IS NOT NULL FROM public.mp_generation_enqueue(a,'key-slot-0002',pg_temp.spec('nissan','MP-04','mp-ref02-ultrawide',cfg))),'the approved matrix slot queues');
 UPDATE public.mp_generation_slots SET composition_sha=repeat('e',64) WHERE id=s;
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','MP-04','mp-ref02-ultrawide',cfg))='composition-hash-mismatch','a slot whose hash drifts from the contract is not admissible');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-fac-0001',pg_temp.spec('nissan','RI-03','inventory-oem-signature-3x2',cfg)),'22023','oem-facade-not-assigned'),
  'an Inventory slot of a facade family the OEM does not use is refused');
 DELETE FROM public.mp_generation_oem_facades WHERE oem='nissan';
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('nissan','RI-03','inventory-oem-classic-3x2',cfg))='oem-facade-not-assigned','with no facade assignment every Inventory slot of that OEM holds');
 PERFORM public.mp_generation_record_oem_facade('nissan','inventory-oem-classic','test assignment');

 ------------------------------------------------------------------ 2. continuous authorization
 -- (a) slot withdrawn between enqueue and lease
 j:=pg_temp.q(a,'key-cont-0001',pg_temp.spec('nissan','MP-02','mp-ref02-tablet',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 PERFORM pg_temp.act(rev::text);
 PERFORM public.mp_generation_withdraw_slot((SELECT id FROM public.mp_generation_slots WHERE composition_code='MP-02' AND device_profile='mp-ref02-tablet'),'composition retired');
 PERFORM pg_temp.act(own::text);
 SELECT * INTO c FROM pg_temp.lease('lc-w1');
 PERFORM pg_temp.ok(c.job_id IS NULL,'a job whose slot was withdrawn is not leased');
 PERFORM pg_temp.ok((SELECT state='cancelled' AND reserved_cents=0 AND last_error LIKE '%slot-not-approved%' FROM public.mp_generation_jobs WHERE id=j),'it is cancelled at lease with its reservation released');
 -- (b) source document excluded between lease and dispatch
 j:=pg_temp.q(a,'key-cont-0002',pg_temp.spec('nissan','MP-01','mp-ref02-mobile',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1');
 PERFORM public.mp_generation_exclude_digests(ARRAY[doc],'derivative','sticker found to derive from legacy artwork');
 k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(k IS NULL,'a newly excluded source document stops dispatch');
 PERFORM pg_temp.ok((SELECT state='cancelled' AND dispatch_key IS NULL AND last_error LIKE '%configuration-evidence-required%' FROM public.mp_generation_jobs WHERE id=j),'nothing reached the provider');
 DELETE FROM public.mp_generation_excluded_digests WHERE sha256=doc;
 -- (c) catalog revoked after dispatch: settled, rejected, never reviewable
 j:=pg_temp.q(a,'key-cont-0003',pg_temp.spec('nissan','MP-01','mp-ref02-desktop-hidpi',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1');
 PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 lin:=public.mp_generation_job_lineage(c.job_id,c.lease_token);
 PERFORM public.mp_generation_revoke_catalog('nissan',2026,'lc-model','order guide superseded');
 t:=public.mp_generation_complete_private(c.job_id,c.lease_token,repeat('5e',32),4,'mock-c','mp-private/generation/'||repeat('5e',32)||'.webp',10,2560,1440,lin);
 PERFORM pg_temp.ok(t='succeeded-rejected','a result whose catalog was revoked after dispatch is settled and rejected');
 PERFORM pg_temp.ok((SELECT state='rejected' AND review_notes='no-longer-admissible:configuration-evidence-required' FROM public.mp_generation_outputs WHERE job_id=j)
  AND (SELECT actual_cents=4 FROM public.mp_generation_jobs WHERE id=j),'spend is recorded; the output can never be reviewed');
 UPDATE public.mp_generation_oem_catalogs SET status='pinned' WHERE oem='nissan' AND model='lc-model';
 -- (d) an output approved only while every check still holds
 j:=pg_temp.q(a,'key-cont-0004',pg_temp.spec('nissan','MP-01','mp-ref02-desktop',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1'); PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(pg_temp.finish(c.job_id,c.lease_token,repeat('5a',32))='succeeded','a fully admissible result completes');
 SELECT id INTO o FROM public.mp_generation_outputs WHERE job_id=j;
 PERFORM pg_temp.ok((SELECT state='pending-review' AND configuration_sha=cfg AND vehicle_source_sha=doc
   AND composition_sha=(SELECT composition_sha FROM public.mp_generation_composition_matrix WHERE composition_code='MP-01' AND device_profile='mp-ref02-desktop')
   AND background_sha=(SELECT background_sha FROM public.mp_generation_slots WHERE composition_code='MP-01' AND device_profile='mp-ref02-desktop')
   FROM public.mp_generation_outputs WHERE id=o),'the output records configuration, vehicle source, composition and background plate lineage');
 UPDATE public.mp_generation_calibrations SET status='pending',approved_by=NULL WHERE camera_profile='mp-locked-straight';
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_review(%L,%L,%L)',o,'approved','calibration since withdrawn'),'55000','camera-not-calibrated'),'review re-checks calibration');
 PERFORM pg_temp.act(own::text);
 UPDATE public.mp_generation_calibrations SET status='approved',approved_by=dual WHERE camera_profile='mp-locked-straight';
 PERFORM public.mp_generation_exclude_digests(ARRAY[(SELECT background_sha FROM public.mp_generation_outputs WHERE id=o)],'derivative','plate traced to legacy');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_review(%L,%L,%L)',o,'approved','plate now excluded'),'55000','excluded'),'review re-checks the lineage exclusions');
 PERFORM pg_temp.act(own::text);
 DELETE FROM public.mp_generation_excluded_digests WHERE reason='derivative';
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(public.mp_generation_review(o,'approved','matches MP-01 and the sticker')='approved','with every check holding, an independent reviewer approves');
 PERFORM pg_temp.act(own::text);

 ------------------------------------------------------------------ lineage at completion
 j:=pg_temp.q(a,'key-lin-0001',pg_temp.spec('nissan','MP-03','mp-ref02-desktop',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1'); PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 lin:=public.mp_generation_job_lineage(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,1920,1080,%L)',c.job_id,c.lease_token,repeat('5b',32),'r','mp-private/generation/'||repeat('5b',32)||'.webp',lin-'backgroundSha'),'22023','lineage')
  AND pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,1920,1080,%L)',c.job_id,c.lease_token,repeat('5b',32),'r','mp-private/generation/'||repeat('5b',32)||'.webp',jsonb_set(lin,'{configurationSha}',to_jsonb(repeat('a9',32)))),'22023','lineage')
  AND pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,1920,1080,%L)',c.job_id,c.lease_token,repeat('5b',32),'r','public/'||repeat('5b',32)||'.webp',lin),'22023','private')
  AND pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,3440,1440,%L)',c.job_id,c.lease_token,repeat('5b',32),'r','mp-private/generation/'||repeat('5b',32)||'.webp',lin),'22023','geometry'),
  'completion needs the full lineage, the matching configuration, the private key and the native geometry');
 PERFORM pg_temp.ok(public.mp_generation_complete_private(c.job_id,c.lease_token,repeat('5b',32),4,'r','mp-private/generation/'||repeat('5b',32)||'.webp',10,1920,1080,
  jsonb_set(lin,'{backgroundSha}',to_jsonb(repeat('f9',32))))='succeeded-rejected','a lineage that is not the slot''s actual plate is settled and rejected');
 PERFORM pg_temp.ok((SELECT review_notes='lineage-mismatch' FROM public.mp_generation_outputs WHERE job_id=j),'the rejection reason is the lineage mismatch');
 j:=pg_temp.q(a,'key-lin-0002',pg_temp.spec('nissan','MP-03','mp-ref02-mobile',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1'); PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(pg_temp.finish(c.job_id,c.lease_token,repeat('d1',32))='succeeded-rejected','a result equal to a historical digest is settled and rejected');
 PERFORM pg_temp.ok((SELECT review_notes='excluded-digest' FROM public.mp_generation_outputs WHERE job_id=j),'its rejection reason is the excluded digest');

 ------------------------------------------------------------------ replacement and retirement
 PERFORM pg_temp.ok((SELECT outcome FROM public.mp_generation_enqueue(a,'key-rep-0002',pg_temp.spec('nissan','MP-01','mp-ref02-desktop',cfg)))='duplicate','the approved slot job remains the deduplication record');
 j:=(SELECT job_id FROM public.mp_generation_enqueue_replacement(a,'key-rep-0003',o,'reflection artifact on hood'));
 PERFORM pg_temp.ok((SELECT replaces_output=o FROM public.mp_generation_jobs WHERE id=j),'a replacement is a new job bound to the approved output');
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id<>j;
 SELECT * INTO c FROM pg_temp.lease('lc-w1'); PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.finish(c.job_id,c.lease_token,repeat('5c',32));
 SELECT id INTO o2 FROM public.mp_generation_outputs WHERE job_id=j;
 PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_outputs WHERE id=o)='approved','the approved artwork stays live while its replacement is in review');
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_review(%L,%L,%L)',o2,'approved','my own work'),'42501','independent'),'the authorizing owner cannot review their own generation');
 DELETE FROM public.mp_generation_reviewers WHERE user_id=own;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_review(o2,'approved','replacement corrects the reflection'); PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok((SELECT state='retired' AND retired_reason LIKE 'superseded by%' FROM public.mp_generation_outputs WHERE id=o),'approving the replacement retires the prior artwork');
 PERFORM pg_temp.ok(public.mp_generation_retire(o2,'model year closed out'),'the owner retires approved artwork');
 PERFORM pg_temp.ok((SELECT state='retired' FROM public.mp_generation_outputs WHERE id=o2),'retirement is recorded');
 PERFORM pg_temp.ok(NOT public.mp_generation_retire(o2,'again'),'retired artwork cannot be retired twice');

 ------------------------------------------------------------------ 4. access security
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_missing_slots(%L,%L,%L)','nissan',cfg,'2026-12-11-r2'),'42501','owner or reviewer'),'an anonymous caller cannot read missing artwork');
 PERFORM pg_temp.act('72000000-0000-4000-8000-0000000000ff');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_missing_slots(%L,%L,%L)','nissan',cfg,'2026-12-11-r2'),'42501','owner or reviewer'),'a signed-in user who is neither owner nor reviewer cannot read missing artwork');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_missing_slots('nissan',cfg,'2026-12-11-r2') WHERE reason='missing-artwork')>0
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_missing_slots('nissan',cfg,'2026-12-11-r2') WHERE spec->>'deviceProfile' LIKE 'cr-%')
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_missing_slots('nissan',repeat('a4',32),'2026-12-11-r2') WHERE reason='missing-artwork')
  AND EXISTS(SELECT 1 FROM public.mp_generation_missing_slots('nissan',repeat('a4',32),'2026-12-11-r2') WHERE reason='configuration-evidence-required'),
  'a reviewer reads missing artwork; unevidenced configurations hold; Customer Room never appears');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_generation_missing_slots_service(text,text,text)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_generation_missing_slots_service(text,text,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_missing_slots_core(text,text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_missing_slots_core(text,text,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_generation_missing_slots(text,text,text)','EXECUTE'),
  'the missing-artwork core is unreachable; the service read is service_role only');
 PERFORM pg_temp.ok(pg_get_functiondef('public.mp_generation_reconcile_storage(jsonb)'::regprocedure) !~* '(create|drop|delete from|insert into)\s+(temp|temporary|mp_gen_listing)'
  AND pg_get_functiondef('public.mp_generation_reconcile_storage(jsonb)'::regprocedure) !~* 'temp(orary)?\s+table','reconciliation creates no temporary or caller-resolvable relation');
 SELECT count(*) INTO n FROM public.mp_generation_outputs;
 CREATE TEMP TABLE lc_rec AS SELECT * FROM public.mp_generation_reconcile_storage(jsonb_build_array(
  jsonb_build_object('key','mp-private/generation/'||repeat('5a',32)||'.webp','sha256',repeat('5a',32),'private',true),
  jsonb_build_object('key','mp-private/generation/'||repeat('5c',32)||'.webp','sha256',repeat('00',32),'private',true),
  jsonb_build_object('key','mp-private/generation/'||repeat('77',32)||'.webp','sha256',repeat('77',32),'private',true),
  jsonb_build_object('key','public/other.webp','sha256',repeat('78',32),'private',false)));
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM lc_rec WHERE kind='orphan-object' AND storage_key LIKE '%'||repeat('77',32)||'%')
  AND EXISTS(SELECT 1 FROM lc_rec WHERE kind='mismatch' AND storage_key LIKE '%'||repeat('5c',32)||'%')
  AND EXISTS(SELECT 1 FROM lc_rec WHERE kind='missing-object' AND storage_key LIKE '%'||repeat('5b',32)||'%')
  AND NOT EXISTS(SELECT 1 FROM lc_rec WHERE storage_key LIKE 'public/%'),'reconciliation finds orphans, missing objects and mismatches in the private prefix only');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_outputs)=n,'reconciliation deletes nothing');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT * FROM public.mp_generation_reconcile_storage('[{"key":1}]'::jsonb)$q$,'22023','shape')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_reconcile_storage('{"key":"x"}'::jsonb)$q$,'22023','shape'),'a malformed listing is refused');

 ------------------------------------------------------------------ 6. emergency stop (single session; concurrency is in the worker integration)
 j:=pg_temp.q(a,'key-stop-0001',pg_temp.spec('nissan','MP-02','mp-ref02-desktop',cfg));
 l:=pg_temp.q(a,'key-stop-0002',pg_temp.spec('nissan','MP-02','mp-ref02-mobile',cfg));
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()+interval '1 hour' WHERE state='queued' AND id NOT IN (j,l);
 SELECT * INTO c FROM pg_temp.lease('lc-w2'); k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 SELECT * INTO o FROM pg_temp.lease('lc-w3');
 v:=public.mp_generation_emergency_stop('suspected cost anomaly');
 PERFORM pg_temp.ok((SELECT state='queued' AND lease_token IS NULL AND attempt=0 FROM public.mp_generation_jobs WHERE id<>c.job_id AND id IN (j,l))
  AND (SELECT state='dispatched' FROM public.mp_generation_jobs WHERE id=c.job_id),'the stop re-queues the undispatched lease without spending an attempt and keeps dispatched work');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-stop-0003',pg_temp.spec('nissan','MP-03','mp-ref02-ultrawide',cfg)),'55000','emergency stop')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_claim('lc-w4',60)$q$,'55000','emergency stop')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['nissan'],1,1,1,clock_timestamp()+interval '1 day','during stop')$q$,'55000','emergency stop'),
  'while stopped nothing is queued, authorized or leased');
 PERFORM pg_temp.ok(pg_temp.finish(c.job_id,c.lease_token,repeat('5d',32))='succeeded','work already at the provider settles while stopped');
 PERFORM pg_temp.ok(public.mp_generation_emergency_release(v+5,'wrong revision') IS NULL,'release needs the current stop revision');
 PERFORM pg_temp.ok(public.mp_generation_emergency_release(v,'anomaly explained')=v+1,'the owner releases the stop after the audit chain verifies');
 PERFORM pg_temp.ok((SELECT job_id IS NOT NULL FROM pg_temp.lease('lc-w4')),'after release the re-queued job leases again');

 ------------------------------------------------------------------ privileges and audit
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_generation_complete(uuid,uuid,text,integer,text)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_job_lineage(uuid,uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_review(uuid,text,text)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_import_exclusions(text,text[])','EXECUTE')
  AND NOT has_table_privilege('service_role','public.mp_generation_outputs','UPDATE') AND NOT has_table_privilege('authenticated','public.mp_generation_composition_matrix','INSERT')
  AND NOT has_table_privilege('authenticated','public.mp_generation_excluded_digests','DELETE') AND NOT has_table_privilege('service_role','public.mp_generation_control','UPDATE'),
  'only the lifecycle entry points are reachable');
 PERFORM pg_temp.ok(public.mp_generation_audit_verify() AND (SELECT count(DISTINCT kind) FROM public.mp_generation_events WHERE kind IN
  ('emergency-stop','emergency-release','import-exclusions','record-calibration','approve-calibration','register-slot','approve-slot','withdraw-slot','revoke-catalog',
   'register-private','reject-at-completion','review-approved','retire','storage-reconcile','enqueue-replacement'))=15,'every lifecycle step is in the verified audit chain');
END $$;
ROLLBACK;
DO $$ BEGIN
 IF (SELECT mode FROM public.mp_generation_control)<>'disabled' OR (SELECT emergency_stop FROM public.mp_generation_control) THEN RAISE EXCEPTION 'FAILED: state not restored'; END IF;
 RAISE NOTICE 'ok  the database is back to disabled with the stop released';
END $$;

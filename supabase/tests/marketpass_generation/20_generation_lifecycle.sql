-- Generation lifecycle (20261214110000) on the single #197 queue. Scratch only;
-- the database owner switches to mock mode inside the transaction and rolls back.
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
CREATE FUNCTION pg_temp.spec(p_oem text,p_dest text,p_profile text,p_w int,p_h int,p_code text,p_cfg text) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem',p_oem,'destination',p_dest,'backgroundVersion',CASE p_dest WHEN 'inventory' THEN 'angled' ELSE 'cinematic' END,
  'compositionCode',p_code,'deviceProfile',p_profile,'width',p_w,'height',p_h,'configurationSha',p_cfg,'manifestRevision','2026-12-11-r2') $$;
CREATE FUNCTION pg_temp.run(p_worker text) RETURNS record LANGUAGE plpgsql AS $$
DECLARE c record; BEGIN SELECT * INTO c FROM public.mp_generation_claim(p_worker,60); PERFORM public.mp_generation_mark_dispatched(c.job_id,c.lease_token); RETURN c; END $$;
BEGIN;
DO $$
DECLARE own uuid:='72000000-0000-4000-8000-000000000001'; rev uuid:='72000000-0000-4000-8000-000000000002'; dual uuid:='72000000-0000-4000-8000-000000000003';
 cfg text:=repeat('a1',32); hist text:=repeat('d0',32); a uuid; s uuid; r record; c record; o uuid; o2 uuid; k text; v bigint; n integer;
 per date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 -- 0. Shipped state.
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_native_profiles)=11 AND NOT EXISTS(SELECT 1 FROM public.mp_generation_native_profiles WHERE device_profile LIKE 'cr-%')
  AND (SELECT bool_and(manifest_blob='8c8d937cb76a3c9715b3b8b338da91a0c2d6ea6c' AND manifest_revision='2026-12-11-r2') FROM public.mp_generation_native_profiles),
  'native geometry is the pinned r2 manifest: 11 MarketPASS and Inventory profiles, no Customer Room profile');
 PERFORM pg_temp.ok((SELECT width||'x'||height FROM public.mp_generation_native_profiles WHERE device_profile='mp-ref02-ultrawide')='3440x1440','ultrawide native geometry is 3440x1440');
 PERFORM pg_temp.ok(NOT (SELECT emergency_stop FROM public.mp_generation_control) AND (SELECT mode FROM public.mp_generation_control)='disabled','shipped disabled with the stop released');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own),(dual);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(rev),(dual);
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-1','mp-ref02-desktop',1920,1080,repeat('e',64),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_pin_catalog('nissan',2026,'x',repeat('f',64),'oem-order-guide','test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_retire(gen_random_uuid(),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_enqueue_replacement(gen_random_uuid(),'key-rep-0001',gen_random_uuid(),'test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_complete_private(gen_random_uuid(),gen_random_uuid(),repeat('a',64),1,'r','k',1,1,1,ARRAY[repeat('a',64)])$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_reconcile_storage('[]'::jsonb)$q$,'42501','disabled'),
  'while disabled every lifecycle mutation refuses');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_review(gen_random_uuid(),'approved','looks right')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_approve_slot(gen_random_uuid())$q$,'42501','disabled'),'while disabled review and slot approval refuse');

 UPDATE public.mp_generation_control SET mode='mock';
 INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(per,1000) ON CONFLICT (period_start) DO UPDATE SET cap_cents=1000,reserved_cents=0,settled_cents=0,frozen=false;

 -- 1. Exact approved composition and native geometry.
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-1','mp-ref02-ultrawide',1920,1080,repeat('e',64),'test')$q$,'22023','native')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-1','cr-desktop',1536,382,repeat('e',64),'test')$q$,'22023','native')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r1','marketpass','cinematic','lc-1','mp-ref02-desktop',1920,1080,repeat('e',64),'test')$q$,'22023','native')
  AND pg_temp.raises($q$SELECT public.mp_generation_register_slot('2026-12-11-r2','inventory','angled','lc-1','mp-ref02-desktop',1920,1080,repeat('e',64),'test')$q$,'22023','native'),
  'a slot must be native r2 geometry: no ultrawide at 16:9, no Customer Room, no other revision, no cross-destination profile');
 s:=public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-1','mp-ref02-desktop',1920,1080,repeat('e',64),'composition review 1');
 a:=public.mp_generation_authorize(ARRAY['nissan'],20,20,1000,clock_timestamp()+interval '1 day','lifecycle test');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00001',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg)),'22023','slot-not-approved'),
  'an unapproved slot cannot be queued');
 PERFORM pg_temp.act(dual::text);
 PERFORM pg_temp.ok(public.mp_generation_approve_slot(s),'a reviewer who did not register the slot approves it');
 PERFORM pg_temp.act(own::text);
 SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-self','mp-ref02-mobile',1280,960,repeat('e',64),'self approval test') INTO o2;
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_approve_slot(%L)',o2),'42501','independent'),'the registrant cannot approve their own slot');
 DELETE FROM public.mp_generation_reviewers WHERE user_id=own;

 -- 2. Authoritative configuration evidence.
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00002',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg)),'22023','configuration-evidence-required'),
  'an approved slot still needs configuration evidence');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_register_configuration(%L,%L,%s,%L,%L,%L)',cfg,'nissan',2026,'lc-model','oem-window-sticker',repeat('b2',32)),'55000','no pinned authoritative catalog'),
  'configuration evidence needs a pinned authoritative catalog first');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_pin_catalog('nissan',2026,'lc-model',repeat('f',64),'third-party-listing','test')$q$,'23514')
  AND pg_temp.raises($q$SELECT public.mp_generation_pin_catalog('toyota',2026,'lc-model',repeat('f',64),'oem-order-guide','test')$q$,'23514'),
  'only order guides or dealer data feeds of the four OEMs can be pinned');
 PERFORM public.mp_generation_pin_catalog('nissan',2026,'lc-model',repeat('f1',32),'oem-order-guide','synthetic order guide digest');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_register_configuration(%L,%L,%s,%L,%L,%L)',cfg,'nissan',2026,'lc-model','dealer-entry',repeat('b2',32)),'23514'),
  'a dealer entry is not authoritative configuration evidence');
 PERFORM public.mp_generation_register_configuration(cfg,'nissan',2026,'lc-model','oem-window-sticker',repeat('b2',32));
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00003',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg));
 PERFORM pg_temp.ok(r.outcome='queued','an approved slot with pinned configuration evidence queues');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00004',pg_temp.spec('volkswagen','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg)),'42501','OEM')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00005',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',repeat('a2',32))),'22023','configuration-evidence-required'),
  'evidence is per OEM and per configuration');

 -- 3. Historical digest and derivative exclusion.
 PERFORM public.mp_generation_exclude_digests(ARRAY[hist],'historical','legacy catalog listing');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_register_configuration(%L,%L,%s,%L,%L,%L)',repeat('a3',32),'nissan',2026,'lc-model','oem-window-sticker',hist),'22023','excluded'),
  'a historical document digest cannot become configuration evidence');
 INSERT INTO public.mp_generation_configuration_evidence(configuration_sha,oem,model_year,model,catalog_sha256,source_kind,source_document_sha,registered_by)
  VALUES(hist,'nissan',2026,'lc-model',repeat('f1',32),'oem-window-sticker',repeat('b3',32),own);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00006',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',hist)),'22023','excluded-digest'),
  'an excluded digest cannot be queued even with evidence on file');

 -- 4. Private storage registration.
 SELECT * INTO c FROM pg_temp.run('lc-w1') AS (job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer);
 k:=repeat('5a',32);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,1920,1080,%L)',c.job_id,c.lease_token,k,'r','public/'||k||'.webp',ARRAY[cfg]),'22023','private')
  AND pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,1920,1080,%L)',c.job_id,c.lease_token,k,'r','mp-private/generation/'||k||'.webp',ARRAY[repeat('b4',32)]),'22023','private')
  AND pg_temp.raises(format('SELECT public.mp_generation_complete_private(%L,%L,%L,4,%L,%L,10,3440,1440,%L)',c.job_id,c.lease_token,k,'r','mp-private/generation/'||k||'.webp',ARRAY[cfg]),'22023','geometry'),
  'completion needs the private key, the configuration lineage and the exact native geometry');
 PERFORM pg_temp.ok(public.mp_generation_complete_private(c.job_id,c.lease_token,k,4,'mock-r1','mp-private/generation/'||k||'.webp',10,1920,1080,ARRAY[cfg])='succeeded','a private, native, evidenced result completes');
 SELECT id INTO o FROM public.mp_generation_outputs WHERE job_id=c.job_id;
 PERFORM pg_temp.ok((SELECT state='pending-review' AND private AND storage_key='mp-private/generation/'||k||'.webp' AND lineage=ARRAY[cfg] FROM public.mp_generation_outputs WHERE id=o)
  AND (SELECT state='succeeded' AND actual_cents=4 FROM public.mp_generation_jobs WHERE id=c.job_id),'the result is registered privately and waits for review; spend is settled');

 -- 5. Independent review, then replacement and retirement.
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_review(%L,%L,%L)',o,'approved','x'),'22023','notes'),'a review needs notes');
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(own);
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT public.mp_generation_review(%L,%L,%L)',o,'approved','my own work'),'42501','independent'),'the authorizing owner cannot review their own generation');
 DELETE FROM public.mp_generation_reviewers WHERE user_id=own;
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(public.mp_generation_review(o,'approved','matches composition lc-1 and the sticker')='approved','an independent reviewer approves');
 PERFORM pg_temp.act(own::text);
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00007',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg));
 PERFORM pg_temp.ok(r.outcome='duplicate','the same slot under a new key is still the original job');
 SELECT * INTO r FROM public.mp_generation_enqueue_replacement(a,'key-lc-rep-1',o,'reflection artifact on hood');
 PERFORM pg_temp.ok(r.outcome='queued' AND (SELECT replaces_output=o FROM public.mp_generation_jobs WHERE id=r.job_id),'a replacement is a new job bound to the approved output');
 SELECT * INTO c FROM pg_temp.run('lc-w1') AS (job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer);
 PERFORM public.mp_generation_complete_private(c.job_id,c.lease_token,repeat('5b',32),4,'mock-r2','mp-private/generation/'||repeat('5b',32)||'.webp',11,1920,1080,ARRAY[cfg]);
 SELECT id INTO o2 FROM public.mp_generation_outputs WHERE job_id=c.job_id;
 PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_outputs WHERE id=o)='approved','the approved artwork stays live while its replacement is in review');
 PERFORM pg_temp.act(rev::text);
 PERFORM public.mp_generation_review(o2,'approved','replacement corrects the hood reflection');
 PERFORM pg_temp.ok((SELECT state='retired' AND retired_reason LIKE 'superseded by%' FROM public.mp_generation_outputs WHERE id=o)
  AND (SELECT count(*) FROM public.mp_generation_outputs WHERE slot_identity=(SELECT slot_identity FROM public.mp_generation_outputs WHERE id=o2) AND state='approved')=1,
  'approving the replacement retires the prior artwork atomically; one approved artwork per slot');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(public.mp_generation_retire(o2,'model year closed out'),'the owner retires approved artwork');
 PERFORM pg_temp.ok((SELECT state='retired' AND retired_reason='model year closed out' FROM public.mp_generation_outputs WHERE id=o2),'retirement is recorded with its reason');
 PERFORM pg_temp.ok(NOT public.mp_generation_retire(o2,'again'),'retired artwork cannot be retired twice');

 -- 6. A rejected result is excluded forever.
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00008',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-1',cfg));
 PERFORM pg_temp.ok(r.outcome='duplicate','after retirement the original slot job remains the deduplication record');
 SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-2','mp-ref02-desktop',1920,1080,repeat('e',64),'composition review 2') INTO s;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_approve_slot(s); PERFORM pg_temp.act(own::text);
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00009',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-2',cfg));
 SELECT * INTO c FROM pg_temp.run('lc-w1') AS (job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer);
 PERFORM public.mp_generation_complete_private(c.job_id,c.lease_token,repeat('5c',32),4,'mock-r3','mp-private/generation/'||repeat('5c',32)||'.webp',12,1920,1080,ARRAY[cfg]);
 SELECT id INTO o FROM public.mp_generation_outputs WHERE job_id=c.job_id;
 PERFORM pg_temp.act(rev::text);
 PERFORM public.mp_generation_review(o,'rejected','wheel design does not match the sticker');
 PERFORM pg_temp.ok((SELECT reason='rejected-result' FROM public.mp_generation_excluded_digests WHERE sha256=repeat('5c',32)),'a rejected result digest joins the exclusion list');
 PERFORM pg_temp.act(own::text);

 -- 7. A result equal to a historical digest is settled and rejected, never reviewable.
 SELECT public.mp_generation_register_slot('2026-12-11-r2','marketpass','cinematic','lc-3','mp-ref02-desktop',1920,1080,repeat('e',64),'composition review 3') INTO s;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_approve_slot(s); PERFORM pg_temp.act(own::text);
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00010',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-3',cfg));
 SELECT * INTO c FROM pg_temp.run('lc-w1') AS (job_id uuid,lease_token uuid,dispatch_key text,reconcile boolean,attempt integer,spec jsonb,provider text,model text,reserved_cents integer);
 PERFORM pg_temp.ok(public.mp_generation_complete_private(c.job_id,c.lease_token,hist,4,'mock-r4','mp-private/generation/'||hist||'.webp',13,1920,1080,ARRAY[cfg])='succeeded-rejected-excluded',
  'a historical digest as a result is refused');
 PERFORM pg_temp.ok((SELECT state='rejected' AND review_notes='excluded-digest' FROM public.mp_generation_outputs WHERE result_sha=hist)
  AND (SELECT actual_cents=4 FROM public.mp_generation_jobs WHERE id=c.job_id),'the spend is still settled; the output is rejected without review');
 PERFORM pg_temp.act(rev::text);
 PERFORM pg_temp.ok(public.mp_generation_review((SELECT id FROM public.mp_generation_outputs WHERE result_sha=hist),'approved','try anyway') IS NULL,'an excluded result cannot be approved');
 PERFORM pg_temp.act(own::text);

 -- 8. Missing artwork detection.
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_missing_slots('nissan',cfg,'2026-12-11-r2') WHERE reason='missing-artwork')>0
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_missing_slots('nissan',cfg,'2026-12-11-r2') WHERE spec->>'compositionCode' IN ('lc-1','lc-2','lc-3') AND reason<>'missing-artwork')
  AND (SELECT bool_and(reason='configuration-evidence-required') FROM public.mp_generation_missing_slots('nissan',repeat('a4',32),'2026-12-11-r2')),
  'missing artwork lists approved slots without approved artwork; an unevidenced configuration holds instead');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_generation_missing_slots('nissan',cfg,'2026-12-11-r2') WHERE spec->>'deviceProfile' LIKE 'cr-%'),'Customer Room never appears as missing work');

 -- 9. Orphan-object reconciliation (reports only).
 SELECT count(*) INTO n FROM public.mp_generation_outputs;
 CREATE TEMP TABLE lc_rec AS SELECT * FROM public.mp_generation_reconcile_storage(jsonb_build_array(
  jsonb_build_object('key','mp-private/generation/'||repeat('5a',32)||'.webp','sha256',repeat('5a',32),'private',true),
  jsonb_build_object('key','mp-private/generation/'||repeat('5b',32)||'.webp','sha256',repeat('00',32),'private',true),
  jsonb_build_object('key','mp-private/generation/'||repeat('77',32)||'.webp','sha256',repeat('77',32),'private',true),
  jsonb_build_object('key','public/other.webp','sha256',repeat('78',32),'private',false)));
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM lc_rec WHERE kind='orphan-object' AND storage_key LIKE '%'||repeat('77',32)||'%')
  AND EXISTS(SELECT 1 FROM lc_rec WHERE kind='mismatch' AND storage_key LIKE '%'||repeat('5b',32)||'%')
  AND EXISTS(SELECT 1 FROM lc_rec WHERE kind='missing-object' AND storage_key LIKE '%'||repeat('5c',32)||'%')
  AND NOT EXISTS(SELECT 1 FROM lc_rec WHERE storage_key LIKE 'public/%'),'reconciliation finds orphans, missing objects and digest mismatches in the private prefix only');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_outputs)=n,'reconciliation deletes nothing');

 -- 10. Emergency stop and recovery.
 SELECT public.mp_generation_register_slot('2026-12-11-r2','inventory','angled','lc-4','inventory-oem-signature-3x2',1920,1280,repeat('e',64),'composition review 4') INTO s;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_approve_slot(s); PERFORM pg_temp.act(own::text);
 SELECT public.mp_generation_register_slot('2026-12-11-r2','inventory','angled','lc-5','inventory-oem-signature-3x2',1920,1280,repeat('e',64),'composition review 5') INTO o2;
 PERFORM pg_temp.act(rev::text); PERFORM public.mp_generation_approve_slot(o2); PERFORM pg_temp.act(own::text);
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-lc-00011',pg_temp.spec('nissan','inventory','inventory-oem-signature-3x2',1920,1280,'lc-4',cfg));
 PERFORM public.mp_generation_enqueue(a,'key-lc-00012',pg_temp.spec('nissan','inventory','inventory-oem-signature-3x2',1920,1280,'lc-5',cfg));
 SELECT * INTO c FROM public.mp_generation_claim('lc-w2',60);
 k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 SELECT * INTO r FROM public.mp_generation_claim('lc-w3',60);
 v:=public.mp_generation_emergency_stop('suspected cost anomaly');
 PERFORM pg_temp.ok(v>=1 AND (SELECT emergency_stop FROM public.mp_generation_control),'any owner engages the emergency stop');
 PERFORM pg_temp.ok((SELECT state='queued' AND lease_token IS NULL AND attempt=0 FROM public.mp_generation_jobs WHERE id=r.job_id)
  AND (SELECT state='dispatched' FROM public.mp_generation_jobs WHERE id=c.job_id),'the stop re-queues undispatched leases without spending an attempt and leaves dispatched work for reconciliation');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-lc-00013',pg_temp.spec('nissan','marketpass','mp-ref02-desktop',1920,1080,'lc-2',repeat('a5',32))),'55000','emergency stop')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_claim('lc-w4',60)$q$,'55000','emergency stop')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['nissan'],1,1,1,clock_timestamp()+interval '1 day','during stop')$q$,'55000','emergency stop')
  AND pg_temp.raises(format('SELECT public.mp_generation_mark_dispatched(%L,%L)',r.job_id,gen_random_uuid()),'55000','emergency stop'),
  'while stopped nothing is queued, authorized, leased or dispatched');
 PERFORM pg_temp.ok(public.mp_generation_complete_private(c.job_id,c.lease_token,repeat('5d',32),4,'mock-r5','mp-private/generation/'||repeat('5d',32)||'.webp',14,1920,1280,ARRAY[cfg])='succeeded',
  'work already at the provider can still be settled and registered while stopped');
 PERFORM pg_temp.ok(public.mp_generation_emergency_release(v+5,'wrong revision') IS NULL,'release needs the current stop revision');
 PERFORM pg_temp.ok(public.mp_generation_emergency_release(v,'anomaly explained by test')=v+1,'the owner releases the stop after the audit chain verifies');
 PERFORM pg_temp.ok(NOT (SELECT emergency_stop FROM public.mp_generation_control),'the stop is released');
 SELECT * INTO c FROM public.mp_generation_claim('lc-w4',60);
 PERFORM pg_temp.ok(c.job_id=r.job_id AND c.attempt=1,'after release the re-queued job leases on its first attempt');
 UPDATE public.mp_generation_control SET mode='disabled';
 PERFORM pg_temp.ok(public.mp_generation_emergency_stop('stop works while disabled')>v,'the stop can be engaged even while generation is disabled');
 UPDATE public.mp_generation_control SET mode='mock',emergency_stop=false;

 -- 11. Privileges and audit.
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_generation_complete(uuid,uuid,text,integer,text)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,text[])','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,text[])','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_enqueue_core(uuid,uuid,text,jsonb,text,uuid)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_review(uuid,text,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_generation_missing_slots(text,text,text)','EXECUTE')
  AND NOT has_table_privilege('service_role','public.mp_generation_outputs','UPDATE') AND NOT has_table_privilege('authenticated','public.mp_generation_slots','INSERT')
  AND NOT has_table_privilege('authenticated','public.mp_generation_excluded_digests','DELETE') AND NOT has_table_privilege('service_role','public.mp_generation_oem_catalogs','INSERT'),
  'only the lifecycle entry points are reachable; the bare completion and the enqueue core are not');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_emergency_stop('anonymous')$q$,'42501','owner')
  AND pg_temp.raises($q$SELECT public.mp_generation_review(gen_random_uuid(),'approved','anonymous')$q$,'42501','reviewer'),'stop and review need a signed-in owner or reviewer');
 PERFORM pg_temp.ok(public.mp_generation_audit_verify() AND EXISTS(SELECT 1 FROM public.mp_generation_events WHERE kind='emergency-stop')
  AND EXISTS(SELECT 1 FROM public.mp_generation_events WHERE kind='review-approved') AND EXISTS(SELECT 1 FROM public.mp_generation_events WHERE kind='register-private')
  AND EXISTS(SELECT 1 FROM public.mp_generation_events WHERE kind='retire') AND EXISTS(SELECT 1 FROM public.mp_generation_events WHERE kind='storage-reconcile'),
  'every lifecycle step is in the verified audit chain');
END $$;
ROLLBACK;
DO $$ BEGIN
 IF (SELECT mode FROM public.mp_generation_control)<>'disabled' OR (SELECT emergency_stop FROM public.mp_generation_control) THEN RAISE EXCEPTION 'FAILED: state not restored'; END IF;
 RAISE NOTICE 'ok  the database is back to disabled with the stop released';
END $$;

-- Reviewer and owner separation, versioned QC controls (proposed 20261216260000). Scratch only; rolls back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE FUNCTION pg_temp.ok(p boolean,p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF p IS TRUE THEN RAISE NOTICE 'ok %',p_name; ELSE RAISE EXCEPTION 'FAILED %',p_name; END IF; END $$;
CREATE FUNCTION pg_temp.raises(p_sql text,p_state text,p_text text DEFAULT '') RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN EXECUTE p_sql; RAISE NOTICE 'expected % but the statement succeeded: %',p_state,left(p_sql,160); RETURN false;
EXCEPTION WHEN others THEN
 IF NOT (SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%') THEN RAISE NOTICE 'expected % %, got % %',p_state,p_text,SQLSTATE,SQLERRM; END IF;
 RETURN SQLSTATE=p_state AND SQLERRM LIKE '%'||p_text||'%'; END $$;
CREATE FUNCTION pg_temp.act(p_user text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claims',CASE WHEN p_user IS NULL THEN '{}' ELSE json_build_object('sub',p_user)::text END,true) $$;
CREATE FUNCTION pg_temp.tol(p_version integer,p_de numeric,p_iou numeric,p_extra boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schema','mp-image-qc-tolerances-v1','version',p_version,'tolerances',
  jsonb_build_array(jsonb_build_object('name','PAINT_DE_MAX','value',p_de,'unit','deltaE2000','direction','max','meaning','mean paint difference'),
   jsonb_build_object('name',CASE WHEN p_extra THEN 'STEER_IOU_FLOOR' ELSE 'STEER_IOU_MIN' END,'value',p_iou,'unit','ratio','direction','min','meaning','tyre outline overlap'))) $$;
CREATE FUNCTION pg_temp.chk(p_version integer,p_items text[]) RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('schema','mp-real-render-acceptance-checklist-v1','version',p_version,'items',
  (SELECT jsonb_agg(jsonb_build_object('id',i,'area','synthetic','requirement','requirement text for '||i,'evidence','QC report') ORDER BY i) FROM unnest(p_items) i)) $$;
DO $$
DECLARE k text:='96000000-0000-4000-8000-00000000000a'; x text:='96000000-0000-4000-8000-00000000000b';
 rv text:='96000000-0000-4000-8000-00000000000c'; ra text:='96000000-0000-4000-8000-00000000000d';
 o1 uuid:='96000000-0000-4000-8000-0000000000f1'; o2 uuid:='96000000-0000-4000-8000-0000000000f2';
 own text:='70000000-0000-4000-8000-00000000000a'; m text; d text; b jsonb; ans jsonb;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (k::uuid),(x::uuid),(ra::uuid),(own::uuid) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES (rv::uuid),(ra::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(NULL);
 PERFORM public.mp_platform_designate_owner(k::uuid,'synthetic owner for the separation suite');
 PERFORM pg_temp.ok(public.mp_approval_mode()='single-owner','single-owner mode for the suite');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_provision_reviewer(rv::uuid,'synthetic engineering reviewer for the separation suite',
  ARRAY['artwork-engineering-certification','qc-control-certification'],clock_timestamp()+interval '30 days');
 PERFORM pg_temp.act(NULL);

 -- QC tolerances: proposed, certified, approved, never weakened
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(1,3,0.85),repeat('1',64),'initial')$q$,'42501',''),'a reviewer cannot propose controls');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_qc_propose_control('tolerances',pg_temp.tol(1,3,0.85),repeat('1',64),'initial proposals')=1,'a Super Admin proposes version 1');
 b:=pg_temp.tol(1,3,0.85);
 PERFORM pg_temp.act(ra);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',1,%L,repeat('2',64))$q$,public.mp_qc_body_sha(b)),'42501','business role'),
  'a reviewer who is also a Super Admin cannot certify');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',1,%L,repeat('2',64))$q$,public.mp_qc_body_sha(b)),'42501',''),'the owner cannot certify');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_approve_control('tolerances',1,%L)$q$,public.mp_qc_body_sha(b)),'55000','no certified'),'nothing is approved before certification');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_certify_control('tolerances',1,repeat('0',64),repeat('2',64))$q$,'22023','reviewed body'),'certification names the exact body read');
 PERFORM pg_temp.ok(public.mp_qc_certify_control('tolerances',1,public.mp_qc_body_sha(b),repeat('2',64)),'the independent reviewer certifies');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_approve_control('tolerances',1,%L)$q$,public.mp_qc_body_sha(b)),'42501',''),'a reviewer cannot approve');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_approve_control('tolerances',1,%L)$q$,public.mp_qc_body_sha(b)),'42501','platform owner'),
  'under single-owner only the owner approves');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(public.mp_qc_approve_control('tolerances',1,public.mp_qc_body_sha(b))='single-owner','the owner approves version 1');
 PERFORM pg_temp.ok((public.mp_qc_active_control('tolerances')).version=1,'version 1 is in force');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(2,3.5,0.85),repeat('1',64),'loosen paint')$q$,'42501','weakens PAINT_DE_MAX'),
  'a looser max tolerance is refused');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(2,3,0.8),repeat('1',64),'loosen steering')$q$,'42501','weakens STEER_IOU_MIN'),
  'a looser min tolerance is refused');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(2,3,0.85,true),repeat('1',64),'rename')$q$,'42501','names changed'),
  'renaming or dropping a tolerance is refused');
 PERFORM pg_temp.ok(public.mp_qc_propose_control('tolerances',pg_temp.tol(2,2.5,0.9),repeat('1',64),'tighten after real renders')=2,'tightening is accepted as version 2');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(2,2.4,0.9),repeat('1',64),'second open')$q$,'23505',''),
  'only one open proposal per kind');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_qc_control_versions SET body=pg_temp.tol(1,9,0.1) WHERE kind='tolerances' AND version=1$q$,'42501','forward'),
  'an approved version cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises($q$DELETE FROM public.mp_qc_control_versions$q$,'42501','append-only'),'control versions cannot be deleted');
 PERFORM pg_temp.ok(pg_temp.raises($q$INSERT INTO public.mp_qc_control_versions(kind,version,body,body_sha256,source_sha256,reason,proposed_by,status,certified_by,certification_evidence_sha256,approved_by,approval_mode)
  VALUES ('tolerances',3,pg_temp.tol(3,9,0.1),public.mp_qc_body_sha(pg_temp.tol(3,9,0.1)),repeat('1',64),'forged','96000000-0000-4000-8000-00000000000b','approved',
  '96000000-0000-4000-8000-00000000000c',repeat('2',64),'96000000-0000-4000-8000-00000000000a','single-owner')$q$,'42501','starts as a proposal'),
  'a row cannot be inserted already approved, even by the table owner');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_qc_control_versions','INSERT')
  AND NOT has_table_privilege('authenticated','public.mp_artwork_engineering_certifications','SELECT')
  AND NOT has_table_privilege('authenticated','public.mp_artwork_business_approvals','INSERT')
  AND NOT has_function_privilege('authenticated','public.mp_generation_review_core(uuid,text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_require_independent_reviewer()','EXECUTE'),
  'clients reach the records only through the role-checked functions');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_reject_control('tolerances',2,'')$q$,'22023','reason'),'a rejection needs a reason');
 PERFORM pg_temp.ok((public.mp_qc_control_for_review('tolerances',2)->>'bodySha256')=public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)),'a reviewer reads the exact proposed body and digest');
 PERFORM pg_temp.ok(public.mp_qc_reject_control('tolerances',2,'superseded by a later evaluation'),'an open proposal can be rejected with a reason');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',jsonb_set(pg_temp.tol(2,3,0.85),'{tolerances,0,meaning}','"reinterpreted meaning"'),repeat('1',64),'reword')$q$,
  '42501','only the value'),'a tolerance cannot be redefined around the same value');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',jsonb_set(pg_temp.tol(2,3,0.85),'{tolerances,0,waived}','true'),repeat('1',64),'waive')$q$,
  '22023','unknown tolerance key'),'unknown keys cannot ride along in a tolerance');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('tolerances',pg_temp.tol(2,3,0.85)||'{"notes":"pass anyway"}',repeat('1',64),'smuggle')$q$,
  '22023','unknown tolerance profile key'),'unknown top-level keys are refused');
 PERFORM pg_temp.act(rv);

 -- acceptance checklist: items may be added, never removed or reworded
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_qc_propose_control('acceptance-checklist',pg_temp.chk(1,ARRAY['paint-accuracy','vehicle-identity','wheel-design']),repeat('3',64),'initial checklist')=1,
  'checklist version 1 proposed');
 PERFORM pg_temp.act(rv);
 PERFORM public.mp_qc_certify_control('acceptance-checklist',1,public.mp_qc_body_sha(pg_temp.chk(1,ARRAY['paint-accuracy','vehicle-identity','wheel-design'])),repeat('4',64));
 PERFORM pg_temp.act(k);
 PERFORM public.mp_qc_approve_control('acceptance-checklist',1,public.mp_qc_body_sha(pg_temp.chk(1,ARRAY['paint-accuracy','vehicle-identity','wheel-design'])));
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('acceptance-checklist',pg_temp.chk(2,ARRAY['paint-accuracy','vehicle-identity']),repeat('3',64),'drop wheels')$q$,
  '42501','removes checklist item wheel-design'),'a checklist item cannot be removed');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_propose_control('acceptance-checklist',
  jsonb_set(pg_temp.chk(2,ARRAY['paint-accuracy','vehicle-identity','wheel-design']),'{items,0,requirement}','"a looser requirement text"'),repeat('3',64),'reword')$q$,
  '42501','changes checklist item'),'a checklist item cannot be reworded');
 PERFORM pg_temp.ok(public.mp_qc_propose_control('acceptance-checklist',pg_temp.chk(2,ARRAY['paint-accuracy','vehicle-identity','wheel-design','shadows']),repeat('3',64),'add shadows')=2,
  'adding an item is accepted');
 PERFORM pg_temp.act(rv);
 PERFORM public.mp_qc_reject_control('acceptance-checklist',2,'not needed for the pilot');

 -- two synthetic outputs awaiting review, from fixture jobs owned by the fixture authorizer
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,lease_token,lease_until,worker_id,dispatch_key)
 SELECT '96000000-0000-4000-8000-0000000000a2',authorization_id,'separation-job-0002',repeat('d9',32),spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,gen_random_uuid(),lease_until,worker_id,'mpg:96000000-0000-4000-8000-0000000000a2'
 FROM public.mp_generation_jobs WHERE id='72000000-0000-4000-8000-0000000000a1';
 INSERT INTO public.mp_generation_outputs(id,job_id,slot_identity,spec,result_sha,storage_key,private,byte_count,width,height,configuration_sha,composition_sha,background_sha)
 SELECT o,j,repeat('a9',32),'{}'::jsonb,s,'mp-private/generation/'||s||'.webp',true,1000,1920,1280,repeat('a1',32),repeat('c9',32),repeat('b3',32)
 FROM (VALUES (o1,'72000000-0000-4000-8000-0000000000a1'::uuid,repeat('f1',32)),(o2,'96000000-0000-4000-8000-0000000000a2'::uuid,repeat('f2',32))) v(o,j,s);
 ans:=jsonb_build_object('paint-accuracy','pass','vehicle-identity','pass','wheel-design','pass');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_generation_outputs SET state='approved',reviewed_by=%L WHERE id=%L$q$,rv,o1),'42501','current engineering certification'),
  'even the table owner cannot approve an output directly');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'while stopped')$q$,o1,ans),'42501','disabled'),
  'nothing is certified while generation is disabled');
 PERFORM pg_temp.act(NULL);
 UPDATE public.mp_generation_control SET mode='mock' WHERE singleton;

 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_owner_decide_artwork(%L,'approved','looks right')$q$,o1),'55000','engineering certification comes first'),
  'the owner cannot approve before engineering certification');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'owner tries')$q$,o1,ans),'42501',''),
  'the owner cannot certify artwork');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','skip both')$q$,o1),'55000','engineering certification and the business approval'),
  'an output cannot be approved without both records');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',2,1,%L,'wrong version')$q$,o1,ans),'22023','approved QC versions'),
  'certification uses the approved tolerance version');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'missing item')$q$,o1,ans-'wheel-design'),'22023','every checklist item'),
  'every checklist item must be answered');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'extra item')$q$,o1,ans||'{"extra-item":"pass"}'),'22023','every checklist item'),
  'answers outside the checklist are refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'maybe')$q$,o1,ans||'{"wheel-design":"maybe"}'),'22023','pass or fail'),
  'answers are pass or fail');
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork(o1,repeat('5',64),'pass',1,1,ans,'all checks pass on the real render')='certified','the independent reviewer certifies');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'again')$q$,o1,ans),'23505',''),'certification is made once');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_owner_decide_artwork(%L,'approved','reviewer approving')$q$,o1),'42501',''),'the reviewer cannot make the business decision');
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork(o2,repeat('6',64),'pass',1,1,ans||'{"paint-accuracy":"fail"}','panel colour off')='failed',
  'one failed checklist item fails certification');
 PERFORM pg_temp.act(ra);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_owner_decide_artwork(%L,'approved','dual role')$q$,o1),'42501','platform owner'),
  'under single-owner a second Super Admin cannot approve');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_owner_decide_artwork(%L,'approved','override')$q$,o2),'55000','failed engineering'),
  'artwork that failed certification cannot be approved');
 PERFORM pg_temp.ok(public.mp_owner_decide_artwork(o2,'rejected','failed engineering review')='single-owner','the owner can reject failed artwork');
 PERFORM pg_temp.ok(public.mp_owner_decide_artwork(o1,'approved','approved for Inventory')='single-owner','the owner approves certified artwork');
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_artwork_business_approvals SET decision='rejected'$q$,'42501',''),'business decisions are immutable');
 PERFORM pg_temp.ok(pg_temp.raises($q$DELETE FROM public.mp_artwork_engineering_certifications$q$,'42501',''),'certifications are immutable');
 PERFORM pg_temp.act(rv);
 BEGIN
  PERFORM public.mp_generation_review(o1,'approved','both records present');
  d:='passed';
 EXCEPTION WHEN others THEN d:=SQLERRM; END;
 PERFORM pg_temp.ok(d NOT LIKE '%engineering certification and the business approval%','with both records the approval reaches the existing review gates ('||d||')');
 PERFORM pg_temp.act(ra);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','dual role')$q$,o1),'42501','business role'),
  'a reviewer holding a business role cannot finalize an approval');
 -- reliance re-checks: a certifier who gains a business role, a superseded QC version, a changed policy
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_test_global_admins(id) VALUES (rv::uuid);
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o1)='certifier-no-longer-independent','a certifier later made a Super Admin no longer counts');
 DELETE FROM public.mp_test_global_admins WHERE id=rv::uuid;
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o1) IS NULL,'with an independent certifier and the owner decision the output is ready');
 PERFORM pg_temp.act(x);
 PERFORM public.mp_qc_propose_control('tolerances',pg_temp.tol(2,2.5,0.9),repeat('1',64),'tighten');
 PERFORM pg_temp.act(rv);
 PERFORM public.mp_qc_certify_control('tolerances',2,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)),repeat('2',64));
 PERFORM pg_temp.act(k);
 PERFORM public.mp_qc_approve_control('tolerances',2,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)));
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o1)='certified-under-superseded-qc-version','tightened tolerances require recertification');
 PERFORM pg_temp.act(rv);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','stale')$q$,o1),'55000','superseded'),
  'a stale certification cannot finalize an approval');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises($q$SET LOCAL session_replication_role=replica; DELETE FROM public.mp_qc_control_versions$q$,'42501','append-only'),
  'the guard fires even with replication role replica');
 RESET session_replication_role;
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_artwork_approval_blocker(uuid)','EXECUTE')
  AND to_regprocedure('public.mp_revoke_all_clients(text)') IS NULL
  AND NOT has_sequence_privilege('authenticated','public.mp_qc_control_versions_id_seq','USAGE'),'internal helpers are not client-callable and the migration helper is gone');
END $$;
-- The repository's own tolerance profile and acceptance checklist load as valid version 1 bodies.
\set tol_profile `cat scripts/marketpass-media/photographic/image-qc-tolerances-v1.json`
\set acc_checklist `cat scripts/marketpass-media/photographic/real-render-acceptance-checklist-v1.json`
SELECT pg_temp.ok(public.mp_qc_control_shape('tolerances',1,:'tol_profile'::jsonb) IS NULL,'the repository tolerance profile is a valid version 1');
SELECT pg_temp.ok(public.mp_qc_control_shape('acceptance-checklist',1,:'acc_checklist'::jsonb) IS NULL,'the repository acceptance checklist is a valid version 1');
SELECT pg_temp.ok(public.mp_qc_control_weakening('tolerances',:'tol_profile'::jsonb,
  jsonb_set(:'tol_profile'::jsonb,'{fixed_parameters,0,value}','41')) LIKE 'fixed parameters%','fixed parameters cannot change between versions');
ROLLBACK;

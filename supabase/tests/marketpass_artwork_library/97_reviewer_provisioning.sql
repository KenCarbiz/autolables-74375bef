-- Restricted reviewer provisioning (proposed 20261216270000). Scratch only; rolls back.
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
DECLARE k text:='97000000-0000-4000-8000-00000000000a'; x text:='97000000-0000-4000-8000-00000000000b';
 ow text:='97000000-0000-4000-8000-00000000000e'; u text:='97000000-0000-4000-8000-00000000000f';
 r1 text:='97000000-0000-4000-8000-000000000011'; r2 text:='97000000-0000-4000-8000-000000000012'; r3 text:='97000000-0000-4000-8000-000000000013';
 r4 text:='97000000-0000-4000-8000-000000000014'; r5 text:='97000000-0000-4000-8000-000000000015';
 o1 uuid:='97000000-0000-4000-8000-0000000000f1'; o2 uuid:='97000000-0000-4000-8000-0000000000f2'; o3 uuid:='97000000-0000-4000-8000-0000000000f3';
 sa text[]:=ARRAY['artwork-engineering-certification']; sq text[]:=ARRAY['qc-control-certification']; sb text[]:=ARRAY['artwork-engineering-certification','qc-control-certification'];
 gid uuid; ans jsonb; tb jsonb:=pg_temp.tol(1,3,0.85); cb jsonb:=pg_temp.chk(1,ARRAY['paint-accuracy','vehicle-identity','wheel-design']); d text;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES (k::uuid),(x::uuid) ON CONFLICT DO NOTHING;
 INSERT INTO public.mp_generation_owners(user_id) VALUES (ow::uuid) ON CONFLICT DO NOTHING;
 PERFORM pg_temp.act(NULL);
 PERFORM public.mp_platform_designate_owner(k::uuid,'synthetic owner for the provisioning suite');
 PERFORM pg_temp.ok((SELECT mode FROM public.mp_generation_control WHERE singleton)='disabled','generation is disabled while reviewers are provisioned');

 -- who may provision
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,r1,sa),'42501','platform owner'),
  'a second Super Admin cannot provision a reviewer');
 PERFORM pg_temp.act(u);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,r1,sa),'42501','not authorized'),
  'a user without a role cannot provision a reviewer');
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES (r3::uuid);
 PERFORM pg_temp.act(r3);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,r1,sa),'42501','not authorized'),
  'a reviewer cannot provision another reviewer');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_revoke_reviewer(%L,'not allowed')$q$,r3),'42501','not authorized'),'a reviewer cannot revoke');
 PERFORM pg_temp.act(NULL);
 DELETE FROM public.mp_generation_reviewers WHERE user_id=r3::uuid;
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,r1,sa),'42501','not authorized'),
  'an unauthenticated caller cannot provision');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_revoke_reviewer(%L,'not the owner')$q$,r1),'42501','platform owner'),'a second Super Admin cannot revoke');

 -- who may be provisioned
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,k,sa),'42501','cannot be provisioned'),
  'the owner cannot provision himself');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,x,sa),'42501','business role'),
  'a Super Admin cannot be provisioned');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,ow,sa),'42501','business role'),
  'an authorizing owner cannot be provisioned');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(NULL,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '10 days')$q$,sa),'22023','reviewer is required'),
  'a reviewer must be named');

 -- grant terms
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'short',%L,clock_timestamp()+interval '10 days')$q$,r1,sa),'22023','purpose'),'a purpose under 10 characters is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,%L,%L,clock_timestamp()+interval '10 days')$q$,r1,repeat('p',501),sa),'22023','purpose'),'a purpose over 500 characters is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',ARRAY['superuser'],clock_timestamp()+interval '10 days')$q$,r1),'22023','scopes'),'an unknown scope is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',ARRAY['artwork-engineering-certification','superuser'],clock_timestamp()+interval '10 days')$q$,r1),'22023','scopes'),
  'one unknown scope among valid ones is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC','{}',clock_timestamp()+interval '10 days')$q$,r1),'22023','scopes'),'empty scopes are refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',NULL,clock_timestamp()+interval '10 days')$q$,r1),'22023','scopes'),'null scopes are refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',ARRAY['artwork-engineering-certification',NULL],clock_timestamp()+interval '10 days')$q$,r1),'22023','scopes'),
  'a null scope element is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()+interval '91 days')$q$,r1,sa),'22023','90 days'),'an expiry beyond 90 days is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,clock_timestamp()-interval '1 day')$q$,r1,sa),'22023','future'),'a past expiry is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'engineering reviewer for artwork QC',%L,NULL)$q$,r1,sa),'22023','future'),'a missing expiry is refused');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_reviewer_grants) AND NOT EXISTS(SELECT 1 FROM public.mp_generation_reviewers),'refused provisioning leaves nothing behind');

 -- the owner provisions
 gid:=public.mp_provision_reviewer(r1::uuid,'engineering reviewer for artwork QC',ARRAY['qc-control-certification','artwork-engineering-certification','qc-control-certification'],clock_timestamp()+interval '30 days');
 PERFORM pg_temp.ok(gid IS NOT NULL AND EXISTS(SELECT 1 FROM public.mp_generation_reviewers WHERE user_id=r1::uuid),'the owner provisions a reviewer, who joins the reviewer list');
 PERFORM pg_temp.ok((SELECT g.granted_by=k::uuid AND g.scopes=ARRAY['artwork-engineering-certification','qc-control-certification'] AND g.revoked_at IS NULL
   AND g.expires_at<=g.granted_at+interval '90 days' FROM public.mp_reviewer_grants g WHERE g.id=gid),'the grant records its maker and the normalized scopes');
 PERFORM pg_temp.ok(public.mp_reviewer_grant_active(r1::uuid,'qc-control-certification') AND public.mp_reviewer_grant_active(r1::uuid,'artwork-engineering-certification')
  AND NOT public.mp_reviewer_grant_active(r1::uuid,'oem-evidence-review') AND NOT public.mp_reviewer_grant_active(r1::uuid,NULL) AND NOT public.mp_reviewer_grant_active(NULL,'qc-control-certification'),
  'an active grant covers exactly its scopes');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_provision_reviewer(%L,'a second grant for the same person',%L,clock_timestamp()+interval '10 days')$q$,r1,sq),'23505','already holds'),
  'a user holds one active grant at a time');
 PERFORM public.mp_provision_reviewer(r2::uuid,'qc controls reviewer only',sq,clock_timestamp()+interval '30 days');
 PERFORM public.mp_provision_reviewer(r3::uuid,'artwork engineering reviewer only',sa,clock_timestamp()+interval '30 days');

 -- grant records are append-only
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET scopes=ARRAY['oem-evidence-review'] WHERE id=%L$q$,gid),'42501','revocation'),'grant scopes cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET expires_at=expires_at+interval '1 day' WHERE id=%L$q$,gid),'42501','revocation'),'a grant cannot be extended');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET purpose='a rewritten purpose of the grant' WHERE id=%L$q$,gid),'42501','revocation'),'a grant purpose cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET revoked_at=NULL WHERE id=%L$q$,gid),'42501','revocation'),'an unrevoked grant cannot be edited back');
 PERFORM pg_temp.ok(pg_temp.raises($q$DELETE FROM public.mp_reviewer_grants$q$,'42501','append-only'),'grants cannot be deleted');
 PERFORM pg_temp.ok(pg_temp.raises($q$TRUNCATE public.mp_reviewer_grants$q$,'42501',''),'grants cannot be truncated');
 PERFORM pg_temp.ok(pg_temp.raises($q$SET LOCAL session_replication_role=replica; DELETE FROM public.mp_reviewer_grants$q$,'42501','append-only'),'the guard fires even with replication role replica');
 RESET session_replication_role;
 PERFORM pg_temp.ok(pg_temp.raises(format($q$INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at) VALUES (%L,%L,'a direct grant beyond the cap',%L,clock_timestamp()+interval '100 days')$q$,r4,k,sa),'23514',''),
  'a direct insert cannot exceed 90 days');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at) VALUES (%L,%L,'a direct grant already expired',%L,clock_timestamp()-interval '1 day')$q$,r4,k,sa),'22023','future'),
  'a direct insert cannot be born expired');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at) VALUES (%L,%L,'a direct grant with a bad scope',ARRAY['root'],clock_timestamp()+interval '1 day')$q$,r4,k),'23514',''),
  'a direct insert cannot name an unknown scope');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at,revoked_at,revoked_by,revoke_reason) VALUES (%L,%L,'a direct grant born revoked',%L,clock_timestamp()+interval '1 day',now(),%L,'forged')$q$,r4,k,sa,k),'42501','starts unrevoked'),
  'a grant cannot be inserted already revoked');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at) VALUES (%L,%L,'a direct grant for oneself',%L,clock_timestamp()+interval '1 day')$q$,r4,r4,sa),'23514',''),
  'a grant cannot be self-granted');
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_reviewer_grants','SELECT') AND NOT has_table_privilege('authenticated','public.mp_reviewer_grants','INSERT')
  AND NOT has_table_privilege('authenticated','public.mp_reviewer_grants','UPDATE') AND NOT has_table_privilege('authenticated','public.mp_reviewer_grants','DELETE')
  AND NOT has_table_privilege('anon','public.mp_reviewer_grants','SELECT') AND NOT has_table_privilege('service_role','public.mp_reviewer_grants','INSERT')
  AND (SELECT relrowsecurity FROM pg_class WHERE oid='public.mp_reviewer_grants'::regclass),'the grant table has row security and no client privileges');
 PERFORM pg_temp.ok(has_function_privilege('authenticated','public.mp_provision_reviewer(uuid,text,text[],timestamptz)','EXECUTE')
  AND has_function_privilege('authenticated','public.mp_revoke_reviewer(uuid,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_reviewer_grant_active(uuid,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_reviewer_grant_any_active(uuid)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_require_independent_reviewer(text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_provision_reviewer(uuid,text,text[],timestamptz)','EXECUTE')
  AND to_regprocedure('public.mp_revoke_all_clients(text)') IS NULL,'only the two role-checked functions are client-callable and the migration helper is gone');

 -- scoped certification: QC controls
 PERFORM pg_temp.act(x);
 PERFORM public.mp_qc_propose_control('tolerances',tb,repeat('1',64),'initial proposals');
 PERFORM public.mp_qc_propose_control('acceptance-checklist',cb,repeat('3',64),'initial checklist');
 PERFORM pg_temp.act(r3);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',1,%L,repeat('2',64))$q$,public.mp_qc_body_sha(tb)),'42501','does not cover qc-control-certification'),
  'a reviewer without the QC scope cannot certify a QC control');
 PERFORM pg_temp.act(u);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',1,%L,repeat('2',64))$q$,public.mp_qc_body_sha(tb)),'42501','independent reviewer is required'),
  'a user who is not a reviewer cannot certify a QC control');
 PERFORM pg_temp.act(r2);
 PERFORM pg_temp.ok(public.mp_qc_certify_control('tolerances',1,public.mp_qc_body_sha(tb),repeat('2',64)),'a reviewer with the QC scope certifies a QC control');
 PERFORM public.mp_qc_certify_control('acceptance-checklist',1,public.mp_qc_body_sha(cb),repeat('4',64));
 PERFORM pg_temp.act(k);
 PERFORM public.mp_qc_approve_control('tolerances',1,public.mp_qc_body_sha(tb));
 PERFORM public.mp_qc_approve_control('acceptance-checklist',1,public.mp_qc_body_sha(cb));

 -- scoped certification: artwork
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,lease_token,lease_until,worker_id,dispatch_key)
 SELECT j,authorization_id,'provisioning-job-'||n,repeat(h,32),spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,gen_random_uuid(),lease_until,worker_id,'mpg:'||j
 FROM public.mp_generation_jobs, (VALUES ('97000000-0000-4000-8000-0000000000a1'::uuid,1,'d1'),('97000000-0000-4000-8000-0000000000a2'::uuid,2,'d2'),('97000000-0000-4000-8000-0000000000a3'::uuid,3,'d3')) v(j,n,h)
 WHERE id='72000000-0000-4000-8000-0000000000a1';
 INSERT INTO public.mp_generation_outputs(id,job_id,slot_identity,spec,result_sha,storage_key,private,byte_count,width,height,configuration_sha,composition_sha,background_sha)
 SELECT o,j,repeat('a9',32),'{}'::jsonb,s,'mp-private/generation/'||s||'.webp',true,1000,1920,1280,repeat('a1',32),repeat('c9',32),repeat('b3',32)
 FROM (VALUES (o1,'97000000-0000-4000-8000-0000000000a1'::uuid,repeat('e1',32)),(o2,'97000000-0000-4000-8000-0000000000a2'::uuid,repeat('e2',32)),
  (o3,'97000000-0000-4000-8000-0000000000a3'::uuid,repeat('e3',32))) v(o,j,s);
 UPDATE public.mp_generation_control SET mode='mock' WHERE singleton;
 ans:=jsonb_build_object('paint-accuracy','pass','vehicle-identity','pass','wheel-design','pass');
 PERFORM pg_temp.act(r2);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('5',64),'pass',1,1,%L,'qc scope only')$q$,o3,ans),'42501','does not cover artwork-engineering-certification'),
  'a reviewer without the artwork scope cannot certify artwork');
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork(o1,repeat('5',64),'pass',1,1,ans,'all checks pass on the real render')='certified','a reviewer with the artwork scope certifies artwork');

 -- expiry: a short grant works until it lapses, then neither certifies nor still counts
 PERFORM pg_temp.act(k);
 PERFORM public.mp_provision_reviewer(r4::uuid,'short engineering reviewer grant',sb,clock_timestamp()+interval '3 seconds');
 PERFORM pg_temp.act(r4);
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork(o2,repeat('6',64),'pass',1,1,ans,'certified before the grant lapses')='certified','a reviewer certifies while the grant is unexpired');
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(r4::uuid),'an unexpired grant keeps the certifier independent');
 PERFORM pg_sleep(3.5);
 PERFORM pg_temp.ok(NOT public.mp_reviewer_grant_active(r4::uuid,'artwork-engineering-certification') AND NOT public.mp_reviewer_grant_any_active(r4::uuid),'an expired grant is not active');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('7',64),'pass',1,1,%L,'after expiry')$q$,o3,ans),'42501','no active grant'),'an expired grant cannot certify artwork');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',2,%L,repeat('2',64))$q$,repeat('0',64)),'42501','no active grant'),'an expired grant cannot certify a QC control');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(NOT public.mp_reviewer_still_independent(r4::uuid),'a certifier whose grant expired no longer counts as independent');
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o2)='certifier-no-longer-independent','a certification by an expired grant is not relied on');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(public.mp_provision_reviewer(r4::uuid,'renewed engineering reviewer grant',sa,clock_timestamp()+interval '10 days') IS NOT NULL,'an expired grant is replaced by a new one');
 PERFORM pg_temp.ok((SELECT count(*)=2 AND count(*) FILTER (WHERE revoked_at IS NOT NULL AND revoke_reason='expired grant replaced')=1 FROM public.mp_reviewer_grants WHERE user_id=r4::uuid),
  'the lapsed grant is kept and closed, never deleted');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(r4::uuid) AND public.mp_artwork_approval_blocker(o2)='certifier-no-longer-independent',
  'the renewed grant restores independence but not a certification made under the lapsed grant');
 PERFORM pg_temp.ok((SELECT c.grant_id IS NOT NULL AND g.revoke_reason='expired grant replaced' FROM public.mp_artwork_engineering_certifications c JOIN public.mp_reviewer_grants g ON g.id=c.grant_id WHERE c.output_id=o2),
  'a certification records the grant it was made under');

 -- revocation
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(r1::uuid),'before revocation the certifier counts');
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_revoke_reviewer(%L,'by a non-owner')$q$,r1),'42501','platform owner'),'only the owner revokes');
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_revoke_reviewer(%L,'')$q$,r1),'22023','reason'),'a revocation needs a reason');
 PERFORM pg_temp.ok(public.mp_revoke_reviewer(r1::uuid,'engagement ended'),'the owner revokes the grant');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_generation_reviewers WHERE user_id=r1::uuid),'a revoked reviewer leaves the reviewer list');
 PERFORM pg_temp.ok((SELECT revoked_by=k::uuid AND revoke_reason='engagement ended' AND revoked_at IS NOT NULL FROM public.mp_reviewer_grants WHERE id=gid),'the revocation is recorded on the grant');
 PERFORM pg_temp.ok(NOT public.mp_revoke_reviewer(r1::uuid,'nothing left to revoke'),'revoking again changes nothing');
 PERFORM pg_temp.ok(NOT public.mp_reviewer_still_independent(r1::uuid) AND NOT public.mp_reviewer_grant_active(r1::uuid,'artwork-engineering-certification'),'a revoked certifier no longer counts');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o1)='certifier-no-longer-independent','a certification by a revoked reviewer is not relied on');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET revoke_reason='rewritten reason' WHERE id=%L$q$,gid),'42501','revocation'),'a revocation record cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_reviewer_grants SET revoked_at=NULL,revoked_by=NULL,revoke_reason=NULL WHERE id=%L$q$,gid),'42501','revocation'),'a revocation cannot be undone');
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('7',64),'pass',1,1,%L,'after revocation')$q$,o3,ans),'42501','independent reviewer is required'),'a revoked reviewer cannot certify');
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES (r1::uuid);
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('7',64),'pass',1,1,%L,'listed without a grant')$q$,o3,ans),'42501','no active grant'),
  'being listed as a reviewer is not enough without an active grant');
 PERFORM pg_temp.act(NULL);
 DELETE FROM public.mp_generation_reviewers WHERE user_id=r1::uuid;

 -- re-provisioning after revocation, and a grant revoked at once
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(public.mp_provision_reviewer(r1::uuid,'engagement renewed with new terms',sa,clock_timestamp()+interval '20 days') IS NOT NULL,'a revoked reviewer can be provisioned afresh');
 PERFORM public.mp_provision_reviewer(r5::uuid,'reviewer provisioned in error',sq,clock_timestamp()+interval '20 days');
 PERFORM public.mp_revoke_reviewer(r5::uuid,'provisioned in error');
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork(o3,repeat('8',64),'pass',1,1,ans,'certified under the renewed grant')='certified','the renewed grant certifies within its scope');
 PERFORM pg_temp.act(r5);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_certify_control('tolerances',2,%L,repeat('2',64))$q$,repeat('0',64)),'42501','independent reviewer is required'),'a reviewer revoked at once cannot act');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_reviewer_grants WHERE user_id=r1::uuid)=2,'every grant stays in the record');

 -- M10: a certification is bound to its grant; no later grant revives it
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o1)='certifier-no-longer-independent','the certification under the first revoked grant still does not count');
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o3)='not-business-approved','a certification under the live grant counts');
 PERFORM pg_temp.ok((SELECT c.grant_id=(SELECT id FROM public.mp_reviewer_grants WHERE user_id=r1::uuid AND revoked_at IS NULL) FROM public.mp_artwork_engineering_certifications c WHERE c.output_id=o3),
  'the certification names the grant it was made under');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_revoke_reviewer(r1::uuid,'revoked again for the revival test');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker(o3)='certifier-no-longer-independent','revoking the grant stops its certification counting');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_provision_reviewer(r1::uuid,'engagement renewed for oem evidence only',ARRAY['oem-evidence-review'],clock_timestamp()+interval '20 days');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(r1::uuid) AND public.mp_artwork_approval_blocker(o1)='certifier-no-longer-independent'
  AND public.mp_artwork_approval_blocker(o3)='certifier-no-longer-independent','re-provisioning with an unrelated scope does not revive old certifications');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_revoke_reviewer(r1::uuid,'scope changed again');
 PERFORM public.mp_provision_reviewer(r1::uuid,'engagement renewed with the artwork scope',sa,clock_timestamp()+interval '20 days');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_reviewer_still_independent(r1::uuid) AND public.mp_artwork_approval_blocker(o1)='certifier-no-longer-independent'
  AND public.mp_artwork_approval_blocker(o3)='certifier-no-longer-independent','re-provisioning with the artwork scope does not revive old certifications');
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_reviewer_certify_artwork(%L,repeat('8',64),'pass',1,1,%L,'again')$q$,o3,ans),'23505',''),'a certification is never rewritten, so re-certifying needs fresh artwork');
 PERFORM pg_temp.act(NULL);
 INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,lease_token,lease_until,worker_id,dispatch_key)
 SELECT '97000000-0000-4000-8000-0000000000a4',authorization_id,'provisioning-job-4',repeat('d4',32),spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,gen_random_uuid(),lease_until,worker_id,'mpg:97000000-0000-4000-8000-0000000000a4'
 FROM public.mp_generation_jobs WHERE id='72000000-0000-4000-8000-0000000000a1';
 INSERT INTO public.mp_generation_outputs(id,job_id,slot_identity,spec,result_sha,storage_key,private,byte_count,width,height,configuration_sha,composition_sha,background_sha)
 VALUES ('97000000-0000-4000-8000-0000000000f4','97000000-0000-4000-8000-0000000000a4',repeat('a9',32),'{}'::jsonb,repeat('e4',32),'mp-private/generation/'||repeat('e4',32)||'.webp',true,1000,1920,1280,repeat('a1',32),repeat('c9',32),repeat('b3',32));
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(public.mp_reviewer_certify_artwork('97000000-0000-4000-8000-0000000000f4',repeat('9',64),'pass',1,1,ans,'certified afresh under the new grant')='certified','the reviewer certifies afresh under the new grant');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(public.mp_artwork_approval_blocker('97000000-0000-4000-8000-0000000000f4')='not-business-approved','the fresh certification counts');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_artwork_engineering_certifications WHERE grant_id IS NULL)=0,'every certification records its grant');
 PERFORM pg_temp.ok(public.mp_reviewer_certification_current(NULL,r1::uuid,'artwork-engineering-certification') IS FALSE,'a certification with no recorded grant never counts');

 -- L3: scope on the review and the QC approval entry points
 PERFORM pg_temp.act(r2);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','approval by a reviewer without the artwork scope')$q$,o3),'42501','does not cover artwork-engineering-certification'),
  'approving artwork needs the artwork scope');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_qc_approve_control('tolerances',1,repeat('0',64))$q$,'42501','not authorized'),'a reviewer cannot make the owner approval of a QC control');
 PERFORM pg_temp.act(r1);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','scoped reviewer, no business approval')$q$,'97000000-0000-4000-8000-0000000000f4'),'55000','not-business-approved'),
  'a reviewer with the artwork scope passes the scope check and meets the approval blockers');
 PERFORM pg_temp.act(r3);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_review(%L,'approved','certifier without any current certification')$q$,o3),'55000','certifier-no-longer-independent'),
  'a scoped reviewer cannot approve an output whose certification no longer counts');

 -- QC control certification is bound to its grant too
 PERFORM pg_temp.act(x);
 PERFORM pg_temp.ok(public.mp_qc_propose_control('tolerances',pg_temp.tol(2,2.5,0.9),repeat('1',64),'tighter tolerances')=2,'a Super Admin proposes tolerances version 2');
 PERFORM pg_temp.act(r2);
 PERFORM public.mp_qc_certify_control('tolerances',2,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)),repeat('2',64));
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok((SELECT c.certified_grant_id=(SELECT id FROM public.mp_reviewer_grants WHERE user_id=r2::uuid AND revoked_at IS NULL) FROM public.mp_qc_control_versions c WHERE kind='tolerances' AND version=2),
  'a QC certification names the grant it was made under');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_qc_control_versions SET certified_grant_id=NULL WHERE kind='tolerances' AND version=2$q$),'42501','move forward'),
  'the certifying grant cannot be rewritten');
 PERFORM pg_temp.act(k);
 PERFORM public.mp_revoke_reviewer(r2::uuid,'revoked after certifying');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_approve_control('tolerances',2,%L)$q$,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9))),'42501','no longer an independent reviewer'),
  'a QC control certified under a revoked grant cannot be approved');
 PERFORM public.mp_provision_reviewer(r2::uuid,'qc reviewer renewed with the qc scope',sq,clock_timestamp()+interval '20 days');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_qc_approve_control('tolerances',2,%L)$q$,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9))),'42501','no longer an independent reviewer'),
  'a new grant does not revive the earlier QC certification');
 PERFORM pg_temp.ok(public.mp_qc_reject_control('tolerances',2,'certifier grant was revoked'),'the stale proposal is rejected');
 PERFORM pg_temp.act(x);
 PERFORM public.mp_qc_propose_control('tolerances',pg_temp.tol(2,2.5,0.9),repeat('1',64),'proposed again');
 PERFORM pg_temp.act(r2);
 PERFORM public.mp_qc_certify_control('tolerances',2,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)),repeat('2',64));
 PERFORM pg_temp.act(k);
 PERFORM pg_temp.ok(public.mp_qc_approve_control('tolerances',2,public.mp_qc_body_sha(pg_temp.tol(2,2.5,0.9)))='single-owner','recertified under the new grant, the control is approved');
END $$;
ROLLBACK;

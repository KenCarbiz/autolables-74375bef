-- OEM steering calibration authority (reference for ChatGPT adoption). Scratch database only.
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
BEGIN;
DO $$
DECLARE adm uuid:='71000000-0000-4000-8000-000000000001'; own uuid:='71000000-0000-4000-8000-000000000002';
 revw uuid:='71000000-0000-4000-8000-000000000003'; plain uuid:='71000000-0000-4000-8000-000000000004'; adm2 uuid:='71000000-0000-4000-8000-000000000005';
 cfg text:=repeat('c1',32); ev text:=repeat('e1',32); ev2 text:=repeat('e2',32); a uuid; a2 uuid; b uuid; c uuid; n int; r record;
BEGIN
 INSERT INTO public.mp_test_global_admins(id) VALUES(adm),(adm2);
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(revw),(plain);
 INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at)
  VALUES(revw,adm,'synthetic camera calibration reviewer',ARRAY['camera-calibration-certification'],clock_timestamp()+interval '30 days'),
        (plain,adm,'synthetic artwork reviewer without calibration scope',ARRAY['artwork-engineering-certification'],clock_timestamp()+interval '30 days');

 -- 1. The base global Sport list is untouched by this reference.
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM pg_proc WHERE prosrc LIKE '%NOT IN (12,15,20,22)%') AND NOT EXISTS(SELECT 1 FROM pg_proc WHERE prosrc LIKE '%NOT IN (12,15,18,20,22)%'),
  'the global Sport list of 20261215220000 is unchanged (no 18 deg entry)');

 -- 2. Proposal is Super Admin only; values are scoped by OEM, configuration, profile and revision.
 PERFORM pg_temp.act(plain::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_propose('infiniti',%L,'ri-sport-turned',1,17.5,21.2,%L,18)$q$,cfg,ev),'42501'),
  'a non-admin cannot propose a steering calibration');
 PERFORM pg_temp.act(adm::text);
 a:=public.mp_oem_steering_calibration_propose('infiniti',cfg,'ri-sport-turned',1,17.5,21.2,ev,18);
 PERFORM pg_temp.ok(a IS NOT NULL,'a Super Admin proposes a scoped calibration');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_propose('infiniti',%L,'ri-sport-turned',1,17.0,20.0,%L)$q$,cfg,ev),'22023','revision'),
  'a revision that does not increase is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_propose('infiniti',%L,'ri-sport-turned',2,21.0,19.0,%L)$q$,cfg,ev),'23514'),
  'an inner wheel angle below the outer wheel angle is refused');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned')),
  'a proposed calibration is not effective (fail closed)');

 -- 3. Independent review by a reviewer with the camera-calibration-certification scope.
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,17.5,21.2,%L)$q$,a,ev),'42501','independent reviewer'),
  'the proposing Super Admin cannot review');
 PERFORM pg_temp.act(plain::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,17.5,21.2,%L)$q$,a,ev),'42501','camera-calibration-certification'),
  'a reviewer without the camera-calibration scope cannot review');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,17.5,21.2,%L)$q$,a,ev),'42501'),'the owner cannot review');
 PERFORM pg_temp.act(revw::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,17.5,21.2,%L)$q$,a,ev2),'22023','evidence'),
  'a review against different evidence is refused');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,17.5,21.3,%L)$q$,a,ev),'22023','wheel angles')
  AND pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_review(%L,18,21.2,%L)$q$,a,ev),'22023','wheel angles'),
  'the reviewer must reproduce both wheel angles exactly');
 PERFORM pg_temp.ok(public.mp_oem_steering_calibration_review(a,17.5,21.2,ev)='reviewed','the independent reviewer reproduces the values from the pinned evidence');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned')),
  'a reviewed but unapproved calibration is not effective');

 -- 4. Owner approval by a third account.
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_approve(%L)$q$,a),'42501','owner'),'a reviewer cannot approve');
 PERFORM pg_temp.act(adm::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_approve(%L)$q$,a),'42501','owner'),'a Super Admin who is not the owner cannot approve');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(adm);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_approve(%L)$q$,a),'42501','three accounts'),
  'the proposer cannot approve even as an owner');
 DELETE FROM public.mp_generation_owners WHERE user_id=adm;
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(public.mp_oem_steering_calibration_approve(a)='approved','the owner approves the reviewed calibration');
 SELECT * INTO r FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned');
 PERFORM pg_temp.ok(r.calibration_id=a AND r.outer_wheel_deg=17.5 AND r.inner_wheel_deg=21.2 AND r.approved_evidence_sha256=ev,
  'the effective values are the approved measured values, never the 18 deg design target');

 -- 5. Scope: another OEM, configuration or profile has no calibration.
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('hyundai',cfg,'ri-sport-turned'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',repeat('c2',32),'ri-sport-turned'))
  AND NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'mp-locked-straight')),
  'a calibration applies only to its own OEM, vehicle configuration and photographic profile');

 -- 6. Write-once values; no delete.
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_oem_steering_calibration SET outer_wheel_deg=18 WHERE id=%L$q$,a),'55000','immutable'),
  'approved values cannot be edited');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_oem_steering_calibration SET owner_id=%L WHERE id=%L$q$,adm2,a),'55000','write-once'),
  'the owner approval cannot be rewritten');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$UPDATE public.mp_oem_steering_calibration SET status='proposed' WHERE id=%L$q$,a),'55000','cannot become'),
  'an approved calibration cannot move back to proposed');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$DELETE FROM public.mp_oem_steering_calibration WHERE id=%L$q$,a),'55000','never deleted'),
  'a calibration row is never deleted');

 -- 7. A new revision supersedes the old one only once it is approved.
 PERFORM pg_temp.act(adm2::text);
 b:=public.mp_oem_steering_calibration_propose('infiniti',cfg,'ri-sport-turned',2,17.8,21.6,ev2,18);
 PERFORM pg_temp.act(revw::text);
 PERFORM public.mp_oem_steering_calibration_review(b,17.8,21.6,ev2);
 SELECT count(*) INTO n FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned');
 PERFORM pg_temp.ok(n=1 AND (SELECT calibration_id FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned'))=a,
  'the approved revision stays effective while the next revision is only reviewed');
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_oem_steering_calibration_approve(b);
 PERFORM pg_temp.ok((SELECT calibration_id FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned'))=b
  AND (SELECT status FROM public.mp_oem_steering_calibration WHERE id=a)='superseded'
  AND (SELECT outer_wheel_deg FROM public.mp_oem_steering_calibration WHERE id=a)=17.5,
  'approving revision 2 supersedes revision 1 and keeps its values');

 -- 7b. No rollback: with revisions 3 and 4 reviewed, approving 4 then 3 is refused and 3 is revoked by the approval of 4.
 PERFORM pg_temp.act(adm::text);
 c:=public.mp_oem_steering_calibration_propose('infiniti',cfg,'ri-sport-turned',3,17.9,21.7,ev2,18);
 a2:=public.mp_oem_steering_calibration_propose('infiniti',cfg,'ri-sport-turned',4,18.0,21.8,ev2,18);
 PERFORM pg_temp.act(revw::text);
 PERFORM public.mp_oem_steering_calibration_review(c,17.9,21.7,ev2);
 PERFORM public.mp_oem_steering_calibration_review(a2,18.0,21.8,ev2);
 PERFORM pg_temp.act(own::text);
 PERFORM public.mp_oem_steering_calibration_approve(a2);
 PERFORM pg_temp.ok((SELECT status FROM public.mp_oem_steering_calibration WHERE id=c)='revoked','approving revision 4 revokes the lower reviewed revision 3');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_approve(%L)$q$,c),'22023'),
  'a lower revision cannot be approved after a higher one');
 PERFORM pg_temp.ok((SELECT calibration_id FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned'))=a2,'the highest approved revision stays effective');
 PERFORM set_config('session_replication_role','replica',true);
 UPDATE public.mp_oem_steering_calibration SET status='reviewed',owner_id=NULL,owner_approved_at=NULL WHERE id=c;
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_oem_steering_calibration_approve(%L)$q$,c),'22023','exceed'),
  'even a lower revision left reviewed cannot be approved below the approved revision');
 -- 7c. The approver must still be an owner for the calibration to be effective.
 DELETE FROM public.mp_generation_owners WHERE user_id=own;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned')),
  'a calibration approved by an account that is no longer an owner is not effective');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 PERFORM pg_temp.ok((SELECT calibration_id FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned'))=a2,'restoring the owner restores the effective read');

 -- 8. A lapsed reviewer grant makes the calibration ineffective (fail closed).
 PERFORM set_config('session_replication_role','replica',true);
 UPDATE public.mp_reviewer_grants SET revoked_at=clock_timestamp(),revoked_by=adm,revoke_reason='synthetic revocation' WHERE user_id=revw;
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_oem_steering_calibration_effective('infiniti',cfg,'ri-sport-turned')),
  'a calibration whose reviewer is no longer independent and active is not effective');

 -- 9. Nothing granted to PUBLIC; the effective read is server-only.
 PERFORM pg_temp.ok(NOT has_function_privilege('anon','public.mp_oem_steering_calibration_effective(text,text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_oem_steering_calibration_effective(text,text,text)','EXECUTE')
  AND NOT has_table_privilege('authenticated','public.mp_oem_steering_calibration','SELECT'),
  'the effective read and the table are not exposed to anon or authenticated');
END $$;
ROLLBACK;

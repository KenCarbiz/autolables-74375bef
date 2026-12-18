-- Generation policy hardening (proposed 20261217100000). Scratch database only.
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
CREATE FUNCTION pg_temp.spec(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem','infiniti','destination','marketpass','backgroundVersion','cinematic','compositionCode','MP-01',
  'deviceProfile','mp-ref02-ultrawide','width',3440,'height',1440,'configurationSha',repeat('c',64),'manifestRevision','2026-12-11-r2')||p_extra $$;
CREATE FUNCTION pg_temp.job(p_auth uuid,p_lease_until timestamptz,p_reserved int,p_tag text) RETURNS uuid[] LANGUAGE plpgsql AS $$
DECLARE j uuid:=gen_random_uuid(); l uuid:=gen_random_uuid();
BEGIN
 UPDATE public.mp_generation_authorizations SET reserved_cents=reserved_cents+p_reserved WHERE id=p_auth;
 UPDATE public.mp_generation_budget SET reserved_cents=reserved_cents+p_reserved;
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,attempt,lease_token,lease_until,worker_id,dispatch_key)
 VALUES(j,p_auth,'key-'||p_tag||'-000001',encode(sha256(convert_to(p_tag,'UTF8')),'hex'),pg_temp.spec(),'infiniti',
  date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,'mock','mock-1','p1',p_reserved,p_reserved,'dispatched',1,l,p_lease_until,'w1','dk-'||p_tag);
 PERFORM set_config('session_replication_role','origin',true);
 RETURN ARRAY[j,l];
END $$;
CREATE FUNCTION pg_temp.ispec(p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
 SELECT pg_temp.spec(jsonb_build_object('destination','inventory','deviceProfile','inventory-oem-signature-3x2','width',1920,'height',1280,
  'compositionCode','RI-01','backgroundVersion','straight-on')||p_extra) $$;
CREATE FUNCTION pg_temp.queued(p_auth uuid,p_tag text,p_next timestamptz) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE j uuid:=gen_random_uuid();
BEGIN
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_generation_jobs(id,authorization_id,idempotency_key,identity_sha,spec,oem,period_start,provider,model,price_revision,estimate_cents,reserved_cents,
  state,attempt,next_attempt_at)
 VALUES(j,p_auth,'key-'||p_tag||'-000001',encode(sha256(convert_to(p_tag,'UTF8')),'hex'),pg_temp.spec(),'infiniti',
  date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,'mock','mock-1','p1',0,0,'queued',0,p_next);
 PERFORM set_config('session_replication_role','origin',true);
 RETURN j;
END $$;
BEGIN;
DO $$
DECLARE own uuid:='70000000-0000-4000-8000-000000000001'; other uuid:='70000000-0000-4000-8000-000000000002';
 a uuid; d1 text:=repeat('a1',32); d2 text:=repeat('a2',32); d3 text:=repeat('a3',32); d4 text:=repeat('a4',32); free text:=repeat('b9',32);
 hist text:='004d223d3f38a6014ce1008d45d39e16754d012926a4782a20ab87820029bc06'; g text; jl uuid[]; res text; revw uuid:='70000000-0000-4000-8000-000000000003'; stranger uuid:='70000000-0000-4000-8000-000000000009'; stopv bigint; sj uuid;
BEGIN
 UPDATE public.mp_generation_control SET mode='mock',exclusion_manifest_sha=repeat('e0',32),exclusion_record_count=1,
  exclusion_set_sha=encode(sha256(convert_to(repeat('d1',32),'UTF8')),'hex'),exclusions_imported=true WHERE singleton;
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('d1',32),'historical','synthetic manifest');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 PERFORM pg_temp.act(own::text);

 -- 1. Seven-day authorization window.
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '8 days','t')$q$,'22023','7 days')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '30 days','t')$q$,'22023','7 days')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()-interval '1 hour','t')$q$,'22023','7 days'),
  'an authorization longer than seven days, or already expired, is refused');
 a:=public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '6 days 23 hours','seven day test');
 PERFORM pg_temp.ok(a IS NOT NULL,'an authorization within seven days is accepted');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,501,100,clock_timestamp()+interval '1 day','t')$q$,'22023','platform cap'),
  'the platform per-job cap still applies');
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '1 day','t')$q$,'42501','owner'),
  'a non-owner still cannot authorize');
 PERFORM pg_temp.act(own::text);

 -- 2. Used and CPO vehicles keep the dealer's actual photograph.
 PERFORM pg_temp.ok(public.mp_generation_spec_valid(pg_temp.spec()) AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"new"}'))
  AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"used"}')) AND public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"cpo"}')),
  'a spec without a condition and with new, used or cpo is well formed');
 PERFORM pg_temp.ok(NOT public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":"demo"}'))
  AND NOT public.mp_generation_spec_valid(pg_temp.spec('{"vehicleCondition":null}'))
  AND NOT public.mp_generation_spec_valid(pg_temp.spec('{"sourceKind":"actual"}')),
  'an unknown condition value or another extra key is invalid');
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_generation_destination_activations(destination,active,reason,requested_by,status,decided_by,decided_at,approval_mode)
  VALUES('inventory',true,'scratch activation for the policy test',own,'approved',own,clock_timestamp(),'single-owner');
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.ispec('{"vehicleCondition":"used"}'))='used-or-cpo-keeps-actual-photograph'
  AND public.mp_generation_spec_admissible(pg_temp.ispec('{"vehicleCondition":"cpo"}'))='used-or-cpo-keeps-actual-photograph',
  'a used or CPO spec for an active destination is never admissible');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.spec('{"vehicleCondition":"used"}'))='destination-not-active:marketpass',
  'an inactive destination is still refused before any other check');
 g:=public.mp_generation_spec_admissible(pg_temp.ispec('{"vehicleCondition":"new"}'));
 PERFORM pg_temp.ok(g<>'used-or-cpo-keeps-actual-photograph' AND g<>'vehicle-condition-required'
  AND g=public.mp_generation_spec_admissible_base(pg_temp.ispec('{"vehicleCondition":"new"}')),
  'a new spec is judged by the unchanged admission checks (' || g || ')');
 g:=public.mp_generation_spec_admissible_base(pg_temp.ispec());
 PERFORM pg_temp.ok(g<>'ok' AND g<>'vehicle-condition-required' AND public.mp_generation_spec_admissible(pg_temp.ispec())=g,
  'when an earlier layer refuses a spec without a condition, its refusal is reported first (' || g || ')');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(jsonb_build_object('destination','marketpass'))='destination-not-active:marketpass'
  AND (SELECT prosrc LIKE '%mp_generation_destination_active%' FROM pg_proc WHERE oid='public.mp_generation_spec_admissible(jsonb)'::regprocedure),
  'the destination check stays first in the top-level admission function');
 PERFORM pg_temp.ok(public.mp_generation_slot_identity(pg_temp.spec())=public.mp_generation_slot_identity(pg_temp.spec('{"vehicleCondition":"new"}'))
  AND public.mp_generation_slot_identity(pg_temp.spec())=public.mp_generation_slot_identity(pg_temp.spec('{"vehicleCondition":"used"}'))
  AND public.mp_generation_slot_identity(pg_temp.spec())<>public.mp_generation_slot_identity(pg_temp.spec('{"compositionCode":"MP-02"}')),
  'the vehicle condition never splits slot identity, and a different composition still does');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible('{}'::jsonb)<>'ok' AND public.mp_generation_spec_admissible('[]'::jsonb)<>'ok',
  'malformed specs are still not admissible');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'22023')
  OR pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'42501')
  OR pg_temp.raises(format($q$SELECT * FROM public.mp_generation_enqueue(%L,'key-used-0001',%L::jsonb)$q$,a,pg_temp.spec('{"vehicleCondition":"used"}')::text),'55000'),
  'a used spec cannot be enqueued');
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_jobs)=0,'no job exists after the refused enqueue');

 -- 3. Transitive lineage.
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(repeat('d1',32)) AND public.mp_generation_digest_excluded(hist) AND public.mp_generation_digest_excluded(NULL)
  AND NOT public.mp_generation_digest_excluded(free),'direct exclusions still hold and an unrelated digest is not excluded');
 PERFORM public.mp_generation_record_lineage(d1,repeat('d1',32));
 PERFORM public.mp_generation_record_lineage(d2,d1);
 PERFORM public.mp_generation_record_lineage(d3,d2);
 PERFORM public.mp_generation_record_lineage(d4,hist);
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(d1) AND public.mp_generation_digest_excluded(d2) AND public.mp_generation_digest_excluded(d3),
  'a descendant of an excluded digest is excluded at every depth');
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(d4),'a derivative of a historical artwork digest is excluded');
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(free),'an unrelated digest stays admissible');
 PERFORM public.mp_generation_record_lineage(free,d3);
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(free),'a digest becomes excluded when an ancestor edge is recorded');
 PERFORM public.mp_generation_record_lineage(repeat('c1',32),repeat('c2',32));
 PERFORM public.mp_generation_record_lineage(repeat('c2',32),repeat('c3',32));
 PERFORM public.mp_generation_record_lineage(repeat('c3',32),repeat('c1',32));
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(repeat('c1',32)),'a lineage cycle terminates and is not excluded without an excluded ancestor');
 PERFORM public.mp_generation_record_lineage(repeat('c3',32),repeat('d1',32));
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(repeat('c1',32)),'a cycle that reaches an excluded digest is excluded');
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_generation_lineage_edges SET parent_sha=repeat('f',64)$q$,'55000','append-only')
  AND pg_temp.raises($q$DELETE FROM public.mp_generation_lineage_edges$q$,'55000','append-only')
  AND pg_temp.raises($q$TRUNCATE public.mp_generation_lineage_edges$q$,'55000','append-only'),'lineage edges are append-only');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_record_lineage('xyz',repeat('a',64))$q$,'23514')
  AND pg_temp.raises(format($q$SELECT public.mp_generation_record_lineage(%L,%L)$q$,d1,d1),'23514'),'malformed and self edges are refused');
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_record_lineage(%L,%L)$q$,free,d1),'42501','owner'),'only an owner records lineage');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','service_role']) r WHERE to_regrole(r) IS NOT NULL
   AND (has_table_privilege(r,'public.mp_generation_lineage_edges','SELECT,INSERT,UPDATE,DELETE')
    OR has_function_privilege(r,'public.mp_generation_digest_excluded(text)','EXECUTE')
    OR has_function_privilege(r,'public.mp_generation_digest_excluded_direct(text)','EXECUTE')
    OR has_function_privilege(r,'public.mp_generation_spec_admissible_base(jsonb)','EXECUTE'))),
  'client roles cannot read the edge table or call the exclusion and base admission functions');
 -- 5. Completion honours the lease and the reservation.
 INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true);
 INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date,400);
 jl:=pg_temp.job(a,clock_timestamp()-interval '1 second',8,'expired');
 PERFORM pg_temp.ok(public.mp_generation_complete(jl[1],jl[2],repeat('1',64),4,'receipt-1') IS NULL
  AND (SELECT state FROM public.mp_generation_jobs WHERE id=jl[1])='dispatched','a completion after the lease expired is refused and the job stays dispatched');
 jl:=pg_temp.job(a,clock_timestamp()+interval '5 minutes',8,'valid');
 res:=public.mp_generation_complete(jl[1],jl[2],repeat('2',64),4,'receipt-2');
 PERFORM pg_temp.ok(res='succeeded' AND (SELECT state FROM public.mp_generation_jobs WHERE id=jl[1])='succeeded','a completion inside the lease still succeeds');
 jl:=pg_temp.job(a,clock_timestamp()+interval '5 minutes',8,'over');
 res:=public.mp_generation_complete(jl[1],jl[2],repeat('3',64),9,'receipt-3');
 PERFORM pg_temp.ok(res='succeeded-overage-frozen' AND (SELECT status FROM public.mp_generation_authorizations WHERE id=a)='frozen'
  AND (SELECT frozen FROM public.mp_generation_budget LIMIT 1),'an overage is still settled, and the authorization and the budget freeze');
 jl:=pg_temp.job(a,clock_timestamp()-interval '1 minute',8,'expired-private');
 PERFORM pg_temp.ok(public.mp_generation_complete_private(jl[1],jl[2],repeat('4',64),4,'receipt-4','mp-private/generation/'||repeat('4',64)||'.webp',1000,3440,1440,
   jsonb_build_object('backgroundSha',repeat('5',64),'compositionSha',repeat('6',64),'configurationSha',repeat('c',64),'vehicleSourceSha',repeat('7',64))) IS NULL,
  'a private completion after the lease expired is refused');
 jl:=pg_temp.job(a,clock_timestamp()+interval '5 minutes',8,'over-private');
 res:=public.mp_generation_complete_private(jl[1],jl[2],repeat('8',64),9,'receipt-5','mp-private/generation/'||repeat('8',64)||'.webp',1000,3440,1440,
   jsonb_build_object('backgroundSha',repeat('5',64),'compositionSha',repeat('6',64),'configurationSha',repeat('c',64),'vehicleSourceSha',repeat('7',64)));
 PERFORM pg_temp.ok(res LIKE '%-rejected' AND (SELECT state FROM public.mp_generation_outputs WHERE result_sha=repeat('8',64))='rejected'
  AND (SELECT review_notes FROM public.mp_generation_outputs WHERE result_sha=repeat('8',64)) LIKE '%cost-exceeds-reservation%'
  AND (SELECT actual_cents FROM public.mp_generation_jobs WHERE id=jl[1])=9,'an output whose cost exceeds its reservation is registered rejected and its spend is settled');

 -- 9. Stale authorizations are frozen, and a job behind one is still reached by the claim.
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason,created_at)
  VALUES('70000000-0000-4000-8000-0000000000a8',own,ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '29 days','stale thirty day authorization (claim)',clock_timestamp());
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a8')='active','a pre-existing thirty-day authorization is active before the freeze');
 PERFORM pg_temp.ok(public.mp_generation_freeze_long_authorizations()>=1,'the freeze reports the authorizations it froze');
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a8')='frozen','the freeze marks every authorization longer than seven days frozen');
 sj:=pg_temp.queued('70000000-0000-4000-8000-0000000000a8','stale-claim',clock_timestamp()-interval '2 days');
 PERFORM * FROM public.mp_generation_claim('w-claim',60);
 PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_jobs WHERE id=sj)='cancelled'
  AND (SELECT last_error FROM public.mp_generation_jobs WHERE id=sj) LIKE 'authorization no longer active%',
  'the claim cancels the job behind a stale authorization instead of failing');
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason)
  VALUES('70000000-0000-4000-8000-0000000000a9',own,ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '20 days','direct long authorization');
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a9')='frozen',
  'an authorization written longer than seven days is stored frozen');
 UPDATE public.mp_generation_authorizations SET status='active' WHERE id='70000000-0000-4000-8000-0000000000a9';
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a9')='frozen',
  'a direct update that sets a long authorization active leaves it frozen');
 -- A budget release (20261215225000, two-admin mode here) never activates a long authorization.
 INSERT INTO public.mp_test_global_admins(id) VALUES(own),(other);
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason,created_at,status)
  VALUES('70000000-0000-4000-8000-0000000000aa',own,ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '6 days','frozen six day authorization',clock_timestamp(),'frozen');
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason,created_at,status)
  SELECT '70000000-0000-4000-8000-0000000000ab',own,ARRAY['infiniti'],5,50,100,x.t+interval '7 days 12 hours','frozen seven and a half day authorization',x.t,'frozen'
  FROM (SELECT clock_timestamp() AS t) x;
 INSERT INTO public.mp_generation_authorizations(id,owner_id,oems,max_jobs,max_job_cents,max_total_cents,expires_at,reason,created_at,status)
  SELECT '70000000-0000-4000-8000-0000000000ac',own,ARRAY['infiniti'],5,50,100,x.t+interval '7 days','frozen exactly seven day authorization',x.t,'frozen'
  FROM (SELECT clock_timestamp() AS t) x;
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_admin_release_generation_budget('70000000-0000-4000-8000-0000000000a8')$q$,'55000','seven-day window'),
  'releasing a frozen authorization longer than seven days raises');
 PERFORM pg_temp.ok((SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a8')='frozen'
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_authorization_approvals WHERE authorization_id='70000000-0000-4000-8000-0000000000a8'),
  'the long authorization stays frozen and no approval is recorded');
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_admin_release_generation_budget('70000000-0000-4000-8000-0000000000ab')$q$,'55000','seven-day window')
  AND (SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000ab')='frozen'
  AND NOT EXISTS(SELECT 1 FROM public.mp_generation_authorization_approvals WHERE authorization_id='70000000-0000-4000-8000-0000000000ab'),
  'releasing a frozen seven and a half day authorization raises at the seven-day boundary and records no approval');
 res:=public.mp_admin_release_generation_budget('70000000-0000-4000-8000-0000000000ac');
 PERFORM pg_temp.ok(res='active' AND (SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000ac')='active',
  'an authorization of exactly seven days is inside the window and is released');
 res:=public.mp_admin_release_generation_budget('70000000-0000-4000-8000-0000000000aa');
 PERFORM pg_temp.ok(res='active'
  AND (SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000aa')='active',
  'a frozen six-day authorization is released by a different Super Admin');
 PERFORM pg_temp.act(stranger::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_admin_release_generation_budget('70000000-0000-4000-8000-0000000000a8')$q$,'42501'),
  'a caller who is not a Super Admin is refused before the window is disclosed');
 PERFORM pg_temp.act(own::text);
 DELETE FROM public.mp_test_global_admins;
 jl:=pg_temp.job('70000000-0000-4000-8000-0000000000a8',clock_timestamp()+interval '5 minutes',4,'billed-frozen');
 res:=public.mp_generation_complete(jl[1],jl[2],repeat('ab',32),4,'receipt-billed-frozen');
 PERFORM pg_temp.ok(res='succeeded'
  AND (SELECT status FROM public.mp_generation_authorizations WHERE id='70000000-0000-4000-8000-0000000000a8')='frozen',
  'a job already dispatched under a frozen long authorization still settles its billed charge, and the authorization stays frozen');

 -- 7. Completion records lineage edges, so exclusion of any ancestor reaches the output.
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok((SELECT count(*) FROM public.mp_generation_lineage_edges WHERE child_sha=repeat('8',64)
   AND parent_sha IN (repeat('5',64),repeat('6',64),repeat('c',64),repeat('7',64)))=4,
  'a private completion records an edge from the output to each of its four lineage digests');
 PERFORM pg_temp.ok((SELECT array_agg(parent_sha ORDER BY parent_sha) FROM public.mp_generation_lineage_ancestry(ARRAY[repeat('8',64)]))
   =ARRAY[repeat('5',64),repeat('6',64),repeat('7',64),repeat('c',64)],'the server ancestry read returns the recorded parents');
 jl:=pg_temp.job(a,clock_timestamp()+interval '5 minutes',4,'excluded-bg');
 UPDATE public.mp_generation_authorizations SET status='active' WHERE id=a;
 res:=public.mp_generation_complete_private(jl[1],jl[2],repeat('9a',32),4,'receipt-6','mp-private/generation/'||repeat('9a',32)||'.webp',1000,3440,1440,
   jsonb_build_object('backgroundSha',repeat('d1',32),'compositionSha',repeat('6',64),'configurationSha',repeat('c',64),'vehicleSourceSha',repeat('7',64)));
 PERFORM pg_temp.ok(res LIKE '%-rejected' AND public.mp_generation_digest_excluded(repeat('9a',32))
  AND (SELECT review_notes FROM public.mp_generation_outputs WHERE result_sha=repeat('9a',32)) LIKE '%lineage-excluded%',
  'an output built on an excluded background is itself excluded and registered rejected');
 PERFORM pg_temp.ok(NOT public.mp_generation_digest_excluded(repeat('8',64)),'an output with a clean lineage is not excluded');
 INSERT INTO public.mp_generation_excluded_digests(sha256,reason,evidence_ref) VALUES(repeat('6',64),'historical','synthetic: composition excluded later');
 PERFORM pg_temp.ok(public.mp_generation_digest_excluded(repeat('8',64)),'excluding a composition later excludes every output built on it');

 -- 6. Emergency stop by any authorized role; release stays owner-only.
 INSERT INTO public.mp_generation_reviewers(user_id) VALUES(revw);
 PERFORM pg_temp.act(stranger::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_emergency_stop('unauthorized stop')$q$,'42501','authorized role'),'an unauthorized caller cannot stop generation');
 PERFORM pg_temp.act(revw::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_emergency_stop('reviewer without an active grant')$q$,'42501','authorized role'),
  'a reviewer row without an active reviewer grant cannot stop generation');
 PERFORM set_config('session_replication_role','replica',true);
 INSERT INTO public.mp_reviewer_grants(user_id,granted_by,purpose,scopes,expires_at)
  VALUES(revw,own,'synthetic grant for the stop test',ARRAY['artwork-engineering-certification'],clock_timestamp()+interval '30 days');
 PERFORM set_config('session_replication_role','origin',true);
 stopv:=public.mp_generation_emergency_stop('reviewer saw a cost anomaly');
 PERFORM pg_temp.ok(stopv IS NOT NULL AND (SELECT emergency_stop FROM public.mp_generation_control),'an artwork reviewer can engage the emergency stop');
 PERFORM pg_temp.ok(pg_temp.raises(format($q$SELECT public.mp_generation_emergency_release(%s,'reviewer release attempt')$q$,stopv),'42501','owner'),'a reviewer cannot release the stop');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(public.mp_generation_emergency_stop('owner stop again') IS NOT NULL,'the owner can still stop');
 -- The owner path never reaches the reviewer-grant function (M-NEW-1): it works even when that function is absent.
 ALTER FUNCTION public.mp_reviewer_grant_any_active(uuid) RENAME TO mp_reviewer_grant_any_active_hidden;
 PERFORM pg_temp.ok(public.mp_generation_emergency_stop('owner stop without the grant function') IS NOT NULL,'the owner stop does not depend on the reviewer-grant function');
 ALTER FUNCTION public.mp_reviewer_grant_any_active_hidden(uuid) RENAME TO mp_reviewer_grant_any_active;
 -- 10. No function created or replaced by the hardening inherits PUBLIC or platform default privileges.
 PERFORM pg_temp.ok(NOT EXISTS(
   SELECT 1 FROM (VALUES
    ('public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)','service_role'),
    ('public.mp_generation_lineage_ancestry(text[])','service_role'),
    ('public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text)','authenticated'),
    ('public.mp_generation_record_lineage(text,text)','authenticated'),
    ('public.mp_generation_emergency_stop(text)','authenticated'),
    ('public.mp_generation_require_stopper()',NULL),('public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)',NULL),
    ('public.mp_generation_complete(uuid,uuid,text,integer,text)',NULL),('public.mp_generation_spec_valid(jsonb)',NULL),
    ('public.mp_generation_spec_admissible(jsonb)',NULL),('public.mp_generation_spec_admissible_base(jsonb)',NULL),
    ('public.mp_generation_slot_identity(jsonb)',NULL),('public.mp_generation_digest_excluded(text)',NULL),
    ('public.mp_generation_digest_excluded_direct(text)',NULL),('public.mp_generation_lineage_edges_immutable()',NULL),
    ('public.mp_generation_authorization_window_freeze()',NULL),('public.mp_generation_freeze_long_authorizations()',NULL)) m(fn,allowed)
   CROSS JOIN unnest(ARRAY['anon','authenticated','service_role']) r
   WHERE to_regrole(r) IS NOT NULL AND has_function_privilege(r,m.fn,'EXECUTE')<>(r IS NOT DISTINCT FROM m.allowed)),
  'each hardening function is executable by exactly its intended role and by no other client role');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.oid IN (
    to_regprocedure('public.mp_generation_complete_private(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)'),
    to_regprocedure('public.mp_generation_require_stopper()'),to_regprocedure('public.mp_generation_lineage_ancestry(text[])'),
    to_regprocedure('public.mp_generation_complete_private_base(uuid,uuid,text,integer,text,text,bigint,integer,integer,jsonb)'),
    to_regprocedure('public.mp_generation_slot_identity(jsonb)'),to_regprocedure('public.mp_generation_authorization_window_freeze()'),to_regprocedure('public.mp_generation_freeze_long_authorizations()'))
   AND (p.proacl IS NULL OR EXISTS(SELECT 1 FROM aclexplode(p.proacl) x WHERE x.grantee=0))),'no hardening function carries a PUBLIC grant');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname LIKE 'mp\_generation\_%' AND to_regrole('anon') IS NOT NULL AND has_function_privilege('anon',p.oid,'EXECUTE')),
  'anon cannot execute any mp_generation function');
 -- 4. The wrapper keeps the earlier admission layers.
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM pg_proc WHERE oid=to_regprocedure('public.mp_generation_spec_admissible_base(jsonb)')
   AND prosrc LIKE '%mp_generation_destination_active%'),'the previous admission wrapper chain is retained beneath the policy check');
 -- 8. With every earlier layer satisfied (stubbed here, rolled back), a missing condition fails closed and new is admissible.
 CREATE OR REPLACE FUNCTION public.mp_generation_spec_admissible_base(p_spec jsonb) RETURNS text LANGUAGE sql AS $f$ SELECT 'ok'::text $f$;
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.ispec())='vehicle-condition-required','a spec without a vehicle condition fails closed, because it could be a used vehicle');
 PERFORM pg_temp.ok(public.mp_generation_spec_admissible(pg_temp.ispec('{"vehicleCondition":"new"}'))='ok','a new spec is admissible when every other layer is');
 -- The positive path for a new spec under the hardening: enqueue, lease and dispatch; completion with registered slot lineage is 20_positive_path.sql.
 PERFORM set_config('session_replication_role','replica',true);
 UPDATE public.mp_generation_control SET emergency_stop=false WHERE singleton;
 UPDATE public.mp_generation_budget SET frozen=false,cap_cents=100000;
 PERFORM set_config('session_replication_role','origin',true);
 PERFORM pg_temp.act(own::text);
 DECLARE au uuid; jid uuid; lt uuid; n int:=0; BEGIN
  au:=public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '2 days','positive path');
  -- The single-owner approval policy (20261215225000) activates an authorization only after its approval record; scratch shortcut.
  PERFORM set_config('session_replication_role','replica',true);
  UPDATE public.mp_generation_authorizations SET status='active' WHERE id=au;
  PERFORM set_config('session_replication_role','origin',true);
  SELECT e.job_id INTO jid FROM public.mp_generation_enqueue(au,'key-positive-0001',pg_temp.ispec('{"vehicleCondition":"new"}')) e;
  PERFORM pg_temp.ok(jid IS NOT NULL AND (SELECT state FROM public.mp_generation_jobs WHERE id=jid)='queued','a new-vehicle spec is enqueued under the hardening');
  PERFORM pg_temp.ok((SELECT slot_identity FROM public.mp_generation_jobs WHERE id=jid)=public.mp_generation_slot_identity(pg_temp.ispec()),
   'the enqueued slot identity ignores the vehicle condition');
  sj:=pg_temp.queued('70000000-0000-4000-8000-0000000000a8','stale-positive',clock_timestamp()-interval '31 days');
  PERFORM set_config('session_replication_role','replica',true);
  UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '30 days' WHERE id=jid;
  PERFORM set_config('session_replication_role','origin',true);
  SELECT c.lease_token INTO lt FROM public.mp_generation_claim('w-positive',60) c WHERE c.job_id=jid;
  PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_jobs WHERE id=sj)='cancelled'
   AND lt IS NOT NULL AND (SELECT state FROM public.mp_generation_jobs WHERE id=jid)='leased',
   'one claim cancels the older job behind the frozen long authorization and leases the job behind the fresh active one');
  PERFORM pg_temp.ok(public.mp_generation_mark_dispatched(jid,lt) IS NOT NULL,'the dispatch re-check admits it');
  PERFORM pg_temp.ok((SELECT state FROM public.mp_generation_jobs WHERE id=jid)='dispatched','and it is dispatched');
 END;
END $$;
ROLLBACK;

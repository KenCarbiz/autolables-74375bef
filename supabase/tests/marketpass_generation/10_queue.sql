-- Generation queue assertions. Scratch database only (alg_<pid>).
\set ON_ERROR_STOP 1
SET client_min_messages = notice;
DO $$ BEGIN IF current_database() !~ '^alg_[0-9]+$' THEN RAISE EXCEPTION 'scratch database required'; END IF; END $$;

CREATE FUNCTION pg_temp.ok(c boolean,m text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF c IS TRUE THEN RAISE NOTICE 'ok %',m; ELSE RAISE EXCEPTION 'FAILED %',m; END IF; END $$;
CREATE FUNCTION pg_temp.refuses(q text,pat text,m text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM ~* pat THEN RAISE NOTICE 'ok %',m; RETURN; END IF;
  RAISE EXCEPTION 'FAILED % (wrong error: %)',m,SQLERRM;
 END;
 RAISE EXCEPTION 'FAILED % (no error)',m;
END $$;
-- Fixed identities: owner, requester, worker A/B, reviewer.
CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('d0000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
CREATE FUNCTION pg_temp.h(t text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT encode(sha256(convert_to(t,'UTF8')),'hex') $$;
CREATE FUNCTION pg_temp.enq(stay int,tag text,est bigint) RETURNS uuid LANGUAGE sql AS $$
 SELECT job_id FROM public.mp_gen_enqueue(pg_temp.u(2),pg_temp.u(100),pg_temp.u(101),pg_temp.u(stay),'5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01',
  'mp-ref02-desktop','factory',pg_temp.h('cfg'||tag),NULL,pg_temp.h('bg-new'),'mock-provider',est) $$;

-- 1. shipped locked
SELECT pg_temp.ok((SELECT NOT enabled AND emergency_stop AND per_job_limit_cents=0 AND monthly_limit_cents=0 AND owner_user_id IS NULL FROM mp_gen_control),'ships disabled, stopped, zero limits, no owner');
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,pg_temp.u(900))),'claim returns nothing while locked');
SELECT pg_temp.refuses($q$SELECT mp_gen_set_controls('d0000000-0000-4000-8000-000000000001',true,100,1000)$q$,'owner authorization required','no owner configured: controls refuse everyone');

-- historical digests (synthetic stand-ins for the pinned manifest)
INSERT INTO mp_gen_historical_digest VALUES (pg_temp.h('hist-1')),(pg_temp.h('hist-2'));
UPDATE mp_gen_control SET owner_user_id=pg_temp.u(1);

-- 2. privileges: no direct table access, functions only by role
SELECT pg_temp.ok(NOT has_table_privilege(r,t,'SELECT') AND NOT has_table_privilege(r,t,'INSERT') AND NOT has_table_privilege(r,t,'UPDATE'),'no table privilege '||r||' on '||t)
 FROM unnest(ARRAY['mp_generation_planner','mp_generation_worker','mp_generation_reviewer','mp_generation_owner']) r,
      unnest(ARRAY['mp_gen_control','mp_gen_job','mp_gen_spend','mp_gen_output','mp_gen_audit','mp_gen_owner_authorization','mp_gen_historical_digest']) t;
SELECT pg_temp.ok(NOT has_function_privilege('public','mp_gen_claim(uuid,integer,integer,uuid)','EXECUTE'),'PUBLIC cannot claim');
SELECT pg_temp.ok(NOT has_function_privilege('mp_generation_planner','mp_gen_claim(uuid,integer,integer,uuid)','EXECUTE'),'planner cannot claim');
SELECT pg_temp.ok(NOT has_function_privilege('mp_generation_worker','mp_gen_enqueue(uuid,uuid,uuid,uuid,text,text,text,text,text,text,text,text,text,text,text,bigint)','EXECUTE'),'worker cannot enqueue');
SELECT pg_temp.ok(NOT has_function_privilege('mp_generation_worker','mp_gen_set_controls(uuid,boolean,bigint,bigint)','EXECUTE'),'worker cannot change controls');
SELECT pg_temp.ok(NOT has_function_privilege('mp_generation_reviewer','mp_gen_release_stop(uuid)','EXECUTE'),'reviewer cannot release the stop');
SELECT pg_temp.ok(NOT has_function_privilege('mp_generation_worker','mp_gen_review(uuid,uuid,text)','EXECUTE'),'worker cannot review');
SELECT pg_temp.ok(has_function_privilege('mp_generation_worker','mp_gen_emergency_stop(uuid,text)','EXECUTE') AND has_function_privilege('mp_generation_planner','mp_gen_emergency_stop(uuid,text)','EXECUTE'),'any generation role can engage the stop');
SET ROLE mp_generation_planner;
SELECT pg_temp.refuses($q$SELECT * FROM mp_gen_job$q$,'permission denied','planner cannot read jobs directly');
SELECT pg_temp.refuses($q$SELECT * FROM mp_gen_claim('d0000000-0000-4000-8000-000000000003',1,60,NULL)$q$,'permission denied','planner role refused at claim');
RESET ROLE;

-- 3. enqueue: idempotent, policy-checked, historical-refusing
SELECT pg_temp.ok((SELECT created FROM mp_gen_enqueue(pg_temp.u(2),pg_temp.u(100),pg_temp.u(101),pg_temp.u(200),'5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01','mp-ref02-desktop','factory',pg_temp.h('cfg-a'),NULL,pg_temp.h('bg-new'),'mock-provider',40)),'first enqueue creates');
SELECT pg_temp.ok((SELECT NOT created FROM mp_gen_enqueue(pg_temp.u(2),pg_temp.u(100),pg_temp.u(101),pg_temp.u(200),'5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01','mp-ref02-desktop','factory',pg_temp.h('cfg-a'),NULL,pg_temp.h('bg-new'),'mock-provider',40)),'same requirement does not create a second job');
SELECT pg_temp.ok((SELECT count(*)=1 FROM mp_gen_job WHERE stay_id=pg_temp.u(200)),'one job per requirement');
SELECT pg_temp.ok(pg_temp.enq(200,'-a',40)=(SELECT id FROM mp_gen_job WHERE stay_id=pg_temp.u(200)),'duplicate enqueue returns the existing job id');
SELECT pg_temp.refuses($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01','mp-ref02-desktop','actual-enhanced',NULL,repeat('a',64),NULL,'mock-provider',10)$q$,'source_policy','new vehicle cannot take actual-enhanced');
SELECT pg_temp.refuses($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','used','marketpass','cinematic','MP-01','mp-ref02-desktop','factory',repeat('c',64),NULL,NULL,'mock-provider',10)$q$,'source_policy','used vehicle cannot take factory artwork');
SELECT pg_temp.refuses($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','used','marketpass','cinematic','MP-01','mp-ref02-desktop','representative',NULL,repeat('a',64),NULL,'mock-provider',10)$q$,'source_kind','representative is not a generation source');
SELECT pg_temp.refuses($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','new','customer-room','cinematic','MP-01','mp-ref02-desktop','factory',repeat('c',64),NULL,NULL,'mock-provider',10)$q$,'destination','Customer Room is held from generation');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01','mp-ref02-desktop','factory',%L,NULL,%L,'mock-provider',10)$q$,repeat('c',64),pg_temp.h('hist-1')),'historical','historical background cannot seed a job');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_enqueue('d0000000-0000-4000-8000-000000000002','d0000000-0000-4000-8000-000000000100','d0000000-0000-4000-8000-000000000101','d0000000-0000-4000-8000-000000000201','5N1DL1GS9PC374214','used','marketpass','cinematic','MP-01','mp-ref02-desktop','actual-enhanced',NULL,%L,NULL,'mock-provider',10)$q$,pg_temp.h('hist-2')),'historical','historical image cannot pose as the vehicle photo');

-- 4. owner authorization and controls
SELECT pg_temp.refuses($q$SELECT mp_gen_owner_authorize('d0000000-0000-4000-8000-000000000002',5,500,now()+interval '1 day')$q$,'owner authorization required','non-owner cannot authorize');
SELECT pg_temp.refuses($q$SELECT mp_gen_owner_authorize('d0000000-0000-4000-8000-000000000001',5,500,now()+interval '30 days')$q$,'seven days','authorization window is bounded');
SELECT pg_temp.ok(mp_gen_set_controls(pg_temp.u(1),true,100,200) > 1,'owner enables with limits');
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'enabled but stopped: no claim');
SELECT mp_gen_release_stop(pg_temp.u(1));
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'no owner authorization: no claim');
SELECT pg_temp.refuses($q$SELECT mp_gen_release_stop('d0000000-0000-4000-8000-000000000003')$q$,'owner authorization required','non-owner cannot release the stop');
SELECT mp_gen_owner_authorize(pg_temp.u(1),3,90,now()+interval '1 day');

-- 5. limits: per-job, monthly and authorization
SELECT pg_temp.enq(301,'b',150) IS NOT NULL;  -- over per-job limit (100)
SELECT pg_temp.enq(302,'c',60), pg_temp.enq(303,'d',60);
UPDATE mp_gen_job SET created_at=created_at - interval '1 hour' WHERE stay_id=pg_temp.u(200);
SELECT pg_temp.ok((SELECT array_agg(j) FROM mp_gen_claim(pg_temp.u(3),10,60,pg_temp.u(901)) j) = ARRAY[(SELECT id FROM mp_gen_job WHERE stay_id=pg_temp.u(200))],'claims within authorization cents (40 of 90), stops before exceeding it');
SELECT pg_temp.ok((SELECT status FROM mp_gen_job WHERE stay_id=pg_temp.u(301))='queued' AND EXISTS(SELECT 1 FROM mp_gen_audit WHERE action='limit-per-job'),'over per-job limit stays queued and is audited');
SELECT pg_temp.ok((SELECT count(*) FROM mp_gen_job WHERE status='leased')=1 AND EXISTS(SELECT 1 FROM mp_gen_audit WHERE action='limit-reached'),'second job refused: 40+60 exceeds the 90-cent authorization');
SELECT pg_temp.ok((SELECT sum(reserved_cents)=40 FROM mp_gen_spend WHERE state='reserved'),'reservation recorded');

-- 6. completion: lease, cost, lineage, private path, historical, duplicates
CREATE TEMP TABLE j AS SELECT id,tenant_id FROM mp_gen_job WHERE stay_id=pg_temp.u(200);
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(4),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-new'),'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp'),'lease not held','another worker cannot complete');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,41,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-new'),'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp'),'exceeds reservation','actual cost above the estimate is refused');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('hist-1'),pg_temp.h('bg-new'),'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('hist-1')||'.webp'),'historical','historical output digest refused');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,%L,%L)$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-new'),ARRAY[pg_temp.h('hist-2')],'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp'),'historical','historical derivative in lineage refused');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-other'),'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp'),'does not match','output on a different background refused');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,'{}','public/x.webp')$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-new')),'private tenant path','output must register in private tenant storage');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,40,%L,%L,NULL,ARRAY['nothex'],%L)$q$,pg_temp.u(3),(SELECT id FROM j),pg_temp.h('out-1'),pg_temp.h('bg-new'),'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp'),'invalid digests','malformed lineage refused');
SELECT pg_temp.ok(mp_gen_complete(pg_temp.u(3),(SELECT id FROM j),35,pg_temp.h('out-1'),pg_temp.h('bg-new'),NULL,ARRAY[pg_temp.h('cfg-a')],'mp-private/'||(SELECT tenant_id FROM j)||'/'||pg_temp.h('out-1')||'.webp') IS NOT NULL,'leased worker completes with lineage and private path');
SELECT pg_temp.ok((SELECT status='succeeded' FROM mp_gen_job WHERE id=(SELECT id FROM j)) AND (SELECT state='committed' AND committed_cents=35 FROM mp_gen_spend WHERE job_id=(SELECT id FROM j)),'job succeeded and actual spend committed');
SELECT pg_temp.ok((SELECT review_status='pending' FROM mp_gen_output WHERE job_id=(SELECT id FROM j)),'new output awaits independent review');

-- 7. failure, retry with backoff, dead letter, crash recovery, rollback
SELECT mp_gen_set_controls(pg_temp.u(1),true,100,1000);
SELECT mp_gen_owner_authorize(pg_temp.u(1),20,1000,now()+interval '1 day');
SELECT pg_temp.ok((SELECT count(*)=2 FROM mp_gen_claim(pg_temp.u(3),2,60,pg_temp.u(902))),'batch claim of two');
CREATE TEMP TABLE f AS SELECT id FROM mp_gen_job WHERE stay_id=pg_temp.u(302);
SELECT pg_temp.ok(mp_gen_fail(pg_temp.u(3),(SELECT id FROM f),'provider 503',true)='queued','retryable failure requeues');
SELECT pg_temp.ok((SELECT next_attempt_at>now() AND attempts=1 FROM mp_gen_job WHERE id=(SELECT id FROM f)) AND (SELECT state='released' FROM mp_gen_spend WHERE job_id=(SELECT id FROM f) AND attempt=1),'backoff scheduled and reservation released');
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL) c WHERE c=(SELECT id FROM f)),'job not reclaimed before its backoff');
UPDATE mp_gen_job SET next_attempt_at=now() WHERE id=(SELECT id FROM f);
SELECT pg_temp.ok((SELECT count(*)=1 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL) c WHERE c=(SELECT id FROM f)),'retried after backoff');
SELECT pg_temp.ok(mp_gen_fail(pg_temp.u(3),(SELECT id FROM f),'bad prompt',false)='dead','non-retryable failure is dead-lettered');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_fail(%L,%L,'x',true)$q$,pg_temp.u(3),(SELECT id FROM f)),'lease not held','dead job cannot be failed again');
CREATE TEMP TABLE r AS SELECT id FROM mp_gen_job WHERE stay_id=pg_temp.u(303);
UPDATE mp_gen_job SET lease_expires_at=now()-interval '1 second' WHERE id=(SELECT id FROM r);
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,10,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(3),(SELECT id FROM r),pg_temp.h('late'),pg_temp.h('bg-new'),'mp-private/'||pg_temp.u(100)||'/'||pg_temp.h('late')||'.webp'),'lease not held','expired lease cannot complete');
SELECT pg_temp.ok(mp_gen_recover(pg_temp.u(1))>=1,'recovery reclaims expired leases');
SELECT pg_temp.ok((SELECT status='queued' AND lease_owner IS NULL FROM mp_gen_job WHERE id=(SELECT id FROM r)) AND NOT EXISTS(SELECT 1 FROM mp_gen_spend WHERE job_id=(SELECT id FROM r) AND state='reserved'),'recovered job is queued with no reservation');
BEGIN;
SELECT count(*) FROM mp_gen_claim(pg_temp.u(3),10,60,NULL);
ROLLBACK;
SELECT pg_temp.ok((SELECT status='queued' FROM mp_gen_job WHERE id=(SELECT id FROM r)) AND (SELECT count(*) FROM mp_gen_spend WHERE job_id=(SELECT id FROM r))=1,'rolled-back claim leaves the job queued and adds no reservation');

-- 8. emergency stop
SET ROLE mp_generation_worker;
SELECT mp_gen_emergency_stop('d0000000-0000-4000-8000-000000000003','smoke test');
RESET ROLE;
SELECT pg_temp.ok((SELECT emergency_stop FROM mp_gen_control) AND (SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'worker engaged the stop; nothing claims');
SELECT mp_gen_release_stop(pg_temp.u(1));

-- 9. revoked or expired authorization stops claims
SELECT mp_gen_owner_revoke(pg_temp.u(1),id) FROM mp_gen_owner_authorization WHERE revoked_at IS NULL;
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'revoked authorization: no claim');
INSERT INTO mp_gen_owner_authorization(authorized_by,max_jobs,max_cents,expires_at) VALUES (pg_temp.u(1),5,500,now()-interval '1 minute');
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'expired authorization: no claim');
INSERT INTO mp_gen_owner_authorization(authorized_by,max_jobs,max_cents,expires_at) VALUES (pg_temp.u(9),5,500,now()+interval '1 day');
SELECT pg_temp.ok((SELECT count(*)=0 FROM mp_gen_claim(pg_temp.u(3),10,60,NULL)),'authorization from anyone but the owner: no claim');

-- 10. independent review, replacement, retirement
CREATE TEMP TABLE o AS SELECT id FROM mp_gen_output WHERE job_id=(SELECT id FROM j);
SELECT pg_temp.refuses(format($q$SELECT mp_gen_review(%L,%L,'approved')$q$,pg_temp.u(2),(SELECT id FROM o)),'independent','requester cannot review');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_review(%L,%L,'approved')$q$,pg_temp.u(3),(SELECT id FROM o)),'independent','generating worker cannot review');
SELECT mp_gen_review(pg_temp.u(5),(SELECT id FROM o),'approved');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_review(%L,%L,'rejected')$q$,pg_temp.u(6),(SELECT id FROM o)),'nothing to review','a decided review cannot be changed');
-- a second generation for the same slot (new configuration evidence) to replace the first
SELECT mp_gen_owner_authorize(pg_temp.u(1),5,500,now()+interval '1 day');
SELECT job_id FROM mp_gen_enqueue(pg_temp.u(2),pg_temp.u(100),pg_temp.u(101),pg_temp.u(200),'5N1DL1GS9PC374214','new','marketpass','cinematic','MP-01','mp-ref02-desktop','factory',pg_temp.h('cfg-a2'),NULL,pg_temp.h('bg-new'),'mock-provider',40);
CREATE TEMP TABLE j2 AS SELECT id FROM mp_gen_job WHERE configuration_sha=pg_temp.h('cfg-a2');
UPDATE mp_gen_job SET created_at=created_at-interval '2 hours' WHERE id=(SELECT id FROM j2);
SELECT pg_temp.ok((SELECT count(*)>=1 FROM mp_gen_claim(pg_temp.u(3),1,60,NULL) c WHERE c=(SELECT id FROM j2)),'replacement job claimed');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_complete(%L,%L,30,%L,%L,NULL,'{}',%L)$q$,pg_temp.u(3),(SELECT id FROM j2),pg_temp.h('out-1'),pg_temp.h('bg-new'),'mp-private/'||pg_temp.u(100)||'/'||pg_temp.h('out-1')||'.webp'),'duplicate|unique','an existing output digest cannot be registered again');
CREATE TEMP TABLE o2 AS SELECT mp_gen_complete(pg_temp.u(3),(SELECT id FROM j2),30,pg_temp.h('out-2'),pg_temp.h('bg-new'),NULL,'{}','mp-private/'||pg_temp.u(100)||'/'||pg_temp.h('out-2')||'.webp') AS id;
SELECT pg_temp.refuses(format($q$SELECT mp_gen_replace(%L,%L,%L)$q$,pg_temp.u(1),(SELECT id FROM o),(SELECT id FROM o2)),'not permitted','unreviewed output cannot replace');
SELECT mp_gen_review(pg_temp.u(5),(SELECT id FROM o2),'approved');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_replace(%L,%L,%L)$q$,pg_temp.u(2),(SELECT id FROM o),(SELECT id FROM o2)),'owner authorization required','non-owner cannot replace');
SELECT mp_gen_replace(pg_temp.u(1),(SELECT id FROM o),(SELECT id FROM o2));
SELECT pg_temp.ok((SELECT retired_at IS NOT NULL AND replaced_by=(SELECT id FROM o2) FROM mp_gen_output WHERE id=(SELECT id FROM o)),'old output retired and linked to its replacement');
SELECT mp_gen_retire(pg_temp.u(1),(SELECT id FROM o2),'configuration changed');
SELECT pg_temp.refuses(format($q$SELECT mp_gen_retire(%L,%L,'again')$q$,pg_temp.u(1),(SELECT id FROM o2)),'not active','retired output cannot be retired twice');

-- 11. cancellation
SELECT pg_temp.enq(400,'cancel',10);
SELECT mp_gen_cancel(pg_temp.u(1),pg_temp.enq(400,'cancel',10));
SELECT pg_temp.ok((SELECT status='cancelled' FROM mp_gen_job WHERE stay_id=pg_temp.u(400)),'owner cancels a queued job');

-- 12. immutable, hash-chained audit
SELECT pg_temp.ok(mp_gen_audit_verify(),'audit chain verifies');
SELECT pg_temp.ok((SELECT count(*)>=15 FROM mp_gen_audit),'every action audited');
SELECT pg_temp.refuses($q$UPDATE mp_gen_audit SET action='x' WHERE seq=1$q$,'append-only','audit rows cannot be updated');
SELECT pg_temp.refuses($q$DELETE FROM mp_gen_audit WHERE seq=1$q$,'append-only','audit rows cannot be deleted');
SELECT pg_temp.refuses($q$TRUNCATE mp_gen_audit$q$,'append-only','audit cannot be truncated');
ALTER TABLE mp_gen_audit DISABLE TRIGGER mp_gen_audit_no_change;
UPDATE mp_gen_audit SET detail='{"tampered":true}' WHERE seq=2;
ALTER TABLE mp_gen_audit ENABLE TRIGGER mp_gen_audit_no_change;
SELECT pg_temp.ok(NOT mp_gen_audit_verify(),'tampering with a row breaks the chain even with the trigger bypassed');

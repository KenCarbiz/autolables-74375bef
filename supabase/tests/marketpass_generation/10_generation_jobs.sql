-- Generation job infrastructure (20261214100000). Scratch database only. The
-- provider is never called here; mode 'mock' is set by the database owner only.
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
CREATE FUNCTION pg_temp.spec(p_oem text,p_dest text,p_profile text,p_w int,p_h int,p_code text DEFAULT 'code-a') RETURNS jsonb LANGUAGE sql AS $$
 SELECT jsonb_build_object('oem',p_oem,'destination',p_dest,'backgroundVersion',CASE p_dest WHEN 'inventory' THEN 'angled' ELSE 'cinematic' END,
  'compositionCode',CASE p_dest WHEN 'inventory' THEN CASE p_code WHEN 'code-a' THEN 'RI-03' WHEN 'code-b' THEN 'RI-04' ELSE p_code END
   ELSE CASE p_code WHEN 'code-a' THEN 'MP-01' WHEN 'code-b' THEN 'MP-02' ELSE p_code END END,'deviceProfile',p_profile,'width',p_w,'height',p_h,'configurationSha',repeat('c',64),'manifestRevision','2026-12-11-r2') $$;
BEGIN;
DO $$
DECLARE own uuid:='70000000-0000-4000-8000-000000000001'; other uuid:='70000000-0000-4000-8000-000000000002';
 a uuid; a2 uuid; r record; r2 record; c record; c2 record; k text; n bigint; per date:=date_trunc('month',clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 -- 1. Disabled is the shipped state and refuses every mutating entry point.
 PERFORM pg_temp.ok((SELECT mode FROM public.mp_generation_control)='disabled','the build ships with generation disabled');
 INSERT INTO public.mp_generation_owners(user_id) VALUES(own);
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '1 day','owner test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_enqueue(gen_random_uuid(),'key-00000001','{}'::jsonb)$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT * FROM public.mp_generation_claim('w1',30)$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_mark_dispatched(gen_random_uuid(),gen_random_uuid())$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_complete(gen_random_uuid(),gen_random_uuid(),repeat('a',64),1,'r')$q$,'42501','disabled'),
  'while disabled, authorize, enqueue, claim, dispatch and complete all refuse');
 PERFORM pg_temp.ok(pg_temp.raises($q$UPDATE public.mp_generation_control SET mode='live'$q$,'23514'),'there is no live mode: the table refuses it');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_generation_jobs) AND NOT EXISTS(SELECT 1 FROM public.mp_generation_events),'nothing was queued or audited while disabled');

 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_revoke(gen_random_uuid(),1,'disabled test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_cancel(gen_random_uuid(),'disabled test')$q$,'42501','disabled')
  AND pg_temp.raises($q$SELECT public.mp_generation_fail(gen_random_uuid(),gen_random_uuid(),'disabled test',true)$q$,'42501','disabled'),
  'disabled mode refuses revoke, cancel and fail as well as dispatch');

 -- Scratch certification only: the database owner switches to the mock mode.
 UPDATE public.mp_generation_control SET mode='mock';
 INSERT INTO public.mp_generation_price_book(provider,model,revision,unit_cents,unit_pixels,active) VALUES('mock','mock-1','p1',4,4194304,true);
 INSERT INTO public.mp_generation_budget(period_start,cap_cents) VALUES(per,40);

 -- 2. Owner authorization.
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '1 day','owner test')$q$,'42501','owner'),'a non-owner cannot authorize generation');
 PERFORM pg_temp.act(NULL);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '1 day','owner test')$q$,'42501','owner'),'an anonymous caller cannot authorize generation');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,50,100,clock_timestamp()+interval '31 days','owner test')$q$,'22023','30 days')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['infiniti'],5,501,100,clock_timestamp()+interval '1 day','owner test')$q$,'22023','platform cap')
  AND pg_temp.raises($q$SELECT public.mp_generation_authorize(ARRAY['toyota'],5,50,100,clock_timestamp()+interval '1 day','owner test')$q$,'23514'),
  'authorizations are bounded: 30 days, the platform per-job cap and the four OEMs');
 a:=public.mp_generation_authorize(ARRAY['infiniti','nissan'],3,10,24,clock_timestamp()+interval '1 day','synthetic certification');

 -- 3. Cost estimation is reproducible from the active price book.
 SELECT * INTO c FROM public.mp_generation_estimate(pg_temp.spec('infiniti','marketpass','mp-ref02-ultrawide',3440,1440));
 SELECT * INTO c2 FROM public.mp_generation_estimate(pg_temp.spec('infiniti','inventory','inventory-oem-classic-3x2',1920,1280));
 PERFORM pg_temp.ok(c.units=2 AND c.estimate_cents=8 AND c2.units=1 AND c2.estimate_cents=4 AND c.provider='mock','estimate: 3440x1440 is 2 units (8 cents), 1920x1280 is 1 unit (4 cents)');

 -- 4. Spec validation: Customer Room and malformed specs never queue.
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-cr-000001',jsonb_set(pg_temp.spec('infiniti','marketpass','mp-ref02-desktop',1920,1080),'{destination}','"customer-room"')),'22023','invalid')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-cr-000002',pg_temp.spec('infiniti','marketpass','cr-desktop',1536,382)),'22023','invalid')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-x-0000003',pg_temp.spec('infiniti','inventory','mp-ref02-desktop',1920,1080)),'22023','invalid')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-x-0000004',pg_temp.spec('infiniti','marketpass','mp-ref02-desktop',1920,1080)||'{"legacyArtwork":true}'),'22023','invalid'),
  'Customer Room, cross-destination profiles and extra fields are refused');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-h-0000005',pg_temp.spec('hyundai','marketpass','mp-ref02-desktop',1920,1080)),'42501','OEM'),'an OEM outside the authorization is refused');

 -- 5. Durable queue, idempotency and duplicate prevention.
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-aaaa-0001',pg_temp.spec('infiniti','marketpass','mp-ref02-ultrawide',3440,1440));
 PERFORM pg_temp.ok(r.outcome='queued' AND r.estimate_cents=8,'a job is queued with its estimate reserved');
 SELECT * INTO r2 FROM public.mp_generation_enqueue(a,'key-aaaa-0001',pg_temp.spec('infiniti','marketpass','mp-ref02-ultrawide',3440,1440));
 PERFORM pg_temp.ok(r2.outcome='replayed' AND r2.job_id=r.job_id,'the same idempotency key replays the same job');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-aaaa-0001',pg_temp.spec('infiniti','marketpass','mp-ref02-desktop',1920,1080)),'23505','different spec'),'a reused key with a different spec is refused');
 SELECT * INTO r2 FROM public.mp_generation_enqueue(a,'key-bbbb-0002',pg_temp.spec('infiniti','marketpass','mp-ref02-ultrawide',3440,1440));
 PERFORM pg_temp.ok(r2.outcome='duplicate' AND r2.job_id=r.job_id,'the same slot under a new key is a duplicate, not a second job');
 PERFORM pg_temp.ok((SELECT used_jobs=1 AND reserved_cents=8 FROM public.mp_generation_authorizations WHERE id=a)
  AND (SELECT reserved_cents=8 FROM public.mp_generation_budget WHERE period_start=per),'replays and duplicates reserve nothing more');

 -- 6. Spending limits.
 PERFORM public.mp_generation_enqueue(a,'key-cccc-0003',pg_temp.spec('nissan','inventory','inventory-oem-classic-3x2',1920,1280));
 PERFORM public.mp_generation_enqueue(a,'key-dddd-0004',pg_temp.spec('nissan','inventory','inventory-oem-classic-4x3',1920,1440));
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a,'key-eeee-0005',pg_temp.spec('nissan','inventory','inventory-oem-classic-3x2',1920,1280,'code-b')),'54000','limit'),'the authorization job count is enforced');
 a2:=public.mp_generation_authorize(ARRAY['infiniti'],10,4,100,clock_timestamp()+interval '1 day','per-job cap test');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a2,'key-ffff-0006',pg_temp.spec('infiniti','marketpass','mp-ref02-hidpi-x',2560,1440)),'22023')
  AND pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a2,'key-ffff-0007',pg_temp.spec('infiniti','marketpass','mp-ref02-ultrawide',3440,1440,'code-b')),'54000','per-job'),'an estimate above the per-job limit is refused');
 UPDATE public.mp_generation_budget SET cap_cents=20 WHERE period_start=per;
 PERFORM public.mp_generation_enqueue(a2,'key-gggg-0008',pg_temp.spec('infiniti','marketpass','mp-ref02-desktop',1920,1080));
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a2,'key-hhhh-0009',pg_temp.spec('infiniti','marketpass','mp-ref02-tablet',1600,1200)),'54000','monthly'),'the monthly platform budget is enforced');
 UPDATE public.mp_generation_budget SET cap_cents=40 WHERE period_start=per;

 -- 7. Lease, write-ahead dispatch and completion.
 SELECT * INTO c FROM public.mp_generation_claim('worker-1',60);
 PERFORM pg_temp.ok(c.job_id=r.job_id AND c.attempt=1 AND NOT c.reconcile AND c.dispatch_key IS NULL,'the oldest ready job is leased');
 PERFORM pg_temp.ok(public.mp_generation_mark_dispatched(c.job_id,gen_random_uuid()) IS NULL,'a foreign lease token cannot dispatch');
 k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(k='mpg:'||c.job_id::text,'the dispatch key is written before any provider call');
 PERFORM pg_temp.ok(public.mp_generation_complete(c.job_id,c.lease_token,repeat('d',64),7,'mock-receipt-1')='succeeded','completion settles the actual cost');
 PERFORM pg_temp.ok((SELECT reserved_cents=0 AND actual_cents=7 FROM public.mp_generation_jobs WHERE id=c.job_id)
  AND (SELECT settled_cents=7 FROM public.mp_generation_authorizations WHERE id=a),'the reservation is released and the actual settled');
 PERFORM pg_temp.ok(public.mp_generation_complete(c.job_id,c.lease_token,repeat('d',64),7,'mock-receipt-1') IS NULL,'a second completion is ignored');

 -- 8. Retry with backoff, then exhaustion.
 SELECT * INTO c FROM public.mp_generation_claim('worker-1',60);
 PERFORM pg_temp.ok(public.mp_generation_fail(c.job_id,c.lease_token,'transient 503',true)='queued','a retryable failure re-queues');
 PERFORM pg_temp.ok((SELECT next_attempt_at>clock_timestamp() FROM public.mp_generation_jobs WHERE id=c.job_id),'the retry waits for backoff');
 SELECT * INTO c2 FROM public.mp_generation_claim('worker-1',60);
 PERFORM pg_temp.ok(c2.job_id IS DISTINCT FROM c.job_id,'a backing-off job is not leased early');
 PERFORM public.mp_generation_fail(c2.job_id,c2.lease_token,'transient',true);
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=c.job_id;
 SELECT * INTO c2 FROM public.mp_generation_claim('worker-1',60);
 PERFORM pg_temp.ok(c2.job_id=c.job_id AND c2.attempt=2,'after backoff the job is leased again with the next attempt');
 PERFORM public.mp_generation_fail(c2.job_id,c2.lease_token,'transient',true);
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE id=c.job_id;
 SELECT * INTO c2 FROM public.mp_generation_claim('worker-1',60);
 PERFORM pg_temp.ok(public.mp_generation_fail(c2.job_id,c2.lease_token,'transient',true)='failed','the last attempt fails terminally');
 PERFORM pg_temp.ok((SELECT state='failed' AND reserved_cents=0 FROM public.mp_generation_jobs WHERE id=c.job_id),'a failed job holds no reservation');

 -- 9. Crash recovery: an expired dispatched lease is reconciled, never re-dispatched blind.
 UPDATE public.mp_generation_jobs SET next_attempt_at=clock_timestamp()-interval '1 second' WHERE state='queued';
 SELECT * INTO c FROM public.mp_generation_claim('worker-1',60);
 k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 UPDATE public.mp_generation_jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=c.job_id;
 SELECT * INTO c2 FROM public.mp_generation_claim('worker-2',60);
 PERFORM pg_temp.ok(c2.job_id=c.job_id AND c2.reconcile AND c2.dispatch_key=k AND c2.attempt=c.attempt,'an expired dispatch is handed back for reconciliation with the same key and attempt');
 PERFORM pg_temp.ok(public.mp_generation_complete(c.job_id,c.lease_token,repeat('e',64),4,'late') IS NULL,'the crashed worker''s lease can no longer complete');

 -- 10. Overage freezes the authorization and the budget.
 PERFORM pg_temp.ok(public.mp_generation_complete(c2.job_id,c2.lease_token,repeat('e',64),30,'mock-receipt-over')='succeeded-overage-frozen','an actual above the reservation is recorded as overage');
 PERFORM pg_temp.ok((SELECT status='frozen' FROM public.mp_generation_authorizations WHERE id=(SELECT authorization_id FROM public.mp_generation_jobs WHERE id=c2.job_id))
  AND (SELECT frozen FROM public.mp_generation_budget WHERE period_start=per),'overage freezes the authorization and the monthly budget');
 a2:=public.mp_generation_authorize(ARRAY['infiniti'],5,10,100,clock_timestamp()+interval '1 day','frozen budget test');
 PERFORM pg_temp.ok(pg_temp.raises(format('SELECT * FROM public.mp_generation_enqueue(%L,%L,%L)',a2,'key-iiii-0010',pg_temp.spec('infiniti','marketpass','mp-ref02-mobile',1280,960)),'54000','monthly'),'a frozen budget refuses new jobs');

 -- 11. Revocation cancels queued work and stops leased work at dispatch.
 UPDATE public.mp_generation_budget SET frozen=false,cap_cents=1000 WHERE period_start=per;
 a:=public.mp_generation_authorize(ARRAY['volkswagen'],5,10,100,clock_timestamp()+interval '1 day','revocation test');
 PERFORM public.mp_generation_enqueue(a,'key-jjjj-0011',pg_temp.spec('volkswagen','inventory','inventory-oem-classic-3x2',1920,1280));
 PERFORM public.mp_generation_enqueue(a,'key-kkkk-0012',pg_temp.spec('volkswagen','inventory','inventory-oem-classic-4x3',1920,1440));
 -- Drain older unrelated work so the next lease is this authorization's job.
 LOOP
  SELECT * INTO c FROM public.mp_generation_claim('worker-1',60);
  EXIT WHEN c.job_id IS NULL OR (SELECT authorization_id FROM public.mp_generation_jobs WHERE id=c.job_id)=a;
  PERFORM public.mp_generation_fail(c.job_id,c.lease_token,'drained by test',false);
 END LOOP;
 PERFORM pg_temp.ok(c.job_id IS NOT NULL,'fixture: a job of the authorization is leased');
 PERFORM pg_temp.ok(public.mp_generation_revoke(a,1,'owner stop')=2,'the owner revokes the authorization');
 k:=public.mp_generation_mark_dispatched(c.job_id,c.lease_token);
 PERFORM pg_temp.ok(k IS NULL AND (SELECT state='cancelled' AND dispatch_key IS NULL FROM public.mp_generation_jobs WHERE id=c.job_id),'a leased job of a revoked authorization is cancelled at dispatch');
 PERFORM pg_temp.ok((SELECT bool_and(state='cancelled' AND reserved_cents=0) FROM public.mp_generation_jobs WHERE authorization_id=a)
  AND (SELECT reserved_cents=0 FROM public.mp_generation_authorizations WHERE id=a),'revocation releases every reservation');

 -- Verify authorization ownership even when both users are generation owners.
 INSERT INTO public.mp_generation_owners(user_id) VALUES(other);
 a:=public.mp_generation_authorize(ARRAY['hyundai'],5,10,100,clock_timestamp()+interval '1 day','owner scope test');
 SELECT * INTO r FROM public.mp_generation_enqueue(a,'key-owner-scope-1',pg_temp.spec('hyundai','inventory','inventory-oem-signature-3x2',1920,1280));
 PERFORM pg_temp.act(other::text);
 PERFORM pg_temp.ok(public.mp_generation_revoke(a,1,'foreign owner') IS NULL
  AND public.mp_generation_cancel(r.job_id,'foreign owner') IS FALSE,
  'a second authorized owner cannot revoke or cancel another owner work');
 PERFORM pg_temp.act(own::text);
 PERFORM pg_temp.ok(public.mp_generation_cancel(r.job_id,'own job') IS TRUE,'the owning administrator can cancel their queued job in mock mode');
 PERFORM pg_temp.ok(public.mp_generation_revoke(a,1,'own authorization')=2,'the owning administrator can revoke their authorization in mock mode');

 -- 12. Immutable, hash-chained audit history.
 SELECT count(*) INTO n FROM public.mp_generation_events;
 PERFORM pg_temp.ok(n>20 AND public.mp_generation_audit_verify(),'the audit chain verifies over '||n||' events');
 PERFORM pg_temp.ok(pg_temp.raises('UPDATE public.mp_generation_events SET actor=''x'' WHERE seq=1','42501','append-only')
  AND pg_temp.raises('DELETE FROM public.mp_generation_events WHERE seq=1','42501','append-only')
  AND pg_temp.raises('TRUNCATE public.mp_generation_events','42501','append-only'),'audit rows cannot be updated, deleted or truncated');
 ALTER TABLE public.mp_generation_events DISABLE TRIGGER mp_generation_events_immutable;
 UPDATE public.mp_generation_events SET payload=payload||'{"tampered":true}' WHERE seq=2;
 PERFORM pg_temp.ok(NOT public.mp_generation_audit_verify(),'tampering that bypasses the trigger is detected by the chain');
 ALTER TABLE public.mp_generation_events ENABLE TRIGGER mp_generation_events_immutable;
END $$;
ROLLBACK;

-- 13. Privileges (no state change).
DO $$ BEGIN
 PERFORM pg_temp.ok(NOT has_table_privilege('authenticated','public.mp_generation_jobs','SELECT') AND NOT has_table_privilege('service_role','public.mp_generation_events','INSERT')
  AND NOT has_table_privilege('anon','public.mp_generation_authorizations','SELECT') AND NOT has_table_privilege('service_role','public.mp_generation_control','UPDATE')
  AND NOT has_table_privilege('sandbox_exec','public.mp_generation_jobs','SELECT') AND NOT has_table_privilege('sandbox_exec','public.mp_generation_control','INSERT'),
  'no API role or sandbox role touches a generation table directly');
 PERFORM pg_temp.ok(NOT has_function_privilege('authenticated','public.mp_generation_claim(text,integer)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_enqueue(uuid,text,jsonb)','EXECUTE')
  AND NOT has_function_privilege('service_role','public.mp_generation_authorize(text[],integer,integer,bigint,timestamptz,text)','EXECUTE')
  AND NOT has_function_privilege('anon','public.mp_generation_enqueue(uuid,text,jsonb)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_generation_audit(uuid,uuid,text,text,jsonb)','EXECUTE')
  AND has_function_privilege('service_role','public.mp_generation_claim(text,integer)','EXECUTE'),
  'owners command, the server works the queue, nobody writes audit directly');
 PERFORM pg_temp.ok((SELECT mode FROM public.mp_generation_control)='disabled','the database is back to disabled after the suite');
END $$;

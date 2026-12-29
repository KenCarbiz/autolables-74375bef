\set ON_ERROR_STOP 1
BEGIN;
SELECT pg_temp.nightly_ok(current_database()='autospy_test','synthetic scratch database');
SELECT pg_temp.nightly_ok((SELECT count(*)=0 FROM cron.job),'apply and replay created no cron jobs');
SELECT pg_temp.nightly_ok((SELECT count(*)=0 FROM net.synthetic_requests),'apply and replay queued no requests');
SELECT pg_temp.nightly_ok((SELECT count(*)=0 FROM public.autospy_v2_nightly_plan_candidate),'apply seeded no pilot plan');
SELECT pg_temp.nightly_ok(NOT EXISTS(
 SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace,
  unnest(ARRAY['anon','authenticated','service_role']) r
 WHERE n.nspname='public' AND (p.proname LIKE 'autospy_v2_nightly_%_candidate'
  OR p.proname IN ('autospy_v2_begin_dispatch_candidate','autospy_v2_dispatch_current_candidate'))
 AND has_function_privilege(r,p.oid,'EXECUTE')),'all controls and dispatch RPCs have no app grants');
SELECT pg_temp.nightly_ok(NOT has_table_privilege('service_role','public.autospy_v2_nightly_dispatch_candidate','SELECT'),
 'service role cannot read owner receipt ledger');
SELECT pg_temp.nightly_setup();
DO $$
DECLARE p uuid; w uuid; d uuid; old_d uuid; repeated_d uuid; began boolean; st jsonb; before_count bigint; fp text; i integer; gate text;
 a uuid:='73000000-0000-4000-8000-000000000001';
BEGIN
 p:=pg_temp.nightly_plan(1);
 SELECT watchlist_id INTO w FROM public.autospy_v2_nightly_plan_candidate WHERE id=p;
 PERFORM pg_temp.nightly_ok((SELECT NOT enabled FROM public.autospy_v2_nightly_plan_candidate WHERE id=p)
  AND (SELECT count(*)=0 FROM cron.job),'planning remains inert');
 PERFORM pg_temp.nightly_rejects(format('UPDATE public.autospy_v2_nightly_plan_candidate SET contract_ref=%L WHERE id=%L::uuid','changed',p),
  'nightly_plan_immutable');
 PERFORM pg_temp.nightly_rejects(format('DELETE FROM public.autospy_v2_nightly_plan_candidate WHERE id=%L::uuid',p),
  'nightly_plan_immutable');
 PERFORM pg_temp.nightly_rejects('UPDATE public.autospy_v2_nightly_audit_candidate SET reason=''rewritten''','nightly_audit_immutable');
 PERFORM pg_temp.nightly_rejects('DELETE FROM public.autospy_v2_nightly_audit_candidate','nightly_audit_immutable');
 PERFORM pg_temp.nightly_rejects('TRUNCATE public.autospy_v2_nightly_audit_candidate','nightly_audit_immutable');
 PERFORM pg_temp.nightly_rejects(format('SELECT public.autospy_v2_nightly_enable_candidate(%L::uuid,NULL,%L,%L)',p,'reason','ref'),
  'nightly_actor_and_reason_required');
 PERFORM set_config('cron.timezone','America/New_York',true);
 PERFORM pg_temp.nightly_rejects(format('SELECT pg_temp.nightly_enable(%L::uuid)',p),'nightly_cron_timezone_must_be_utc');
 PERFORM set_config('cron.timezone','UTC',true);
 PERFORM pg_temp.nightly_enable(p);
 PERFORM pg_temp.nightly_ok((SELECT count(*)=2 FROM cron.job),'explicit enable creates dispatch and read-only reconciler jobs');
 PERFORM pg_temp.nightly_ok((SELECT bool_and(command NOT LIKE '%Bearer%' AND command NOT LIKE '%SYNTHETIC_BEARER%' AND command NOT LIKE '%http%') FROM cron.job),
  'cron commands contain no credentials or HTTP parameters');
 PERFORM pg_temp.nightly_ok(EXISTS(SELECT 1 FROM cron.job WHERE schedule='15 8 * * *'),'daily schedule is explicit UTC hour and minute');
 UPDATE vault.decrypted_secrets SET decrypted_secret='SYNTHETIC_ROTATED_BEARER_NOT_A_REAL_KEY' WHERE name='service_role_key';
 d:=public.autospy_v2_nightly_dispatch_candidate(p);
 PERFORM pg_temp.nightly_ok((SELECT state='queued' AND request_id IS NOT NULL FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),
  'queue receipt is durable and does not claim collection success');
 PERFORM pg_temp.nightly_ok((SELECT url='https://onnbmmdbrsgytfozfozn.supabase.co/functions/v1/autospy-jobs/collect-v2'
  AND body=jsonb_build_object('op','scheduled_v2_collection','watchlistId',w,'dispatchId',d)
  AND authorization_hash=md5('Bearer SYNTHETIC_ROTATED_BEARER_NOT_A_REAL_KEY') FROM net.synthetic_requests LIMIT 1),
  'exact endpoint/body and current Vault secret are used at dispatch time');
 before_count:=(SELECT count(*) FROM net.synthetic_requests);
 -- Complete the volatile call before reading its effects. A SQL initplan may
 -- otherwise read the request count before evaluating the dispatch expression.
 repeated_d:=public.autospy_v2_nightly_dispatch_candidate(p);
 PERFORM pg_temp.nightly_ok(repeated_d=d AND (SELECT count(*) FROM net.synthetic_requests)=before_count,
  'same UTC day never queues a blind retry');
 began:=public.autospy_v2_begin_dispatch_candidate(d,gen_random_uuid(),'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began AND (SELECT state='queued' FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),'wrong-watchlist begin preserves the queued receipt');
 began:=public.autospy_v2_begin_dispatch_candidate(d,w,'wrong-contract');
 PERFORM pg_temp.nightly_ok(NOT began AND (SELECT state='queued' FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),'wrong-contract begin preserves the queued receipt');
 began:=public.autospy_v2_begin_dispatch_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(began AND (SELECT state='started' FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d),'one queued receipt may start');
 began:=public.autospy_v2_begin_dispatch_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began,'begin replay is rejected');
 PERFORM pg_temp.nightly_ok(public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'started current receipt authorizes a page check');
 fp:=public.autospy_v2_nightly_scope_candidate(w,'SYNTHETIC_NIGHTLY_CONTRACT')->>'fingerprint';
 UPDATE public.autospy_watchlist_members SET state='active',baseline_at=clock_timestamp(),changed_at=clock_timestamp() WHERE watchlist_id=w;
 PERFORM pg_temp.nightly_ok(public.autospy_v2_nightly_scope_candidate(w,'SYNTHETIC_NIGHTLY_CONTRACT')->>'fingerprint'=fp
  AND public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'pending-to-active baseline preserves approved scheduling scope');
 PERFORM set_config('TimeZone','Pacific/Honolulu',true);
 PERFORM pg_temp.nightly_ok(public.autospy_v2_nightly_scope_candidate(w,'SYNTHETIC_NIGHTLY_CONTRACT')->>'fingerprint'=fp,
  'fingerprint is independent of caller timezone');
 PERFORM set_config('TimeZone','UTC',true);
 UPDATE public.autospy_v2_budget SET reserved_microusd=limit_microusd WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
 PERFORM pg_temp.nightly_ok(public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),
  'already reserved last page does not require a second page of headroom');
 UPDATE public.autospy_v2_budget SET enabled=false WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
 PERFORM pg_temp.nightly_ok(NOT public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'budget disable suppresses later provider pages');
 UPDATE public.autospy_v2_budget SET enabled=true,reserved_microusd=0 WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
 UPDATE public.autospy_watchlists SET version=version+1 WHERE id=w;
 PERFORM pg_temp.nightly_ok(NOT public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'owner watchlist reconfiguration suppresses later pages');
 UPDATE public.autospy_watchlists SET version=version-1 WHERE id=w;
 PERFORM pg_temp.nightly_stop(p);
 PERFORM pg_temp.nightly_ok((SELECT count(*)=0 FROM cron.job)
  AND NOT public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'stop removes both jobs and revokes started receipts');
 PERFORM pg_temp.nightly_enable(p);
 PERFORM pg_temp.nightly_ok(NOT public.autospy_v2_dispatch_current_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT'),'reenable cannot resurrect an earlier started generation');
 st:=public.autospy_v2_nightly_status_candidate(p,a,'SYNTHETIC status review');
 PERFORM pg_temp.nightly_ok(st->>'timezone'='UTC' AND st->>'providerExpenseReconciled'='false'
  AND st::text NOT LIKE '%SYNTHETIC_ROTATED_BEARER%','status exposes bounded receipts without bearer or paid-cost claims');
 PERFORM pg_temp.nightly_stop(p);

 p:=pg_temp.nightly_plan(2); SELECT watchlist_id INTO w FROM public.autospy_v2_nightly_plan_candidate WHERE id=p;
 PERFORM pg_temp.nightly_enable(p); old_d:=public.autospy_v2_nightly_dispatch_candidate(p); PERFORM pg_temp.nightly_stop(p);
 began:=public.autospy_v2_begin_dispatch_candidate(old_d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began,'stopped queued plan cannot begin');
 PERFORM pg_temp.nightly_enable(p);
 began:=public.autospy_v2_begin_dispatch_candidate(old_d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began,'reenable cannot resurrect an earlier queued generation');
 before_count:=(SELECT count(*) FROM net.synthetic_requests);
 repeated_d:=public.autospy_v2_nightly_dispatch_candidate(p);
 PERFORM pg_temp.nightly_ok(repeated_d=old_d AND (SELECT count(*) FROM net.synthetic_requests)=before_count,'reenable cannot retry the consumed UTC day');
 PERFORM pg_temp.nightly_stop(p);

 p:=pg_temp.nightly_plan(3); SELECT watchlist_id INTO w FROM public.autospy_v2_nightly_plan_candidate WHERE id=p;
 PERFORM pg_temp.nightly_enable(p); d:=public.autospy_v2_nightly_dispatch_candidate(p);
 UPDATE public.autospy_v2_nightly_dispatch_candidate SET queued_at=clock_timestamp()-interval '3 minutes',queue_deadline=clock_timestamp()-interval '1 minute' WHERE id=d;
 began:=public.autospy_v2_begin_dispatch_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began,'expired queue deadline cannot begin');
 UPDATE public.autospy_v2_nightly_dispatch_candidate SET queue_deadline=clock_timestamp()+interval '1 minute',run_day=(clock_timestamp() AT TIME ZONE 'UTC')::date-1 WHERE id=d;
 began:=public.autospy_v2_begin_dispatch_candidate(d,w,'SYNTHETIC_NIGHTLY_CONTRACT');
 PERFORM pg_temp.nightly_ok(NOT began,'prior UTC-day queue cannot begin');
 PERFORM pg_temp.nightly_stop(p);

 FOR i IN 1..13 LOOP
  IF i=11 THEN
   w:=pg_temp.nightly_watchlist(10+i);
   p:=public.autospy_v2_nightly_plan_candidate(w,'SYNTHETIC_NIGHTLY_CONTRACT',8,15,clock_timestamp()+interval '5 seconds',a,'SYNTHETIC short-lived plan');
  ELSE p:=pg_temp.nightly_plan(10+i); END IF;
  SELECT watchlist_id INTO w FROM public.autospy_v2_nightly_plan_candidate WHERE id=p;
  PERFORM pg_temp.nightly_enable(p); before_count:=(SELECT count(*) FROM net.synthetic_requests);
  CASE i
   WHEN 1 THEN UPDATE public.autospy_release_controls SET enabled=false WHERE scope='global'; gate:='global release';
   WHEN 2 THEN INSERT INTO public.autospy_release_controls(scope,enabled,reason) VALUES('tenant:a0000000-0000-4000-8000-000000000001',false,'SYNTHETIC stop')
    ON CONFLICT(scope) DO UPDATE SET enabled=false; gate:='tenant override';
   WHEN 3 THEN UPDATE public.dealer_stores SET status='inactive' WHERE id::text=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w); gate:='physical store';
   WHEN 4 THEN UPDATE public.autospy_entitlements SET paid_through=clock_timestamp()-interval '1 second' WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w); gate:='entitlement';
   WHEN 5 THEN UPDATE public.autospy_v2_license SET valid_until=clock_timestamp()-interval '1 second' WHERE provider='marketcheck'; gate:='license';
   WHEN 6 THEN UPDATE public.autospy_v2_budget SET enabled=false WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w); gate:='budget disabled';
   WHEN 7 THEN UPDATE public.autospy_v2_budget SET reserved_microusd=limit_microusd WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w); gate:='budget headroom';
   WHEN 8 THEN UPDATE public.autospy_watchlist_members SET state='paused' WHERE watchlist_id=w AND dealer_id='nightly-synthetic-1'; gate:='paused selection';
   WHEN 9 THEN UPDATE public.autospy_directory SET provider_dealer_id='NIGHTLY_SYNTHETIC_CHANGED' WHERE id='nightly-synthetic-1'; gate:='provider mapping';
   WHEN 10 THEN UPDATE public.autospy_watchlists SET radius_miles=radius_miles+1 WHERE id=w; gate:='watchlist settings';
   WHEN 11 THEN
    -- Wait relative to the actual immutable deadline, not the DO statement's
    -- fixed statement_timestamp() or an assumed duration of earlier calls.
    PERFORM pg_sleep((SELECT greatest(0,extract(epoch FROM(valid_until-clock_timestamp())))::double precision+0.05
     FROM public.autospy_v2_nightly_plan_candidate WHERE id=p)); gate:='plan expiry';
   WHEN 12 THEN UPDATE vault.decrypted_secrets SET decrypted_secret='https://synthetic-invalid.example' WHERE name='supabase_url'; gate:='pinned gateway';
   WHEN 13 THEN DELETE FROM vault.decrypted_secrets WHERE name='service_role_key'; gate:='missing secret';
  END CASE;
  d:=public.autospy_v2_nightly_dispatch_candidate(p);
  PERFORM pg_temp.nightly_ok((SELECT state='blocked' FROM public.autospy_v2_nightly_dispatch_candidate WHERE id=d)
   AND (SELECT count(*) FROM net.synthetic_requests)=before_count,'dispatch rechecks '||gate||' without queueing');
  -- Restore only synthetic dependencies for the next independent case.
  UPDATE public.autospy_release_controls SET enabled=true WHERE scope IN ('global','tenant:a0000000-0000-4000-8000-000000000001');
  UPDATE public.dealer_stores SET status='active' WHERE id::text=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
  UPDATE public.autospy_entitlements SET paid_through=clock_timestamp()+interval '2 days' WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
  UPDATE public.autospy_v2_license SET valid_until=clock_timestamp()+interval '2 days' WHERE provider='marketcheck';
  UPDATE public.autospy_v2_budget SET enabled=true,reserved_microusd=0 WHERE rooftop_id=(SELECT rooftop_id FROM public.autospy_watchlists WHERE id=w);
  UPDATE public.autospy_directory SET provider_dealer_id='NIGHTLY_SYNTHETIC_P1' WHERE id='nightly-synthetic-1';
  UPDATE vault.decrypted_secrets SET decrypted_secret='https://onnbmmdbrsgytfozfozn.supabase.co' WHERE name='supabase_url';
  IF i=13 THEN INSERT INTO vault.decrypted_secrets(name,decrypted_secret) VALUES('service_role_key','SYNTHETIC_BEARER_NOT_A_REAL_SERVICE_KEY'); END IF;
  repeated_d:=public.autospy_v2_nightly_dispatch_candidate(p);
  PERFORM pg_temp.nightly_ok(repeated_d=d
   AND (SELECT count(*) FROM net.synthetic_requests)=before_count,'blocked day is not silently retried after repair');
  PERFORM pg_temp.nightly_stop(p);
 END LOOP;
 PERFORM pg_temp.nightly_ok((SELECT count(*)>0 FROM public.autospy_v2_nightly_audit_candidate WHERE action='plan')
  AND EXISTS(SELECT 1 FROM public.autospy_v2_nightly_audit_candidate WHERE action='status' AND actor=a AND database_role=current_user),
  'owner actions retain actor, actual database role and reason');
END $$;
ROLLBACK;

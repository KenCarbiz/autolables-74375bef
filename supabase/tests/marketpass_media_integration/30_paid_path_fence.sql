-- Does the paid path honour the master switches and refuse a sold car after
-- 20261210117000 and 20261210117100? Reservation, claim and dispatch are each
-- driven from a state that was legitimate when the job was created. Only the
-- grant (or the custody state) changes in between, and the stored preference is
-- re-aligned so a stale revision cannot be what refuses the call.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
DO $$
DECLARE s record; j uuid; l uuid; what text; n int:=0; ok_dispatch boolean;
BEGIN
 -- Baseline: with every switch on, each step succeeds.
 SELECT * INTO s FROM mpi_test.make_scope('used');
 j:=mpi_test.reserve(s.tenant,s.store,s.stay,'a');
 PERFORM pg_temp.ok(j IS NOT NULL,'baseline: a paid reservation is accepted with every switch on');
 l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
 PERFORM pg_temp.ok(l IS NOT NULL,'baseline: the claim is accepted');
 PERFORM pg_temp.ok(public.mp_stage_media_dispatch(s.tenant,s.store,j,l,'synthetic-no-network','baseline-key'),'baseline: the dispatch intent is accepted');

 FOREACH what IN ARRAY ARRAY['platform','rooftop','both','platform-paid','rooftop-paid'] LOOP
  -- Reservation refused.
  SELECT * INTO s FROM mpi_test.make_scope('used');
  PERFORM mpi_test.switch_off(s.tenant,s.store,what);
  PERFORM pg_temp.ok(mpi_test.reserve(s.tenant,s.store,s.stay,'a') IS NULL,'reservation refused with '||what||' switched off');
  PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_jobs WHERE tenant_id=s.tenant) AND (SELECT reserved_cents FROM public.mp_media_budgets WHERE tenant_id=s.tenant)=0,
   'no job and no reserved cents after the refused reservation ('||what||')');
  -- Claim refused for a job reserved while everything was on.
  SELECT * INTO s FROM mpi_test.make_scope('used');
  j:=mpi_test.reserve(s.tenant,s.store,s.stay,'b');
  IF j IS NULL THEN RAISE EXCEPTION 'FAILED: fixture reservation for claim (%)',what; END IF;
  PERFORM mpi_test.switch_off(s.tenant,s.store,what);
  PERFORM pg_temp.ok(public.mp_claim_media_job(s.tenant,s.store,j,300) IS NULL,'claim refused with '||what||' switched off');
  PERFORM pg_temp.ok((SELECT state='queued' AND lease_token IS NULL AND attempt=0 FROM public.mp_media_jobs WHERE id=j),'job untouched by the refused claim ('||what||')');
  -- Dispatch refused for a job claimed while everything was on.
  SELECT * INTO s FROM mpi_test.make_scope('used');
  j:=mpi_test.reserve(s.tenant,s.store,s.stay,'c');
  l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
  IF l IS NULL THEN RAISE EXCEPTION 'FAILED: fixture claim for dispatch (%)',what; END IF;
  PERFORM mpi_test.switch_off(s.tenant,s.store,what);
  ok_dispatch:=public.mp_stage_media_dispatch(s.tenant,s.store,j,l,'synthetic-no-network','key-'||what);
  PERFORM pg_temp.ok(ok_dispatch IS NOT TRUE,'dispatch refused with '||what||' switched off');
  PERFORM pg_temp.ok((SELECT dispatch_key IS NULL AND dispatched_at IS NULL FROM public.mp_media_jobs WHERE id=j),'no provider intent written ('||what||')');
  n:=n+1;
 END LOOP;

 -- Both master switches off at the same time, with preferences untouched, so
 -- the revision fence and the switches both apply.
 SELECT * INTO s FROM mpi_test.make_scope('used');
 j:=mpi_test.reserve(s.tenant,s.store,s.stay,'d');
 l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
 UPDATE public.mp_media_platform_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 UPDATE public.mp_media_rooftop_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,marketpass=false,used_enhancement=false
  WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(mpi_test.reserve(s.tenant,s.store,s.stay,'e') IS NULL AND public.mp_claim_media_job(s.tenant,s.store,j,300) IS NULL
  AND public.mp_stage_media_dispatch(s.tenant,s.store,j,l,'synthetic-no-network','both-off') IS NOT TRUE,'both switches off with stale preferences: reservation, claim and dispatch are each refused');

 -- A sold car. Custody, not presence, decides.
 SELECT * INTO s FROM mpi_test.make_scope('used');
 j:=mpi_test.reserve(s.tenant,s.store,s.stay,'f');
 l:=public.mp_claim_media_job(s.tenant,s.store,j,300);
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(s.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok((SELECT custody_state FROM public.vehicle_instances WHERE id=s.instance)='sold','fixture: the car is sold');
 PERFORM pg_temp.ok((SELECT i.presence FROM public.store_inventory i JOIN public.mp_inventory_stays y ON y.inventory_id=i.id WHERE y.id=s.stay)='present'
  AND (SELECT closed_at IS NULL FROM public.mp_inventory_stays WHERE id=s.stay),'fixture: presence and the stay are still open (the case that used to slip through)');
 PERFORM pg_temp.ok(public.mp_stage_media_dispatch(s.tenant,s.store,j,l,'synthetic-no-network','sold-key') IS NOT TRUE,'dispatch refused for a sold car');
 PERFORM pg_temp.ok((SELECT dispatch_key IS NULL FROM public.mp_media_jobs WHERE id=j),'no provider intent for a sold car');
 SELECT * INTO s FROM mpi_test.make_scope('used');
 j:=mpi_test.reserve(s.tenant,s.store,s.stay,'g');
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(s.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok(public.mp_claim_media_job(s.tenant,s.store,j,300) IS NULL,'claim refused for a sold car');
 SELECT * INTO s FROM mpi_test.make_scope('used');
 PERFORM mpi_test.set_platform(21,true,true,true,true);
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(s.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok(mpi_test.reserve(s.tenant,s.store,s.stay,'h') IS NULL,'paid reservation refused for a sold car');
END $$;
ROLLBACK;

-- Who can reach the unfenced money-path functions? Nobody but the owner.
DO $$
DECLARE r record; bad text:='';
BEGIN
 FOR r IN SELECT p.oid::regprocedure AS sig,x.role FROM pg_proc p CROSS JOIN unnest(ARRAY['anon','authenticated','service_role','sandbox_exec']) AS x(role)
  WHERE p.pronamespace='public'::regnamespace
  AND p.proname IN ('mp_reserve_media_job','mp_reserve_controlled_media_job_candidate','mp_claim_media_job','mp_stage_media_dispatch',
   'mp_lock_media_processing_context_candidate','mp_lock_bound_media_job_candidate','mp_settle_media_job','mp_cancel_undispatched_media_job',
   'mp_complete_local_media_candidate','mp_media_control_context_candidate','mp_media_controlled_head_candidate')
  AND has_function_privilege(x.role,p.oid,'EXECUTE')
 LOOP bad:=bad||r.role||' can execute '||r.sig||'; '; END LOOP;
 PERFORM pg_temp.ok(bad='','no API role or sandbox_exec can execute any reservation, claim, dispatch or settlement function'||CASE WHEN bad='' THEN '' ELSE ': '||bad END);
 PERFORM pg_temp.ok((SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('mp_reserve_media_job','mp_reserve_controlled_media_job_candidate','mp_claim_media_job','mp_stage_media_dispatch','mp_settle_media_job'))=5,
  'the five money-path functions that were checked exist');
END $$;

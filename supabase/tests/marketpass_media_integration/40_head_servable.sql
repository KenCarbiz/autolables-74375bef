-- Current head eligibility (20261210118200). Before it, the only readers of the
-- fence were owner-only, and the one function granted to service_role answered
-- for review evidence alone.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
DO $$
DECLARE s record; n int; sig text:='public.mp_media_head_servable(uuid,uuid,uuid,text,text,text)'; r record; bad text:='';
BEGIN
 -- No service-callable reader exists among the earlier fence functions.
 FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
  AND p.proname IN ('mp_media_head_lifecycle_candidate','mp_media_control_context_candidate','mp_media_controlled_head_candidate','mp_private_rendition_lookup_candidate')
  AND has_function_privilege('service_role',p.oid,'EXECUTE') LOOP bad:=bad||r.sig||'; '; END LOOP;
 PERFORM pg_temp.ok(bad='','the 116100, 117000 and 117300 fence functions stay owner-only, so a service reader needs the definer wrapper');

 SELECT * INTO s FROM mpi_test.make_head();
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_media_controlled_head_candidate(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'fixture: the owner-only fence sees a servable head');

 SET LOCAL ROLE service_role;
 SELECT count(*) INTO n FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy');
 RESET ROLE;
 PERFORM pg_temp.ok(n=1,'service_role reads one eligible head');
 PERFORM pg_temp.ok((SELECT x.version_id=s.version AND x.rendition_id=s.rendition AND x.settings_revision='mpc1:11:7:3' AND x.eligible_until>statement_timestamp()
  FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy') x),'it returns the version, rendition and the settings revision derived from the control tables');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(gen_random_uuid(),s.store,s.stay,'marketpass','wide-16x9','policy')),'another tenant id sees nothing');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'customer-room','wide-16x9','policy')),'a channel the preference does not carry sees nothing');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','other-policy')),'a different policy revision sees nothing');

 UPDATE public.mp_snapshot_controls SET serving_paused=true WHERE id;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'serving_paused hides every head');
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_media_controlled_head_candidate(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'the pause is what hid it: the fence alone still says yes');
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 PERFORM pg_temp.ok(EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'lifting the pause makes it eligible again');

 -- The review-only check still says true for a sold car; the servable read must not.
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(s.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok((SELECT custody_state FROM public.vehicle_instances WHERE id=s.instance)='sold','fixture: the car is sold');
 PERFORM pg_temp.ok(public.mp_delivery_reviews_current(s.tenant,s.version,'policy'),'the review-only check alone still says true after the sale');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'the servable read refuses a sold car');
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_delivery_reviews_current(uuid,uuid,text)','EXECUTE'),'the review-only check is no longer callable by service_role');

 PERFORM pg_temp.ok(has_function_privilege('service_role',sig,'EXECUTE'),'service_role may call the servable read');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','sandbox_exec','public']) x WHERE has_function_privilege(x,sig,'EXECUTE')),'anon, authenticated, sandbox_exec and PUBLIC may not');
 PERFORM pg_temp.ok((SELECT prosecdef AND coalesce(proconfig,'{}') @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid=sig::regprocedure),'definer function pins search_path to pg_catalog');
END $$;
ROLLBACK;

-- A platform shutdown, a rooftop shutdown and a suspended subscription each
-- hide the head, even with the preference realigned.
BEGIN;
DO $$
DECLARE s record;
BEGIN
 SELECT * INTO s FROM mpi_test.make_head();
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 UPDATE public.mp_media_platform_control SET revision=12,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 UPDATE public.mp_dealer_media_preferences SET platform_revision=12 WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'a platform shutdown hides the head');
END $$;
ROLLBACK;
BEGIN;
DO $$
DECLARE s record;
BEGIN
 SELECT * INTO s FROM mpi_test.make_head();
 UPDATE public.mp_snapshot_controls SET serving_paused=false WHERE id;
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=s.store;
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM public.mp_media_head_servable(s.tenant,s.store,s.stay,'marketpass','wide-16x9','policy')),'a suspended subscription hides the head');
END $$;
ROLLBACK;

-- R4: the rollback action of mp_stage_media_assignment (20261210119100) is held to
-- the same platform, rooftop, subscription, inventory, custody, approval and
-- configuration controls as assign. Each case starts from a servable head, moves
-- the head on with 'suppress', changes exactly one control, and then asks for a
-- rollback to the original version with the current snapshot revision, so only
-- the control can refuse it.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
CREATE FUNCTION pg_temp.prepare() RETURNS TABLE(tenant uuid,store uuid,stay uuid,instance uuid,version uuid,rendition uuid)
LANGUAGE plpgsql AS $$
DECLARE s record; v uuid;
BEGIN
 SELECT * INTO s FROM mpi_test.make_head();
 v:=public.mp_stage_media_assignment(s.tenant,s.store,s.stay,'marketpass','wide-16x9',1,(SELECT q.revision FROM public.mp_snapshot_state q WHERE q.stay_id=s.stay),
  'suppress',NULL,NULL,gen_random_uuid(),'suppress before rollback','policy','mpc1:11:7:3','s1','p1','m1');
 IF v IS NULL THEN RAISE EXCEPTION 'suppress failed'; END IF;
 RETURN QUERY SELECT s.tenant,s.store,s.stay,s.instance,s.version,s.rendition;
END $$;
CREATE FUNCTION pg_temp.rollback(p_tenant uuid,p_store uuid,p_stay uuid,p_version uuid,p_settings text DEFAULT NULL,p_policy text DEFAULT 'policy')
RETURNS uuid LANGUAGE sql AS $$
 SELECT public.mp_stage_media_assignment(p_tenant,p_store,p_stay,'marketpass','wide-16x9',2,(SELECT q.revision FROM public.mp_snapshot_state q WHERE q.stay_id=p_stay),
  'rollback',NULL,p_version,gen_random_uuid(),'rollback',p_policy,coalesce(p_settings,mpi_test.settings(p_tenant,p_store)),'s1','p1','m1') $$;
CREATE FUNCTION pg_temp.head(p_stay uuid) RETURNS bigint LANGUAGE sql STABLE AS
 $$ SELECT h.revision FROM public.mp_media_delivery_heads h WHERE h.stay_id=p_stay AND h.channel='marketpass' AND h.profile='wide-16x9' $$;
DO $$
DECLARE s record; v uuid;
BEGIN
 SELECT * INTO s FROM pg_temp.prepare();
 v:=pg_temp.rollback(s.tenant,s.store,s.stay,s.version);
 PERFORM pg_temp.ok(v IS NOT NULL AND pg_temp.head(s.stay)=3 AND (SELECT action='rollback' AND rendition_id=s.rendition FROM public.mp_media_delivery_versions WHERE id=v),
  'control: with every control current a rollback restores the original rendition');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_media_platform_control SET delivery=false WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'platform: delivery off refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_media_platform_control SET enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'platform: disabled refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_media_platform_control SET preparation=false WHERE singleton;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'platform: preparation off refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_media_rooftop_control SET enabled=false,preparation=false,marketpass=false WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'rooftop: disabled refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_media_rooftop_control SET marketpass=false WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'rooftop: the channel switched off refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.dealer_stores SET subscription_status='unsubscribed' WHERE id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'subscription: an unsubscribed store refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.dealer_stores SET status='inactive' WHERE id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'subscription: an inactive store refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.store_inventory SET presence='missing' WHERE store_id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'inventory: a missing vehicle refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 SET LOCAL ROLE service_role;
 PERFORM public.vehicle_history_record_milestone(s.instance,'sold',clock_timestamp(),NULL,'integration',NULL,NULL);
 RESET ROLE;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'custody: a sold vehicle refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(s.tenant,s.rendition,repeat('c',64),2,'revoked',gen_random_uuid(),'synthetic','policy',clock_timestamp()+interval '1 hour');
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'approval: a revoked rendition refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 INSERT INTO public.mp_media_review_decisions(tenant_id,rendition_id,object_sha,decision_revision,decision,reviewer_id,evidence_ref,policy_revision,rights_valid_until)
  VALUES(s.tenant,s.rendition,repeat('c',64),2,'approved',gen_random_uuid(),'synthetic','policy',clock_timestamp()+interval '1 hour');
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'approval: a re-approval cannot be reached by rolling back to the old version');

 SELECT * INTO s FROM pg_temp.prepare();
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version,NULL,'other-policy') IS NULL AND pg_temp.head(s.stay)=2,'approval: a policy the approvals were not given under refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version,'mpc1:11:7:2') IS NULL AND pg_temp.head(s.stay)=2,'configuration: a stale settings revision refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_dealer_media_preferences SET new_mode='original' WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'configuration: a new-car mode that no longer permits factory artwork refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 UPDATE public.mp_dealer_media_preferences SET channels=ARRAY['customer-room'] WHERE tenant_id=s.tenant AND store_id=s.store;
 PERFORM pg_temp.ok(pg_temp.rollback(s.tenant,s.store,s.stay,s.version) IS NULL AND pg_temp.head(s.stay)=2,'configuration: a channel the preference no longer carries refuses the rollback');

 SELECT * INTO s FROM pg_temp.prepare();
 PERFORM pg_temp.ok(public.mp_stage_media_assignment(s.tenant,s.store,s.stay,'marketpass','wide-16x9',2,(SELECT q.revision FROM public.mp_snapshot_state q WHERE q.stay_id=s.stay),
  'rollback',NULL,gen_random_uuid(),gen_random_uuid(),'rollback','policy',mpi_test.settings(s.tenant,s.store),'s1','p1','m1') IS NULL,'a rollback target that is not an earlier version of this head is refused');
 PERFORM pg_temp.ok(public.mp_stage_media_assignment(s.tenant,s.store,s.stay,'marketpass','wide-16x9',2,(SELECT q.revision FROM public.mp_snapshot_state q WHERE q.stay_id=s.stay),
  'rollback',s.rendition,s.version,gen_random_uuid(),'rollback','policy',mpi_test.settings(s.tenant,s.store),'s1','p1','m1') IS NULL,'a rollback that also names a rendition is refused');
 PERFORM pg_temp.ok(NOT has_function_privilege('service_role','public.mp_stage_media_assignment(uuid,uuid,uuid,text,text,bigint,bigint,text,uuid,uuid,uuid,text,text,text,text,text,text)','EXECUTE')
  AND NOT has_function_privilege('authenticated','public.mp_stage_media_assignment(uuid,uuid,uuid,text,text,bigint,bigint,text,uuid,uuid,uuid,text,text,text,text,text,text)','EXECUTE'),
  'no application role can call the assignment command directly');
 PERFORM pg_temp.ok((SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='mp_stage_media_assignment')=1
  AND (SELECT pg_get_functiondef(oid) LIKE '%mp_media_control_context_candidate%' FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname='mp_stage_media_assignment'),
  'one assignment command exists and it is the control-fenced definition');
END $$;
ROLLBACK;

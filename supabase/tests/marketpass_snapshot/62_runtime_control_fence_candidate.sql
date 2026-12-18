-- Disposable combined database; owner only. Independent fixture, rolled back.
\set ON_ERROR_STOP 1
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.control_ok(b boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF b IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',label; END IF; RAISE NOTICE 'ok %',label; END $$;
DO $$
DECLARE t uuid:=gen_random_uuid(); st uuid:=gen_random_uuid(); grp uuid:=gen_random_uuid();
 inv uuid:=gen_random_uuid(); vi uuid:=gen_random_uuid(); stay uuid;
 v text:='1HGCM82633A004352'; ctx record; rr text;
BEGIN
 INSERT INTO public.tenants(id) VALUES(t);
 INSERT INTO public.dealer_groups(id,tenant_id,name) VALUES(grp,t,'Synthetic group');
 INSERT INTO public.dealer_stores(id,group_id,tenant_id,display_name,status,subscription_status) VALUES(st,grp,t,'Synthetic store','active','subscribed');
 INSERT INTO public.store_inventory(id,store_id,group_id,vin,condition) VALUES(inv,st,grp,v,'new');
 INSERT INTO public.vehicle_instances(id,tenant_id,store_id,vin) VALUES(vi,t,st,v);
 stay:=public.mp_open_stay(t,st,inv,vi,'synthetic-control');
 PERFORM pg_temp.control_ok(stay IS NOT NULL,'open current stay');
 PERFORM pg_temp.control_ok(public.mp_advance_snapshot(t,st,stay,1,'s1','p1','m1'),'advance snapshot');
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'default deny');
 UPDATE public.mp_media_platform_control SET revision=11,enabled=true,preparation=true,paid_generation=false,delivery=true WHERE singleton;
 INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id,revision,enabled,preparation,geographic,seasonal,marketpass,customer_room,used_enhancement)
 VALUES(t,st,7,true,true,true,true,true,true,true);
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'missing preference denies');
 INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,revision,platform_revision,rooftop_revision,new_mode,used_mode,cpo_mode,season_mode,channels)
 VALUES(t,st,3,11,7,'factory','actual-enhanced','original','automatic',ARRAY['marketpass']);
 SELECT * INTO ctx FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass');
 PERFORM pg_temp.control_ok(FOUND AND ctx.settings_revision='mpc1:11:7:3' AND ctx.allow_factory AND NOT ctx.allow_actual AND NOT ctx.allow_representative AND ctx.allow_prepare AND NOT ctx.allow_paid_policy AND ctx.allow_seasonal AND ctx.allow_delivery,'current scoped controls and source mode');
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'customer-room')),'independent channel preference');
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(gen_random_uuid(),st,stay,'marketpass')),'wrong tenant denied');
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,gen_random_uuid(),stay,'marketpass')),'wrong rooftop denied');
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_controlled_head_candidate(t,st,stay,'marketpass','wide-16x9','p1')),'controls do not fabricate delivery head');
 UPDATE public.mp_media_platform_control SET revision=12,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'platform stop');
 UPDATE public.mp_media_platform_control SET revision=13,enabled=true,preparation=true,delivery=true WHERE singleton;
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'resume requires fresh preferences');
 UPDATE public.mp_dealer_media_preferences SET platform_revision=13,revision=4 WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.control_ok(EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'explicit revision revalidation');
 UPDATE public.mp_media_rooftop_control SET revision=8,marketpass=false WHERE tenant_id=t AND store_id=st;
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'rooftop revision change denies');
 UPDATE public.mp_media_rooftop_control SET revision=9,marketpass=true WHERE tenant_id=t AND store_id=st;
 UPDATE public.mp_dealer_media_preferences SET rooftop_revision=9,revision=5,new_mode='original' WHERE tenant_id=t AND store_id=st;
 SELECT * INTO ctx FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass');
 PERFORM pg_temp.control_ok(FOUND AND NOT ctx.allow_factory,'original mode disables factory source');
 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=st;
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'subscription suspended');
 UPDATE public.dealer_stores SET subscription_status='subscribed' WHERE id=st;
 UPDATE public.vehicle_instances SET store_id=NULL WHERE id=vi;
 PERFORM pg_temp.control_ok(NOT EXISTS(SELECT 1 FROM public.mp_media_control_context_candidate(t,st,stay,'marketpass')),'unbound custody store denied');
 FOREACH rr IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=rr) THEN
   PERFORM pg_temp.control_ok(NOT has_function_privilege(rr,'public.mp_media_control_context_candidate(uuid,uuid,uuid,text)','EXECUTE'),'no direct context access '||rr);
   PERFORM pg_temp.control_ok(NOT has_function_privilege(rr,'public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text)','EXECUTE'),'no direct head access '||rr);
  END IF;
 END LOOP;
END $$;
ROLLBACK;

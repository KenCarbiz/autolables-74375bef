-- Effective dealer media preferences (20261210118100): a withdrawn grant is
-- never effective, and nothing stored is rewritten.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
DO $$
DECLARE s record; e jsonb; before_row text; after_row text; audit_before bigint; audit_after bigint;
 fn text:='public.mp_effective_dealer_media_preferences(uuid,uuid)';
 stored text:='SELECT md5(p::text) FROM public.mp_dealer_media_preferences p WHERE tenant_id=%L AND store_id=%L';
BEGIN
 SELECT * INTO s FROM mpi_test.make_scope('used');
 UPDATE public.mp_media_rooftop_control SET geographic=true,seasonal=true,customer_room=true,website_inventory=true,cpo=true,representative_used=true
  WHERE tenant_id=s.tenant AND store_id=s.store;
 UPDATE public.mp_dealer_media_preferences SET new_mode='factory',used_mode='actual-enhanced',cpo_mode='actual-enhanced',season_mode='automatic',
  channels=ARRAY['customer-room','marketpass','website-vdp'] WHERE tenant_id=s.tenant AND store_id=s.store;
 EXECUTE format(stored,s.tenant,s.store) INTO before_row;
 SELECT count(*) INTO audit_before FROM public.mp_dealer_media_preference_audit;

 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'newMode'='factory' AND e->>'usedMode'='actual-enhanced' AND e->>'cpoMode'='actual-enhanced' AND e->>'seasonMode'='automatic'
  AND e->'channels'='["customer-room","marketpass","website-vdp"]'::jsonb,'with every grant present the stored choice is effective');
 PERFORM pg_temp.ok((e->>'stale')::boolean=false AND (e->>'fenceCurrent')::boolean=true,'aligned preferences are not stale and match the runtime fence');

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,cpo=false WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'cpoMode'='original' AND e->>'usedMode'='actual-enhanced','withdrawn CPO grant is not effective, used grant unaffected');
 PERFORM pg_temp.ok((e->>'stale')::boolean AND NOT (e->>'fenceCurrent')::boolean,'withdrawal marks the preference stale and not fence-current');
 PERFORM pg_temp.ok((SELECT cpo_mode FROM public.mp_dealer_media_preferences WHERE tenant_id=s.tenant AND store_id=s.store)='actual-enhanced','the stored CPO choice is left as it was');

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,cpo=true WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'cpoMode'='actual-enhanced' AND (e->>'stale')::boolean,'a re-grant does not silently make the old choice current: it stays stale');

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,used_enhancement=false,representative_used=false WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'usedMode'='original' AND e->>'cpoMode'='original','withdrawn used-car grants make used and CPO modes original');
 UPDATE public.mp_media_rooftop_control SET revision=revision+1,used_enhancement=true,representative_used=true WHERE tenant_id=s.tenant AND store_id=s.store;

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,seasonal=false WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'seasonMode'='year-round','withdrawn seasonal grant makes the season mode year-round');
 UPDATE public.mp_media_rooftop_control SET revision=revision+1,seasonal=true WHERE tenant_id=s.tenant AND store_id=s.store;

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,website_inventory=false WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->'channels'='["customer-room","marketpass"]'::jsonb,'a withdrawn channel grant drops only that channel');
 UPDATE public.mp_media_rooftop_control SET revision=revision+1,website_inventory=true WHERE tenant_id=s.tenant AND store_id=s.store;

 UPDATE public.mp_media_platform_control SET revision=revision+1,delivery=false WHERE singleton;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'newMode'='original' AND e->'channels'='[]'::jsonb,'withdrawn platform delivery removes factory mode and every channel');
 UPDATE public.mp_media_platform_control SET revision=revision+1,delivery=true WHERE singleton;

 UPDATE public.mp_media_platform_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,delivery=false WHERE singleton;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'newMode'='original' AND e->>'usedMode'='original' AND e->>'cpoMode'='original' AND e->>'seasonMode'='year-round'
  AND e->'channels'='[]'::jsonb AND e->>'reason'='disabled' AND (e->>'stale')::boolean,'a platform shutdown leaves nothing effective');
 UPDATE public.mp_media_platform_control SET revision=revision+1,enabled=true,preparation=true,paid_generation=true,delivery=true WHERE singleton;

 UPDATE public.mp_media_rooftop_control SET revision=revision+1,enabled=false,preparation=false,paid_generation=false,geographic=false,seasonal=false,marketpass=false,
  customer_room=false,website_inventory=false,inventory_feed=false,my_domain_inventory=false,marketing=false,used_enhancement=false,representative_used=false,cpo=false
  WHERE tenant_id=s.tenant AND store_id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'usedMode'='original' AND e->'channels'='[]'::jsonb AND e->>'reason'='disabled','a rooftop shutdown leaves nothing effective');

 UPDATE public.dealer_stores SET subscription_status='suspended' WHERE id=s.store;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'reason'='not-subscribed' AND e->>'newMode'='original','a suspended subscription leaves nothing effective');

 EXECUTE format(stored,s.tenant,s.store) INTO after_row;
 SELECT count(*) INTO audit_after FROM public.mp_dealer_media_preference_audit;
 PERFORM pg_temp.ok(before_row=after_row AND audit_before=audit_after,'stored preferences and the audit trail were never rewritten by the read');

 e:=public.mp_effective_dealer_media_preferences(s.tenant,gen_random_uuid());
 PERFORM pg_temp.ok(e->>'reason'='no-preference' AND e->'channels'='[]'::jsonb,'an unknown rooftop has no effective preference');
 e:=public.mp_effective_dealer_media_preferences(gen_random_uuid(),s.store);
 PERFORM pg_temp.ok(e->>'reason'='no-preference','a store under another tenant id has no effective preference');
 PERFORM pg_temp.ok(public.mp_effective_dealer_media_preferences(NULL,s.store) IS NULL,'null scope returns null');

 PERFORM pg_temp.ok(has_function_privilege('service_role',fn,'EXECUTE'),'service_role may read effective preferences');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM unnest(ARRAY['anon','authenticated','sandbox_exec']) r WHERE has_function_privilege(r,fn,'EXECUTE')),'anon, authenticated and sandbox_exec may not');
 PERFORM pg_temp.ok(NOT has_function_privilege('public',fn,'EXECUTE'),'PUBLIC may not');
 PERFORM pg_temp.ok((SELECT prosecdef AND coalesce(proconfig,'{}') @> ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid=fn::regprocedure),'definer function pins search_path to pg_catalog');
END $$;
ROLLBACK;

-- The same read as service_role, which has no table privileges of its own.
BEGIN;
DO $$ DECLARE s record; e jsonb; BEGIN
 SELECT * INTO s FROM mpi_test.make_scope('used');
 SET LOCAL ROLE service_role;
 e:=public.mp_effective_dealer_media_preferences(s.tenant,s.store);
 PERFORM pg_temp.ok(e->>'reason'='resolved' AND e->>'usedMode'='actual-enhanced','service_role reads the effective preference through the definer boundary');
 PERFORM pg_temp.ok(NOT has_table_privilege('service_role','public.mp_dealer_media_preferences','SELECT'),'service_role still has no direct table access');
 RESET ROLE;
END $$;
ROLLBACK;

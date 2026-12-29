\set ON_ERROR_STOP 1
-- Shape of the proposed runtime permission boundary. Runs only from
-- scripts/test-autospy-runtime-boundary.sh after the boundary is installed.
BEGIN;
CREATE OR REPLACE FUNCTION pg_temp.ok(v boolean,msg text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF v IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %',msg; END IF; RAISE NOTICE 'ok  %',msg; END $$;
DO $$
DECLARE reads text[]:=ARRAY[
 'public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)',
 'public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)',
 'public.autospy_morning_report_list_candidate(uuid,uuid,uuid,text,text,text)',
 'public.autospy_morning_report_list_lease_candidate(uuid,uuid,uuid,text,text,text,text)',
 'public.autospy_morning_report_read_candidate(uuid,uuid,uuid,text,text,text,uuid)',
 'public.autospy_morning_report_lease_candidate(uuid,uuid,uuid,text,text,text,uuid,text)',
 'public.autospy_morning_inbox_list_candidate(uuid,uuid,uuid,text,text,text)',
 'public.autospy_morning_inbox_lease_candidate(uuid,uuid,uuid,text,text,text,text)',
 'public.autospy_morning_inbox_seen_candidate(uuid,uuid,uuid,text,text,text,uuid,text,uuid)',
 'public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)'];
DECLARE admin_ops text[]:=ARRAY[
 'public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamp with time zone,bigint,uuid,text)',
 'public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text)'];
DECLARE held text[]:=ARRAY[
 'public.autospy_morning_report_publish_candidate(uuid,text,text)',
 'public.autospy_v2_oem_runtime_candidate(text,text,text)',
 'public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text)',
 'public.autospy_morning_policy_configure_candidate(uuid,boolean,text,text,uuid,uuid[],text,text,integer[],timestamp with time zone,bigint,uuid,text)'];
DECLARE f text;
BEGIN
 PERFORM pg_temp.ok((SELECT bool_and(NOT rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole) AND count(*)=2
  FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin')),'both runtime roles exist and cannot log in or bypass row security');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.roleid IN (SELECT oid FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin'))
  AND (coalesce((to_jsonb(m)->>'set_option')::boolean,true) OR coalesce((to_jsonb(m)->>'inherit_option')::boolean,true))),'no role can become a runtime role');
 FOREACH f IN ARRAY reads LOOP
  PERFORM pg_temp.ok(has_function_privilege('service_role',f,'EXECUTE') AND NOT has_function_privilege('authenticated',f,'EXECUTE')
   AND NOT has_function_privilege('anon',f,'EXECUTE') AND NOT has_function_privilege('public',f,'EXECUTE')
   AND (SELECT prosecdef AND pg_get_userbyid(proowner)='autospy_runtime' FROM pg_proc WHERE oid=f::regprocedure),'service-only definer read '||split_part(f,'(',1));
 END LOOP;
 FOREACH f IN ARRAY admin_ops LOOP
  PERFORM pg_temp.ok(has_function_privilege('authenticated',f,'EXECUTE') AND NOT has_function_privilege('service_role',f,'EXECUTE')
   AND NOT has_function_privilege('anon',f,'EXECUTE')
   AND (SELECT prosecdef AND pg_get_userbyid(proowner)='autospy_grant_admin' FROM pg_proc WHERE oid=f::regprocedure),'signed-in-user-only admin op '||split_part(f,'(',1));
 END LOOP;
 FOREACH f IN ARRAY held LOOP
  PERFORM pg_temp.ok(NOT has_function_privilege('service_role',f,'EXECUTE') AND NOT has_function_privilege('authenticated',f,'EXECUTE')
   AND NOT has_function_privilege('anon',f,'EXECUTE'),'still held '||split_part(f,'(',1));
 END LOOP;
 -- Clients hold no AutoSpy table privilege, and service_role gains none on
 -- the proposed authority, certification, report and inbox tables. (Applied
 -- migrations already grant service_role their own base tables.)
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace, unnest(ARRAY['anon','authenticated']) r
  WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'autospy%' AND has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no client table privilege on AutoSpy tables');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r' AND (c.relname LIKE 'autospy%candidate' OR c.relname IN ('autospy_accountability_grants','autospy_management_grant_history','autospy_membership_generation_history','autospy_competitor_tiers','autospy_rooftop_competitor_capacity'))
  AND has_table_privilege('service_role',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')),'no service table privilege on proposed authority, certification, report or inbox tables');
 -- The read role writes exactly one table, by insert only.
 PERFORM pg_temp.ok((SELECT array_agg(c.relname::text ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('autospy_runtime',c.oid,'INSERT,UPDATE,DELETE,TRUNCATE'))
  =ARRAY['autospy_morning_seen_commands_v2_candidate'],'runtime role writes only the acknowledgement table');
 PERFORM pg_temp.ok(NOT has_table_privilege('autospy_runtime','public.autospy_morning_seen_commands_v2_candidate','UPDATE,DELETE,TRUNCATE'),'acknowledgements are insert-only');
 PERFORM pg_temp.ok((SELECT array_agg(DISTINCT c.relname::text ORDER BY c.relname::text) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind='r' AND has_table_privilege('autospy_grant_admin',c.oid,'INSERT,DELETE,TRUNCATE'))
  =ARRAY['autospy_accountability_grants','autospy_management_grant_history'],'admin role inserts only grants and their history');
 PERFORM pg_temp.ok(NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r'
  AND (has_table_privilege('autospy_runtime',c.oid,'DELETE,TRUNCATE') OR has_table_privilege('autospy_grant_admin',c.oid,'DELETE,TRUNCATE'))),'neither role can delete or truncate');
 -- A service role cannot reach a runtime role's privileges except through
 -- the definer functions: it still cannot read the tables directly.
 BEGIN
  SET LOCAL ROLE service_role;
  PERFORM 1 FROM public.autospy_accountability_grants LIMIT 1;
  RESET ROLE;
  RAISE EXCEPTION 'FAILED: service_role read grants directly';
 EXCEPTION WHEN insufficient_privilege THEN RESET ROLE; RAISE NOTICE 'ok  service_role cannot read AutoSpy tables directly';
 END;
 -- Service-role call with an unknown user is a plain null, not an error.
 SET LOCAL ROLE service_role;
 PERFORM pg_temp.ok(public.autospy_existing_dealer_readiness_read_candidate(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'INFINITI') IS NULL
  AND public.autospy_live_inventory_bridge_candidate(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'CHEVROLET','x','y') IS NULL,'service_role reaches the reads, which deny an unknown user');
 RESET ROLE;
 -- Without a signed-in user the admin op refuses, whoever calls it.
 SET LOCAL ROLE authenticated;
 PERFORM set_config('request.jwt.claims','{}',true);
 BEGIN
  PERFORM public.autospy_management_grant_provision_candidate(gen_random_uuid(),gen_random_uuid(),'INFINITI',gen_random_uuid(),'read_management',now()+interval '1 day',0,gen_random_uuid(),'boundary test');
  RAISE EXCEPTION 'FAILED: provision without a signed-in administrator';
 EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
  RAISE NOTICE 'ok  admin op refuses a caller with no signed-in administrator';
 END;
 RESET ROLE;
END $$;
ROLLBACK;

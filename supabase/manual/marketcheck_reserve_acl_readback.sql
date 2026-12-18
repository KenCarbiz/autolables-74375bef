-- Owner-run, read-only, after marketcheck_reserve_contract_floor.sql (and after
-- its rollback). Lists every role that can EXECUTE the coordinator entry point
-- and its unfloored core, by effective privilege (PUBLIC and inherited grants
-- included). Expected after install: wrapper_callers = {service_role} plus the
-- owner, core_callers = {owner}. After rollback the core row is absent.
SELECT p.oid::regprocedure AS function, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer, p.proconfig AS settings,
  ARRAY(SELECT r.rolname FROM pg_roles r WHERE has_function_privilege(r.oid, p.oid, 'EXECUTE') AND NOT r.rolsuper ORDER BY 1) AS executors,
  ARRAY(SELECT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END FROM aclexplode(p.proacl) a ORDER BY 1) AS direct_grants
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname IN ('provider_reserve', 'provider_reserve_core')
ORDER BY 1;
-- The core keeps 0007's SET search_path = public. That is safe only while no
-- runtime role can create objects in public. Expected: an empty list.
SELECT ARRAY(SELECT r.rolname FROM pg_roles r WHERE NOT r.rolsuper AND r.rolname IN ('anon', 'authenticated', 'service_role', 'sandbox_exec', 'authenticator')
  AND has_schema_privilege(r.oid, 'public', 'CREATE') ORDER BY 1) AS runtime_roles_that_can_create_in_public;

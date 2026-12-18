-- Read only. Effective EXECUTE readback for every public.autospy_* function,
-- including privileges inherited through role membership and PUBLIC.
-- Expected on AL production while AutoSpy is service-role only: every row has
-- public_execute, anon_execute, authenticated_execute and sandbox_exec_execute
-- false (sandbox_exec null when that role does not exist). Any true value is a
-- stop: do not enable an endpoint until it is explained or revoked. Trigger
-- functions (is_trigger true) keep PostgreSQL's default PUBLIC EXECUTE; they
-- cannot be called directly, only fired by their table triggers.
WITH f AS (
  SELECT p.oid, p.oid::regprocedure::text AS signature, p.prosecdef AS security_definer,
         p.prorettype = 'trigger'::regtype AS is_trigger,
         pg_get_userbyid(p.proowner) AS owner, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname LIKE 'autospy%'
)
SELECT signature, owner, security_definer, is_trigger,
  (proacl IS NULL OR EXISTS (SELECT 1 FROM aclexplode(proacl) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')) AS public_execute,
  has_function_privilege('anon', oid, 'EXECUTE') AS anon_execute,
  has_function_privilege('authenticated', oid, 'EXECUTE') AS authenticated_execute,
  has_function_privilege('service_role', oid, 'EXECUTE') AS service_role_execute,
  CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec')
    THEN has_function_privilege('sandbox_exec', oid, 'EXECUTE') END AS sandbox_exec_execute
FROM f
ORDER BY (has_function_privilege('anon', oid, 'EXECUTE') OR has_function_privilege('authenticated', oid, 'EXECUTE')) DESC, signature;

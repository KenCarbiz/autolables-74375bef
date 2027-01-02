-- PROPOSED rollback for 20270102110000_marketpass_native_delivery_runtime_role.sql. Turn the host off first: it stops
-- being able to sign in. Run before the rollback of 20270101120000. No other role loses anything. Idempotent.
-- A role that owns or may use anything else is not dropped: PostgreSQL refuses and nothing changes.
DO $$
DECLARE o record;
BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_native_delivery_runtime') THEN
  FOR o IN SELECT DISTINCT p.oid::regprocedure AS name FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE p.pronamespace='public'::regnamespace AND a.grantee='mp_native_delivery_runtime'::regrole LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM mp_native_delivery_runtime',o.name);
  END LOOP;
  REVOKE ALL ON SCHEMA public FROM mp_native_delivery_runtime;
 END IF;
 DROP ROLE IF EXISTS mp_native_delivery_login;
 DROP ROLE IF EXISTS mp_native_delivery_runtime;
END $$;

-- PROPOSED, NOT APPLIED. The database owner runs this in the SQL editor right after
-- 20270102120000_marketpass_store_scope.sql. Lovable's migration tool refuses SQL that names the sandbox role, and the
-- hosted default privileges give that role SELECT and INSERT on every new table: until this has run, nothing here has
-- taken those from it on the store assignments. Idempotent; changes privileges only.
DO $$
DECLARE f text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN RETURN; END IF;
 IF to_regclass('public.mp_admin_scope_assignments') IS NULL THEN
  RAISE EXCEPTION 'apply 20270102120000 first' USING ERRCODE='55000';
 END IF;
 REVOKE ALL ON TABLE public.mp_admin_scope_assignments FROM sandbox_exec;
 FOREACH f IN ARRAY ARRAY['mp_admin_member_scope(uuid,uuid,uuid)','mp_admin_system_guard()','mp_admin_assign_scope(uuid,uuid,text,uuid,text)',
   'mp_admin_revoke_scope(uuid,text)','mp_admin_scope_assignments_read()','mp_media_scope()'] LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sandbox_exec',f);
 END LOOP;
END $$;
-- Readback. Expected: 0, or 0 rights when the role is absent.
SELECT count(*) AS sandbox_rights_left FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid=a.grantee
WHERE r.rolname='sandbox_exec' AND c.relnamespace='public'::regnamespace AND c.relname='mp_admin_scope_assignments';

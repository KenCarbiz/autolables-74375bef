-- Apply after autospy_management_grant_lifecycle.sql on a project where that
-- file was installed before the auth.uid() wrapper existed (AL production,
-- drizzle 0078). Identical text to the lifecycle file's own definitions; the
-- boundary test keeps them in step. NOT a grant: both stay owner-only here.
-- The signed-in user's id from the request JWT. Hosted, only supabase_admin
-- can grant USAGE on schema auth, so the grant-admin role reaches auth.uid()
-- through this installer-owned definer instead. It reads the caller's own
-- request claims; executing as the installer does not change them.
CREATE OR REPLACE FUNCTION public.autospy_management_auth_uid_candidate()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT auth.uid()
$$;
REVOKE ALL ON FUNCTION public.autospy_management_auth_uid_candidate() FROM PUBLIC,anon,authenticated,service_role;

-- This private helper is an additional ceiling for DB-owner commands, not an
-- application permission. The actor is always auth.uid(), never a body field.
CREATE OR REPLACE FUNCTION public.autospy_management_actor_candidate(p_tenant uuid)
RETURNS public.tenant_members LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE v_actor public.tenant_members%ROWTYPE; v_user uuid:=public.autospy_management_auth_uid_candidate();
BEGIN
 SELECT * INTO v_actor FROM public.tenant_members WHERE tenant_id=p_tenant AND user_id=v_user;
 IF v_user IS NULL OR NOT FOUND
  OR (SELECT count(*) FROM public.tenant_members WHERE tenant_id=p_tenant AND user_id=v_user)<>1
  OR v_actor.accepted_at IS NULL OR NOT isfinite(v_actor.accepted_at)
  OR v_actor.accepted_at>clock_timestamp()
  OR v_actor.role IS NULL OR lower(trim(v_actor.role)) NOT IN ('owner','admin','general_manager') THEN
  RAISE EXCEPTION 'AutoSpy management actor is not a unique accepted tenant administrator';
 END IF;
 RETURN v_actor;
END $$;
REVOKE ALL ON FUNCTION public.autospy_management_actor_candidate(uuid) FROM PUBLIC,anon,authenticated,service_role;

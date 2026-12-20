-- Disposable database only. Test-only stand-in for the hosted role helper; it
-- does not establish production auth semantics.
CREATE TYPE public.app_role AS ENUM ('admin','user');
CREATE TABLE public.mp_test_global_admins(id uuid PRIMARY KEY);
CREATE FUNCTION public.has_role(p_user uuid,p_role public.app_role) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT p_role='admin'::public.app_role AND EXISTS(SELECT 1 FROM public.mp_test_global_admins WHERE id=p_user) $$;
REVOKE ALL ON public.mp_test_global_admins FROM public,anon,authenticated,service_role,sandbox_exec;

-- Combined candidate: fixture-only membership fields required by 117600.
ALTER TABLE public.tenant_members ADD COLUMN IF NOT EXISTS role text, ADD COLUMN IF NOT EXISTS accepted_at timestamptz;

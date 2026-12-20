-- Stand-ins for the hosted objects the marker guard reads. Test-only.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TABLE public.user_roles (user_id uuid, role public.app_role);
CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE FUNCTION public.tenant_role_in(p_tenant_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = p_tenant_id
     AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
     AND lower(trim(coalesce(tm.role, ''))) = ANY (p_roles));
$f$;
-- Shape and policy copied from the hosted table (read Dec 17 2026).
CREATE TABLE public.document_lifecycle_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_id uuid,
  vin text, stock text, event_type text, occurred_at timestamptz DEFAULT now(), actor_id uuid, actor_name text, source text,
  metadata jsonb, created_at timestamptz DEFAULT now());
ALTER TABLE public.document_lifecycle_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "document_lifecycle_events tenant members write" ON public.document_lifecycle_events FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = document_lifecycle_events.tenant_id
    AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL))
  WITH CHECK (EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = document_lifecycle_events.tenant_id
    AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_lifecycle_events TO authenticated;
GRANT SELECT ON public.tenant_members TO authenticated;

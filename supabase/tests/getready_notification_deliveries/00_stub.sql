-- Test-only stand-ins for the hosted objects the delivery tracking reads.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
GRANT SELECT ON public.tenant_members TO authenticated;
CREATE TABLE public.dept_signoff_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text,
  purpose text, token text, status text DEFAULT 'pending', expires_at timestamptz DEFAULT now() + interval '30 days');
CREATE FUNCTION public.active_vehicle_instance(p_tenant uuid, p_vin text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT CASE WHEN p_vin = '5N1DL1FS0TC330815' THEN '99999999-9999-9999-9999-999999999999'::uuid END $$;

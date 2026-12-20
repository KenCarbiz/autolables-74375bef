-- Disposable PostgreSQL fixture only. Never install this file in a hosted project.
\set ON_ERROR_STOP on
DO $guard$
BEGIN
  IF current_database() <> 'autospy_studio_onboarding_test' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Studio onboarding tests require disposable autospy_studio_onboarding_test as postgres';
  END IF;
END $guard$;

DO $roles$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $roles$;
-- Supabase's server role bypasses RLS; explicit table ACLs must still deny reads.
ALTER ROLE service_role BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- This fixture identity has no relation to a hosted user.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role text)
RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog AS $role$
  SELECT _user_id = 'a9010000-0000-4000-8000-000000000001'::uuid AND _role = 'admin'
$role$;

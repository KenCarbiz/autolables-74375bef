-- Test-only stand-ins for the hosted objects the pull ledger reads, then
-- migration 0093 itself, as applied in production.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE TABLE public.tenants (id uuid PRIMARY KEY, name text);
INSERT INTO public.tenants (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'Harte Auto Group (test)'),
  ('22222222-2222-2222-2222-222222222222', 'Other rooftop (test)'),
  ('33333333-3333-3333-3333-333333333333', 'Third rooftop (test)');

\ir ../../../drizzle/migrations/0093_instant_vin_authorization.sql

-- The production row as the owner left it: enabled, 100 a month, 100 a rooftop.
UPDATE public.instant_vin_authorization SET enabled = true WHERE id = 1;

CREATE TABLE public.v1_fingerprint AS
  SELECT md5(pg_get_functiondef('public.instant_vin_authorize_pull(uuid, text, text)'::regprocedure)) AS def,
         (SELECT proacl::text FROM pg_proc WHERE oid = 'public.instant_vin_authorize_pull(uuid, text, text)'::regprocedure) AS acl;

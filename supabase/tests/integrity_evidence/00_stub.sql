-- Scratch database only: the columns integrity_evidence_counts reads, and the three roles.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
CREATE TABLE public.customer_engagement_events (
  tenant_id text, store_id text, session_id text NOT NULL, event_type text NOT NULL, surface text NOT NULL,
  referrer text, metadata jsonb NOT NULL DEFAULT '{}', occurred_at timestamptz NOT NULL
);
CREATE TABLE public.passport_engagement (
  tenant_id uuid NOT NULL, slug text, session_id text NOT NULL, seconds integer NOT NULL, last_at timestamptz NOT NULL
);
CREATE TABLE public.vehicle_listings (tenant_id uuid, store_id text, slug text);

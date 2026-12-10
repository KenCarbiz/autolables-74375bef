-- DISPOSABLE DATABASE ONLY. Stand-in for the hosted objects the MarketPASS
-- snapshot migrations touch, closer to production than 10_scratch.sql:
--   * the vehicle history foundation (vehicle_instances, custody milestones and
--     the custody writer copied from AutoLabels Staging) via the ownership stub;
--   * dealer_groups / dealer_stores / store_inventory with the columns, checks
--     and unique indexes of drizzle 0006 that the RPCs depend on;
--   * hosted default privileges: Supabase grants new public tables and
--     functions to anon/authenticated/service_role, and Lovable Cloud gives
--     sandbox_exec (BYPASSRLS) SELECT+INSERT on new tables.
\ir ../autofilm_ownership/foundation_stub.sql
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN CREATE ROLE sandbox_exec NOLOGIN BYPASSRLS; END IF;
END $$;
GRANT sandbox_exec TO CURRENT_USER;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO sandbox_exec;

CREATE TABLE public.dealer_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE RESTRICT,
  name text NOT NULL);
CREATE TABLE public.dealer_stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES public.dealer_groups(id) ON DELETE RESTRICT,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 2 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  subscription_status text NOT NULL DEFAULT 'unsubscribed' CHECK (subscription_status IN ('subscribed','unsubscribed','suspended')));
CREATE TABLE public.store_inventory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES public.dealer_stores(id) ON DELETE RESTRICT,
  group_id uuid NOT NULL REFERENCES public.dealer_groups(id) ON DELETE RESTRICT,
  vin text NOT NULL CHECK (vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  condition text NOT NULL DEFAULT 'new' CHECK (condition IN ('new','used','cpo')),
  year integer, make text, model text, trim text,
  feed_price numeric(12,2) CHECK (feed_price IS NULL OR feed_price > 0),
  feed_price_status text NOT NULL DEFAULT 'unknown' CHECK (feed_price_status IN ('known','unknown','zero')),
  presence text NOT NULL DEFAULT 'present' CHECK (presence IN ('present','missing','retirement_review','retired','transferred')),
  listing_id uuid);
CREATE UNIQUE INDEX store_inventory_store_vin ON public.store_inventory (store_id, vin);
CREATE UNIQUE INDEX store_inventory_group_live_vin ON public.store_inventory (group_id, vin) WHERE presence NOT IN ('retired','transferred');
CREATE UNIQUE INDEX vehicle_instances_one_active_per_tenant_vin ON public.vehicle_instances (tenant_id, vin) WHERE status = 'active';

-- Minimal shapes of the two hosted tables the invalidation triggers watch.
CREATE TABLE public.vehicle_listings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL, slug text NOT NULL UNIQUE,
  price numeric(10,2), view_count integer NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.dealer_profiles (tenant_id uuid PRIMARY KEY, settings jsonb NOT NULL DEFAULT '{}');

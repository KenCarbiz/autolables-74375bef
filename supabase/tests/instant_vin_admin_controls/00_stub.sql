-- Test-only stand-ins for the hosted objects the Instant VIN admin controls read.
-- Roles and default privileges mimic a Supabase project: objects created by
-- the migration owner are granted to anon, authenticated and service_role
-- unless a migration revokes them.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
SET TimeZone = 'UTC';
CREATE EXTENSION IF NOT EXISTS pgcrypto;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text);
-- Supabase's auth.uid(): the sub claim of the request JWT.
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''),
                  (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- 20260410142244: app_role, user_roles, has_role (and the 20260626050347 grant).
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
  role app_role NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$$;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated;

-- 20260417030000: tenants, tenant_members, app_entitlements (columns the functions read).
CREATE TABLE IF NOT EXISTS public.tenants (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL,
  slug                TEXT NOT NULL UNIQUE,
  source              TEXT NOT NULL DEFAULT 'autolabels' CHECK (source IN ('autocurb', 'autolabels', 'manual')),
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.tenant_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'admin', 'manager', 'staff')),
  accepted_at TIMESTAMPTZ,
  UNIQUE (tenant_id, user_id)
);
ALTER TABLE public.tenant_members ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.app_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  app_slug TEXT NOT NULL CHECK (app_slug IN ('autolabels', 'autocurb', 'autoframe', 'autovideo')),
  plan_tier TEXT NOT NULL DEFAULT 'sticker',
  status TEXT NOT NULL DEFAULT 'trial' CHECK (status IN ('trial', 'active', 'canceled', 'past_due', 'paused')),
  UNIQUE (tenant_id, app_slug)
);
ALTER TABLE public.app_entitlements ENABLE ROW LEVEL SECURITY;

-- 20260417000000 + 20260419000000: audit_log with its hash chain.
CREATE TABLE IF NOT EXISTS public.audit_log (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  store_id      TEXT,
  user_id       UUID REFERENCES auth.users(id),
  user_email    TEXT,
  ip_address    TEXT,
  user_agent    TEXT,
  content_hash  TEXT,
  details       JSONB NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS prev_hash TEXT, ADD COLUMN IF NOT EXISTS row_hash TEXT;
CREATE OR REPLACE FUNCTION public._audit_chain_payload(
  _prev_hash TEXT, _action TEXT, _entity_type TEXT, _entity_id TEXT, _store_id TEXT,
  _user_email TEXT, _details JSONB, _created_at TIMESTAMPTZ
) RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(digest(
      coalesce(_prev_hash, 'GENESIS') || '|' || coalesce(_action, '') || '|' || coalesce(_entity_type, '') || '|'
        || coalesce(_entity_id, '') || '|' || coalesce(_store_id, '') || '|' || coalesce(_user_email, '') || '|'
        || coalesce(_details::text, '{}') || '|'
        || to_char(_created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'sha256'), 'hex');
$$;
CREATE OR REPLACE FUNCTION public._audit_chain_before_insert()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _prev TEXT;
BEGIN
  SELECT row_hash INTO _prev FROM public.audit_log
   WHERE coalesce(store_id, '') = coalesce(NEW.store_id, '')
   ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE;
  NEW.prev_hash := _prev;
  NEW.created_at := coalesce(NEW.created_at, now());
  NEW.row_hash := public._audit_chain_payload(_prev, NEW.action, NEW.entity_type, NEW.entity_id, NEW.store_id,
                                              NEW.user_email, NEW.details, NEW.created_at);
  RETURN NEW;
END;
$$;
CREATE TRIGGER audit_log_chain_before_insert BEFORE INSERT ON public.audit_log
  FOR EACH ROW EXECUTE FUNCTION public._audit_chain_before_insert();

-- 20260418100000 + 20261029000000: dealer_profiles with its update triggers.
CREATE OR REPLACE FUNCTION public.update_updated_at_column() RETURNS TRIGGER AS $$
BEGIN NEW.updated_at = now(); RETURN NEW; END;
$$ LANGUAGE plpgsql SET search_path = public;
CREATE TABLE IF NOT EXISTS public.dealer_profiles (
  tenant_id  UUID PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  settings   JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  policy_version integer NOT NULL DEFAULT 1
);
ALTER TABLE public.dealer_profiles ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER update_dealer_profiles_updated_at BEFORE UPDATE ON public.dealer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE FUNCTION public.dealer_profiles_bump_policy_version()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF NEW.settings IS DISTINCT FROM OLD.settings THEN
    NEW.policy_version := coalesce(OLD.policy_version, 1) + 1;
  END IF;
  RETURN NEW;
END;
$function$;
CREATE TRIGGER dealer_profiles_bump_policy_version BEFORE UPDATE ON public.dealer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.dealer_profiles_bump_policy_version();

-- 0093, exactly as applied in production.
\ir ../../../drizzle/migrations/0093_instant_vin_authorization.sql

-- D3 pull ledger v2 column additions (proposed 20261223090000), copied from
-- the shared decision. The v2 functions belong to that migration and are not
-- needed here.
ALTER TABLE public.instant_vin_authorization
  ADD COLUMN emergency_stop boolean NOT NULL DEFAULT false,
  ADD COLUMN emergency_note text,
  ADD COLUMN daily_pull_cap integer NULL CHECK (daily_pull_cap IS NULL OR daily_pull_cap >= 0),
  ADD COLUMN per_tenant_daily_cap integer NULL CHECK (per_tenant_daily_cap IS NULL OR per_tenant_daily_cap >= 0),
  ADD COLUMN duplicate_window_minutes integer NOT NULL DEFAULT 60 CHECK (duplicate_window_minutes BETWEEN 0 AND 10080),
  ADD COLUMN product_autolabels boolean NOT NULL DEFAULT true,
  ADD COLUMN product_autofilm boolean NOT NULL DEFAULT true,
  ADD COLUMN updated_by uuid;
ALTER TABLE public.instant_vin_pulls
  ADD COLUMN product text CHECK (product IN ('autolabels', 'autofilm')),
  ADD COLUMN request_id uuid,
  ADD COLUMN outcome text CHECK (outcome IN ('ok', 'unsupported', 'rate_limited', 'timeout', 'error')),
  ADD COLUMN http_status integer,
  ADD COLUMN latency_ms integer,
  ADD COLUMN finished_at timestamptz;
CREATE UNIQUE INDEX instant_vin_pulls_request_id_key ON public.instant_vin_pulls (request_id) WHERE request_id IS NOT NULL;
CREATE INDEX instant_vin_pulls_tenant_vin_at_idx ON public.instant_vin_pulls (tenant_id, vin, at DESC);

-- Production state reported for 2026-12-22: the owner enabled pulls at 100 a
-- month, 100 per tenant.
UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 100, per_tenant_monthly_cap = 100 WHERE id = 1;

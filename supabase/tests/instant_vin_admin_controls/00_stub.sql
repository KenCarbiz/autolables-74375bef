-- Test-only stand-ins for the hosted objects the Instant VIN proposals touch.
-- Roles and default privileges mimic the production project: objects created
-- by the migration owner are granted to anon, authenticated and service_role
-- with ALL, and to sandbox_exec with SELECT and INSERT (production ACL on the
-- 0093 tables: service_role=arwdDxtm, sandbox_exec=ar), unless a migration
-- revokes them. Never run against a hosted database.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN CREATE ROLE sandbox_exec NOLOGIN; END IF;
END $$;
-- Roles are per cluster: another harness may have created service_role first.
ALTER ROLE service_role BYPASSRLS;
SET TimeZone = 'UTC';
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS dblink;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT ON TABLES TO sandbox_exec;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, sandbox_exec;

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
  role TEXT NOT NULL DEFAULT 'staff',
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

-- drizzle 0006: dealer_stores, a dealer group's rooftops (the columns the
-- functions read, with their production checks; group_id and the feed columns
-- are left out).
CREATE TABLE IF NOT EXISTS public.dealer_stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
  display_name text NOT NULL CHECK (length(trim(display_name)) BETWEEN 2 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  subscription_status text NOT NULL DEFAULT 'unsubscribed' CHECK (subscription_status IN ('subscribed','unsubscribed','suspended')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dealer_stores_tenant_idx ON public.dealer_stores (tenant_id);
ALTER TABLE public.dealer_stores ENABLE ROW LEVEL SECURITY;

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

-- 20260418100000 + 20261029000000: dealer_profiles with its update triggers and admin policies.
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
CREATE POLICY "Platform admins write all dealer profiles" ON public.dealer_profiles FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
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
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.dealer_profiles FROM anon, authenticated;

-- 20260618223400: the platform grid's whole-features writer, as production has it.
CREATE OR REPLACE FUNCTION public.admin_set_tenant_features(_tenant_id uuid, _patch jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'admin only';
  END IF;
  INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by, updated_at)
  VALUES (_tenant_id, _patch, auth.uid(), now())
  ON CONFLICT (tenant_id) DO UPDATE
    SET settings = public.dealer_profiles.settings || _patch,
        updated_by = auth.uid(), updated_at = now();
END;
$$;
GRANT EXECUTE ON FUNCTION public.admin_set_tenant_features(uuid, jsonb) TO authenticated;

-- 20261027205000 + drizzle 0086: the shared provider call ledger (columns read by the admin overview).
CREATE TABLE IF NOT EXISTS public.provider_call_budgets (
  provider              text PRIMARY KEY,
  monthly_call_cap      integer NOT NULL CHECK (monthly_call_cap >= 0),
  reserve_for_essential integer NOT NULL DEFAULT 0 CHECK (reserve_for_essential >= 0),
  enabled               boolean NOT NULL DEFAULT true,
  notes                 text,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.provider_call_budgets (provider, monthly_call_cap, reserve_for_essential, enabled)
VALUES ('marketcheck', 5000, 250, true) ON CONFLICT (provider) DO NOTHING;
CREATE TABLE IF NOT EXISTS public.provider_call_events (
  id                 bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at                 timestamptz NOT NULL DEFAULT now(),
  provider           text NOT NULL,
  product            text NOT NULL,
  caller             text NOT NULL,
  essential          boolean NOT NULL DEFAULT false,
  tenant_id          uuid,
  vin                text,
  outcome            text NOT NULL DEFAULT 'admitted',
  http_status        integer,
  estimated_cost_usd numeric(8,4),
  month_calls_before integer,
  note               text,
  store_id           uuid,
  catalog_product    text,
  gate_version       text,
  CONSTRAINT provider_call_events_outcome_check CHECK (outcome IN (
    'admitted', 'ok', 'no_result', 'refused_quota', 'refused_rate', 'refused_auth',
    'provider_error', 'transport_error', 'budget_denied'))
);
CREATE INDEX IF NOT EXISTS idx_provider_call_events_provider_at ON public.provider_call_events (provider, at DESC);

-- 0093, exactly as applied in production.
\ir ../../../drizzle/migrations/0093_instant_vin_authorization.sql

-- Production state reported for 2026-12-22: the owner enabled pulls at 100 a
-- month, 100 per tenant.
UPDATE public.instant_vin_authorization SET enabled = true, monthly_pull_cap = 100, per_tenant_monthly_cap = 100 WHERE id = 1;

-- merge_dealer_settings exactly as production has it, from the guard's rollback
-- (which also restates the production grants and foreign key, a no-op here).
\ir ../../proposed/20261223090200_instant_vin_settings_guard.rollback.sql

-- The production fingerprint before any proposal, for the rollback checks:
-- privileges as sorted aclexplode sets (aclitem order is not significant),
-- the pulls foreign key, the dealer_profiles triggers and the function bodies.
CREATE SCHEMA baseline;
CREATE VIEW baseline.now_acl AS
  SELECT c.relname AS obj, a.grantee::regrole::text AS grantee, a.privilege_type AS priv
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('instant_vin_pulls', 'instant_vin_authorization', 'instant_vin_pulls_id_seq', 'dealer_profiles')
  UNION ALL
  SELECT p.oid::regprocedure::text, a.grantee::regrole::text, a.privilege_type
    FROM pg_proc p CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.oid IN ('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure, 'public.merge_dealer_settings(uuid,jsonb)'::regprocedure);
CREATE VIEW baseline.now_shape AS
  SELECT 'fk' AS kind, conname || ':' || confdeltype::text AS item FROM pg_constraint
   WHERE conrelid = 'public.instant_vin_pulls'::regclass AND contype = 'f'
  UNION ALL
  SELECT 'trigger', tgname FROM pg_trigger WHERE tgrelid = 'public.dealer_profiles'::regclass AND NOT tgisinternal
  UNION ALL
  SELECT 'trigger', tgname FROM pg_trigger WHERE tgrelid = 'public.instant_vin_authorization'::regclass AND NOT tgisinternal
  UNION ALL
  SELECT 'md5', p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) FROM pg_proc p
   WHERE p.oid IN ('public.instant_vin_authorize_pull(uuid,text,text)'::regprocedure, 'public.merge_dealer_settings(uuid,jsonb)'::regprocedure);
CREATE TABLE baseline.acl AS SELECT * FROM baseline.now_acl;
CREATE TABLE baseline.shape AS SELECT * FROM baseline.now_shape;

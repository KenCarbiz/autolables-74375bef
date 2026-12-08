-- Minimal stand-in for the hosted objects the isolation migration reads or
-- redefines. Test-only. Shapes follow the generated types and the vehicle
-- history foundation (custody episodes, reappearance reviews).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE TABLE public.user_roles (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, role public.app_role NOT NULL);
CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE TABLE public.tenants (id uuid PRIMARY KEY, name text);
CREATE TABLE public.tenant_members (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, entity_type text, entity_id text,
  store_id text, user_id uuid, details jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.dealer_profiles (tenant_id uuid PRIMARY KEY, settings jsonb DEFAULT '{}');
CREATE TABLE public.user_notifications (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, user_id uuid, type text,
  dedupe_key text UNIQUE, vin text, payload jsonb);
CREATE TABLE public.vehicle_listings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, status text DEFAULT 'published',
  condition text DEFAULT 'used', recall_status text, archived_at timestamptz, archive_reason text, created_at timestamptz DEFAULT now());
CREATE TABLE public.vehicles (vin text PRIMARY KEY, created_at timestamptz DEFAULT now());
CREATE TABLE public.vehicle_instances (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL REFERENCES public.vehicles(vin),
  store_id uuid, listing_id uuid, opened_reason text NOT NULL DEFAULT 'initial', custody_state text NOT NULL DEFAULT 'in_stock',
  status text NOT NULL DEFAULT 'active', previous_instance_id uuid, disposition text, disposed_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE UNIQUE INDEX vehicle_instances_one_active_per_tenant_vin ON public.vehicle_instances (tenant_id, vin) WHERE status = 'active';
CREATE TABLE public.vehicle_reappearance_reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, store_id uuid,
  vin text NOT NULL, listing_id uuid, prior_instance_id uuid, prior_custody_state text, detected_source text NOT NULL, detected_ref text,
  detected_at timestamptz DEFAULT now(), status text NOT NULL DEFAULT 'open', decision text, resulting_instance_id uuid);
CREATE UNIQUE INDEX vehicle_reappearance_one_open ON public.vehicle_reappearance_reviews (tenant_id, vin) WHERE status = 'open';
CREATE TABLE public.vehicle_lifecycle (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_id uuid, vin text,
  state text, state_changed_by uuid, gate_reason text, retail_ready_at timestamptz);
CREATE TABLE public.safety_inspections (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, status text, result text,
  inspection_state text, signed_at timestamptz, licensee_certified_at timestamptz, created_by uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.safety_inspection_item_failures (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, repair_state text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.service_requests (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, is_safety boolean, status text,
  inspection_item_id uuid, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.install_proofs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, product_name text,
  is_verified boolean, created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, products_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE public.vehicle_delivery_clearance (tenant_id uuid, vin text, state text, reason_codes text[], computed_at timestamptz,
  PRIMARY KEY (tenant_id, vin));
CREATE FUNCTION public.k208_authority_configured(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.k208_signer_allowed(uuid, uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;
CREATE FUNCTION public.get_ready_blocks_finalize(_tenant_id uuid, _vin text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;

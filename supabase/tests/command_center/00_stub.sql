-- Stand-in schema for the Command Center migration. Test-only.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE FUNCTION public.vehicle_instance_is_platform_operator() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('test.operator', true), '') = 'on' $$;
CREATE TABLE public.vehicle_listings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, status text);
CREATE TABLE public.vehicle_lifecycle (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_id uuid DEFAULT gen_random_uuid(),
  vin text, state text, state_changed_at timestamptz DEFAULT now(), gate_reason text);
CREATE TABLE public.vehicle_delivery_clearance (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, state text,
  reason_codes text[] DEFAULT '{}', computed_at timestamptz DEFAULT now());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, lifecycle_status text,
  delivered_at timestamptz, customer_signed_at timestamptz, revision_required_at timestamptz, revision_reason text,
  revised_from_id uuid, price_verification_status text, price_verification_delta numeric);
CREATE TABLE public.deal_price_reconciliations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, addendum_id uuid,
  vin text, outcome text, blocks_finalization boolean, created_at timestamptz DEFAULT clock_timestamp());
CREATE VIEW public.deal_reconsent_required AS
  SELECT a.tenant_id, a.vehicle_vin AS vin, a.id AS addendum_id, a.revision_required_at, a.revision_reason
    FROM public.addendums a
   WHERE a.customer_signed_at IS NOT NULL AND a.revision_required_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.addendums r WHERE r.revised_from_id = a.id AND r.customer_signed_at IS NOT NULL);
CREATE TABLE public.vehicle_reappearance_reviews (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text,
  status text, detected_at timestamptz DEFAULT now());
CREATE TABLE public.install_blocks (tenant_id uuid, vin text);
CREATE FUNCTION public.installs_block_finalize(_tenant_id uuid, _vin text) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT EXISTS (SELECT 1 FROM public.install_blocks WHERE tenant_id = _tenant_id AND vin = upper(_vin)) $$;
CREATE TABLE public.dealer_stores (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL);
CREATE TABLE public.inventory_store_snapshots (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid, status text,
  reason text, created_at timestamptz DEFAULT now());

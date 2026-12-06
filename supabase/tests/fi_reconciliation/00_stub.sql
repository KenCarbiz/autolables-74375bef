-- Stand-in schema for the F&I reconciliation migration (built on the A4
-- evidence-integrity stub). Test-only.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public, extensions TO anon, authenticated, service_role;
CREATE TABLE public.tenants (id uuid PRIMARY KEY);
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE FUNCTION public.vehicle_instance_is_platform_operator() RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('test.operator', true), '') = 'on' $$;
CREATE TABLE public.signature_evidence (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text,
  role text NOT NULL, signer_name text, signed_at timestamptz, ip_address text, metadata jsonb NOT NULL DEFAULT '{}',
  vehicle_instance_id uuid, vehicle_instance_link text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.install_proofs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text NOT NULL,
  product_name text, installer_ip text, is_verified boolean, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.evidence_receipts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  chain_root text NOT NULL, manifest jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.advertised_prices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE, vin text NOT NULL,
  advertised_price numeric(10,2) NOT NULL, snapshot_at timestamptz NOT NULL DEFAULT now(), listing_promotion text,
  listing_promotion_detail jsonb, captured_method text, source_channel text, captured_at timestamptz DEFAULT now(), vehicle_instance_id uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, revised_from_id uuid);
CREATE TABLE public.vehicle_delivery_clearance (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  state text NOT NULL, reason_codes text[] NOT NULL DEFAULT '{}', computed_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, vin));
CREATE FUNCTION public.recompute_delivery_clearance(p_tenant_id uuid, p_vin text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.vehicle_delivery_clearance AS c (tenant_id, vin, state) VALUES (p_tenant_id, upper(p_vin), 'cleared_for_delivery')
  ON CONFLICT (tenant_id, vin) DO UPDATE SET state = 'cleared_for_delivery', reason_codes = '{}', computed_at = now();
  RETURN '{}'::jsonb;
END $$;
CREATE TABLE public.addendum_signings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  addendum_id uuid REFERENCES public.addendums(id) ON DELETE SET NULL, deal_token_id uuid, vehicle_listing_id uuid,
  prep_sign_off_id uuid, vin text, signer_type text NOT NULL, signer_name text, ip_address text, content_hash text,
  canonical_payload jsonb, return_status text, return_requested_at timestamptz, return_completed_at timestamptz,
  return_reason text, return_restocking_fee numeric, signed_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, details jsonb,
  prev_hash text, row_hash text, created_at timestamptz DEFAULT now());
CREATE TABLE public.deal_versions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  terms_hash text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.consent_item_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  deal_version_id uuid NOT NULL REFERENCES public.deal_versions(id), item_key text, decision text, decided_at timestamptz NOT NULL DEFAULT now());
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
CREATE FUNCTION public.vehicle_instance_isolation_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS
  $$ SELECT coalesce(current_setting('test.enforced', true), '') = 'on' $$;
CREATE FUNCTION public.active_vehicle_instance(uuid, text) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('test.instance', true), '')::uuid $$;

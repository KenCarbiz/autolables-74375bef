-- Stand-in schema for the E6 deal-records migration, built from the
-- deal-consent and F&I reconciliation stubs. Test-only.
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
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, entity_type text, entity_id text,
  store_id text, user_id uuid, content_hash text, ip_address text, user_agent text, details jsonb,
  prev_hash text, row_hash text, created_at timestamptz DEFAULT now());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, vehicle_state text,
  vehicle_price numeric, selling_price numeric, financing_input jsonb, products_snapshot jsonb, status text DEFAULT 'ready',
  signing_token uuid DEFAULT gen_random_uuid(), price_verified boolean DEFAULT true, price_verification_status text,
  customer_name text, cobuyer_name text, cobuyer_signature_data text,
  cobuyer_signature_type text CHECK (cobuyer_signature_type = ANY (ARRAY['draw'::text, 'type'::text])), cobuyer_signed_at timestamptz,
  customer_signature_data text,
  customer_signature_type text CHECK (customer_signature_type = ANY (ARRAY['draw'::text, 'type'::text])), customer_signed_at timestamptz,
  employee_signature_type text CHECK (employee_signature_type = ANY (ARRAY['draw'::text, 'type'::text])),
  content_hash text, esign_consent jsonb, user_agent text, customer_ip text, signing_location jsonb,
  revised_from_id uuid, revision_required_at timestamptz, revision_reason text);
CREATE TABLE public.deal_signing_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, token text, status text,
  expires_at timestamptz, vehicle_payload jsonb, signed_payload jsonb, content_hash text, customer_ip text, user_agent text,
  esign_consent jsonb, signed_at timestamptz, updated_at timestamptz);
CREATE TABLE public.addendum_signings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, addendum_id uuid, deal_token_id uuid,
  vin text, signer_type text NOT NULL, signer_name text, signer_email text, signer_phone text, signature_data text,
  signature_type text CHECK (signature_type = ANY (ARRAY['draw'::text, 'type'::text])),
  ip_address text, user_agent text, signing_location jsonb, content_hash text, esign_consent jsonb, canonical_payload jsonb,
  acknowledgments jsonb NOT NULL DEFAULT '{}', delivery_mileage integer, price_overrides jsonb, signed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.signature_evidence (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text,
  role text NOT NULL, signer_name text, signed_at timestamptz, ip_address text, metadata jsonb NOT NULL DEFAULT '{}',
  vehicle_instance_id uuid, vehicle_instance_link text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.install_proofs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text NOT NULL,
  product_name text, installer_ip text, is_verified boolean, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.evidence_receipts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  chain_root text NOT NULL, manifest jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.advertised_prices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  advertised_price numeric(10,2) NOT NULL, snapshot_at timestamptz NOT NULL DEFAULT now(), listing_promotion text,
  listing_promotion_detail jsonb, captured_method text, source_channel text, captured_at timestamptz DEFAULT now(),
  vehicle_instance_id uuid, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.vehicle_delivery_clearance (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  state text NOT NULL, reason_codes text[] NOT NULL DEFAULT '{}', computed_at timestamptz NOT NULL DEFAULT now(), UNIQUE (tenant_id, vin));
CREATE FUNCTION public.recompute_delivery_clearance(p_tenant_id uuid, p_vin text) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.vehicle_delivery_clearance AS c (tenant_id, vin, state) VALUES (p_tenant_id, upper(p_vin), 'cleared_for_delivery')
  ON CONFLICT (tenant_id, vin) DO UPDATE SET state = 'cleared_for_delivery', reason_codes = '{}', computed_at = now();
  RETURN '{}'::jsonb;
END $$;
CREATE FUNCTION public.tenant_price_verification_on(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.get_ready_blocks_finalize(uuid, text) RETURNS boolean LANGUAGE sql AS $$
  SELECT coalesce(current_setting('test.safety_block', true), '') = 'on' $$;
CREATE FUNCTION public.vehicle_instance_isolation_enforced(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.active_vehicle_instance(uuid, text) RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('test.instance', true), '')::uuid $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
-- The hosted signed-addendum guard, as it was before 20261207090000.
CREATE TYPE public.app_role AS ENUM ('admin', 'user');
CREATE FUNCTION public.has_role(uuid, public.app_role) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE FUNCTION public.block_signed_addendum_update() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.allow_lifecycle_update', true) = 'on' THEN RETURN NEW; END IF;
  IF public.has_role(auth.uid(), 'admin'::public.app_role) THEN RETURN NEW; END IF;
  IF (OLD.status = 'signed' OR OLD.customer_signed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Signed addendum is immutable (id %)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER trg_block_signed_addendum BEFORE UPDATE ON public.addendums FOR EACH ROW EXECUTE FUNCTION public.block_signed_addendum_update();

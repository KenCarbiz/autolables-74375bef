-- Stand-ins for the hosted objects, in the hosted shape that matters here:
-- install_proofs.is_verified is a stored GENERATED column, and the real
-- evidence-integrity migration guards the table. Test-only.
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
  product_name text, installer_ip text, photo_path text, installer_signature_data text,
  is_verified boolean GENERATED ALWAYS AS (photo_path IS NOT NULL AND photo_path <> '' AND installer_signature_data IS NOT NULL AND installer_signature_data <> '') STORED,
  vehicle_instance_id uuid, vehicle_instance_link text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.evidence_receipts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL, vin text NOT NULL,
  chain_root text NOT NULL, manifest jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.advertised_prices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE, vin text NOT NULL,
  advertised_price numeric(10,2) NOT NULL, snapshot_at timestamptz NOT NULL DEFAULT now(), listing_promotion text,
  listing_promotion_detail jsonb, captured_method text, source_channel text, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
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
ALTER TABLE public.install_proofs ADD COLUMN product_id uuid, ADD COLUMN installer_name text, ADD COLUMN installer_company text,
  ADD COLUMN installed_at timestamptz, ADD COLUMN notes text, ADD COLUMN installer_signature_type text,
  ADD COLUMN verified_at timestamptz, ADD COLUMN source text;
ALTER TABLE public.audit_log ADD COLUMN entity_type text, ADD COLUMN entity_id text, ADD COLUMN store_id text, ADD COLUMN user_id uuid;
CREATE FUNCTION public.tenant_role_in(p_tenant_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = p_tenant_id
     AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
     AND lower(trim(coalesce(tm.role, ''))) = ANY (p_roles));
$f$;
CREATE TABLE public.dealer_profiles (tenant_id uuid PRIMARY KEY, settings jsonb DEFAULT '{}');
-- installs_block_finalize reduced to its is_verified rule.
CREATE FUNCTION public.line_cleared(p_tenant uuid, p_vin text, p_name text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.install_proofs ip WHERE ip.tenant_id = p_tenant AND upper(ip.vehicle_vin) = upper(p_vin)
    AND ip.is_verified = true AND lower(btrim(ip.product_name)) = lower(btrim(p_name))) $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;

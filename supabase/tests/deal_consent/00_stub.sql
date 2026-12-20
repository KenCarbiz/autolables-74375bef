-- Minimal stand-in for the hosted objects the deal-consent migration reads
-- or redefines. Test-only. pgcrypto lives in schema extensions, as hosted.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
CREATE SCHEMA extensions;
CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public, extensions TO anon, authenticated;
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, entity_type text, entity_id text,
  store_id text, user_id uuid, content_hash text, ip_address text, user_agent text, details jsonb, created_at timestamptz DEFAULT now());
CREATE TABLE public.addendums (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, vehicle_state text,
  vehicle_price numeric, selling_price numeric, financing_input jsonb, products_snapshot jsonb, status text DEFAULT 'ready',
  signing_token uuid DEFAULT gen_random_uuid(), price_verified boolean DEFAULT true, price_verification_status text,
  customer_name text, cobuyer_name text, cobuyer_signature_data text, cobuyer_signature_type text, cobuyer_signed_at timestamptz, customer_signature_data text, customer_signature_type text, customer_signed_at timestamptz,
  content_hash text, esign_consent jsonb, user_agent text, customer_ip text, signing_location jsonb,
  revised_from_id uuid, revision_required_at timestamptz, revision_reason text);
CREATE TABLE public.deal_signing_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, token text, status text,
  expires_at timestamptz, vehicle_payload jsonb, signed_payload jsonb, content_hash text, customer_ip text, user_agent text,
  esign_consent jsonb, signed_at timestamptz, updated_at timestamptz);
CREATE TABLE public.addendum_signings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, addendum_id uuid, deal_token_id uuid,
  vin text, signer_type text, signer_name text, signer_email text, signer_phone text, signature_data text, signature_type text,
  ip_address text, user_agent text, signing_location jsonb, content_hash text, esign_consent jsonb, canonical_payload jsonb,
  acknowledgments jsonb, delivery_mileage integer, price_overrides jsonb, signed_at timestamptz DEFAULT now());
CREATE FUNCTION public.tenant_price_verification_on(uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.get_ready_blocks_finalize(uuid, text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
CREATE FUNCTION public.active_vehicle_instance(uuid, text) RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;

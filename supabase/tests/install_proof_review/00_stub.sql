-- Test-only stand-ins for the hosted objects the install proof review reads.
-- install_proofs has the hosted column set, with is_verified generated from
-- the photo and the installer signature as on staging and production (the
-- first fixture declared it a plain boolean, which hid the defect).
-- installs_block_finalize is reduced to its is_verified rule (line_cleared).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
CREATE TABLE public.tenants (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE FUNCTION public.tenant_role_in(p_tenant_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = p_tenant_id
     AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
     AND lower(trim(coalesce(tm.role, ''))) = ANY (p_roles));
$f$;
CREATE FUNCTION public.vehicle_instance_is_platform_operator() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE public.dealer_profiles (tenant_id uuid PRIMARY KEY, settings jsonb DEFAULT '{}');
CREATE TABLE public.install_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text, product_id uuid, product_name text,
  installer_name text, installer_company text, installed_at timestamptz, photo_path text, notes text,
  created_at timestamptz DEFAULT now(), installer_signature_data text, installer_signature_type text, installer_ip text,
  verified_at timestamptz,
  is_verified boolean GENERATED ALWAYS AS (photo_path IS NOT NULL AND photo_path <> ''
    AND installer_signature_data IS NOT NULL AND installer_signature_data <> '') STORED,
  source text, vehicle_instance_id uuid, vehicle_instance_link text, server_ip text, server_ip_source text);
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, entity_type text, entity_id text,
  store_id text, user_id uuid, details jsonb, created_at timestamptz DEFAULT now(), prev_hash text, row_hash text);
CREATE TABLE public.vehicle_listings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text, slug text);
CREATE FUNCTION public.line_cleared(p_tenant uuid, p_vin text, p_name text) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.install_proofs ip WHERE ip.tenant_id = p_tenant AND upper(ip.vehicle_vin) = upper(p_vin)
    AND ip.is_verified = true AND lower(btrim(ip.product_name)) = lower(btrim(p_name))) $$;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT INSERT ON public.install_proofs TO anon, authenticated;

-- Minimal stand-in for the hosted objects the install-proof migration touches.
-- Test-only; mirrors the shapes created by 20260615234009 and 20260618011448.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated;
CREATE SCHEMA storage;
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text);
CREATE TABLE public.vehicle_listings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text,
  install_token uuid NOT NULL DEFAULT gen_random_uuid());
CREATE TABLE public.products (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL,
  sort_order int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true, tenant_id uuid);
CREATE TABLE public.install_proofs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_vin text NOT NULL,
  product_id uuid, product_name text, installer_name text, installer_company text, installed_at timestamptz,
  photo_path text, notes text, created_at timestamptz NOT NULL DEFAULT now(),
  installer_signature_data text, installer_signature_type text, installer_ip text, verified_at timestamptz);
CREATE FUNCTION public.record_install_proof(
  _install_token uuid, _product_id uuid, _product_name text, _installer_name text, _installer_company text,
  _installed_at timestamptz, _photo_path text, _notes text DEFAULT NULL
) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$ SELECT gen_random_uuid() $$;
GRANT EXECUTE ON FUNCTION public.record_install_proof(uuid,uuid,text,text,text,timestamptz,text,text) TO anon, authenticated;

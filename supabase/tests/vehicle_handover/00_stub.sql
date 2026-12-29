-- Minimal stand-ins for the hosted objects record_vehicle_handover reads.
-- Test-only. The signed-addendum guard is a copy of the hosted trigger, so the
-- run proves the RPC's lifecycle bypass and that a plain client update is refused.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated;
CREATE TABLE public.tenant_members (tenant_id uuid, user_id uuid, role text, accepted_at timestamptz DEFAULT now());
CREATE FUNCTION public.tenant_role_in(p_tenant_id uuid, p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $f$
  SELECT EXISTS (SELECT 1 FROM public.tenant_members tm WHERE tm.tenant_id = p_tenant_id
     AND tm.user_id = (SELECT auth.uid()) AND tm.accepted_at IS NOT NULL
     AND lower(trim(coalesce(tm.role, ''))) = ANY (p_roles));
$f$;
CREATE TABLE public.vehicle_instances (id uuid PRIMARY KEY, tenant_id uuid, vin text, status text DEFAULT 'active',
  created_at timestamptz DEFAULT clock_timestamp());
CREATE FUNCTION public.active_vehicle_instance(p_tenant uuid, p_vin text) RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT id FROM public.vehicle_instances WHERE tenant_id = p_tenant AND vin = upper(trim(coalesce(p_vin, '')))
     AND status = 'active' ORDER BY created_at DESC LIMIT 1 $$;
CREATE TABLE public.addendums (id uuid PRIMARY KEY, tenant_id uuid, vehicle_vin text, status text, customer_signed_at timestamptz,
  revision_required_at timestamptz, revised_from_id uuid, vehicle_instance_id uuid, delivered_at timestamptz, delivered_by text);
CREATE FUNCTION public.addendum_lineage_root(p_addendum_id uuid) RETURNS uuid LANGUAGE sql STABLE AS $$
  WITH RECURSIVE up AS (SELECT id, revised_from_id, 0 AS depth FROM public.addendums WHERE id = p_addendum_id
    UNION ALL SELECT a.id, a.revised_from_id, up.depth + 1 FROM public.addendums a JOIN up ON a.id = up.revised_from_id WHERE up.depth < 50)
  SELECT id FROM up ORDER BY depth DESC LIMIT 1 $$;
CREATE FUNCTION public.block_signed_addendum_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_lifecycle_update', true) = 'on' THEN RETURN NEW; END IF;
  IF OLD.status = 'signed' OR OLD.customer_signed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Signed addendum is immutable (id %)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_block_signed_addendum BEFORE UPDATE ON public.addendums FOR EACH ROW EXECUTE FUNCTION public.block_signed_addendum_update();
CREATE TABLE public.deal_versions (id uuid PRIMARY KEY, tenant_id uuid, vin text, lineage_root_id uuid, version_no int);
CREATE TABLE public.addendum_signings (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), deal_version_id uuid, signer_type text);
CREATE TABLE public.vehicle_delivery_clearance (tenant_id uuid, vin text, state text, vehicle_instance_id uuid,
  computed_at timestamptz DEFAULT now(), UNIQUE (tenant_id, vin));
CREATE TABLE public.vehicle_files (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, vin text,
  deal_status text DEFAULT 'signed', sold_at timestamptz);
CREATE TABLE public.audit_log (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), action text, entity_type text, entity_id text,
  user_id uuid, details jsonb, created_at timestamptz DEFAULT now());
GRANT SELECT, UPDATE ON ALL TABLES IN SCHEMA public TO authenticated;

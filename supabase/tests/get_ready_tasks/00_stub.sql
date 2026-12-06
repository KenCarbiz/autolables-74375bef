-- Test-only stand-ins, applied after the vehicle_instance_isolation stub and
-- before 20261206210000 (so get_ready_records gains its episode columns and
-- triggers the same way the hosted table did).
CREATE TABLE public.get_ready_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid, store_id text, vin text NOT NULL, ymm text, stock_number text,
  condition text DEFAULT 'used', status text NOT NULL DEFAULT 'pending', items jsonb NOT NULL DEFAULT '[]'::jsonb,
  accessories_to_install jsonb DEFAULT '[]'::jsonb, inspection_required boolean DEFAULT true, inspection_complete boolean DEFAULT false,
  inspection_date timestamptz, inspection_by text, inspection_signature_data text, autocurb_inspection_id text,
  assigned_technician text NOT NULL DEFAULT '', ro_number text NOT NULL DEFAULT '', acquired_date date, get_ready_start_date timestamptz DEFAULT now(),
  get_ready_complete_date timestamptz, inventory_date timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz DEFAULT now());
CREATE UNIQUE INDEX uniq_get_ready_tenant_store_vin ON public.get_ready_records (tenant_id, coalesce(store_id, ''), vin);
CREATE TABLE public.get_ready_invoices (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  get_ready_record_id uuid REFERENCES public.get_ready_records(id) ON DELETE CASCADE);

-- Same contract as the hosted function: idempotent on (tenant, vin).
CREATE FUNCTION public.create_draft_get_ready(p_tenant_id uuid, p_vin text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v uuid;
BEGIN
  SELECT id INTO v FROM public.get_ready_records WHERE tenant_id = p_tenant_id AND vin = upper(p_vin);
  IF v IS NOT NULL THEN RETURN v; END IF;
  INSERT INTO public.get_ready_records (tenant_id, vin, items) VALUES (p_tenant_id, upper(p_vin), jsonb_build_array(
    jsonb_build_object('id', gen_random_uuid()::text, 'department', 'service', 'label', 'K-208', 'status', 'pending'),
    jsonb_build_object('id', gen_random_uuid()::text, 'department', 'detail', 'label', 'Full detail', 'status', 'pending')))
  RETURNING id INTO v;
  RETURN v;
END $$;

CREATE FUNCTION public.command_center_departments_for(p_tenant uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role text;
BEGIN
  IF public.vehicle_instance_is_platform_operator() THEN
    RETURN ARRAY['inventory','used_car_manager','service','detail','sales','finance','compliance'];
  END IF;
  SELECT lower(trim(m.role)) INTO v_role FROM public.tenant_members m
   WHERE m.tenant_id = p_tenant AND m.user_id = (SELECT auth.uid()) AND m.accepted_at IS NOT NULL
   ORDER BY m.accepted_at LIMIT 1;
  IF v_role IS NULL THEN RETURN NULL; END IF;
  RETURN CASE
    WHEN v_role IN ('owner','admin','general_manager','gsm','used_car_manager','inventory_manager','compliance')
      THEN ARRAY['inventory','used_car_manager','service','detail','sales','finance','compliance']
    WHEN v_role IN ('service_manager','service_advisor','service_writer','technician') THEN ARRAY['service']
    WHEN v_role IN ('detail','third_party_vendor') THEN ARRAY['detail']
    WHEN v_role IN ('sales_manager','salesperson','manager') THEN ARRAY['sales','finance']
    WHEN v_role IN ('finance','finance_manager','office','biller') THEN ARRAY['finance']
    ELSE ARRAY[]::text[] END;
END $$;

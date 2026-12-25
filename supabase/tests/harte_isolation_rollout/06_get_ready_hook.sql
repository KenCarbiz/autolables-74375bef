CREATE FUNCTION public.get_ready_open_episode(p_tenant uuid, p_vin text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_inst uuid; g uuid;
BEGIN
  SELECT id INTO v_inst FROM public.vehicle_instances WHERE tenant_id = p_tenant AND vin = upper(trim(p_vin)) AND status = 'active';
  SELECT id INTO g FROM public.get_ready_records WHERE tenant_id = p_tenant AND upper(vin) = upper(trim(p_vin)) ORDER BY created_at LIMIT 1;
  IF v_inst IS NULL OR g IS NULL THEN RETURN '{}'; END IF;
  PERFORM set_config('vehicle_instance.relink', 'on', true);
  UPDATE public.get_ready_records SET vehicle_instance_id = v_inst, vehicle_instance_link = 'relinked' WHERE id = g;
  PERFORM set_config('vehicle_instance.relink', '', true);
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id) VALUES ('get_ready_linked_to_episode', 'get_ready_record', g::text, p_tenant::text);
  RETURN '{}';
END $$;
CREATE FUNCTION public.get_ready_on_episode_trigger() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    PERFORM public.get_ready_open_episode(NEW.tenant_id, NEW.vin);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER trg_get_ready_on_episode AFTER INSERT OR UPDATE OF status ON public.vehicle_instances
  FOR EACH ROW EXECUTE FUNCTION public.get_ready_on_episode_trigger();

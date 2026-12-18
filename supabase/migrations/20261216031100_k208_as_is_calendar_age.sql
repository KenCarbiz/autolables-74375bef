-- PA 26-100 §28: January 1 of the designated model year controls.
-- Application policy: neither K-208 As-Is box may be selected before ten years.
-- This migration does not update historical inspections or documents.
CREATE OR REPLACE FUNCTION public.k208_as_is_calendar_age_ok(p_year text, p_date date)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE WHEN trim(p_year) ~ '^[0-9]{4}$' AND p_date IS NOT NULL
      THEN trim(p_year)::int >= 1900 AND extract(year FROM p_date)::int - trim(p_year)::int >= 10
      ELSE false END;
$$;

CREATE OR REPLACE FUNCTION public.k208_vehicle_as_is_eligible(p_tenant uuid, p_vin text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce(count(*) > 0
        AND count(DISTINCT trim(year)) = 1
        AND bool_and(public.k208_as_is_calendar_age_ok(year, (statement_timestamp() AT TIME ZONE 'America/New_York')::date)), false)
    FROM public.vehicle_files
    WHERE tenant_id = p_tenant AND vin = p_vin;
$$;
REVOKE ALL ON FUNCTION public.k208_vehicle_as_is_eligible(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_k208_as_is_calendar_age()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF upper(regexp_replace(coalesce(NEW.form_type, ''), '[^a-zA-Z0-9]', '', 'g')) NOT IN ('CTK208', 'K208') OR NEW.result_initial IS NULL
       OR NEW.result_initial NOT IN ('B', 'C') THEN RETURN NEW; END IF;
    IF NOT public.k208_vehicle_as_is_eligible(NEW.tenant_id, NEW.vin) THEN
        RAISE EXCEPTION 'k208_as_is_requires_verified_model_year_at_least_ten_calendar_years';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_k208_as_is_calendar_age() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_k208_as_is_calendar_age ON public.safety_inspections;
CREATE TRIGGER trg_k208_as_is_calendar_age
  BEFORE INSERT OR UPDATE OF result_initial, form_type, tenant_id, vin, status, signed_at, licensee_certified_at, buyer_signed_at
  ON public.safety_inspections FOR EACH ROW EXECUTE FUNCTION public.enforce_k208_as_is_calendar_age();

-- Also gate new publication of a legacy draft or inspection; the separately
-- installed newest-signed-inspection gate remains in force.
CREATE OR REPLACE FUNCTION public.enforce_k208_publish_as_is_calendar_age()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_vin text; v_initial text;
BEGIN
    IF NEW.document_type IS DISTINCT FROM 'k208' OR NEW.document_status IS DISTINCT FROM 'published'
       THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
        IF OLD.document_status IS NOT DISTINCT FROM 'published'
           AND OLD.data_snapshot IS NOT DISTINCT FROM NEW.data_snapshot
           AND OLD.vehicle_id IS NOT DISTINCT FROM NEW.vehicle_id
           AND OLD.tenant_id IS NOT DISTINCT FROM NEW.tenant_id THEN RETURN NEW; END IF;
    END IF;
    SELECT vin INTO v_vin FROM public.vehicle_listings
      WHERE id = NEW.vehicle_id AND tenant_id = NEW.tenant_id;
    SELECT result_initial INTO v_initial FROM public.safety_inspections
      WHERE tenant_id = NEW.tenant_id AND vin = v_vin AND status = 'signed'
      ORDER BY signed_at DESC NULLS LAST, created_at DESC LIMIT 1;
    IF (v_initial IN ('B', 'C') OR NEW.data_snapshot->>'result_initial' IN ('B', 'C'))
       AND NOT public.k208_vehicle_as_is_eligible(NEW.tenant_id, v_vin) THEN
        RAISE EXCEPTION 'k208_as_is_requires_verified_model_year_at_least_ten_calendar_years';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_k208_publish_as_is_calendar_age() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_k208_publish_as_is_calendar_age ON public.generated_documents;
CREATE TRIGGER trg_k208_publish_as_is_calendar_age
  BEFORE INSERT OR UPDATE OF document_status, data_snapshot, vehicle_id, tenant_id
  ON public.generated_documents FOR EACH ROW EXECUTE FUNCTION public.enforce_k208_publish_as_is_calendar_age();

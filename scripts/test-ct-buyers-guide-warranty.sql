\set ON_ERROR_STOP on
BEGIN;
-- Dedicated disposable database only; nothing is preserved after this script.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE TABLE public.vehicle_listings (id uuid DEFAULT gen_random_uuid(), tenant_id uuid, vin text, condition text, price numeric, ymm text, mileage int);
CREATE TABLE public.vehicle_files (tenant_id uuid, vin text, year text, make text, model text, mileage int);
CREATE TABLE public.dealer_profiles (tenant_id uuid, settings jsonb);
CREATE TABLE public.generated_documents (id uuid DEFAULT gen_random_uuid(), tenant_id uuid, vehicle_id uuid, template_id text, document_type text, document_status text, version int, data_snapshot jsonb);
CREATE FUNCTION public.assert_tenant_member_or_service(uuid) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END; $$;
\ir ../supabase/migrations/20261216021000_ct_buyers_guide_warranty.sql
DO $$
DECLARE
  ct uuid := gen_random_uuid();
  ny uuid := gen_random_uuid();
  yr int := extract(year FROM now() AT TIME ZONE 'America/New_York');
  id_found uuid;
  saved_id uuid := gen_random_uuid();
  row_data jsonb;
  rec record;
BEGIN
  INSERT INTO public.dealer_profiles VALUES
    (ct, '{"dealer_state":"CT","default_ftc_warranty":"as-is"}'),
    (ny, '{"dealer_state":"NY"}');
  FOR rec IN SELECT * FROM (VALUES
    ('LOW',ct,'used',2999,(yr-9)::text,'warranty',3000),
    ('MID',ct,'cpo',4999,(yr-9)::text,'warranty',3000),
    ('OLDER',ct,'used',6500,(yr-10)::text,'implied',0),
    ('UNKNOWN',ct,'used',6500,(yr-9)::text || 'x','implied',0),
    ('NY',ny,'used',1000,(yr-5)::text,'as-is',0)
  ) AS v(vin, tenant, condition, price, model_year, box, miles)
  LOOP
    INSERT INTO public.vehicle_listings (tenant_id,vin,condition,price,mileage) VALUES (rec.tenant,rec.vin,rec.condition,rec.price,10000);
    INSERT INTO public.vehicle_files (tenant_id,vin,year,mileage) VALUES (rec.tenant,rec.vin,rec.model_year,10000);
    id_found := public.create_draft_buyers_guide(rec.tenant,rec.vin);
    SELECT data_snapshot INTO row_data FROM public.generated_documents WHERE id=id_found AND document_status='draft';
    IF row_data->>'box' IS DISTINCT FROM rec.box
       OR (row_data->>'min_miles')::int IS DISTINCT FROM rec.miles
       OR (rec.miles=3000 AND ((row_data->>'min_duration_days')::int IS DISTINCT FROM 60 OR (row_data->>'min_pct')::int IS DISTINCT FROM 100))
    THEN RAISE EXCEPTION 'Unexpected draft policy for %: %', rec.vin, row_data; END IF;
  END LOOP;
  INSERT INTO public.vehicle_listings (tenant_id,vin,condition) VALUES(ct,'HISTORICAL','used');
  INSERT INTO public.generated_documents (id,tenant_id,vehicle_id,document_type,document_status,data_snapshot)
  SELECT saved_id,ct,id,'buyers_guide','published','{"evidence":"original"}' FROM public.vehicle_listings WHERE tenant_id=ct AND vin='HISTORICAL';
  IF public.create_draft_buyers_guide(ct,'HISTORICAL') IS DISTINCT FROM saved_id OR NOT EXISTS (
    SELECT 1 FROM public.generated_documents WHERE id=saved_id AND document_status='published' AND data_snapshot='{"evidence":"original"}'
  ) THEN RAISE EXCEPTION 'Issued document was not retained'; END IF;
END;
$$;
ROLLBACK;

-- The new K-208 trigger is exercised on actual inserts, updates and publication.
BEGIN;
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE TABLE public.vehicle_listings (id uuid DEFAULT gen_random_uuid(), tenant_id uuid, vin text);
CREATE TABLE public.vehicle_files (tenant_id uuid, vin text, year text);
CREATE TABLE public.safety_inspections (tenant_id uuid, vin text, form_type text, result_initial text, status text, signed_at timestamptz, licensee_certified_at timestamptz, buyer_signed_at timestamptz, created_at timestamptz DEFAULT now());
CREATE TABLE public.generated_documents (tenant_id uuid, vehicle_id uuid, document_type text, document_status text, data_snapshot jsonb);
\ir ../supabase/migrations/20261216031100_k208_as_is_calendar_age.sql
DO $$
DECLARE
  tenant_a uuid := gen_random_uuid();
  tenant_b uuid := gen_random_uuid();
  yr int := extract(year FROM now() AT TIME ZONE 'America/New_York');
  v_id uuid := gen_random_uuid();
  box text;
  v_vin text;
BEGIN
  IF public.k208_as_is_calendar_age_ok('2017', DATE '2026-12-31')
     OR NOT public.k208_as_is_calendar_age_ok('2017', DATE '2027-01-01')
     OR public.k208_as_is_calendar_age_ok('2018', DATE '2027-01-01')
     OR public.k208_as_is_calendar_age_ok(NULL, DATE '2027-01-01') THEN
    RAISE EXCEPTION 'K-208 calendar cutoff drifted';
  END IF;
  INSERT INTO public.vehicle_files VALUES (tenant_a,'YOUNG',(yr-9)::text),
    (tenant_b,'YOUNG',(yr-20)::text),(tenant_a,'OLD',(yr-10)::text),
    (tenant_a,'CONFLICT',(yr-10)::text),(tenant_a,'CONFLICT',(yr-9)::text);
  FOREACH box IN ARRAY ARRAY['B','C'] LOOP
    FOREACH v_vin IN ARRAY ARRAY['YOUNG','MISSING','CONFLICT'] LOOP
      BEGIN
        INSERT INTO public.safety_inspections (tenant_id,vin,form_type,result_initial,status)
        VALUES (tenant_a,v_vin,'CT-K208',box,'signed');
        RAISE EXCEPTION 'Ineligible As-Is selection was saved';
      EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'k208_as_is_requires_verified_model_year_at_least_ten_calendar_years' THEN RAISE; END IF;
      END;
    END LOOP;
  END LOOP;
  INSERT INTO public.safety_inspections (tenant_id,vin,form_type,result_initial,status)
  VALUES (tenant_a,'OLD','CT-K208','B','signed'), (tenant_a,'YOUNG','CT-K208','A','signed'),
         (tenant_a,'YOUNG','CT-K208',NULL,'signed');
  BEGIN
    UPDATE public.safety_inspections SET result_initial='B' WHERE tenant_id=tenant_a AND vin='YOUNG' AND result_initial='A';
    RAISE EXCEPTION 'An ineligible As-Is edit was saved';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'k208_as_is_requires_verified_model_year_at_least_ten_calendar_years' THEN RAISE; END IF;
  END;
  INSERT INTO public.vehicle_listings VALUES (v_id,tenant_a,'YOUNG');
  INSERT INTO public.generated_documents VALUES (tenant_a,v_id,'k208','draft','{"result_initial":"B"}');
  BEGIN
    UPDATE public.generated_documents SET document_status='published' WHERE vehicle_id=v_id;
    RAISE EXCEPTION 'An ineligible As-Is PDF was published';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'k208_as_is_requires_verified_model_year_at_least_ten_calendar_years' THEN RAISE; END IF;
  END;
  UPDATE public.generated_documents SET document_status='published',data_snapshot='{"result_initial":"A"}' WHERE vehicle_id=v_id;
END;
$$;
ROLLBACK;

-- PROPOSED rollback for 20270101120000_marketpass_native_delivery_reads.sql.
-- Refuses once any provenance, configuration code or layout record exists: a calibration flag must not be lost.
-- Idempotent. Existing tables are untouched by the migration and by this file.
DO $$ DECLARE t text; n boolean; BEGIN
 FOREACH t IN ARRAY ARRAY['mp_artwork_digest_provenance','mp_artwork_configuration_codes','mp_marketpass_layout_policy'] LOOP
  CONTINUE WHEN to_regclass('public.'||t) IS NULL;
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I)',t) INTO n;
  IF n THEN RAISE EXCEPTION 'native delivery records exist in %; rollback refused',t USING ERRCODE='55000'; END IF;
 END LOOP;
END $$;
DROP FUNCTION IF EXISTS public.mp_native_delivery_layout_policy(uuid,uuid,text);
DROP FUNCTION IF EXISTS public.mp_native_delivery_digest_evidence(uuid,text[]);
DROP FUNCTION IF EXISTS public.mp_native_delivery_registry(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_vehicle(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_configuration(text);
DROP FUNCTION IF EXISTS public.mp_native_delivery_stay(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_as_of();
DROP FUNCTION IF EXISTS public.mp_admin_set_marketpass_layouts(text,bigint,text[],text);
DROP FUNCTION IF EXISTS public.mp_admin_record_configuration_codes(text,text,text,text,text,text);
DROP FUNCTION IF EXISTS public.mp_admin_record_digest_provenance(text,boolean,text,text,text,text,integer,integer);
DROP TABLE IF EXISTS public.mp_marketpass_layout_policy;
DROP TABLE IF EXISTS public.mp_artwork_configuration_codes;
DROP TABLE IF EXISTS public.mp_artwork_digest_provenance;
DROP FUNCTION IF EXISTS public.mp_artwork_digest_provenance_guard();

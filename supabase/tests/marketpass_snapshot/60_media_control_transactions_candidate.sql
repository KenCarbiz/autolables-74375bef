-- Run after combined migrations in disposable PostgreSQL, as migration owner.
-- Privilege and default-state smoke tests; does not exercise claims or writes.
BEGIN;
DO $$
DECLARE role_name text; sig text;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.mp_media_platform_control WHERE singleton AND revision=0 AND NOT enabled AND NOT preparation AND NOT paid_generation AND NOT delivery) THEN
 RAISE EXCEPTION 'platform must default off in fresh database'; END IF;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
   FOREACH sig IN ARRAY ARRAY['public.mp_set_platform_media_controls_candidate(bigint,jsonb,text)','public.mp_set_rooftop_media_controls_candidate(uuid,uuid,bigint,bigint,jsonb,text)'] LOOP
    IF has_function_privilege(role_name,sig,'EXECUTE') THEN RAISE EXCEPTION 'unexpected execute privilege: % %',role_name,sig; END IF;
   END LOOP;
  END IF;
 END LOOP;
END $$;
ROLLBACK;

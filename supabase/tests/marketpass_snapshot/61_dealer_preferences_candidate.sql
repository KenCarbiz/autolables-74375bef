-- Run in disposable combined migration replay, as database owner.
BEGIN;
DO $$
DECLARE role_name text; rel text;
BEGIN
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec'] LOOP
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=role_name) THEN
   FOREACH rel IN ARRAY ARRAY['public.mp_dealer_media_preferences','public.mp_dealer_media_preference_audit'] LOOP
    IF has_table_privilege(role_name,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') THEN RAISE EXCEPTION 'unexpected table access: % %',role_name,rel; END IF;
   END LOOP;
   IF has_function_privilege(role_name,'public.mp_set_dealer_media_preferences_candidate(uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text)','EXECUTE') THEN RAISE EXCEPTION 'unexpected execute: %',role_name; END IF;
  END IF;
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.mp_dealer_media_preference_audit'::regclass AND tgname='mp_dealer_media_audit_no_truncate' AND tgenabled<>'D') THEN RAISE EXCEPTION 'missing audit truncate guard'; END IF;
END $$;
ROLLBACK;

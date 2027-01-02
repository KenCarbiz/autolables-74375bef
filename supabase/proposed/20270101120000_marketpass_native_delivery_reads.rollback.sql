-- PROPOSED rollback for 20270101120000_marketpass_native_delivery_reads.sql. Reads only: nothing is lost. Idempotent.
-- Refused while either role of 20270102110000 exists: roll that back first, or its function grants are left behind.
-- One statement, so that a refusal or an error changes nothing however the file is run.
-- If the owner-run sandbox file of 20270101120000 has run, the schema does not come back exactly: the nine evidence
-- tables stay without the hosted read role's default rights, and their two sequences keep a written-out access list.
-- That is accepted. Nothing here grants that role anything again.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('mp_native_delivery_runtime','mp_native_delivery_login')) THEN
  RAISE EXCEPTION 'roll back 20270102110000 first' USING ERRCODE='55000';
 END IF;
 DROP FUNCTION IF EXISTS public.mp_native_delivery_layout_policy(uuid,uuid,text);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_trust(text[]);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_digest_evidence(uuid,text[]);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_registry(uuid,uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_vehicle(uuid,uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_decode(uuid,text);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_configuration(text);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_stay(uuid,uuid,uuid);
 DROP FUNCTION IF EXISTS public.mp_native_delivery_as_of();
END $$;

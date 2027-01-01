-- PROPOSED rollback for 20270101120000_marketpass_native_delivery_reads.sql. Reads only: nothing is lost. Idempotent.
DROP FUNCTION IF EXISTS public.mp_native_delivery_layout_policy(uuid,uuid,text);
DROP FUNCTION IF EXISTS public.mp_native_delivery_trust(text[]);
DROP FUNCTION IF EXISTS public.mp_native_delivery_digest_evidence(uuid,text[]);
DROP FUNCTION IF EXISTS public.mp_native_delivery_registry(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_vehicle(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_decode(uuid,text);
DROP FUNCTION IF EXISTS public.mp_native_delivery_configuration(text);
DROP FUNCTION IF EXISTS public.mp_native_delivery_stay(uuid,uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_native_delivery_as_of();

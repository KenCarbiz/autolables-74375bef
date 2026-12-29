-- Rollback for 20261217110000_record_vehicle_handover.sql. Delivered rows stay
-- delivered; only the functions are removed.
DROP FUNCTION IF EXISTS public.record_vehicle_handover(uuid, text);
DROP FUNCTION IF EXISTS public.vehicle_handover_role(uuid);

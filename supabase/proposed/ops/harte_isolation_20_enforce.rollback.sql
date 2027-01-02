-- Relaxes isolation for Harte. Links stay; gates go back to reading by VIN.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT public.vehicle_instance_isolation_enforce('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', false) AS relaxed;
COMMIT;

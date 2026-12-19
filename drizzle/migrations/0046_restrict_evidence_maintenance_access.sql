REVOKE EXECUTE ON FUNCTION public.vehicle_instance_isolation_backfill(uuid, boolean, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vehicle_instance_isolation_backfill(uuid, boolean, integer) TO service_role;

DROP POLICY IF EXISTS "evidence_integrity_tables_read" ON public.evidence_integrity_tables;
REVOKE ALL ON public.evidence_integrity_tables FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.evidence_integrity_tables TO service_role;

NOTIFY pgrst, 'reload schema';
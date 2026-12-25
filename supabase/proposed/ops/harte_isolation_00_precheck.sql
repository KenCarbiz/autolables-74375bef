-- Harte Auto Group: episode isolation rollout, step 0 (read-only).
-- Runs both backfills in dry-run mode and rolls back, so nothing is kept.
-- The SQL editor connects as postgres, which the backfills do not treat as a
-- platform operator; the service-role claim below is scoped to this
-- transaction only.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT public.vehicle_history_backfill_tenant('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', true) AS episodes_dry_run;
SELECT public.vehicle_instance_isolation_backfill('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', false, 120) AS relink_dry_run;
SELECT tenant_id, backfilled_at, enforced_at FROM public.vehicle_instance_isolation_rollout
 WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142';
ROLLBACK;

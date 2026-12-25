-- Harte Auto Group: episode isolation rollout, step 2 (turns enforcement on).
-- Run only after step 1 committed. From here, delivery clearance and the
-- readiness gates count only evidence linked to the vehicle's current
-- episode, and a new listing opens its own episode (a re-listed VIN opens a
-- reappearance review for a manager). Recomputes every Harte clearance row.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT public.vehicle_instance_isolation_enforce('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', true) AS enforced;
COMMIT;

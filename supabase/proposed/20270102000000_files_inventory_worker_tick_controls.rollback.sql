-- Rollback for 20270102000000_files_inventory_worker_tick_controls.sql.
-- Restores the drizzle 0087 tick, which posts to the worker on every run and
-- leaves the pause and emergency-stop decision to the worker. No job, row or
-- secret is touched.

CREATE OR REPLACE FUNCTION public.files_inventory_worker_tick() RETURNS bigint
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT scheduler_post('files-inventory-worker', '{"reconcile":true}'::jsonb, 120000)
$$;

REVOKE ALL ON FUNCTION public.files_inventory_worker_tick() FROM PUBLIC, anon, authenticated;

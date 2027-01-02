-- PROPOSED, NOT APPLIED. Needs the owner's approval before it runs anywhere.
--
-- The Files.com worker tick stays silent while ingestion is paused or stopped.
--
-- Migration 0087 already keeps every credential out of cron: the job command
-- is only SELECT public.files_inventory_worker_tick(), and the tick reads the
-- scheduler secret from scheduler_config at run time. But its tick posts to
-- files-inventory-worker on every run, and the worker then answers
-- "skipped". While ingestion is paused or emergency-stopped that is still one
-- outbound request carrying the scheduler secret every 15 minutes.
--
-- This replaces the tick (same name, arguments and return type) so that it
-- reads inventory_feed_controls first and returns NULL without any request
-- when the controls row is missing, emergency_stop is on or ingestion is
-- paused. Otherwise it behaves exactly as before. Nothing is scheduled,
-- unscheduled or unpaused by applying this, and no secret is read or created.
--
-- Preconditions: drizzle 0006 (inventory_feed_controls) and 0087
-- (scheduler_post). The file refuses to install without them.
--
-- A paused tick can no longer be used to check that the worker accepts the
-- scheduler secret. While ingestion is paused, the database owner can run
--   SELECT public.scheduler_post('files-inventory-worker', '{}'::jsonb, 120000);
-- and read net._http_response for the returned id: HTTP 200 with
-- {"skipped":"ingestion_paused"} proves the secret and imports nothing. When
-- ingestion is not paused, that call and a manual tick both run a real
-- import pass.
--
-- Rollback: 20270102000000_files_inventory_worker_tick_controls.rollback.sql.

DO $$ BEGIN
  IF to_regclass('public.inventory_feed_controls') IS NULL THEN
    RAISE EXCEPTION 'inventory_feed_controls is missing: apply drizzle migration 0006 first';
  END IF;
  IF to_regprocedure('public.scheduler_post(text,jsonb,integer)') IS NULL THEN
    RAISE EXCEPTION 'scheduler_post is missing: apply drizzle migration 0087 first';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.files_inventory_worker_tick() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE c public.inventory_feed_controls%ROWTYPE;
BEGIN
  SELECT * INTO c FROM inventory_feed_controls WHERE id = 1;
  IF NOT FOUND OR c.emergency_stop OR c.ingestion_paused THEN RETURN NULL; END IF;
  RETURN scheduler_post('files-inventory-worker', '{"reconcile":true}'::jsonb, 120000);
END $$;

REVOKE ALL ON FUNCTION public.files_inventory_worker_tick() FROM PUBLIC, anon, authenticated;

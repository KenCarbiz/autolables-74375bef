-- Harte Auto Group: episode isolation rollout, step 1 (writes).
-- 1. Snapshots every Harte evidence link and episode id (for the rollback).
-- 2. Opens a custody episode for each published listing that has none.
--    The episode insert fires trg_get_ready_on_episode, which links each
--    VIN's existing Get Ready record to the new episode; for an episode opened
--    by backfill it only links, it never resets the worklist.
-- 3. Links unlinked evidence to its VIN's single episode.
-- Gates do not change: they only read the links once step 2 (enforce) runs.
-- Fails closed: any quarantine, or a listing still without an episode, aborts
-- the whole transaction.
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);

CREATE SCHEMA IF NOT EXISTS ops_rollout;
REVOKE ALL ON SCHEMA ops_rollout FROM PUBLIC;
CREATE TABLE ops_rollout.harte_isolation_links (
  tbl text NOT NULL, row_id uuid NOT NULL, vehicle_instance_id uuid, vehicle_instance_link text,
  PRIMARY KEY (tbl, row_id));
CREATE TABLE ops_rollout.harte_isolation_episodes (id uuid PRIMARY KEY);
CREATE TABLE ops_rollout.harte_isolation_rollout_row AS
  SELECT * FROM public.vehicle_instance_isolation_rollout
   WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142';

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM public.vehicle_instance_evidence_tables() LOOP
    IF to_regclass('public.' || t.table_name) IS NULL
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public'
                       AND c.table_name = t.table_name AND c.column_name = 'id' AND c.data_type = 'uuid') THEN
      CONTINUE;
    END IF;
    EXECUTE format($q$INSERT INTO ops_rollout.harte_isolation_links
                      SELECT %L, id, vehicle_instance_id, vehicle_instance_link FROM public.%I
                       WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142'$q$, t.table_name, t.table_name);
  END LOOP;
END $$;
INSERT INTO ops_rollout.harte_isolation_episodes
  SELECT id FROM public.vehicle_instances WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142';

SELECT public.vehicle_history_backfill_tenant('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', false) AS episodes;

DO $$
DECLARE r jsonb; q int;
BEGIN
  r := public.vehicle_instance_isolation_backfill('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', false, 120);
  SELECT coalesce(sum((v->>'quarantine')::int), 0) INTO q FROM jsonb_each(r->'by_table') AS e(k, v);
  IF q > 0 THEN
    RAISE EXCEPTION 'aborted: % rows would be quarantined; the approved plan had none', q;
  END IF;
  IF (r->>'listings_without_episode')::int > 0 THEN
    RAISE EXCEPTION 'aborted: % listings still have no episode', r->>'listings_without_episode';
  END IF;
END $$;

SELECT public.vehicle_instance_isolation_backfill('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', true, 120) AS relink;
COMMIT;

-- Undoes step 1 from its snapshot. Run only while isolation is NOT enforced
-- (run 20_enforce.rollback.sql first if it is). Restores every evidence link
-- to its snapshot value, clears links to episodes the backfill opened, removes
-- those episodes, and restores the rollout row. Audit rows stay (append-only);
-- one more records the rollback.
BEGIN;
DO $$
DECLARE t record; v_new uuid[]; v_n int;
BEGIN
  IF public.vehicle_instance_isolation_enforced('3f0f97f5-4151-4e32-88ef-e2d6fc5a3142') THEN
    RAISE EXCEPTION 'isolation is enforced; relax it first (20_enforce.rollback.sql)';
  END IF;
  SELECT array_agg(i.id) INTO v_new FROM public.vehicle_instances i
   WHERE i.tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142'
     AND NOT EXISTS (SELECT 1 FROM ops_rollout.harte_isolation_episodes s WHERE s.id = i.id);
  IF EXISTS (SELECT 1 FROM public.vehicle_instances WHERE id = ANY (coalesce(v_new, '{}'))
              AND opened_reason <> 'backfill') THEN
    RAISE EXCEPTION 'an episode opened after step 1 was not created by the backfill; review by hand';
  END IF;
  PERFORM set_config('vehicle_instance.relink', 'on', true);
  FOR t IN SELECT * FROM public.vehicle_instance_evidence_tables() LOOP
    IF to_regclass('public.' || t.table_name) IS NULL
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns c WHERE c.table_schema = 'public'
                       AND c.table_name = t.table_name AND c.column_name = 'id' AND c.data_type = 'uuid') THEN
      CONTINUE;
    END IF;
    EXECUTE format($q$UPDATE public.%I x SET vehicle_instance_id = s.vehicle_instance_id, vehicle_instance_link = s.vehicle_instance_link
                        FROM ops_rollout.harte_isolation_links s
                       WHERE s.tbl = %L AND s.row_id = x.id
                         AND (x.vehicle_instance_id IS DISTINCT FROM s.vehicle_instance_id
                              OR x.vehicle_instance_link IS DISTINCT FROM s.vehicle_instance_link)$q$, t.table_name, t.table_name);
    EXECUTE format($q$UPDATE public.%I x SET vehicle_instance_id = NULL, vehicle_instance_link = NULL
                       WHERE x.vehicle_instance_id = ANY ($1)$q$, t.table_name) USING coalesce(v_new, '{}');
  END LOOP;
  PERFORM set_config('vehicle_instance.relink', '', true);
  DELETE FROM public.vehicle_instances WHERE id = ANY (coalesce(v_new, '{}'));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  DELETE FROM public.vehicle_instance_isolation_rollout WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142';
  INSERT INTO public.vehicle_instance_isolation_rollout SELECT * FROM ops_rollout.harte_isolation_rollout_row;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, details)
  VALUES ('vehicle_instance_backfill_rolled_back', 'tenant', '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142',
          '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142', jsonb_build_object('episodes_removed', v_n));
END $$;
DROP SCHEMA ops_rollout CASCADE;
COMMIT;

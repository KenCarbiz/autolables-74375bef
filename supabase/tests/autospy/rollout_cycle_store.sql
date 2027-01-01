-- Local check for supabase/proposed/autospy_rollout_cycle_store.sql.
-- Run against a scratch database after applying the proposal.
\set ON_ERROR_STOP on
DO $$
DECLARE c text := 'cycle:r1:2027-01-05'; v jsonb;
BEGIN
  ASSERT public.autospy_rollout_cycle_claim(c, 'w1', '2027-01-05T09:00Z', 60000), 'first claim';
  ASSERT NOT public.autospy_rollout_cycle_claim(c, 'w2', '2027-01-05T09:00:30Z', 60000), 'second worker blocked while leased';
  ASSERT public.autospy_rollout_cycle_claim(c, 'w2', '2027-01-05T09:02Z', 60000), 'expired lease can be taken over';
  PERFORM public.autospy_rollout_cycle_put_step(c, 'collect', 'failed', NULL, 'timeout', 1);
  PERFORM public.autospy_rollout_cycle_put_step(c, 'collect', 'done', '{"pages":2}', NULL, 2);
  PERFORM public.autospy_rollout_cycle_put_step(c, 'collect', 'failed', NULL, 'late retry', 3);
  v := public.autospy_rollout_cycle_get_step(c, 'collect');
  ASSERT v->>'status' = 'done' AND (v->>'attempts')::int = 2, 'done step is final';
  ASSERT public.autospy_rollout_snapshot_put('s1', c, 'r1', '2027-01-05', '{"v":1}')->>'v' = '1', 'snapshot stored';
  ASSERT public.autospy_rollout_snapshot_put('s1', c, 'r1', '2027-01-05', '{"v":2}')->>'v' = '1', 'snapshot is not overwritten';
  BEGIN
    UPDATE public.autospy_rollout_snapshot SET body = '{}' WHERE snapshot_id = 's1';
    RAISE EXCEPTION 'update should have failed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'update should have failed' THEN RAISE; END IF;
  END;
  PERFORM public.autospy_rollout_cycle_release(c, 'w1');
  ASSERT NOT public.autospy_rollout_cycle_claim(c, 'w3', '2027-01-05T09:02:30Z', 60000), 'release by a non-holder does nothing';
  PERFORM public.autospy_rollout_cycle_release(c, 'w2');
  ASSERT public.autospy_rollout_cycle_claim(c, 'w3', '2027-01-05T09:02:30Z', 60000), 'released lease is free';
  ASSERT NOT has_function_privilege('anon', 'public.autospy_rollout_cycle_claim(text,text,timestamptz,integer)', 'EXECUTE'), 'anon cannot claim';
  ASSERT NOT has_table_privilege('authenticated', 'public.autospy_rollout_snapshot', 'SELECT'), 'authenticated cannot read snapshots';
  ASSERT has_function_privilege('service_role', 'public.autospy_rollout_snapshot_get(text)', 'EXECUTE'), 'service_role can read';
  RAISE NOTICE 'rollout cycle store: all checks passed';
END $$;

-- AutoSpy access-screen appearance behaviour. Each check raises on failure.
\set ON_ERROR_STOP 1
CREATE OR REPLACE FUNCTION pg_temp.ok(p_cond boolean, p_name text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAILED: %', p_name; END IF;
  RAISE NOTICE 'ok  %', p_name;
END $$;
SELECT pg_temp.ok((SELECT mode FROM public.autospy_access_appearance) = 'default', 'initial appearance is Default');
SELECT pg_temp.ok(public.autospy_access_allocate('30000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'r1') = 'spy-gear', 'Default always shows Option 1');
SELECT pg_temp.ok(public.autospy_appearance_save(1, 'round_robin', 'cover-blown', '{}', NULL) = 'enabled_empty', 'empty rotation refused');
SELECT pg_temp.ok(public.autospy_appearance_save(1, 'round_robin', 'cover-blown', '{rooftop,rooftop}', NULL) = 'enabled_invalid', 'duplicate ids refused');
SELECT pg_temp.ok(public.autospy_appearance_save(1, 'round_robin', 'cover-blown', '{bad}', NULL) = 'enabled_invalid', 'unknown ids refused');
SELECT pg_temp.ok(public.autospy_appearance_save(1, 'round_robin', 'cover-blown', '{mission-control,spy-gear,rooftop}', NULL) = 'ok', 'round robin saved');
SELECT pg_temp.ok(public.autospy_appearance_save(1, 'default', 'cover-blown', '{spy-gear}', NULL) = 'version_conflict', 'stale version refused');
SELECT pg_temp.ok(
  (SELECT string_agg(public.autospy_access_allocate(('31000000-0000-4000-8000-00000000000' || i)::uuid, 'c0000000-0000-4000-8000-000000000003', 'r1'), ',' ORDER BY i) FROM generate_series(1, 4) i)
  = 'spy-gear,rooftop,mission-control,spy-gear', 'round robin follows fixed order, skips disabled and wraps');
SELECT pg_temp.ok(public.autospy_access_allocate('31000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000003', 'r1') = 'rooftop', 'same visit keeps its variant');
SELECT pg_temp.ok((SELECT position FROM public.autospy_access_cursors WHERE scope = 'r1:2') = 4, 'a repeated visit does not advance the cursor');
SELECT pg_temp.ok(public.autospy_access_allocate('31000000-0000-4000-8000-000000000009', 'c0000000-0000-4000-8000-000000000003', 'r2') = 'spy-gear', 'cursor is scoped per rooftop');
SELECT pg_temp.ok(public.autospy_appearance_save(2, 'selected', 'mission-control', '{spy-gear}', NULL) = 'ok', 'selected saved');
SELECT pg_temp.ok(public.autospy_access_allocate('32000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'r1') = 'mission-control', 'Selected always uses the chosen option');
SELECT pg_temp.ok((SELECT count(*) FROM public.autospy_audit WHERE action = 'access_appearance_saved') = 2, 'each save is audited');
SELECT pg_temp.ok(NOT has_function_privilege('authenticated', 'public.autospy_appearance_save(integer, text, text, text[], uuid)', 'EXECUTE'), 'save is service-only');
SELECT pg_temp.ok(NOT has_table_privilege('authenticated', 'public.autospy_access_appearance', 'UPDATE'), 'signed-in users cannot write the setting');

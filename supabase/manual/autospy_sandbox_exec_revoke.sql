-- Owner-run in the Lovable Cloud SQL editor (More > Database > SQL editor).
-- Lovable's migration tool refuses any SQL that names sandbox_exec, and on AL
-- production that role logs in, bypasses RLS and receives INSERT and SELECT on
-- every new public table by default privilege. Run it after the AutoSpy
-- proposals are applied and before autospy_runtime_permission_boundary.sql;
-- the runtime preflight refuses the boundary until it has run. Safe to rerun.
DO $$
DECLARE r record;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN RETURN; END IF;
  FOR r IN SELECT c.oid::regclass AS rel, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'autospy%' AND c.relkind IN ('r','p','v','m','S') LOOP
    EXECUTE format('REVOKE ALL ON %s %s FROM sandbox_exec', CASE WHEN r.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.rel);
  END LOOP;
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'autospy%' AND pg_get_userbyid(p.proowner) = current_user LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sandbox_exec', r.sig);
  END LOOP;
END $$;
-- Readback. Expected: 0 and 0 (both null when the role is absent).
SELECT
  (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname LIKE 'autospy%' AND c.relkind IN ('r','p','v','m','S')
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec')
      AND CASE WHEN c.relkind = 'S' THEN has_sequence_privilege('sandbox_exec', c.oid, 'USAGE,SELECT,UPDATE')
          ELSE has_table_privilege('sandbox_exec', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') END) AS sandbox_exec_autospy_relations,
  (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname LIKE 'autospy%' AND p.prorettype <> 'trigger'::regtype
      AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec')
      AND has_function_privilege('sandbox_exec', p.oid, 'EXECUTE')) AS sandbox_exec_autospy_functions;

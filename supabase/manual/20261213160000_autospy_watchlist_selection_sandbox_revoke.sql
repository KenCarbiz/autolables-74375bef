-- Owner-run in the Lovable Cloud SQL editor (More > Database > SQL editor),
-- AFTER migration 20261213160000_autospy_watchlist_competitor_selection.sql.
-- Lovable's migration tool refuses any file that names sandbox_exec, so this
-- revoke lives outside supabase/migrations. Safe to run more than once.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid) FROM sandbox_exec';
  END IF;
END $$;
-- Readback. Expected: sandbox_exec false (or null if the role is absent).
SELECT CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec')
  THEN has_function_privilege('sandbox_exec', 'public.autospy_watchlist_select_competitors(uuid,text,text,uuid,integer,text[],jsonb,uuid)', 'EXECUTE')
  END AS sandbox_exec_can_execute;

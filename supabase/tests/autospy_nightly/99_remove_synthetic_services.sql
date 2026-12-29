\set ON_ERROR_STOP 1
DO $$ BEGIN
 IF current_database()<>'autospy_test' OR EXISTS(SELECT 1 FROM pg_extension WHERE extname IN ('pg_cron','pg_net','supabase_vault','vault'))
 OR NOT EXISTS(SELECT 1 FROM cron.synthetic_marker WHERE label='SYNTHETIC_NO_REAL_SCHEDULE_OR_NETWORK')
 THEN RAISE EXCEPTION 'synthetic_nightly_cleanup_guard'; END IF;
END $$;
DROP SCHEMA cron CASCADE;
DROP SCHEMA net CASCADE;
DROP SCHEMA vault CASCADE;

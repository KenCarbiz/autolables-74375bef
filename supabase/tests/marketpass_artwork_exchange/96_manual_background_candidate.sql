-- Disposable rehearsal only: applies the proposed staging migration to the
-- scratch artwork-exchange fixture. Refuses any other database.
\set ON_ERROR_STOP 1
DO $$ BEGIN
 IF current_database() !~ '^alx_[0-9]+$' OR to_regnamespace('alx_test') IS NULL THEN
   RAISE EXCEPTION 'manual background experiment requires the disposable artwork-exchange fixture';
 END IF;
END $$;
-- Hosted Supabase already has auth.sessions (one row per live sign-in; sign-out
-- and revocation delete it). The scratch fixture gets the columns this lane reads.
DO $$ BEGIN
 IF to_regclass('auth.sessions') IS NULL THEN
  CREATE SCHEMA IF NOT EXISTS auth;
  CREATE TABLE auth.sessions(id uuid PRIMARY KEY,user_id uuid NOT NULL,aal text NOT NULL,not_after timestamptz);
  REVOKE ALL ON SCHEMA auth FROM PUBLIC;
  REVOKE ALL ON auth.sessions FROM PUBLIC;
 END IF;
END $$;
BEGIN;
\ir ../../proposed/20261213210000_marketpass_manual_artwork_intake.sql
\ir ../../proposed/20261213210000_marketpass_manual_artwork_intake.sandbox.sql
COMMIT;

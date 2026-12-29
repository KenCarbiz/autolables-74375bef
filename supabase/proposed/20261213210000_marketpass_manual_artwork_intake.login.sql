-- PROPOSED, NOT APPLIED. Ken runs this himself in the STAGING SQL editor after
-- the migration and the sandbox revoke. Replace the placeholder with a new
-- password generated on his own machine; never paste it into chat, GitHub or
-- Lovable. The worker host stores it as its only database credential. The
-- login can do nothing except what mp_manual_intake_worker grants: run the six
-- intake functions. It owns nothing, cannot bypass row security and is not a
-- superuser. Re-running only resets the password.
DO $$
DECLARE pw constant text := '<NEW-PASSWORD-SET-BY-KEN>';
BEGIN
 IF pw LIKE '<%' OR length(pw) < 32 THEN
  RAISE EXCEPTION 'set a new password of at least 32 characters first';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_manual_intake_login') THEN
  EXECUTE format('CREATE ROLE mp_manual_intake_login LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 4 PASSWORD %L',pw);
 ELSE
  EXECUTE format('ALTER ROLE mp_manual_intake_login PASSWORD %L',pw);
 END IF;
 GRANT mp_manual_intake_worker TO mp_manual_intake_login;
 ALTER ROLE mp_manual_intake_login SET statement_timeout='5s';
END $$;
SELECT rolname,rolsuper,rolbypassrls,rolcanlogin,rolconnlimit FROM pg_roles WHERE rolname IN ('mp_manual_intake_login','mp_manual_intake_worker');

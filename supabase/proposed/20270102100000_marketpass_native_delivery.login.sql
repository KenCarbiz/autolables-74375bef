-- PROPOSED, NOT APPLIED. The login the native delivery host signs in with (native-delivery-server.mjs). Replace the
-- placeholder with a new password generated on the owner's own machine; never paste it into chat, GitHub or Lovable.
-- It inherits nothing: the host runs each transaction as service_role, and outside that the login can do nothing.
-- Re-running only resets the password.
DO $$
DECLARE pw constant text := '<NEW-PASSWORD-SET-BY-OWNER>';
BEGIN
 IF pw LIKE '<%' OR length(pw) < 32 THEN RAISE EXCEPTION 'set a new password of at least 32 characters first'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_native_delivery_login') THEN
  EXECUTE format('CREATE ROLE mp_native_delivery_login LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION CONNECTION LIMIT 8 PASSWORD %L',pw);
 ELSE
  EXECUTE format('ALTER ROLE mp_native_delivery_login PASSWORD %L',pw);
 END IF;
 GRANT service_role TO mp_native_delivery_login;
 ALTER ROLE mp_native_delivery_login SET statement_timeout='5s';
END $$;

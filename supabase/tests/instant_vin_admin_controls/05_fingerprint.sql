-- A named snapshot of what the Instant VIN files define, so the follow-up
-- (20261223100000) and its rollback can be compared with the state the three
-- applied files left: every Instant VIN function's definition (md5 of
-- pg_get_functiondef) and who may execute it, the privileges on every Instant
-- VIN table and sequence and on dealer_profiles, and the triggers. Privileges
-- are sorted aclexplode sets, as 00_stub.sql compares production.
CREATE SCHEMA IF NOT EXISTS fingerprint;
CREATE OR REPLACE VIEW fingerprint.now_state AS
  SELECT 'definition'::text AS kind, p.oid::regprocedure::text AS obj, md5(pg_get_functiondef(p.oid)) AS item
    FROM pg_proc p
   WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%' OR p.proname = 'merge_dealer_settings')
  UNION ALL
  SELECT 'execute', p.oid::regprocedure::text, a.grantee::regrole::text
    FROM pg_proc p CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
   WHERE p.pronamespace = 'public'::regnamespace
     AND (p.proname LIKE 'instant\_vin\_%' OR p.proname LIKE 'dealer\_profiles\_instant\_vin\_%' OR p.proname = 'merge_dealer_settings')
  UNION ALL
  SELECT 'privilege', c.relname::text, a.grantee::regrole::text || ' ' || a.privilege_type
    FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
   WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'S')
     AND (c.relname LIKE 'instant\_vin\_%' OR c.relname = 'dealer_profiles')
  UNION ALL
  SELECT 'trigger', tg.tgrelid::regclass::text, tg.tgname::text
    FROM pg_trigger tg
   WHERE NOT tg.tgisinternal AND (tg.tgname LIKE 'instant\_vin\_%' OR tg.tgname LIKE 'dealer\_profiles\_%instant\_vin\_%');
CREATE TABLE IF NOT EXISTS fingerprint.snapshot (tag text NOT NULL, kind text NOT NULL, obj text NOT NULL, item text NOT NULL);
CREATE OR REPLACE FUNCTION fingerprint.take(p_tag text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_rows integer;
BEGIN
  DELETE FROM fingerprint.snapshot WHERE tag = p_tag;
  INSERT INTO fingerprint.snapshot SELECT p_tag, s.kind, s.obj, s.item FROM fingerprint.now_state s;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END $$;
-- NULL when the database matches the snapshot, else every difference.
CREATE OR REPLACE FUNCTION fingerprint.diff(p_tag text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(format('%s %s %s %s', d.side, d.kind, d.obj, d.item), '; ' ORDER BY d.kind, d.obj, d.item, d.side) FROM (
    (SELECT 'missing' AS side, s.kind, s.obj, s.item FROM fingerprint.snapshot s WHERE s.tag = p_tag
     EXCEPT SELECT 'missing', n.kind, n.obj, n.item FROM fingerprint.now_state n)
    UNION ALL
    (SELECT 'extra', n.kind, n.obj, n.item FROM fingerprint.now_state n
     EXCEPT SELECT 'extra', s.kind, s.obj, s.item FROM fingerprint.snapshot s WHERE s.tag = p_tag)) d $$;
CREATE OR REPLACE FUNCTION fingerprint.md5_of(p_tag text, p_fn text) RETURNS text LANGUAGE sql AS $$
  SELECT s.item FROM fingerprint.snapshot s WHERE s.tag = p_tag AND s.kind = 'definition' AND s.obj = p_fn $$;

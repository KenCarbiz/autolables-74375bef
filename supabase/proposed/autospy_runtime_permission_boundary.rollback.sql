-- Rollback for autospy_runtime_permission_boundary.sql. NOT a production
-- migration. Returns every entry point to SECURITY INVOKER, owned by the
-- installing owner, executable by nobody but that owner, and removes both
-- runtime roles with every privilege and policy that names them. Safe to run
-- twice and safe to run when the boundary was never installed.
DO $$
DECLARE e record; r text; pol record;
 be jsonb := (SELECT jsonb_agg(sig) FROM (VALUES
 ('public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)'),
 ('public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)'),
 ('public.autospy_morning_report_list_candidate(uuid,uuid,uuid,text,text,text)'),
 ('public.autospy_morning_report_list_lease_candidate(uuid,uuid,uuid,text,text,text,text)'),
 ('public.autospy_morning_report_read_candidate(uuid,uuid,uuid,text,text,text,uuid)'),
 ('public.autospy_morning_report_lease_candidate(uuid,uuid,uuid,text,text,text,uuid,text)'),
 ('public.autospy_morning_inbox_list_candidate(uuid,uuid,uuid,text,text,text)'),
 ('public.autospy_morning_inbox_lease_candidate(uuid,uuid,uuid,text,text,text,text)'),
 ('public.autospy_morning_inbox_seen_candidate(uuid,uuid,uuid,text,text,text,uuid,text,uuid)'),
 ('public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)'),
 ('public.autospy_management_grant_provision_candidate(uuid,uuid,text,uuid,text,timestamp with time zone,bigint,uuid,text)'),
 ('public.autospy_management_grant_revoke_candidate(uuid,uuid,uuid,text,bigint,uuid,text)')
 ) v(sig));
BEGIN
 -- Stop the entry points first, so nothing can run while privileges change.
 FOR e IN SELECT * FROM (SELECT sig FROM jsonb_array_elements_text(be) AS x(sig)) e WHERE to_regprocedure(sig) IS NOT NULL LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', e.sig);
 END LOOP;
 FOREACH r IN ARRAY ARRAY['autospy_runtime','autospy_grant_admin'] LOOP
  CONTINUE WHEN NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r);
  EXECUTE format('GRANT %I TO %I', r, current_user);
  FOR e IN SELECT * FROM (SELECT sig FROM jsonb_array_elements_text(be) AS x(sig)) e WHERE to_regprocedure(sig) IS NOT NULL
   AND (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure(sig))=r LOOP
   EXECUTE format('ALTER FUNCTION %s SECURITY INVOKER', e.sig);
   EXECUTE format('ALTER FUNCTION %s OWNER TO %I', e.sig, current_user);
  END LOOP;
  FOR pol IN SELECT p.polname, c.oid::regclass AS tab FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid
   WHERE p.polname LIKE 'autospy_boundary_'||r||'_%' LOOP
   EXECUTE format('DROP POLICY %I ON %s', pol.polname, pol.tab);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relowner=(SELECT oid FROM pg_roles WHERE rolname=r))
  OR EXISTS (SELECT 1 FROM pg_proc WHERE proowner=(SELECT oid FROM pg_roles WHERE rolname=r)) THEN
   RAISE EXCEPTION 'role % still owns objects; stop and inspect before dropping it', r;
  END IF;
  -- Owns nothing now, so this only revokes its privileges.
  EXECUTE format('DROP OWNED BY %I', r);
  EXECUTE format('REVOKE %I FROM %I', r, current_user);
  EXECUTE format('DROP ROLE %I', r);
 END LOOP;
 -- Postcondition.
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('autospy_runtime','autospy_grant_admin'))
 OR EXISTS (SELECT 1 FROM (SELECT sig FROM jsonb_array_elements_text(be) AS x(sig)) en JOIN pg_proc p ON p.oid=to_regprocedure(en.sig)
   WHERE p.prosecdef OR has_function_privilege('service_role',p.oid,'EXECUTE') OR has_function_privilege('authenticated',p.oid,'EXECUTE'))
 OR EXISTS (SELECT 1 FROM pg_policy WHERE polname LIKE 'autospy_boundary_%')
 THEN RAISE EXCEPTION 'autospy runtime boundary rollback postcondition failed'; END IF;
END $$;

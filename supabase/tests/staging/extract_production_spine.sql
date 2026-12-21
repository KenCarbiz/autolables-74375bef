-- Read-only. Run against AutoLabels production (Lovable query_database) to
-- regenerate 01_production_spine.sql: its one text column, ddl, is the file body
-- below the header.
WITH tabs(t, ord) AS (VALUES
 ('tenants',1),('tenant_members',2),('user_roles',3),('vehicle_listings',4),('vehicles',5),('vehicle_instances',6),('vehicle_external_refs',7),
 ('integration_connections',8),('integration_connection_keys',9),('integration_inbox',10),('integration_source_versions',11),('integration_outbox',12),
 ('integration_direction_flags',13),('service_visits',14),('vehicle_files',15),('inspection_evidence',16),('repair_items',17),('repair_item_status_history',18),
 ('acquisition_records',19),('vehicle_history_setting_keys',20),('vehicle_history_settings',21),('vehicle_history_audit',22),('vehicle_identity_quarantine',23),('audit_log',24)),
fns(f) AS (VALUES ('integration_apply_event'),('integration_claim_inbox'),('integration_connection_secrets'),('integration_delivery_allowed'),('integration_fail_inbox'),
 ('integration_key_secret'),('integration_quarantine'),('integration_record_source_version'),('integration_replay_inbox'),('vehicle_history_audit_write'),
 ('vehicle_history_effective_setting'),('vehicle_history_flag'),('vehicle_history_is_manager'),('vehicle_history_is_platform_admin'),('vehicle_history_is_service'),
 ('vehicle_history_append_only'),('current_tenant_id'),('has_role'),('update_updated_at_column'),('repair_items_record_status'),('set_tenant_id_vehicle_files'),
 ('active_vehicle_instance'),('vehicle_instance_link_guard'),('vehicle_instance_stamp'),('vehicle_instances_custody_guard'),('is_tenant_manager')),
rel AS (SELECT c.oid, c.relname, t.ord, c.relrowsecurity FROM tabs t JOIN pg_class c ON c.relname=t.t JOIN pg_namespace n ON n.oid=c.relnamespace AND n.nspname='public'),
procs AS (SELECT p.oid, p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace AND n.nspname='public' JOIN fns ON fns.f=p.proname),
types AS (
  SELECT DISTINCT ty.oid, ty.typname FROM rel JOIN pg_attribute a ON a.attrelid=rel.oid AND a.attnum>0 AND NOT a.attisdropped JOIN pg_type ty ON ty.oid=a.atttypid JOIN pg_namespace tn ON tn.oid=ty.typnamespace AND tn.nspname='public' WHERE ty.typtype='e'
  UNION SELECT ty.oid, ty.typname FROM pg_type ty JOIN pg_namespace tn ON tn.oid=ty.typnamespace AND tn.nspname='public' WHERE ty.typname='app_role'),
out(sec, ord, sub, line) AS (
  SELECT 1, 0, ty.typname, format('DO $t$ BEGIN CREATE TYPE public.%I AS ENUM (%s); EXCEPTION WHEN duplicate_object THEN NULL; END $t$;', ty.typname,
     (SELECT string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid=ty.oid)) FROM types ty
  UNION ALL
  SELECT 2, rel.ord, rel.relname, format(E'CREATE TABLE IF NOT EXISTS public.%I (\n%s\n);', rel.relname,
     (SELECT string_agg(format('  %I %s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
        CASE WHEN d.adbin IS NOT NULL AND a.attgenerated='' THEN ' DEFAULT '||pg_get_expr(d.adbin, d.adrelid) ELSE '' END,
        CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END), E',\n' ORDER BY a.attnum)
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=rel.oid AND a.attnum>0 AND NOT a.attisdropped)) FROM rel
  UNION ALL
  SELECT 3, rel.ord + CASE WHEN co.contype='f' THEN 1000 ELSE 0 END, rel.relname||':'||co.conname, format('DO $c$ BEGIN ALTER TABLE public.%I ADD CONSTRAINT %I %s; EXCEPTION WHEN duplicate_object OR duplicate_table OR invalid_table_definition THEN NULL; END $c$;', rel.relname, co.conname, pg_get_constraintdef(co.oid))
    FROM rel JOIN pg_constraint co ON co.conrelid=rel.oid
    WHERE co.contype IN ('p','u','c','x') OR (co.contype='f' AND (co.confrelid IN (SELECT oid FROM rel) OR co.confrelid='auth.users'::regclass))
  UNION ALL
  SELECT 4, rel.ord, ic.relname, replace(replace(pg_get_indexdef(i.indexrelid), 'CREATE INDEX ', 'CREATE INDEX IF NOT EXISTS '), 'CREATE UNIQUE INDEX ', 'CREATE UNIQUE INDEX IF NOT EXISTS ') ||';'
    FROM rel JOIN pg_index i ON i.indrelid=rel.oid JOIN pg_class ic ON ic.oid=i.indexrelid
    WHERE NOT EXISTS (SELECT 1 FROM pg_constraint co WHERE co.conindid=i.indexrelid)
  UNION ALL
  SELECT 5, 0, p.proname, pg_get_functiondef(p.oid)||';' FROM procs p
  UNION ALL
  SELECT 6, 0, p.proname, format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated;', p.oid::regprocedure) FROM procs p
  UNION ALL
  SELECT 6, 1, p.proname||':'||g.r, format('GRANT EXECUTE ON FUNCTION %s TO %I;', p.oid::regprocedure, g.r)
    FROM procs p JOIN pg_proc pp ON pp.oid=p.oid, LATERAL (SELECT CASE WHEN x.grantee=0 THEN 'public' ELSE pg_get_userbyid(x.grantee) END r FROM aclexplode(coalesce(pp.proacl, acldefault('f', pp.proowner))) x WHERE x.privilege_type='EXECUTE') g
    WHERE g.r IN ('anon','authenticated','service_role','public')
  UNION ALL
  SELECT 7, rel.ord, rel.relname, CASE WHEN rel.relrowsecurity THEN format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', rel.relname) ELSE format('-- RLS off on %I in production', rel.relname) END FROM rel
  UNION ALL
  SELECT 7, rel.ord, rel.relname||':acl', format('REVOKE ALL ON public.%I FROM anon, authenticated;', rel.relname) FROM rel
  UNION ALL
  SELECT 7, rel.ord, rel.relname||':acl:'||g.r, format('GRANT %s ON public.%I TO %I;', g.privs, rel.relname, g.r)
    FROM rel JOIN pg_class c ON c.oid=rel.oid, LATERAL (SELECT pg_get_userbyid(x.grantee) r, string_agg(x.privilege_type, ', ' ORDER BY x.privilege_type) privs FROM aclexplode(c.relacl) x WHERE pg_get_userbyid(x.grantee) IN ('anon','authenticated') AND x.privilege_type <> 'MAINTAIN' GROUP BY 1) g
  UNION ALL
  SELECT 8, rel.ord, rel.relname||':'||pp.polname, format(E'DROP POLICY IF EXISTS %I ON public.%I;\nCREATE POLICY %I ON public.%I AS %s FOR %s TO %s%s%s;', pp.polname, rel.relname, pp.polname, rel.relname,
     CASE WHEN pp.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
     CASE pp.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END,
     (SELECT string_agg(CASE WHEN r=0 THEN 'public' ELSE quote_ident(pg_get_userbyid(r)) END, ', ') FROM unnest(pp.polroles) r),
     CASE WHEN pp.polqual IS NOT NULL THEN E'\n  USING ('||pg_get_expr(pp.polqual, pp.polrelid)||')' ELSE '' END,
     CASE WHEN pp.polwithcheck IS NOT NULL THEN E'\n  WITH CHECK ('||pg_get_expr(pp.polwithcheck, pp.polrelid)||')' ELSE '' END)
    FROM rel JOIN pg_policy pp ON pp.polrelid=rel.oid
    WHERE NOT EXISTS (SELECT 1 FROM unnest(pp.polroles) r WHERE r<>0 AND pg_get_userbyid(r) NOT IN ('anon','authenticated','service_role'))
  UNION ALL
  SELECT 10, rel.ord, rel.relname||':'||pp.polname, format('-- OMITTED policy %s on %s (its role exists only in production)', pp.polname, rel.relname)
    FROM rel JOIN pg_policy pp ON pp.polrelid=rel.oid
    WHERE EXISTS (SELECT 1 FROM unnest(pp.polroles) r WHERE r<>0 AND pg_get_userbyid(r) NOT IN ('anon','authenticated','service_role'))
  UNION ALL
  SELECT 9, rel.ord, tg.tgname, format(E'DROP TRIGGER IF EXISTS %I ON public.%I;\n%s;', tg.tgname, rel.relname, pg_get_triggerdef(tg.oid))
    FROM rel JOIN pg_trigger tg ON tg.tgrelid=rel.oid AND NOT tg.tgisinternal WHERE tg.tgfoid IN (SELECT oid FROM procs)
  UNION ALL
  SELECT 10, rel.ord, tg.tgname, format('-- OMITTED trigger %s on %s (calls %s, outside the integration closure)', tg.tgname, rel.relname, tg.tgfoid::regproc)
    FROM rel JOIN pg_trigger tg ON tg.tgrelid=rel.oid AND NOT tg.tgisinternal WHERE tg.tgfoid NOT IN (SELECT oid FROM procs)
  UNION ALL
  SELECT 11, 0, 'keys', format('INSERT INTO public.vehicle_history_setting_keys SELECT * FROM json_populate_recordset(NULL::public.vehicle_history_setting_keys, %L) ON CONFLICT DO NOTHING;', (SELECT json_agg(k) FROM public.vehicle_history_setting_keys k)::text)
)
SELECT 'SET check_function_bodies = off;'||E'\n'||string_agg(line, E'\n' ORDER BY sec, ord, sub) AS ddl FROM out


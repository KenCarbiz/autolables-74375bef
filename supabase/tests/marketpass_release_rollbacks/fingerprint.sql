-- Catalog fingerprint of one database: one line per object, ordered. Used only by test-marketpass-release-rollbacks.sh.
-- Row contents ignore keys ending in _at, so that a re-apply on another day of the same seed compares equal.
\pset tuples_only on
\pset format unaligned
CREATE OR REPLACE FUNCTION pg_temp.acl(a aclitem[]) RETURNS text LANGUAGE sql AS
$$ SELECT CASE WHEN a IS NULL THEN 'default' ELSE coalesce((SELECT string_agg(x::text,',' ORDER BY x::text) FROM unnest(a) x),'empty') END $$;
SELECT x FROM (
 SELECT 'function '||p.oid::regprocedure::text||' def='||md5(CASE WHEN p.prokind='a' THEN p.prosrc ELSE pg_get_functiondef(p.oid) END)||' secdef='||p.prosecdef||' cfg='||coalesce(array_to_string(p.proconfig,';'),'')||' acl='||pg_temp.acl(p.proacl) AS x
   FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
 UNION ALL SELECT 'relation '||c.relkind::text||' '||c.relname||' rls='||c.relrowsecurity||' force='||c.relforcerowsecurity||' opts='||coalesce(array_to_string(c.reloptions,';'),'')||' acl='||pg_temp.acl(c.relacl)
   FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','m','S','f','p')
 UNION ALL SELECT 'column '||c.relname||'.'||a.attname||' pos='||row_number() OVER (PARTITION BY c.oid ORDER BY a.attnum)||' '||format_type(a.atttypid,a.atttypmod)||' notnull='||a.attnotnull||' identity='||a.attidentity::text||' generated='||a.attgenerated::text
   ||' default='||coalesce(pg_get_expr(d.adbin,d.adrelid),'')||' acl='||pg_temp.acl(a.attacl)
   FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
   WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','v','m','f','p') AND a.attnum>0 AND NOT a.attisdropped
 UNION ALL SELECT 'view '||c.relname||' '||md5(pg_get_viewdef(c.oid)) FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('v','m')
 UNION ALL SELECT 'sequence '||c.relname||' type='||s.seqtypid::regtype::text||' start='||s.seqstart||' inc='||s.seqincrement||' max='||s.seqmax||' min='||s.seqmin||' cycle='||s.seqcycle
   FROM pg_sequence s JOIN pg_class c ON c.oid=s.seqrelid WHERE c.relnamespace='public'::regnamespace
 UNION ALL SELECT 'constraint '||coalesce(nullif(conrelid,0)::regclass::text,contypid::regtype::text)||'.'||conname||' '||pg_get_constraintdef(oid)||' validated='||convalidated FROM pg_constraint WHERE connamespace='public'::regnamespace
 UNION ALL SELECT 'trigger '||t.tgrelid::regclass::text||'.'||t.tgname||' '||pg_get_triggerdef(t.oid)||' enabled='||t.tgenabled::text
   FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace IN ('public'::regnamespace,'auth'::regnamespace)
 UNION ALL SELECT 'index '||pg_get_indexdef(i.indexrelid)||' valid='||i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid=i.indrelid WHERE c.relnamespace='public'::regnamespace
 UNION ALL SELECT 'policy '||tablename||'.'||policyname||' '||permissive||' '||array_to_string(roles,',')||' '||cmd||' using='||coalesce(qual,'')||' check='||coalesce(with_check,'') FROM pg_policies WHERE schemaname='public'
 UNION ALL SELECT 'type '||t.typname||' kind='||t.typtype::text||' acl='||pg_temp.acl(t.typacl)||' labels='||coalesce((SELECT string_agg(enumlabel,',' ORDER BY enumsortorder) FROM pg_enum e WHERE e.enumtypid=t.oid),'')
   FROM pg_type t LEFT JOIN pg_class c ON c.oid=t.typrelid WHERE t.typnamespace='public'::regnamespace AND t.typtype IN ('e','d','r','c') AND coalesce(c.relkind,'c')='c'
 UNION ALL SELECT 'schema '||nspname||' acl='||pg_temp.acl(nspacl) FROM pg_namespace WHERE nspname NOT LIKE 'pg\_%' AND nspname<>'information_schema'
 UNION ALL SELECT 'default-acl '||pg_get_userbyid(defaclrole)||' '||coalesce(defaclnamespace::regnamespace::text,'-')||' '||defaclobjtype::text||' '||pg_temp.acl(defaclacl) FROM pg_default_acl
 UNION ALL SELECT 'role '||rolname||' login='||rolcanlogin||' super='||rolsuper||' inherit='||rolinherit||' bypassrls='||rolbypassrls||' createrole='||rolcreaterole||' createdb='||rolcreatedb||' replication='||rolreplication||' connlimit='||rolconnlimit||' validuntil='||coalesce(rolvaliduntil::text,'')
   ||' password='||(SELECT CASE WHEN a.rolpassword IS NULL THEN 'none' ELSE 'set' END FROM pg_authid a WHERE a.rolname=pg_roles.rolname) FROM pg_roles WHERE rolname NOT LIKE 'pg\_%'
 UNION ALL SELECT 'role-setting '||coalesce(nullif(setrole,0)::regrole::text,'-')||' '||array_to_string(setconfig,';') FROM pg_db_role_setting WHERE setrole<>0
 UNION ALL SELECT 'membership '||pg_get_userbyid(roleid)||' -> '||pg_get_userbyid(member)||' '||(to_jsonb(m)-'oid'-'roleid'-'member'-'grantor')::text FROM pg_auth_members m WHERE pg_get_userbyid(member) NOT LIKE 'pg\_%'
) s ORDER BY x COLLATE "C";
SELECT format('SELECT %L||count(*)||'' md5=''||coalesce(md5(string_agg(r,''|'' ORDER BY r)),''-'') FROM (SELECT (SELECT coalesce(jsonb_object_agg(key,value),''{}''::jsonb) FROM jsonb_each(to_jsonb(t)) WHERE key !~ ''_at$'')::text AS r FROM public.%I t) q',
  'rows '||relname||' n=',relname)
 FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' ORDER BY relname COLLATE "C" \gexec

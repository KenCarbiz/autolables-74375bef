-- Read only. What the native delivery credential can reach, derived by walking the catalog of the connected database.
-- Run it after 20270102110000_marketpass_native_delivery_runtime_role.sql, and again after any later migration.
-- Every row must say ok = true, except "through PUBLIC", which is a list for a person to read: a privilege granted to
-- PUBLIC belongs to every role in the database, so no migration of this credential can take it away. Anything there
-- marked "owner rights" runs as its owner and deserves a decision.
-- It can also be run before the migration: the "through PUBLIC" rows are already true then, the others say false.
WITH r AS (SELECT to_regrole('mp_native_delivery_runtime')::oid AS runtime,to_regrole('mp_native_delivery_login')::oid AS login),
who AS (SELECT r.runtime AS id FROM r UNION ALL SELECT r.login FROM r),
approved AS (SELECT to_regprocedure('public.'||x)::oid AS id FROM unnest(ARRAY[
 'mp_claim_artwork_exchange_nonce(text,uuid,bigint)','mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid)','mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)',
 'mp_effective_dealer_media_preferences(uuid,uuid)','mp_composition_resolve(uuid,uuid,uuid,text,text)','mp_rendition_approvals_current(uuid,uuid,text)','mp_generation_lineage_ancestry(text[])',
 'mp_native_delivery_vehicle(uuid,uuid,uuid)','mp_native_delivery_registry(uuid,uuid,uuid)','mp_native_delivery_digest_evidence(uuid,text[])','mp_native_delivery_trust(text[])','mp_native_delivery_layout_policy(uuid,uuid,text)',
 'mp_media_request_grant_current(uuid,text,text,text,uuid,uuid,uuid,text,text,uuid,text)','mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid)','mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid)',
 'mp_media_billing_authority(text,uuid,text)','mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)']) x),
-- The schemas of this application and its extensions that the credential may enter.
sch AS (SELECT n.oid,n.nspname FROM pg_namespace n WHERE n.nspname !~ '^(pg_|information_schema$)'),
fn AS (SELECT p.oid,p.prosecdef,p.prorettype,EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0) AS open,
  EXISTS(SELECT 1 FROM who WHERE has_function_privilege(who.id,p.oid,'EXECUTE')) AS may,(has_schema_privilege('public',s.oid,'USAGE')) AS enter,
  EXISTS(SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e') AS extension
 FROM pg_proc p JOIN sch s ON s.oid=p.pronamespace),
rel AS (SELECT c.oid FROM pg_class c JOIN sch s ON s.oid=c.relnamespace WHERE c.relkind IN ('r','v','m','f','p') AND EXISTS(SELECT 1 FROM who WHERE has_table_privilege(who.id,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  OR has_any_column_privilege(who.id,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))),
seq AS (SELECT c.oid FROM pg_class c JOIN sch s ON s.oid=c.relnamespace WHERE c.relkind='S' AND EXISTS(SELECT 1 FROM who WHERE has_sequence_privilege(who.id,c.oid,'USAGE,SELECT,UPDATE')))
SELECT 1 AS n,'both roles exist without special attributes' AS item,(SELECT count(*)=2 AND bool_and(NOT (x.rolsuper OR x.rolinherit OR x.rolcreaterole OR x.rolcreatedb OR x.rolreplication OR x.rolbypassrls) AND NOT (x.rolcanlogin AND x.rolname='mp_native_delivery_runtime')) FROM pg_roles x JOIN who ON who.id=x.oid) AS ok,
 (SELECT string_agg(x.rolname||CASE WHEN x.rolcanlogin THEN ' can sign in' ELSE ' cannot sign in' END,', ' ORDER BY x.rolname) FROM pg_roles x JOIN who ON who.id=x.oid) AS detail
UNION ALL SELECT 2,'the login is a member of the runtime role and of nothing else, and the runtime role of nothing',
 coalesce((SELECT array_agg(m.roleid) FROM pg_auth_members m WHERE m.member=r.login)=ARRAY[r.runtime] AND NOT EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.runtime),false),
 (SELECT string_agg(m.member::regrole||' in '||m.roleid::regrole,', ') FROM pg_auth_members m JOIN who ON who.id=m.member) FROM r
UNION ALL SELECT 3,'the seventeen approved functions are executable and nothing else is, apart from PUBLIC',
 (SELECT count(*)=17 AND bool_and(a.id IS NOT NULL AND coalesce(has_function_privilege(r.runtime,a.id,'EXECUTE'),false)) FROM approved a) AND NOT EXISTS(SELECT 1 FROM fn WHERE fn.may AND NOT fn.open AND fn.oid NOT IN (SELECT a.id FROM approved a WHERE a.id IS NOT NULL)),
 (SELECT string_agg(fn.oid::regprocedure::text,', ') FROM fn WHERE fn.may AND NOT fn.open AND fn.oid NOT IN (SELECT a.id FROM approved a WHERE a.id IS NOT NULL)) FROM r
UNION ALL SELECT 4,'no approved function is open to PUBLIC',(SELECT count(*)=17 AND NOT bool_or(fn.open) FROM fn JOIN approved a ON a.id=fn.oid),NULL
UNION ALL SELECT 5,'no table, view or column',r.runtime IS NOT NULL AND NOT EXISTS(SELECT 1 FROM rel),(SELECT string_agg(rel.oid::regclass::text,', ') FROM rel) FROM r
UNION ALL SELECT 6,'no sequence',r.runtime IS NOT NULL AND NOT EXISTS(SELECT 1 FROM seq),(SELECT string_agg(seq.oid::regclass::text,', ') FROM seq) FROM r
UNION ALL SELECT 7,'cannot create in any schema or database, and cannot read the password catalog',
 r.runtime IS NOT NULL AND NOT EXISTS(SELECT 1 FROM who,pg_namespace n WHERE has_schema_privilege(who.id,n.oid,'CREATE')) AND NOT EXISTS(SELECT 1 FROM who WHERE has_database_privilege(who.id,current_database(),'CREATE') OR has_table_privilege(who.id,'pg_catalog.pg_authid','SELECT')),
 (SELECT string_agg(DISTINCT n.nspname,', ') FROM who,pg_namespace n WHERE has_schema_privilege(who.id,n.oid,'CREATE')) FROM r
UNION ALL SELECT 8,'through PUBLIC: temporary tables in its own session',NULL,CASE WHEN EXISTS(SELECT 1 FROM pg_database d,aclexplode(coalesce(d.datacl,acldefault('d',d.datdba))) a WHERE d.datname=current_database() AND a.grantee=0 AND a.privilege_type='TEMPORARY') THEN 'yes' ELSE 'no' END
UNION ALL SELECT 9,'through PUBLIC: owner rights',NULL,(SELECT string_agg(fn.oid::regprocedure::text,', ' ORDER BY fn.oid::regprocedure::text) FROM fn WHERE fn.open AND fn.enter AND fn.prosecdef AND fn.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype))
UNION ALL SELECT 10,'through PUBLIC: caller''s own rights, not from an extension',NULL,(SELECT string_agg(fn.oid::regprocedure::text,', ' ORDER BY fn.oid::regprocedure::text) FROM fn WHERE fn.open AND fn.enter AND NOT fn.prosecdef AND NOT fn.extension AND fn.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype))
UNION ALL SELECT 11,'through PUBLIC: extension functions',NULL,(SELECT count(*)::text FROM fn WHERE fn.open AND fn.enter AND fn.extension)
ORDER BY 1;

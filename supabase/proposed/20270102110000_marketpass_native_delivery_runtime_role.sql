-- PROPOSED, never applied to a hosted database. The database identity of the native delivery host
-- (services/marketpass-media-storage/native-delivery-server.mjs). Replaces the earlier proposed login file, which
-- granted service_role.
--   mp_native_delivery_runtime   NOLOGIN. May execute the seventeen functions the host calls, and nothing else.
--   mp_native_delivery_login     Created unable to sign in and without a password. A member of the runtime role only,
--                                which it has to assume with SET ROLE: it inherits nothing.
-- This file holds no password and applying it lets nobody in. Signing in starts when the owner privately runs the one
-- ALTER ROLE statement described in NATIVE-DELIVERY-PINS.md ("The credential").
-- Nothing is taken from service_role or any other role, so the Customer Room and the v1 exchange are unchanged.
-- Every function here runs with its owner's rights, so the runtime role needs no table, view or sequence.
-- What PUBLIC may execute, every role may: supabase/manual/marketpass_native_delivery_credential_readback.sql lists it.
-- Requires 20270101110000, 20270101120000 and the owner-run sandbox file of 20270101120000; applying without them is
-- refused. Replaying is safe and never changes a password or whether the login may sign in.
DO $$
DECLARE f text; bad text; n integer;
 api text[]:=ARRAY[
  -- rpc(), the NATIVE_RPC table of native-delivery-server.mjs
  'mp_claim_artwork_exchange_nonce(text,uuid,bigint)',
  'mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid)',
  'mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)',
  'mp_effective_dealer_media_preferences(uuid,uuid)',
  'mp_composition_resolve(uuid,uuid,uuid,text,text)',
  'mp_rendition_approvals_current(uuid,uuid,text)',
  'mp_generation_lineage_ancestry(text[])',
  'mp_native_delivery_vehicle(uuid,uuid,uuid)',
  'mp_native_delivery_registry(uuid,uuid,uuid)',
  'mp_native_delivery_digest_evidence(uuid,text[])',
  'mp_native_delivery_trust(text[])',
  'mp_native_delivery_layout_policy(uuid,uuid,text)',
  -- execute(), the five statements of server-authority-ports.mjs
  'mp_media_request_grant_current(uuid,text,text,text,uuid,uuid,uuid,text,text,uuid,text)',
  'mp_media_delivery_evidence(uuid,uuid,uuid,text,text,uuid)',
  'mp_media_billing_mapping(uuid,uuid,uuid,text,text,uuid)',
  'mp_media_billing_authority(text,uuid,text)',
  'mp_private_rendition_lookup_service(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)'];
 evidence text[]:=ARRAY['mp_artwork_configuration_documents','mp_vehicle_decode_records','mp_vehicle_photograph_subjects','mp_vehicle_photographs','mp_vehicle_photograph_decisions',
  'mp_marketpass_layout_policy','mp_artwork_delivery_approvals','mp_artwork_digest_provenance','mp_artwork_digest_verifications'];
BEGIN
 -- 1. Prerequisites.
 SELECT string_agg(x,', ') INTO bad FROM unnest(api) x WHERE to_regprocedure('public.'||x) IS NULL;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'requires 20270101110000, 20270101120000 and their prerequisites; missing: %',bad USING ERRCODE='55000'; END IF;
 SELECT string_agg(x,', ') INTO bad FROM unnest(evidence) x WHERE to_regclass('public.'||x) IS NULL;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'requires 20270101110000; missing: %',bad USING ERRCODE='55000'; END IF;
 SELECT string_agg(p.oid::regprocedure::text,', ') INTO bad FROM pg_proc p WHERE p.oid=ANY(SELECT to_regprocedure('public.'||x)::oid FROM unnest(api) x)
  AND (NOT p.prosecdef OR NOT 'search_path=pg_catalog'=ANY(coalesce(p.proconfig,'{}'))
   OR EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0));
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'not an owner-rights function with a fixed search path, or open to PUBLIC: %',bad USING ERRCODE='55000'; END IF;
 SELECT string_agg(DISTINCT a.grantee::regrole::text||' on '||c.relname,', ') INTO bad FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
  WHERE c.oid=ANY(SELECT to_regclass('public.'||x)::oid FROM unnest(evidence) x) AND a.grantee<>c.relowner;
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'another role can reach the delivery evidence; run the owner-run sandbox file of 20270101120000 first: %',bad USING ERRCODE='55000'; END IF;

 -- 2. The two roles. Existing ones are checked below, never altered into shape.
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_native_delivery_runtime') THEN
  CREATE ROLE mp_native_delivery_runtime NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='mp_native_delivery_login') THEN
  CREATE ROLE mp_native_delivery_login NOLOGIN NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 8;
 END IF;
 GRANT USAGE ON SCHEMA public TO mp_native_delivery_runtime;
 FOREACH f IN ARRAY api LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO mp_native_delivery_runtime',f); END LOOP;
 GRANT mp_native_delivery_runtime TO mp_native_delivery_login;
 ALTER ROLE mp_native_delivery_login SET statement_timeout='5s';

 -- 3. The exact shape, or nothing is applied.
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname IN ('mp_native_delivery_runtime','mp_native_delivery_login')
   AND (rolsuper OR rolinherit OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls OR (rolcanlogin AND rolname='mp_native_delivery_runtime') OR (rolname='mp_native_delivery_login' AND rolconnlimit NOT BETWEEN 1 AND 8))) THEN
  RAISE EXCEPTION 'a native delivery role has an attribute it must not have' USING ERRCODE='55000';
 END IF;
 -- PostgreSQL 16 and later make a creator who is not a superuser an administrator of the role it made. That entry may
 -- neither inherit nor assume the role; the columns are read through JSON because version 15 does not have them.
 SELECT string_agg(m.member::regrole||' in '||m.roleid::regrole,', ') INTO bad FROM pg_auth_members m
  WHERE (m.member IN ('mp_native_delivery_runtime'::regrole,'mp_native_delivery_login'::regrole) OR m.roleid IN ('mp_native_delivery_runtime'::regrole,'mp_native_delivery_login'::regrole))
   AND NOT (m.roleid='mp_native_delivery_runtime'::regrole AND m.member='mp_native_delivery_login'::regrole AND NOT m.admin_option AND NOT coalesce((to_jsonb(m)->>'inherit_option')::boolean,false))
   AND NOT (m.member=(SELECT oid FROM pg_roles WHERE rolname=current_user) AND NOT coalesce((to_jsonb(m)->>'inherit_option')::boolean,true) AND NOT coalesce((to_jsonb(m)->>'set_option')::boolean,true));
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'unexpected membership: %',bad USING ERRCODE='55000'; END IF;
 -- pg_shdepend names every object whose privileges mention a role, of every kind, and everything the role owns.
 SELECT string_agg(pg_describe_object(d.classid,d.objid,d.objsubid),', ') INTO bad FROM pg_shdepend d
  WHERE d.refclassid='pg_authid'::regclass AND d.refobjid IN ('mp_native_delivery_runtime'::regrole,'mp_native_delivery_login'::regrole)
   AND d.dbid IN (0,(SELECT oid FROM pg_database WHERE datname=current_database())) AND d.classid<>'pg_auth_members'::regclass
   AND NOT (d.deptype='a' AND d.refobjid='mp_native_delivery_runtime'::regrole AND (
    (d.classid='pg_proc'::regclass AND d.objid=ANY(SELECT to_regprocedure('public.'||x)::oid FROM unnest(api) x)) OR (d.classid='pg_namespace'::regclass AND d.objid='public'::regnamespace)));
 IF bad IS NOT NULL THEN RAISE EXCEPTION 'a native delivery role owns or may use more than the seventeen functions: %',bad USING ERRCODE='55000'; END IF;
 SELECT count(*) INTO n FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a WHERE a.grantee='mp_native_delivery_runtime'::regrole AND a.privilege_type='EXECUTE' AND NOT a.is_grantable;
 IF n<>cardinality(api) OR n<>17 THEN RAISE EXCEPTION 'the runtime role holds % function grants, not seventeen',n USING ERRCODE='55000'; END IF;
 IF has_schema_privilege('mp_native_delivery_runtime','public','CREATE') THEN RAISE EXCEPTION 'PUBLIC may create objects in schema public' USING ERRCODE='55000'; END IF;
END $$;

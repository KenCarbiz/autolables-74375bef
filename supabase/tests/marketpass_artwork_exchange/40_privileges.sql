-- Privileges: anon, authenticated, sandbox_exec and PUBLIC read and execute nothing;
-- service_role executes exactly the four runtime functions and reads no table.
\set ON_ERROR_STOP 1
\ir ../marketpass_media_integration/02_helpers.sql
BEGIN;
DO $$
DECLARE f text; t text; r text; bad text:=''; n integer;
 runtime text[]:=ARRAY['public.mp_claim_artwork_exchange_nonce(text,uuid,bigint)','public.mp_purge_artwork_exchange_nonces(integer)',
  'public.mp_artwork_exchange_authority(uuid,uuid,uuid,text,text,text,text,uuid)','public.mp_artwork_exchange_reference(uuid,uuid,uuid,text,text,text,text,uuid)'];
 closed text[]:=ARRAY['public.mp_issue_artwork_placement_grant(uuid,uuid,text,text,timestamptz,text)','public.mp_set_artwork_placement_grant_status(uuid,bigint,text,text)',
  'public.mp_artwork_placement_grant_guard()','public.mp_artwork_placement_grant_audit_write()','public.mp_artwork_exchange_reject_mutation()',
  'public.mp_autofilm_rooftop_revision()','public.mp_artwork_exchange_climate_revision(uuid,uuid,uuid)'];
 tables text[]:=ARRAY['public.mp_artwork_exchange_nonces','public.mp_artwork_placement_grants','public.mp_artwork_placement_grant_audit','public.mp_autofilm_rooftop_stores'];
 privs text[]:=ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'];
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','sandbox_exec','public'] LOOP
  FOREACH f IN ARRAY runtime||closed LOOP
   IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||' executes '||f||'; '; END IF;
  END LOOP;
  FOREACH t IN ARRAY tables LOOP
   FOREACH f IN ARRAY privs LOOP
    IF has_table_privilege(r,t::regclass,f) THEN bad:=bad||r||' has '||f||' on '||t||'; '; END IF;
   END LOOP;
  END LOOP;
  IF has_sequence_privilege(r,'public.mp_artwork_placement_grant_audit_seq_seq','USAGE') OR has_sequence_privilege(r,'public.mp_artwork_placement_grant_audit_seq_seq','SELECT') THEN
   bad:=bad||r||' has the audit sequence; ';
  END IF;
 END LOOP;
 PERFORM pg_temp.ok(bad='','anon, authenticated, sandbox_exec and PUBLIC execute no new function and hold no privilege on any new table or the audit sequence');
 bad:='';
 FOREACH f IN ARRAY runtime LOOP
  IF NOT has_function_privilege('service_role',f::regprocedure,'EXECUTE') THEN bad:=bad||f||'; '; END IF;
 END LOOP;
 PERFORM pg_temp.ok(bad='','service_role executes the four runtime functions');
 bad:='';
 FOREACH f IN ARRAY closed LOOP
  IF has_function_privilege('service_role',f::regprocedure,'EXECUTE') THEN bad:=bad||f||'; '; END IF;
 END LOOP;
 PERFORM pg_temp.ok(bad='','service_role executes no other new function (grant commands, triggers, climate source are owner-only)');
 bad:='';
 FOREACH t IN ARRAY tables LOOP
  FOREACH f IN ARRAY privs LOOP
   IF has_table_privilege('service_role',t::regclass,f) THEN bad:=bad||f||' on '||t||'; '; END IF;
  END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(bad='','service_role holds no privilege on any new table (or the mapping table)');
 PERFORM pg_temp.ok(NOT has_sequence_privilege('service_role','public.mp_artwork_placement_grant_audit_seq_seq','USAGE'),'service_role has no privilege on the audit sequence');
 SELECT count(*) INTO n FROM pg_class c WHERE c.oid=ANY(ARRAY['public.mp_artwork_exchange_nonces'::regclass,'public.mp_artwork_placement_grants'::regclass,'public.mp_artwork_placement_grant_audit'::regclass]) AND c.relrowsecurity;
 PERFORM pg_temp.ok(n=3,'row level security is on for all three new tables');
 SELECT count(*) INTO n FROM pg_policy WHERE polrelid IN ('public.mp_artwork_exchange_nonces'::regclass,'public.mp_artwork_placement_grants'::regclass,'public.mp_artwork_placement_grant_audit'::regclass);
 PERFORM pg_temp.ok(n=0,'there are no policies on them');
 bad:='';
 FOR f IN SELECT p.oid::regprocedure::text FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND (p.proname LIKE 'mp\_%artwork\_%' OR p.proname IN ('mp_autofilm_rooftop_revision','mp_claim_artwork_exchange_nonce'))
  AND NOT coalesce(p.proconfig,'{}')::text[] && ARRAY['search_path=pg_catalog'] LOOP bad:=bad||f||'; '; END LOOP;
 PERFORM pg_temp.ok(bad='','every new function pins search_path to pg_catalog');
 PERFORM pg_temp.ok((SELECT count(*) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\_%artwork\_%')>=10,'the function filter matched the new functions');
 PERFORM pg_temp.ok((SELECT bool_and(p.prosecdef) FROM pg_proc p WHERE p.oid=ANY(ARRAY(SELECT x::regprocedure::oid FROM unnest(runtime) x))),'the four runtime functions are SECURITY DEFINER (service_role has no table access)');
 PERFORM pg_temp.ok((SELECT NOT bool_or(p.prosecdef) FROM pg_proc p WHERE p.oid=ANY(ARRAY(SELECT x::regprocedure::oid FROM unnest(closed) x))),'the owner-only command functions are SECURITY INVOKER');
END $$;

-- Real denial as each role.
DO $$
DECLARE r text; ok boolean; n integer;
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','sandbox_exec'] LOOP
  EXECUTE format('SET LOCAL ROLE %I',r);
  BEGIN PERFORM public.mp_claim_artwork_exchange_nonce('autofilm-server',gen_random_uuid(),floor(extract(epoch FROM clock_timestamp())*1000)::bigint+5000); ok:=false;
  EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
  RESET ROLE;
  PERFORM pg_temp.ok(ok,r||' cannot claim a nonce');
  EXECUTE format('SET LOCAL ROLE %I',r);
  BEGIN PERFORM 1 FROM public.mp_artwork_placement_grants; ok:=false; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
  RESET ROLE;
  PERFORM pg_temp.ok(ok,r||' cannot read the grants');
  EXECUTE format('SET LOCAL ROLE %I',r);
  BEGIN PERFORM * FROM public.mp_artwork_exchange_reference(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'1HGCM82633A004352','autofilm','marketpass','wide-16x9',gen_random_uuid()); ok:=false; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
  RESET ROLE;
  PERFORM pg_temp.ok(ok,r||' cannot read a reference');
 END LOOP;
 SET LOCAL ROLE service_role;
 BEGIN PERFORM 1 FROM public.mp_artwork_exchange_nonces; ok:=false; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
 RESET ROLE;
 PERFORM pg_temp.ok(ok,'service_role cannot read the nonce table directly');
 SET LOCAL ROLE service_role;
 BEGIN PERFORM public.mp_issue_artwork_placement_grant(gen_random_uuid(),gen_random_uuid(),'autofilm','marketpass',now()+interval '1 day','x'); ok:=false; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
 RESET ROLE;
 PERFORM pg_temp.ok(ok,'service_role cannot issue a grant');
 SET LOCAL ROLE service_role;
 BEGIN PERFORM * FROM public.mp_artwork_exchange_climate_revision(gen_random_uuid(),gen_random_uuid(),gen_random_uuid()); ok:=false; EXCEPTION WHEN insufficient_privilege THEN ok:=true; END;
 RESET ROLE;
 PERFORM pg_temp.ok(ok,'service_role cannot call the climate source directly');
END $$;
ROLLBACK;

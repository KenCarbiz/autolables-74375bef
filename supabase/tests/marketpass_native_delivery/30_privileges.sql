-- Who may execute and read what. service_role gets the five reads and nothing else.
\set ON_ERROR_STOP 1
\ir 02_helpers.sql
BEGIN;
DO $$
DECLARE r text; f text; t text; bad text:=''; denied boolean; n integer;
 reads text[]:=ARRAY['public.mp_native_delivery_vehicle(uuid,uuid,uuid)','public.mp_native_delivery_registry(uuid,uuid,uuid)','public.mp_native_delivery_digest_evidence(uuid,text[])','public.mp_native_delivery_trust(text[])','public.mp_native_delivery_layout_policy(uuid,uuid,text)'];
 internal text[]:=ARRAY['public.mp_native_delivery_as_of()','public.mp_native_delivery_stay(uuid,uuid,uuid)','public.mp_native_delivery_configuration(text)','public.mp_native_delivery_decode(uuid,text)',
  'public.mp_artwork_canonical_json(jsonb)','public.mp_artwork_configuration_digest(jsonb)','public.mp_vin_model_year(text)','public.mp_native_evidence_guard()',
  'public.mp_artwork_digest_facts(text)','public.mp_vehicle_photograph_approved(uuid)','public.mp_artwork_record_digest(text,text)','public.mp_artwork_record_digests()',
  'public.mp_artwork_digest_standing(text)'];
 admin text[]:=ARRAY['public.mp_reviewer_verify_digest(text,boolean,integer,integer,text)','public.mp_admin_flag_calibration_digest(text,text)','public.mp_admin_record_configuration_document(jsonb)','public.mp_admin_record_vehicle_decode(uuid)',
  'public.mp_admin_intake_vehicle_photograph(uuid,text,text,bigint,integer,integer,text,text)','public.mp_reviewer_decide_vehicle_photograph(uuid,text,text,text)','public.mp_admin_revoke_vehicle_photograph(uuid,text)','public.mp_admin_set_marketpass_layouts(text,bigint,text[],text)',
  'public.mp_admin_approve_artwork_delivery(uuid,uuid,text,text,text,text[],text)','public.mp_admin_revoke_artwork_delivery(uuid,text)'];
 tables text[]:=ARRAY['public.mp_artwork_configuration_documents','public.mp_vehicle_decode_records','public.mp_vehicle_photograph_subjects','public.mp_vehicle_photographs',
  'public.mp_vehicle_photograph_decisions','public.mp_marketpass_layout_policy','public.mp_artwork_delivery_approvals','public.mp_artwork_digest_provenance',
  'public.mp_artwork_digest_verifications'];
BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','sandbox_exec','public'] LOOP
  FOREACH f IN ARRAY reads||internal LOOP IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||' executes '||f||'; '; END IF; END LOOP;
 END LOOP;
 PERFORM pg_temp.ok(bad='','anon, authenticated, sandbox_exec and PUBLIC execute no read or helper');
 FOREACH f IN ARRAY reads LOOP IF NOT has_function_privilege('service_role',f::regprocedure,'EXECUTE') THEN bad:=bad||f; END IF; END LOOP;
 FOREACH f IN ARRAY internal||admin LOOP IF has_function_privilege('service_role',f::regprocedure,'EXECUTE') THEN bad:=bad||f; END IF; END LOOP;
 PERFORM pg_temp.ok(bad='','service_role executes exactly the five reads');
 FOREACH r IN ARRAY ARRAY['anon','sandbox_exec','public'] LOOP FOREACH f IN ARRAY admin LOOP IF has_function_privilege(r,f::regprocedure,'EXECUTE') THEN bad:=bad||r||f; END IF; END LOOP; END LOOP;
 PERFORM pg_temp.ok(bad='','the record commands are reachable only by a signed-in account, which each of them checks');
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role','sandbox_exec','public'] LOOP FOREACH t IN ARRAY tables LOOP
  FOREACH f IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP IF has_table_privilege(r,t::regclass,f) THEN bad:=bad||r||f||t; END IF; END LOOP; END LOOP; END LOOP;
 PERFORM pg_temp.ok(bad='','no client role holds any privilege on the nine tables');
 SELECT count(*) INTO n FROM pg_class WHERE oid=ANY(ARRAY(SELECT x::regclass::oid FROM unnest(tables) x)) AND relrowsecurity;
 PERFORM pg_temp.ok(n=9 AND NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid=ANY(ARRAY(SELECT x::regclass::oid FROM unnest(tables) x))),'row level security is on with no policy');
 SELECT count(*) INTO n FROM pg_proc p WHERE p.oid=ANY(ARRAY(SELECT x::regprocedure::oid FROM unnest(reads||internal||admin) x)) AND p.proconfig[1]='search_path=pg_catalog';
 PERFORM pg_temp.ok(n=cardinality(reads||internal||admin),'every function pins search_path to pg_catalog');
 PERFORM pg_temp.ok((SELECT bool_and(p.proconfig=ARRAY['search_path=pg_catalog','jit=off']) FROM pg_proc p WHERE p.oid=ANY(ARRAY(SELECT x::regprocedure::oid FROM unnest(reads) x))),'the reads run without JIT');
 SELECT count(*) INTO n FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'mp\_native\_delivery\_%';
 PERFORM pg_temp.ok(n=9 AND (SELECT bool_and(p.provolatile='s') FROM pg_proc p WHERE p.oid=ANY(ARRAY(SELECT x::regprocedure::oid FROM unnest(reads) x))),'nine native delivery functions; the reads are STABLE and cannot write');
 -- Real denial and real access.
 FOREACH r IN ARRAY ARRAY['anon','authenticated','sandbox_exec'] LOOP FOREACH f IN ARRAY ARRAY['SELECT public.mp_native_delivery_vehicle(NULL,NULL,NULL)','SELECT public.mp_native_delivery_registry(NULL,NULL,NULL)','SELECT public.mp_native_delivery_digest_evidence(NULL,NULL)','SELECT public.mp_native_delivery_layout_policy(NULL,NULL,NULL)','SELECT public.mp_native_delivery_trust(NULL)','SELECT public.mp_artwork_record_digest(NULL,NULL)','SELECT vin FROM public.mp_vehicle_photographs','SELECT calibration FROM public.mp_artwork_digest_provenance'] LOOP
  EXECUTE format('SET LOCAL ROLE %I',r);
  BEGIN EXECUTE f; denied:=false; EXCEPTION WHEN insufficient_privilege THEN denied:=true; WHEN others THEN denied:=false; END;
  RESET ROLE;
  PERFORM pg_temp.ok(denied,r||' is denied: '||f);
 END LOOP; END LOOP;
 SET LOCAL ROLE service_role;
 SELECT count(*) INTO n FROM public.mp_native_delivery_vehicle(NULL,NULL,NULL);
 BEGIN PERFORM 1 FROM public.mp_artwork_digest_provenance; denied:=false; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 RESET ROLE;
 PERFORM pg_temp.ok(n=0 AND denied,'service_role runs a read, gets no row for no scope, and cannot read the table');
END $$;
ROLLBACK;

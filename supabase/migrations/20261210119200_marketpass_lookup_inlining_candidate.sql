-- R3 candidate: permit inlining only for private SQL invoker functions.
-- The SECURITY DEFINER entry points retain their fixed pg_catalog search_path.
-- Owner-only direct callers must use a trusted, pinned search_path.
-- No grant changes. Reapply after supported earlier migration replay.
BEGIN;
SET LOCAL search_path=pg_catalog;
DO $guard$
DECLARE f regprocedure; p record;
BEGIN
 FOREACH f IN ARRAY ARRAY['public.mp_media_control_context_candidate(uuid,uuid,uuid,text)'::regprocedure,
 'public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text)'::regprocedure,
 'public.mp_media_head_lifecycle_candidate(uuid,uuid,uuid,text,text,text)'::regprocedure,
 'public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text)'::regprocedure] LOOP
  SELECT x.prosecdef,x.provolatile,x.prolang,x.proowner,x.proacl INTO STRICT p FROM pg_proc x WHERE x.oid=f;
  IF p.prosecdef OR p.provolatile<>'s' OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='sql') THEN
   RAISE EXCEPTION 'Refusing lookup optimization for unexpected security or language: %',f;
  END IF;
  IF EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee<>p.proowner AND a.privilege_type='EXECUTE')
   OR EXISTS(SELECT 1 FROM pg_roles r WHERE r.rolname IN ('anon','authenticated','service_role','sandbox_exec') AND has_function_privilege(r.oid,f::oid,'EXECUTE')) THEN
   RAISE EXCEPTION 'Refusing lookup optimization for non-private function: %',f;
  END IF;
 END LOOP;
END $guard$;
ALTER FUNCTION public.mp_media_control_context_candidate(uuid,uuid,uuid,text) RESET search_path;
ALTER FUNCTION public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text) RESET search_path;
ALTER FUNCTION public.mp_media_head_lifecycle_candidate(uuid,uuid,uuid,text,text,text) RESET search_path;
ALTER FUNCTION public.mp_private_rendition_lookup_candidate(uuid,uuid,uuid,text,text,text,text,uuid,text,text,text,text) RESET search_path;
COMMIT;

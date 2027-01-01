-- Owner-only integration candidate. The actor comes from authenticated request
-- claims through the installed management identity helper, never from input.
-- Not an exposed RPC: a separately reviewed least-privilege boundary is needed.
BEGIN;
CREATE OR REPLACE FUNCTION public.autospy_assignment_self_read_candidate(
 p_tenant uuid,p_store uuid,p_oem text,p_assignment uuid
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE actor uuid;
BEGIN
 actor:=public.autospy_management_auth_uid_candidate();
 IF actor IS NULL THEN RETURN NULL; END IF;
 RETURN public.autospy_assignment_read_candidate(actor,p_tenant,p_store,p_oem,p_assignment);
END $$;
REVOKE ALL ON FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_assignment_self_read_candidate(uuid,uuid,text,uuid) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

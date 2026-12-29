-- Proposed owner-only queue projection; no hosted API or new grants.
BEGIN;
CREATE INDEX IF NOT EXISTS autospy_assignment_queue_scope_candidate
 ON public.autospy_pricing_assignment_candidate(tenant_id,store_id,oem,submitted_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS autospy_assignment_queue_owner_candidate
 ON public.autospy_pricing_assignment_candidate(tenant_id,store_id,oem,assignee_id,submitted_at DESC,id DESC);
CREATE OR REPLACE FUNCTION public.autospy_assignment_queue_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_limit integer,
 p_before_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE management boolean; assigned boolean; result jsonb;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
 OR (p_before_at IS NULL)<>(p_before_id IS NULL)
 OR (p_before_at IS NOT NULL AND (NOT isfinite(p_before_at) OR p_before_at>statement_timestamp()))
 THEN RETURN NULL; END IF;
 management:=public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management');
 assigned:=public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_assigned');
 IF NOT management AND NOT assigned THEN RETURN NULL; END IF;
 WITH candidates AS MATERIALIZED (
  SELECT a.id,a.submitted_at
  FROM public.autospy_pricing_assignment_candidate a
  WHERE a.tenant_id=p_tenant AND a.store_id=p_store AND a.oem=p_oem
  AND (management OR a.assignee_id=p_user)
  AND (p_before_at IS NULL OR (a.submitted_at,a.id)<(p_before_at,p_before_id))
  ORDER BY a.submitted_at DESC,a.id DESC LIMIT p_limit+1
 ), page AS MATERIALIZED (
  SELECT c.*,public.autospy_assignment_read_candidate(p_user,p_tenant,p_store,p_oem,c.id) AS item
  FROM (SELECT * FROM candidates ORDER BY submitted_at DESC,id DESC LIMIT p_limit) c
 ), rendered AS (
  SELECT p.*,CASE WHEN p.item->>'status'='verification_integrity_exception'
   THEN jsonb_build_object('state','integrity_exception')
   ELSE public.autospy_deadline_status_candidate(p_tenant,p_store,p.id,statement_timestamp()) END AS deadline
  FROM page p
 )
 SELECT CASE WHEN EXISTS(SELECT 1 FROM page WHERE item IS NULL) THEN NULL ELSE
 jsonb_build_object('schema','autospy-assignment-queue/1','tenant_id',p_tenant,'store_id',p_store,'oem',p_oem,
 'as_of',statement_timestamp(),'scope',CASE WHEN management THEN 'management' ELSE 'assigned' END,
 'items',COALESCE((SELECT jsonb_agg(item||jsonb_build_object('deadline',deadline) ORDER BY submitted_at DESC,id DESC) FROM rendered),'[]'::jsonb),
 'next_cursor',CASE WHEN (SELECT count(*) FROM candidates)>p_limit THEN
 (SELECT jsonb_build_object('before_at',submitted_at,'before_id',id) FROM page ORDER BY submitted_at,id LIMIT 1) ELSE NULL END)
 END INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.autospy_assignment_queue_candidate(uuid,uuid,uuid,text,integer,timestamptz,uuid)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_assignment_queue_candidate(uuid,uuid,uuid,text,integer,timestamptz,uuid) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

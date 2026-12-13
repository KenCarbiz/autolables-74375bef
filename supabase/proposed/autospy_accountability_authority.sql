-- Isolated proposed authority foundation. NOT a production migration.
-- No route, RPC grant, employee provisioning, verification or price write.
-- An authenticated employee must have an explicit rooftop/action grant.
-- A tenant role, by itself, never confers pricing-accountability authority.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_accountability_grants (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
  member_id uuid NOT NULL,
  user_id uuid NOT NULL,
  member_accepted_at timestamptz NOT NULL CHECK (isfinite(member_accepted_at)),
  member_role text NOT NULL CHECK (member_role IN ('owner','admin','general_manager','gsm','manager','sales_manager','inventory_manager','salesperson')),
  action text NOT NULL CHECK (action IN ('submit','read_assigned','read_management','approve','reject','assign','cancel','report_implementation')),
  enabled boolean NOT NULL DEFAULT false,
  granted_by uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  expires_at timestamptz NOT NULL CHECK (isfinite(expires_at)),
  CHECK (isfinite(granted_at) AND expires_at>granted_at),
  PRIMARY KEY (tenant_id,store_id,user_id,action)
);
ALTER TABLE public.autospy_accountability_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.autospy_accountability_grants FROM PUBLIC,anon,authenticated,service_role;

-- The future trusted transaction must supply the authenticated identity and
-- the exact listing/assignment scope from authoritative records, not body
-- fields. This function is deliberately owner-only until integration review.
CREATE OR REPLACE FUNCTION public.autospy_accountability_authorized_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_action text
) RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT COALESCE(
  p_user IS NOT NULL AND p_tenant IS NOT NULL AND p_store IS NOT NULL
  AND p_oem IS NOT NULL AND p_oem=upper(trim(p_oem))
  AND length(p_oem) BETWEEN 2 AND 40
  AND p_action IN ('submit','read_assigned','read_management','approve','reject','assign','cancel','report_implementation')
  AND EXISTS (
   SELECT 1
   FROM public.autospy_accountability_grants g
   JOIN public.tenant_members m ON m.id=g.member_id AND m.tenant_id=g.tenant_id
    AND m.user_id=g.user_id AND m.accepted_at=g.member_accepted_at AND lower(trim(m.role))=g.member_role
   JOIN public.dealer_stores s ON s.id=g.store_id AND s.tenant_id=g.tenant_id AND s.status='active'
   JOIN public.autospy_entitlements e ON e.tenant_id=g.tenant_id AND e.rooftop_id=g.store_id::text AND e.oem=p_oem
   WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.user_id=p_user AND g.action=p_action AND g.enabled
    AND m.accepted_at<=statement_timestamp() AND g.granted_at<=statement_timestamp() AND g.expires_at>statement_timestamp()
    AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=p_tenant AND x.user_id=p_user)=1
    AND e.paid_through>statement_timestamp()
    AND (e.status='active' OR (e.status='canceled' AND e.cancel_at_period_end))
    AND CASE
      WHEN p_action IN ('read_management','approve','reject','assign','cancel') THEN g.member_role IN ('owner','admin','general_manager','gsm','manager','sales_manager')
      WHEN p_action='report_implementation' THEN g.member_role IN ('inventory_manager','sales_manager','gsm','manager')
      WHEN p_action IN ('submit','read_assigned') THEN g.member_role IN ('owner','admin','general_manager','gsm','manager','sales_manager','inventory_manager','salesperson')
      ELSE false END
  )
  AND EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='global' AND c.enabled)
  AND NOT EXISTS(SELECT 1 FROM public.autospy_release_controls c WHERE c.scope='tenant:'||p_tenant::text AND NOT c.enabled)
 ,false)
$$;
REVOKE ALL ON FUNCTION public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON TABLE public.autospy_accountability_grants FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_accountability_authorized_candidate(uuid,uuid,uuid,text,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

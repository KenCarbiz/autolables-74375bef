-- Owner-only proposed group intelligence; outside the migration chain.
-- A group report never confers access to additional stores or OEMs.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_executive_grant_candidate (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 user_id uuid NOT NULL,
 member_id uuid NOT NULL,
 member_accepted_at timestamptz NOT NULL CHECK(isfinite(member_accepted_at)),
 member_role text NOT NULL CHECK(member_role IN ('owner','admin','general_manager')),
 enabled boolean NOT NULL DEFAULT false,
 granted_by uuid NOT NULL,
 granted_at timestamptz NOT NULL DEFAULT statement_timestamp() CHECK(isfinite(granted_at)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at>granted_at),
 PRIMARY KEY(tenant_id,user_id)
);
ALTER TABLE public.autospy_executive_grant_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_executive_grant_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Current-state view of assignments submitted in [from, until), not an
-- historical replay. Every requested rooftop must be authorized; never
-- silently aggregate a partially authorized selection. Mixed OEM stores
-- contribute only their individually entitled OEMs. No cross-tenant rollup.
CREATE OR REPLACE FUNCTION public.autospy_executive_report_candidate(
 p_user uuid,p_tenant uuid,p_stores uuid[],p_from timestamptz,p_until timestamptz
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE stamp timestamptz:=statement_timestamp(); result jsonb; scoped_count integer;
BEGIN
 IF p_user IS NULL OR p_tenant IS NULL OR p_stores IS NULL
 OR cardinality(p_stores) NOT BETWEEN 1 AND 50
 OR array_ndims(p_stores) IS DISTINCT FROM 1
 OR EXISTS(SELECT 1 FROM unnest(p_stores) s WHERE s IS NULL)
 OR (SELECT count(DISTINCT s) FROM unnest(p_stores) s)<>cardinality(p_stores)
 OR p_from IS NULL OR p_until IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_until)
 OR p_from>=p_until OR p_until>stamp OR p_until-p_from>interval '366 days' THEN RETURN NULL; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM public.autospy_executive_grant_candidate g
  JOIN public.tenant_members m ON m.id=g.member_id AND m.tenant_id=g.tenant_id AND m.user_id=g.user_id
   AND m.accepted_at=g.member_accepted_at AND lower(trim(m.role))=g.member_role
  WHERE g.tenant_id=p_tenant AND g.user_id=p_user AND g.enabled AND g.granted_at<=stamp AND g.expires_at>stamp
   AND m.accepted_at<=stamp
   AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=p_tenant AND x.user_id=p_user)=1
 ) THEN RETURN NULL; END IF;
 SELECT count(DISTINCT s.id) INTO scoped_count FROM unnest(p_stores) wanted(id)
 JOIN public.dealer_stores s ON s.id=wanted.id AND s.tenant_id=p_tenant AND s.status='active'
 JOIN public.autospy_entitlements e ON e.tenant_id=p_tenant AND e.rooftop_id=s.id::text
 WHERE public.autospy_accountability_authorized_candidate(p_user,p_tenant,s.id,e.oem,'read_management');
 IF scoped_count<>cardinality(p_stores) THEN RETURN NULL; END IF;
 WITH scope AS MATERIALIZED (
  SELECT DISTINCT s.id AS store_id,e.oem FROM unnest(p_stores) wanted(id)
  JOIN public.dealer_stores s ON s.id=wanted.id AND s.tenant_id=p_tenant AND s.status='active'
  JOIN public.autospy_entitlements e ON e.tenant_id=p_tenant AND e.rooftop_id=s.id::text
  WHERE public.autospy_accountability_authorized_candidate(p_user,p_tenant,s.id,e.oem,'read_management')
 ), stores AS (
  SELECT store_id,jsonb_agg(oem ORDER BY oem) AS oems FROM scope GROUP BY store_id
 ), rows AS MATERIALIZED (
  SELECT a.store_id,a.id,a.status,
   public.autospy_deadline_status_candidate(a.tenant_id,a.store_id,a.id,stamp) AS deadline,
   (SELECT e.event_type FROM public.autospy_pricing_event_candidate e
    WHERE e.tenant_id=a.tenant_id AND e.store_id=a.store_id AND e.assignment_id=a.id
     AND e.revision<=a.revision
     AND e.event_type IN ('feed_match','feed_mismatch') ORDER BY e.revision DESC LIMIT 1) AS last_feed_result,
   (a.status='verified' AND a.verified_at IS NOT NULL AND a.verification_observation_id IS NOT NULL
    AND EXISTS(SELECT 1 FROM public.autospy_pricing_event_candidate e
     WHERE e.tenant_id=a.tenant_id AND e.store_id=a.store_id AND e.assignment_id=a.id
      AND e.revision=a.revision AND e.event_type='feed_match' AND e.actor_id IS NULL
      AND e.result_status='verified' AND e.request->>'feed_observation_id'=a.verification_observation_id::text
      AND e.snapshot->>'status'='verified')) AS verified_proven
  FROM public.autospy_pricing_assignment_candidate a
  JOIN scope s ON s.store_id=a.store_id AND s.oem=a.oem
  WHERE a.tenant_id=p_tenant AND a.submitted_at>=p_from AND a.submitted_at<p_until
 ), counts AS (
  SELECT s.store_id,s.oems,
   count(r.id) AS total,
   count(r.id) FILTER(WHERE r.status='submitted') AS approval_pending,
   count(r.id) FILTER(WHERE r.status='approved') AS assignment_pending,
   count(r.id) FILTER(WHERE r.status='assigned') AS implementation_pending,
   count(r.id) FILTER(WHERE r.status IN ('implementation_reported','verified')) AS implementation_reported,
   count(r.id) FILTER(WHERE r.status='implementation_reported') AS awaiting_verification,
   count(r.id) FILTER(WHERE r.verified_proven) AS verified,
   count(r.id) FILTER(WHERE r.status='verified' AND NOT r.verified_proven) AS verification_integrity_exceptions,
   count(r.id) FILTER(WHERE r.status='implementation_reported' AND r.last_feed_result='feed_mismatch') AS last_recorded_mismatches,
   count(r.id) FILTER(WHERE r.status='rejected') AS rejected,
   count(r.id) FILTER(WHERE r.status='cancelled') AS cancelled,
   count(r.id) FILTER(WHERE r.deadline->>'stage' IN ('approval','assignment') AND r.deadline->>'state' IN ('overdue','escalate')) AS management_overdue,
   count(r.id) FILTER(WHERE r.deadline->>'stage'='implementation' AND r.deadline->>'state' IN ('overdue','escalate')) AS implementation_overdue,
   count(r.id) FILTER(WHERE r.deadline->>'stage'='verification' AND r.deadline->>'state' IN ('overdue','escalate')) AS verification_overdue,
   count(r.id) FILTER(WHERE r.deadline->>'state'='escalate') AS escalation_eligible,
   count(r.id) FILTER(WHERE r.deadline->>'state'='configuration_required') AS deadline_unconfigured,
   count(r.id) FILTER(WHERE r.deadline IS NULL) AS deadline_unavailable
  FROM stores s LEFT JOIN rows r ON r.store_id=s.store_id GROUP BY s.store_id,s.oems
 ), totals AS (
  SELECT sum(total) total,sum(approval_pending) approval_pending,sum(assignment_pending) assignment_pending,
   sum(implementation_pending) implementation_pending,sum(implementation_reported) implementation_reported,
   sum(awaiting_verification) awaiting_verification,sum(verified) verified,
   sum(verification_integrity_exceptions) verification_integrity_exceptions,
   sum(last_recorded_mismatches) last_recorded_mismatches,sum(rejected) rejected,sum(cancelled) cancelled,
   sum(management_overdue) management_overdue,sum(implementation_overdue) implementation_overdue,
   sum(verification_overdue) verification_overdue,sum(escalation_eligible) escalation_eligible,
   sum(deadline_unconfigured) deadline_unconfigured,sum(deadline_unavailable) deadline_unavailable
  FROM counts
 )
 SELECT jsonb_build_object('schema','autospy-executive-candidate/1','tenant_id',p_tenant,
  'as_of',stamp,'submitted_from',p_from,'submitted_until_exclusive',p_until,
  'mode','current_state_submission_cohort',
  'stores',(SELECT jsonb_agg(to_jsonb(c)||jsonb_build_object('verification_rate_percent',
    round(100.0*c.verified/nullif(c.implementation_reported,0),1)) ORDER BY c.store_id) FROM counts c),
  'totals',(SELECT to_jsonb(t)||jsonb_build_object('verification_rate_percent',
    round(100.0*t.verified/nullif(t.implementation_reported,0),1)) FROM totals t)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.autospy_executive_report_candidate(uuid,uuid,uuid[],timestamptz,timestamptz)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.autospy_executive_grant_candidate FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_executive_report_candidate(uuid,uuid,uuid[],timestamptz,timestamptz) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

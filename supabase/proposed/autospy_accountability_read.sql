-- Owner-only proposed read contract. No hosted RPC grant or price write.
BEGIN;
CREATE OR REPLACE FUNCTION public.autospy_assignment_read_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_assignment uuid
) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object(
  'schema','autospy-assignment-read/1','tenant_id',a.tenant_id,'store_id',a.store_id,
  'oem',a.oem,'id',a.id,'listing_id',a.listing_id,'vin',a.vin,
  'original_cents',a.original_cents,'recommended_cents',a.recommended_cents,
  'submitted_cents',a.submitted_cents,'revision',a.revision,
  'status',CASE WHEN a.status='verified' AND NOT proof.valid THEN 'verification_integrity_exception' ELSE a.status END,
  'submitted_at',a.submitted_at,'approved_at',a.approved_at,
  'assignee_id',a.assignee_id,'implementation_reported_at',a.implementation_reported_at,
  'verified_at',CASE WHEN proof.valid THEN a.verified_at ELSE NULL END,
  'verification_proven',proof.valid,
  'last_feed_result',last_feed.event_type,
  'as_of',statement_timestamp()
 )
 FROM public.autospy_pricing_assignment_candidate a
 CROSS JOIN LATERAL (
  SELECT (a.status='verified' AND a.verified_at IS NOT NULL AND a.verification_observation_id IS NOT NULL
   AND EXISTS(SELECT 1 FROM public.autospy_pricing_event_candidate e
    WHERE e.tenant_id=a.tenant_id AND e.store_id=a.store_id AND e.assignment_id=a.id
      AND e.revision=a.revision AND e.event_type='feed_match' AND e.actor_id IS NULL
      AND e.result_status='verified' AND e.request->>'feed_observation_id'=a.verification_observation_id::text
      AND e.snapshot->>'status'='verified')) AS valid
 ) proof
 LEFT JOIN LATERAL (
  SELECT e.event_type FROM public.autospy_pricing_event_candidate e
  WHERE e.tenant_id=a.tenant_id AND e.store_id=a.store_id AND e.assignment_id=a.id
   AND e.revision<=a.revision AND e.event_type IN ('feed_match','feed_mismatch')
  ORDER BY e.revision DESC LIMIT 1
 ) last_feed ON true
 WHERE a.id=p_assignment AND a.tenant_id=p_tenant AND a.store_id=p_store AND a.oem=p_oem
 AND (public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management')
 OR (a.assignee_id=p_user AND public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_assigned')))
$$;
REVOKE ALL ON FUNCTION public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_assignment_read_candidate(uuid,uuid,uuid,text,uuid) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

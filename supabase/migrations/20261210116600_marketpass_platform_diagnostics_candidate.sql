-- Non-production candidate; requires combined migration replay and role tests.
-- Read-only, explicit tenant scope; no raw asset paths, VINs, reviewer IDs or receipts.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_platform_media_diagnostics_candidate(p_tenant uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
  v_period_start date := date_trunc('month',statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF auth.uid() IS NULL OR public.has_role(auth.uid(),'admin'::public.app_role) IS DISTINCT FROM true THEN
   RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF p_tenant IS NULL OR NOT EXISTS(SELECT 1 FROM public.tenants t WHERE t.id=p_tenant) THEN
   RAISE EXCEPTION 'invalid tenant' USING ERRCODE='22023';
 END IF;
 WITH assets AS (
   SELECT 'master'::text AS kind,m.id,m.object_sha FROM public.mp_vehicle_masters m WHERE m.tenant_id=p_tenant
   UNION ALL SELECT 'background',b.id,b.object_sha FROM public.mp_background_masters b WHERE b.tenant_id=p_tenant
   UNION ALL SELECT 'rendition',r.id,r.object_sha FROM public.mp_media_renditions r WHERE r.tenant_id=p_tenant
 ), latest AS (
   SELECT DISTINCT ON (kind,asset_id) kind,asset_id,decision,rights_valid_until,object_sha
   FROM (
     SELECT CASE WHEN d.master_id IS NOT NULL THEN 'master' WHEN d.background_id IS NOT NULL THEN 'background' ELSE 'rendition' END AS kind,
       coalesce(d.master_id,d.background_id,d.rendition_id) AS asset_id,d.decision,d.rights_valid_until,d.object_sha,d.decision_revision
     FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant
   ) q ORDER BY kind,asset_id,decision_revision DESC
 ), blocked AS (
   SELECT DISTINCT d.object_sha FROM public.mp_media_review_decisions d WHERE d.tenant_id=p_tenant AND d.decision='revoked'
 ), classified AS (
   SELECT a.kind,CASE
     WHEN b.object_sha IS NOT NULL THEN 'digest-blocked'
     WHEN l.asset_id IS NULL THEN 'unreviewed'
     WHEN l.object_sha IS DISTINCT FROM a.object_sha THEN 'conflict'
     WHEN l.decision='revoked' THEN 'digest-blocked'
     WHEN l.decision='rejected' THEN 'rejected'
     WHEN l.decision='approved' AND isfinite(l.rights_valid_until) AND l.rights_valid_until>statement_timestamp() THEN 'review-rights-current'
     ELSE 'rights-expired-or-invalid' END AS state
   FROM assets a LEFT JOIN latest l ON l.kind=a.kind AND l.asset_id=a.id
   LEFT JOIN blocked b ON b.object_sha=a.object_sha
 ), review_counts AS (
   SELECT state,count(*) AS n FROM classified GROUP BY state
 ), jobs AS (
   SELECT j.state,count(*) AS n FROM public.mp_media_jobs j WHERE j.tenant_id=p_tenant GROUP BY j.state
 ), budget AS (
   SELECT count(*) AS rows, count(*) FILTER(WHERE b.frozen) AS frozen,
     sum(b.cap_cents) AS cap,sum(b.reserved_cents) AS reserved,sum(b.settled_cents) AS settled
   FROM public.mp_media_budgets b WHERE b.tenant_id=p_tenant AND b.period_start=v_period_start
 ), objects AS (
   SELECT count(*) AS n,coalesce(sum(o.byte_count),0) AS bytes FROM public.mp_media_objects o WHERE o.tenant_id=p_tenant
 )
 SELECT jsonb_build_object(
  'schemaVersion',1,'tenantId',p_tenant,'asOf',statement_timestamp(),'periodStart',v_period_start,
  'catalog',jsonb_build_object('objects',objects.n::text,'registeredBytes',objects.bytes::text,
    'masters',(SELECT count(*)::text FROM assets WHERE kind='master'),
    'backgrounds',(SELECT count(*)::text FROM assets WHERE kind='background'),
    'renditions',(SELECT count(*)::text FROM assets WHERE kind='rendition')),
  'reviewStates',coalesce((SELECT jsonb_object_agg(state,n::text) FROM review_counts),'{}'::jsonb),
  'jobStates',coalesce((SELECT jsonb_object_agg(state,n::text) FROM jobs),'{}'::jsonb),
  'expiredProcessingLeases',(SELECT count(*)::text FROM public.mp_media_jobs j WHERE j.tenant_id=p_tenant AND j.state='processing' AND j.lease_until<=statement_timestamp()),
  'deliveryHeadRecords',(SELECT count(*)::text FROM public.mp_media_delivery_heads h WHERE h.tenant_id=p_tenant),
  'generationBudget',jsonb_build_object('rows',budget.rows::text,'frozen',budget.frozen::text,'capCents',budget.cap::text,'reservedCents',budget.reserved::text,'settledCents',budget.settled::text),
  'liveEligibleCoverage',NULL,'actualStorageBilledBytes',NULL,'bandwidthBytes',NULL,'invoiceCents',NULL
 ) INTO result FROM objects CROSS JOIN budget;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.mp_platform_media_diagnostics_candidate(uuid) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_platform_media_diagnostics_candidate(uuid) FROM sandbox_exec';
END IF; END $$;
-- Deliberately owner-only until security-definer role, RLS, replay and load tests.
-- No authenticated grant in this migration. No route or mutations.
COMMIT;

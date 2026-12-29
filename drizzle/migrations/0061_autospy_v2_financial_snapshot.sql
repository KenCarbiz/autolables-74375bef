-- Operator reporting source. Reservations are not reconciled vendor charges.
-- No browser grants. A server endpoint must independently verify platform role.
CREATE OR REPLACE FUNCTION public.autospy_v2_financial_snapshot(p_month date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_month IS NULL OR extract(day from p_month)<>1 OR p_month>date_trunc('month',now() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'invalid_month'; END IF;
 RETURN jsonb_build_object(
 'monthStart',p_month,
 'evidence','reserved_not_reconciled',
 'budgets',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'tenantId',b.tenant_id,'rooftopId',b.rooftop_id,'monthStart',b.month_start,'limitMicrousd',b.limit_microusd,'reservedMicrousd',b.reserved_microusd,'enabled',b.enabled) ORDER BY b.tenant_id,b.rooftop_id)
 FROM public.autospy_v2_budget b WHERE b.month_start=p_month),'[]'::jsonb),
 'ledger',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'tenantId',l.tenant_id,'rooftopId',l.rooftop_id,'monthStart',l.month_start,'requestId',l.request_id,'operation',l.operation,'reservedMicrousd',l.reserved_microusd,'source',l.source) ORDER BY l.tenant_id,l.rooftop_id,l.request_id,l.source)
 FROM (
 SELECT u.tenant_id,u.rooftop_id,u.month_start,u.request_id,u.operation,u.reserved_microusd,'individual'::text AS source FROM public.autospy_v2_usage u WHERE u.month_start=p_month
 UNION ALL
 SELECT a.tenant_id,a.rooftop_id,a.month_start,a.request_id,r.operation,a.reserved_microusd,'shared'::text FROM public.autospy_v2_shared_allocation a JOIN public.autospy_v2_shared_request r USING(request_id) WHERE a.month_start=p_month
 ) l),'[]'::jsonb)
 );
END;
$$;
REVOKE ALL ON FUNCTION public.autospy_v2_financial_snapshot(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.autospy_v2_financial_snapshot(date) TO service_role;

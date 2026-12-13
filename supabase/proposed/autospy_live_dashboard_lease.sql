-- Proposed owner-only response lease. NOT a production migration or grant.
-- The authenticated server must call this after reading the inventory packet.
-- A watchlist version alone is insufficient: existing member pause/resume
-- operations do not necessarily advance it. Re-read the selected membership
-- in the same canonical form used by autospy_live_inventory_bridge_candidate,
-- including the watchlist ID, provider rooftop identity and franchises, and
-- the complete current license terms.
BEGIN;
CREATE OR REPLACE FUNCTION public.autospy_live_dashboard_lease_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,
 p_watchlist_version bigint,p_watchlist_fingerprint text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE stamp timestamptz:=statement_timestamp(); w uuid; selected jsonb;
 lease_end timestamptz; lic public.autospy_v2_license%ROWTYPE; oem_basis jsonb;
BEGIN
 oem_basis:=public.autospy_v2_oem_runtime_candidate(p_oem,p_contract,NULL);
 IF oem_basis IS NULL
 OR coalesce(trim(p_contract),'')=''
 OR p_watchlist_version IS NULL OR p_watchlist_version<1
 OR p_watchlist_fingerprint IS NULL OR p_watchlist_fingerprint !~ '^[0-9a-f]{32}$'
 OR NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management')
 THEN RETURN NULL; END IF;

 SELECT * INTO lic FROM public.autospy_v2_license
 WHERE provider='marketcheck' AND contract_ref=p_contract
 AND shared_cache_allowed AND valid_until>stamp;
 IF NOT FOUND THEN RETURN NULL; END IF;

 SELECT id INTO w FROM public.autospy_watchlists
 WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem
 AND status='active' AND version=p_watchlist_version;
 IF NOT FOUND THEN RETURN NULL; END IF;

 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.dealer_id,'state',m.state,'name',d.name,
  'provider',d.provider,'providerDealerId',d.provider_dealer_id,'franchises',d.franchises) ORDER BY m.dealer_id),'[]'::jsonb)
 INTO selected FROM public.autospy_watchlist_members m JOIN public.autospy_directory d ON d.id=m.dealer_id
 WHERE m.watchlist_id=w AND m.state IN ('active','pending','paused');
 -- Same canonical form as the bridge, including the CURRENT certification
 -- record and its decoder: a packet read under a revoked or replaced
 -- certificate can never obtain a lease.
 IF jsonb_array_length(selected)>10 OR md5((jsonb_build_object(
  'watchlistId',w,'members',selected,'license',to_jsonb(lic))
  ||CASE WHEN p_oem='CHEVROLET' THEN '{}'::jsonb ELSE jsonb_build_object('oemRuntime',oem_basis) END)::text)<>p_watchlist_fingerprint
 THEN RETURN NULL; END IF;

 -- Bind the expiry to the exact current employee grant, physical rooftop,
 -- paid OEM period and licensed contract. A role or license alone grants no
 -- authority. All reads in this STABLE call share the statement snapshot.
 SELECT least(stamp+interval '15 seconds',g.expires_at,e.paid_through,lic.valid_until,(oem_basis->>'until')::timestamptz)
 INTO lease_end
 FROM public.autospy_accountability_grants g
 JOIN public.tenant_members m ON m.id=g.member_id AND m.tenant_id=g.tenant_id
  AND m.user_id=g.user_id AND m.accepted_at=g.member_accepted_at AND lower(trim(m.role))=g.member_role
 JOIN public.dealer_stores s ON s.id=g.store_id AND s.tenant_id=g.tenant_id AND s.status='active'
 JOIN public.autospy_entitlements e ON e.tenant_id=g.tenant_id AND e.rooftop_id=g.store_id::text AND e.oem=p_oem
 WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.user_id=p_user
  AND g.action='read_management' AND g.enabled AND g.granted_at<=stamp AND g.expires_at>stamp
  AND m.accepted_at<=stamp AND e.paid_through>stamp
  AND (e.status='active' OR (e.status='canceled' AND e.cancel_at_period_end));
 IF NOT FOUND OR lease_end IS NULL OR lease_end<=stamp THEN RETURN NULL; END IF;
 RETURN jsonb_build_object('validUntil',lease_end);
END $$;
REVOKE ALL ON FUNCTION public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_live_dashboard_lease_candidate(uuid,uuid,uuid,text,text,bigint,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

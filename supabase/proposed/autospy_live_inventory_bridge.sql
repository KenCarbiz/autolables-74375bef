-- Proposed server-only read bridge, NOT a production migration.
-- One database statement reads own inventory, selected dealer manifests and
-- licensed factory evidence. No client grant, provider call or pricing write.
BEGIN;
CREATE TABLE IF NOT EXISTS public.autospy_own_price_admission_candidate(
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 listing_id uuid NOT NULL,
 vin text NOT NULL CHECK(vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
 advertised_cents bigint NOT NULL CHECK(advertised_cents BETWEEN 1 AND 1000000000),
 observed_at timestamptz NOT NULL CHECK(isfinite(observed_at)),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at) AND expires_at>observed_at),
 source_receipt text NOT NULL CHECK(length(trim(source_receipt)) BETWEEN 1 AND 300),
 price_basis text NOT NULL CHECK(price_basis IN ('advertised_cash','conditional','unknown')),
 PRIMARY KEY(tenant_id,store_id,listing_id)
);
ALTER TABLE public.autospy_own_price_admission_candidate ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_own_price_admission_candidate FROM PUBLIC,anon,authenticated,service_role;

-- Trusted operator must separately establish provenance before admitting an
-- own price. A mutable listing price, generic updated_at or fetch time is NOT
-- evidence of when the dealership's advertised price was actually observed.
CREATE OR REPLACE FUNCTION public.autospy_live_inventory_bridge_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text,p_contract text,p_decoder text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE stamp timestamptz:=statement_timestamp(); w uuid; w_version bigint; lic public.autospy_v2_license%ROWTYPE;
 own_rows jsonb; selected jsonb; rivals jsonb:='[]'::jsonb; dealers jsonb:='[]'::jsonb;
 item record; packet jsonb; offers jsonb; unclassified integer; oem_basis jsonb; feed_hold uuid[]:='{}'::uuid[];
BEGIN
 -- Each OEM needs its own runtime basis for this exact contract and decoder
 -- (autospy_oem_runtime_certification.sql). Chevrolet keeps its original path.
 oem_basis:=public.autospy_v2_oem_runtime_candidate(p_oem,p_contract,p_decoder);
 IF oem_basis IS NULL OR coalesce(trim(p_contract),'')='' OR coalesce(trim(p_decoder),'')=''
 OR NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management')
 THEN RETURN NULL; END IF;
 SELECT * INTO lic FROM public.autospy_v2_license
 WHERE provider='marketcheck' AND contract_ref=p_contract AND shared_cache_allowed AND valid_until>stamp;
 IF NOT FOUND THEN RETURN jsonb_build_object('state','license_unavailable'); END IF;
 SELECT id,version INTO w,w_version FROM public.autospy_watchlists
 WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem AND status='active';
 IF NOT FOUND THEN RETURN jsonb_build_object('state','watchlist_unavailable'); END IF;
 -- A listing whose feed rows for this store are all retirement review, missing,
 -- retired or transferred is not live inventory even while it stays published.
 IF to_regclass('public.store_inventory') IS NOT NULL THEN
  EXECUTE 'SELECT coalesce(array_agg(listing_id),''{}''::uuid[]) FROM (SELECT listing_id FROM public.store_inventory'
   ||' WHERE store_id=$1 AND listing_id IS NOT NULL GROUP BY listing_id HAVING bool_and(presence<>''present'')) h'
   INTO feed_hold USING p_store;
 END IF;

 -- Strict physical store only. Do not use a tenant fallback or let a sibling
 -- listing appear. Count unidentified OEM rows separately; never infer Chevy.
 WITH own AS MATERIALIZED(
  SELECT v.*,upper(trim(coalesce(nullif(v.mc_raw::jsonb#>>'{build,make}',''),split_part(trim(v.ymm),' ',2)))) AS make_key
  FROM public.vehicle_listings v
  WHERE v.tenant_id=p_tenant AND coalesce(v.owning_store_id::text,v.store_id::text)=p_store::text
   AND v.archived_at IS NULL AND lower(trim(v.condition))='new'
   AND lower(trim(coalesce(v.status,''))) NOT IN ('sold','archived','removed','deleted','retired','delivered','')
   AND NOT (v.id=ANY(feed_hold))
  ORDER BY v.id LIMIT 2001
 ), priced AS(
  SELECT o.*,CASE WHEN o.price::numeric BETWEEN 0.01 AND 10000000
   AND o.price::numeric*100=trunc(o.price::numeric*100) THEN (o.price::numeric*100)::bigint END AS cents
  FROM own o
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'listingId',o.id,'vin',coalesce(upper(trim(o.vin)),''),'stockNumber',to_jsonb(o)->>'stock_number',
  'ymm',o.ymm,'trim',to_jsonb(o)->>'trim','rawBuild',o.mc_raw::jsonb->'build',
  'advertisedCents',o.cents,
  'priceBasis',CASE WHEN a.advertised_cents=o.cents AND a.observed_at<=stamp AND a.observed_at>=stamp-interval '24 hours' AND a.expires_at>stamp THEN a.price_basis ELSE 'unknown' END,
  'priceObservedAt',CASE WHEN a.advertised_cents=o.cents AND a.observed_at<=stamp
   AND a.observed_at>=stamp-interval '24 hours' AND a.expires_at>stamp THEN a.observed_at END,
  'priceExpiresAt',CASE WHEN a.advertised_cents=o.cents AND a.observed_at<=stamp
   AND a.observed_at>=stamp-interval '24 hours' AND a.expires_at>stamp THEN a.expires_at END,
  'factory',CASE WHEN f.vin IS NOT NULL THEN jsonb_build_object('vin',f.vin,'version',f.version,'buildCode',f.build_code,
   'optionCodes',f.option_codes,'verified',true,'optionsComplete',true) END,
  'factoryExpiresAt',CASE WHEN f.vin IS NOT NULL THEN least(f.expires_at,lic.valid_until,f.verified_at+make_interval(secs=>lic.retention_seconds)) END
 ) ORDER BY o.id) FILTER(WHERE o.make_key=p_oem),'[]'::jsonb),
 count(*) FILTER(WHERE coalesce(o.make_key,'')='')::int
 INTO own_rows,unclassified
 FROM priced o
 LEFT JOIN public.autospy_own_price_admission_candidate a
 ON a.tenant_id=p_tenant AND a.store_id=p_store AND a.listing_id=o.id AND a.vin=upper(trim(o.vin))
 LEFT JOIN public.autospy_v2_factory_cache f ON f.provider='marketcheck' AND f.vin=upper(trim(o.vin))
  AND f.decoder_revision=p_decoder AND f.contract_ref=p_contract AND f.verified_at<=stamp
  AND f.expires_at>stamp AND f.verified_at+make_interval(secs=>lic.retention_seconds)>stamp;
 IF (SELECT count(*) FROM (SELECT 1 FROM public.vehicle_listings v
  WHERE v.tenant_id=p_tenant AND coalesce(v.owning_store_id::text,v.store_id::text)=p_store::text
   AND v.archived_at IS NULL AND lower(trim(v.condition))='new'
   AND lower(trim(coalesce(v.status,''))) NOT IN ('sold','archived','removed','deleted','retired','delivered','')
   AND NOT (v.id=ANY(feed_hold)) LIMIT 2001) cap)>2000
 THEN RETURN jsonb_build_object('state','inventory_capacity_exceeded'); END IF;

 SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.dealer_id,'state',m.state,'name',d.name,
  'provider',d.provider,'providerDealerId',d.provider_dealer_id,'franchises',d.franchises) ORDER BY m.dealer_id),'[]'::jsonb)
 INTO selected FROM public.autospy_watchlist_members m JOIN public.autospy_directory d ON d.id=m.dealer_id
 WHERE m.watchlist_id=w AND m.state IN ('active','pending','paused');
 IF jsonb_array_length(selected)>10 THEN RETURN jsonb_build_object('state','competitor_capacity_exceeded'); END IF;
 FOR item IN SELECT x->>'id' AS id,x->>'state' AS member_state,x->>'name' AS name FROM jsonb_array_elements(selected) x LOOP
  packet:=NULL;
  IF item.member_state='active' THEN
   packet:=public.autospy_v2_current_pricing_evidence(p_tenant,p_store::text,p_oem,w,item.id,p_contract);
  END IF;
  dealers:=dealers||jsonb_build_array(jsonb_build_object('rooftopId',item.id,'name',item.name,'oem',p_oem,
   'status',CASE WHEN packet IS NOT NULL THEN 'fresh' WHEN item.member_state='pending' THEN 'pending' ELSE 'failed' END));
  IF packet IS NOT NULL THEN
   -- Re-use exact manifest IDs only, enrich from the SAME statement snapshot,
   -- and preserve actual expiry instead of inventing a new validity period.
   SELECT coalesce(jsonb_agg(jsonb_build_object('evidence',x-'msrpCents','msrpCents',x->'msrpCents',
    'availability','active','expiresAt',least(o.expires_at,lic.valid_until,o.observed_at+make_interval(secs=>lic.retention_seconds)),
    'factory',CASE WHEN f.vin IS NOT NULL THEN jsonb_build_object('vin',f.vin,'version',f.version,'buildCode',f.build_code,
     'optionCodes',f.option_codes,'verified',true,'optionsComplete',true) END,
    'factoryExpiresAt',CASE WHEN f.vin IS NOT NULL THEN least(f.expires_at,lic.valid_until,f.verified_at+make_interval(secs=>lic.retention_seconds)) END
   ) ORDER BY o.id),'[]'::jsonb) INTO offers
   FROM jsonb_array_elements(packet->'rows') x
   JOIN public.autospy_observations o ON o.id=x->>'evidenceId' AND o.dealer_id=item.id
   LEFT JOIN public.autospy_v2_factory_cache f ON f.provider='marketcheck' AND f.vin=o.vin
    AND f.decoder_revision=p_decoder AND f.contract_ref=p_contract AND f.verified_at<=stamp
    AND f.expires_at>stamp AND f.verified_at+make_interval(secs=>lic.retention_seconds)>stamp;
   IF jsonb_array_length(offers)<>jsonb_array_length(packet->'rows') THEN RETURN jsonb_build_object('state','manifest_incomplete'); END IF;
   IF jsonb_array_length(rivals)+jsonb_array_length(offers)>30000 THEN RETURN jsonb_build_object('state','evidence_capacity_exceeded'); END IF;
   rivals:=rivals||offers;
  END IF;
 END LOOP;
 RETURN jsonb_build_object('state','ready','schema','autospy-live-evidence-candidate/1','asOf',stamp,
  'scope',jsonb_build_object('tenantId',p_tenant,'rooftopId',p_store,'oem',p_oem),
  -- Bind the read to this watchlist incarnation, current provider rooftop
  -- identity and franchises, and the complete licensed terms. Changing any
  -- scoped authority after the read must invalidate the previous packet.
  'watchlistVersion',w_version,'watchlistFingerprint',md5((jsonb_build_object(
   'watchlistId',w,'members',selected,'license',to_jsonb(lic))
   -- A certified OEM's packet is bound to the exact certification record and
   -- decoder it was read under; a replacement certificate invalidates it.
   ||CASE WHEN p_oem='CHEVROLET' THEN '{}'::jsonb ELSE jsonb_build_object('oemRuntime',oem_basis) END)::text),
  'licenseExpiresAt',least(lic.valid_until,(oem_basis->>'until')::timestamptz),'unclassifiedOwnInventory',unclassified,
  'own',own_rows,'selectedDealers',dealers,'competitors',rivals);
END $$;
REVOKE ALL ON FUNCTION public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON public.autospy_own_price_admission_candidate FROM sandbox_exec';
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_live_inventory_bridge_candidate(uuid,uuid,uuid,text,text,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

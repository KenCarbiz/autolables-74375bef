-- Proposed server-only readiness read for an EXISTING dealership.
-- NOT a production migration. Requires autospy_management_grant_lifecycle.sql
-- and autospy_oem_runtime_certification.sql.
--
-- One statement snapshot reads the caller's current authority, the store's
-- existing Files.com feed records, store inventory with exact listing links,
-- and the AutoSpy operating records. It writes nothing, calls no provider and
-- creates no receipt, entitlement, grant, schedule or activation.
--
-- Feed times keep their meanings: source_mtime is the file's own modification
-- time, created_at is when the partition was staged, applied_at is when it was
-- applied. None of them is a price observation time, and a feed price is not
-- an advertised-cash receipt. The Files.com pipeline retains no immutable
-- source artifact, so "artifact" is always null here; a stored hash is a
-- comparison aid and not the retained bytes.
BEGIN;

-- The same canonical form the importer compares (trim, collapse whitespace,
-- upper-case name/address/city/postal/region). A digest of it is a comparison
-- aid between the approved and the observed identity, not source authentication.
CREATE OR REPLACE FUNCTION public.autospy_feed_identity_digest_candidate(p_identity jsonb)
RETURNS text LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT CASE WHEN p_identity IS NULL OR jsonb_typeof(p_identity)<>'object' THEN NULL ELSE
  encode(sha256(convert_to(array_to_string(ARRAY(
   SELECT upper(regexp_replace(trim(coalesce(p_identity->>k,'')),'\s+',' ','g'))
   FROM unnest(ARRAY['dealerName','address','city','postal','region']) WITH ORDINALITY AS f(k,n) ORDER BY n
  ),chr(31)),'UTF8')),'hex') END
$$;

CREATE OR REPLACE FUNCTION public.autospy_existing_dealer_readiness_read_candidate(
 p_user uuid,p_tenant uuid,p_store uuid,p_oem text
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog SET TimeZone='UTC' AS $$
DECLARE stamp timestamptz:=statement_timestamp();
 v_authority jsonb; v_feed jsonb; v_rows jsonb; v_total integer; v_cert jsonb; v_license jsonb;
 v_entitlement jsonb; v_watchlist jsonb; v_members jsonb;
 s public.dealer_stores%ROWTYPE; c public.inventory_feed_controls%ROWTYPE;
 n public.inventory_store_snapshots%ROWTYPE; r public.inventory_feed_runs%ROWTYPE;
 b public.inventory_feed_bindings%ROWTYPE; p public.inventory_source_mappings%ROWTYPE;
 lic public.autospy_v2_license%ROWTYPE; w public.autospy_watchlists%ROWTYPE; has_license boolean;
BEGIN
 -- No authority, no packet: not even counts or source times.
 IF NOT public.autospy_accountability_authorized_candidate(p_user,p_tenant,p_store,p_oem,'read_management')
 THEN RETURN NULL; END IF;

 SELECT jsonb_build_object('authenticatedUserId',p_user,
  'member',jsonb_build_object('id',m.id,'userId',m.user_id,'tenantId',m.tenant_id,'role',lower(trim(m.role)),
   'acceptedAt',m.accepted_at,'generation',m.autospy_authority_generation),
  'grant',jsonb_build_object('tenantId',g.tenant_id,'storeId',g.store_id,'userId',g.user_id,'memberId',g.member_id,
   'memberGeneration',g.membership_generation,'action',g.action,'enabled',g.enabled,
   'grantedAt',g.granted_at,'expiresAt',g.expires_at))
 INTO v_authority
 FROM public.autospy_accountability_grants g
 JOIN public.tenant_members m ON m.id=g.member_id AND m.tenant_id=g.tenant_id AND m.user_id=g.user_id
 WHERE g.tenant_id=p_tenant AND g.store_id=p_store AND g.user_id=p_user AND g.action='read_management';
 IF v_authority IS NULL THEN RETURN NULL; END IF;

 -- The snapshot the store currently stands on, then the records that
 -- snapshot actually used: its own run's binding and its own mapping row.
 SELECT * INTO s FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant;
 SELECT * INTO c FROM public.inventory_feed_controls WHERE id=1;
 IF FOUND THEN
  SELECT x.* INTO n FROM public.inventory_store_state st
  JOIN public.inventory_store_snapshots x ON x.id=st.last_applied_snapshot_id AND x.store_id=st.store_id
  WHERE st.store_id=p_store;
  IF FOUND THEN
   SELECT * INTO r FROM public.inventory_feed_runs WHERE id=n.run_id;
   SELECT * INTO b FROM public.inventory_feed_bindings WHERE id=r.binding_id;
   SELECT * INTO p FROM public.inventory_source_mappings WHERE id=n.mapping_id;
   IF r.id IS NOT NULL AND b.id IS NOT NULL AND p.id IS NOT NULL THEN
    v_feed:=jsonb_build_object(
     'store',jsonb_build_object('tenantId',s.tenant_id,'storeId',s.id,'groupId',s.group_id,'active',s.status='active',
      'feedEnabled',s.inventory_feed_enabled,'importPaused',s.feed_import_paused,'listingSyncEnabled',s.listing_sync_enabled),
     'controls',jsonb_build_object('ingestionPaused',c.ingestion_paused,'emergencyStop',c.emergency_stop),
     'binding',jsonb_build_object('id',b.id,'tenantId',b.tenant_id,'path',b.path,'status',b.status,'approvedAt',b.approved_at),
     'mapping',jsonb_build_object('id',p.id,'groupId',p.group_id,'storeId',p.store_id,'dealerId',p.source_dealer_id,
      'status',p.status,'approvedAt',p.approved_at,
      'approvedIdentitySha256',public.autospy_feed_identity_digest_candidate(p.observed_identity)),
     'snapshot',jsonb_build_object('id',n.id,'storeId',n.store_id,'groupId',n.group_id,'bindingId',r.binding_id,
      'mappingId',n.mapping_id,'path',n.path,'dealerId',n.source_dealer_id,
      -- The identity the importer saw in THIS run's partition for this DealerId.
      'observedIdentitySha256',(SELECT public.autospy_feed_identity_digest_candidate(x->'identity')
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(r.report->'partitions')='array' THEN r.report->'partitions' ELSE '[]'::jsonb END) x
        WHERE x->>'sourceDealerId'=n.source_dealer_id LIMIT 1),
      'status',n.status,'clean',n.clean,'contentSha256',n.content_sha256,
      'sourceModifiedAt',n.source_mtime,'stagedAt',n.created_at,'appliedAt',n.applied_at,'artifact',NULL));
   END IF;
  END IF;
 END IF;

 -- Exact physical store only; a sibling store's inventory never appears.
 SELECT count(*)::int INTO v_total FROM (SELECT 1 FROM public.store_inventory i
  WHERE i.store_id=p_store AND i.presence IN ('present','missing','retirement_review') LIMIT 2001) cap;
 SELECT coalesce(jsonb_agg(item ORDER BY item->>'inventoryId'),'[]'::jsonb) INTO v_rows FROM (
  SELECT jsonb_build_object('inventoryId',i.id,'storeId',i.store_id,'snapshotId',i.last_snapshot_id,'vin',i.vin,
   'condition',i.condition,'make',nullif(trim(coalesce(i.make,'')),''),'presence',i.presence,
   'sourceRowNumber',(SELECT sv.row_number FROM public.inventory_snapshot_vehicles sv
     WHERE sv.snapshot_id=i.last_snapshot_id AND sv.vin=i.vin),
   'feedPriceCents',CASE WHEN i.feed_price*100=trunc(i.feed_price*100) THEN (i.feed_price*100)::bigint END,
   'feedPriceStatus',i.feed_price_status,
   'listing',(SELECT jsonb_build_object('id',v.id,'tenantId',v.tenant_id,
      'storeId',coalesce(v.owning_store_id::text,v.store_id::text),'inventoryId',v.inventory_record_id,
      'vin',upper(trim(coalesce(v.vin,''))),'condition',lower(trim(coalesce(v.condition,''))),
      'status',lower(trim(coalesce(v.status,''))),'archived',v.archived_at IS NOT NULL,
      'priceCents',CASE WHEN v.price::numeric*100=trunc(v.price::numeric*100) THEN (v.price::numeric*100)::bigint END)
     FROM public.vehicle_listings v WHERE v.id=i.listing_id)) AS item
  FROM public.store_inventory i
  WHERE i.store_id=p_store AND i.presence IN ('present','missing','retirement_review')
  ORDER BY i.id LIMIT 2000) q;

 -- Chevrolet has no certification record model; only a certified OEM is read.
 SELECT jsonb_build_object('oem',x.oem,'decoderRevision',x.decoder_revision,'certificationRef',x.id,
  'contractRef',x.contract_ref,'validUntil',x.expires_at) INTO v_cert
 FROM public.autospy_v2_oem_runtime_certification_candidate x
 WHERE x.oem=p_oem AND x.revoked_at IS NULL AND x.certified_at<=stamp AND x.expires_at>stamp;

 SELECT * INTO lic FROM public.autospy_v2_license WHERE provider='marketcheck';
 has_license:=FOUND;
 IF has_license THEN
  v_license:=jsonb_build_object('contractRef',lic.contract_ref,'validUntil',lic.valid_until,
   'retentionSeconds',lic.retention_seconds,'sharedCacheAllowed',lic.shared_cache_allowed,
   'budgetEnabled',EXISTS(SELECT 1 FROM public.autospy_v2_budget bg WHERE bg.tenant_id=p_tenant
    AND bg.rooftop_id=p_store::text AND bg.month_start=date_trunc('month',stamp)::date AND bg.enabled));
 END IF;

 SELECT jsonb_build_object('status',e.status,'cancelAtPeriodEnd',e.cancel_at_period_end,'paidThrough',e.paid_through)
 INTO v_entitlement FROM public.autospy_entitlements e
 WHERE e.tenant_id=p_tenant AND e.rooftop_id=p_store::text AND e.oem=p_oem;

 SELECT * INTO w FROM public.autospy_watchlists WHERE tenant_id=p_tenant AND rooftop_id=p_store::text AND oem=p_oem;
 IF FOUND THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('dealerId',m.dealer_id,'providerDealerId',d.provider_dealer_id,
   'sameOem',p_oem=ANY(SELECT upper(trim(f)) FROM unnest(d.franchises) f),
   'coverage',d.coverage,'state',m.state,
   -- "fresh" only when the member is active and current licensed evidence exists.
   'observation',CASE WHEN m.state='active' AND has_license AND lic.valid_until>stamp
     AND public.autospy_v2_current_pricing_evidence(p_tenant,p_store::text,p_oem,w.id,m.dealer_id,lic.contract_ref) IS NOT NULL
    THEN 'fresh' ELSE 'pending' END) ORDER BY m.dealer_id),'[]'::jsonb)
  INTO v_members FROM (SELECT * FROM public.autospy_watchlist_members
   WHERE watchlist_id=w.id AND state IN ('active','pending','paused') ORDER BY dealer_id LIMIT 11) m
  JOIN public.autospy_directory d ON d.id=m.dealer_id;
  v_watchlist:=jsonb_build_object('id',w.id,'status',w.status,'members',v_members);
 END IF;

 RETURN jsonb_build_object('schema','autospy-existing-dealer-readiness-read/1','asOf',stamp,
  'scope',jsonb_build_object('tenantId',p_tenant,'rooftopId',p_store,'oem',p_oem),
  'authority',v_authority,'feed',v_feed,
  'inventory',jsonb_build_object('complete',v_total<=2000,'rows',v_rows),
  'factoryCertification',v_cert,'license',v_license,'entitlement',v_entitlement,'watchlist',v_watchlist);
END $$;

REVOKE ALL ON FUNCTION public.autospy_feed_identity_digest_candidate(jsonb),
 public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text)
 FROM PUBLIC,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
  EXECUTE 'REVOKE ALL ON FUNCTION public.autospy_feed_identity_digest_candidate(jsonb),public.autospy_existing_dealer_readiness_read_candidate(uuid,uuid,uuid,text) FROM sandbox_exec';
 END IF;
END $$;
COMMIT;

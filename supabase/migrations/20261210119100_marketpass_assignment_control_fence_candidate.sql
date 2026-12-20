-- R4 candidate: control-fenced assignment; no new grants or route. Supersedes 115400.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_stage_media_assignment(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,
 p_expected_head bigint,p_expected_snapshot bigint,p_action text,
 p_rendition uuid,p_rollback_version uuid,p_actor uuid,p_reason text,
 p_policy text,p_settings text,p_source text,p_publication text,p_media text
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE s public.mp_inventory_stays%ROWTYPE;
 q public.mp_snapshot_state%ROWTYPE;
 h public.mp_media_delivery_heads%ROWTYPE;
 oldv public.mp_media_delivery_versions%ROWTYPE;
 r public.mp_media_renditions%ROWTYPE;
 md uuid; bd uuid; rd uuid; selected uuid; result_id uuid; ctx record; source_kind text;
BEGIN
 IF p_tenant IS NULL OR p_store IS NULL OR p_stay IS NULL OR p_actor IS NULL
 OR p_expected_head IS NULL OR p_expected_head<0 OR p_expected_head>=9223372036854775807
 OR p_expected_snapshot IS NULL OR p_expected_snapshot<1 OR p_expected_snapshot>=9223372036854775807
 OR p_action IS NULL OR p_action NOT IN ('assign','rollback','original','suppress')
 OR p_channel IS NULL OR p_channel NOT IN ('marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory','website-marketing','my-domain-marketing','social')
 OR p_profile IS NULL OR length(trim(p_profile)) NOT BETWEEN 1 AND 64
 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256
 OR p_policy IS NULL OR length(trim(p_policy)) NOT BETWEEN 1 AND 128
 OR p_settings IS NULL OR length(trim(p_settings)) NOT BETWEEN 1 AND 128
 OR p_source IS NULL OR p_publication IS NULL OR p_media IS NULL THEN RETURN NULL; END IF;
 -- Match the atomic processing fence lock order. Hold these controls through
 -- the head change and snapshot invalidation; a stop cannot race the writer.
 IF current_setting('transaction_isolation')<>'read committed' THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_media_platform_control WHERE singleton FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.dealer_stores WHERE id=p_store AND tenant_id=p_tenant FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_media_rooftop_control WHERE tenant_id=p_tenant AND store_id=p_store FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.mp_dealer_media_preferences WHERE tenant_id=p_tenant AND store_id=p_store FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 -- Inventory -> stay -> custody instance -> snapshot -> master -> background -> rendition.
 -- Review RPC locks one asset. All future multi-asset writers must use this order.
 PERFORM 1 FROM public.store_inventory i
 JOIN public.mp_inventory_stays x ON x.inventory_id=i.id AND x.store_id=i.store_id AND x.vin=i.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.group_id=i.group_id AND d.tenant_id=x.tenant_id
 WHERE x.id=p_stay AND x.tenant_id=p_tenant AND x.store_id=p_store AND x.closed_at IS NULL
 AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 FOR UPDATE OF i;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO s FROM public.mp_inventory_stays WHERE id=p_stay AND tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR s.closed_at IS NOT NULL THEN RETURN NULL; END IF;
 PERFORM 1 FROM public.vehicle_instances WHERE id=s.instance_id AND tenant_id=p_tenant AND vin=s.vin FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO q FROM public.mp_snapshot_state WHERE stay_id=s.id FOR UPDATE;
 IF NOT FOUND OR q.revision<>p_expected_snapshot OR q.source_revision<>p_source
 OR q.publication_revision<>p_publication OR q.media_revision<>p_media THEN RETURN NULL; END IF;
 SELECT * INTO ctx FROM public.mp_media_control_context_candidate(p_tenant,p_store,p_stay,p_channel);
 IF NOT FOUND OR ctx.settings_revision IS DISTINCT FROM p_settings THEN RETURN NULL; END IF;
 -- New generated selections require current preparation and delivery grants.
 -- Original/suppress never select a rendition but still require current scope
 -- and revisions. Platform-wide suspension already blocks delivery by itself.
 IF p_action IN ('assign','rollback') AND (ctx.allow_prepare IS DISTINCT FROM true OR ctx.allow_delivery IS DISTINCT FROM true) THEN RETURN NULL; END IF;
 SELECT * INTO h FROM public.mp_media_delivery_heads WHERE tenant_id=p_tenant AND store_id=p_store
 AND stay_id=p_stay AND vin=s.vin AND channel=p_channel AND profile=p_profile FOR UPDATE;
 IF coalesce(h.revision,0)<>p_expected_head THEN RETURN NULL; END IF;
 IF p_action='assign' THEN
  IF p_rendition IS NULL OR p_rollback_version IS NOT NULL THEN RETURN NULL; END IF;
  selected:=p_rendition;
 ELSIF p_action='rollback' THEN
  IF p_rendition IS NOT NULL OR p_rollback_version IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO oldv FROM public.mp_media_delivery_versions WHERE id=p_rollback_version
  AND tenant_id=p_tenant AND store_id=p_store AND stay_id=p_stay AND vin=s.vin AND channel=p_channel
  AND profile=p_profile AND revision<p_expected_head AND action IN ('assign','rollback');
  IF NOT FOUND THEN RETURN NULL; END IF;
  selected:=oldv.rendition_id;
 ELSE
  IF p_rendition IS NOT NULL OR p_rollback_version IS NOT NULL THEN RETURN NULL; END IF;
 END IF;
 IF selected IS NOT NULL THEN
  SELECT * INTO r FROM public.mp_media_renditions WHERE id=selected AND tenant_id=p_tenant
  AND store_id=p_store AND stay_id=p_stay AND vin=s.vin AND channel=p_channel AND profile=p_profile
  AND source_revision=p_source AND publication_revision=p_publication AND media_revision=p_media;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.mp_vehicle_masters WHERE id=r.master_id AND tenant_id=p_tenant AND object_sha=r.master_sha FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT m.source_kind INTO source_kind FROM public.mp_vehicle_masters m
   WHERE m.id=r.master_id AND m.tenant_id=p_tenant AND m.object_sha=r.master_sha
   AND (m.source_kind<>'actual-enhanced' OR (m.stay_id=p_stay AND m.store_id=p_store AND m.vin=s.vin));
  IF NOT FOUND OR (CASE source_kind WHEN 'factory' THEN ctx.allow_factory
   WHEN 'actual-enhanced' THEN ctx.allow_actual WHEN 'representative' THEN ctx.allow_representative
   ELSE false END) IS DISTINCT FROM true THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.mp_background_masters WHERE id=r.background_id AND tenant_id=p_tenant AND object_sha=r.background_sha FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.mp_media_renditions WHERE id=r.id AND tenant_id=p_tenant AND object_sha=r.object_sha FOR UPDATE;
  IF NOT FOUND OR NOT public.mp_rendition_approvals_current(p_tenant,r.id,p_policy) THEN RETURN NULL; END IF;
  SELECT id INTO md FROM public.mp_media_review_decisions WHERE tenant_id=p_tenant AND master_id=r.master_id ORDER BY decision_revision DESC LIMIT 1;
  SELECT id INTO bd FROM public.mp_media_review_decisions WHERE tenant_id=p_tenant AND background_id=r.background_id ORDER BY decision_revision DESC LIMIT 1;
  SELECT id INTO rd FROM public.mp_media_review_decisions WHERE tenant_id=p_tenant AND rendition_id=r.id ORDER BY decision_revision DESC LIMIT 1;
  IF md IS NULL OR bd IS NULL OR rd IS NULL THEN RETURN NULL; END IF;
  -- Explicit rollback cannot resurrect an old approval after revocation/reapproval.
  -- A newly approved rendition requires a fresh assign command instead.
  IF p_action='rollback' AND (oldv.master_review_id IS DISTINCT FROM md OR oldv.background_review_id IS DISTINCT FROM bd
  OR oldv.rendition_review_id IS DISTINCT FROM rd) THEN RETURN NULL; END IF;
 END IF;
 -- Advance the snapshot generation and clear ready content atomically. Do not
 -- serve snapshots containing media until producer/read paths revalidate head.
 -- The custody-bound override of mp_advance_snapshot must be present for integration.
 IF NOT public.mp_advance_snapshot(p_tenant,p_store,p_stay,p_expected_snapshot+1,p_source,p_publication,p_media)
 THEN RETURN NULL; END IF;
 INSERT INTO public.mp_media_delivery_versions(tenant_id,store_id,stay_id,vin,channel,profile,revision,action,
 rendition_id,master_review_id,background_review_id,rendition_review_id,policy_revision,settings_revision,
 source_revision,publication_revision,media_revision,previous_version_id,actor_id,reason)
 VALUES(p_tenant,p_store,p_stay,s.vin,p_channel,p_profile,p_expected_head+1,p_action,
 selected,md,bd,rd,p_policy,p_settings,p_source,p_publication,p_media,h.version_id,p_actor,trim(p_reason))
 RETURNING id INTO result_id;
 INSERT INTO public.mp_media_delivery_heads(tenant_id,store_id,stay_id,vin,channel,profile,revision,version_id)
 VALUES(p_tenant,p_store,p_stay,s.vin,p_channel,p_profile,p_expected_head+1,result_id)
 ON CONFLICT(tenant_id,store_id,stay_id,vin,channel,profile)
 DO UPDATE SET revision=EXCLUDED.revision,version_id=EXCLUDED.version_id;
 RETURN result_id;
END $$;
REVOKE ALL ON FUNCTION public.mp_stage_media_assignment(uuid,uuid,uuid,text,text,bigint,bigint,text,uuid,uuid,uuid,text,text,text,text,text,text)
 FROM public,anon,authenticated,service_role;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_stage_media_assignment(uuid,uuid,uuid,text,text,bigint,bigint,text,uuid,uuid,uuid,text,text,text,text,text,text) FROM sandbox_exec';
 END IF;
END $$;
-- Intentionally no EXECUTE grants. This candidate is not a release-ready API.
-- This command still needs an authoritative actor/entitlement adapter before exposure.
COMMIT;

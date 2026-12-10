-- Isolated orchestration candidate. Necessary control/custody fence only.
-- No app entitlement, configuration, public request, storage or publish authority.
BEGIN;
CREATE OR REPLACE FUNCTION public.mp_media_control_context_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text
) RETURNS TABLE(settings_revision text,condition text,allow_factory boolean,
 allow_actual boolean,allow_representative boolean,allow_prepare boolean,
 allow_paid_policy boolean,allow_seasonal boolean,allow_delivery boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT 'mpc1:'||g.revision::text||':'||r.revision::text||':'||p.revision::text,
 i.condition,
 i.condition='new' AND p.new_mode='factory',
 i.condition IN ('used','cpo') AND (i.condition<>'cpo' OR r.cpo)
   AND r.used_enhancement AND (CASE WHEN i.condition='cpo' THEN p.cpo_mode ELSE p.used_mode END) IN ('actual-enhanced','intelligent'),
 i.condition IN ('used','cpo') AND (i.condition<>'cpo' OR r.cpo)
   AND r.representative_used AND (CASE WHEN i.condition='cpo' THEN p.cpo_mode ELSE p.used_mode END) IN ('representative','intelligent'),
 g.preparation AND r.preparation,
 g.preparation AND r.preparation AND g.paid_generation AND r.paid_generation,
 g.preparation AND r.preparation AND r.geographic AND r.seasonal AND p.season_mode='automatic',
 g.delivery
 FROM public.mp_inventory_stays s
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.tenant_id=s.tenant_id AND d.group_id=i.group_id
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id AND q.tenant_id=s.tenant_id AND q.store_id=s.store_id AND q.vin=s.vin
 JOIN public.mp_media_platform_control g ON g.singleton
 JOIN public.mp_media_rooftop_control r ON r.tenant_id=s.tenant_id AND r.store_id=s.store_id
 JOIN public.mp_dealer_media_preferences p ON p.tenant_id=r.tenant_id AND p.store_id=r.store_id
 WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.id=p_stay
 AND s.closed_at IS NULL AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 AND vi.status='active' AND vi.custody_state='in_stock' AND vi.store_id::text=s.store_id::text
 AND public.mp_custody_seq(vi.id)=q.custody_seq
 AND g.enabled AND r.enabled AND p.revision>0
 AND p.platform_revision=g.revision AND p.rooftop_revision=r.revision
 AND p_channel=ANY(p.channels)
 AND CASE p_channel
  WHEN 'marketpass' THEN r.marketpass
  WHEN 'customer-room' THEN r.customer_room
  WHEN 'website-vdp' THEN r.website_inventory
  WHEN 'website-srp' THEN r.website_inventory
  WHEN 'inventory-feed' THEN r.inventory_feed
  WHEN 'my-domain-inventory' THEN r.my_domain_inventory
  WHEN 'website-marketing' THEN r.marketing
  WHEN 'my-domain-marketing' THEN r.marketing
  WHEN 'social' THEN r.marketing ELSE false END
$$;

CREATE OR REPLACE FUNCTION public.mp_media_controlled_head_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text
) RETURNS TABLE(version_id uuid,head_revision bigint,rendition_id uuid,object_sha text,eligible_until timestamptz,settings_revision text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT e.version_id,e.head_revision,e.rendition_id,e.object_sha,e.eligible_until,c.settings_revision
 FROM public.mp_media_control_context_candidate(p_tenant,p_store,p_stay,p_channel) c
 CROSS JOIN public.mp_media_head_lifecycle_candidate(p_tenant,p_store,p_stay,p_channel,p_profile,p_policy) e
 JOIN public.mp_media_delivery_versions v ON v.id=e.version_id
 JOIN public.mp_media_renditions r ON r.id=e.rendition_id AND r.tenant_id=p_tenant
 JOIN public.mp_vehicle_masters m ON m.id=r.master_id AND m.tenant_id=r.tenant_id AND m.object_sha=r.master_sha
 JOIN public.mp_background_masters b ON b.id=r.background_id AND b.tenant_id=r.tenant_id AND b.object_sha=r.background_sha
 JOIN public.mp_inventory_stays s ON s.id=p_stay AND s.tenant_id=p_tenant AND s.store_id=p_store
 WHERE c.allow_delivery AND v.settings_revision=c.settings_revision
 AND r.profile=b.profile
 AND (p_profile IN ('wide-16x9','compact-4x3','landscape-4x3','landscape-3x2','square-1x1','ultrawide-3440x1440'))
 AND (r.family='signature-v1' OR b.lighting='daylight') AND m.lighting=b.lighting
 AND r.family=b.family
 AND CASE m.source_kind
  WHEN 'factory' THEN c.allow_factory
  WHEN 'representative' THEN c.allow_representative
  WHEN 'actual-enhanced' THEN c.allow_actual AND m.stay_id=s.id AND m.store_id=s.store_id AND m.vin=s.vin
  ELSE false END
$$;

REVOKE ALL ON FUNCTION public.mp_media_control_context_candidate(uuid,uuid,uuid,text),
 public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_media_control_context_candidate(uuid,uuid,uuid,text),public.mp_media_controlled_head_candidate(uuid,uuid,uuid,text,text,text) FROM sandbox_exec';
END IF; END $$;
-- mpc1 is a proposed settings-revision namespace, not a reinterpretation of old versions.
-- Neither function grants delivery, validates current global app entitlement, appearance,
-- byte integrity, regional profile, policy, placement or customer-channel authorization.
-- No existing reader, producer, reserve, dispatch or publication function is changed.
COMMIT;

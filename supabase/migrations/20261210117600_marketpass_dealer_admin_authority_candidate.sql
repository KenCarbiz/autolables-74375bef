-- Isolated candidate, owner-only. Authoritative dealer-administrator and
-- rooftop permission source for the Dealer Image Studio projection and the
-- private admin artwork preview. Every input is a server-resolved identifier:
-- the caller passes the authenticated user id taken from a verified session,
-- never a role, tenant, store, VIN or capability claimed by the browser.
-- No execute grant to anon, authenticated, service_role or sandbox_exec.
-- Not wired to any route, worker or hosted function.
BEGIN;

-- Membership in the tenant that owns the store. Exactly one accepted row is
-- required; a duplicate or pending membership is ambiguous and denies.
-- The settings roles match merge_dealer_settings (can_manage_settings).
CREATE OR REPLACE FUNCTION public.mp_dealer_admin_member_candidate(p_user uuid,p_tenant uuid,p_store uuid)
RETURNS TABLE(role text,member_revision text,store_active boolean,store_subscribed boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT lower(trim(tm.role)),
  encode(sha256(convert_to(concat_ws('|','mp-dealer-member-v1',tm.tenant_id::text,tm.user_id::text,lower(trim(tm.role)),tm.accepted_at::text,d.id::text),'UTF8')),'hex'),
  d.status='active',d.subscription_status='subscribed'
 FROM public.tenant_members tm
 JOIN public.dealer_stores d ON d.id=p_store AND d.tenant_id=tm.tenant_id
 WHERE p_user IS NOT NULL AND p_tenant IS NOT NULL AND p_store IS NOT NULL
 AND tm.user_id=p_user AND tm.tenant_id=p_tenant AND tm.accepted_at IS NOT NULL
 AND lower(trim(tm.role))=ANY(ARRAY['owner','admin','general_manager','gsm','manager'])
 AND (SELECT count(*) FROM public.tenant_members x WHERE x.user_id=p_user AND x.tenant_id=p_tenant)=1
$$;

-- Current private-preview grant for one exact delivery version. The version
-- must be the CURRENT head of a generated assignment on an OPEN stay whose
-- inventory row is present and whose custody instance is active and in stock
-- at that store with the snapshot's custody sequence. A version on a closed
-- stay (vehicle left inventory, later re-acquired) never qualifies.
CREATE OR REPLACE FUNCTION public.mp_admin_artwork_preview_grant_candidate(p_user uuid,p_version uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,stay_id uuid,vin text,channel text,profile text,version_id uuid,
 role text,grant_revision text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT v.tenant_id,v.store_id,v.stay_id,v.vin,v.channel,v.profile,v.id,a.role,
  encode(sha256(convert_to(concat_ws('|','mp-admin-preview-grant-v1',a.member_revision,v.id::text,h.revision::text,
   s.id::text,q.custody_seq::text,coalesce(q.revision::text,'')),'UTF8')),'hex')
 FROM public.mp_media_delivery_versions v
 JOIN public.mp_media_delivery_heads h ON h.version_id=v.id AND h.tenant_id=v.tenant_id AND h.store_id=v.store_id
  AND h.stay_id=v.stay_id AND h.vin=v.vin AND h.channel=v.channel AND h.profile=v.profile AND h.revision=v.revision
 JOIN public.mp_inventory_stays s ON s.id=v.stay_id AND s.tenant_id=v.tenant_id AND s.store_id=v.store_id AND s.vin=v.vin
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id AND q.tenant_id=s.tenant_id AND q.store_id=s.store_id AND q.vin=s.vin
 CROSS JOIN LATERAL public.mp_dealer_admin_member_candidate(p_user,v.tenant_id,v.store_id) a
 WHERE p_user IS NOT NULL AND v.id=p_version AND v.action IN ('assign','rollback')
 AND a.store_active AND a.store_subscribed
 AND s.closed_at IS NULL AND i.presence='present'
 AND vi.status='active' AND vi.custody_state='in_stock' AND vi.store_id::text=s.store_id::text
 AND public.mp_custody_seq(vi.id)=q.custody_seq
$$;

-- Read-only Image Studio projection for one rooftop. Super Admin controls are
-- reported as they are; a dealer preference never widens them. Membership is
-- required, but an inactive or unsubscribed store still returns its restricted
-- state so the dealer can read why nothing is delivered.
-- The tenant is derived from the store row, never supplied by the caller.
CREATE OR REPLACE FUNCTION public.mp_image_studio_projection_candidate(p_user uuid,p_store uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 WITH ds AS (SELECT d.tenant_id AS p_tenant FROM public.dealer_stores d WHERE d.id=p_store)
 SELECT jsonb_build_object(
  'tenant',p_tenant,'role',a.role,'memberRevision',a.member_revision,
  'store',jsonb_build_object('id',p_store,'active',a.store_active,'subscribed',a.store_subscribed),
  'platform',jsonb_build_object('revision',g.revision::text,'enabled',g.enabled,'preparation',g.preparation,
   'paidGeneration',g.paid_generation,'delivery',g.delivery),
  'rooftop',CASE WHEN r.tenant_id IS NULL THEN NULL ELSE jsonb_build_object('revision',r.revision::text,'enabled',r.enabled,
   'preparation',r.preparation,'geographic',r.geographic,'seasonal',r.seasonal,'marketpass',r.marketpass,
   'customerRoom',r.customer_room,'websiteInventory',r.website_inventory,'inventoryFeed',r.inventory_feed,
   'myDomainInventory',r.my_domain_inventory,'marketing',r.marketing,'usedEnhancement',r.used_enhancement,
   'representativeUsed',r.representative_used,'cpo',r.cpo) END,
  'preferences',CASE WHEN p.tenant_id IS NULL THEN NULL ELSE jsonb_build_object('revision',p.revision::text,
   'platformRevision',p.platform_revision::text,'rooftopRevision',p.rooftop_revision::text,
   'current',p.platform_revision=g.revision AND p.rooftop_revision=r.revision,
   'newMode',p.new_mode,'usedMode',p.used_mode,'cpoMode',p.cpo_mode,'seasonMode',p.season_mode,'channels',to_jsonb(p.channels)) END,
  'vinOverrides',coalesce((
   SELECT jsonb_agg(jsonb_build_object('stay',s.id,'vin',s.vin,'condition',i.condition,
     'heads',coalesce((SELECT jsonb_agg(jsonb_build_object('channel',h.channel,'profile',h.profile,'revision',h.revision::text,
       'versionId',h.version_id,'action',dv.action) ORDER BY h.channel,h.profile)
      FROM public.mp_media_delivery_heads h JOIN public.mp_media_delivery_versions dv ON dv.id=h.version_id
      WHERE h.tenant_id=s.tenant_id AND h.store_id=s.store_id AND h.stay_id=s.id AND h.vin=s.vin),'[]'::jsonb))
     ORDER BY s.vin)
   FROM public.mp_inventory_stays s
   JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
   WHERE s.tenant_id=p_tenant AND s.store_id=p_store AND s.closed_at IS NULL AND i.presence='present'),'[]'::jsonb)
 )
 FROM ds CROSS JOIN LATERAL public.mp_dealer_admin_member_candidate(p_user,ds.p_tenant,p_store) a
 JOIN public.mp_media_platform_control g ON g.singleton
 LEFT JOIN public.mp_media_rooftop_control r ON r.tenant_id=p_tenant AND r.store_id=p_store
 LEFT JOIN public.mp_dealer_media_preferences p ON p.tenant_id=p_tenant AND p.store_id=p_store
$$;

REVOKE ALL ON FUNCTION public.mp_dealer_admin_member_candidate(uuid,uuid,uuid) FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.mp_admin_artwork_preview_grant_candidate(uuid,uuid) FROM public,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.mp_image_studio_projection_candidate(uuid,uuid) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_dealer_admin_member_candidate(uuid,uuid,uuid) FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_admin_artwork_preview_grant_candidate(uuid,uuid) FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_image_studio_projection_candidate(uuid,uuid) FROM sandbox_exec';
END IF; END $$;
COMMIT;

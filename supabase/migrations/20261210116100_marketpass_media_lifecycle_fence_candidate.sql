-- Integration candidate: requires Claude's custody migration 114000 and
-- invalidation migration 116000. Not standalone on the media branch.
-- This is a necessary lifecycle/review fence, NOT a full delivery authorization.
BEGIN;
CREATE FUNCTION public.mp_media_head_lifecycle_candidate(
 p_tenant uuid,p_store uuid,p_stay uuid,p_channel text,p_profile text,p_policy text
) RETURNS TABLE(version_id uuid,head_revision bigint,rendition_id uuid,object_sha text,eligible_until timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT v.id,h.revision,r.id,o.sha256,least(md.rights_valid_until,bd.rights_valid_until,rd.rights_valid_until)
 FROM public.mp_media_delivery_heads h
 JOIN public.mp_media_delivery_versions v ON v.id=h.version_id AND v.revision=h.revision
 JOIN public.mp_inventory_stays s ON s.id=h.stay_id AND s.tenant_id=h.tenant_id AND s.store_id=h.store_id AND s.vin=h.vin
 JOIN public.store_inventory i ON i.id=s.inventory_id AND i.store_id=s.store_id AND i.vin=s.vin
 JOIN public.dealer_stores d ON d.id=i.store_id AND d.group_id=i.group_id AND d.tenant_id=s.tenant_id
 JOIN public.vehicle_instances vi ON vi.id=s.instance_id AND vi.tenant_id=s.tenant_id AND vi.vin=s.vin
 JOIN public.mp_snapshot_state q ON q.stay_id=s.id
 JOIN public.mp_media_renditions r ON r.id=v.rendition_id AND r.tenant_id=v.tenant_id
 JOIN public.mp_media_objects o ON o.id=r.object_id AND o.tenant_id=r.tenant_id AND o.sha256=r.object_sha
 JOIN public.mp_media_review_decisions md ON md.id=v.master_review_id
 JOIN public.mp_media_review_decisions bd ON bd.id=v.background_review_id
 JOIN public.mp_media_review_decisions rd ON rd.id=v.rendition_review_id
 WHERE h.tenant_id=p_tenant AND h.store_id=p_store AND h.stay_id=p_stay AND h.channel=p_channel AND h.profile=p_profile
 AND v.action IN ('assign','rollback') AND v.policy_revision=p_policy
 AND s.closed_at IS NULL AND i.presence='present' AND d.status='active' AND d.subscription_status='subscribed'
 AND vi.status='active' AND vi.custody_state='in_stock'
 AND NOT EXISTS(SELECT 1 FROM public.vehicle_custody_milestones m WHERE m.instance_id=s.instance_id AND m.seq>q.custody_seq)
 AND v.source_revision=q.source_revision AND v.publication_revision=q.publication_revision AND v.media_revision=q.media_revision
 AND public.mp_delivery_reviews_current(p_tenant,v.id,p_policy)
$$;
REVOKE ALL ON FUNCTION public.mp_media_head_lifecycle_candidate(uuid,uuid,uuid,text,text,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_media_head_lifecycle_candidate(uuid,uuid,uuid,text,text,text) FROM sandbox_exec';
END IF; END $$;
-- No URL or storage key returned. The final mp_media_head_servable must also
-- enforce current entitlement/settings, exact configuration, verified bytes,
-- channel disclosure and custody/store authority. Keep hero publishing closed.
COMMIT;

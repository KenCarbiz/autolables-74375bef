-- PROPOSED rollback of 20270102110000. It gives back the earlier functions exactly, which also gives back what they
-- allowed: any manager of a tenant can again act on every store in it, and a representative choice resolves again.
-- Refused once a person has recorded an assignment, a group setting or a rooftop setting.
BEGIN;
DO $$ BEGIN
 IF to_regclass('public.mp_admin_scope_assignments') IS NULL THEN RETURN; END IF;
 IF EXISTS(SELECT 1 FROM public.mp_admin_scope_assignments) OR EXISTS(SELECT 1 FROM public.mp_group_media_settings)
   OR EXISTS(SELECT 1 FROM public.mp_media_settings_history WHERE level<>'rooftop-studio') THEN
  RAISE EXCEPTION 'rollback refused: administration records exist' USING ERRCODE='55000';
 END IF;
END $$;
DROP TRIGGER IF EXISTS mp_store_override_mirror ON public.mp_dealer_media_preferences;
DROP TRIGGER IF EXISTS mp_media_platform_policy_guard ON public.mp_media_platform_policy;
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_media_review_decisions;
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_vehicle_photographs;
DROP TRIGGER IF EXISTS mp_revoked_digest_guard ON public.mp_artwork_delivery_approvals;
DROP TRIGGER IF EXISTS mp_artwork_verifier_guard ON public.mp_artwork_digest_verifications;
DO $$ BEGIN
 IF to_regprocedure('public.mp_dealer_studio_limits_base(uuid,uuid)') IS NOT NULL THEN
  DROP FUNCTION public.mp_dealer_studio_limits(uuid,uuid);
  ALTER FUNCTION public.mp_dealer_studio_limits_base(uuid,uuid) RENAME TO mp_dealer_studio_limits;
 END IF;
END $$;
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

CREATE OR REPLACE FUNCTION public.mp_dealer_studio_access(p_store uuid,OUT tenant_id uuid,OUT access text,OUT role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid());
BEGIN
 SELECT d.tenant_id INTO tenant_id FROM public.dealer_stores d WHERE d.id=p_store;
 IF v_actor IS NULL OR tenant_id IS NULL THEN tenant_id:=NULL; RETURN; END IF;
 SELECT a.role INTO role FROM public.mp_dealer_admin_member_candidate(v_actor,tenant_id,p_store) a;
 IF role IS NOT NULL THEN access:='edit'; RETURN; END IF;
 SELECT lower(btrim(m.role)) INTO role FROM public.tenant_members m WHERE m.tenant_id=mp_dealer_studio_access.tenant_id AND m.user_id=v_actor AND m.accepted_at IS NOT NULL
  AND (SELECT count(*) FROM public.tenant_members x WHERE x.tenant_id=mp_dealer_studio_access.tenant_id AND x.user_id=v_actor)=1;
 IF FOUND THEN access:='read'; RETURN; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS TRUE THEN access:='read'; role:='super_admin'; RETURN; END IF;
 tenant_id:=NULL;
END $$;

CREATE OR REPLACE FUNCTION public.mp_dealer_current_season(p_tenant uuid,p_store uuid)
RETURNS TABLE(tenant_id uuid,store_id uuid,verified boolean,region text,timezone text,local_date date,season text,
 next_season text,next_season_starts date,climate_revision text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_actor uuid:=(SELECT auth.uid()); c public.mp_rooftop_climate%ROWTYPE; v_have boolean; v_local date; v_next date; v_season text;
BEGIN
 IF v_actor IS NULL OR p_tenant IS NULL OR p_store IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF public.has_role(v_actor,'admin'::public.app_role) IS DISTINCT FROM true
  AND NOT EXISTS(SELECT 1 FROM public.tenant_members m WHERE m.tenant_id=p_tenant AND m.user_id=v_actor) THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant) THEN RETURN; END IF;
 SELECT * INTO c FROM public.mp_rooftop_climate x WHERE x.store_id=p_store AND x.tenant_id=p_tenant;
 v_have:=FOUND;
 v_season:=CASE WHEN v_have THEN public.mp_climate_season(c.region,c.timezone,statement_timestamp()) ELSE 'neutral' END;
 IF v_have THEN
  BEGIN v_local:=(statement_timestamp() AT TIME ZONE c.timezone)::date; EXCEPTION WHEN others THEN v_local:=NULL; END;
 END IF;
 IF v_local IS NOT NULL THEN
  v_next:=(date_trunc('month',v_local)+make_interval(months=>3-(extract(month FROM v_local)::integer%3)))::date;
 END IF;
 RETURN QUERY SELECT p_tenant,p_store,v_have,CASE WHEN v_have THEN c.region END,CASE WHEN v_have THEN c.timezone END,v_local,v_season,
  CASE WHEN v_have AND v_next IS NOT NULL THEN public.mp_climate_season(c.region,c.timezone,(v_next::timestamp+interval '12 hours') AT TIME ZONE c.timezone) END,
  v_next,public.mp_rooftop_climate_revision(p_tenant,p_store,statement_timestamp());
END $$;

CREATE OR REPLACE FUNCTION public.mp_effective_dealer_media_preferences(p_tenant uuid, p_store uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
  f public.mp_dealer_media_preferences%ROWTYPE; sub boolean; stale boolean;
  used text; cpo text; newm text; season text; ch text[];
BEGIN
  IF p_tenant IS NULL OR p_store IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton;
  SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id = p_tenant AND store_id = p_store;
  SELECT * INTO f FROM public.mp_dealer_media_preferences WHERE tenant_id = p_tenant AND store_id = p_store;
  sub := EXISTS (SELECT 1 FROM public.dealer_stores d WHERE d.id = p_store AND d.tenant_id = p_tenant AND d.status = 'active' AND d.subscription_status = 'subscribed');
  IF f.tenant_id IS NULL OR r.tenant_id IS NULL OR g.singleton IS NOT TRUE OR sub IS NOT TRUE OR g.enabled IS NOT TRUE OR r.enabled IS NOT TRUE THEN
    RETURN jsonb_build_object('newMode','original','usedMode','original','cpoMode','original','seasonMode','year-round','channels','[]'::jsonb,
      'stale', f.tenant_id IS NOT NULL, 'fenceCurrent', false,
      'reason', CASE WHEN f.tenant_id IS NULL THEN 'no-preference' WHEN r.tenant_id IS NULL THEN 'no-rooftop-control'
                     WHEN sub IS NOT TRUE THEN 'not-subscribed' ELSE 'disabled' END);
  END IF;
  stale := f.platform_revision <> g.revision OR f.rooftop_revision <> r.revision;
  newm := CASE WHEN f.new_mode = 'factory' AND g.delivery THEN 'factory' ELSE 'original' END;
  used := CASE WHEN f.used_mode = 'original' OR (f.used_mode = 'actual-enhanced' AND r.used_enhancement) OR (f.used_mode = 'representative' AND r.representative_used)
    OR (f.used_mode = 'intelligent' AND (r.used_enhancement OR r.representative_used)) THEN f.used_mode ELSE 'original' END;
  cpo := CASE WHEN f.cpo_mode = 'original' THEN 'original' WHEN NOT r.cpo THEN 'original'
    WHEN (f.cpo_mode = 'actual-enhanced' AND r.used_enhancement) OR (f.cpo_mode = 'representative' AND r.representative_used)
      OR (f.cpo_mode = 'intelligent' AND (r.used_enhancement OR r.representative_used)) THEN f.cpo_mode ELSE 'original' END;
  season := CASE WHEN f.season_mode = 'automatic' AND g.preparation AND r.preparation AND r.geographic AND r.seasonal THEN 'automatic' ELSE 'year-round' END;
  SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) INTO ch FROM unnest(f.channels) c
   WHERE g.delivery AND CASE c WHEN 'marketpass' THEN r.marketpass WHEN 'customer-room' THEN r.customer_room
     WHEN 'website-vdp' THEN r.website_inventory WHEN 'website-srp' THEN r.website_inventory WHEN 'inventory-feed' THEN r.inventory_feed
     WHEN 'my-domain-inventory' THEN r.my_domain_inventory ELSE r.marketing END;
  RETURN jsonb_build_object('newMode', newm, 'usedMode', used, 'cpoMode', cpo, 'seasonMode', season, 'channels', to_jsonb(ch),
    'stale', stale OR newm <> f.new_mode OR used <> f.used_mode OR cpo <> f.cpo_mode OR season <> f.season_mode OR ch <> (SELECT coalesce(array_agg(c ORDER BY c), ARRAY[]::text[]) FROM unnest(f.channels) c),
    'fenceCurrent', NOT stale, 'reason', 'resolved',
    'preferenceRevision', f.revision::text, 'platformRevision', g.revision::text, 'rooftopRevision', r.revision::text);
END $$;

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

ALTER FUNCTION public.mp_media_control_context_candidate(uuid,uuid,uuid,text) RESET search_path;

CREATE OR REPLACE FUNCTION public.mp_media_approval_current(p_tenant uuid,p_kind text,p_asset uuid,p_sha text,p_policy text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((
  SELECT d.decision='approved' AND d.object_sha=p_sha AND d.policy_revision=p_policy
   AND d.rights_valid_until>statement_timestamp() AND isfinite(d.rights_valid_until)
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_review_decisions blocked
     WHERE blocked.tenant_id=p_tenant AND blocked.object_sha=p_sha AND blocked.decision='revoked')
   AND NOT EXISTS(SELECT 1 FROM public.mp_media_result_intake x
    WHERE x.tenant_id=p_tenant AND x.object_sha=p_sha
    AND NOT (p_kind='rendition' AND public.mp_local_release_current_candidate(x.job_id,p_tenant,p_asset,p_sha,p_policy,d.id)))
  FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR
    (p_kind='background' AND d.background_id=p_asset) OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 ),false)
$$;

CREATE OR REPLACE FUNCTION public.mp_artwork_approval_state(p_tenant uuid,p_kind text,p_asset uuid,p_digest text)
RETURNS TABLE(state text,decision_revision bigint,policy_revision text,reviewed_at timestamptz,valid_until timestamptz,reviewer_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 WITH l AS (
  SELECT d.* FROM public.mp_media_review_decisions d
  WHERE d.tenant_id=p_tenant AND ((p_kind='master' AND d.master_id=p_asset) OR (p_kind='background' AND d.background_id=p_asset)
   OR (p_kind='rendition' AND d.rendition_id=p_asset))
  ORDER BY d.decision_revision DESC LIMIT 1
 )
 SELECT CASE
   WHEN EXISTS(SELECT 1 FROM public.mp_media_review_decisions b WHERE b.tenant_id=p_tenant AND b.object_sha=p_digest AND b.decision='revoked') THEN 'revoked'
   WHEN l.id IS NULL THEN 'unreviewed'
   WHEN l.object_sha<>p_digest THEN 'conflict'
   WHEN l.decision='rejected' THEN 'rejected'
   WHEN l.decision='approved' AND isfinite(l.rights_valid_until) AND l.rights_valid_until>statement_timestamp() THEN 'approved'
   ELSE 'expired' END,
  coalesce(l.decision_revision,0),l.policy_revision,l.reviewed_at,l.rights_valid_until,l.reviewer_id
 FROM (SELECT 1) one LEFT JOIN l ON true
$$;

DROP FUNCTION IF EXISTS public.mp_admin_assign_scope(uuid,uuid,text,uuid,text);
DROP FUNCTION IF EXISTS public.mp_admin_revoke_scope(uuid,text);
DROP FUNCTION IF EXISTS public.mp_admin_scope_assignments_read();
DROP FUNCTION IF EXISTS public.mp_media_scope();
DROP FUNCTION IF EXISTS public.mp_save_group_media_settings(uuid,bigint,jsonb,text);
DROP FUNCTION IF EXISTS public.mp_save_store_media_settings(uuid,bigint,jsonb,text);
DROP FUNCTION IF EXISTS public.mp_group_media_settings_read(uuid);
DROP FUNCTION IF EXISTS public.mp_effective_media_settings(uuid);
DROP FUNCTION IF EXISTS public.mp_admin_approve_composition_delivery(uuid,uuid,text,text,text,text,text[],text);
DROP FUNCTION IF EXISTS public.mp_admin_artwork_controls();
DROP FUNCTION IF EXISTS public.mp_admin_delivery_candidates();
DROP FUNCTION IF EXISTS public.mp_admin_vehicle_photographs();
DROP FUNCTION IF EXISTS public.mp_admin_calibration_provenance();
DROP FUNCTION IF EXISTS public.mp_reviewer_queue();
DROP FUNCTION IF EXISTS public.mp_admin_approval_history();
DROP FUNCTION IF EXISTS public.mp_admin_generation_history();
DROP FUNCTION IF EXISTS public.mp_store_override_mirror();
DROP FUNCTION IF EXISTS public.mp_media_clamped_settings(uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_media_resolved_settings(uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_media_platform_policy_guard();
DROP FUNCTION IF EXISTS public.mp_media_settings_check(jsonb);
DROP FUNCTION IF EXISTS public.mp_media_settings_history_json(uuid,uuid);
DROP FUNCTION IF EXISTS public.mp_media_settings_document(jsonb);
DROP FUNCTION IF EXISTS public.mp_revoked_digest_guard();
DROP FUNCTION IF EXISTS public.mp_artwork_verifier_guard();
DROP FUNCTION IF EXISTS public.mp_artwork_asset_revoked(uuid,text,uuid,text);
DROP FUNCTION IF EXISTS public.mp_artwork_digest_revoked(uuid,text);
DROP FUNCTION IF EXISTS public.mp_admin_member_scope(uuid,uuid,uuid);
DROP TABLE IF EXISTS public.mp_media_settings_history,public.mp_store_media_overrides,public.mp_group_media_settings,public.mp_admin_scope_assignments;
DROP FUNCTION IF EXISTS public.mp_admin_system_guard();
COMMIT;
NOTIFY pgrst, 'reload schema';

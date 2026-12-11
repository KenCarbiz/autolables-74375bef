-- Owner-only candidate. No hosted API grant, no production deployment.
-- Use explicit rooftop editor grants in addition to current accepted membership.
-- The server must separately verify a current session and authoritative billing.
-- Local subscription is a defensive fence, not upstream billing authority.
BEGIN;

CREATE TABLE IF NOT EXISTS public.mp_image_studio_editor_grants (
 tenant_id uuid NOT NULL,
 store_id uuid NOT NULL,
 user_id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0),
 member_revision text NOT NULL CHECK(member_revision ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz NOT NULL CHECK(isfinite(expires_at)),
 revoked_at timestamptz,
 issued_by uuid NOT NULL,
 reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 PRIMARY KEY(tenant_id,store_id,user_id),
 FOREIGN KEY(tenant_id,store_id) REFERENCES public.mp_media_rooftop_control(tenant_id,store_id)
);
ALTER TABLE public.mp_image_studio_editor_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_image_studio_editor_grants FROM public,anon,authenticated,service_role;

-- Reuse the existing validated CAS implementation, with an explicit actor.
-- Only trusted owner-side wrappers may invoke this internal routine.
CREATE OR REPLACE FUNCTION public.mp_write_dealer_media_preferences_internal(
 p_actor uuid,
 p_tenant uuid,p_store uuid,p_platform_revision bigint,p_rooftop_revision bigint,p_expected bigint,
 p_new text,p_used text,p_cpo text,p_season text,p_channels text[],p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
 old_row public.mp_dealer_media_preferences%ROWTYPE; new_row public.mp_dealer_media_preferences%ROWTYPE;
 sorted_channels text[]; permitted text[]; m text;
BEGIN
 IF p_actor IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF p_tenant IS NULL OR p_store IS NULL OR p_platform_revision IS NULL OR p_platform_revision<0 OR p_rooftop_revision IS NULL OR p_rooftop_revision<0 OR p_expected IS NULL OR p_expected<0
 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256
 OR p_new IS NULL OR p_new NOT IN ('original','factory')
 OR p_used IS NULL OR p_used NOT IN ('original','actual-enhanced','representative','intelligent')
 OR p_cpo IS NULL OR p_cpo NOT IN ('original','actual-enhanced','representative','intelligent')
 OR p_season IS NULL OR p_season NOT IN ('year-round','automatic')
 OR p_channels IS NULL OR coalesce(array_ndims(p_channels),1)<>1 OR cardinality(p_channels)>9 OR array_position(p_channels,NULL) IS NOT NULL
 THEN RAISE EXCEPTION 'invalid preferences' USING ERRCODE='22023'; END IF;
 SELECT coalesce(array_agg(DISTINCT c ORDER BY c),ARRAY[]::text[]) INTO sorted_channels FROM unnest(p_channels) AS x(c);
 IF cardinality(sorted_channels)<>cardinality(p_channels) THEN RAISE EXCEPTION 'duplicate channel' USING ERRCODE='22023'; END IF;
 -- Match existing global -> dealer store -> rooftop lock order.
 SELECT * INTO g FROM public.mp_media_platform_control WHERE singleton=true FOR UPDATE;
 IF NOT FOUND OR g.revision<>p_platform_revision THEN RAISE EXCEPTION 'stale platform revision' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant AND d.status='active' AND d.subscription_status='subscribed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid or unsubscribed rooftop' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM public.mp_media_rooftop_control WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND OR r.revision<>p_rooftop_revision THEN RAISE EXCEPTION 'stale rooftop revision' USING ERRCODE='40001'; END IF;
 IF NOT g.enabled OR NOT r.enabled THEN RAISE EXCEPTION 'media disabled' USING ERRCODE='42501'; END IF;
 -- Preferences do not grant publication, preparation or spend.
 IF p_new='factory' AND NOT g.delivery THEN RAISE EXCEPTION 'factory delivery unavailable' USING ERRCODE='42501'; END IF;
 IF p_cpo<>'original' AND NOT r.cpo THEN RAISE EXCEPTION 'cpo not granted' USING ERRCODE='42501'; END IF;
 FOREACH m IN ARRAY ARRAY[p_used,p_cpo] LOOP
  IF (m='actual-enhanced' AND NOT r.used_enhancement) OR (m='representative' AND NOT r.representative_used)
   OR (m='intelligent' AND NOT (r.used_enhancement OR r.representative_used)) THEN
   RAISE EXCEPTION 'used mode not granted' USING ERRCODE='42501';
  END IF;
 END LOOP;
 IF p_season='automatic' AND NOT (g.preparation AND r.preparation AND r.geographic AND r.seasonal) THEN RAISE EXCEPTION 'seasonal not granted' USING ERRCODE='42501'; END IF;
 permitted := array_remove(ARRAY[
 CASE WHEN g.delivery AND r.marketpass THEN 'marketpass' END,
 CASE WHEN g.delivery AND r.customer_room THEN 'customer-room' END,
 CASE WHEN g.delivery AND r.website_inventory THEN 'website-vdp' END,
 CASE WHEN g.delivery AND r.website_inventory THEN 'website-srp' END,
 CASE WHEN g.delivery AND r.inventory_feed THEN 'inventory-feed' END,
 CASE WHEN g.delivery AND r.my_domain_inventory THEN 'my-domain-inventory' END,
 CASE WHEN g.delivery AND r.marketing THEN 'website-marketing' END,
 CASE WHEN g.delivery AND r.marketing THEN 'my-domain-marketing' END,
 CASE WHEN g.delivery AND r.marketing THEN 'social' END
 ]::text[],NULL);
 IF NOT sorted_channels <@ permitted THEN RAISE EXCEPTION 'channel not granted' USING ERRCODE='42501'; END IF;
 SELECT * INTO old_row FROM public.mp_dealer_media_preferences WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'stale preference revision' USING ERRCODE='40001'; END IF;
  IF p_new='original' AND p_used='original' AND p_cpo='original' AND p_season='year-round' AND cardinality(sorted_channels)=0 THEN
   RETURN jsonb_build_object('changed',false,'revision','0');
  END IF;
  INSERT INTO public.mp_dealer_media_preferences(tenant_id,store_id,platform_revision,rooftop_revision)
  VALUES(p_tenant,p_store,g.revision,r.revision) RETURNING * INTO old_row;
 END IF;
 IF old_row.revision<>p_expected THEN RAISE EXCEPTION 'stale preference revision' USING ERRCODE='40001'; END IF;
 IF old_row.platform_revision=g.revision AND old_row.rooftop_revision=r.revision AND old_row.new_mode=p_new AND old_row.used_mode=p_used AND old_row.cpo_mode=p_cpo AND old_row.season_mode=p_season AND old_row.channels=sorted_channels THEN
  RETURN jsonb_build_object('changed',false,'revision',old_row.revision::text);
 END IF;
 UPDATE public.mp_dealer_media_preferences SET revision=old_row.revision+1,platform_revision=g.revision,rooftop_revision=r.revision,new_mode=p_new,used_mode=p_used,cpo_mode=p_cpo,season_mode=p_season,channels=sorted_channels
 WHERE tenant_id=p_tenant AND store_id=p_store RETURNING * INTO new_row;
 INSERT INTO public.mp_dealer_media_preference_audit(tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
 VALUES(p_tenant,p_store,new_row.revision,p_actor,trim(p_reason),to_jsonb(old_row),to_jsonb(new_row));
 RETURN jsonb_build_object('changed',true,'revision',new_row.revision::text);
END $$;

CREATE OR REPLACE FUNCTION public.mp_set_dealer_media_preferences_candidate(
 p_tenant uuid,p_store uuid,p_platform_revision bigint,p_rooftop_revision bigint,p_expected bigint,
 p_new text,p_used text,p_cpo text,p_season text,p_channels text[],p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF auth.uid() IS NULL OR public.has_role(auth.uid(),'admin'::public.app_role) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 RETURN public.mp_write_dealer_media_preferences_internal(auth.uid(),p_tenant,p_store,p_platform_revision,p_rooftop_revision,p_expected,p_new,p_used,p_cpo,p_season,p_channels,p_reason);
END $$;

-- Actor comes only from a trusted server verified session, never client JSON.
-- Do not expose this owner-only function as a browser RPC.
CREATE OR REPLACE FUNCTION public.mp_save_image_studio_preferences_candidate(
 p_actor uuid,p_store uuid,p_grant_revision bigint,p_platform_revision bigint,p_rooftop_revision bigint,p_expected bigint,
 p_new text,p_used text,p_cpo text,p_season text,p_channels text[],p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE t uuid; a record; gr public.mp_image_studio_editor_grants%ROWTYPE; result jsonb;
BEGIN
 IF p_actor IS NULL OR p_store IS NULL OR p_grant_revision IS NULL OR p_grant_revision<1
 OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 -- Match existing platform -> store -> rooftop -> preferences lock order.
 PERFORM 1 FROM public.mp_media_platform_control WHERE singleton FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 SELECT d.tenant_id INTO t FROM public.dealer_stores d WHERE d.id=p_store AND d.status='active' AND d.subscription_status='subscribed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.mp_media_rooftop_control r WHERE r.tenant_id=t AND r.store_id=p_store FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 -- Current membership and its exact revision must match the store-specific grant.
 PERFORM 1 FROM public.tenant_members m WHERE m.tenant_id=t AND m.user_id=p_actor FOR SHARE;
 SELECT * INTO a FROM public.mp_dealer_admin_member_candidate(p_actor,t,p_store);
 IF NOT FOUND OR a.store_active IS DISTINCT FROM true OR a.store_subscribed IS DISTINCT FROM true
 THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 SELECT * INTO gr FROM public.mp_image_studio_editor_grants e
 WHERE e.tenant_id=t AND e.store_id=p_store AND e.user_id=p_actor FOR UPDATE;
 IF NOT FOUND OR gr.revision<>p_grant_revision OR gr.member_revision IS DISTINCT FROM a.member_revision
 OR gr.revoked_at IS NOT NULL OR gr.expires_at<=clock_timestamp()
 THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 -- New vehicle factory image settings are separate from real used/CPO photos.
 -- Do not introduce a new path to representative used-vehicle imagery.
 IF p_used NOT IN ('original','actual-enhanced') OR p_cpo NOT IN ('original','actual-enhanced') THEN
  RAISE EXCEPTION 'actual photography required for used and CPO' USING ERRCODE='22023';
 END IF;
 result:=public.mp_write_dealer_media_preferences_internal(p_actor,t,p_store,p_platform_revision,p_rooftop_revision,p_expected,p_new,p_used,p_cpo,p_season,p_channels,p_reason);
 IF gr.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='42501'; END IF;
 IF result->>'changed'='true' THEN
  PERFORM public.mp_invalidate_stays(ARRAY(SELECT s.id FROM public.mp_inventory_stays s WHERE s.tenant_id=t AND s.store_id=p_store AND s.closed_at IS NULL), 'media_preferences', true);
 END IF;
 RETURN result;
END $$;

REVOKE ALL ON FUNCTION public.mp_write_dealer_media_preferences_internal(uuid,uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text),
 public.mp_set_dealer_media_preferences_candidate(uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text),
 public.mp_save_image_studio_preferences_candidate(uuid,uuid,bigint,bigint,bigint,bigint,text,text,text,text,text[],text)
 FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_image_studio_editor_grants FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_write_dealer_media_preferences_internal(uuid,uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text),public.mp_set_dealer_media_preferences_candidate(uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text),public.mp_save_image_studio_preferences_candidate(uuid,uuid,bigint,bigint,bigint,bigint,text,text,text,text,text[],text) FROM sandbox_exec';
END IF; END $$;
-- Grant issuance and revocation require a separately reviewed audited writer.
-- No grant seeded, no caller installed, no paid work or image delivery enabled.
COMMIT;

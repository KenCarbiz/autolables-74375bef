-- Non-production preference persistence. Platform-owner pilot only.
BEGIN;
CREATE TABLE public.mp_dealer_media_preferences (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 store_id uuid NOT NULL REFERENCES public.dealer_stores(id),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 platform_revision bigint NOT NULL CHECK(platform_revision>=0),
 rooftop_revision bigint NOT NULL CHECK(rooftop_revision>=0),
 new_mode text NOT NULL DEFAULT 'original' CHECK(new_mode IN ('original','factory')),
 used_mode text NOT NULL DEFAULT 'original' CHECK(used_mode IN ('original','actual-enhanced','representative','intelligent')),
 cpo_mode text NOT NULL DEFAULT 'original' CHECK(cpo_mode IN ('original','actual-enhanced','representative','intelligent')),
 season_mode text NOT NULL DEFAULT 'year-round' CHECK(season_mode IN ('year-round','automatic')),
 channels text[] NOT NULL DEFAULT ARRAY[]::text[],
 PRIMARY KEY(tenant_id,store_id),
 FOREIGN KEY(tenant_id,store_id) REFERENCES public.mp_media_rooftop_control(tenant_id,store_id),
 CHECK(cardinality(channels)<=9 AND array_position(channels,NULL) IS NULL
 AND channels <@ ARRAY['marketpass','customer-room','website-vdp','website-srp','inventory-feed','my-domain-inventory','website-marketing','my-domain-marketing','social']::text[])
);
CREATE TABLE public.mp_dealer_media_preference_audit (
 tenant_id uuid NOT NULL,store_id uuid NOT NULL,revision bigint NOT NULL CHECK(revision>0),
 actor_id uuid NOT NULL,reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 256),
 before_state jsonb NOT NULL,after_state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,store_id,revision),
 FOREIGN KEY(tenant_id,store_id) REFERENCES public.mp_dealer_media_preferences(tenant_id,store_id)
);
CREATE TRIGGER mp_dealer_media_audit_immutable BEFORE UPDATE OR DELETE ON public.mp_dealer_media_preference_audit
 FOR EACH ROW EXECUTE FUNCTION public.mp_reject_media_review_mutation();
CREATE TRIGGER mp_dealer_media_audit_no_truncate BEFORE TRUNCATE ON public.mp_dealer_media_preference_audit
 FOR EACH STATEMENT EXECUTE FUNCTION public.mp_reject_media_review_mutation();
ALTER TABLE public.mp_dealer_media_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mp_dealer_media_preference_audit ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mp_dealer_media_preferences,public.mp_dealer_media_preference_audit FROM public,anon,authenticated,service_role;

CREATE FUNCTION public.mp_set_dealer_media_preferences_candidate(
 p_tenant uuid,p_store uuid,p_platform_revision bigint,p_rooftop_revision bigint,p_expected bigint,
 p_new text,p_used text,p_cpo text,p_season text,p_channels text[],p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE g public.mp_media_platform_control%ROWTYPE; r public.mp_media_rooftop_control%ROWTYPE;
 old_row public.mp_dealer_media_preferences%ROWTYPE; new_row public.mp_dealer_media_preferences%ROWTYPE;
 sorted_channels text[]; permitted text[]; m text;
BEGIN
 -- Deliberately narrower than dealer management capability until actual
 -- rooftop-scoped membership enforcement is independently certified.
 IF auth.uid() IS NULL OR public.has_role(auth.uid(),'admin'::public.app_role) IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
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
 VALUES(p_tenant,p_store,new_row.revision,auth.uid(),trim(p_reason),to_jsonb(old_row),to_jsonb(new_row));
 RETURN jsonb_build_object('changed',true,'revision',new_row.revision::text);
END $$;
REVOKE ALL ON FUNCTION public.mp_set_dealer_media_preferences_candidate(uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON public.mp_dealer_media_preferences,public.mp_dealer_media_preference_audit FROM sandbox_exec';
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_set_dealer_media_preferences_candidate(uuid,uuid,bigint,bigint,bigint,text,text,text,text,text[],text) FROM sandbox_exec';
END IF; END $$;
COMMIT;

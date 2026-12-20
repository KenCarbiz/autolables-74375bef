-- Owner-only CAS candidates. No live execution grants or runtime activation.
BEGIN;
CREATE FUNCTION public.mp_set_platform_media_controls_candidate(p_expected bigint,p_flags jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE old_row public.mp_media_platform_control%ROWTYPE; new_row public.mp_media_platform_control%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR public.has_role(auth.uid(),'admin'::public.app_role) IS DISTINCT FROM true THEN
 RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF p_expected IS NULL OR p_expected<0 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256 THEN
 RAISE EXCEPTION 'invalid revision or reason' USING ERRCODE='22023';
 END IF;
 IF p_flags IS NULL OR jsonb_typeof(p_flags)<>'object' THEN RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_flags))<>4
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['enabled','preparation','paid_generation','delivery']) AS k(key) WHERE jsonb_typeof(p_flags->k.key) IS DISTINCT FROM 'boolean') THEN
   RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023';
 END IF;
 IF (NOT (p_flags->>'enabled')::boolean AND ((p_flags->>'preparation')::boolean OR (p_flags->>'paid_generation')::boolean OR (p_flags->>'delivery')::boolean))
 OR ((p_flags->>'paid_generation')::boolean AND NOT (p_flags->>'preparation')::boolean) THEN
 RAISE EXCEPTION 'invalid dependencies' USING ERRCODE='22023';
 END IF;
 SELECT * INTO old_row FROM public.mp_media_platform_control WHERE singleton=true FOR UPDATE;
 IF NOT FOUND OR old_row.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 IF (to_jsonb(old_row)-ARRAY['singleton','revision'])=p_flags THEN
 RETURN jsonb_build_object('changed',false,'revision',old_row.revision::text);
 END IF;
 UPDATE public.mp_media_platform_control SET revision=old_row.revision+1,
  enabled=(p_flags->>'enabled')::boolean,
  preparation=(p_flags->>'preparation')::boolean,
  paid_generation=(p_flags->>'paid_generation')::boolean,
  delivery=(p_flags->>'delivery')::boolean
 WHERE singleton=true RETURNING * INTO new_row;
 INSERT INTO public.mp_media_control_audit(scope,revision,actor_id,reason,before_state,after_state)
 VALUES('platform',new_row.revision,auth.uid(),trim(p_reason),to_jsonb(old_row),to_jsonb(new_row));
 RETURN jsonb_build_object('changed',true,'revision',new_row.revision::text);
END $$;

CREATE FUNCTION public.mp_set_rooftop_media_controls_candidate(p_tenant uuid,p_store uuid,p_platform_expected bigint,p_expected bigint,p_flags jsonb,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE platform_row public.mp_media_platform_control%ROWTYPE;
 old_row public.mp_media_rooftop_control%ROWTYPE; new_row public.mp_media_rooftop_control%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR public.has_role(auth.uid(),'admin'::public.app_role) IS DISTINCT FROM true THEN
 RAISE EXCEPTION 'not authorized' USING ERRCODE='42501';
 END IF;
 IF p_expected IS NULL OR p_expected<0 OR p_reason IS NULL OR length(trim(p_reason)) NOT BETWEEN 1 AND 256 THEN
 RAISE EXCEPTION 'invalid revision or reason' USING ERRCODE='22023';
 END IF;
 IF p_tenant IS NULL OR p_store IS NULL OR p_platform_expected IS NULL OR p_platform_expected<0 THEN
 RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
 IF p_flags IS NULL OR jsonb_typeof(p_flags)<>'object' THEN RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023'; END IF;
 IF (SELECT count(*) FROM jsonb_object_keys(p_flags))<>14
 OR EXISTS(SELECT 1 FROM unnest(ARRAY['enabled','preparation','paid_generation','geographic','seasonal','marketpass','customer_room','website_inventory','inventory_feed','my_domain_inventory','marketing','used_enhancement','representative_used','cpo']) AS k(key) WHERE jsonb_typeof(p_flags->k.key) IS DISTINCT FROM 'boolean') THEN
   RAISE EXCEPTION 'invalid flags' USING ERRCODE='22023';
 END IF;
 IF (NOT (p_flags->>'enabled')::boolean AND ((p_flags->>'preparation')::boolean OR (p_flags->>'paid_generation')::boolean OR (p_flags->>'geographic')::boolean OR (p_flags->>'seasonal')::boolean OR (p_flags->>'marketpass')::boolean OR (p_flags->>'customer_room')::boolean OR (p_flags->>'website_inventory')::boolean OR (p_flags->>'inventory_feed')::boolean OR (p_flags->>'my_domain_inventory')::boolean OR (p_flags->>'marketing')::boolean OR (p_flags->>'used_enhancement')::boolean OR (p_flags->>'representative_used')::boolean OR (p_flags->>'cpo')::boolean))
 OR ((p_flags->>'paid_generation')::boolean AND NOT (p_flags->>'preparation')::boolean)
 OR ((p_flags->>'seasonal')::boolean AND NOT ((p_flags->>'geographic')::boolean AND (p_flags->>'preparation')::boolean)) THEN
 RAISE EXCEPTION 'invalid dependencies' USING ERRCODE='22023';
 END IF;
 -- Global then rooftop lock. Store ownership is checked under a row lock.
 SELECT * INTO platform_row FROM public.mp_media_platform_control WHERE singleton=true FOR UPDATE;
 IF NOT FOUND OR platform_row.revision<>p_platform_expected THEN RAISE EXCEPTION 'stale platform revision' USING ERRCODE='40001'; END IF;
 PERFORM 1 FROM public.dealer_stores d WHERE d.id=p_store AND d.tenant_id=p_tenant FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invalid rooftop scope' USING ERRCODE='22023'; END IF;
 SELECT * INTO old_row FROM public.mp_media_rooftop_control WHERE tenant_id=p_tenant AND store_id=p_store FOR UPDATE;
 IF NOT FOUND THEN
  IF p_expected<>0 THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
  IF NOT EXISTS(SELECT 1 FROM jsonb_each(p_flags) AS f(key,value) WHERE f.value='true'::jsonb) THEN
   RETURN jsonb_build_object('changed',false,'revision','0','platformRevision',platform_row.revision::text);
  END IF;
  INSERT INTO public.mp_media_rooftop_control(tenant_id,store_id) VALUES(p_tenant,p_store) RETURNING * INTO old_row;
 END IF;
 IF old_row.revision<>p_expected THEN RAISE EXCEPTION 'stale revision' USING ERRCODE='40001'; END IF;
 -- New enabling changes must be within current platform permissions.
 -- Existing desired flags may be retained or reduced during a global pause.
 IF ((p_flags->>'enabled')::boolean AND NOT old_row.enabled AND NOT platform_row.enabled)
 OR ((p_flags->>'preparation')::boolean AND NOT old_row.preparation AND NOT platform_row.preparation)
 OR ((p_flags->>'paid_generation')::boolean AND NOT old_row.paid_generation AND NOT platform_row.paid_generation)
 OR (NOT platform_row.delivery AND (((p_flags->>'marketpass')::boolean AND NOT old_row.marketpass) OR ((p_flags->>'customer_room')::boolean AND NOT old_row.customer_room) OR ((p_flags->>'website_inventory')::boolean AND NOT old_row.website_inventory) OR ((p_flags->>'inventory_feed')::boolean AND NOT old_row.inventory_feed) OR ((p_flags->>'my_domain_inventory')::boolean AND NOT old_row.my_domain_inventory) OR ((p_flags->>'marketing')::boolean AND NOT old_row.marketing))) THEN
 RAISE EXCEPTION 'platform permission required' USING ERRCODE='42501';
 END IF;
 IF (to_jsonb(old_row)-ARRAY['tenant_id','store_id','revision'])=p_flags THEN
 RETURN jsonb_build_object('changed',false,'revision',old_row.revision::text,'platformRevision',platform_row.revision::text);
 END IF;
 UPDATE public.mp_media_rooftop_control SET revision=old_row.revision+1,
  enabled=(p_flags->>'enabled')::boolean,
  preparation=(p_flags->>'preparation')::boolean,
  paid_generation=(p_flags->>'paid_generation')::boolean,
  geographic=(p_flags->>'geographic')::boolean,
  seasonal=(p_flags->>'seasonal')::boolean,
  marketpass=(p_flags->>'marketpass')::boolean,
  customer_room=(p_flags->>'customer_room')::boolean,
  website_inventory=(p_flags->>'website_inventory')::boolean,
  inventory_feed=(p_flags->>'inventory_feed')::boolean,
  my_domain_inventory=(p_flags->>'my_domain_inventory')::boolean,
  marketing=(p_flags->>'marketing')::boolean,
  used_enhancement=(p_flags->>'used_enhancement')::boolean,
  representative_used=(p_flags->>'representative_used')::boolean,
  cpo=(p_flags->>'cpo')::boolean
 WHERE tenant_id=p_tenant AND store_id=p_store RETURNING * INTO new_row;
 INSERT INTO public.mp_media_control_audit(scope,tenant_id,store_id,revision,actor_id,reason,before_state,after_state)
 VALUES('rooftop',p_tenant,p_store,new_row.revision,auth.uid(),trim(p_reason),to_jsonb(old_row),to_jsonb(new_row));
 RETURN jsonb_build_object('changed',true,'revision',new_row.revision::text,'platformRevision',platform_row.revision::text);
END $$;
REVOKE ALL ON FUNCTION public.mp_set_platform_media_controls_candidate(bigint,jsonb,text),public.mp_set_rooftop_media_controls_candidate(uuid,uuid,bigint,bigint,jsonb,text) FROM public,anon,authenticated,service_role;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='sandbox_exec') THEN
 EXECUTE 'REVOKE ALL ON FUNCTION public.mp_set_platform_media_controls_candidate(bigint,jsonb,text),public.mp_set_rooftop_media_controls_candidate(uuid,uuid,bigint,bigint,jsonb,text) FROM sandbox_exec';
END IF; END $$;
COMMIT;

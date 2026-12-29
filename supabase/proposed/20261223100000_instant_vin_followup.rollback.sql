-- Rollback for 20261223100000_instant_vin_followup.sql. Run it BEFORE the
-- rollbacks of 20261223090200, 20261223090100 and instant_vin_decode_claims
-- (the reverse of the order they were applied in).
--
-- Restores the three functions exactly as the applied files define them, md5
-- of pg_get_functiondef:
--   dealer_profiles_instant_vin_guard()      cf773821d68edb2432ab0a7973b90c80
--   instant_vin_settle_claim(...)            febeda9b245cda7ecac4cbeb27316df0
--   merge_dealer_settings(uuid, jsonb)       6a11bb8aa67545e8366febe77abe7528
-- and gives service_role back EXECUTE on instant_vin_authorize_pull and
-- INSERT, UPDATE on instant_vin_tenant_authorization and
-- instant_vin_store_authorization, as the applied files left them.
--
-- Nothing an earlier rollback already removed is put back: a dropped function
-- is not created again, and merge_dealer_settings is restored only while it is
-- the follow-up's definition, so production's own definition (md5
-- d10f008ed8da583f91d4d2b519e7b708, which 20261223090200's rollback restores)
-- is never overwritten. Running this out of order, or twice, is harmless.
-- If the claim ledger was rolled back before this file, run this file anyway:
-- until it runs, service_role cannot call instant_vin_authorize_pull, so the
-- edge answers pull_gate_unavailable instead of falling back to v1.
-- With it rolled back the findings are open again: a refused settings write is
-- silent, a not_sent settlement can be lost to a concurrent approval, a
-- settings save can deadlock with a console change or a doc fee apply, and a
-- "function not found" answer from the claim ledger buys through v1.

DO $rollback$
BEGIN
  IF to_regprocedure('public.dealer_profiles_instant_vin_guard()') IS NOT NULL THEN
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.dealer_profiles_instant_vin_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_new jsonb;
  v_old jsonb;
  v_uid uuid;
BEGIN
  -- A settings value that is not an object carries no instant_vin, which the
  -- edge reads as off; the AFTER trigger still records the change.
  IF jsonb_typeof(NEW.settings) IS DISTINCT FROM 'object' THEN RETURN NEW; END IF;
  v_new := NEW.settings -> 'instant_vin';
  IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.settings) = 'object' THEN v_old := OLD.settings -> 'instant_vin'; END IF;
  IF v_new IS NOT DISTINCT FROM v_old THEN RETURN NEW; END IF;
  v_uid := (SELECT auth.uid());
  IF COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false) OR public.instant_vin_settings_sanctioned() THEN
    RETURN NEW;
  END IF;
  IF v_old IS NULL THEN
    NEW.settings := NEW.settings - 'instant_vin';
  ELSE
    NEW.settings := jsonb_set(NEW.settings, '{instant_vin}', v_old, true);
  END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('instant_vin_settings_change_refused', 'tenant', NEW.tenant_id::text, NEW.tenant_id::text,
          (SELECT u.id FROM auth.users u WHERE u.id = v_uid),
          jsonb_build_object('kept', v_old, 'refused', v_new, 'op', TG_OP,
                             'db_role', COALESCE(NULLIF(current_setting('role', true), 'none'), session_user::text)));
  RETURN NEW;
END $$;
$fn$;
  END IF;

  IF to_regprocedure('public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)') IS NOT NULL THEN
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.instant_vin_settle_claim(
  p_claim_id bigint, p_outcome text, p_http_status integer, p_latency_ms integer, p_provider_event_id bigint
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_rows integer;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('succeeded', 'rejected', 'error', 'rate_limited', 'uncertain', 'not_sent') THEN RETURN false; END IF;
  -- Settles once: a late settlement never overwrites an outcome the provider
  -- path recorded. It may replace the 'uncertain' a timeout or reconciliation
  -- wrote because nobody answered in time.
  UPDATE public.instant_vin_claims
     SET status = p_outcome,
         http_status = CASE WHEN p_http_status BETWEEN 100 AND 599 THEN p_http_status END,
         latency_ms = CASE WHEN p_latency_ms BETWEEN 0 AND 600000 THEN p_latency_ms END,
         provider_event_id = p_provider_event_id, settled_at = now(), settled_by = 'provider'
   WHERE id = p_claim_id AND decision = 'authorized'
     AND (status = 'pending' OR (status = 'uncertain' AND settled_by IN ('timeout', 'reconcile')));
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 1 AND p_outcome = 'not_sent' THEN
    -- An approval spent on a claim that never reached the provider is given
    -- back while it is still valid and no newer approval replaced it.
    UPDATE public.instant_vin_pull_approvals ap SET consumed_at = NULL, consumed_claim_id = NULL
     WHERE ap.consumed_claim_id = p_claim_id AND ap.revoked_at IS NULL AND ap.expires_at > now()
       AND NOT EXISTS (SELECT 1 FROM public.instant_vin_pull_approvals o
                        WHERE o.tenant_id = ap.tenant_id AND o.vin = ap.vin AND o.consumed_at IS NULL AND o.revoked_at IS NULL);
  END IF;
  RETURN v_rows = 1;
END $$;
$fn$;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
              WHERE p.oid = to_regprocedure('public.merge_dealer_settings(uuid,jsonb)')
                AND position('PERFORM 1 FROM public.dealer_profiles dp WHERE dp.tenant_id = _tenant_id FOR UPDATE;' IN p.prosrc) > 0) THEN
    EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.merge_dealer_settings(_tenant_id uuid, _patch jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_role text;
  v_admin boolean;
  v_keys text[];
  v_touched text[];
  v_class record;
  -- Compliance and signer-authority keys: policy, settings-managing roles plus the service manager.
  v_service_keys text[] := ARRAY[
    'k208_authority_roles','k208_authorized_users',
    'require_safety_inspection','require_k208_licensee_certification',
    'service_failure_photo_required','service_reinspection_managers_only',
    'service_pass_all_enabled','service_overdue_hours'];
  v_service_roles text[] := ARRAY['owner','general_manager','gsm','admin','manager','service_manager'];
  -- Price basis and customer price presentation: the same roles the fee apply RPC accepts.
  v_pricing_keys text[] := ARRAY[
    'doc_fee_enabled','doc_fee_amount','doc_fee_state',
    'price_display_mode','price_label','comp_settings',
    'todays_price_mode','todays_price_custom','financing_disclosure_apr',
    'title_policy_no_branded'];
  v_pricing_roles text[] := ARRAY['owner','admin','general_manager','gsm'];
  -- Customer routing: settings managers and the roles that manage deals.
  v_routing_keys text[] := ARRAY[
    'passport_contact_routing','passport_agents','vehicle_agent_assignments','passport_rotation_state'];
  v_routing_roles text[] := ARRAY['owner','admin','general_manager','gsm','manager','sales_manager','used_car_manager','finance'];
  -- Publication and document policy.
  v_publishing_keys text[] := ARRAY[
    'ingest_auto_publish','document_rules','require_install_verification',
    'ingest_recon_dispatch','ingest_detail_dispatch','factory_sticker',
    'packet_module_defaults','passport_version','history_report_links_enabled'];
  -- Benefit, warranty and product presentation claims: roles that hold can_manage_addons.
  v_addon_keys text[] := ARRAY[
    'dealer_programs','oem_factory_warranties','cpo_programs',
    'product_default_mode','allow_type_override_at_signing'];
  v_addon_roles text[] := ARRAY['owner','admin','general_manager','gsm','manager','sales_manager','used_car_manager','finance','office','compliance'];
  -- Workspace preferences any member may save from the pages that use them.
  v_member_keys text[] := ARRAY['label_defaults','used_sticker_options','inventory_show_quick_actions'];
  -- Paid-provider activation and sister-app binding: platform admins only.
  v_platform_keys text[] := ARRAY['instant_vin'];
  -- Everything else is dealership identity, brand, feature and notification
  -- configuration: roles that hold can_manage_settings.
  v_settings_roles text[] := ARRAY['owner','admin','general_manager','gsm','manager'];
BEGIN
  SELECT lower(trim(tm.role)) INTO v_role
    FROM public.tenant_members tm
    WHERE tm.tenant_id = _tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL
    LIMIT 1;
  v_admin := public.has_role(v_uid, 'admin'::public.app_role);
  IF v_role IS NULL AND NOT v_admin THEN
    RAISE EXCEPTION 'not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(array_agg(k), ARRAY[]::text[]) INTO v_keys
    FROM jsonb_object_keys(coalesce(_patch, '{}'::jsonb)) AS t(k);

  IF NOT v_admin THEN
    IF v_keys && v_platform_keys THEN
      RAISE EXCEPTION 'not_authorized_for_policy_keys' USING ERRCODE = '42501', DETAIL = 'instant_vin';
    END IF;

    FOR v_class IN
      SELECT * FROM (VALUES
        ('service',    v_service_keys,    v_service_roles),
        ('pricing',    v_pricing_keys,    v_pricing_roles),
        ('routing',    v_routing_keys,    v_routing_roles),
        ('publishing', v_publishing_keys, v_settings_roles),
        ('addon',      v_addon_keys,      v_addon_roles)
      ) AS c(name, keys, roles)
    LOOP
      IF v_keys && v_class.keys AND NOT (v_role = ANY (v_class.roles)) THEN
        RAISE EXCEPTION 'not_authorized_for_policy_keys' USING ERRCODE = '42501', DETAIL = v_class.name;
      END IF;
    END LOOP;

    SELECT coalesce(array_agg(k), ARRAY[]::text[]) INTO v_touched
      FROM unnest(v_keys) AS t(k)
      WHERE NOT (k = ANY (v_service_keys || v_pricing_keys || v_routing_keys || v_publishing_keys || v_addon_keys || v_member_keys));
    IF array_length(v_touched, 1) > 0 AND NOT (v_role = ANY (v_settings_roles)) THEN
      RAISE EXCEPTION 'not_authorized_for_settings_keys' USING ERRCODE = '42501', DETAIL = array_to_string(v_touched, ',');
    END IF;
  END IF;

  -- Every policy-class change leaves an audit row with the keys, the values
  -- before and the values after. The service action name is unchanged so its
  -- existing readers keep working.
  FOR v_class IN
    SELECT * FROM (VALUES
      ('service_policy_changed',     v_service_keys),
      ('pricing_policy_changed',     v_pricing_keys),
      ('routing_policy_changed',     v_routing_keys),
      ('publishing_policy_changed',  v_publishing_keys),
      ('addon_policy_changed',       v_addon_keys),
      ('instant_vin_policy_changed', v_platform_keys)
    ) AS c(action, keys)
  LOOP
    SELECT array_agg(k) INTO v_touched
      FROM unnest(v_keys) AS t(k)
      WHERE k = ANY (v_class.keys);
    IF v_touched IS NOT NULL THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
      VALUES (v_class.action, 'tenant', _tenant_id::text, _tenant_id::text, v_uid,
              jsonb_build_object('keys', to_jsonb(v_touched),
                'prev', (SELECT jsonb_object_agg(k, dp.settings -> k)
                         FROM unnest(v_touched) AS k, public.dealer_profiles dp
                         WHERE dp.tenant_id = _tenant_id),
                'next', (SELECT jsonb_object_agg(k, _patch -> k) FROM unnest(v_touched) AS k)));
    END IF;
  END LOOP;

  INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by)
  VALUES (_tenant_id, coalesce(_patch, '{}'::jsonb), v_uid)
  ON CONFLICT (tenant_id) DO UPDATE
    SET settings   = coalesce(dealer_profiles.settings, '{}'::jsonb) || coalesce(_patch, '{}'::jsonb),
        updated_by = v_uid;

  RETURN true;
END;
$function$;
$fn$;
  END IF;

  IF to_regprocedure('public.instant_vin_authorize_pull(uuid,text,text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.instant_vin_authorize_pull(uuid, text, text) TO service_role;
  END IF;
  IF to_regclass('public.instant_vin_tenant_authorization') IS NOT NULL THEN
    GRANT INSERT, UPDATE ON public.instant_vin_tenant_authorization TO service_role;
  END IF;
  IF to_regclass('public.instant_vin_store_authorization') IS NOT NULL THEN
    GRANT INSERT, UPDATE ON public.instant_vin_store_authorization TO service_role;
  END IF;
END $rollback$;

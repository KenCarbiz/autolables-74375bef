-- PROPOSED, NOT APPLIED. Instant VIN follow-up to the three files applied on
-- 2026-12-23 (instant_vin_decode_claims.sql, 20261223090100 and
-- 20261223090200): the certified findings that are fixed in SQL.
--
-- 1. The settings guard says so when it keeps settings.instant_vin as it was.
--    A write by anyone but a platform admin, instant_vin_admin_set_rooftop or
--    instant_vin_admin_set_store reported success (UPDATE 1) while the value
--    was put back, with an audit_log row as the only trace. It now also raises
--    a WARNING naming the tenant. Nothing else about the guard changes: the
--    value is still kept, the refusal is still audited, the write still
--    succeeds for every other key.
-- 2. instant_vin_settle_claim(..., 'not_sent') no longer fails with 23505 when
--    a new approval for the same tenant and VIN is granted at the same moment.
--    The settlement is kept and the newer approval stands.
-- 3. merge_dealer_settings locks the tenant's dealer_profiles row before it
--    writes its audit rows. It wrote the audit rows first, which locks the
--    newest row of the tenant's audit chain, and took the profile row second;
--    instant_vin_admin_set_rooftop, instant_vin_admin_set_store, the settings
--    guard and admin_doc_fee_change_apply all take the profile row first and
--    the audit chain second, so a dealer's settings save racing any of them
--    for the same tenant could end one of the two with 40P01. With the profile
--    row first in merge_dealer_settings every one of them takes the two locks
--    in the same order. The console functions are not changed: turning them
--    around instead would have moved the deadlock onto the doc fee apply.
-- 4. service_role loses EXECUTE on instant_vin_authorize_pull (v1). With the
--    claim ledger in place the edge function buys only through
--    instant_vin_claim_decode; it called v1 only when the claim call answered
--    "function not found" (PGRST202 or 42883), and v1 checks no tenant row, no
--    store row, no AutoFilm switch, no daily cap and no approval. That fallback
--    now ends as pull_gate_unavailable and buys nothing. The function itself is
--    untouched (md5 d7839ed482951fcd89722658987b0368).
-- 5. service_role keeps SELECT on instant_vin_tenant_authorization and
--    instant_vin_store_authorization and loses INSERT and UPDATE. The Super
--    Admin functions are SECURITY DEFINER and write both tables as their
--    owner; no edge function writes either, so a leaked service key can no
--    longer activate a tenant or a store, or raise their caps.
--
-- The three functions are the applied definitions with only those lines added.
-- Safe to run twice. Refuses to run unless the three earlier files are applied.
-- Rollback: 20261223100000_instant_vin_followup.rollback.sql, run BEFORE the
-- rollbacks of the three earlier files.

DO $$
BEGIN
  IF to_regprocedure('public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)') IS NULL
     OR to_regprocedure('public.instant_vin_settle_claim(bigint,text,integer,integer,bigint)') IS NULL
     OR to_regprocedure('public.instant_vin_authorize_pull(uuid,text,text)') IS NULL
     OR to_regclass('public.instant_vin_tenant_authorization') IS NULL
     OR to_regclass('public.instant_vin_store_authorization') IS NULL
     OR to_regclass('public.instant_vin_pull_approvals') IS NULL THEN
    RAISE EXCEPTION 'instant_vin_followup needs instant_vin_decode_claims.sql applied first';
  END IF;
  IF to_regprocedure('public.instant_vin_admin_set_rooftop(uuid,jsonb)') IS NULL
     OR to_regprocedure('public.instant_vin_admin_set_store(uuid,uuid,boolean,integer,integer,boolean,text)') IS NULL
     OR to_regprocedure('public.instant_vin_admin_audit(text,text,text,text,uuid,jsonb)') IS NULL
     OR to_regclass('public.instant_vin_admin_write_marks') IS NULL THEN
    RAISE EXCEPTION 'instant_vin_followup needs 20261223090100_instant_vin_admin_controls.sql applied first';
  END IF;
  IF to_regprocedure('public.dealer_profiles_instant_vin_guard()') IS NULL
     OR to_regprocedure('public.instant_vin_settings_sanctioned()') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger tg
                     WHERE tg.tgrelid = 'public.dealer_profiles'::regclass AND tg.tgname = 'dealer_profiles_00_instant_vin_guard')
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                     WHERE p.oid = to_regprocedure('public.merge_dealer_settings(uuid,jsonb)') AND position('v_platform_keys' IN p.prosrc) > 0) THEN
    RAISE EXCEPTION 'instant_vin_followup needs 20261223090200_instant_vin_settings_guard.sql applied first';
  END IF;
END $$;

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
  RAISE WARNING 'instant_vin_settings_change_refused: settings.instant_vin of tenant % kept as it was', NEW.tenant_id
    USING DETAIL = 'change it through instant_vin_admin_set_rooftop, instant_vin_admin_set_store or as a platform admin';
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
    BEGIN
      UPDATE public.instant_vin_pull_approvals ap SET consumed_at = NULL, consumed_claim_id = NULL
       WHERE ap.consumed_claim_id = p_claim_id AND ap.revoked_at IS NULL AND ap.expires_at > now()
         AND NOT EXISTS (SELECT 1 FROM public.instant_vin_pull_approvals o
                          WHERE o.tenant_id = ap.tenant_id AND o.vin = ap.vin AND o.consumed_at IS NULL AND o.revoked_at IS NULL);
    EXCEPTION WHEN unique_violation THEN
      -- An approval granted for this VIN while this ran is the newer one: it
      -- stands, this one stays spent, and the settlement is kept.
      NULL;
    END;
  END IF;
  RETURN v_rows = 1;
END $$;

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

  -- The profile row before the audit rows: the order every other writer of
  -- dealer_profiles takes the two in (admin_doc_fee_change_apply, the settings
  -- guard, the Super Admin functions), so a save cannot deadlock with them.
  PERFORM 1 FROM public.dealer_profiles dp WHERE dp.tenant_id = _tenant_id FOR UPDATE;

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

-- Once claims exist the edge must never buy through v1: it has none of the
-- ledger's tenant, store, AutoFilm, daily or approval checks.
REVOKE EXECUTE ON FUNCTION public.instant_vin_authorize_pull(uuid, text, text) FROM service_role;

-- Activation is written by the Super Admin functions only.
REVOKE INSERT, UPDATE ON public.instant_vin_tenant_authorization, public.instant_vin_store_authorization FROM service_role;

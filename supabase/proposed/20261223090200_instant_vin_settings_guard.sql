-- PROPOSED, not applied. Instant VIN settings guard and 0093 grant hardening.
--
-- 1. merge_dealer_settings: dealer_profiles.settings.instant_vin (rooftop
--    activation, automatic miss and the AutoFilm sister-app binding) becomes a
--    platform-admin key. Before this, any owner, admin, general_manager, gsm or
--    manager of a rooftop could switch Instant VIN on for that rooftop and bind
--    AutoFilm to it, because instant_vin fell in the "everything else" class.
--    The body is the production definition read on 2026-12-23
--    (md5 of pg_get_functiondef d10f008ed8da583f91d4d2b519e7b708) with only
--    those additions.
-- 2. A BEFORE trigger on dealer_profiles keeps settings.instant_vin as it was
--    when anyone but a platform admin, instant_vin_admin_set_rooftop or
--    instant_vin_admin_set_store (the per-store list, settings.instant_vin
--    .stores) writes a different value. It closes the paths around merge_dealer_settings:
--    whole-settings read-modify-write writers (google-reviews, lead-alert) that
--    would restore a stale binding, and any other SECURITY DEFINER or service
--    role writer. Each value kept is recorded as instant_vin_settings_change_refused.
-- 3. An AFTER trigger writes an audit_log row for every instant_vin change by
--    any writer (instant_vin_settings_changed): platform admins through the
--    table, admin_set_tenant_features, merge_dealer_settings. The Super Admin
--    RPCs write their own row with the ledger beside the settings, so they are
--    not counted twice.
-- 4. instant_vin_pulls becomes read-only for service_role and sandbox_exec:
--    the SECURITY DEFINER pull and claim functions own every write, so a leaked
--    service key cannot forge or erase spend. instant_vin_authorization keeps
--    SELECT, INSERT and UPDATE for service_role (audited by the claim ledger's
--    trigger) and loses DELETE, TRUNCATE, REFERENCES, TRIGGER and, on
--    PostgreSQL 17 and later, MAINTAIN. sandbox_exec keeps SELECT only. anon,
--    authenticated and service_role lose the pulls sequence.
-- 5. Deleting a tenant no longer erases its pulls (ON DELETE RESTRICT), so the
--    month's spend cannot be freed by removing a rooftop.
--
-- Works on 0093 alone, and after instant_vin_decode_claims.sql and
-- 20261223090100 (the order the proposals are written for). Rollback:
-- 20261223090200_instant_vin_settings_guard.rollback.sql restores production
-- exactly, including both function fingerprints.

BEGIN;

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

REVOKE ALL ON FUNCTION public.merge_dealer_settings(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_dealer_settings(uuid, jsonb) TO authenticated, service_role;

-- True only inside instant_vin_admin_set_rooftop or instant_vin_admin_set_store:
-- the session setting the function sets and the write mark only the function
-- owner can insert, naming the same function, for this transaction.
CREATE OR REPLACE FUNCTION public.instant_vin_settings_sanctioned() RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_rpc text := current_setting('instant_vin.admin_rpc', true);
BEGIN
  IF v_rpc IS NULL OR v_rpc NOT IN ('instant_vin_admin_set_rooftop', 'instant_vin_admin_set_store')
     OR to_regclass('public.instant_vin_admin_write_marks') IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.instant_vin_admin_write_marks m
                  WHERE m.txid = txid_current() AND m.rpc = v_rpc);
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

CREATE OR REPLACE FUNCTION public.dealer_profiles_instant_vin_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_new jsonb;
  v_old jsonb;
  v_uid uuid;
BEGIN
  IF jsonb_typeof(NEW.settings) = 'object' THEN v_new := NEW.settings -> 'instant_vin'; END IF;
  IF TG_OP = 'UPDATE' AND jsonb_typeof(OLD.settings) = 'object' THEN v_old := OLD.settings -> 'instant_vin'; END IF;
  IF v_new IS NOT DISTINCT FROM v_old THEN RETURN NULL; END IF;
  -- instant_vin_admin_set_rooftop and instant_vin_admin_set_store write one row with the ledger beside the settings.
  IF public.instant_vin_settings_sanctioned() THEN RETURN NULL; END IF;
  v_uid := (SELECT auth.uid());
  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES ('instant_vin_settings_changed', 'tenant', NEW.tenant_id::text, NEW.tenant_id::text,
          (SELECT u.id FROM auth.users u WHERE u.id = v_uid),
          jsonb_build_object('before', v_old, 'after', v_new, 'op', TG_OP,
                             'platform_admin', COALESCE(public.has_role(v_uid, 'admin'::public.app_role), false),
                             'db_role', COALESCE(NULLIF(current_setting('role', true), 'none'), session_user::text)));
  RETURN NULL;
END $$;

-- Named to run before the other BEFORE triggers (they run in name order), so
-- dealer_profiles_bump_policy_version sees the settings that will be stored.
DROP TRIGGER IF EXISTS dealer_profiles_00_instant_vin_guard ON public.dealer_profiles;
CREATE TRIGGER dealer_profiles_00_instant_vin_guard BEFORE INSERT OR UPDATE OF settings ON public.dealer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.dealer_profiles_instant_vin_guard();
DROP TRIGGER IF EXISTS dealer_profiles_instant_vin_audit ON public.dealer_profiles;
CREATE TRIGGER dealer_profiles_instant_vin_audit AFTER INSERT OR UPDATE OF settings ON public.dealer_profiles
  FOR EACH ROW EXECUTE FUNCTION public.dealer_profiles_instant_vin_audit();
REVOKE ALL ON FUNCTION public.instant_vin_settings_sanctioned() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.dealer_profiles_instant_vin_guard() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.dealer_profiles_instant_vin_audit() FROM PUBLIC, anon, authenticated, service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.instant_vin_pulls FROM service_role;
REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.instant_vin_authorization FROM service_role;
REVOKE ALL ON SEQUENCE public.instant_vin_pulls_id_seq FROM anon, authenticated, service_role;
DO $$
BEGIN
  IF current_setting('server_version_num')::integer >= 170000 THEN
    EXECUTE 'REVOKE MAINTAIN ON public.instant_vin_pulls, public.instant_vin_authorization FROM service_role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.instant_vin_settings_sanctioned(), public.dealer_profiles_instant_vin_guard(),
      public.dealer_profiles_instant_vin_audit() FROM sandbox_exec';
    -- Lovable reads these through sandbox_exec; it never writes them.
    EXECUTE 'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.instant_vin_pulls, public.instant_vin_authorization FROM sandbox_exec';
    EXECUTE 'GRANT SELECT ON public.instant_vin_pulls, public.instant_vin_authorization TO sandbox_exec';
    IF current_setting('server_version_num')::integer >= 170000 THEN
      EXECUTE 'REVOKE MAINTAIN ON public.instant_vin_pulls, public.instant_vin_authorization FROM sandbox_exec';
    END IF;
  END IF;
END $$;

DO $$
DECLARE v_name text;
BEGIN
  FOR v_name IN SELECT conname FROM pg_constraint
                 WHERE conrelid = 'public.instant_vin_pulls'::regclass AND contype = 'f' AND confrelid = 'public.tenants'::regclass LOOP
    EXECUTE format('ALTER TABLE public.instant_vin_pulls DROP CONSTRAINT %I', v_name);
  END LOOP;
  ALTER TABLE public.instant_vin_pulls
    ADD CONSTRAINT instant_vin_pulls_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.tenants(id) ON DELETE RESTRICT;
END $$;

COMMIT;

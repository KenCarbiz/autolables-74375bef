-- 1. Get-Ready may add an addendum line only for the caller's own dealership.
CREATE OR REPLACE FUNCTION public.getready_upsert_addendum_line(p_tenant_id uuid, p_vin text, p_product_id text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_vin text := upper(trim(p_vin));
  v_on boolean; v_add_id uuid; v_snapshot jsonb; v_prod jsonb; v_line jsonb; v_exists boolean;
BEGIN
  IF p_tenant_id IS NULL OR v_vin = '' OR coalesce(p_product_id, '') = '' THEN RETURN NULL; END IF;

  IF v_uid IS NULL THEN
    IF COALESCE((SELECT auth.role()), '') NOT IN ('service_role', '') THEN
      RAISE EXCEPTION 'not authorized for tenant %', p_tenant_id USING ERRCODE = '42501';
    END IF;
  ELSIF NOT (
    public.has_role(v_uid, 'admin'::public.app_role)
    OR EXISTS (
      SELECT 1 FROM public.tenant_members tm
      WHERE tm.tenant_id = p_tenant_id AND tm.user_id = v_uid AND tm.accepted_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'not authorized for tenant %', p_tenant_id USING ERRCODE = '42501';
  END IF;

  SELECT (settings ->> 'getready_drives_addendum')::boolean INTO v_on
    FROM public.dealer_profiles WHERE tenant_id = p_tenant_id;
  IF v_on IS NOT TRUE THEN RETURN NULL; END IF;

  SELECT to_jsonb(p) INTO v_prod FROM public.products p
    WHERE (p.tenant_id = p_tenant_id OR p.tenant_id IS NULL) AND p.id::text = p_product_id LIMIT 1;
  IF v_prod IS NULL THEN RETURN NULL; END IF;
  v_line := v_prod || jsonb_build_object(
    'badge_type', 'installed', 'install_pending', true,
    'installed_source', 'getready', 'price_in_advertised', false
  );

  SELECT id, products_snapshot INTO v_add_id, v_snapshot
    FROM public.addendums
    WHERE tenant_id = p_tenant_id AND vehicle_vin = v_vin
      AND accepted_at IS NULL AND coalesce(status, 'draft') <> 'signed'
    ORDER BY created_at DESC LIMIT 1;

  IF v_add_id IS NULL THEN
    INSERT INTO public.addendums (
      tenant_id, vehicle_vin, addendum_date, products_snapshot, customer_info,
      status, lifecycle_status, price_verified, price_verification_status
    ) VALUES (
      p_tenant_id, v_vin, current_date, jsonb_build_array(v_line), '{}'::jsonb,
      'draft', 'draft', false, 'pending'
    ) RETURNING id INTO v_add_id;
    RETURN v_add_id;
  END IF;

  v_snapshot := coalesce(v_snapshot, '[]'::jsonb);
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(v_snapshot) e WHERE e ->> 'id' = p_product_id) INTO v_exists;
  IF v_exists THEN
    SELECT jsonb_agg(
      CASE WHEN e ->> 'id' = p_product_id
        THEN e || jsonb_build_object('badge_type', 'installed', 'install_pending', true, 'installed_source', 'getready')
        ELSE e END)
      INTO v_snapshot FROM jsonb_array_elements(v_snapshot) e;
  ELSE
    v_snapshot := v_snapshot || jsonb_build_array(v_line);
  END IF;

  UPDATE public.addendums SET products_snapshot = v_snapshot, updated_at = now() WHERE id = v_add_id;
  RETURN v_add_id;
END;
$function$;

-- 2. Franchise brands are derived only for the caller's own dealership.
CREATE OR REPLACE FUNCTION public.derive_oem_franchise_brands(_tenant_id uuid)
 RETURNS TABLE(brand text, new_units bigint, latest_listed_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT public.oem_make_from_ymm(vl.ymm) AS brand,
         count(*) AS new_units,
         max(vl.created_at) AS latest_listed_at
    FROM public.vehicle_listings vl
   WHERE vl.tenant_id = _tenant_id
     AND lower(coalesce(vl.condition, '')) = 'new'
     AND public.oem_make_from_ymm(vl.ymm) <> ''
     AND (
       ((SELECT auth.uid()) IS NULL AND COALESCE((SELECT auth.role()), '') IN ('service_role', ''))
       OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role)
       OR EXISTS (
         SELECT 1 FROM public.tenant_members tm
         WHERE tm.tenant_id = _tenant_id
           AND tm.user_id = (SELECT auth.uid())
           AND tm.accepted_at IS NOT NULL)
     )
   GROUP BY 1
  HAVING count(*) >= public.oem_franchise_min_new_units();
$function$;

-- 3. A repeated fee-change key only ever answers with the same dealership's result.
CREATE OR REPLACE FUNCTION public.admin_doc_fee_change_apply(p_tenant_id uuid, p_enabled boolean, p_amount numeric, p_expected_version bigint, p_idempotency_key text, p_include_archived boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_fee numeric;
  v_current bigint;
  v_prev jsonb;
  v_count integer;
  v_audit_id uuid;
  v_result jsonb;
  v_existing jsonb;
  v_requested jsonb;
BEGIN
  IF NOT (
    public.has_role(v_uid, 'admin'::public.app_role)
    OR public.tenant_role_in(p_tenant_id, ARRAY['owner','admin','general_manager','gsm'])
  ) THEN
    RAISE EXCEPTION 'not authorized for tenant %', p_tenant_id USING ERRCODE = '42501';
  END IF;
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'idempotency key required';
  END IF;
  IF p_amount IS NULL OR p_amount < 0 THEN
    RAISE EXCEPTION 'fee amount must be zero or more';
  END IF;
  IF p_expected_version IS NULL THEN
    RAISE EXCEPTION 'expected policy version required';
  END IF;

  -- A repeated key is the same operation: return what happened, change nothing.
  SELECT result INTO v_existing
  FROM public.admin_policy_applications
  WHERE idempotency_key = p_idempotency_key
    AND tenant_id = p_tenant_id;
  IF v_existing IS NOT NULL THEN
    RETURN v_existing || jsonb_build_object('status', 'duplicate', 'original_status', v_existing->>'status');
  END IF;

  v_fee := CASE WHEN p_enabled THEN round(p_amount, 2) ELSE 0 END;
  v_requested := jsonb_build_object(
    'enabled', p_enabled, 'amount', p_amount, 'include_archived', p_include_archived,
    'expected_version', p_expected_version);

  -- The policy row is the lock. A tenant that never saved settings gets one.
  INSERT INTO public.dealer_profiles (tenant_id, settings, updated_by)
  VALUES (p_tenant_id, '{}'::jsonb, v_uid)
  ON CONFLICT (tenant_id) DO NOTHING;

  SELECT policy_version, coalesce(settings, '{}'::jsonb)
    INTO v_current, v_prev
  FROM public.dealer_profiles
  WHERE tenant_id = p_tenant_id
  FOR UPDATE;

  -- Under the lock the ledger is authoritative: a same-key call that finished
  -- while this one waited is answered as a duplicate, not as a conflict.
  SELECT result INTO v_existing
  FROM public.admin_policy_applications
  WHERE idempotency_key = p_idempotency_key
    AND tenant_id = p_tenant_id;
  IF v_existing IS NOT NULL THEN
    RETURN v_existing || jsonb_build_object('status', 'duplicate', 'original_status', v_existing->>'status');
  END IF;

  IF v_current IS DISTINCT FROM p_expected_version THEN
    RETURN jsonb_build_object('status', 'conflict', 'affected', 0, 'version', v_current, 'audit_id', NULL);
  END IF;

  UPDATE public.dealer_profiles
  SET settings = coalesce(settings, '{}'::jsonb)
                 || jsonb_build_object('doc_fee_enabled', p_enabled, 'doc_fee_amount', p_amount),
      updated_by = v_uid
  WHERE tenant_id = p_tenant_id
  RETURNING policy_version INTO v_current;

  -- Changed rows only. Active stock unless archived is asked for. The
  -- verification stamp and the parse status are not touched: recalculation
  -- is not an observation of the dealer's price.
  UPDATE public.vehicle_listings
  SET doc_fee = v_fee,
      website_sale_price = advertised_price_before_doc + v_fee,
      price_recalculated_at = now()
  WHERE tenant_id = p_tenant_id
    AND advertised_price_before_doc IS NOT NULL
    AND (archived_at IS NULL OR p_include_archived)
    AND (doc_fee IS DISTINCT FROM v_fee
         OR website_sale_price IS DISTINCT FROM advertised_price_before_doc + v_fee);
  GET DIAGNOSTICS v_count = ROW_COUNT;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (
    'doc_fee_policy_applied', 'tenant', p_tenant_id::text, p_tenant_id::text, v_uid,
    jsonb_build_object(
      'prev', jsonb_build_object('doc_fee_enabled', v_prev->'doc_fee_enabled', 'doc_fee_amount', v_prev->'doc_fee_amount'),
      'next', jsonb_build_object('doc_fee_enabled', p_enabled, 'doc_fee_amount', p_amount),
      'fee_applied', v_fee,
      'affected', v_count,
      'include_archived', p_include_archived,
      'expected_version', p_expected_version,
      'version', v_current,
      'idempotency_key', p_idempotency_key))
  RETURNING id INTO v_audit_id;

  v_result := jsonb_build_object('status', 'applied', 'affected', v_count, 'version', v_current, 'audit_id', v_audit_id);

  INSERT INTO public.admin_policy_applications (idempotency_key, tenant_id, policy, requested, result, applied_by)
  VALUES (p_idempotency_key, p_tenant_id, 'doc_fee', v_requested, v_result, v_uid);

  RETURN v_result;
EXCEPTION
  WHEN unique_violation THEN
    -- A concurrent call with the same key finished first; its result stands
    -- and this call's work is rolled back with the exception.
    SELECT result INTO v_existing
    FROM public.admin_policy_applications
    WHERE idempotency_key = p_idempotency_key
      AND tenant_id = p_tenant_id;
    RETURN coalesce(v_existing, jsonb_build_object('status', 'failed', 'affected', 0, 'version', NULL, 'audit_id', NULL))
           || jsonb_build_object('status', 'duplicate');
END;
$function$;

-- 4. The platform owner membership is granted only once the mailbox is proven.
CREATE OR REPLACE FUNCTION public.attach_super_admin_to_house_tenant()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant_id UUID;
BEGIN
  IF NEW.email IS NULL OR lower(NEW.email) NOT IN ('ken@ken.cc') THEN RETURN NEW; END IF;
  IF NEW.email_confirmed_at IS NULL THEN RETURN NEW; END IF;
  -- A password sign-up confirmed automatically proves nothing about who holds
  -- the address: require a confirmation or invitation email, or an identity
  -- provider that vouches for it.
  IF COALESCE(NEW.raw_app_meta_data ->> 'provider', 'email') = 'email'
     AND NEW.confirmation_sent_at IS NULL
     AND NEW.invited_at IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT id INTO v_tenant_id FROM public.tenants WHERE slug = 'autolabels';
  IF v_tenant_id IS NOT NULL THEN
    INSERT INTO public.tenant_members (
      tenant_id, user_id, role, accepted_at, invited_by
    ) VALUES (v_tenant_id, NEW.id, 'owner', now(), NEW.id)
    ON CONFLICT (tenant_id, user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS attach_super_admin_to_house_tenant ON auth.users;
CREATE TRIGGER attach_super_admin_to_house_tenant
  AFTER INSERT OR UPDATE OF email_confirmed_at ON auth.users
  FOR EACH ROW WHEN (NEW.email_confirmed_at IS NOT NULL)
  EXECUTE FUNCTION public.attach_super_admin_to_house_tenant();

-- 5. Brochure cover images are served by the backend only; no signed-in
--    browser session reads the bucket directly.
DROP POLICY IF EXISTS "oem-covers authenticated read" ON storage.objects;

-- 6. Every customer signing records whether a staff session captured it.
CREATE OR REPLACE FUNCTION public.record_customer_signing(_signing_token text, _signer_type text, _signer_name text, _signer_email text, _signer_phone text, _signature_data text, _signature_type text, _ip_address text, _user_agent text, _signing_location jsonb, _content_hash text, _esign_consent jsonb, _canonical_payload jsonb, _acknowledgments jsonb, _delivery_mileage integer, _price_overrides jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_addendum public.addendums%ROWTYPE;
  v_deal public.deal_signing_tokens%ROWTYPE;
  v_tenant_id UUID;
  v_vin TEXT;
  v_id UUID;
  v_staff uuid := (SELECT auth.uid());
BEGIN
  IF _signer_type NOT IN ('customer','cobuyer') THEN
    RAISE EXCEPTION 'only customer/cobuyer signings accepted via this RPC';
  END IF;
  IF NULLIF(btrim(_signature_data), '') IS NULL THEN
    RAISE EXCEPTION 'signature data is required' USING ERRCODE = 'check_violation';
  END IF;
  IF _signer_type = 'customer'
     AND (NULLIF(btrim(_content_hash), '') IS NULL
          OR _esign_consent IS NULL
          OR jsonb_typeof(_esign_consent) <> 'object') THEN
    RAISE EXCEPTION 'customer consent and content evidence are required' USING ERRCODE = 'check_violation';
  END IF;

  SELECT * INTO v_addendum FROM public.addendums
   WHERE signing_token::text = _signing_token AND status <> 'signed'
   LIMIT 1;

  IF FOUND THEN
    IF COALESCE(v_addendum.price_verified, false) IS NOT TRUE
       AND public.tenant_price_verification_on(v_addendum.tenant_id) THEN
      RAISE EXCEPTION 'price not verified: addendum % cannot be signed (status=%)',
        v_addendum.id, COALESCE(v_addendum.price_verification_status, 'pending')
        USING ERRCODE = 'check_violation';
    END IF;

    v_tenant_id := v_addendum.tenant_id;
    v_vin := v_addendum.vehicle_vin;
    IF public.get_ready_blocks_finalize(v_tenant_id, v_vin) THEN
      RAISE EXCEPTION 'safety_inspection_required: vehicle % cannot be signed until its CT K-208 safety inspection is completed', v_vin
        USING ERRCODE = 'check_violation';
    END IF;

    PERFORM set_config('app.addendum_customer_signing', 'on', true);
    UPDATE public.addendums SET
      status = CASE WHEN _signer_type = 'customer' THEN 'signed' ELSE status END,
      customer_name = COALESCE(_signer_name, customer_name),
      customer_signature_data = CASE WHEN _signer_type = 'customer' THEN _signature_data ELSE customer_signature_data END,
      customer_signature_type = CASE WHEN _signer_type = 'customer' THEN _signature_type ELSE customer_signature_type END,
      customer_signed_at = CASE WHEN _signer_type = 'customer' THEN now() ELSE customer_signed_at END,
      content_hash = _content_hash,
      esign_consent = _esign_consent,
      user_agent = _user_agent,
      customer_ip = _ip_address,
      signing_location = _signing_location
    WHERE id = v_addendum.id;

    INSERT INTO public.addendum_signings (
      tenant_id, addendum_id, vin, signer_type,
      signer_name, signer_email, signer_phone,
      signature_data, signature_type,
      ip_address, user_agent, signing_location,
      content_hash, esign_consent, canonical_payload, acknowledgments,
      delivery_mileage, price_overrides
    ) VALUES (
      v_tenant_id, v_addendum.id, v_vin, _signer_type,
      _signer_name, _signer_email, _signer_phone,
      _signature_data, _signature_type,
      _ip_address, _user_agent, _signing_location,
      _content_hash, _esign_consent, _canonical_payload, COALESCE(_acknowledgments, '{}'::jsonb),
      _delivery_mileage, _price_overrides
    ) RETURNING id INTO v_id;

    INSERT INTO public.audit_log (
      action, entity_type, entity_id, store_id, content_hash,
      ip_address, user_agent, user_id, details
    ) VALUES (
      'addendum_signed', 'addendum', v_addendum.id::text, v_tenant_id::text, _content_hash,
      _ip_address, _user_agent, v_staff,
      jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin,
        'capture_channel', CASE WHEN v_staff IS NULL THEN 'customer_link' ELSE 'staff_session' END,
        'captured_by_user_id', v_staff)
    );

    RETURN v_id;
  END IF;

  SELECT * INTO v_deal FROM public.deal_signing_tokens
    WHERE token = _signing_token AND status = 'pending' AND expires_at > now()
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid or expired signing token';
  END IF;

  v_tenant_id := v_deal.tenant_id;
  v_vin := (v_deal.vehicle_payload->>'vin');

  IF public.get_ready_blocks_finalize(v_tenant_id, v_vin) THEN
    RAISE EXCEPTION 'safety_inspection_required: vehicle % cannot be signed until its CT K-208 safety inspection is completed', v_vin
      USING ERRCODE = 'check_violation';
  END IF;

  UPDATE public.deal_signing_tokens SET
    status = 'signed',
    signed_payload = _canonical_payload,
    content_hash = _content_hash,
    customer_ip = _ip_address,
    user_agent = _user_agent,
    esign_consent = _esign_consent,
    signed_at = now(),
    updated_at = now()
  WHERE id = v_deal.id;

  INSERT INTO public.addendum_signings (
    tenant_id, deal_token_id, vin, signer_type,
    signer_name, signer_email, signer_phone,
    signature_data, signature_type,
    ip_address, user_agent, signing_location,
    content_hash, esign_consent, canonical_payload, acknowledgments,
    delivery_mileage, price_overrides
  ) VALUES (
    v_tenant_id, v_deal.id, v_vin, _signer_type,
    _signer_name, _signer_email, _signer_phone,
    _signature_data, _signature_type,
    _ip_address, _user_agent, _signing_location,
    _content_hash, _esign_consent, _canonical_payload, COALESCE(_acknowledgments, '{}'::jsonb),
    _delivery_mileage, _price_overrides
  ) RETURNING id INTO v_id;

  INSERT INTO public.audit_log (
    action, entity_type, entity_id, store_id, content_hash,
    ip_address, user_agent, user_id, details
  ) VALUES (
    'deal_signed', 'deal_signing_token', v_deal.id::text, v_tenant_id::text, _content_hash,
    _ip_address, _user_agent, v_staff,
    jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin,
      'capture_channel', CASE WHEN v_staff IS NULL THEN 'customer_link' ELSE 'staff_session' END,
      'captured_by_user_id', v_staff)
  );

  RETURN v_id;
END;
$function$;
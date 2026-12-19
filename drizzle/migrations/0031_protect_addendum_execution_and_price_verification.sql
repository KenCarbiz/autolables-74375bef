CREATE OR REPLACE FUNCTION public.enforce_price_verified_before_sign()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public'
AS $function$
DECLARE
  v_signing_authorized boolean := current_setting('app.addendum_customer_signing', true) = 'on';
  v_price_authorized boolean := current_setting('app.addendum_price_verification', true) = 'on';
  v_execution_changed boolean;
  v_price_changed boolean;
BEGIN
  v_execution_changed := NEW.status = 'signed'
    OR NEW.customer_signed_at IS NOT NULL
    OR NEW.signed_at IS NOT NULL;

  IF TG_OP = 'UPDATE' THEN
    v_execution_changed := v_execution_changed AND (
      NEW.status IS DISTINCT FROM OLD.status
      OR NEW.customer_signed_at IS DISTINCT FROM OLD.customer_signed_at
      OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
      OR NEW.customer_signature_data IS DISTINCT FROM OLD.customer_signature_data
      OR NEW.content_hash IS DISTINCT FROM OLD.content_hash
      OR NEW.esign_consent IS DISTINCT FROM OLD.esign_consent
    );
    v_price_changed := NEW.price_verified IS DISTINCT FROM OLD.price_verified
      OR NEW.price_verified_at IS DISTINCT FROM OLD.price_verified_at
      OR NEW.price_verification_status IS DISTINCT FROM OLD.price_verification_status
      OR NEW.price_verification_method IS DISTINCT FROM OLD.price_verification_method
      OR NEW.price_verification_delta IS DISTINCT FROM OLD.price_verification_delta;
  ELSE
    v_price_changed := COALESCE(NEW.price_verified, false)
      OR NEW.price_verified_at IS NOT NULL
      OR COALESCE(NEW.price_verification_status, 'pending') <> 'pending'
      OR NEW.price_verification_method IS NOT NULL
      OR NEW.price_verification_delta IS NOT NULL;
  END IF;

  IF v_price_changed AND NOT v_price_authorized THEN
    RAISE EXCEPTION 'price verification must be recorded by the server'
      USING ERRCODE = 'check_violation';
  END IF;

  IF v_execution_changed AND NOT v_signing_authorized THEN
    RAISE EXCEPTION 'customer signing must be recorded through the signing service'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.status = 'signed'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'signed') THEN
    IF NULLIF(btrim(NEW.customer_signature_data), '') IS NULL
       OR NEW.customer_signed_at IS NULL
       OR NULLIF(btrim(NEW.content_hash), '') IS NULL
       OR NEW.esign_consent IS NULL
       OR jsonb_typeof(NEW.esign_consent) <> 'object' THEN
      RAISE EXCEPTION 'customer signature and consent evidence are required'
        USING ERRCODE = 'check_violation';
    END IF;

    IF public.tenant_price_verification_on(NEW.tenant_id)
       AND (
         COALESCE(NEW.price_verified, false) IS NOT TRUE
         OR NEW.price_verification_status IS DISTINCT FROM 'verified'
         OR NEW.price_verified_at IS NULL
         OR NEW.price_verification_method IS NULL
       ) THEN
      RAISE EXCEPTION 'price not verified: addendum cannot be signed (status=%)',
        COALESCE(NEW.price_verification_status, 'pending')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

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
      ip_address, user_agent, details
    ) VALUES (
      'addendum_signed', 'addendum', v_addendum.id::text, v_tenant_id::text, _content_hash,
      _ip_address, _user_agent,
      jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin)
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
    ip_address, user_agent, details
  ) VALUES (
    'deal_signed', 'deal_signing_token', v_deal.id::text, v_tenant_id::text, _content_hash,
    _ip_address, _user_agent,
    jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin)
  );

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_customer_signing(text, text, text, text, text, text, text, text, text, jsonb, text, jsonb, jsonb, jsonb, integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_customer_signing(text, text, text, text, text, text, text, text, text, jsonb, text, jsonb, jsonb, jsonb, integer, jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.verify_addendum_price(_addendum_id uuid, _tolerance numeric DEFAULT 50)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_addendum public.addendums%ROWTYPE;
  v_vin text;
  v_adv numeric;
  v_expected numeric;
  v_status text;
  v_method text;
  v_max_observation_age constant interval := interval '7 days';
BEGIN
  SELECT * INTO v_addendum FROM public.addendums WHERE id = _addendum_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'addendum % not found', _addendum_id;
  END IF;

  v_expected := v_addendum.expected_total;
  v_vin := upper(coalesce(v_addendum.vehicle_vin, ''));

  SELECT ap.advertised_price INTO v_adv
    FROM public.advertised_prices ap
   WHERE ap.tenant_id = v_addendum.tenant_id
     AND upper(ap.vin) = v_vin
     AND ap.source_channel = 'website'
     AND ap.captured_method = 'dealer_vdp_observation'
     AND ap.captured_at >= now() - v_max_observation_age
     AND NOT EXISTS (
           SELECT 1
             FROM public.advertised_price_crawl_attempts t
            WHERE t.tenant_id = v_addendum.tenant_id
              AND upper(t.vin) = v_vin
              AND t.outcome = 'price_rejected'
              AND t.last_attempt_at > ap.captured_at)
   ORDER BY ap.captured_at DESC
   LIMIT 1;
  IF v_adv IS NOT NULL THEN
    v_method := 'scrape_auto';
  END IF;

  IF v_adv IS NULL THEN
    SELECT ap.advertised_price INTO v_adv
      FROM public.advertised_prices ap
     WHERE ap.tenant_id = v_addendum.tenant_id
       AND upper(ap.vin) = v_vin
       AND ap.captured_method = 'manual_dealer_confirmation'
       AND ap.captured_at >= now() - v_max_observation_age
     ORDER BY ap.captured_at DESC
     LIMIT 1;
    IF v_adv IS NOT NULL THEN
      v_method := 'manual_confirmation';
    END IF;
  END IF;

  IF v_adv IS NULL THEN
    SELECT ap.advertised_price INTO v_adv
      FROM public.advertised_prices ap
     WHERE ap.tenant_id = v_addendum.tenant_id
       AND upper(ap.vin) = v_vin
       AND ap.captured_method = 'marketcheck_syndication'
     ORDER BY ap.captured_at DESC
     LIMIT 1;
    IF v_adv IS NOT NULL THEN
      v_method := 'feed_price';
    END IF;
  END IF;

  IF v_expected IS NULL OR v_adv IS NULL THEN
    v_status := 'pending';
  ELSIF abs(v_expected - v_adv) <= _tolerance THEN
    v_status := 'verified';
  ELSE
    v_status := 'mismatch';
  END IF;

  PERFORM set_config('app.addendum_price_verification', 'on', true);
  UPDATE public.addendums SET
    price_verification_status = v_status,
    price_verified = (v_status = 'verified'),
    price_verified_at = CASE WHEN v_status = 'verified' THEN now() ELSE price_verified_at END,
    price_verification_method = coalesce(v_method, 'scrape_pending'),
    scraped_advertised_price = v_adv,
    price_verification_delta = CASE WHEN v_adv IS NULL OR v_expected IS NULL THEN NULL ELSE v_expected - v_adv END
  WHERE id = _addendum_id;

  RETURN v_status;
END;
$function$;

CREATE OR REPLACE FUNCTION public.override_addendum_price(_addendum_id uuid, _reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_tenant uuid;
  v_uid uuid := (SELECT auth.uid());
BEGIN
  SELECT tenant_id INTO v_tenant FROM public.addendums WHERE id = _addendum_id FOR UPDATE;
  IF v_tenant IS NULL THEN
    RAISE EXCEPTION 'addendum not found';
  END IF;
  IF NOT public.has_role(v_uid, 'admin'::public.app_role)
     AND NOT public.tenant_role_in(v_tenant, ARRAY['owner','admin','general_manager','gsm','manager','sales_manager','used_car_manager']) THEN
    RAISE EXCEPTION 'not authorized: manager price override required';
  END IF;
  IF _reason IS NULL OR char_length(btrim(_reason)) < 3 OR char_length(_reason) > 500 THEN
    RAISE EXCEPTION 'a price override reason between 3 and 500 characters is required';
  END IF;

  PERFORM set_config('app.addendum_price_verification', 'on', true);
  UPDATE public.addendums SET
    price_verified = true,
    price_verification_status = 'verified',
    price_verification_method = 'manager_override',
    price_verified_at = now(),
    updated_at = now()
  WHERE id = _addendum_id;

  INSERT INTO public.audit_log (action, entity_type, entity_id, store_id, user_id, details)
  VALUES (
    'addendum_price_override', 'addendum', _addendum_id::text, v_tenant::text, v_uid,
    jsonb_build_object('reason', btrim(_reason), 'method', 'manager_override')
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.override_addendum_price(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.override_addendum_price(uuid, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
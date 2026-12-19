-- Keep this branch's two signing paths working under main's addendum
-- execution guard (drizzle 0031-0033) and carry main's staff attribution
-- (drizzle 0035, 8 Dec 2026).
--
-- 0033's enforce_price_verified_before_sign refuses any change that executes
-- an addendum unless the transaction set app.addendum_customer_signing = on,
-- and refuses status 'signed' with a blank customer_signature_data.
-- 20261207110000 (record_customer_signing) never set the flag, and
-- 20261207090000 (fi_record_paper_signing) wrote a NULL signature for paper,
-- so after 0033 both would refuse every customer signing.
--
-- 1. record_customer_signing: 20261207110000's function, plus the flag before
--    the buyer's addendum update, plus 0035's attribution (audit_log.user_id
--    and capture_channel / captured_by_user_id). 0035 redefines the same
--    function without deal versions or per-item consent, so whichever runs
--    last wins: apply this file after 0035 and after 20261207110000.
-- 2. fi_record_paper_signing: 20261207090000's function, plus the flag, and a
--    non-blank customer_signature_data that names the paper scan by its
--    sha256 ('paper:sha256:<hex>') in place of NULL. signature_type stays
--    'paper'; the scan itself is still referenced only by hash and path.
--
-- CREATE OR REPLACE with unchanged signatures keeps existing grants.

CREATE OR REPLACE FUNCTION public.record_customer_signing(_signing_token text, _signer_type text, _signer_name text, _signer_email text, _signer_phone text, _signature_data text, _signature_type text, _ip_address text, _user_agent text, _signing_location jsonb, _content_hash text, _esign_consent jsonb, _canonical_payload jsonb, _acknowledgments jsonb, _delivery_mileage integer, _price_overrides jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_addendum   public.addendums%ROWTYPE;
  v_deal       public.deal_signing_tokens%ROWTYPE;
  v_tenant_id  UUID;
  v_vin        TEXT;
  v_id         UUID;
  v_terms      JSONB;
  v_terms_hash TEXT;
  v_root       UUID;
  v_version    public.deal_versions%ROWTYPE;
  v_selections JSONB;
  v_item       JSONB;
  v_choice     TEXT;
  v_ip         TEXT := public.request_observed_ip();
  v_disclosure TEXT;
  v_staff      UUID := (SELECT auth.uid());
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

  -- A co-buyer signs the same addendum after the buyer, once.
  SELECT * INTO v_addendum FROM public.addendums a
    WHERE a.signing_token::text = _signing_token
      AND (a.status <> 'signed'
           OR (_signer_type = 'cobuyer' AND a.cobuyer_signed_at IS NULL
               AND NOT EXISTS (SELECT 1 FROM public.addendum_signings s
                                WHERE s.addendum_id = a.id AND s.signer_type = 'cobuyer')))
    LIMIT 1
    FOR UPDATE;

  IF FOUND THEN
    IF COALESCE(v_addendum.price_verified, false) IS NOT TRUE
       AND public.tenant_price_verification_on(v_addendum.tenant_id) THEN
      RAISE EXCEPTION 'price not verified: addendum % cannot be signed (status=%)',
        v_addendum.id, COALESCE(v_addendum.price_verification_status, 'pending')
        USING ERRCODE = 'check_violation';
    END IF;

    v_tenant_id := v_addendum.tenant_id;
    v_vin       := v_addendum.vehicle_vin;

    IF public.get_ready_blocks_finalize(v_tenant_id, v_vin) THEN
      RAISE EXCEPTION 'safety_inspection_required: vehicle % cannot be signed until its CT K-208 safety inspection is completed', v_vin
        USING ERRCODE = 'check_violation';
    END IF;

    -- The customer must be signing the terms on file, not a stale screen.
    IF _canonical_payload IS NULL
       OR (_canonical_payload->'products_snapshot') IS DISTINCT FROM coalesce(v_addendum.products_snapshot, 'null'::jsonb)
       OR public.money_cents(_canonical_payload->'vehicle_price') IS DISTINCT FROM round(v_addendum.vehicle_price * 100)::bigint THEN
      RAISE EXCEPTION 'terms_changed_reconsent_required: addendum % changed after it was presented', v_addendum.id
        USING ERRCODE = 'check_violation';
    END IF;

    v_terms := public.deal_terms_for_addendum(v_addendum, _price_overrides);
    v_terms_hash := public.sha256_hex(v_terms::text);
    v_root := coalesce(public.addendum_lineage_root(v_addendum.id), v_addendum.id);

    -- Every electable item needs an explicit, known choice.
    v_selections := coalesce(_acknowledgments->'optional_selections', _canonical_payload->'optional_selections', '{}'::jsonb);
    IF jsonb_typeof(v_selections) <> 'object' THEN
      RAISE EXCEPTION 'item_election_missing: no selections' USING ERRCODE = 'check_violation';
    END IF;
    FOR v_item IN SELECT x FROM jsonb_array_elements(v_terms->'products') x WHERE (x->>'electable')::boolean LOOP
      v_choice := v_selections->>(v_item->>'id');
      IF v_choice IS NULL OR v_choice NOT IN ('accept','decline') THEN
        RAISE EXCEPTION 'item_election_missing: % needs an accept or decline', v_item->>'name'
          USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_selections) k
                WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_terms->'products') x
                                   WHERE x->>'id' = k AND (x->>'electable')::boolean)) THEN
      RAISE EXCEPTION 'item_election_unknown: a choice was made for an item that is not electable'
        USING ERRCODE = 'check_violation';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('deal_versions:' || v_root::text, 0));
    SELECT * INTO v_version FROM public.deal_versions WHERE lineage_root_id = v_root AND terms_hash = v_terms_hash;
    IF v_version.id IS NULL THEN
      INSERT INTO public.deal_versions (tenant_id, vin, vehicle_instance_id, lineage_root_id, addendum_id,
          version_no, terms, terms_hash, created_by)
      VALUES (v_tenant_id, upper(trim(v_vin)), public.active_vehicle_instance(v_tenant_id, v_vin), v_root, v_addendum.id,
          coalesce((SELECT max(version_no) FROM public.deal_versions WHERE lineage_root_id = v_root), 0) + 1,
          v_terms, v_terms_hash, (SELECT auth.uid()))
      RETURNING * INTO v_version;
    END IF;

    IF _signer_type = 'customer' THEN
      PERFORM set_config('app.addendum_customer_signing', 'on', true);
      UPDATE public.addendums SET
        status = 'signed',
        customer_name = COALESCE(_signer_name, customer_name),
        customer_signature_data = _signature_data,
        customer_signature_type = _signature_type,
        customer_signed_at = now(),
        content_hash = _content_hash,
        esign_consent = _esign_consent,
        user_agent = _user_agent,
        customer_ip = _ip_address,
        signing_location = _signing_location
      WHERE id = v_addendum.id;
    ELSE
      -- The co-buyer's own columns only; the buyer's executed record is
      -- never rewritten by the second signer.
      UPDATE public.addendums SET
        cobuyer_name = COALESCE(_signer_name, cobuyer_name),
        cobuyer_signature_data = _signature_data,
        cobuyer_signature_type = _signature_type,
        cobuyer_signed_at = now()
      WHERE id = v_addendum.id;
    END IF;

    INSERT INTO public.addendum_signings (
      tenant_id, addendum_id, vin, signer_type,
      signer_name, signer_email, signer_phone,
      signature_data, signature_type,
      ip_address, user_agent, signing_location,
      content_hash, esign_consent, canonical_payload, acknowledgments,
      delivery_mileage, price_overrides,
      deal_version_id, server_payload_hash, server_observed_ip
    ) VALUES (
      v_tenant_id, v_addendum.id, v_vin, _signer_type,
      _signer_name, _signer_email, _signer_phone,
      _signature_data, _signature_type,
      _ip_address, _user_agent, _signing_location,
      _content_hash, _esign_consent, _canonical_payload, COALESCE(_acknowledgments, '{}'::jsonb),
      _delivery_mileage, _price_overrides,
      v_version.id, public.sha256_hex(_canonical_payload::text), v_ip
    ) RETURNING id INTO v_id;

    v_disclosure := _canonical_payload #>> '{addon_election,disclosure_version}';
    INSERT INTO public.consent_item_events (tenant_id, vin, deal_version_id, addendum_id, signing_id, signer_type,
        item_id, item_name, item_terms, item_terms_hash, decision, disclosure_version, server_observed_ip)
    SELECT v_tenant_id, upper(trim(v_vin)), v_version.id, v_addendum.id, v_id, _signer_type,
           x->>'id', x->>'name', x, public.sha256_hex(x::text), v_selections->>(x->>'id'), v_disclosure, v_ip
      FROM jsonb_array_elements(v_terms->'products') x
     WHERE (x->>'electable')::boolean;

    INSERT INTO public.audit_log (
      action, entity_type, entity_id, store_id, content_hash,
      ip_address, user_agent, user_id, details
    ) VALUES (
      'addendum_signed', 'addendum', v_addendum.id::text, v_tenant_id::text, _content_hash,
      _ip_address, _user_agent, v_staff,
      jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin,
                         'deal_version_id', v_version.id, 'deal_version_no', v_version.version_no,
                         'terms_hash', v_terms_hash, 'server_observed_ip', v_ip,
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
  v_vin       := (v_deal.vehicle_payload->>'vin');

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

CREATE OR REPLACE FUNCTION public.fi_record_paper_signing(
  p_addendum_id uuid, p_signer_type text, p_signer_name text, p_signed_at timestamptz,
  p_scan_sha256 text, p_scan_path text, p_selections jsonb, p_reason text, p_attestation text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.addendums%ROWTYPE := public._fi_deal_addendum(p_addendum_id);
  v_vin text := upper(trim(a.vehicle_vin));
  v_terms jsonb; v_hash text; v_root uuid; v_version public.deal_versions%ROWTYPE;
  v_sel jsonb := coalesce(p_selections, '{}'::jsonb); v_item jsonb; v_choice text; v_id uuid;
  v_consent jsonb;
BEGIN
  IF p_signer_type NOT IN ('customer', 'cobuyer') THEN RAISE EXCEPTION 'signer_type_invalid'; END IF;
  IF length(trim(coalesce(p_signer_name, ''))) = 0 THEN RAISE EXCEPTION 'signer_name_required'; END IF;
  IF p_signed_at IS NULL OR p_signed_at > now() + interval '5 minutes' OR p_signed_at < now() - interval '30 days' THEN
    RAISE EXCEPTION 'signed_at_invalid';
  END IF;
  IF coalesce(p_scan_sha256, '') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'scan_sha256_invalid'; END IF;
  IF length(trim(coalesce(p_scan_path, ''))) = 0 THEN RAISE EXCEPTION 'scan_path_required'; END IF;
  IF p_reason NOT IN ('customer_chose_paper', 'network_unavailable', 'accessibility', 'other') THEN RAISE EXCEPTION 'reason_invalid'; END IF;
  IF length(trim(coalesce(p_attestation, ''))) < 20 THEN RAISE EXCEPTION 'attestation_required'; END IF;

  PERFORM 1 FROM public.addendums WHERE id = a.id FOR UPDATE;
  IF p_signer_type = 'customer' AND (a.status = 'signed' OR EXISTS (
       SELECT 1 FROM public.addendum_signings s WHERE s.addendum_id = a.id AND s.signer_type = 'customer')) THEN
    RAISE EXCEPTION 'already_signed';
  END IF;
  IF p_signer_type = 'cobuyer' AND (a.cobuyer_signed_at IS NOT NULL OR EXISTS (
       SELECT 1 FROM public.addendum_signings s WHERE s.addendum_id = a.id AND s.signer_type = 'cobuyer')) THEN
    RAISE EXCEPTION 'already_signed';
  END IF;
  IF COALESCE(a.price_verified, false) IS NOT TRUE AND public.tenant_price_verification_on(a.tenant_id) THEN
    RAISE EXCEPTION 'price not verified: addendum % cannot be signed', a.id USING ERRCODE = 'check_violation';
  END IF;
  IF public.get_ready_blocks_finalize(a.tenant_id, v_vin) THEN
    RAISE EXCEPTION 'safety_inspection_required: vehicle % cannot be signed until its CT K-208 safety inspection is completed', v_vin
      USING ERRCODE = 'check_violation';
  END IF;

  v_terms := public.deal_terms_for_addendum(a, NULL);
  v_hash := public.sha256_hex(v_terms::text);
  v_root := coalesce(public.addendum_lineage_root(a.id), a.id);
  IF jsonb_typeof(v_sel) <> 'object' THEN RAISE EXCEPTION 'item_election_missing: no selections' USING ERRCODE = 'check_violation'; END IF;
  FOR v_item IN SELECT x FROM jsonb_array_elements(v_terms->'products') x WHERE (x->>'electable')::boolean LOOP
    v_choice := v_sel->>(v_item->>'id');
    IF v_choice IS NULL OR v_choice NOT IN ('accept', 'decline') THEN
      RAISE EXCEPTION 'item_election_missing: % needs an accept or decline', v_item->>'name' USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(v_sel) k
              WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_terms->'products') x
                                 WHERE x->>'id' = k AND (x->>'electable')::boolean)) THEN
    RAISE EXCEPTION 'item_election_unknown: a choice was made for an item that is not electable' USING ERRCODE = 'check_violation';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('deal_versions:' || v_root::text, 0));
  SELECT * INTO v_version FROM public.deal_versions WHERE lineage_root_id = v_root AND terms_hash = v_hash;
  IF v_version.id IS NULL THEN
    INSERT INTO public.deal_versions (tenant_id, vin, vehicle_instance_id, lineage_root_id, addendum_id, version_no, terms, terms_hash, created_by)
    VALUES (a.tenant_id, v_vin, public.active_vehicle_instance(a.tenant_id, v_vin), v_root, a.id,
            coalesce((SELECT max(version_no) FROM public.deal_versions WHERE lineage_root_id = v_root), 0) + 1,
            v_terms, v_hash, (SELECT auth.uid()))
    RETURNING * INTO v_version;
  END IF;

  -- Read by the signature-evidence capture trigger in place of its
  -- "Electronic signature consent captured" default.
  v_consent := jsonb_build_object('paper', true, 'text', 'Signed on paper; no electronic signature consent was given');

  IF p_signer_type = 'customer' THEN
    PERFORM set_config('app.addendum_customer_signing', 'on', true);
    UPDATE public.addendums SET status = 'signed', customer_name = trim(p_signer_name),
      customer_signature_data = 'paper:sha256:' || p_scan_sha256, customer_signature_type = 'paper', customer_signed_at = p_signed_at,
      content_hash = p_scan_sha256, esign_consent = v_consent
     WHERE id = a.id;
  ELSE
    UPDATE public.addendums SET cobuyer_name = trim(p_signer_name), cobuyer_signature_data = NULL,
      cobuyer_signature_type = 'paper', cobuyer_signed_at = p_signed_at
     WHERE id = a.id;
  END IF;

  INSERT INTO public.addendum_signings (tenant_id, addendum_id, vin, signer_type, signer_name, signature_data, signature_type,
      content_hash, esign_consent, canonical_payload, acknowledgments, signed_at, deal_version_id, server_payload_hash)
  VALUES (a.tenant_id, a.id, a.vehicle_vin, p_signer_type, trim(p_signer_name), NULL, 'paper',
      p_scan_sha256, v_consent, v_terms, jsonb_build_object('optional_selections', v_sel, 'paper', true),
      p_signed_at, v_version.id, public.sha256_hex(v_terms::text))
  RETURNING id INTO v_id;

  INSERT INTO public.consent_item_events (tenant_id, vin, deal_version_id, addendum_id, signing_id, signer_type,
      item_id, item_name, item_terms, item_terms_hash, decision, disclosure_version)
  SELECT a.tenant_id, v_vin, v_version.id, a.id, v_id, p_signer_type,
         x->>'id', x->>'name', x, public.sha256_hex(x::text), v_sel->>(x->>'id'), 'paper'
    FROM jsonb_array_elements(v_terms->'products') x
   WHERE (x->>'electable')::boolean;

  PERFORM public._fi_insert_record(a, 'paper_signing', p_signer_type, jsonb_build_object(
    'signing_id', v_id, 'deal_version_id', v_version.id, 'signed_at', p_signed_at,
    'scan_sha256', p_scan_sha256, 'scan_path', trim(p_scan_path), 'reason', p_reason,
    'attestation', trim(p_attestation), 'selections', v_sel));
  RETURN v_id;
END $$;

NOTIFY pgrst, 'reload schema';

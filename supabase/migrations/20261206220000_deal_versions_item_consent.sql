-- Deal versions and per-item consent (AutoLabels handoff V2, A3).
--
-- Before: the customer's accept/decline choices lived only inside the signed
-- JSON payload the browser built and hashed. The server never checked that
-- the terms the customer saw were the terms on file, that every optional
-- item had an explicit choice, or that a "discount" was not a mark-up.
--
-- After, inside record_customer_signing (addendum path), in one transaction:
--   * the server builds the deal terms from the stored addendum (products,
--     prices in integer cents, validated sales-manager discounts, vehicle
--     price, state, financing input) and hashes them (sha256 of jsonb);
--   * the terms the customer's browser presented must equal the stored
--     terms, otherwise 'terms_changed_reconsent_required' and nothing signs;
--   * price overrides may only lower a known product's price, never a doc fee;
--   * every electable item (optional, or installed above the advertised
--     price) needs an explicit accept or decline; nothing is inferred;
--   * a deal_versions row binds the signing to the exact terms (one lineage
--     per original addendum, following revised_from_id; a changed revision
--     is a new version and needs a fresh signature, the old one is kept);
--   * one consent_item_events row per electable item records the decision
--     with that item's own terms and hash;
--   * the server recomputes a payload hash and records the caller IP as
--     seen by the API gateway, next to the browser-reported values.
-- Both new tables are append-only. deal_reconsent_required lists signed
-- addendums flagged for revision that have no signed successor yet.
--
--   * a co-buyer can sign after the buyer (before, the buyer's signature
--     closed the addendum and the co-buyer's call silently failed), and the
--     co-buyer writes only the cobuyer_* columns.
-- The deal-token path (/deal/:token) is unchanged in this slice.
-- Idempotent. Rollback: re-run 20260629030000's record_customer_signing.

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.deal_versions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  vin                 text NOT NULL,
  vehicle_instance_id uuid,
  lineage_root_id     uuid NOT NULL,
  addendum_id         uuid,
  version_no          integer NOT NULL CHECK (version_no >= 1),
  terms               jsonb NOT NULL,
  terms_hash          text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid,
  UNIQUE (lineage_root_id, version_no),
  UNIQUE (lineage_root_id, terms_hash)
);
CREATE INDEX IF NOT EXISTS idx_deal_versions_tenant_vin ON public.deal_versions (tenant_id, vin, created_at DESC);

CREATE TABLE IF NOT EXISTS public.consent_item_events (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL,
  vin                text NOT NULL,
  deal_version_id    uuid NOT NULL REFERENCES public.deal_versions(id),
  addendum_id        uuid,
  signing_id         uuid,
  signer_type        text NOT NULL CHECK (signer_type IN ('customer','cobuyer')),
  item_id            text NOT NULL,
  item_name          text,
  item_terms         jsonb NOT NULL,
  item_terms_hash    text NOT NULL,
  decision           text NOT NULL CHECK (decision IN ('accept','decline')),
  disclosure_version text,
  server_observed_ip text,
  decided_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_consent_item_events_version ON public.consent_item_events (deal_version_id);
CREATE INDEX IF NOT EXISTS idx_consent_item_events_tenant_vin ON public.consent_item_events (tenant_id, vin, decided_at DESC);

ALTER TABLE public.addendum_signings
  ADD COLUMN IF NOT EXISTS deal_version_id     uuid REFERENCES public.deal_versions(id),
  ADD COLUMN IF NOT EXISTS server_payload_hash text,
  ADD COLUMN IF NOT EXISTS server_observed_ip  text;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deal_versions','consent_item_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_tenant_read', t);
    EXECUTE format($p$CREATE POLICY %I ON public.%I FOR SELECT TO authenticated
      USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members
                            WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL))$p$, t || '_tenant_read', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    -- Hosted projects carry a BYPASSRLS sandbox_exec role with default
    -- INSERT on new tables; evidence must not be writable through it.
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sandbox_exec', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.deal_evidence_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END; $$;
DROP TRIGGER IF EXISTS deal_versions_append_only ON public.deal_versions;
CREATE TRIGGER deal_versions_append_only BEFORE UPDATE OR DELETE ON public.deal_versions
  FOR EACH ROW EXECUTE FUNCTION public.deal_evidence_append_only();
DROP TRIGGER IF EXISTS consent_item_events_append_only ON public.consent_item_events;
CREATE TRIGGER consent_item_events_append_only BEFORE UPDATE OR DELETE ON public.consent_item_events
  FOR EACH ROW EXECUTE FUNCTION public.deal_evidence_append_only();

CREATE OR REPLACE FUNCTION public.money_cents(v jsonb)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN v IS NULL OR jsonb_typeof(v) <> 'number' THEN NULL
              ELSE round((v #>> '{}')::numeric * 100)::bigint END;
$$;

CREATE OR REPLACE FUNCTION public.sha256_hex(t text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(extensions.digest(convert_to(t, 'UTF8'), 'sha256'), 'hex');
$$;

-- A product is electable when the customer must choose it: optional, or an
-- installed item priced above the advertised price. Mirrors MobileSigning.
CREATE OR REPLACE FUNCTION public.deal_item_electable(p jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce(p->>'badge_type', '') = 'optional'
      OR (coalesce(p->>'badge_type', '') = 'installed' AND (p->'price_in_advertised') = 'false'::jsonb);
$$;

CREATE OR REPLACE FUNCTION public.deal_item_is_doc_fee(p jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(coalesce(p->>'name', '')) ~ '(doc|conveyance|processing fee|documentation)';
$$;

-- Server-side deal terms. Raises on an invalid price override.
CREATE OR REPLACE FUNCTION public.deal_terms_for_addendum(a public.addendums, p_overrides jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE v_products jsonb := '[]'::jsonb; p jsonb; v_key text; v_over jsonb; v_price bigint; v_eff bigint;
BEGIN
  IF p_overrides IS NOT NULL AND jsonb_typeof(p_overrides) = 'object' THEN
    FOR v_key IN SELECT jsonb_object_keys(p_overrides) LOOP
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(a.products_snapshot, '[]'::jsonb)) x WHERE x->>'id' = v_key) THEN
        RAISE EXCEPTION 'price_override_unknown_item: %', v_key USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
  END IF;
  FOR p IN SELECT x FROM jsonb_array_elements(coalesce(a.products_snapshot, '[]'::jsonb)) x LOOP
    v_price := public.money_cents(p->'price');
    v_over := CASE WHEN jsonb_typeof(p_overrides) = 'object' THEN p_overrides->(p->>'id') END;
    v_eff := v_price;
    IF v_over IS NOT NULL AND v_over <> 'null'::jsonb THEN
      v_eff := public.money_cents(v_over);
      IF v_eff IS NULL OR v_eff < 0 OR v_price IS NULL OR v_eff > v_price THEN
        RAISE EXCEPTION 'price_override_invalid: % may only be lowered', p->>'name' USING ERRCODE = 'check_violation';
      END IF;
      IF v_eff <> v_price AND public.deal_item_is_doc_fee(p) THEN
        RAISE EXCEPTION 'price_override_doc_fee: % cannot be changed at signing', p->>'name' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    v_products := v_products || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'id', p->>'id', 'name', p->>'name', 'badge_type', p->>'badge_type',
      'price_in_advertised', p->'price_in_advertised', 'electable', public.deal_item_electable(p),
      'list_price_cents', v_price, 'price_cents', v_eff,
      'subtitle', p->>'subtitle', 'warranty', p->>'warranty', 'price_label', p->>'price_label',
      'disclosure', p->>'disclosure', 'benefit_justification', p->>'benefit_justification',
      'term', p->'term', 'coverage', p->'coverage', 'exclusions', p->'exclusions',
      'provider', p->'provider', 'contract_version', p->'contract_version', 'contract_url', p->'contract_url')));
  END LOOP;
  RETURN jsonb_strip_nulls(jsonb_build_object(
    'addendum_id', a.id, 'vin', upper(trim(a.vehicle_vin)), 'vehicle_state', a.vehicle_state,
    'vehicle_price_cents', round(a.vehicle_price * 100)::bigint,
    'selling_price_cents', round(a.selling_price * 100)::bigint,
    'financing_input', a.financing_input,
    'products', v_products));
END; $$;

CREATE OR REPLACE FUNCTION public.request_observed_ip()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(trim(split_part(coalesce(
    nullif(current_setting('request.headers', true), '')::jsonb->>'cf-connecting-ip',
    nullif(current_setting('request.headers', true), '')::jsonb->>'x-forwarded-for',
    nullif(current_setting('request.headers', true), '')::jsonb->>'x-real-ip', ''), ',', 1)), '');
$$;

CREATE OR REPLACE FUNCTION public.addendum_lineage_root(p_addendum_id uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH RECURSIVE up AS (
    SELECT id, revised_from_id, 0 AS depth FROM public.addendums WHERE id = p_addendum_id
    UNION ALL
    SELECT a.id, a.revised_from_id, up.depth + 1 FROM public.addendums a JOIN up ON a.id = up.revised_from_id
     WHERE up.depth < 50
  )
  SELECT id FROM up ORDER BY depth DESC LIMIT 1;
$$;

CREATE OR REPLACE VIEW public.deal_reconsent_required WITH (security_invoker = true) AS
  SELECT a.tenant_id, a.vehicle_vin AS vin, a.id AS addendum_id, a.revision_required_at, a.revision_reason
    FROM public.addendums a
   WHERE a.customer_signed_at IS NOT NULL AND a.revision_required_at IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.addendums r
                      WHERE r.revised_from_id = a.id AND r.customer_signed_at IS NOT NULL);
GRANT SELECT ON public.deal_reconsent_required TO authenticated;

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
BEGIN
  IF _signer_type NOT IN ('customer','cobuyer') THEN
    RAISE EXCEPTION 'only customer/cobuyer signings accepted via this RPC';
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
      ip_address, user_agent, details
    ) VALUES (
      'addendum_signed', 'addendum', v_addendum.id::text, v_tenant_id::text, _content_hash,
      _ip_address, _user_agent,
      jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin,
                         'deal_version_id', v_version.id, 'deal_version_no', v_version.version_no,
                         'terms_hash', v_terms_hash, 'server_observed_ip', v_ip)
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
    ip_address, user_agent, details
  ) VALUES (
    'deal_signed', 'deal_signing_token', v_deal.id::text, v_tenant_id::text, _content_hash,
    _ip_address, _user_agent,
    jsonb_build_object('signer_type', _signer_type, 'signing_id', v_id, 'vin', v_vin)
  );

  RETURN v_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.record_customer_signing(text, text, text, text, text, text, text, text, text, jsonb, text, jsonb, jsonb, jsonb, integer, jsonb) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

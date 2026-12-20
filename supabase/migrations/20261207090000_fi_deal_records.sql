-- E6 finance deal records (AutoLabels handoff V2).
--
-- Before: the F&I workbench worked out cash, loan and lease figures in the
-- browser only; nothing recorded whether the customer saw actual lender terms
-- or an illustration, paper signings and customer-copy delivery were not
-- recorded at all, and cancellations or refunds had no place.
--
-- After:
--   * deal_fi_records: one append-only, ledgered evidence table for the deal's
--     finance terms (cash / finance / lease, actual or illustrative, with the
--     server's own payment arithmetic), paper signings, customer-copy
--     deliveries, staff oral-explanation attestations, cancellations and refunds.
--   * Loans use the fixed amortizing formula with a final-payment
--     reconciliation; leases use depreciation plus rent charge, never a loan
--     formula. Integer cents, half-up rounding, the same as src/lib/finance/fiMath.ts.
--   * A paper signing is a real signing: same price, safety and per-item
--     election rules as the electronic path, an addendum_signings row with
--     signature_type 'paper' and the scan's sha256, consent_item_events per item.
--   * Delivery clearance for a signed deal (one with a deal version) is blocked
--     while: no finance terms are recorded; a finance or lease deal still has
--     only illustrative terms; the terms changed after the customer consented;
--     finance or lease terms were first recorded after it; a named co-buyer
--     has not signed; or a signer has no recorded copy.
-- Requires 20261206220000 and 20261206230000. Idempotent. No cron.
-- Rollback: DROP the triggers trg_fi_deal_clearance_gate and
-- trg_fi_deal_records_refresh; the table and its evidence stay.

DO $$
BEGIN
  IF to_regclass('public.evidence_integrity_tables') IS NULL OR to_regclass('public.deal_versions') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206220000 and 20261206230000 first';
  END IF;
END $$;

-- Paper is a signature type, on the signing rows and on the addendum's own
-- buyer and co-buyer columns.
DO $$
DECLARE c record; t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('addendum_signings', 'signature_type'),
                                 ('addendums', 'customer_signature_type'),
                                 ('addendums', 'cobuyer_signature_type')) v(tbl, col) LOOP
    FOR c IN SELECT conname FROM pg_constraint
              WHERE conrelid = format('public.%I', t.tbl)::regclass AND contype = 'c'
                AND pg_get_constraintdef(oid) ~ ('\(\(?' || t.col || ' ')
                AND pg_get_constraintdef(oid) NOT LIKE '%paper%' LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', t.tbl, c.conname);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = format('public.%I', t.tbl)::regclass
                    AND conname = t.tbl || '_' || t.col || '_paper_check') THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I IN (''draw'', ''type'', ''paper''))',
                     t.tbl, t.tbl || '_' || t.col || '_paper_check', t.col);
    END IF;
  END LOOP;
END $$;

CREATE TABLE IF NOT EXISTS public.deal_fi_records (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL,
  addendum_id         uuid NOT NULL REFERENCES public.addendums(id),
  vin                 text NOT NULL,
  vehicle_instance_id uuid,
  kind                text NOT NULL CHECK (kind IN ('finance_terms', 'paper_signing', 'copy_delivery', 'oral_explanation', 'cancellation', 'refund')),
  signer_type         text CHECK (signer_type IS NULL OR signer_type IN ('customer', 'cobuyer')),
  details             jsonb NOT NULL,
  details_hash        text NOT NULL,
  recorded_by         uuid,
  created_at          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_deal_fi_records_addendum ON public.deal_fi_records (addendum_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_fi_records_tenant_vin ON public.deal_fi_records (tenant_id, vin, created_at DESC);

ALTER TABLE public.deal_fi_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_fi_records FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_fi_records FROM authenticated;
GRANT SELECT ON public.deal_fi_records TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_fi_records FROM sandbox_exec;
  END IF;
END $$;
DROP POLICY IF EXISTS "deal_fi_records_tenant_read" ON public.deal_fi_records;
CREATE POLICY "deal_fi_records_tenant_read" ON public.deal_fi_records
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));

INSERT INTO public.evidence_integrity_tables (table_name, vin_column, time_column, guarded, ledgered, purgeable)
VALUES ('deal_fi_records', 'vin', 'created_at', true, true, true)
ON CONFLICT (table_name) DO UPDATE SET vin_column = EXCLUDED.vin_column, time_column = EXCLUDED.time_column,
  guarded = EXCLUDED.guarded, ledgered = EXCLUDED.ledgered, purgeable = EXCLUDED.purgeable;
DROP TRIGGER IF EXISTS trg_evidence_append_only ON public.deal_fi_records;
CREATE TRIGGER trg_evidence_append_only BEFORE UPDATE OR DELETE ON public.deal_fi_records
  FOR EACH ROW EXECUTE FUNCTION public.evidence_append_only_guard();
DROP TRIGGER IF EXISTS trg_evidence_ledger_record ON public.deal_fi_records;
CREATE TRIGGER trg_evidence_ledger_record AFTER INSERT ON public.deal_fi_records
  FOR EACH ROW EXECUTE FUNCTION public.evidence_ledger_record();

-- ── Arithmetic (mirrors src/lib/finance/fiMath.ts) ──────────────────────────

CREATE OR REPLACE FUNCTION public.fi_round_half_up(v numeric)
RETURNS bigint LANGUAGE sql IMMUTABLE AS $$
  SELECT floor(v + 0.5)::bigint;
$$;

CREATE OR REPLACE FUNCTION public.fi_loan_schedule(p_principal bigint, p_apr numeric, p_months integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE r numeric; v_pay bigint; v_bal bigint := p_principal; v_int bigint; v_due bigint; v_total bigint := 0; v_last bigint := 0; m integer;
BEGIN
  IF p_principal IS NULL OR p_principal < 0 THEN RAISE EXCEPTION 'principal_cents_invalid' USING ERRCODE = 'check_violation'; END IF;
  IF p_months IS NULL OR p_months < 1 OR p_months > 120 THEN RAISE EXCEPTION 'term_invalid' USING ERRCODE = 'check_violation'; END IF;
  IF p_apr IS NULL OR p_apr < 0 OR p_apr > 36 THEN RAISE EXCEPTION 'apr_invalid' USING ERRCODE = 'check_violation'; END IF;
  r := p_apr / 1200;
  v_pay := CASE WHEN r = 0 THEN ceil(p_principal::numeric / p_months)::bigint
                ELSE public.fi_round_half_up((p_principal * r) / (1 - power(1 + r, -p_months))) END;
  FOR m IN 1..p_months LOOP
    v_int := public.fi_round_half_up(v_bal * r);
    v_due := CASE WHEN m = p_months THEN v_bal + v_int ELSE least(v_pay, v_bal + v_int) END;
    v_bal := v_bal + v_int - v_due;
    v_total := v_total + v_due;
    v_last := v_due;
  END LOOP;
  RETURN jsonb_build_object('payment_cents', v_pay, 'final_payment_cents', v_last,
    'total_paid_cents', v_total, 'interest_cents', v_total - p_principal);
END $$;

CREATE OR REPLACE FUNCTION public.fi_lease_payment(p_cap bigint, p_residual bigint, p_money_factor numeric, p_months integer)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v_dep bigint; v_rent bigint;
BEGIN
  IF p_cap IS NULL OR p_residual IS NULL OR p_cap < 0 OR p_residual < 0 OR p_residual > p_cap THEN
    RAISE EXCEPTION 'lease_amounts_invalid' USING ERRCODE = 'check_violation';
  END IF;
  IF p_months IS NULL OR p_months < 1 OR p_months > 120 THEN RAISE EXCEPTION 'term_invalid' USING ERRCODE = 'check_violation'; END IF;
  IF p_money_factor IS NULL OR p_money_factor < 0 OR p_money_factor > 0.02 THEN RAISE EXCEPTION 'money_factor_invalid' USING ERRCODE = 'check_violation'; END IF;
  v_dep := public.fi_round_half_up((p_cap - p_residual)::numeric / p_months);
  v_rent := public.fi_round_half_up((p_cap + p_residual) * p_money_factor);
  RETURN jsonb_build_object('depreciation_cents', v_dep, 'rent_charge_cents', v_rent,
    'base_payment_cents', v_dep + v_rent, 'total_base_payments_cents', (v_dep + v_rent) * p_months);
END $$;

-- ── Shared plumbing ─────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public._fi_deal_addendum(p_addendum_id uuid)
RETURNS public.addendums LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_a public.addendums%ROWTYPE;
BEGIN
  SELECT * INTO v_a FROM public.addendums WHERE id = p_addendum_id;
  IF v_a.id IS NULL THEN RAISE EXCEPTION 'addendum_not_found'; END IF;
  IF NOT public._evidence_is_tenant_role(v_a.tenant_id,
       ARRAY['owner','admin','general_manager','gsm','sales_manager','used_car_manager','finance','finance_manager']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF length(trim(coalesce(v_a.vehicle_vin, ''))) = 0 THEN RAISE EXCEPTION 'vin_required'; END IF;
  RETURN v_a;
END $$;
REVOKE ALL ON FUNCTION public._fi_deal_addendum(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._fi_insert_record(a public.addendums, p_kind text, p_signer text, p_details jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_id uuid; v_vin text := upper(trim(a.vehicle_vin));
BEGIN
  INSERT INTO public.deal_fi_records (tenant_id, addendum_id, vin, vehicle_instance_id, kind, signer_type, details, details_hash, recorded_by)
  VALUES (a.tenant_id, a.id, v_vin, public.active_vehicle_instance(a.tenant_id, v_vin), p_kind, p_signer,
          p_details, public.sha256_hex(p_details::text), (SELECT auth.uid()))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public._fi_insert_record(public.addendums, text, text, jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._fi_int(v jsonb, k text, lo bigint, hi bigint)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE x jsonb := v->k; n numeric;
BEGIN
  IF x IS NULL OR jsonb_typeof(x) <> 'number' THEN RAISE EXCEPTION '%_required', k USING ERRCODE = 'check_violation'; END IF;
  n := (x #>> '{}')::numeric;
  IF n <> trunc(n) OR n < lo OR n > hi THEN RAISE EXCEPTION '%_invalid', k USING ERRCODE = 'check_violation'; END IF;
  RETURN n::bigint;
END $$;

CREATE OR REPLACE FUNCTION public._fi_num(v jsonb, k text, lo numeric, hi numeric)
RETURNS numeric LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE x jsonb := v->k; n numeric;
BEGIN
  IF x IS NULL OR jsonb_typeof(x) <> 'number' THEN RAISE EXCEPTION '%_required', k USING ERRCODE = 'check_violation'; END IF;
  n := (x #>> '{}')::numeric;
  IF n < lo OR n > hi THEN RAISE EXCEPTION '%_invalid', k USING ERRCODE = 'check_violation'; END IF;
  RETURN n;
END $$;

-- ── Finance terms ───────────────────────────────────────────────────────────

-- p_terms, integer cents throughout:
--   cash:    {"cash_price_cents"}                                  basis must be actual
--   finance: {"amount_financed_cents","apr_percent","term_months","lender"?}
--   lease:   {"adjusted_cap_cost_cents","residual_cents","money_factor","term_months","lessor"?}
-- Actual terms name the lender or lessor. Illustrative terms state their
-- assumptions (at least 20 characters) and are never treated as an offer.
CREATE OR REPLACE FUNCTION public.fi_record_finance_terms(
  p_addendum_id uuid, p_transaction_type text, p_basis text, p_terms jsonb, p_assumptions text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.addendums%ROWTYPE := public._fi_deal_addendum(p_addendum_id);
  v_terms jsonb := coalesce(p_terms, '{}'::jsonb);
  v_assume text := nullif(trim(coalesce(p_assumptions, '')), '');
  v_party text;
  v_details jsonb;
  v_calc jsonb;
  v_id uuid;
BEGIN
  IF p_transaction_type NOT IN ('cash', 'finance', 'lease') THEN RAISE EXCEPTION 'transaction_type_invalid'; END IF;
  IF p_basis NOT IN ('actual', 'illustrative') THEN RAISE EXCEPTION 'basis_invalid'; END IF;
  IF jsonb_typeof(v_terms) <> 'object' THEN RAISE EXCEPTION 'terms_invalid'; END IF;
  IF p_transaction_type = 'cash' AND p_basis <> 'actual' THEN RAISE EXCEPTION 'cash_terms_are_actual'; END IF;
  IF p_basis = 'illustrative' AND (v_assume IS NULL OR length(v_assume) < 20) THEN RAISE EXCEPTION 'assumptions_required'; END IF;

  IF p_transaction_type = 'cash' THEN
    v_details := jsonb_build_object('cash_price_cents', public._fi_int(v_terms, 'cash_price_cents', 0, 100000000000));
  ELSIF p_transaction_type = 'finance' THEN
    v_party := nullif(trim(coalesce(v_terms->>'lender', '')), '');
    IF p_basis = 'actual' AND v_party IS NULL THEN RAISE EXCEPTION 'lender_required'; END IF;
    v_details := jsonb_build_object(
      'amount_financed_cents', public._fi_int(v_terms, 'amount_financed_cents', 0, 100000000000),
      'apr_percent', public._fi_num(v_terms, 'apr_percent', 0, 36),
      'term_months', public._fi_int(v_terms, 'term_months', 1, 120),
      'lender', v_party);
    v_calc := public.fi_loan_schedule((v_details->>'amount_financed_cents')::bigint,
                (v_details->>'apr_percent')::numeric, (v_details->>'term_months')::integer);
  ELSE
    v_party := nullif(trim(coalesce(v_terms->>'lessor', '')), '');
    IF p_basis = 'actual' AND v_party IS NULL THEN RAISE EXCEPTION 'lessor_required'; END IF;
    v_details := jsonb_build_object(
      'adjusted_cap_cost_cents', public._fi_int(v_terms, 'adjusted_cap_cost_cents', 0, 100000000000),
      'residual_cents', public._fi_int(v_terms, 'residual_cents', 0, 100000000000),
      'money_factor', public._fi_num(v_terms, 'money_factor', 0, 0.02),
      'term_months', public._fi_int(v_terms, 'term_months', 1, 120),
      'lessor', v_party);
    v_calc := public.fi_lease_payment((v_details->>'adjusted_cap_cost_cents')::bigint, (v_details->>'residual_cents')::bigint,
                (v_details->>'money_factor')::numeric, (v_details->>'term_months')::integer);
  END IF;

  v_details := jsonb_strip_nulls(jsonb_build_object(
    'transaction_type', p_transaction_type, 'basis', p_basis, 'terms', jsonb_strip_nulls(v_details),
    'computed', v_calc, 'assumptions', v_assume,
    'method', CASE p_transaction_type WHEN 'finance' THEN 'fixed_amortizing_loan' WHEN 'lease' THEN 'lease_depreciation_plus_rent' ELSE 'cash' END));
  v_id := public._fi_insert_record(a, 'finance_terms', NULL, v_details);
  RETURN jsonb_build_object('id', v_id, 'details', v_details);
END $$;
REVOKE ALL ON FUNCTION public.fi_record_finance_terms(uuid, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_finance_terms(uuid, text, text, jsonb, text) TO authenticated;

-- ── Paper signing ───────────────────────────────────────────────────────────

-- Staff record a wet-ink signing after the customer chose paper (or the
-- network failed). The scan is stored by the caller; only its sha256 and path
-- are recorded. Every electable item needs the customer's written choice.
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
    UPDATE public.addendums SET status = 'signed', customer_name = trim(p_signer_name),
      customer_signature_data = NULL, customer_signature_type = 'paper', customer_signed_at = p_signed_at,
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
REVOKE ALL ON FUNCTION public.fi_record_paper_signing(uuid, text, text, timestamptz, text, text, jsonb, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_paper_signing(uuid, text, text, timestamptz, text, text, jsonb, text, text) TO authenticated;

-- ── Copy delivery, oral explanation, cancellation and refund ────────────────

-- The destination is stored masked only (for example "k***@ken.cc" or "***-0142").
CREATE OR REPLACE FUNCTION public.fi_record_copy_delivery(
  p_addendum_id uuid, p_signer_type text, p_method text, p_document_sha256 text, p_destination_masked text DEFAULT NULL
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.addendums%ROWTYPE := public._fi_deal_addendum(p_addendum_id);
BEGIN
  IF p_signer_type NOT IN ('customer', 'cobuyer') THEN RAISE EXCEPTION 'signer_type_invalid'; END IF;
  IF p_method NOT IN ('email', 'secure_link', 'printed_copy', 'paper_original') THEN RAISE EXCEPTION 'method_invalid'; END IF;
  IF coalesce(p_document_sha256, '') !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'document_sha256_invalid'; END IF;
  IF p_method IN ('email', 'secure_link') AND (p_destination_masked IS NULL OR p_destination_masked !~ '\*') THEN
    RAISE EXCEPTION 'destination_must_be_masked';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.addendum_signings s WHERE s.addendum_id = a.id AND s.signer_type = p_signer_type) THEN
    RAISE EXCEPTION 'signer_has_not_signed';
  END IF;
  RETURN public._fi_insert_record(a, 'copy_delivery', p_signer_type, jsonb_strip_nulls(jsonb_build_object(
    'method', p_method, 'document_sha256', p_document_sha256, 'destination_masked', p_destination_masked)));
END $$;
REVOKE ALL ON FUNCTION public.fi_record_copy_delivery(uuid, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_copy_delivery(uuid, text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fi_record_oral_explanation(p_addendum_id uuid, p_language text, p_note text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.addendums%ROWTYPE := public._fi_deal_addendum(p_addendum_id);
BEGIN
  IF coalesce(p_language, '') !~ '^[a-z]{2}(-[A-Z]{2})?$' THEN RAISE EXCEPTION 'language_invalid'; END IF;
  IF length(trim(coalesce(p_note, ''))) < 20 THEN RAISE EXCEPTION 'note_required'; END IF;
  RETURN public._fi_insert_record(a, 'oral_explanation', NULL,
    jsonb_build_object('language', p_language, 'note', trim(p_note), 'audio_recorded', false));
END $$;
REVOKE ALL ON FUNCTION public.fi_record_oral_explanation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_oral_explanation(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fi_record_cancellation(
  p_addendum_id uuid, p_kind text, p_item_id text, p_amount_cents bigint, p_reason text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.addendums%ROWTYPE := public._fi_deal_addendum(p_addendum_id);
BEGIN
  IF p_kind NOT IN ('cancellation', 'refund') THEN RAISE EXCEPTION 'kind_invalid'; END IF;
  IF p_amount_cents IS NULL OR p_amount_cents < 0 THEN RAISE EXCEPTION 'amount_invalid'; END IF;
  IF length(trim(coalesce(p_reason, ''))) < 20 THEN RAISE EXCEPTION 'reason_required'; END IF;
  IF p_item_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM jsonb_array_elements(coalesce(a.products_snapshot, '[]'::jsonb)) x WHERE x->>'id' = p_item_id) THEN
    RAISE EXCEPTION 'item_unknown';
  END IF;
  RETURN public._fi_insert_record(a, p_kind, NULL, jsonb_strip_nulls(jsonb_build_object(
    'item_id', p_item_id, 'amount_cents', p_amount_cents, 'reason', trim(p_reason))));
END $$;
REVOKE ALL ON FUNCTION public.fi_record_cancellation(uuid, text, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_cancellation(uuid, text, text, bigint, text) TO authenticated;

-- ── Status and delivery gate ────────────────────────────────────────────────

-- Reasons a signed deal is not ready for delivery. Empty for an addendum no
-- customer has signed through the deal-version path (nothing to gate yet).
CREATE OR REPLACE FUNCTION public.fi_deal_blocking_reasons(p_addendum_id uuid)
RETURNS text[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  a public.addendums%ROWTYPE;
  v_first_sign timestamptz;
  v_latest record;
  v_at_sign record;
  v_out text[] := '{}';
  v_signer text;
BEGIN
  SELECT * INTO a FROM public.addendums WHERE id = p_addendum_id;
  IF a.id IS NULL THEN RETURN v_out; END IF;
  -- A paper signing can be recorded after the wet-ink time; whichever is
  -- earlier is when the customer last saw terms.
  SELECT min(least(s.signed_at, s.created_at)) INTO v_first_sign FROM public.addendum_signings s
   WHERE s.addendum_id = a.id AND s.signer_type IN ('customer', 'cobuyer') AND s.deal_version_id IS NOT NULL;
  IF v_first_sign IS NULL THEN RETURN v_out; END IF;

  SELECT r.details_hash, r.details, r.created_at INTO v_latest FROM public.deal_fi_records r
   WHERE r.addendum_id = a.id AND r.kind = 'finance_terms' ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
  IF v_latest.details_hash IS NULL THEN
    v_out := array_append(v_out, 'FINANCE_TERMS_MISSING');
  ELSE
    IF v_latest.details->>'transaction_type' IN ('finance', 'lease') AND v_latest.details->>'basis' = 'illustrative' THEN
      v_out := array_append(v_out, 'FINANCE_TERMS_ILLUSTRATIVE');
    END IF;
    SELECT r.details_hash INTO v_at_sign FROM public.deal_fi_records r
     WHERE r.addendum_id = a.id AND r.kind = 'finance_terms' AND r.created_at <= v_first_sign
     ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
    IF v_at_sign.details_hash IS NOT NULL AND v_at_sign.details_hash <> v_latest.details_hash THEN
      v_out := array_append(v_out, 'FINANCE_TERMS_CHANGED_AFTER_CONSENT');
    ELSIF v_at_sign.details_hash IS NULL AND v_latest.details->>'transaction_type' IN ('finance', 'lease') THEN
      v_out := array_append(v_out, 'FINANCE_TERMS_RECORDED_AFTER_CONSENT');
    END IF;
  END IF;

  IF nullif(trim(coalesce(a.cobuyer_name, '')), '') IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.addendum_signings s WHERE s.addendum_id = a.id AND s.signer_type = 'cobuyer') THEN
    v_out := array_append(v_out, 'COBUYER_NOT_SIGNED');
  END IF;
  FOR v_signer IN SELECT DISTINCT s.signer_type FROM public.addendum_signings s
                   WHERE s.addendum_id = a.id AND s.signer_type IN ('customer', 'cobuyer') LOOP
    IF NOT EXISTS (SELECT 1 FROM public.deal_fi_records r
                    WHERE r.addendum_id = a.id AND r.kind = 'copy_delivery' AND r.signer_type = v_signer) THEN
      v_out := array_append(v_out, CASE v_signer WHEN 'customer' THEN 'CUSTOMER_COPY_NOT_DELIVERED' ELSE 'COBUYER_COPY_NOT_DELIVERED' END);
    END IF;
  END LOOP;
  RETURN v_out;
END $$;
REVOKE ALL ON FUNCTION public.fi_deal_blocking_reasons(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fi_deal_status(p_addendum_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE a public.addendums%ROWTYPE; v_terms jsonb;
BEGIN
  SELECT * INTO a FROM public.addendums WHERE id = p_addendum_id
     AND tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid()));
  IF a.id IS NULL THEN RETURN NULL; END IF;
  SELECT r.details || jsonb_build_object('recorded_at', r.created_at, 'id', r.id) INTO v_terms FROM public.deal_fi_records r
   WHERE r.addendum_id = a.id AND r.kind = 'finance_terms' ORDER BY r.created_at DESC, r.id DESC LIMIT 1;
  RETURN jsonb_build_object(
    'finance_terms', v_terms,
    'blocking_reasons', to_jsonb(public.fi_deal_blocking_reasons(a.id)),
    'signings', coalesce((SELECT jsonb_agg(jsonb_build_object('signer_type', s.signer_type, 'signature_type', s.signature_type, 'signed_at', s.signed_at) ORDER BY s.signed_at)
                           FROM public.addendum_signings s WHERE s.addendum_id = a.id AND s.signer_type IN ('customer', 'cobuyer')), '[]'::jsonb),
    'records', coalesce((SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'signer_type', r.signer_type, 'created_at', r.created_at,
                           'details', r.details - 'scan_path') ORDER BY r.created_at)
                         FROM public.deal_fi_records r WHERE r.addendum_id = a.id AND r.kind <> 'finance_terms'), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.fi_deal_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_deal_status(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.fi_vin_deal_blocking_reasons(p_tenant uuid, p_vin text)
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(array_agg(DISTINCT r), '{}') FROM public.addendums a
   CROSS JOIN LATERAL unnest(public.fi_deal_blocking_reasons(a.id)) r
   WHERE a.tenant_id = p_tenant AND upper(a.vehicle_vin) = upper(p_vin)
     AND NOT EXISTS (SELECT 1 FROM public.addendums n WHERE n.revised_from_id = a.id);
$$;
REVOKE ALL ON FUNCTION public.fi_vin_deal_blocking_reasons(uuid, text) FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regclass('public.vehicle_delivery_clearance') IS NOT NULL THEN
    EXECUTE $f$
      CREATE OR REPLACE FUNCTION public.fi_deal_clearance_gate()
      RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $g$
      DECLARE v_reasons text[];
      BEGIN
        IF NEW.state = 'cleared_for_delivery' THEN
          v_reasons := public.fi_vin_deal_blocking_reasons(NEW.tenant_id, NEW.vin);
          IF cardinality(v_reasons) > 0 THEN
            NEW.state := 'blocked_failed_items';
            NEW.reason_codes := coalesce(NEW.reason_codes, '{}') || v_reasons;
          END IF;
        END IF;
        RETURN NEW;
      END $g$;
    $f$;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_fi_deal_clearance_gate ON public.vehicle_delivery_clearance';
    EXECUTE 'CREATE TRIGGER trg_fi_deal_clearance_gate BEFORE INSERT OR UPDATE ON public.vehicle_delivery_clearance
               FOR EACH ROW EXECUTE FUNCTION public.fi_deal_clearance_gate()';
  END IF;
END $$;

DROP TRIGGER IF EXISTS trg_fi_deal_records_refresh ON public.deal_fi_records;
CREATE TRIGGER trg_fi_deal_records_refresh AFTER INSERT ON public.deal_fi_records
  FOR EACH ROW EXECUTE FUNCTION public.fi_refresh_clearance();

NOTIFY pgrst, 'reload schema';

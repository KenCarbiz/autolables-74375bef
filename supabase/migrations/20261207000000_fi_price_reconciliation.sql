-- B1 F&I price reconciliation.
--
-- deal_price_reconciliations records, per addendum, the advertised price the
-- dealer can prove, the agreed vehicle price, the mandatory charges listed
-- separately, and the outcome, computed by the server in integer cents:
--   * matches_advertised / below_advertised (a negotiated reduction) pass;
--   * above_advertised always blocks finalization: no reason or manager
--     sign-off turns an unexplained increase into a pass;
--   * no_website_evidence when the only number on file is the inventory feed
--     (or nothing): the feed is shown for reference but is never treated as
--     proof of the advertised price, and the deal stays blocked until someone
--     records how it was resolved (at least 20 characters).
-- Evidence is chosen the same way as verify_addendum_price (dealer page
-- observed within 7 days, then a dated dealer confirmation), restricted to
-- the current custody episode for tenants with instance isolation enforced.
-- Rows are append-only evidence (registered with the A4 ledger); a new
-- reconciliation supersedes the last one, nothing is overwritten.
--
-- This does not change the existing signing price gate. fi_price_blocks(...)
-- reports the block for the F&I screen and the Command Center.
--
-- Idempotent; requires 20261206230000_evidence_integrity.sql.

DO $$
BEGIN
  IF to_regclass('public.evidence_integrity_tables') IS NULL THEN
    RAISE EXCEPTION 'apply 20261206230000_evidence_integrity.sql first';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.deal_price_reconciliations (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL,
  addendum_id             uuid NOT NULL REFERENCES public.addendums(id),
  vin                     text NOT NULL,
  vehicle_instance_id     uuid,
  advertised_price_id     uuid REFERENCES public.advertised_prices(id),
  evidence_basis          text NOT NULL CHECK (evidence_basis IN ('dealer_page_observation', 'dealer_confirmation', 'feed_reference_only', 'none')),
  evidence_captured_at    timestamptz,
  advertised_cents        bigint CHECK (advertised_cents IS NULL OR advertised_cents >= 0),
  feed_reference_cents    bigint,
  agreed_cents            bigint NOT NULL CHECK (agreed_cents >= 0),
  mandatory_charges       jsonb NOT NULL DEFAULT '[]'::jsonb,
  mandatory_charges_cents bigint NOT NULL DEFAULT 0 CHECK (mandatory_charges_cents >= 0),
  difference_cents        bigint,
  outcome                 text NOT NULL CHECK (outcome IN ('matches_advertised', 'below_advertised', 'above_advertised', 'no_website_evidence')),
  blocks_finalization     boolean NOT NULL,
  reason                  text,
  recorded_by             uuid,
  -- clock time, so several reconciliations in one transaction still order.
  created_at              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_deal_price_reconciliations_addendum ON public.deal_price_reconciliations (addendum_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deal_price_reconciliations_tenant_vin ON public.deal_price_reconciliations (tenant_id, vin, created_at DESC);

ALTER TABLE public.deal_price_reconciliations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.deal_price_reconciliations FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_price_reconciliations FROM authenticated;
GRANT SELECT ON public.deal_price_reconciliations TO authenticated;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sandbox_exec') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.deal_price_reconciliations FROM sandbox_exec;
  END IF;
END $$;
DROP POLICY IF EXISTS "deal_price_reconciliations_tenant_read" ON public.deal_price_reconciliations;
CREATE POLICY "deal_price_reconciliations_tenant_read" ON public.deal_price_reconciliations
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid())));

INSERT INTO public.evidence_integrity_tables (table_name, vin_column, time_column, guarded, ledgered, purgeable)
VALUES ('deal_price_reconciliations', 'vin', 'created_at', true, true, true)
ON CONFLICT (table_name) DO UPDATE SET vin_column = EXCLUDED.vin_column, time_column = EXCLUDED.time_column,
  guarded = EXCLUDED.guarded, ledgered = EXCLUDED.ledgered, purgeable = EXCLUDED.purgeable;
DROP TRIGGER IF EXISTS trg_evidence_append_only ON public.deal_price_reconciliations;
CREATE TRIGGER trg_evidence_append_only BEFORE UPDATE OR DELETE ON public.deal_price_reconciliations
  FOR EACH ROW EXECUTE FUNCTION public.evidence_append_only_guard();
DROP TRIGGER IF EXISTS trg_evidence_ledger_record ON public.deal_price_reconciliations;
CREATE TRIGGER trg_evidence_ledger_record AFTER INSERT ON public.deal_price_reconciliations
  FOR EACH ROW EXECUTE FUNCTION public.evidence_ledger_record();

CREATE OR REPLACE FUNCTION public.fi_record_price_reconciliation(
  p_addendum_id uuid, p_agreed_cents bigint, p_mandatory_charges jsonb DEFAULT '[]'::jsonb, p_reason text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_a public.addendums%ROWTYPE;
  v_vin text;
  v_instance uuid;
  v_enforced boolean;
  v_ap record;
  v_basis text := 'none';
  v_adv bigint;
  v_feed bigint;
  v_charges jsonb := '[]'::jsonb;
  v_charges_cents bigint := 0;
  v_item jsonb;
  v_diff bigint;
  v_outcome text;
  v_blocks boolean;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_id uuid;
BEGIN
  SELECT * INTO v_a FROM public.addendums WHERE id = p_addendum_id;
  IF v_a.id IS NULL THEN RAISE EXCEPTION 'addendum_not_found'; END IF;
  IF NOT public._evidence_is_tenant_role(v_a.tenant_id,
       ARRAY['owner','admin','general_manager','gsm','sales_manager','used_car_manager','finance','finance_manager']) THEN
    RAISE EXCEPTION 'not_authorized';
  END IF;
  IF p_agreed_cents IS NULL OR p_agreed_cents < 0 THEN RAISE EXCEPTION 'agreed_price_required'; END IF;
  IF jsonb_typeof(coalesce(p_mandatory_charges, '[]'::jsonb)) <> 'array' THEN RAISE EXCEPTION 'mandatory_charges_invalid'; END IF;
  FOR v_item IN SELECT x FROM jsonb_array_elements(coalesce(p_mandatory_charges, '[]'::jsonb)) x LOOP
    IF length(trim(coalesce(v_item->>'label', ''))) = 0
       OR jsonb_typeof(v_item->'cents') <> 'number'
       OR (v_item->>'cents')::numeric <> trunc((v_item->>'cents')::numeric)
       OR (v_item->>'cents')::numeric < 0 THEN
      RAISE EXCEPTION 'mandatory_charges_invalid';
    END IF;
    v_charges := v_charges || jsonb_build_object('label', trim(v_item->>'label'), 'cents', (v_item->>'cents')::bigint);
    v_charges_cents := v_charges_cents + (v_item->>'cents')::bigint;
  END LOOP;

  v_vin := upper(trim(coalesce(v_a.vehicle_vin, '')));
  IF v_vin = '' THEN RAISE EXCEPTION 'vin_required'; END IF;
  v_enforced := coalesce(public.vehicle_instance_isolation_enforced(v_a.tenant_id), false);
  v_instance := public.active_vehicle_instance(v_a.tenant_id, v_vin);

  SELECT ap.id, ap.advertised_price, ap.captured_at INTO v_ap
    FROM public.advertised_prices ap
   WHERE ap.tenant_id = v_a.tenant_id AND upper(ap.vin) = v_vin
     AND ap.source_channel = 'website' AND ap.captured_method = 'dealer_vdp_observation'
     AND ap.captured_at >= now() - interval '7 days'
     AND (NOT v_enforced OR ap.vehicle_instance_id IS NOT DISTINCT FROM v_instance)
   ORDER BY ap.captured_at DESC LIMIT 1;
  IF v_ap.id IS NOT NULL THEN
    v_basis := 'dealer_page_observation';
  ELSE
    SELECT ap.id, ap.advertised_price, ap.captured_at INTO v_ap
      FROM public.advertised_prices ap
     WHERE ap.tenant_id = v_a.tenant_id AND upper(ap.vin) = v_vin
       AND ap.captured_method = 'manual_dealer_confirmation'
       AND ap.captured_at >= now() - interval '7 days'
       AND (NOT v_enforced OR ap.vehicle_instance_id IS NOT DISTINCT FROM v_instance)
     ORDER BY ap.captured_at DESC LIMIT 1;
    IF v_ap.id IS NOT NULL THEN v_basis := 'dealer_confirmation'; END IF;
  END IF;
  IF v_ap.id IS NOT NULL THEN
    v_adv := round(v_ap.advertised_price * 100)::bigint;
  END IF;

  SELECT round(ap.advertised_price * 100)::bigint INTO v_feed
    FROM public.advertised_prices ap
   WHERE ap.tenant_id = v_a.tenant_id AND upper(ap.vin) = v_vin
     AND ap.captured_method = 'marketcheck_syndication'
     AND (NOT v_enforced OR ap.vehicle_instance_id IS NOT DISTINCT FROM v_instance)
   ORDER BY ap.captured_at DESC LIMIT 1;
  IF v_basis = 'none' AND v_feed IS NOT NULL THEN v_basis := 'feed_reference_only'; END IF;

  IF v_adv IS NULL THEN
    v_outcome := 'no_website_evidence';
    v_blocks := length(coalesce(v_reason, '')) < 20;
  ELSE
    v_diff := p_agreed_cents - v_adv;
    v_outcome := CASE WHEN v_diff = 0 THEN 'matches_advertised' WHEN v_diff < 0 THEN 'below_advertised' ELSE 'above_advertised' END;
    v_blocks := v_diff > 0;
  END IF;

  INSERT INTO public.deal_price_reconciliations (
    tenant_id, addendum_id, vin, vehicle_instance_id, advertised_price_id, evidence_basis, evidence_captured_at,
    advertised_cents, feed_reference_cents, agreed_cents, mandatory_charges, mandatory_charges_cents,
    difference_cents, outcome, blocks_finalization, reason, recorded_by)
  VALUES (
    v_a.tenant_id, v_a.id, v_vin, v_instance, v_ap.id, v_basis, v_ap.captured_at,
    v_adv, v_feed, p_agreed_cents, v_charges, v_charges_cents,
    v_diff, v_outcome, v_blocks, v_reason, (SELECT auth.uid()))
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'outcome', v_outcome, 'blocks_finalization', v_blocks,
    'evidence_basis', v_basis, 'advertised_cents', v_adv, 'feed_reference_cents', v_feed,
    'difference_cents', v_diff, 'mandatory_charges_cents', v_charges_cents);
END $$;

-- The latest reconciliation decides; no reconciliation is reported, not assumed.
CREATE OR REPLACE FUNCTION public.fi_price_blocks(p_addendum_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE WHEN r.id IS NULL
    THEN jsonb_build_object('reconciled', false, 'blocks_finalization', null)
    ELSE jsonb_build_object('reconciled', true, 'blocks_finalization', r.blocks_finalization,
                            'outcome', r.outcome, 'recorded_at', r.created_at) END
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (
      SELECT d.* FROM public.deal_price_reconciliations d
       WHERE d.addendum_id = p_addendum_id
         AND d.tenant_id IN (SELECT tenant_id FROM public.tenant_members WHERE user_id = (SELECT auth.uid()))
       ORDER BY d.created_at DESC, d.id DESC LIMIT 1) r ON true;
$$;

REVOKE ALL ON FUNCTION public.fi_record_price_reconciliation(uuid, bigint, jsonb, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fi_price_blocks(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fi_record_price_reconciliation(uuid, bigint, jsonb, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fi_price_blocks(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

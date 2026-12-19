-- Behaviour tests for 20261207090000_fi_deal_records.sql.
\set ON_ERROR_STOP 1
SET client_min_messages = notice;

INSERT INTO public.tenants VALUES ('10000000-0000-4000-8000-000000000001'), ('10000000-0000-4000-8000-000000000002');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'finance_manager'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'salesperson'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000003', 'finance_manager');
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_price, selling_price, products_snapshot, cobuyer_name) VALUES
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 25000, 25000,
   '[{"id":"gap","name":"GAP coverage","badge_type":"optional","price":895},{"id":"tint","name":"Window tint","badge_type":"included","price_in_advertised":true,"price":0}]',
   'Pat Co'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004353', 25000, 25000,
   '[{"id":"gap","name":"GAP coverage","badge_type":"optional","price":895}]', NULL);

CREATE FUNCTION pg_temp.try(q text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN EXECUTE q; RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
CREATE FUNCTION pg_temp.expect(label text, got text, want text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF got IS DISTINCT FROM want AND position(want IN coalesce(got, '')) = 0 THEN
    RAISE EXCEPTION 'FAILED %: got %, want %', label, got, want;
  END IF;
  RAISE NOTICE 'ok %', label;
END $$;
CREATE FUNCTION pg_temp.reasons(p uuid) RETURNS text LANGUAGE sql AS $$
  SELECT array_to_string(ARRAY(SELECT unnest(public.fi_deal_blocking_reasons(p)) ORDER BY 1), ',');
$$;
CREATE FUNCTION pg_temp.paper(p_add text, p_type text, p_sel text, p_at timestamptz DEFAULT clock_timestamp()) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  PERFORM public.fi_record_paper_signing(p_add::uuid, p_type, 'Sam Buyer', p_at,
    repeat('a', 64), 'deal-scans/1.pdf', p_sel::jsonb, 'customer_chose_paper', 'Customer asked to sign the printed copy at the desk');
  RETURN 'ok';
EXCEPTION WHEN OTHERS THEN RETURN SQLERRM;
END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

-- 1. Arithmetic equals src/lib/finance/fiMath.ts (values taken from it); the
-- final payment absorbs the per-month interest rounding.
SELECT pg_temp.expect('loan $500 8% 60', (public.fi_loan_schedule(50000, 8, 60))::text,
  '{"payment_cents": 1014, "interest_cents": 10828, "total_paid_cents": 60828, "final_payment_cents": 1002}');
SELECT pg_temp.expect('loan $20k 7.9% 60', (public.fi_loan_schedule(2000000, 7.9, 60))::text,
  '{"payment_cents": 40457, "interest_cents": 427432, "total_paid_cents": 2427432, "final_payment_cents": 40469}');
SELECT pg_temp.expect('loan zero rate', (public.fi_loan_schedule(1000, 0, 3)->>'payment_cents'), '334');
SELECT pg_temp.expect('lease dep+rent', (public.fi_lease_payment(3000000, 1800000, 0.00125, 36))::text,
  '{"rent_charge_cents": 6000, "base_payment_cents": 39333, "depreciation_cents": 33333, "total_base_payments_cents": 1415988}');
SELECT pg_temp.expect('lease residual above cap', pg_temp.try($q$SELECT public.fi_lease_payment(100, 200, 0.001, 36)$q$), 'lease_amounts_invalid');

-- 2. Who may record.
SELECT set_config('test.uid', '20000000-0000-4000-8000-000000000002', false);
SELECT pg_temp.expect('salesperson refused', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'cash', 'actual', '{"cash_price_cents": 2500000}')$q$), 'not_authorized');
SELECT set_config('test.uid', '20000000-0000-4000-8000-000000000003', false);
SELECT pg_temp.expect('other tenant refused', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'cash', 'actual', '{"cash_price_cents": 2500000}')$q$), 'not_authorized');
SELECT pg_temp.expect('other tenant status hidden', coalesce(public.fi_deal_status('30000000-0000-4000-8000-000000000001')::text, 'null'), 'null');
SELECT set_config('test.uid', '20000000-0000-4000-8000-000000000001', false);

-- 3. Finance terms validation.
SELECT pg_temp.expect('cash illustrative refused', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'cash', 'illustrative', '{"cash_price_cents": 1}', 'twenty characters or more here')$q$), 'cash_terms_are_actual');
SELECT pg_temp.expect('illustration without assumptions', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'finance', 'illustrative', '{"amount_financed_cents": 2000000, "apr_percent": 7.9, "term_months": 60}')$q$), 'assumptions_required');
SELECT pg_temp.expect('actual without lender', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'finance', 'actual', '{"amount_financed_cents": 2000000, "apr_percent": 7.9, "term_months": 60}')$q$), 'lender_required');
SELECT pg_temp.expect('fractional cents', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'finance', 'actual', '{"amount_financed_cents": 2000000.5, "apr_percent": 7.9, "term_months": 60, "lender": "Ally"}')$q$), 'amount_financed_cents_invalid');
SELECT pg_temp.expect('lease money factor', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'lease', 'actual', '{"adjusted_cap_cost_cents": 3000000, "residual_cents": 1800000, "money_factor": 0.5, "term_months": 36, "lessor": "NMAC"}')$q$), 'money_factor_invalid');
SELECT pg_temp.expect('lease records lease method',
  (public.fi_record_finance_terms('30000000-0000-4000-8000-000000000002', 'lease', 'actual',
    '{"adjusted_cap_cost_cents": 3000000, "residual_cents": 1800000, "money_factor": 0.00125, "term_months": 36, "lessor": "NMAC"}'))->'details'->>'method',
  'lease_depreciation_plus_rent');
SELECT pg_temp.expect('illustration recorded',
  (public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'finance', 'illustrative',
    '{"amount_financed_cents": 2000000, "apr_percent": 7.9, "term_months": 60}', 'Assumed 7.9% APR for 60 months before taxes'))->'details'->'computed'->>'payment_cents',
  (public.fi_loan_schedule(2000000, 7.9, 60)->>'payment_cents'));

-- 4. Nothing to gate before anyone signs.
SELECT pg_temp.expect('unsigned deal not gated', pg_temp.reasons('30000000-0000-4000-8000-000000000001'), '');

-- 5. Paper signing follows the electronic rules.
SELECT pg_temp.expect('paper needs every choice', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'customer', '{}'), 'item_election_missing');
SELECT pg_temp.expect('paper refuses non-electable choice', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'customer', '{"gap":"decline","tint":"accept"}'), 'item_election_unknown');
SELECT pg_temp.expect('paper bad scan hash', pg_temp.try($q$SELECT public.fi_record_paper_signing('30000000-0000-4000-8000-000000000001', 'customer', 'Sam', now(), 'abc', 'x.pdf', '{"gap":"decline"}', 'customer_chose_paper', 'Customer asked to sign the printed copy')$q$), 'scan_sha256_invalid');
SELECT set_config('test.safety_block', 'on', false);
SELECT pg_temp.expect('paper blocked by safety', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'customer', '{"gap":"decline"}'), 'safety_inspection_required');
SELECT set_config('test.safety_block', '', false);
SELECT pg_temp.expect('copy before signing refused', pg_temp.try($q$SELECT public.fi_record_copy_delivery('30000000-0000-4000-8000-000000000001', 'customer', 'printed_copy', repeat('b', 64))$q$), 'signer_has_not_signed');
SELECT pg_temp.expect('buyer signs on paper', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'customer', '{"gap":"decline"}'), 'ok');
SELECT pg_temp.expect('buyer cannot sign twice', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'customer', '{"gap":"decline"}'), 'already_signed');
SELECT pg_temp.expect('addendum marked paper',
  (SELECT status || '/' || customer_signature_type || '/' || (esign_consent->>'paper') FROM public.addendums WHERE id = '30000000-0000-4000-8000-000000000001'),
  'signed/paper/true');
SELECT pg_temp.expect('paper signature names the scan by hash',
  (SELECT customer_signature_data FROM public.addendums WHERE id = '30000000-0000-4000-8000-000000000001'),
  'paper:sha256:' || repeat('a', 64));
SELECT pg_temp.expect('item event with paper disclosure',
  (SELECT count(*)::text || '/' || min(decision) || '/' || min(disclosure_version) FROM public.consent_item_events WHERE addendum_id = '30000000-0000-4000-8000-000000000001'),
  '1/decline/paper');
SELECT pg_temp.expect('signing row is paper with version',
  (SELECT signature_type || '/' || (deal_version_id IS NOT NULL)::text FROM public.addendum_signings WHERE addendum_id = '30000000-0000-4000-8000-000000000001'),
  'paper/true');

-- 6. Gate after the buyer signed on illustrative terms.
SELECT pg_temp.expect('illustrative, cobuyer and copy block',
  pg_temp.reasons('30000000-0000-4000-8000-000000000001'),
  'COBUYER_NOT_SIGNED,CUSTOMER_COPY_NOT_DELIVERED,FINANCE_TERMS_ILLUSTRATIVE');
SELECT pg_temp.expect('masked destination required', pg_temp.try($q$SELECT public.fi_record_copy_delivery('30000000-0000-4000-8000-000000000001', 'customer', 'email', repeat('b', 64), 'sam@example.com')$q$), 'destination_must_be_masked');
SELECT pg_temp.expect('buyer copy emailed', pg_temp.try($q$SELECT public.fi_record_copy_delivery('30000000-0000-4000-8000-000000000001', 'customer', 'email', repeat('b', 64), 's***@example.com')$q$), 'ok');
SELECT pg_temp.expect('cobuyer signs on paper', pg_temp.paper('30000000-0000-4000-8000-000000000001', 'cobuyer', '{"gap":"decline"}'), 'ok');
SELECT pg_temp.expect('cobuyer copy handed over', pg_temp.try($q$SELECT public.fi_record_copy_delivery('30000000-0000-4000-8000-000000000001', 'cobuyer', 'printed_copy', repeat('b', 64))$q$), 'ok');
SELECT pg_temp.expect('only illustrative left', pg_temp.reasons('30000000-0000-4000-8000-000000000001'), 'FINANCE_TERMS_ILLUSTRATIVE');

-- 7. Actual lender terms that differ from what the customer saw need re-consent.
SELECT pg_temp.expect('actual terms recorded', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000001', 'finance', 'actual', '{"amount_financed_cents": 2000000, "apr_percent": 8.4, "term_months": 60, "lender": "Ally"}')$q$), 'ok');
SELECT pg_temp.expect('changed terms block', pg_temp.reasons('30000000-0000-4000-8000-000000000001'), 'FINANCE_TERMS_CHANGED_AFTER_CONSENT');
SELECT public.recompute_delivery_clearance('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352');
SELECT pg_temp.expect('clearance blocked',
  (SELECT state || ':' || array_to_string(reason_codes, ',') FROM public.vehicle_delivery_clearance WHERE vin = '1HGCM82633A004352'),
  'blocked_failed_items:FINANCE_TERMS_CHANGED_AFTER_CONSENT');
-- A revised addendum supersedes the old consent; the revision has no signing yet.
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_price, products_snapshot, revised_from_id) VALUES
  ('30000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004352', 25000, '[]', '30000000-0000-4000-8000-000000000001');
SELECT public.recompute_delivery_clearance('10000000-0000-4000-8000-000000000001', '1HGCM82633A004352');
SELECT pg_temp.expect('revision clears the old consent block',
  (SELECT state FROM public.vehicle_delivery_clearance WHERE vin = '1HGCM82633A004352'), 'cleared_for_delivery');

-- 8. A deal signed with no finance terms on file is blocked; cash clears it.
SELECT pg_temp.expect('second deal paper signs', pg_temp.paper('30000000-0000-4000-8000-000000000002', 'customer', '{"gap":"accept"}'), 'ok');
SELECT pg_temp.expect('lease recorded before signing, copy missing', pg_temp.reasons('30000000-0000-4000-8000-000000000002'), 'CUSTOMER_COPY_NOT_DELIVERED');
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_price, products_snapshot) VALUES
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004354', 25000, '[]');
SELECT pg_temp.expect('third deal signs', pg_temp.paper('30000000-0000-4000-8000-000000000003', 'customer', '{}'), 'ok');
SELECT pg_temp.expect('no terms blocks', pg_temp.reasons('30000000-0000-4000-8000-000000000003'), 'CUSTOMER_COPY_NOT_DELIVERED,FINANCE_TERMS_MISSING');
SELECT pg_temp.expect('loan terms after consent', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000003', 'finance', 'actual', '{"amount_financed_cents": 2000000, "apr_percent": 6.9, "term_months": 72, "lender": "Ally"}')$q$), 'ok');
SELECT pg_temp.expect('loan first recorded after consent blocks', pg_temp.reasons('30000000-0000-4000-8000-000000000003'), 'CUSTOMER_COPY_NOT_DELIVERED,FINANCE_TERMS_RECORDED_AFTER_CONSENT');
-- Back-dated wet ink: terms recorded between the ink and the data entry were not seen.
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_price, products_snapshot) VALUES
  ('30000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004356', 25000, '[]');
SELECT pg_temp.expect('terms recorded after the ink', pg_temp.try($q$SELECT public.fi_record_finance_terms('30000000-0000-4000-8000-000000000005', 'lease', 'actual', '{"adjusted_cap_cost_cents": 3000000, "residual_cents": 1800000, "money_factor": 0.00125, "term_months": 36, "lessor": "NMAC"}')$q$), 'ok');
SELECT pg_temp.expect('back-dated paper signing', pg_temp.paper('30000000-0000-4000-8000-000000000005', 'customer', '{}', now() - interval '2 hours'), 'ok');
SELECT pg_temp.expect('ink older than the terms blocks', pg_temp.reasons('30000000-0000-4000-8000-000000000005'), 'CUSTOMER_COPY_NOT_DELIVERED,FINANCE_TERMS_RECORDED_AFTER_CONSENT');

-- 9. Price gate applies to paper too.
INSERT INTO public.addendums (id, tenant_id, vehicle_vin, vehicle_price, products_snapshot) VALUES
  ('30000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000001', '1HGCM82633A004355', 25000, '[]');
SET session_replication_role = replica;
INSERT INTO public.deal_price_reconciliations (tenant_id, addendum_id, vin, evidence_basis, agreed_cents, outcome, blocks_finalization)
VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000004', '1HGCM82633A004355', 'none', 2600000, 'above_advertised', true);
SET session_replication_role = origin;
SELECT pg_temp.expect('paper refused while price blocks', pg_temp.paper('30000000-0000-4000-8000-000000000004', 'customer', '{}'), 'price_reconciliation_blocked');

-- 10a. The signed-addendum guard still refuses everything except the co-buyer's own columns.
SELECT pg_temp.expect('signed addendum price change refused', pg_temp.try($q$UPDATE public.addendums SET selling_price = 1 WHERE id = '30000000-0000-4000-8000-000000000002'$q$), 'immutable');
SELECT pg_temp.expect('co-buyer fill plus another change refused', pg_temp.try($q$UPDATE public.addendums SET cobuyer_signed_at = now(), cobuyer_name = 'X', selling_price = 1 WHERE id = '30000000-0000-4000-8000-000000000002'$q$), 'immutable');
SELECT pg_temp.expect('second co-buyer signature refused', pg_temp.try($q$UPDATE public.addendums SET cobuyer_signed_at = now() WHERE id = '30000000-0000-4000-8000-000000000001'$q$), 'immutable');

-- 10. Cancellation, oral explanation, append-only, status.
SELECT pg_temp.expect('refund unknown item', pg_temp.try($q$SELECT public.fi_record_cancellation('30000000-0000-4000-8000-000000000002', 'refund', 'nope', 100, 'Customer cancelled within the free look window')$q$), 'item_unknown');
SELECT pg_temp.expect('refund recorded', pg_temp.try($q$SELECT public.fi_record_cancellation('30000000-0000-4000-8000-000000000002', 'refund', 'gap', 89500, 'Customer cancelled within the free look window')$q$), 'ok');
SELECT pg_temp.expect('oral explanation recorded', pg_temp.try($q$SELECT public.fi_record_oral_explanation('30000000-0000-4000-8000-000000000002', 'es', 'Explained each optional charge in Spanish at the desk')$q$), 'ok');
SELECT pg_temp.expect('records are append-only', pg_temp.try($q$UPDATE public.deal_fi_records SET details = '{}'$q$), 'cannot be changed');
SELECT pg_temp.expect('authenticated cannot insert directly', pg_temp.try($q$SET LOCAL role authenticated; INSERT INTO public.deal_fi_records (tenant_id, addendum_id, vin, kind, details, details_hash) VALUES ('10000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'X', 'refund', '{}', 'x')$q$), 'permission denied');
SELECT pg_temp.expect('status shows reasons and hides scan path',
  (SELECT (s->'blocking_reasons')::text || '/' || (s::text LIKE '%deal-scans%')::text FROM public.fi_deal_status('30000000-0000-4000-8000-000000000002') s),
  '["CUSTOMER_COPY_NOT_DELIVERED"]/false');
SELECT pg_temp.expect('every record ledgered',
  (SELECT count(*)::text FROM public.deal_fi_records r WHERE NOT EXISTS (SELECT 1 FROM public.evidence_ledger l WHERE l.source_table = 'deal_fi_records' AND l.source_id = r.id)), '0');

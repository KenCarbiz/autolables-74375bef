-- MarketCheck catalog reconciliation, 2026-12-01.
--
-- 0007 seeded provider_product_catalog with ON CONFLICT DO NOTHING, so a
-- corrected seed never reaches a deployed row. This targets only the rows
-- whose contract or planning price changed, and never touches a row an
-- operator has already marked rate_status = 'verified'. Idempotent: re-running
-- it changes nothing. Rights columns (retention, cross-store reuse, customer
-- display, repeat billing) are left exactly as they are: unknown stays unknown.
--
-- Planning prices: higher of marketcheck.com/pricing.md (generated
-- 2026-11-17) and the owner's 2026-12-01 list. Estimates, not account rates.

UPDATE public.provider_product_catalog
   SET endpoint = '/v2/decode/car/neovin/{vin}/options-packages',
       rate_usd = 0.02,
       rate_status = 'list_price_estimate',
       evidence = 'docs.marketcheck.com available-options read 2026-12-01: GET /v2/decode/car/neovin/{vin}/options-packages; options available for the VIN, never installed equipment. Rate: public page 0.002, owner list 0.02, higher kept; not account-verified',
       updated_at = now()
 WHERE account_ref = 'marketcheck_primary' AND product_key = 'available_options_packages'
   AND rate_status <> 'verified'
   AND (endpoint IS DISTINCT FROM '/v2/decode/car/neovin/{vin}/options-packages' OR rate_usd IS DISTINCT FROM 0.02);

UPDATE public.provider_product_catalog
   SET billing_product = 'price_premium', rate_usd = 0.09, rate_status = 'placeholder',
       evidence = 'Owner list 2026-12-01: 0.09. Public page shows one 0.07 rate for all MarketCheck Price tiers. Placeholder until invoiced; entitlement unverified',
       updated_at = now()
 WHERE account_ref = 'marketcheck_primary' AND product_key = 'price_premium'
   AND rate_status <> 'verified'
   AND (billing_product IS DISTINCT FROM 'price_premium' OR rate_usd IS DISTINCT FROM 0.09);

UPDATE public.provider_product_catalog
   SET billing_product = 'price_premium_plus', rate_usd = 0.13, rate_status = 'placeholder',
       evidence = 'Owner list 2026-12-01: 0.13. Public page shows one 0.07 rate for all MarketCheck Price tiers. Placeholder until invoiced; entitlement unverified',
       updated_at = now()
 WHERE account_ref = 'marketcheck_primary' AND product_key = 'price_premium_plus'
   AND rate_status <> 'verified'
   AND (billing_product IS DISTINCT FROM 'price_premium_plus' OR rate_usd IS DISTINCT FROM 0.13);

UPDATE public.provider_product_catalog
   SET rate_usd = 0.006, rate_status = 'list_price_estimate',
       evidence = 'Public page 0.0025 (Past Inventory Search), owner list 0.006; higher kept; not account-verified',
       updated_at = now()
 WHERE account_ref = 'marketcheck_primary' AND product_key = 'recents'
   AND rate_status <> 'verified'
   AND rate_usd IS DISTINCT FROM 0.006;

NOTIFY pgrst, 'reload schema';

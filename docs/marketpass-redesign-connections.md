# MarketPASS redesign: data connections

Source reviewed: AutoLabels main `116d4f11b13d4cf2537665d54a9501fbb5b5800f` (December 1, 2026), including November PRs #72/#74 and December price-proof PR #83. This change is a proposed integration, not a production rollout.

## One assessment, two public indicators

`public-listing-view` now returns `{ listing, marketpass }`. The assessment is computed on the server after price-proof withholding and uses only stored evidence. `usePublicListing` shares it from the listing's existing query; the governed mobile/desktop Passport renders it without another fetch or local score calculation. When present it replaces the older market-position module and prevents legacy market values/deltas from presenting a competing price judgment. The existing legacy experience remains when no assessment is served.

`marketpass-assessment?view=page` reuses that same public envelope instead of recomputing against raw prices that may have been withheld. Its page includes an additive public `assessment` presentation block. The existing top-level `marketpass` envelope remains the full public contract, which AutoFilm already consumes as ratings. Private Market Desirability and Data Confidence stay on the authenticated dealer endpoint. The tenant's `marketpass_v2` flag is unchanged and defaults off.

The current AutoFilm consumer is `carbizken/autofilm-starter-4d8f66db`, not the static `autofilm-customer-page` design repository. Its `src/customer-v4/live.ts`, `MarketPassPage.tsx` and server adapter already support page plus ratings. No AutoFilm deployment or flag change is included here. AutoFilm's own `marketpass_page`/ratings controls still apply.

## Every redesign item and its source

| Item the customer needs | Connection | Meaning and limits |
| --- | --- | --- |
| Advertised price and fee breakdown | Existing listing price basis + shared price-proof policy | Matching source URL/date required for verified website price. Withheld mismatch cannot remain in assessment copy or deltas. |
| Price fairness on used cars | Stored price-independent comparables + normalized provider valuation → approved assessment | Excludes own inventory, requires matching/fee basis/fresh evidence; no fabricated range or rating from a lone estimate. |
| Price context on new cars | Exact-build factory MSRP → approved assessment | MSRP comparison, not used-car market valuation. |
| Factory identity, specifications and installed equipment | NeoVIN build-sheet read model; listing equipment/specs | Available trim options remain distinct from VIN-installed equipment. |
| Original MSRP | Verified factory build-sheet configuration | Never substituted for the dealer asking price. |
| Factory warranty terms | Build-sheet/warranty read model + warranty page block | Remaining coverage needs actual in-service date and mileage. Missing dates remain unknown. |
| Open recalls | VIN recall state/check + recall projection → Vehicle Confidence | A model campaign is context, not proof of an open VIN recall or a clear VIN. |
| Title/odometer evidence | Dealer NMVTIS attestation + title/odometer classifier | Clean title cannot be assumed from missing evidence; a listing's mileage is not a verified chronology. |
| Listing history | Stored VIN listing-history read model + history page block | Listings and price changes, not proof of ownership, repairs or accidents. |
| Signed inspection | **Added:** latest tenant/VIN-scoped signed `safety_inspections` result/date → condition/documentation/evidence → Vehicle Confidence | Pass/fail only. Invalid/unknown/future dates/results cannot become a pass. Summary remains partial, with no invented tire/brake readings, open-item count or recon completion. A failed result requires review; pre-existing adverse findings still take precedence. |
| Inspection freshness | Internal 30-day assessment window | This is an application freshness policy, not a provider retention or billing right. Old signatures remain dated evidence without verifying current condition. |
| Reconditioning/photos/documents | Existing tenant-scoped signed prep/detail/install readers and published document reader | Work recorded, public photos and published window sticker; never employee signatures, internal notes or raw reports. |
| Days listed / market days supply | Feed listing age vs stored MDS read model | Distinct measures. MDS informs dealer demand context, not the physical quality of this VIN. |
| Recent exits / inferred sales | Stored market context | An exit is not a confirmed sale. Never imply confirmed transaction prices or count it as mechanical confidence. |
| Similar vehicles | Same-rooftop published inventory | Shopper alternatives are distinct from the independent external comparison cohort. |
| Fuel economy, dealer information, customer actions | Existing EPA/dealer/page-view readers and action routing | Source/date-aware values and existing booking/contact/payment/document flows. |

## Completion matrix (December 1, 2026)

Columns: need → authoritative source → writer → stored field → assessment reader → public contract → AutoLabels renderer → AutoFilm renderer → state.

| Need | Source | Writer | Stored | Reader | Public contract | AutoLabels | AutoFilm | State |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Advertised price + proof | Dealer site check / feed | price crawler, sync | `price`, `price_parse_status`, `price_last_verified_at` | `listingFacts`, `priceProof` | `price_proof`; withheld removes every figure before the assessment | Passport price card | `priceProof` line | Live (#83, #855) |
| Withheld price in assessment | Rooftop mismatch policy | dealer settings | `price_mismatch_policy(_by_store)` | `applyPriceProof` before `buildMarketPassAssessment` | Price Fairness "Price being confirmed", no figure, delta or benchmark | MarketPass card | page `assessment` | Code (this branch) |
| Price Fairness (used) | Active comparables (price-blind cohort) + MarketCheck Price Base | `marketcheck-comps`, `market-valuation-write` | `comparables`, `market_payload.provider_valuation` | `storedMarketEvidence` → `buildMarketValueV3` (premium: null) | `priceFairness` | MarketPass card; Verified-card Market Value row now reports it | ratings + page `assessment` | Code; live data freshness unverified from here |
| Price context (new) | NeoVIN exact-build MSRP | `marketcheck-specs` | `mc_attributes.build_sheet` | `newFairness` | `priceFairness` | same | same | Code |
| Signed inspection | `safety_inspections` (status signed) | service QR / app sign-off | `result`, `signed_at`, `checklist[]` | `summarizeSignedInspection` → `conditionFromRow` | checklist pass counts, conditional/fail → review; never tread/brake readings | Vehicle Confidence | same | Code (this branch) |
| Recon completion | `recon_estimates` + lines | recon estimate workflow | `status`, `approval_status` | `summarizeRecon` | completed estimate's approved items; deferred lines a gap; never "no open items" | Vehicle Confidence | same | Code (this branch) |
| Tire/brake measurements, item findings text | none | none | none | n/a | stays unknown | gap line | gap line | Missing producer: no measured fields on the signed checklist |
| Sold/serviced here, visits, direct trade, known since new | DMS / repair orders | none in AutoLabels | none | `unknownProvenance` | unknown | not shown | not shown | Missing producer: no DMS service feed in AutoLabels |
| Recall | MarketCheck AutoRecalls `/v2/car/autorecalls/{vin}` | `marketcheck-recalls`, `vehicle-enrich` | `recall_check`, `recall_status` | `listingFacts.recall` | VIN state only; model campaigns context; 404/failure unknown | Recall check | same | Code; provider ENTITLEMENT_BLOCKED (portal terms) |
| Title | Dealer NMVTIS attestation | title workflow | `title_verification` | `titleOdometerFromRow` | title finding/gap | Title check | same | Live |
| Warranty remaining | Exact build terms + documented in-service date | NeoVIN + dealer entry | `warranty_info`, `in_service_date` | `verifiedInServiceDate` rejects first-seen proxies | remaining only with a real date | Warranty card | page block | Live; date often missing (shows unknown) |
| Listing history | MarketCheck VIN history | `vehicle-enrich` | `history_payload` | history block | listings/price/mileage only | History card | page block | Live (not ownership/accident) |
| Recent exits / inferred sales | `/v2/search/car/recents`, `/v2/sales/car` | `vehicle-enrich` | `market_meta.sold_stats` | context only (never value) | dealer-only | n/a | n/a | Refused since Oct 3 quota; inferred label kept |
| Available factory options | `GET /v2/decode/car/neovin/{vin}/options-packages` | none active | n/a | `factory_available_options` only | never installed | n/a | n/a | Contract corrected; inactive |
| Installed equipment | NeoVIN `installed_options_details` | `marketcheck-specs` | `build_sheet.options` | equipment ledger | installed only | Features card | page block | Live |
| Cache correctness | page revision digest | `marketpass-assessment view=revision` | AutoFilm `marketpass_page_cache.body.revision` | AutoFilm probe on every stored-page view | stored page served only on matching revision; 404 drops it | n/a | room | Code (both branches) |

## Still not connected

- Premium / Premium Plus: registry, request builder and billing identities exist; no writer, `premium: null`. Base + price-blind active comparables already satisfy the Price Fairness rules, so no Premium spend is proposed.
- DMS/service provenance, tire/brake measurements: no producer.
- Recalls: AutoRecalls needs the developer-portal terms accepted on the account.
- Inferred sales/recents: refused since the Oct 3 quota exhaustion.

## Provider identities and planning prices

`mcCost.ts`, `providerRegistry.ts`, `catalogKeys.ts`, this repo's capability matrix and drizzle `0025_marketcheck_catalog_2026_12.sql` agree: options-packages is its own product under the NeoVIN prefix; Base, Premium and Premium Plus are separate billing products; an endpoint with no planning price is refused by `admitProviderCall` (`unpriced_product`) and named in cost estimates. Where marketcheck.com/pricing.md (generated 2026-11-17) and the owner's 2026-12-01 list disagree, the higher figure is the estimate. None is account-verified.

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

## Work still needed before “all connected” or live approval

- **Premium/Premium Plus:** the registry, bundle planner and request builder exist, but the operational writer currently requests the base prediction. `priceFairness.ts` still passes `premium: null`. Building an approved Premium writer, normalizing its response, and proving retention/customer-display rights remain separate work. Product selection alone does not implement this.
- **Real DMS/service provenance:** the assessment still uses `unknownProvenance`; signed inspections do not prove previous ownership, service history, a direct trade or “known since new.” A verified tenant/vehicle-bound source is required.
- **Detailed condition:** measured tires/brakes and item-level findings are not supplied by the signed summary. Do not label this a full condition verification.
- **Recall/history/provider freshness:** no refresh is triggered by customer browsing. Existing authorized refresh workers must populate the stored evidence under the admission gate and budget caps.
- **Catalog verification:** timestamps entered manually do not establish an account rate, repeat policy, retention, cross-store reuse or customer-display right. Unknown rights and placeholder rates remain unresolved; this change neither approves them nor changes the bulk/scheduled-refresh gate.
- **Release:** deploy both changed edge functions and frontend together to a review environment, then compare the same tenant/VIN on AutoLabels and AutoFilm with flags off/on, price mismatch withholding, sparse/old evidence, signed pass/fail, new/used and unavailable vehicles. No production flags, provider calls, budgets or deployments were changed during this implementation.

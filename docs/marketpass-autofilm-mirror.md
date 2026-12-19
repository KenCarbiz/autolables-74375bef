# AutoLabels MarketPASS mirror

The preview at `/v-next/:slug` reuses the AutoFilm layouts from revision `1437f172de45df3e34f8c488e8ed365d5f4bbf11` under AutoLabels branding. The canonical `/v/:slug` uses this experience for a published VIN enrolled in the dealer’s MarketPASS pilot. `/v3/:slug` remains the governed Passport fallback. The preview and real-VIN data require both the web build and `public-listing-view` in the same environment.

Open `/v-next/demo?preview=1&scenario=usedfee` for a fixture. Choose Overview, Advisor Connect, Verified Report, Scenic Showcase or Intelligence Dashboard. Add `controls=0` for a clean capture. At widths below 768 px, the AutoFilm Classic arrangement is the phone fallback. Use `scenario=new2026`, `scenario=sparse` and `scenario=review` to see other evidence and pricing states.

## Pilot release

1. Deploy AutoLabels `public-listing-view` first. Verify the preview request returns a MarketPASS page bound to the VIN and slug.
2. Deploy AutoLabels `marketpass-assessment`. AutoFilm now receives the same price history and approved inventory and checks their revision before serving cached data.
3. Publish the AutoLabels web build. In Administration → Customer Experience → Customer previews, an admin can preview the selected published VIN and save one layout and theme for its canonical link. Turn off the pilot to roll back. The existing Passport kill switch also disables the pilot.
4. For Harte’s QX50, check withheld and reconciled price states, store-only inventory priority, sister-store revocation and working return paths from the customer actions.

## Passport V2 data review

The original Passport V2 build pack specifies provenance, freshness, display rights and fallback for every public field. The mirror reads the server's approved listing and assessment projections. The stored data paths remain available to both applications.

| Customer question | Source and use |
| --- | --- |
| What would I pay? | The existing AutoLabels dealer price, fee proof and sale-card policy. Subject price history in the preview reads dated dealer website captures for the same tenant, selling store and VIN. It takes at least two dated observations to draw a chart. A withheld subject price also withholds its history. |
| How does this compare? | Active Inventory Search supplies the independent asking-price evidence. `vehicle-enrich` populates `comparables` and `market_meta`, and the existing valuation writer evaluates condition, fee basis, market concentration and confidence. MarketCheck Price Base is a VIN estimate. The mirror labels the legacy range center as an estimate and leaves the approved Price Fairness assessment in charge of judgment. Exact-build MSRP is a separately sourced reference for new vehicles. |
| What else can I buy here? | The selling store's active published listings. Similar make and model match first, with year, condition, trim and mileage used to rank. Only an empty home set triggers the existing public Customer Room sharing lookup. Sister listings need approval for this channel and obey its price and photo permissions. Shopping cards come from dealer inventory. |
| Which features are on this VIN? | The existing equipment projection, which distinguishes factory build and installed equipment from configurations and accessories. NeoVIN and OEM data support those facts where the source qualifies. Available Options describes configurations that could be ordered. |
| What is verified? | Each check carries its own evidence. VIN recall coverage requires a successful VIN check, and ownership, title, accident and odometer results require the applicable evidence. MarketCheck VIN History provides listing observations. The drawer gives the reported status, source, date, limits and next step. |
| Is there meaningful market movement? | The existing mirror does not add new market-trend claims. Market Days Supply is optional market context when qualified and authorized. Recently removed listings and inferred sales cannot establish transaction price. |

The preview does not call MarketCheck. Existing provider permissions and enrichment schedules control which evidence is on file. Review the Harte QX50 price reconciliation, matched cohort, rights and freshness, and Customer Room sharing grant with a real published VIN before rollout. Existing approved estimates should have the same meaning across AutoLabels and AutoFilm.

- [MarketCheck Inventory Search](https://docs.marketcheck.com/docs/api/cars/inventory/inventory-search)
- [MarketCheck Price](https://docs.marketcheck.com/docs/api/cars/market-insights/marketcheck-price)
- [Market Days Supply](https://docs.marketcheck.com/docs/api/cars/market-insights/market-days-supply)
- [Listing history by VIN](https://docs.marketcheck.com/docs/api/cars/vehicle-history/history-by-vin)
- [NeoVIN](https://docs.marketcheck.com/docs/api/cars/vehicle-specs/neovin)
- [Available Options Packages](https://docs.marketcheck.com/docs/api/cars/vehicle-specs/available-options)

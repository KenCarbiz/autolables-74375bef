# AutoSpy Studio design standard

Use Ken’s uploaded screenshots as the visual acceptance baseline. Use approved original assets for production artwork. The screenshots establish composition and design, while the snapshot supplies prices, ranks, dates, eligibility and coverage.

## The two surfaces

**Super Admin** uses the AutoLabels navy navigation, white workspace, cobalt active states, compact information hierarchy and consistent Lucide outline icons. Keep the five-step workflow and prospect summary visible throughout. Use restrained status colors for coverage, validation and build progress.

**Dealer presentation** uses the reference’s warm paper, graphite text, editorial serif display type, deep forest green and fine dividers. Preserve the dealer masthead, illustrative disclosure, full vehicle silhouette, and prominent price and rank. The dealer site and generated pitch exports use the same snapshot and editorial hierarchy. Adapt the composition to the export dimensions and mobile width.

## Reference map

| Uploaded reference | Required visual anchor |
| --- | --- |
| AutoSpy Demo Studio dealer dashboard-1.png | Target summary, demo library and recent run activity |
| Automotive competitor coverage dashboard-2.png | Competitor coverage exceptions, feed state and retry |
| AutoSpy target dealer selection screen-3.png | Directory results beside rooftop preview |
| AutoSpy vehicle coverage matrix-4.png | Dealer-by-VIN matrix with readable qualification states |
| High-end Silverado dealer price ladder-5.png | Vehicle artwork beside the ladder, deep green in-order store row, prices and last observed changes |
| Automotive private demo review dashboard-6.png | Share readiness, expiry, copy and revoke |
| Silverado #3_ $1,500 dealer savings-7.png | Offer headline, vehicle hero and clear price comparison |
| AutoSpy target dealer setup-8.png | Confirm dealer, OEM, address and internal contact |
| Silverado match quality review-9.png | VIN inspection, original offer, equipment and unknown terms |
| Luxury dealer eligibility table-10.png | Eligibility by listing, clear distinction between qualifying and missing matches |
| Chevrolet competitor mapping dashboard-11.png | Radius control, competitor list beside map, numbered pins and a distinct target rooftop |
| AutoSpy Demo Studio_ Generate preview-12.png | Illustrated output tiles, executive brief options and run summary |
| AutoSpy dealer review dashboard-13.png | Dealer preview and export controls |
| Chevrolet vehicle selection dashboard-14.png | Vehicle rows, selection count, summary and visible next action |
| Morning AutoSpy dealer decision brief-15.png | Editorial masthead, vehicle hero, Review / Hold / Feature and coverage band |
| Silverado moved to #3 offer-16.png | Editorial offer hero and direct path to VIN evidence |
| AutoSpy demo generation progress-17.png | Build activity, active stage and progress |
| AutoSpy Demo Studio Preview Retry-18.png | Failed output, available outputs and retry |
| Morning AutoSpy_ Silverado slips to #3-20.png | Price move as the main headline, report evidence and full vehicle image |

## Visual acceptance

Compare each rendered state against the applicable reference at desktop and verify mobile reflow. Check composition, typography, palette, spacing, iconography, artwork and data legibility. Review generated PNGs at their native sizes, including the longest supported names and maximum selected rooftop count. Clearly label sample values. Show rank movement only when comparable historical ranks exist. Use verified inventory images where present and label illustrative vehicle imagery.

The 29-view browser matrix checks reachability and rendering. The owner has raised the visual target to **96%**. Reachability is not a fidelity score. Compare every applicable supplied reference composition at native desktop/portrait size and mobile reflow. Proposed scoring per view: composition 25, typography 20, palette 10, spacing 15, artwork 20, iconography 10. Require at least 96/100 on every view and separately pass all functional, privacy and data-truth gates. Record screenshot pairs, viewport, exact commit and reviewer; do not infer a score from passing CI. Use current rank, not rank movement, unless historical rank evidence exists. Use a neutral expired page for denied tokens: no dealer identity or sample claims can be recovered from a refusal. Until rights-cleared OEM artwork is available, use a text masthead, not a fabricated logo. Existing sample vehicle images remain illustrative and must never substitute for another VIN or a live vehicle.

Wave 2 adds the Listing Eligibility desktop/mobile route and original offer/equipment/unknown-terms sections. The eligibility table uses only watched snapshot rows, separates delayed and absent sources, and never equates a qualified build with a verified offer. Competitor photography is unavailable in the current snapshot: a neutral vehicle icon is deliberately used instead of borrowing the subject vehicle's image. Replace it only with approved listing-specific artwork. The reference's public-link icon is adapted to an internal evidence link because the snapshot does not contain an authorized original listing URL.

Wave 3 adapts the competitor list/map and active-vehicle evidence layout to the uploaded admin reference screens. Radius is visible in all selection views and does not silently remove selections. Geographic tiles are used only when the existing map configuration permits them; the schematic fallback remains explicitly labeled. A dedicated pull-request workflow captures the fixture matrix with outbound browser requests blocked, no production credentials, and checks for missing render text, page errors, broken images and mobile document overflow. Captures are review artifacts, not a 96% score. Geographic tiles, licensed OEM artwork and live evidence are outside this offline proof.

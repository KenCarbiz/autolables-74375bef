# OEM sticker visual verification

The target is the look and feel of the real OEM label: paper geometry, proportions, logo/header, typography, columns, MSRP/options, fuel/emissions and safety panels. AutoLabels must still identify every generated document as a reproduction. The reproduction notice, separate Passport QR and honest unavailable states are intentional differences. An original label should be stored and served separately, unchanged.

## Coverage reviewed at AutoLabels #89

| Source group | Layouts | What can be claimed now |
|---|---|---|
| Cataloged MY2026 factory examples | Alfa Romeo Giulia, Aston Martin Vantage, Bentley Continental GT, Buick Envista, Cadillac Escalade IQL, Chevrolet Silverado 2500 diesel, Chrysler Voyager, Dodge Durango, Ford F-250 diesel, GMC Sierra 3500 diesel, Genesis GV80, Honda Odyssey, Hyundai Tucson, Jeep Wrangler, Kia Sorento, Lamborghini Urus, Lincoln Nautilus, Maserati GranTurismo, Mitsubishi Outlander Sport, Ram 2500 gas/diesel, Rolls-Royce Spectre, Subaru Forester | 23 catalog references and approved layouts. Re-run visual proof with originals and actual production routing. |
| Cataloged online copies | INFINITI QX60, Nissan Pathfinder, Lexus RX 350, Toyota 4Runner | Use an original when available. QX60 and Pathfinder use separately approved masters; verify those routes, not just the alternate catalog renders. |
| Cataloged MY2025 references | Fiat 500e, Volvo XC60 | Only MY2025 references. Do not treat a same-make route for a later year as parity proof. |
| Owner-supplied raster references | Mercedes EQS EV, Mercedes GLA gasoline | Compare both raster assets without claiming that the wrapper proves OEM paper size. Gas and electric saved-data PDF proofs are separate from the comparison. |
| Approved masters in addition to the catalog | Hyundai Santa Fe Hybrid, Jeep Grand Cherokee 4xe, exact Ford Transit configuration | Check the production master output against its input source. |
| Built but pending approval | Mitsubishi Outlander, Chrysler Pacifica PHEV masters | Do not use built status as release evidence. |
| Requested but not built | Ford F-250 gas, Chevrolet Silverado 2500HD gas, GMC Sierra HD gas | Obtain and verify the correct retail label if not yet verified. Never substitute a diesel or altered-commercial label. |
| Generic brand themes only (no catalog layout) | Acura, Audi, BMW, Land Rover, Mazda, Porsche, Tesla, Volkswagen | Do not describe these as verified OEM layout matches; source actual labels before building them. |

A same-fuel brand fallback is not same-body, same-model-year, or same-regulatory-class evidence. CARB-panel catalog layouts now require an exact approved configuration rather than inheriting across models. For example, a Ram 1500 must not receive the Ram 2500 CARB panel. A matched catalog layout or green structural tests do not demonstrate visual parity.

## Release proof for each layout variant

1. Retain the unaltered OEM original, the source type, applicable model year, body and fuel/regulatory class. Record which original information is unsupported by saved data. Use original OEM typography/art only where sourced and approved.
2. Compare a same-VIN/reference-filled render to the original at print size, with an overlay and per-zone review. Document all meaningful differences rather than masking them except for intentional AutoLabels additions; verify column alignment, sizing, and legibility. Do not report physically verified page dimensions for a cropped raster.
3. Separately export a production-route PDF from a saved listing without a sample override. Verify fuel/regulatory class, actual saved values, the reproduction notice, and that price math, options, VIN, barcode and QR agree with the record. Compare another representative model/year for any automatic fallback to be marketed as OEM-like. No paid enrichment is needed for fixture proof.
4. Hold a batch where the appropriate reference or actual export is missing. Record known limits such as font substitutions, missing warranty or parts content, or fuel-cost figures that use a dated current estimate rather than the original label. Do not guess facts just to fill a region.

The opt-in evidence harness covers every catalog entry. Place the unaltered source files in its `reference-pdfs` inputs and set `OEM_TEMPLATES_EVIDENCE_DIR`; `OEM_TEMPLATES_ONLY` selects IDs for a targeted run. The side-by-side harness uses a sample override, so its images do not replace the production-route export and review. Neither this audit nor the harness publishes a customer document.

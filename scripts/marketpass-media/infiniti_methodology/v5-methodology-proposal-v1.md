# V5 methodology proposal (proposal only; the gate is unchanged)

Machine-readable form: `v5-methodology-proposal-v1.json`. Nothing here changes `load_oem_dimension_intake`, writes an intake, or sets a tolerance.

## Why
The current trial fails on four counts, not one: front overhang has no printed source; tyre radius has no printed source (designation only);
the gate reads one git-tracked document and the OEM brochure bytes are not committed; no registered reviewer exists. No single OEM document prints every field.

## Proposed rules
1. **Multiple documents.** Each field cites the 2027 QX60 OEM document that prints it (brochure, specification page, press kit, dealer-portal drawing, VIN sticker).
   Geometry fields (wheelbase, length, width, height, track) want two independently authored sources where two exist; disagreement is recorded, never averaged.
2. **Independent review.** A registered reviewer who is neither generator nor owner re-reads every field against the original.
3. **Private originals.** Where licensing or size prevents committing a document, hold it privately and hash-verify it. The repository carries a pin record
   (digest, size, host, retrieval date, licence note, storage class) and the reviewer attests the private bytes hash to the pin.
4. **Exact binding.** Every field names document, page, location, printed text, unit, measurement definition and trim/wheel binding.
5. **Three classes, never blended:** printed, derived (formula and standard cited), measured (same-VIN protocol). Derived and measured values are never labelled OEM printed.
6. **No platform twin.** No Pathfinder or other proxy may satisfy OEM evidence. A source qualifies only if its subject is the INFINITI QX60 and its model year is 2027;
   QX60 2022-2026 documents and the Pathfinder NHTSA figures are non-OEM context. Enforced by `methodology_checks.source_violations`, with tests.

## Field definitions
| Field | Measurement definition | Allowed classes | Today |
| --- | --- | --- | --- |
| wheelbase_m | front to rear wheel centre, side view | printed, measured | 114.2 in, brochure p73; newsroom figure found is MY2026 (context) |
| length_m | overall; say whether the plate bracket is included | printed, measured | 198.0 in p73; press kit 198.1 / 198.5 with bracket |
| width_m | body width without mirrors (about 86 in with mirrors is a different quantity) | printed, measured | 78.0 in p73 |
| height_m | ground to highest body point; state whether rails are included | printed, measured | 69.7 in p74 |
| track_m | tyre centreline to tyre centreline; front and rear separate | printed, measured | 66.9 in front p73, rear p74 |
| front_overhang_m | front axle centreline to forwardmost body point in plan | printed, measured | no printed source |
| tyre_radius_m | defined per record: nominal unloaded, static loaded or rolling | derived, measured (never printed unless a document prints a radius or overall diameter) | designation only |

## Tyre designation, plainly
A printed designation such as 255/50R20 does not print a radius. The nominal radius, (255 x 0.50 + 20 x 25.4 / 2) = 381.5 mm, is a **derivation** from the
designation's conventions: not printed, not measured. The real overall diameter depends on rim width, inflation, load, wear and the maker's tolerance, so the loaded
or rolling radius differs from it by an amount the designation does not bound. Proposed treatment: record it as `derived` with formula and source page; never count it
as OEM printed; accept it for the pilot's wheel geometry only under an explicit owner decision that names the tolerance (none is invented here); prefer, in order,
a printed overall diameter for the exact tyre, the measured rolling radius on the same VIN, then the derived nominal.

## Measured same-VIN path (any missing field)
Calibrated instruments with certificates; stated datums; three independent repeats with re-setup; an uncertainty budget combined and expanded with the coverage factor
stated; an independent registered reviewer; recorded artefacts with digests. See `physical-measurement-protocol-v1.md` and the JSON template. A measurement is evidence
for one VIN on one day, never OEM printed and never a statement about the model line.

## Owner decisions
v5m-1 approve the methodology as the basis for a later gate change; v5m-2 accept a derived nominal tyre radius (naming the tolerance) or require printed or measured;
v5m-3 authorise the Harte measurement (stock confirmed first) and name the independent reviewer.

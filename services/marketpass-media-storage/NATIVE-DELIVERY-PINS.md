# MarketPASS native delivery: expected-pins contract (`mp-native-delivery-pins-v1`)

Producer authority: `native-delivery-authority.mjs`. Suite: `test-native-delivery-authority.mjs`, which uses synthetic fixtures only.
There is no route, no credentials, no storage write, no generation, no dispatch and no activation. Every result carries `publicationAuthorized: false`.

## What it answers
`deriveExpected(evidence, nowMs)` returns one of two results:
- `{ok: true, expected, pinsDigest}`.
- `{ok: false, reason, fallback}`.

`expected` has exactly the shape that `validateCrossPlatformArtwork(raw, expected, now)` requires. AutoFilm's consumer (`readContext`, see carbizken/autofilm-starter-4d8f66db#1098) can therefore use it as its independent authority. The consumer then compares the signed reference against it and gets bytes only through the private gateway.

`pinsDigest` is SHA-256 over the canonical JSON of the pins, with keys sorted. Both sides can log and compare it without exposing the pins.

## Evidence
The trusted server ports assemble the evidence. The response is never an input.

| Input | Source |
| --- | --- |
| VIN decode facts | — |
| Inventory stay and custody | — |
| Registry head | `artworkId`, `headRevision`, `supersededBy`, `approved` |
| Revocation set | A `Set` of digests |
| Historical gate | `loadHistoricalDigests` |
| Policy | Super Admin and rooftop |
| Revision fence | — |
| Transport proof | From the fixed producer origin |

## Refusal rules
Each rule has a planted test.

- **Exact native output.**
  - Only `wide-16x9` at exactly 1920×1080 is accepted.
  - The 2560×1440 calibration canvas, any `calibration: true` rendition and any other size are all refused. Nothing is resized, cropped or regenerated.
- **Exact configuration for new vehicles.**
  - These must match exactly: model year, make, model, trim, paint, roof and wheel.
  - The exterior appearance SHA and the full configuration SHA must also equal the VIN's.
  - Any mismatch is refused. There is no brand default.
- **Used and CPO vehicles.** These take `actual-enhanced` photography of the same VIN only. `representative` is refused for them.
- **Composition.**
  - Lighting is `daylight` or `dusk`.
  - Position is `center` or `right`.
  - Layout is one of the eight approved layouts. The authority will not construct without exactly eight.
- **Provenance.**
  - The artwork must be the current approved registry head and not superseded.
  - Its object, composition and source must not be revoked.
  - No digest may be in the historical refusal set, and that set must be loaded.
- **Permissions.**
  - Super Admin must enable MarketPASS, and the rooftop may only narrow that.
  - A Customer Room or Inventory grant never substitutes for MarketPASS.
- **Honest fallback.** An unmatched or refused vehicle returns `fallback`:
  - `actual-vin-photo` when VIN photography is authorized.
  - Otherwise `neutral-scenery`.

## Coordination
Composition pins (lighting, position, layout, registry revision) are enforced here. The shared `marketpass-artwork-1.0.0-candidate` response does not carry them. Carrying them on the wire, and tightening `cross-platform-artwork.mjs` `wide-16x9` to exactly 1920×1080 with no representative artwork for used vehicles, are shared-contract changes. They come as a separate coordinated PR, after agreement on #239.

# MarketPASS camera authority

Governing visual composition contract: `KenCarbiz/marketpass-artwork@9fa920f588501a066151f4467d9970898c1a6c1a`, `manifests/composition-calibration-v1.json` (sha256 `6565f821c9d845a8686f59705a39fa870e14a1b9df57bc5e5974e13973201de1`). It leaves physical calibration values pending; the design targets below are proposed design specifications, not measurements.

## Separate cameras

| Camera | Database profile | Compositions | Design targets | Authority |
|---|---|---|---|---|
| MarketPASS Signature | `mp-locked-straight` | MP-01 to MP-04 | 38 deg from head-on, 0.65 m, 70 mm full-frame equivalent, roll 0, wheels 0, driver-side front three-quarter nose left (owner final photographic handoff 2026-12-17 22:13; owner directives 2026-12-18 and 2027-01-01; supersedes 0.61 m of Ken 2026-12-15 11:37; history in `scripts/marketpass-media/marketpass-virtual-scene-contract-v1.json`). Distance and pitch come from the virtual geometry. | Ken sets the targets; one Super Admin proposes them, a different Super Admin certifies them |
| Retail Signature | `ri-signature-straight` | RI-01, RI-03 | None assigned. The prior retail proposal (30 deg, 1.25 m, 70 mm) is history and is used only for labelled previews. | Same process, its own revisions; nothing inherited from MarketPASS |
| Retail Sport | `ri-sport-turned` | RI-02, RI-04 | None assigned; needs a non-zero steering angle | Same process, its own revisions |
| Customer Room | none | premium-hero-v1, v2 | Held | Independent; not derived from any camera above; no table or function here can set it |

## Rules enforced in SQL (proposed `20261215200000_marketpass_camera_design_authority.sql`)

1. **Immutable revisions.** `mp_camera_design_targets` keeps numbered revisions pinned to the governing contract commit and digest and to the virtual scene contract digest. A revision is never edited or deleted. Its status only moves forward: proposed, then certified or rejected; certified, then superseded.
2. **Independent certification.** `mp_admin_certify_camera_targets` refuses the revision's author and needs an evidence digest (the reproduced virtual scene packet). Certifying a new revision supersedes the old one and returns the camera to pending until it is recalibrated.
3. **Geometry lock.** A camera profile can only be calibrated to exactly its certified angle, height, lens and steering, whether through the Super Admin function or a direct write. Without certified targets it cannot be calibrated at all.
4. **No rooftop overrides.** Rooftop users cannot propose targets or set geometry. Rooftop studio, media-preference and Customer Room settings reject any document that carries geometry keys, at any depth.
5. **No provider overrides.** A provider request carries exactly the adapter's fields, with the certified calibration fingerprint as its only camera input. An answer that differs is rejected (`generation-provider-adapter.mjs`).

## Placement and native profiles

The centred and right placements and every native canvas (desktop, hidpi, tablet, mobile, ultrawide) use the same camera position, direction and lens. Only the image window moves, by lens shift, so the vehicle's projection differs by a pure translation. `marketpass_virtual_scene.py` proves this for every profile and reports the per-profile horizon, ground line, contact points and sky clearance.

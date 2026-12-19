# First private INFINITI MarketPASS QX60 candidate (mock-only)

Standing: mock-only, not certified, satisfies_real_gates false. Nothing was dispatched, charged or approved.

- Prompt pair `81598c771855`: MP-G01 dusk `f2ec6f415450`, MP-G02 daylight `4ecefbafd22d`; only the lighting section differs; accepted in principle; final owner approval pending.
- Canvas 2560x1440 (private calibration only, owner Option A); MP-G02 owner-selected private calibration canvas (#239 comment 7871614153); destination sizes unchanged.
- Camera 0.65 m, 70 mm, 38 deg, pitch 0, roll 0, straight wheels; background pair: MP-G02 daylight master and its derived MP-G01 dusk.
- Mock run `802e1e13d7a7`; QC automated pass; overall hold (photorealism needs the independent reviewer); every bad fixture rejected.
- Cost estimate: 2 items, 6 attempts planned, worst case 1350 cents (ceiling 6000); provider-unconfirmed; real spend 0.

## Evidence closure

| VIN | Rank | (a) Identity | (b) Stock / rooftop | (c) Paint / wheel | (d) V5 |
|---|---|---|---|---|---|
| 5N1AL1HZ6VC346379 | primary | owner-held copy, main transcription unreviewed | 5N1AL1HZ6VC346379 listed at George Harte INFINITI; not confirmed | XKJ candidate; 20 in machined tinted clear, design unpinned | proxy non-OEM; V5 open |
| 5N1AL1F83VC332112 | secondary | separate owner upload, unreviewed machine transcription (no main transcription) | 5N1AL1F83VC332112 listed at Kelly INFINITI; not confirmed | QBE candidate; 20 in machined dark silver, design unpinned | proxy non-OEM; V5 open |

## Required before a real run

- calibration-V5-oem-dimensions-from-pinned-evidence (external evidence): the gate needs one pinned OEM document printing every dimension; the owner-adopted QX60 proxy is non-OEM and cannot satisfy it (supply the document or decide a gate change)
- calibration-V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author (Ken): no reproduction record by a registered active reviewer distinct from the registry generator (scene author) and owner
- calibration-V7-owner-authorization-for-a-private-calibration-candidate (Ken): V7 is the owner's authorization of these scene digests for a private calibration candidate; it clears that one calibration gate. Even with V7 and prompt acceptance, non-mock runs stay locked in this build until the runner scope, spend authorization, accounts and the live switch are in place
- calibration-canvas-records-active (Ken): the active MP-G01 records are on mp-ref02-desktop; the proposed mp-ref02-desktop-hidpi records stay alongside them, inactive, until the owner adopts them
- mp-g01-prompt-accepted (Ken): the pair is accepted in principle (#239 comment 7871693720) but final owner approval of the freeze-candidate digests f2ec6f415450 (MP-G01) and 4ecefbafd22d (MP-G02) is pending; no provider may receive the prompts until then (pair digest 81598c771855
- runner-scope (Claude): Claude, after prompt acceptance: a calibration-only plan builder that admits exactly this item with the accepted prompt digest (pilot batch controller); the commissioning dry run reads the accepted prompt digest instead of the constant False
- accounts (Ken): owner: no owner account id in the registry roles; reviewer: no reviewer account id in the registry roles; generator: no generator account id in the registry roles
- provider-price (external evidence): provider price is an unconfirmed estimate
- provider-project (Ken): a dedicated OpenAI project with a spending limit at or below $60 and project-scoped keys (P2) is not in place
- staging (Ken): the hosted migrations, applied with generation mode disabled under their own authorization (P8), are not applied
- live-provider-change (Ken): REAL_DISPATCH_ENABLED is false and the worker accepts only a mock provider; going live needs a reviewed code change and written authorization (P9)
- owner-authorization (Ken): no owner authorization (mp_generation_authorize, seven days at most) covers this plan; the pair's worst case is 1350 cents at a provider-unconfirmed price; the mock runner refuses any spend authorization
- official-logo-file (Ken): the sign zones stay blank until the official INFINITI logo file is supplied and pinned by sha256 (D8 option 1)

# First private INFINITI MarketPASS QX60 candidate (mock-only)

Standing: mock-only, not certified, satisfies_real_gates false. Nothing was dispatched, charged or approved.

- Prompt pair `c1d07d6bb923`: MP-G01 dusk `d2fa82abfd1c`, MP-G02 daylight `fecfab4eecd9`; only the lighting section differs; both unaccepted.
- Canvas 2560x1440 (private calibration only, owner Option A); MP-G02 proposed pending owner canvas adoption; destination sizes unchanged.
- Camera 0.65 m, 70 mm, 38 deg, pitch 0, roll 0, straight wheels; background pair: MP-G02 daylight master and its derived MP-G01 dusk.
- Mock run `d8879f85a731`; QC automated pass; overall hold (photorealism needs the independent reviewer); every bad fixture rejected.
- Cost estimate: 2 items, 6 attempts planned, worst case 1350 cents (ceiling 6000); provider-unconfirmed; real spend 0.

## Evidence closure

| VIN | Rank | (a) Identity | (b) Stock / rooftop | (c) Paint / wheel | (d) V5 |
|---|---|---|---|---|---|
| 5N1AL1HZ6VC346379 | primary | owner-held copy, unreviewed | 5N1AL1HZ6VC346379 listed at George Harte INFINITI; not confirmed | XKJ candidate; 20 in machined tinted clear, design unpinned | proxy non-OEM; V5 open |
| 5N1AL1F83VC332112 | secondary | owner-held copy, unreviewed | 5N1AL1F83VC332112 listed at Kelly INFINITI; not confirmed | QBE candidate; 20 in machined dark silver, design unpinned | proxy non-OEM; V5 open |

## Approvals still required

- prompt-acceptance: no provider may receive the prompt pair until the owner accepts the frozen pair digest c1d07d6bb923
- mp-g02-canvas: Option A covers MP-G01 only; the MP-G02 daylight draft uses 2560x1440 only as proposed pending owner canvas adoption
- reviewer-and-accounts: generator, independent reviewer and owner must be three distinct registered accounts; V6 reproduction and the photorealism review have no reviewer
- v7: the runner refuses every non-mock run until V7 owner authorization is recorded for these scene digests
- spend: no spend authorization exists; the pair's worst case is 1350 cents at a provider-unconfirmed price, and the runner refuses any spend authorization in mock mode
- live-switch: REAL_DISPATCH_ENABLED is false and the worker accepts only a mock provider; going live needs a reviewed code change and written authorization
- official-logo-file: the sign zones stay blank until the official INFINITI logo file is supplied and pinned by sha256 (D8 option 1)

## Evidence gates

- V5: the gate needs one pinned OEM document printing every dimension; the owner-adopted QX60 proxy is non-OEM and cannot satisfy it (supply the document or decide a gate change)
- provider-price: the planning price is web-retrieved and unconfirmed

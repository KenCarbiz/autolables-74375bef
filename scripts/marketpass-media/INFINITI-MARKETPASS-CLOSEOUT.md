# INFINITI MarketPASS closeout — issue #239

Development only. This is the first C7 review projection increment; not artwork certification or product activation.

Run from `scripts/marketpass-media`:
```sh
python infiniti_marketpass_closeout.py
python -m unittest test_infiniti_marketpass_closeout
```
The script freshly derives the existing six-layout ledger, verifies the committed calibration contract, and projects MP-G01/MP-G02 only. It is not a trusted runtime asset resolver. A changed owner target, active calibration state, or transformation policy requires review. No changes to approved output dimensions, design targets, existing ledgers or backend machinery.

## Next acceptance matrix (not yet executed)
| Case | Required result |
|---|---|
| MP-01/02 and MP-03/04 | Independent center/right slots, standardized camera, dusk/daylight |
| Native output | Exact pinned destination size; calibration-only never delivered or counted |
| New VIN | Exact reviewed model-year/revision, trim, paint, wheel and appearance identity; no representative substitution |
| Missing/stale evidence | Explicit unavailable state; no historical/other-OEM fallback |
| Used/CPO | Authorized actual vehicle photo from current inventory stay; no factory substitution |
| Five approved templates | All consume the same verified asset resolution; preserve approved design |
| Rooftop settings | Respect physical-store identity, tenant boundaries, new/used preferences and inherited defaults |
| Seasonal mode | Use only approved available seasonal variant; no unauthorized generation |
| Revision | Preserve immutable artwork and audit trail; stale revisions refused |
| Cross-destination | Inventory and Customer Room do not inherit MarketPASS camera or outputs |
| Runtime activation | Disabled until separate approval and staging proof |

## Sources
#233 (owner camera target and supersession), #235 (historical recovery and readiness), #237/#238 (calibration scope and safety), #117/#135/#167 (matching/binding), #199/#221 (integrated development). Issue #176 (existing VIN references), #239 (parallel work lanes).

The next increment is C8: validate the actual renderer and admin projection interfaces before wiring. No live or paid actions authorized. The Claude artwork lane has been posted on #239; acknowledgement is still required.

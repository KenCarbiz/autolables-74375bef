# Instant VIN: 100-VIN physical dealership test matrix (PLANNED, not run)

Status: **planned. No row below has been executed.** Every result column is empty
on purpose. Results are recorded only from a real scan at the dealership, by the
person who did it, with the date. Nothing here is a measurement.

Before row 1:

- Reconcile the live authorization with what was approved. The read on 22 December 2026 showed
  `instant_vin_authorization`: enabled, 100 pulls a month in total and 100 per tenant.
  Only one tenant has `instant_vin.enabled`. No pulls had been made.
- Confirm which approval covers this matrix. **A full run of every row spends up to 72 paid
  pulls** (rows marked `paid`). The other 28 must spend none.
- Apply nothing hosted without Ken's per-operation approval. That covers:
  - the claim-ledger SQL (`supabase/proposed/instant_vin_decode_claims.sql`);
  - the edge function deploys;
  - the INSTANT_VIN_SESSION_KEY and INSTANT_VIN_SISTER_SECRET secrets, which Ken enters.
- Use one employee account per device, and record it in the `who` column.
- After each paid row, read the claim ledger (or `instant_vin_pulls` before the ledger exists).
  Write the decision and status in the `ledger` column.
- Compare the result with the vehicle's own Monroney label where one is in the car, or with a
  photo of it. Never compare it with another decode.

Columns for every row: `#`, `group`, `vehicle (make / model / year / powertrain)`,
`VIN source`, `device`, `who`, `expected`, `actual state`, `first-preview ms`
(stopwatch or `timings_ms.total`), `PDF ms`, `ledger`, `label comparison`
(base / options / destination / total / MPG / CO2 / GHG / smog / NHTSA,
each = / ≠ / n.a.), `notes`, `date`.

## Groups

| Group | Rows | Paid? | Purpose |
| --- | --- | --- | --- |
| A. Harte INFINITI new, label in the car | 1-20 | paid | Content accuracy against the real label, QX50/QX55/QX60/QX80, every trim on the lot, AWD/RWD |
| B. Nissan / INFINITI trade-ins, label photo available | 21-30 | paid | Older model years (2016-2024), brand master on other years |
| C. Other makes on the lot (trade-ins) | 31-50 | paid | One per make in the coverage matrix where possible: Toyota, Honda, Ford, Chevrolet, Hyundai, Kia, Subaru, Jeep, Ram, GMC, Lexus, Acura, BMW, Mercedes-Benz, Audi, VW, Mazda, Tesla, Volvo, Land Rover |
| D. Powertrains | 51-62 | paid | 3 hybrid, 3 plug-in hybrid, 3 EV, 3 diesel (pickups), chosen from whatever is on the lot or service drive |
| E. Long equipment lists / packages | 63-67 | paid | QX80 Autograph, a loaded pickup, a luxury SUV with 4+ packages |
| F. Makes the matrix says are refused | 68-72 | paid* | Mitsubishi, FIAT, Alfa Romeo, Maserati or any refused make in reach. *Expected `unsupported`; record whether a pull was spent (it should be, the decode happens before selection) |
| G. In-stock VINs | 73-80 | no | A car in this rooftop's inventory: expected `match` and the existing inventory workflow, **no** decode, ledger unchanged |
| H. Duplicate and reuse | 81-88 | no new pull | Re-scan of a row A VIN within 30 min (expect `recently_decoded`, confirmation dialog), Save PDF / Print / Share from an open report (no new pull), two phones scanning one VIN at once (one pull), enrich after a deferred preview |
| I. Scanner conditions (rows reuse group A/G vehicles) | 89-96 | no new pull | Dashboard plate through glare, low light / night lot, dirty plate, door-jamb label, windshield barcode, an unrelated barcode (tire/parts sticker) in frame, an O/0 or I/1 lookalike, cancel mid-decode |
| J. Permissions and switches | 97-100 | no | Camera permission denied then granted, emergency stop on (expect `Instant VIN is paused.`, no pull), rooftop switch off, an employee from another rooftop |

## Rows

Fill one table per group. Group A is shown in full as the template; repeat the
same columns for B-J.

| # | vehicle | VIN source | device | who | expected | actual state | first-preview ms | PDF ms | ledger | label comparison | notes | date |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | INFINITI QX60 (new, on lot) | dashboard plate (iOS) | iPhone | | complete or partial; 1 pull | | | | | | | |
| 2 | INFINITI QX60 (new, on lot) | dashboard plate (web) | iPhone Safari | | complete or partial; 1 pull | | | | | | | |
| 3 | INFINITI QX50 | door jamb label (iOS) | iPhone | | 1 pull | | | | | | | |
| 4 | INFINITI QX55 | windshield barcode (iOS) | iPhone | | 1 pull | | | | | | | |
| 5 | INFINITI QX80 | typed VIN (Vehicle Center) | desktop | | 1 pull | | | | | | | |
| 6-20 | remaining new INFINITI on the lot, one per trim/drive | mixed | mixed | | 1 pull each | | | | | | | |

## Pass criteria (decided before the run, not after)

**Cost**
- Paid pulls equal the number of distinct paid rows (A-F).
- Groups G-J add zero.
- Every ledger row is settled; none is left `pending`.

**Latency**
- First-time preview: median under 5 s and p95 under 7 s across A-E. Time it from the scan
  accept to the sticker on screen.
- Session PDF: under 1 s.

**Accuracy**
- Base, destination and total match the label on every row in A where a label is present.
- Each option name and price either matches or is listed as a known naming difference.
- EPA and NHTSA match the label, or say unavailable or ambiguous. A guessed value is a failure.

**Honesty**
- No row shows a fabricated or zero value for missing data.
- Every refused make says unsupported.

**Scanner**
- Groups I and J behave as written.
- No accepted VIN differs from the plate.

A failure on any criterion blocks activation beyond the pilot until it is fixed and the
row is re-run.

# Instant VIN latency: what was actually measured (23 December 2026)

Measured in the development container, not in production. Nothing below was
measured against the paid NeoVIN API, a deployed edge function or a real phone.

## Measured (real code, real network where stated)

| What | How | n | p50 | p95 | p99 |
| --- | --- | --- | --- | --- | --- |
| Live NHTSA lookup (`lookupNhtsaSafety`, api.nhtsa.gov) | 20 real vehicles, sequential, from this container | 20 | 295 ms | 765 ms | 1,035 ms |
| Renderer: layout + SVG preview (QX60 fixture) | `buildRenderLayout` + `layoutToSvg`, warm | 25 | 3.6 ms | 11.8 ms | |
| Renderer: full pipeline incl. PDF (QX60 fixture) | `runRenderPipeline`, warm | 25 | 12.5 ms | 30.2 ms | |
| fueleconomy.gov | every request during the session | | 503 "Site Down for Maintenance" | | |

The EPA outage was real. It is why the preview never waits on EPA beyond the
enrichment budget, and why the local EPA index (`instant-vin/epaIndex.ts`,
built offline from vehicles.csv) exists. The index is not wired to storage yet.

## Harness (real service, partly modelled network)

`scripts/instant-vin/latency-harness.ts` runs the real `runInstantVin`.

**Real:**
- composition;
- the preview renderer and the PDF pipeline;
- AES-GCM session sealing and opening;
- live NHTSA calls.

**Modelled, so these are not measurements:**
- NeoVIN latency (log-normal, sigma 0.35, capped at the 4.5 s timeout);
- Supabase auth (median 110 ms);
- each DB round trip (median 45 ms);
- EPA (median 900 ms, sigma 0.5, capped by the 1.5 s enrichment budget).

The AutoFilm-to-auto(LABELS) hop is not included. n = 40 per row.

| NeoVIN median (modelled) | first-time preview p50 | p95 | p99 | session PDF p50 | p95 | EPA deferred | NHTSA deferred |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1,500 ms | 2,801 ms | 4,452 ms | 5,692 ms | 216 ms | 276 ms | 5/40 | 4/40 |
| 2,500 ms | 3,900 ms | 5,434 ms | 6,197 ms | 196 ms | 266 ms | 5/40 | 2/40 |
| 3,500 ms | 4,967 ms | 6,269 ms | 6,327 ms | 188 ms | 297 ms | 8/40 | 7/40 |

Reading:
- The first-time median target (under 5 s) holds **only if NeoVIN's real median is about
  3.3 s or less**, plus the hop.
- The p95 target (under 7 s) holds in every modelled row.
- The repeat target (under 1 s) holds for a session PDF: about 0.2 s here.
- Real figures come from `instant_vin_request_metrics`, once the proposed SQL is applied, and
  from the physical test matrix.

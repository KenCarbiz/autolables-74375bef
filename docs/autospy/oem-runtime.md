# AutoSpy OEM runtime (Chevrolet and INFINITI)

Status: development candidate. Nothing here is installed on a hosted database, deployed or switched on.

## What changed

The authenticated V2 path (live pricing read, response lease, morning reports, in-app inbox, nightly collection scope) used to accept only `CHEVROLET`. It now accepts an OEM only when all of the following hold for that exact OEM:

1. The OEM is in the registry `src/lib/autospy/oemRuntime.ts` (`CHEVROLET`, `INFINITI`). Anything else is refused before authentication.
2. The server environment carries that OEM's own keys (table below). INFINITI never reads Chevrolet's keys.
3. The caller's capabilities include the OEM (rooftop entitlement) and the SQL authority checks pass for that tenant, physical store and OEM.
4. SQL returns a runtime basis from `autospy_v2_oem_runtime_candidate(oem, contract, decoder)`:
   - `CHEVROLET`: its original path, unchanged.
   - `INFINITI`: a current, unrevoked row in `autospy_v2_oem_runtime_certification_candidate` for exactly that contract and decoder revision.

A browser may name the OEM as part of the scope it asks for, the same way it names a store. That selects what is checked; it never establishes support.

## Environment keys (all default off)

| | Chevrolet (unchanged) | INFINITI |
| --- | --- | --- |
| OEM runtime switch | none (original path) | `AUTOSPY_OEM_INFINITI_RUNTIME_ENABLED` |
| Live read | `AUTOSPY_LIVE_CHEVROLET_READ_ENABLED` | `AUTOSPY_LIVE_INFINITI_READ_ENABLED` |
| Licensed contract | `AUTOSPY_V2_CERTIFIED_CONTRACT_REF` | `AUTOSPY_V2_INFINITI_CONTRACT_REF` |
| Decoder revision | `AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION` | `AUTOSPY_LIVE_INFINITI_DECODER_REVISION` |

Pilot worker: `AUTOSPY_V2_PILOT_OEM` (default `CHEVROLET`). Shared: `AUTOSPY_RELEASE_ENABLED`, `AUTOSPY_V2_MORNING_REPORTS_ENABLED`, `AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED`.

## Certification record

`supabase/proposed/autospy_oem_runtime_certification.sql`. Owner-written only; no application role can read or write it.

- One live row per OEM; a replacement requires revoking the previous row first.
- Append-only: the only permitted update is a single revocation. Expiry cannot be extended in place; maximum life is 180 days.
- Requires the SHA-256 of a reviewed evidence manifest, at least three expected-match VINs and at least one expected-mismatch VIN. The hash binds the row to a manifest; it does not prove the manifest is accurate.
- The bridge response and the lease are bounded by the certification expiry. Revocation stops reads, leases and nightly scope on the next statement.
- For a certified OEM the bridge fingerprint includes the certification record and its decoder, and the lease recomputes it from the current record. A packet read under certificate A is refused after A is revoked, including when certificate B is installed for the same contract or a different decoder. Chevrolet's fingerprint is unchanged.
- A non-Chevrolet nightly plan fingerprint includes the certification, so a plan approved under one certification does not carry over to another.

**Do not insert a certification row from synthetic fixtures.** A real INFINITI row requires licensed archived decoder responses checked against independent build or window-sticker evidence for distinct VINs, including meaningful equipment differences that must fail. Those samples do not exist in this repository.

**INFINITI evidence (Dec 13 2026).** Ten INFINITI-issued informational sticker copies (watermarked "Unofficial Copy", accepted by the owner as evidence and labelled `oem_informational_copy`) were compared with same-day NeoVIN decodes; the comparison is pinned in `src/lib/autospy/infinitiDecoderEvidence.test.ts`. The owner chose a scoped certification: trim, total MSRP and destination (10 of 10 exact). NeoVIN option codes were wrong on 4 of 10, so `OEM_RUNTIME.INFINITI.decoderOptionCodes` is false and the evidence bridge never builds an INFINITI exact-build match from them; MSRP-adjusted context still applies. Build the manifest with `scope: ["trim","msrp","destination"]`; the PDFs and raw decoder responses stay in private evidence storage, not in this repository.

## Install order (proposed SQL, scratch only today)

`autospy_accountability_authority.sql` → `autospy_oem_runtime_certification.sql` → `autospy_live_inventory_bridge.sql` → `autospy_live_dashboard_lease.sql` → (baseline advance, own-price receipt admission, grant lifecycle) → `autospy_v2_nightly_control.sql` → `autospy_morning_reports_v2.sql` → `autospy_morning_inbox_v2.sql`.

## Evidence

- Synthetic: `src/lib/autospy/oemRuntime.test.ts`; `supabase/tests/autospy/oem_runtime_infiniti_fixture.ts` (real PostgreSQL bridge, lease and nightly scope with a synthetic store, VINs and certification).
- Not established: real INFINITI decoder accuracy, real Harte tenant/store identity, hosted schema compatibility, any hosted run.

## Known limits

- The collector and its morning publication remain a single-watchlist pilot (`AUTOSPY_V2_PILOT_WATCHLIST_ID`). `AUTOSPY_V2_PILOT_OEM` (default `CHEVROLET`) selects which OEM's contract and decoder the publication step uses; SQL still requires the stored policy and certification to match. One deployment therefore runs one pilot watchlist at a time: the Chevrolet demo and Harte cannot both be the nightly pilot until the worker is made multi-watchlist.
- One provider license row exists per provider, so INFINITI's contract reference must be the current licensed contract.
- Function and file names still say `liveChevrolet…`; they were kept to avoid churn in mirrored edge copies and other lanes' CI lists.

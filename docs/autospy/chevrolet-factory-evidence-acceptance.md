# Chevrolet factory evidence: remaining acceptance

## Current finding

The repository has archived NeoVIN capture/recovery infrastructure and an exact-factory comparison engine. It does not yet have a certified Chevrolet translation and provenance-preserving admission path between those two components. The current combined integration fixture deliberately supplies synthetic factory evidence. Its passing result certifies the surrounding collection/report pipeline, not the supplier decoder.

The current `autospy_v2_cache_put` signature accepts supplied build/version/option values and timestamps verification at admission. A production replacement must reference the actual stored source receipt and preserve its original age. Reparsing an old response must not restart retention or establish completeness.

## Official definitions checked on 13 December 2026

[Inventory Search documentation](https://docs.marketcheck.com/docs/api/cars/inventory/inventory-search) distinguishes advanced version/build matching from an option-package containment match. The option-package search can include vehicles with additional packages; this is insufficient by itself for this product's equal-equipment assertion.

The [NeoVIN API schema](https://docs.marketcheck.com/docs/api/cars/vehicle-specs/neovin) and [data dictionary](https://docs.marketcheck.com/docs/guides/neovin/data-dictionary) describe version, manufacturer codes, installed options, source and confidence fields. Generic data can also appear after a failed detailed decode. These definitions support field-specific validation, but they do not make the repository's synthetic Chevrolet examples a certified positive case.

Do not substitute a trim label, guessed manufacturer-code relationship, absence of extraction warnings, or a strict request URL for demonstrated VIN-specific completeness.

## Evidence packet to inspect

Use already archived responses where available. Read only the authorized tenant and physical store. Do not make new paid calls merely to populate this packet.

| Item | Required evidence |
| --- | --- |
| Positive Chevrolet case | Successful strict response plus the actual stored snapshot identity, tenant/listing/VIN, request tier, status, source capture time and original payload hash. |
| Matching ground truth | Manufacturer build/window-sticker evidence for two different VINs that should match and one meaningful configuration difference that must be rejected. |
| Completeness | Documented interpretation of installed versus available packages, missing/unverified codes, legitimate empty sets, partial sources, paint/interior and dealer/port-installed items. |
| Identifier semantics | Confirmed Chevrolet version/build identifiers and stable option-code namespace. Do not assume a decoder revision is the same thing as a vehicle version. |
| Provenance | Actual stored snapshot or durable request receipt; include only non-secret hash-basis metadata. A newer sheet pointer is not a new source receipt. |
| License | Current permitted reuse, cross-tenant cache rights, retention basis and expiry for the archived source. |

The existing recovery exporter is `scripts/neovin-recovery/export.sql`. It binds tenant and VIN but removes capture context. A certification export should preserve the non-secret `hash_basis` value separately. Stored JSONB does not preserve original HTTP byte order/whitespace, so a new JSON serialization cannot verify a response-text hash. If needed, record a separate canonical-content digest with its own declared basis.

## Implementation once the source is established

1. Load the authorized snapshot by immutable ID and validate its actual stored metadata against the source request, VIN and licensed scope.
2. Run a versioned parser for the certified Chevrolet shape. Reject generic, partial, ambiguous, unsupported, conflicting or incomplete evidence.
3. Atomically admit the exact build and complete installed-option set with source ID/hash, decoder certification, original source time, admission time and bounded expiry.
4. Make replay idempotent and prevent it from extending source retention. Invalidate superseded or revoked evidence.
5. Retain unranked results when evidence is insufficient. There is no generic fallback or provider transport in this read/admission path.

Hosted source inspection, licensed reuse confirmation and independently checked real vehicle examples remain release prerequisites. An implementation that merely sets `verified=true` or `optionsComplete=true` would not resolve this gap.

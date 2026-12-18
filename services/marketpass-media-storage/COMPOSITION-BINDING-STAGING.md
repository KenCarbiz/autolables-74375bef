# MarketPASS master binding: staging acceptance

The Super Admin form calls the existing fenced same-origin command; it does not apply SQL, approve an asset, grant a rooftop, turn on customer delivery, or change original-photo fallback. Both `VITE_MARKETPASS_IMAGE_STUDIO_ROUTE=on` and `VITE_MARKETPASS_COMPOSITION_BINDING_WRITE=on` are required; no switch is set by this change. The design fixture cannot write.

## Before an approved single-rooftop staging test

- Verify the actual staging schema includes `20261211105600_marketpass_binding_revision_fence.sql` and the authorized admin transport connects to this project's session-scoped handler. Do not assume a frontend build means its route works.
- Keep delivery, paid generation and the publication gate closed. Use one isolated new-vehicle inventory stay, one fresh approved test rendition with independently verified rights and lineage, exact native device size, and a measured camera specification. No legacy art.
- Under a verified Super Admin test session, bind the exact composition/native profile/rendition; verify the binding audit and stored camera, composition and approval revisions. A dealer admin may read its choices but cannot perform this privileged binding.
- Change one camera or approval revision while the form is open. The stale command must fail, offer a fresh read, and never claim success or automatically retry. Repeat with an expired/revoked digest, historical lineage, or mismatched family/native profile. No binding writes in those cases.
- Verify an approved binding does not activate delivery. Existing original dealer photography remains when gated, when the vehicle leaves the selected stay, or after invalidation. Verify private preview authorization, then rehearse the pause, approval rollback, and fallback; no production approval is implied.

## Separate approval rollback from delivery rollback

Run `bash scripts/test-marketpass-artwork-exchange.sh 16` and again with `17` against their dedicated disposable PostgreSQL services only (the branch’s isolated CI sets these up). The runner executes `95_compositions.sql` inside a rolled-back fixture and tests the real approval, binding and resolver functions. Nothing in this checklist requires enabling delivery in hosted staging.

- A alone resolves at its original immutable approval revision. Replace A with B in the artwork approval history, then confirm no asset resolves until B receives its own exact binding. Bind B and confirm B resolves in the disposable fixture.
- Roll back approvals only: A becomes approved at a new revision, B becomes rejected, and A’s old binding remains unchanged. Rebinding the same rendition is refused. The resolver returns `master-unavailable` and `original-photo-or-neutral`; the admin must not say that A was restored for delivery.
- Separately start with unchanged A. Approve and bind B as a second eligible rendition in the very same slot. The resolver returns the same safe fallback, not newest or first. Revoke B and verify A resolves again only because its original approval and binding never changed in this scenario.
- The authoritative resolver is an internal SQL service function, not a session-scoped admin read endpoint. An artwork approval receipt confirms approval records only, and binding counts are not delivery status. Keep customer delivery off during staging. Actual restoration of an already-bound A after approval rollback needs a separately designed append-only binding supersession with a concurrency and exact-slot fence; do not update or delete immutable rows, weaken the current checks, or route through a legacy asset.

## Exact binding receipt (forward migration)

Apply the separately authorized candidate migration `20261212213000_marketpass_binding_receipt.sql` only through the reviewed staging sequence. The UI requires receipt version 1 and the actual immutable binding's tenant, rendition, object digest, composition, native device, camera fingerprint/revision, composition revision and approval policy/revision. An older, incomplete or mismatching response is an unknown outcome, not a success; inspect the audit and current state before any retry. PG16/17 replay and the UI receipt mismatch tests must pass on the exact new head. No new approval or delivery is implied.

# MarketPASS master binding: staging acceptance

The Super Admin form calls the existing fenced same-origin command; it does not apply SQL, approve an asset, grant a rooftop, turn on customer delivery, or change original-photo fallback. Both `VITE_MARKETPASS_IMAGE_STUDIO_ROUTE=on` and `VITE_MARKETPASS_COMPOSITION_BINDING_WRITE=on` are required; no switch is set by this change. The design fixture cannot write.

## Before an approved single-rooftop staging test

- Verify the actual staging schema includes `20261211105600_marketpass_binding_revision_fence.sql` and the authorized admin transport connects to this project's session-scoped handler. Do not assume a frontend build means its route works.
- Keep delivery, paid generation and the publication gate closed. Use one isolated new-vehicle inventory stay, one fresh approved test rendition with independently verified rights and lineage, exact native device size, and a measured camera specification. No legacy art.
- Under a verified Super Admin test session, bind the exact composition/native profile/rendition; verify the binding audit and stored camera, composition and approval revisions. A dealer admin may read its choices but cannot perform this privileged binding.
- Change one camera or approval revision while the form is open. The stale command must fail, offer a fresh read, and never claim success or automatically retry. Repeat with an expired/revoked digest, historical lineage, or mismatched family/native profile. No binding writes in those cases.
- Verify an approved binding does not activate delivery. Existing original dealer photography remains when gated, when the vehicle leaves the selected stay, or after invalidation. Verify private preview authorization, then rehearse the pause and rollback; no production approval is implied.

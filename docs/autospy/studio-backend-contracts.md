# Demo Studio backend contracts (13 December 2026)

Status: implemented and tested in scratch PostgreSQL and vitest only. Nothing
is wired into `supabase/functions/autospy-studio/index.ts`, nothing is
installed on a hosted project, and no UI uses these yet. The parent Studio lane
owns the Studio presentation, the setup-request intake and its queue; these
are the contracts it asked for, to wire after review.

## 1. Prospect directory

`supabase/functions/autospy-studio/prospectDirectory.ts` (tests:
`src/lib/autospyStudio/prospectDirectory.test.ts`).

| Route (proposed) | Body | Answer |
| --- | --- | --- |
| `POST /prospects/search` | `{ query, oem? }` | up to 25 stored `autospy_directory` rows, `more` when there are others |
| `POST /prospects/competitors` | `{ prospectId, oem, radiusMiles (1-500), sameBrandOnly, hideOwnGroup }` | candidates inside the radius, nearest first, each `eligible` or `wrong_oem` / `unsupported` |

- Every answer carries `source: "directory_cache"` and
  `paidLookup: "not_performed"`. A paid provider lookup is a separate,
  separately authorized action and is not part of this contract.
- Each dealer carries its provider name and provider dealer id and the row's
  `refreshedAt`. `rooftopConfirmed` is true only when street, city, state, ZIP
  and a valid location are on the stored row; `oemConfirmed` only when the
  requested OEM is one of the row's franchises.
- Competitor filtering matches the dealer watchlist filter
  (`src/lib/autospy/directory.ts`) on the same rows; a test holds them equal.
- A failed or thrown read answers 503, never an empty list. A radius whose
  bounding box holds more than 2,000 rows answers `radius_too_dense` instead of
  silently dropping dealers.

Wiring: after `authorizePlatformAdmin`, call
`searchProspects(supabaseDirectoryDb(db), body)` or
`prospectCompetitors(supabaseDirectoryDb(db), body)` and return
`{ status, body }`. The fixture source keeps its fixture dealers.

## 2. Durable campaigns

`supabase/proposed/autospy_studio_campaigns.sql`,
`supabase/functions/autospy-studio/campaigns.ts` (tests:
`supabase/tests/autospy/studio_campaigns.sql`,
`src/lib/autospyStudio/campaigns.test.ts`).

| Route (proposed) | Body |
| --- | --- |
| `POST /campaigns/save` | `{ campaignId or null, expectedVersion, patch }` |
| `POST /campaigns/get` | `{ campaignId }` (includes the demo's links without tokens) |
| `POST /campaigns/list` | `{ includeArchived }` |

Patch keys: `prospectDirectoryId`, `oem`, `competitorIds` (at most 10),
`snapshotId`, `emailDraft` (`{ subject, body }` or null), `status`
(`draft`, `ready`, `archived`).

- The prospect identity is copied from the stored directory row at save; no
  typed-in dealer name, address or domain is accepted.
- Disclosure is derived from the bound snapshot (`sample: false` means live);
  the caller cannot set it. A snapshot of a different dealer is refused.
- `ready` needs a snapshot and at least one competitor. `archived` is terminal
  and revokes every open private link of that demo, recording the actor;
  earlier revocations and expiries are kept.
- Saves are optimistic (`version_conflict`); every accepted save appends one
  revision row with the actor and the patch (append-only).
- The email is stored as a draft only. There is no send state and no send
  route. A thrown save answers `campaign_outcome_unknown`: the client reloads
  before retrying.

## 3. Verified setup claim

`supabase/proposed/autospy_studio_setup_claims.sql` (tests:
`supabase/tests/autospy/studio_setup_claims.sql`). Reads the parent lane's
request table; does not change it.

`verification_pending` (request) to `verified`, then `assigned` or `rejected`:

- All three commands read the administrator from `auth.uid()` and require
  `has_role(uid, 'admin')`. They are installed with no EXECUTE grant; the
  reviewed activation step grants EXECUTE to `authenticated` only, so a
  service-role caller cannot act as an administrator.
- `verify` accepts only `callback_to_published_dealer_number`,
  `in_person_meeting` or `existing_tenant_owner_confirmation`, with 10 to 1,000
  characters of evidence. Holding the demo token or matching an email or
  domain is not a method.
- `assign` links the claim to an existing tenant and one of that tenant's own
  stores. A store already assigned to a different prospect is refused. It
  creates no tenant, membership, entitlement, feed or message; the result says
  `membership: invite_required`, and the contact is invited through the
  existing People flow (`invite_tenant_member`). A brand-new account is made
  first through `admin_create_tenant` (which already checks
  `has_role(auth.uid(), 'admin')`), then assigned here.
- Each command takes a command id. Replaying it returns the stored result with
  `replayed: true`; reusing it with other arguments or by another
  administrator is `command_conflict`. Every accepted command appends one event
  with actor, arguments and result.
- Claim rows keep their own copy of the request linkage, because requests are
  purged after 30 days.

Not verified: deployed semantics of `admin_create_tenant` and
`invite_tenant_member` on the hosted project (no hosted access from this
lane), and the end-to-end conversion with a real prospect.

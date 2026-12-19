# V2 morning notification inbox: candidate contract

The authenticated Chevrolet morning inbox is a pull-based in-app view of current, due report notifications. An authorized manager opens the inbox, receives a short display lease, and may explicitly choose **Mark seen**. This action acknowledges the notification. It is not evidence that a person read a report, received an email, or received a push notification.

`supabase/proposed/autospy_morning_inbox_v2.sql` is an owner-only proposal. It depends on the existing morning-publication proposal, live source bridge, display-lease helpers, and management-grant lifecycle. Applying it creates two empty append-only tables and private functions. It creates no enabled control, policy, application grant, schedule, provider call, transport message, or production activation. Existing production holds remain in force.

## Explicit delivery control

Publication policy and notification delivery have separate controls. A current accepted tenant owner, administrator, or general manager must issue a delivery command through `autospy_morning_delivery_configure_candidate`. The database derives the exact tenant, active physical store, and Chevrolet OEM from the watchlist and derives the authenticated management actor from `auth.uid()` using the existing management helper.

Every immutable control revision records:

- The exact watchlist, tenant, physical store, OEM, and current morning-policy revision.
- An explicit enabled value, defaulting off at the table level; a finite future validity time; and a delivery window of 1–86,400 seconds.
- The expected previous revision, unique command UUID, canonical request, and operator reason.
- The actual management actor, member ID, membership generation, database actor, and creation time.

The expected revision prevents lost updates. Reusing the same command with the same request and actor generation returns its original revision with `replayed: true`; changing the request or actor binding rejects the command. A replay acknowledges history and does not replace a later stop. New commands must reference the latest morning-policy revision. Enabling also requires an active policy and current publisher authority. An explicit disabled revision can stop delivery even when that policy has expired or is disabled.

A report must have been published **at or after the current delivery control was created**. Enabling, reenabling, or replacing the delivery control therefore cannot release a backlog of previously held reports. The operator configures delivery before a new publication. Replaying the publication RPC preserves its original publication time and remains ineligible if that original publication preceded the control. A changed morning policy requires a new delivery-control revision as well.

## Eligibility and deadlines

An inbox item exists only when all of the following remain current:

- The exact active physical watchlist, latest enabled and unexpired delivery control, and referenced latest morning policy.
- The server's exact certified contract and decoder configuration and the publication's complete current source fingerprint.
- The publisher's explicit management grant and the recipient's current explicit management grant, accepted membership generation, role, paid access, release controls, and physical store.
- The immutable intent's original recipient member ID, membership generation, grant command, and grant revision. A new grant cannot revive an old intent.
- An allowed weekday, a non-null original due time, and an intent condition of `scheduled` or `late`.

Availability is the half-open interval:

`dueAt <= current wall clock < min(report expiry, delivery validity, dueAt + configured window)`

Late publication may appear within the explicitly configured window. Neither publication time nor due time is rewritten. `weekday_excluded`, `local_time_unavailable`, and `expires_before_due` stay unavailable. Existing daylight-saving handling remains unchanged: a nonexistent local time is unavailable, and a repeated local time uses the later standard-time occurrence.

The displayed `expiresAt` is the absolute notification availability boundary. It never becomes a new source expiry. A separate `validUntil` display lease is at most 15 seconds and is also bounded by every applicable authority, policy, source, report, and delivery deadline. A known upcoming due time bounds an otherwise empty inbox lease. Renewing a lease cannot extend any underlying evidence or notification deadline.

The list contains the latest 50 eligible items, ordered by original publication time and report ID. The browser's unseen count is derived from exactly those items with `seenAt: null`. An authorized nonrecipient may receive a ready, empty inbox while the scope's control, policy, and source are valid. Missing or disabled control and unavailable authority return no inbox. A changed but otherwise valid source removes older source notifications until a new eligible publication exists.

## Explicit acknowledgement and audit

The immutable `autospy_morning_seen_commands_v2_candidate` table records one receipt per explicit command UUID. It binds the request to the exact user, physical scope, report, item version, delivery revision and command, original recipient member generation and grant receipt, first seen time, recorded time, and database actor. It stores no VIN, price, licensed packet, email address, or provider payload.

`itemVersion` is an opaque SHA256 digest of the immutable publication, original intent, and current delivery-control revision. It includes source and authority bindings without exposing those identifiers in the browser. It excludes seen state. A valid subsequent acknowledgement of the same item can therefore use the same version.

Commands serialize by command ID and scoped item, sharing the watchlist lock with delivery configuration and publication. During the short acknowledgement transaction, shared authority/source table locks prevent membership phantoms, grant changes, and source changes from passing between validation and audit insertion. These conservative locks are appropriate to the owner-only candidate and require throughput review before any separately authorized production installation. They do not perform network work.

Validation runs after lock waits and compares deadlines to the actual wall clock. An existing receipt never supplies current authority. The same valid command/request returns `replayed: true` without another insert. A different valid command for an already-seen item appends its own receipt while retaining the first `seenAt`. Changed or foreign command reuse returns no acknowledgement.

The function recomputes the post-command catalog before returning. If eligibility expires during insertion and this final read, a subtransaction rolls the attempted receipt back and returns no acknowledgement. Other database errors abort the command. An outer transaction rollback removes the receipt and its first-seen effect together. The server must treat a transport error as an unknown outcome and must not automatically repeat the mutation.

## Internal SQL contracts

Read, lease, and seen functions receive `p_user,p_tenant,p_store,p_oem,p_contract,p_decoder`. The trusted server supplies authenticated identity and certified configuration. The browser never supplies a user ID. Public, anonymous, authenticated, service, and preview-executor privileges remain withheld; RLS is enabled without access policies.

| Function | Additional arguments | Result |
| --- | --- | --- |
| `autospy_morning_delivery_configure_candidate` | Uses `p_watchlist,p_enabled,p_policy_revision,p_window_seconds,p_valid_until,p_expected_revision,p_command,p_reason` instead of the reader arguments | `{commandId,revision,replayed}`; invalid owner commands raise an error |
| `autospy_morning_inbox_list_candidate` | None | `null` or `{state:"ready",scope,items,catalogFingerprint,validUntil}` |
| `autospy_morning_inbox_lease_candidate` | `p_catalog_fingerprint` | `null` or exactly `{validUntil}` |
| `autospy_morning_inbox_seen_candidate` | `p_report,p_item_version,p_command` | `null` or `{state:"seen",scope,reportId,seenAt,commandId,replayed,catalogFingerprint,validUntil}` |

Each item has exactly these keys:

```text
reportId, itemVersion, reportDate, timezone,
publishedAt, dueAt, expiresAt, seenAt
```

The scope is `{tenantId,rooftopId,oem:"CHEVROLET"}`. Dates use `YYYY-MM-DD`, times have an explicit offset, IDs are UUIDs, and item versions are lowercase SHA256 digests. The internal catalog fingerprint covers visible item/seen state and current control, policy, source, recipient-grant, and publisher-grant identity. It excludes the moving lease clock and source `asOf`, and never appears in the browser DTO.

## Adapter and UI boundaries

The isolated endpoint is `autospy-morning-notifications`. The strict browser requests are:

```text
{op:"morning_notifications_list",tenantId,rooftopId}
{op:"morning_notification_seen",tenantId,rooftopId,reportId,itemVersion,commandId}
```

The server derives the actor from the bearer token, checks current role and report/comparison/Chevrolet capabilities, calls SQL, reauthenticates, obtains the final SQL catalog lease, and fences the actual response serialization against that lease. Protected responses are private and no-store. Unknown fields, scope mismatches, stale versions, malformed SQL envelopes, expiry, and denied authority fail closed with generic responses. The list is bounded to 50 items and the response to 256 KB.

`AUTOSPY_V2_MORNING_NOTIFICATIONS_ENABLED` is a separate default-off flag. It also requires `AUTOSPY_V2_MORNING_REPORTS_ENABLED`, `AUTOSPY_RELEASE_ENABLED`, and the certified contract/decoder configuration. The publication flag remains independent. Runtime flags, navigation visibility, and database controls do not confer the withheld execution privilege or an employee grant.

The inbox route is `/autospy/chevrolet/notifications`. It does not cache protected data persistently and clears visible metadata on denial, scope change, request timeout, page hiding, offline status, and lease expiry. It prevents overlapping refresh and acknowledgement work. Only an explicit Mark seen click creates a command UUID; uncertain results are not retried automatically. Successful acknowledgement is followed by an authoritative refresh, without an optimistic seen update.

An Open report link points to `/autospy/chevrolet/morning-reports?report=<UUID>`. The report page validates that ID and uses the existing authenticated detail reader for the current scope. Opening a report does not mark its notification seen. An invalid or inaccessible direct report does not fall back to an unrelated report.

## Disposable verification and fixture contract

Run in the dedicated `autospy_test` database as `postgres`, after the existing foundation, bridge, lifecycle, own-price admission, and morning-publication suites. Apply the inbox proposal twice to check repeatable installation. Run in this order:

1. `supabase/tests/autospy_inbox/fixture_setup.sql`
2. `supabase/tests/autospy_inbox/morning_inbox.sql`
3. `supabase/tests/autospy_inbox/concurrency.sql`
4. `supabase/tests/autospy_inbox/adapter_fixture.ts`

The prior morning adapter runs before inbox setup because both disposable scenes use the single synthetic licensed-provider row. The inbox setup uses a new `inbox-v2-synthetic-contract` and `inbox-v2-synthetic-decoder`, real lifecycle grant commands, real synthetic receipt admission, real V2 collection claim/persistence, and the real publication RPC. No provider or transport is called.

| Fixture field | Exact value |
| --- | --- |
| Tenant | `f8100000-0000-4000-8000-000000000001` |
| Physical store | `f8100000-0000-4000-8000-000000000011` |
| Watchlist | `f8100000-0000-4000-8000-000000000041` |
| Management actor / publisher | `f8100000-0000-4000-8000-000000000031` |
| Authorized nonrecipient | `f8100000-0000-4000-8000-000000000032` |
| Intended recipient | `f8100000-0000-4000-8000-000000000033` |
| Recipient member | `f8100000-0000-4000-8000-000000000023` |
| Main own listing | `f8100000-0000-4000-8000-000000000051` |
| Initial policy command | `f8100000-0000-4000-8000-000000000081` |
| Initial delivery command | `f8100000-0000-4000-8000-000000000082` |

The report ID is generated by the actual publication RPC. The UTC delivery time is the current minute; the explicitly configured window is 3,600 seconds. Control creation precedes publication. Setup asserts exactly one due, current, unseen item with four own vehicles, five selected competitors, one fresh competitor, and no required change event.

The contract suite rolls back all f810 mutations. It covers exact scope/configuration, source changes, real future and weekday-excluded publications, expiry-before-due, actual expiry, command replay/conflict, stable first seen, revoke/regrant and membership invalidation, control stop/reenable, append-only history, and withheld privileges. The future-time cases are skipped during the last two UTC minutes because the evidence's day boundary is then the earlier expiration.

The dblink suite uses an independent f820 tenant, member, physical store, and source. It verifies concurrent identical commands, distinct first commands, outer rollback, queued acknowledgement after a delivery stop, source change, recipient revocation, delivery expiry, and grant expiry during actual lock waits. It finishes disabled and leaves the f810 scene current and unseen for the real SQL-to-TypeScript adapter.

PostgreSQL 16/17 CI and the actual adapter fixture establish candidate runtime behavior when they pass. Hosted installation, source certification, execution grants, actual delivery-control activation, and release decisions remain separate work.

# V2 morning reports: held candidate

`supabase/proposed/autospy_morning_reports_v2.sql` is an offline proposal. It creates no policy, application grant, scheduled job, provider call, email, delivery transport, or production activation. It requires the existing live inventory bridge, the dashboard lease, and the explicit management-grant lifecycle proposal. Existing V2 collection persistence and trusted own-price/factory admission remain the evidence sources.

## Publication and evidence

An authorized operator appends an explicit policy for one exact physical watchlist. The command requires the expected revision, a unique command ID, a current authenticated management actor, a reason, certified contract and decoder, a publisher UUID, explicit recipient UUIDs (at most 100), IANA timezone, local `HH:MM` delivery time, ISO weekdays, finite validity, and an explicit enabled value. The table defaults off. Policy rows are immutable command/history receipts. Replaying a command acknowledges its recorded revision; it cannot replace a later policy or restore authority.

The owner-only publication RPC takes the watchlist and the server's expected contract/decoder. SQL obtains the current packet itself using the policy publisher's current explicit `read_management` authority. Callers cannot provide prices, a packet, a report date, recipients, or fabricated source timestamps.

Reports persist scope, policy revision, dates, original packet time, expiry, and source fingerprints. **No VIN, price, raw build, offer, receipt artifact, or complete packet is copied into report or notification storage.** The source digest is built-in PostgreSQL SHA256 over canonical JSONB with only `asOf` removed. Unranked own inventory and partial competitor coverage remain part of the full inventory source; no change event is required.

Publication is serialized per watchlist. The same policy revision, local date, and source fingerprint return the same immutable report and held-intent count. A replay never renews publication time or expiry. A new source or explicit policy revision can create a new report. Report expiry is the minimum of policy validity, license validity, every positive admitted price/factory expiry, observation age plus 24 hours, and the next UTC midnight because current competitor manifests are UTC-day scoped.

## Access and held notifications

Any current explicit `read_management` grantee for the exact tenant, active physical store, and OEM may list metadata or read a current report. Recipient preferences do not grant portal access. The latest policy, exact certified configuration, publisher authority, watchlist/license identity, and complete current source fingerprint must still agree before a packet can be materialized. Read reconstructs the current bridge packet; it never substitutes a newer packet into an older report. Expired, superseded, or unavailable historical entries contain metadata only.

Both a report lease and a catalog lease recheck current scope and source after the adapter reauthenticates. Leases last at most 15 seconds and cannot outlive applicable authority/evidence. The server must still serialize and fence its response against that deadline. The catalog returns the latest 50 scoped reports; its digest excludes the moving lease time and source `asOf`.

Every notification intent has channel `in_app` and state `held`. Only explicitly configured recipients who currently hold the required grant receive an intent. Its original member generation and grant command/revision are immutable: revocation followed by a new grant cannot revive that old intent, and report replay cannot rewrite its authority.

Local delivery time affects only notification eligibility; authorized portal access is immediate. Late, expired-before-due, excluded-weekday, and nonexistent-local-time conditions remain held and do not extend expiry or imply sending. A spring-forward gap has no `dueAt`; it is not silently shifted. An ambiguous fall-back time uses PostgreSQL's later standard-time occurrence. No policy is created or rescheduled automatically.

## Internal RPC contract

All read/list/lease RPCs take `p_user,p_tenant,p_store,p_oem,p_contract,p_decoder`; a trusted adapter supplies authenticated identity and certified configuration. Public, anonymous, authenticated, service, and preview executor grants remain withheld.

| RPC | Additional arguments | Result |
| --- | --- | --- |
| `autospy_morning_report_publish_candidate` | Uses only `p_watchlist,p_contract,p_decoder` | `null` or `{state: published/replayed, reportId, publishedAt, expiresAt, notificationsHeld}` |
| `autospy_morning_report_list_candidate` | None | `null` or `{state: ready, scope, reports, catalogFingerprint, validUntil}` |
| `autospy_morning_report_read_candidate` | `p_report` | `null` or `{state: ready, metadata, packet}` |
| `autospy_morning_report_lease_candidate` | `p_report,p_source_fingerprint` | `null` or `{validUntil}` |
| `autospy_morning_report_list_lease_candidate` | `p_catalog_fingerprint` | `null` or `{validUntil}` |
| `autospy_morning_notification_list_candidate` | None | `null` or `{state: held, intents}`; current recipient binding only |

Internal metadata includes report/scope/watchlist identity, policy revision, local date/timezone/requested delivery time, nullable due time, publication/source/expiry times, watchlist version/fingerprint, source fingerprint, held notification state, and current status. The browser adapter removes internal authority and source digests.

## Runtime and portal wiring

The candidate edge entry point is `autospy-morning-reports`, with gateway JWT verification pinned on. Its portal route is `/autospy/chevrolet/morning-reports`. `AUTOSPY_V2_MORNING_REPORTS_ENABLED` controls reads independently of `AUTOSPY_V2_MORNING_PUBLICATION_ENABLED`; both default off and also require `AUTOSPY_RELEASE_ENABLED` plus the certified contract and decoder configuration. Publication additionally requires the exact configured pilot watchlist. A visible route or configured flag does not supply an employee grant, evidence certification, enabled database policy, or withheld SQL execution privilege.

After V2 collection finishes, the internal publication helper may reconstruct a report from persisted evidence even if that invocation claimed no new collection work. It has an eight-second abort deadline and never retries paid collection when publication is uncertain. Its sanitized publication outcome is separate from the collection outcome and does not imply notification delivery. Service execution grants remain withheld in the proposed SQL.

## Disposable verification

In `autospy_test` as `postgres`, after the existing foundation/bridge/baseline/own-price/lifecycle suites, apply the proposal twice. Run these files in order:

1. `supabase/tests/autospy_morning/fixture_setup.sql`
2. `supabase/tests/autospy_morning/morning_contract.sql`
3. `supabase/tests/autospy_morning/concurrency.sql`
4. `supabase/tests/autospy_morning/adapter_fixture.ts`

The setup provisions real lifecycle grants and synthetic receipt admission, then persists a real scoped collection manifest without any network transport. It has four own VINs, one unadmitted price, five selected competitors, one fresh competitor, four pending, and no change events. Behavior tests roll back. Real local `dblink` sessions exercise duplicate publication, queued publication behind a policy stop, and atomic rollback in a separate physical store that finishes disabled. The main scene remains unchanged for the real PostgreSQL-to-TypeScript adapter fixture.

Passing disposable PostgreSQL 16/17 and adapter tests establishes candidate behavior only. Hosted installation, explicit execution grants, certified source/decoder evidence, configured production policy, and runtime release decisions remain separate work. Nothing in this package certifies a real dealership source or activates delivery.

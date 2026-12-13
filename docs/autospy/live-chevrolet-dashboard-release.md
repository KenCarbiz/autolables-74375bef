# Chevrolet authenticated pricing release record

## Development increment

The existing collector and full-inventory projection now connect to a dedicated authenticated read function and an application page. `autospy-live-chevrolet` is a separate function so the existing per-function upload limit remains enforced. Its generated engine and authentication copies are checked against authoritative sources. There is no provider transport or price-write operation in the read package.

The page is `/autospy/chevrolet/current-pricing`. Navigation appears only when the server returns the optional `liveChevroletReadEnabled` capability for an eligible Chevrolet manager and independent deployment configuration is complete. The actual endpoint additionally requires an explicit current `read_management` grant for the physical rooftop; a visible navigation item is never authorization to read pricing.

Required runtime configuration is `AUTOSPY_RELEASE_ENABLED=true`, `AUTOSPY_LIVE_CHEVROLET_READ_ENABLED=true`, a verified `AUTOSPY_V2_CERTIFIED_CONTRACT_REF`, and a verified `AUTOSPY_LIVE_CERTIFIED_DECODER_REVISION`. These values are not enabled or provisioned by this change.

## Evidence safeguards

- Derive the employee from the authenticated bearer. Browser input can request only a tenant and physical rooftop, subject to server authorization.
- Read own inventory, current licensed competitor manifests and factory evidence through `autospy_live_inventory_bridge_candidate`.
- Reauthenticate after the read, then obtain `autospy_live_dashboard_lease_candidate`. Bind the lease to the explicit grant, paid Chevrolet period, physical rooftop, watchlist ID/version/membership and the complete current license row.
- Do not transmit evidence after a grant, license, factory, price, observation-age or response deadline. Recheck the deadline after serialization.
- Return only display fields and server-calculated positions. Use `private, no-store` on success and failure. The client has no persisted pricing cache or sample fallback.
- Validate nested responses before rendering. Cancel reads when hidden, offline, unmounted or changing user/rooftop. Keep displayed prices only inside their authorization lifetime.
- Renew a visible, online report before its lease expires without resetting filters or expanded comparisons. An expired report clears even if its renewal hangs; requests have a timeout and never overlap.
- Show missing evidence, incomplete competitor coverage and unclassified own inventory explicitly. Advertised rank does not authorize an automatic price change.

## Required certification

The dedicated workflow checks the full application types/build, dashboard behavior, API request binding, inherited pricing regressions, generated edge copies and the unchanged upload-size ceiling. Deno checks the actual function entry points. Disposable PostgreSQL 16 and 17 runs apply and replay proposed SQL and drive the real collector/persistence through the inventory bridge and response lease with simulated provider and authentication inputs. The browser matrix retains its existing JavaScript, asset and mobile-overflow checks.

These checks establish development behavior. They do not establish live vendor accuracy, hosted authorization or successful deployment. Record the final commit and workflow URLs in the handoff after CI completes.

The proposed baseline follow-on adds database-generated scope revisions and a claim snapshot. A complete first collection atomically activates only its unchanged initiating pending member; its saved run remains a baseline and cannot be ranked as current evidence. A subsequent complete collection can become fresh. Disposable integration coverage includes failed/partial collections, exhausted budget, pauses, removed and reinserted membership, restored watchlist state, provider-rooftop changes, expired entitlement, wrong initiating watchlist, transaction rollback and old claims without snapshots. The fixture explicitly archives a scratch daily slot to exercise a subsequent run; it does not provide a production clock override or retry reset.

## Hosted acceptance still required

| Requirement | Evidence needed before activation |
| --- | --- |
| Hosted project access | Read-only inspection of the actual AutoLabels Supabase project and its deployed versions. |
| Exact pilot scope | Verified tenant ID, active physical Chevrolet store ID, approved manager and five to ten selected local Chevrolet rooftops. |
| Own advertised prices | Trusted, scoped admission with a real source receipt and observation time; listing `updated_at` is insufficient. |
| Factory identity | Certified decoder revision and exact VIN/build/options evidence with valid provenance and retention. |
| Employee grant lifecycle | Membership/role changes permanently invalidate previous grants; reconcile rehire/reinstatement behavior before provisioning. |
| Licensed collection | Current MarketCheck contract, allowed shared storage/retention, certified endpoint rate and enforced rooftop budget. |
| First collection | Pending competitors establish a baseline; subsequent complete observations become current evidence. No revival of paused/reconfigured members. |
| Nightly operation | Reviewed schedule and service authentication for the V2 pilot endpoint, legacy collector exclusion, retry/idempotency proof and observed successful runs. |
| Live acceptance | Independently verify advertised prices, equipment matches, source freshness, dealer/VIN rankings and failure behavior against real selected dealerships. |

The bridge, lease and baseline follow-on remain proposed SQL with restricted execution. No hosted schema changes, application grants, scheduling, paid provider calls, price writes or production activation are included in this increment. Morning report delivery and strategic repricing require their own admitted evidence and operational acceptance.

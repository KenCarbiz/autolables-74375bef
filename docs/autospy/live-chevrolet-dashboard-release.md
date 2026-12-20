# Chevrolet authenticated pricing release record

## Rollout clarification — 13 December 2026

Ken selected the existing Harte INFINITI dealership as the first operating pilot. Chevrolet remains the first prospect demo. This document records the implemented Chevrolet-specific candidate and its technical requirements; it does not establish an INFINITI runtime. See [the corrected rollout and remaining work](demo-and-harte-rollout.md). Harte requires an explicitly certified INFINITI path and reuse of its existing AutoLabels inventory feed before operating activation.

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

### Verified dashboard milestone

[PR #160](https://github.com/KenCarbiz/autolables-74375bef/pull/160) integrated commit `733787fe6d748ae9c3ab325809db640a35da27f8` into the consolidated development branch. The [candidate workflow](https://github.com/KenCarbiz/autolables-74375bef/actions/runs/49096977976) passed application types/build, 97 focused regressions, actual Deno entry points and the PostgreSQL 16/17 collector/lease/baseline fixtures. The [consolidated application workflow](https://github.com/KenCarbiz/autolables-74375bef/actions/runs/49097389744) passed 11,835 tests, with 34 skipped, and its build and PostgreSQL snapshot jobs. The [consolidated browser run](https://github.com/KenCarbiz/autolables-74375bef/actions/runs/49097389685) passed all 57 fixture views. Ten additional actual-component browser scenarios passed locally with explicitly synthetic evidence, including mobile, invalid/empty data, renewal, revocation and hung-response expiry.

Those results belong to the named commit. The following control proposals require their own current-head certification before development integration.

The proposed baseline follow-on adds database-generated scope revisions and a claim snapshot. A complete first collection atomically activates only its unchanged initiating pending member; its saved run remains a baseline and cannot be ranked as current evidence. A subsequent complete collection can become fresh. Disposable integration coverage includes failed/partial collections, exhausted budget, pauses, removed and reinserted membership, restored watchlist state, provider-rooftop changes, expired entitlement, wrong initiating watchlist, transaction rollback and old claims without snapshots. The fixture explicitly archives a scratch daily slot to exercise a subsequent run; it does not provide a production clock override or retry reset.

## Final control proposals

The employee-grant follow-on adds database-generated membership generations, immutable change history and explicit provisioning/revocation commands. Original unbound grants are denied until explicitly reprovisioned. Restoring a role, acceptance value or removed membership cannot revive the old grant. Competing commands use revision checks, and a historical command replay acknowledges its recorded outcome without reapplying access.

The own-price follow-on admits an exact physical listing only from a retained, certified-source receipt. Source policies default off; each revision and source outcome invalidates prior admissions in its scope. Replays cannot create a newer observation time. The authenticated database principal is recorded separately from an owner-asserted operator ID. This boundary does not authenticate the existing crawler's origin or certify its cash extraction; that integration still needs real source evidence.

The nightly follow-on is inert until an explicit owner operation enables an accepted pilot plan. The service handler binds scheduled requests to the configured watchlist and a stored dispatch; it checks that dispatch before work and before each paid page. The proposal records one daily dispatch and interprets the HTTP response into a durable outcome. Cron queueing alone is never collection success, and missing outcomes do not trigger a paid retry. Real cron, pg_net, Vault, gateway, source/budget and overnight acceptance remain separate from the scratch fake-service tests.

## Hosted acceptance still required

| Requirement | Evidence needed before activation |
| --- | --- |
| Hosted project access | Read-only inspection of the actual AutoLabels Supabase project and its deployed versions. |
| Exact pilot scope | Verified tenant ID, active physical Chevrolet store ID, approved manager and five to ten selected local Chevrolet rooftops. |
| Own advertised prices | Connect authenticated capture and certified cash/identity/time verification to the private receipt boundary. Inspect real source artifacts; listing `updated_at` is insufficient. |
| Factory identity | Build and certify the archived-source decoder/admission path against real Chevrolet examples. See [factory evidence acceptance](chevrolet-factory-evidence-acceptance.md). |
| Employee grant lifecycle | Review and apply the generation/history controls, verify the actual roster and physical stores, and explicitly provision current grants. |
| Licensed collection | Current MarketCheck contract, allowed shared storage/retention, certified endpoint rate and enforced rooftop budget. |
| First collection | Pending competitors establish a baseline; subsequent complete observations become current evidence. No revival of paused/reconfigured members. |
| Nightly operation | Reviewed schedule and service authentication for the V2 pilot endpoint, legacy collector exclusion, retry/idempotency proof and observed successful runs. |
| Live acceptance | Independently verify advertised prices, equipment matches, source freshness, dealer/VIN rankings and failure behavior against real selected dealerships. |

The bridge, lease, baseline and final controls remain proposed SQL with restricted execution. No hosted schema changes, application grants, real scheduling, paid provider calls, listing-price changes or production activation are included in these development increments. Morning report delivery and strategic repricing require their own admitted evidence and operational acceptance.

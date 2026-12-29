# Existing-dealership readiness preparation

## Rollout roles

Ken clarified the rollout on 13 December 2026:

- Chevrolet is the first prospect demonstration.
- Harte INFINITI is the first operating dealership. It already belongs to AutoLabels and its inventory arrives through the existing SFTP/Files.com pipeline.
- The expected four-hour feed cadence is operator-reported. This change has not inspected its actual hosted schedule or source history.

Reuse the existing tenant and exact physical store. Do not create a second Harte account, second feed, automatic price promotion, or ingestion-triggered MarketCheck calls.

## This development increment

`src/lib/autospy/existingDealerReadiness.ts` is a pure, network-free preparation contract. It assesses a bounded record set supplied by a future authenticated server preflight. It produces no SQL, provider request, receipt admission, subscription change, grant, schedule, or activation command. No endpoint, UI integration, hosted migration, or production access is introduced here.

The result separates nine checks:

1. Current accepted membership and explicit management grant for the exact physical store.
2. Existing feed binding, approved DealerId mapping, current approval identity and clean applied source snapshot.
3. Current exact inventory-to-listing links.
4. Retained source, price, identity, cash-basis and original observation-time evidence.
5. OEM-specific factory source, decoder certification, completeness and retention.
6. Licensed provider storage, accepted endpoint rate and enabled budget configuration.
7. Current store/OEM AutoSpy entitlement.
8. Five to ten distinct qualified same-OEM competitors and current observations.
9. An accepted hosted release record for the exact scope and candidate commit.

Each check is `verified`, `blocked`, or `unknown`. `verified` means the supplied records pass this contract's consistency checks. It does not authenticate those records, certify a vendor, measure accuracy, reserve spending, establish actual production permissions, or authorize activation. Existing transactional admission, authorization and spending gates remain authoritative.

`not_checked` means a read was unavailable or unperformed. A completed read returning `null` means the required record was absent. Empty/malformed reads never become verified. Missing authorization returns no scope, inventory counts or source times. Cross-store inventory/evidence returns no inventory details.

## Server integration seam

The future preflight handler must runtime-validate the complete input shape, authenticate the bearer, and load the records itself. Never accept this contract object, user identity, certification references, approval hashes, or readiness state from a browser. Reject malformed adapters and transport failures; do not replace them with empty arrays.

Build one consistent read of the permitted existing dealership using:

| Input | Authoritative source |
| --- | --- |
| Requested scope | Authenticated user's permitted existing tenant and physical store; selected OEM validated against that store. |
| Membership/grant | Current `tenant_members` generation and explicit lifecycle-bound `read_management` grant. Keep authenticated user and database principal distinct. |
| Feed binding | `inventory_feed_bindings`, matched to the snapshot's actual run binding and exact path. |
| Dealer mapping | Current approved `inventory_source_mappings` row and exact store/group; compare approved identity with the original run partition identity using one documented canonicalization. A digest is a comparison aid, not source authentication. |
| Snapshot | Current applicable clean, applied `inventory_store_snapshots` plus its run identity, original source modification time, stage/apply times and SHA-256. |
| Retained artifact | A verified immutable source artifact matching the original bytes. A stored hash or current overwritten SFTP path alone is insufficient. The existing pipeline does not establish this artifact reference for the new contract. |
| Inventory/listing | Store-scoped `store_inventory`, original `inventory_snapshot_vehicles` row and current exact `vehicle_listings` link. Preserve VIN, snapshot, inventory record and physical-store identities. |
| Price receipt | Current independently verified source receipt and certification records. Do not turn CSV `Price`, `feed_price_status=known`, file mtime or import time into a certified advertised-cash observation. |
| Factory evidence | Admitted OEM-specific source and decoder records, preserving original source age, complete installed options and current licensed retention. |
| Operating checks | Current licensed contract/rate/budget configuration, entitlement, watchlist, and separately accepted hosted release record. |

The adapter must use explicit current records and reject ambiguous or multiple identities. The record shapes in this module are an integration contract, not a claim that a matching ready-made SQL view already exists. Recheck current identity, authority and source validity before returning the DTO. Apply the existing private/no-store response and short-lived authorization conventions when an endpoint is implemented.

The assessment bounds the input to 2,000 inventory records and ten competitors. A truncated read must set `complete=false`; it cannot be reported as complete inventory. Only current new vehicles matching the requested OEM are candidates. Other makes, used/CPO or nonpresent rows remain outside this new-vehicle assessment. Unknown make and inconsistent listing/VIN links remain explicit blockers.

## Time and evidence meanings

`expectedCadence.hours` is labeled `operator_reported`. The DTO returns original `sourceModifiedAt` and `appliedAt` separately and always reports observed cadence as `not_established`: one source snapshot cannot establish a repeated schedule. `maxSourceAgeSeconds` is an explicit independently reviewed freshness policy; the module never invents it from the expected four-hour cadence.

The test fixture's eight-hour freshness policy is synthetic test input, not an approved Harte setting. A recent import does not refresh an old file or price receipt. A price's original observed time remains separate from its file and import times. An expired source does not become valid by reparsing it.

Chevrolet certification cannot satisfy an INFINITI assessment. The latest current-pricing/report/inbox/lease/nightly code remains Chevrolet-specific; this module does not expand those endpoints or clear that separate implementation requirement.

## Authenticated server read (13 December 2026)

`src/lib/autospy/existingDealerReadinessAdapter.ts` and `supabase/proposed/autospy_existing_dealer_readiness_read.sql` implement the server seam. Nothing here is installed, granted, routed or deployed.

- `autospy_existing_dealer_readiness_read_candidate(p_user, p_tenant, p_store, p_oem)` is one stable, owner-only statement. It returns nothing unless the user holds the current lifecycle-bound `read_management` grant for that exact store and OEM. It reads the snapshot the store currently stands on, that snapshot's own run binding and mapping row, store inventory with its staged row number and exact listing link, the OEM certification record, license, entitlement and watchlist. It writes nothing and calls no provider.
- `readExistingDealerReadiness` accepts only `{ tenantId, rooftopId, oem }`. Identity comes from the bearer. The candidate commit and the freshness policy come from deployment configuration and are never defaulted. Scopes are rebuilt from each record's own tenant and store columns.
- Dealer identity is compared with the importer's own canonical form (trim, collapse whitespace, upper-case name, address, city, postal, region). The observed side is the partition identity recorded in the snapshot's run report. The digest is a comparison aid.

Configuration, all unset by default:

| Key | Meaning |
| --- | --- |
| `AUTOSPY_EXISTING_DEALER_READINESS_ENABLED` | Must be exactly `true`. |
| `AUTOSPY_READINESS_CANDIDATE_COMMIT` | 40-character commit the hosted acceptance must name. |
| `AUTOSPY_READINESS_MAX_SOURCE_AGE_SECONDS` | Reviewed freshness policy, 1 to 86400. No default. |
| `AUTOSPY_READINESS_OPERATOR_REPORTED_CADENCE_HOURS` | Optional. Displayed as operator-reported only. |

What no record supplies today is returned as `not_checked` and listed in the response's `unsourced` array. It is never reported as passed or as an invented failure:

| Unsourced | Why |
| --- | --- |
| `retained_source_artifact` | The Files.com pipeline stores a content hash, not the immutable bytes. The price-evidence check therefore stays blocked. |
| `price_receipts` | A feed price and its file or import time are not an advertised-cash observation. The own-price receipt proposal records website captures, which the contract cannot yet tie to a feed snapshot. |
| `factory_evidence` | The factory cache holds no retained source digest or completeness record. |
| `license_rate_certification` | No record certifies the provider rate, so the license check is unknown. |
| `hosted_acceptance` | No hosted acceptance record exists. |
| `oem_factory_certification` | Chevrolet only: it has no certification record model. |

Known dependencies found while building this:

- A `read_management` grant can only be provisioned once the store already has a current entitlement and the global release control is on. A store cannot read its own readiness before that. A pre-entitlement operator read would need its own reviewed authority and is not implemented.
- The membership generation is a UUID in the database. The assessment now accepts a UUID or a positive revision number.
- Watchlist `mappingVerified` is taken from the directory's `coverage = 'available'`, the only mapping record there is.
- No endpoint is wired. The adapter needs an isolated edge function and the runtime permission boundary before any caller can reach it.

Verification: `npx vitest run src/lib/autospy/existingDealerReadinessAdapter.test.ts`, and in the scratch database chain `supabase/tests/autospy/existing_dealer_readiness_fixture.ts` after `existing_dealer_feed_stub.sql`. The stub mirrors the real column definitions in `drizzle/migrations` (which is present in this checkout) and a unit test keeps it in step. All fixture identities are synthetic.

## Remaining integration work

Implement the existing-dealer UI and its isolated endpoint, real source certification, the INFINITI live path, narrowly scoped runtime permissions, and hosted acceptance separately. The hosted schema has still not been inspected: the read was built against the `drizzle/migrations` definitions in this checkout, and hosted drift would have to be checked read-only before installation. Do not apply historical instructions or scratch fixture SQL as a production migration plan.

No real Harte UUID, DealerId, path, schedule, entitlement, active grant, source artifact or acceptance has been established by this increment. Unit tests use explicit fixture identities and synthetic evidence.

## Verification

Run `npx vitest run src/lib/autospy/existingDealerReadiness.test.ts`. The suite exercises exact authorization, revoked/current-generation authority, changed mappings, held snapshots, future/stale timestamps, sibling evidence, mismatched listing links, missing retained source and cash/time evidence, wrong-OEM certification, pending baseline, independent release acceptance, and malformed/empty reads.

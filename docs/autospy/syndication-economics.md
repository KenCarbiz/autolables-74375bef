# AutoSpy syndication economics and collection correction

Status: proposal. Nothing here is applied, deployed or enabled. Live MarketCheck
traffic stays off until the owner approves each step below.

## What changed

| Area | Before | After |
| --- | --- | --- |
| Page price | `$1.00` planning price in `mcCost.ts` and the expense planner, but a `$0.10` hard ceiling in `scopedCollectionV2.ts` and its SQL tests, so V2 could never certify the real rate | One constant, `INVENTORY_PAGE_PLANNING_MICROUSD = 1,000,000` ($1.00), in `intelligenceV2.ts`; the ceiling and `planningRates` derive from it; the nightly headroom check needs one full page ($1.00) |
| Rate authority | Any env value at or below the ceiling | Env rate must carry `basis: "contract"`, `approvedBy`, `approvedAt` (not in the future); the database must also hold exactly one current owner-entered row in `autospy_v2_contract_rate` (`rate_basis = 'contract'`, evidence reference, approver). List price is refused |
| Account coordinator | `provider_reserve` reserved the caller's estimate, so a low estimate under-reserved | `provider_reserve` wrapper reserves `GREATEST(estimate, catalog rate)` and refuses negative or non-finite estimates; seeds the `syndication` catalog row at $1.00 list estimate (rights unknown) without overwriting an existing row |
| V1 vs V2 | Mutually exclusive, V1 won if both on | Still exclusive; when the V2 switches are on V1 stands down (`v2_preferred`); both on is a conflict and neither spends |
| Watchlists | One pilot watchlist | Pilot plus `AUTOSPY_V2_WATCHLIST_IDS` (max 20); rooftops are deduplicated across watchlists and claimed once per day; cost is split across every authorized sponsor; requires licence terms with `cross_tenant_reuse = 'permitted'` |
| Batching | Up to 10 ids per request, pages of the configured size | Up to 10 rooftop ids per request (MarketCheck limit) and up to 1,500 rows per page; the run stops as soon as the validated `num_found` is reached and refuses to start a page sequence that cannot finish inside the page limit |
| Identifier types | `provider_dealer_id` used as a rooftop id | Directory rows carry `provider_id_type`; only `mc_rooftop_id` with evidence, verifier and time is collected. Dealer, location and website ids are never substituted |
| Concurrency | Daily claim per dealer | Daily claim plus a page ledger keyed `(run_day, batch_key, page_index)` under an advisory lock; a page can be reserved once per day, later pages need the previous page settled |
| Freshness | Any successful response was fresh | A dealer whose newest provider `last_seen_at` is older than `AUTOSPY_V2_PROVIDER_MAX_AGE_HOURS` (default 48, max 168), missing, or in the future is `stale` and is not persisted as fresh evidence |
| Own inventory | Watched own stores could be bought again | `autospy_v2_own_inventory_source` marks dealers already held under an authorized feed; the claim lists them as `reused` and the reservation refuses them |
| Accounting | One reservation number | Ledger states `reserved`, `dispatched`, `settled`, `billing_uncertain`, `released`; the collector returns `ledger: {reserved, dispatched, settled, billingUncertain, refused}` |
| Invoices | None | Owner enters `autospy_v2_provider_invoice`; `autospy_v2_reconcile_invoice` returns `matched`, `over_billed`, `under_billed`, `ledger_open`, `rate_variance` or `mixed_rates_review` |

Duplicate advertisements: when one rooftop advertises the same VIN more than once
(for example on two websites), the collector keeps the most recently seen
advertisement and counts the duplicate; it no longer fails the night's pull
(owner decision, 2026-12-19). The same VIN at two different rooftops stays two
rows and is handled as a cross-dealer conflict in positioning.

MSRP truth (item 13) was already correct and is now covered by acceptance
tests: a listing with no advertised price keeps `advertisedCents = null`, is
never ranked, and MSRP never stands in for it.

## Expected request counts and cost

Requests per run follow `projectSyndicationRequests` and the acceptance tests in
`src/lib/autospy/syndicationAcceptanceV2.test.ts` (simulated provider):

| Competitor rooftops | Listings | Paid requests per run | At $1.00 | 30 nightly runs |
| --- | --- | --- | --- | --- |
| 5 | 750 | 1 | $1.00 | $30 |
| 10 | 1,500 | 1 (no empty page) | $1.00 | $30 |
| 10 | 1,501 | 2 | $2.00 | $60 |
| 11 | 100 | 2 (10-id cap) | $2.00 | $60 |
| 20 | 3,000 | 2 | $2.00 | $60 |
| Two watchlists sharing a rooftop | any | the shared rooftop is collected once | split across sponsors | |
| Second scheduler invocation same day | any | 0 | $0 | |
| Per-VIN positioning of the whole lot | any | 0 extra | $0 | |

Each request also uses one call of the plan's 5,000 monthly calls. One nightly
request is about 30 calls a month, so the call quota is not the limit; the
per-call data fee is.

## Owner evidence needed before any paid request

1. Contract rate from the MarketCheck agreement (not list price):

```sql
INSERT INTO public.autospy_v2_contract_rate
 (contract_ref, product, endpoint_path, microusd_per_request, max_rows_per_request,
  max_ids_per_request, rate_basis, evidence_ref, approved_by, approved_at, valid_from, valid_until)
VALUES ('<contract ref>', 'dealer_inventory_syndication', '/v2/dealerships/inventory',
  <contracted micro-USD per request, at most 1000000>, 1500, 10, 'contract',
  '<invoice or agreement reference>', '<owner>', now(), now(), '<contract end>');
```

2. Licence terms: `UPDATE public.autospy_v2_license SET cross_tenant_reuse = 'permitted' | 'prohibited', terms_evidence_ref, terms_verified_by, terms_verified_at WHERE provider = 'marketcheck';`
   With `prohibited` or `unknown`, V2 makes zero paid requests. Retention stays `retention_seconds`.
3. Verified rooftop ids: for each watched dealer, set `provider_id_type = 'mc_rooftop_id'` with `provider_id_evidence_ref`, `provider_id_verified_by`, `provider_id_verified_at`. Rows left `unverified` are not collected.
4. Optional own-inventory reuse rows in `autospy_v2_own_inventory_source`.
5. Matching env: `AUTOSPY_V2_INVENTORY_PAGE_MICROUSD`, `AUTOSPY_V2_CERTIFIED_INVENTORY_RATE` (JSON) with `basis`, `approvedBy`, `approvedAt`, and `AUTOSPY_V2_WATCHLIST_IDS` if more than the pilot.

## Apply order (each step needs the owner's approval)

1. `supabase/proposed/marketcheck_reserve_contract_floor.sql` (after drizzle 0007 and 0088).
   Then run `supabase/manual/marketcheck_reserve_acl_readback.sql`: the wrapper's executors must be service_role (plus the owner), the core's the owner only, and no runtime role may create in `public`.
2. `supabase/proposed/autospy_v2_syndication_economics.sql` (after drizzle 0076, the baseline advance).
3. `supabase/manual/autospy_sandbox_exec_revoke.sql`, because Lovable's `sandbox_exec` receives SELECT and INSERT on every new public table.
4. Record the owner evidence above.
5. Deploy `autospy-jobs` (frontend publishing does not deploy functions).
6. Only then turn on the V2 switches. Keep `AUTOSPY_COLLECTION_ENABLED` off.

Applying step 2 marks every directory row `unverified`, so V2 collects nothing
until step 4 is done. That is intended.

## Rollback

- `supabase/proposed/autospy_v2_syndication_economics.rollback.sql` drops the new
  functions, restores the previous scope, claim and legacy reservation bodies, and
  leaves the new tables and columns inert.
- `supabase/proposed/marketcheck_reserve_contract_floor.rollback.sql` restores the
  original `provider_reserve` and keeps the catalog row.
- Frontend and edge code roll back by redeploying the previous `autospy-jobs`.
  With the proposal rolled back the new collector refuses to reserve (missing
  RPC), so it fails closed rather than spending.

## Certification evidence

- `scripts/test-autospy-syndication-economics.sh`: base AutoSpy suite, proposal
  applied twice, every transactional AutoSpy check rerun, 60 economics checks,
  8-way concurrent page reservation (one winner), 6-way concurrent claims,
  rollback and reapply. PostgreSQL 16.15 and 17.12.
- `scripts/test-marketcheck-launch-sql.sh` with `40_reserve_contract_floor.sql`:
  235 checks on PostgreSQL 16 and 17.
- `scripts/test-marketcheck-reserve-floor-acl.sh`: hosted-shaped effective ACL with a
  NOSUPERUSER installer, Supabase and Lovable default privileges and preserved
  PUBLIC, anon and sandbox_exec grants; no role but service_role reaches the
  wrapper and none reaches the core; rollback restores service_role only.
- `RESERVE_FLOOR=1 scripts/test-autospy-competitor-reserve.sh`: the AutoSpy
  consumer's races still hold over the wrapper.
- `scripts/test-autospy-runtime-boundary.sh` and the Deno fixtures
  (`combined_v2_fixture.ts`, `combined_live_chevrolet_fixture.ts`,
  `pending_baseline_fixture.ts`) drive the real collector against the proposal
  on PostgreSQL 16 and 17. `supabase/tests/autospy_economics/fixture_owner_evidence.sql`
  records synthetic owner evidence in scratch databases only.

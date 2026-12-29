# auto(SPY) national rollout backend: release evidence

Branch `claude/project-thread-hi522h`, based on `main` at `0fb120d` (PR #270).
Directive: Ken, 29 December 2026 ("MASTER DEVELOPMENT DIRECTIVE"). Tracking issue #173.

Scope of this delivery: development, local tests and a proposed SQL package.
Nothing here was deployed, applied, scheduled or activated, and no paid provider
request was made. Every result below was produced by a command that was actually
run in this container; anything not run is listed as not run.

## 1. Audit of what already existed

| Area | Existing (kept, not modified) | Gap closed here |
| --- | --- | --- |
| Account gate | `_shared/providerBudget.ts admitProviderCall` -> `provider_call_admit_v2` + `provider_reserve`; 3,000 calls/month (`MARKETCHECK_MONTHLY_LIMIT`, `provider_call_budgets`) | AutoSpy layer under it: product, rooftop, category (startup / recurring / syndication), endpoint, run, enrichment job, daily, concurrent ceilings |
| Syndication planning | `intelligenceV2.ts` (1,500 rows, 10 rooftop ids, $1/page planning), `autospy_v2_syndication_economics.sql` | Versioned watchlists, bin-packed plan, stop at validated total, unstable / incomplete page handling |
| Dedupe | `batchInventoryV2.ts` (PR #254) | Preserved; rollout dedupe adds equal-time price conflict and cross-rooftop flags |
| Quota headers | `responseSemantics.readQuotaHeaders` (PR #189, x-quota-* only) | Reused as is |
| Preview engine | `src/lib/autospyNational` (PR #270, synthetic) | Backend equivalent with versioned policy, match classes and evidence |
| Sandbox | none (no host or credential handling anywhere) | `environment.ts`: sandbox host, `mc_test_` credential, no production fallback |
| NeoVIN batch | none | `enrichment.ts` batch adapter |
| VIN registry | none | `vinRegistry.ts` + `autospy_vin_registry` |
| Second provider / failover | none | `adapter.ts` mock secondary, `failover.ts` circuit breaker |
| Spend alerts | none | 50/75/90/100% alerts, deduplicated by key |

### Provider call-site inventory

Every edge function that calls a paid provider already admits through
`admitProviderCall` (checked with `grep -rln admitProviderCall supabase/functions`):
autospy-jobs `collectJob.ts` and `collectV2Job.ts`, instant-vin, marketcheck-comps,
marketcheck-incentives, marketcheck-title-report, marketcheck-recalls,
marketcheck-specs, marketcheck-sync, vehicle-enrich, market-valuation-write (the 12
MarketCheck sites), plus oem-window-sticker, blackbook-values, google-reviews,
firecrawl-scrape and crawl-advertised-prices for other providers. No frontend code
calls a paid provider. The new rollout code is a library in `src/lib/autospy/rollout`
and is not imported by any screen, so it is absent from the production bundle.

## 2. Architecture (new files)

`src/lib/autospy/rollout/`:

- `types.ts` normalized observation (one shape for every provider, with field sources)
- `environment.ts` local/ci -> mock only; sandbox -> `api.sandbox.marketcheck.com` and a
  `mc_test_` credential only; production refuses a test credential and needs explicit
  authorization; there is no fallback between them; secrets are redacted in errors
- `adapter.ts` provider-independent contract (capabilities, rooftop validation,
  inventory page, normalization, maximum cost). MarketCheck adapter plus a mock
  secondary provider with a deliberately different payload shape
- `spendGuard.ts` reference model of the reservation ledger (the SQL is authoritative)
- `collection.ts` watchlists (5 standard, 10 only with entitlement and approval, same
  OEM, verified rooftop id, no self or sister store), collection planner, dedupe, executor
- `vinRegistry.ts` shared factory configuration, field-level evidence hierarchy,
  OEM rules (INFINITI decoder option codes untrusted, per Ken 13 Dec), re-enrichment reasons
- `enrichment.ts` enrichment planner and NeoVIN batch adapter (100-3,000 VINs)
- `marketPosition.ts` match classes A-D, configuration signature, price normalization,
  versioned position policy, model/trim and dealership summaries
- `failover.ts` health controller, circuit breaker, failover decision
- `economics.ts` subscription economics
- `orchestrator.ts` daily cycle (resumable steps, lease), schedule, readiness, one
  shared snapshot, customer-safe projection
- `nationalFixture.ts` converts the PR #270 synthetic fixture into backend inputs

`supabase/proposed/autospy_rollout_backend.sql` (+ `.rollback.sql`): registry, enrichment
claims, controls, contract rates, ceilings with audited history, reservation ledger,
alerts, and the functions `autospy_claim_vin_enrichment`, `autospy_rollout_reserve`,
`_dispatch`, `_settle`, `_reconcile`, `_emergency_stop`, `_summary`. Service role only,
RLS on every table, definer functions pin `search_path`. It is layered under the
existing account gate: an AutoSpy call must pass both.

## 3. Financial gateway

Reservation order (first refusal wins): replay of the same request id (no second
row, duplicate alert) -> environment mismatch (alert) -> emergency stop -> release
switch -> authorized caller -> contract rate known -> entitlement -> request size ->
amount = max(rate x units, caller estimate) -> account call ceiling -> syndication
pages per day -> money ceilings (account day/month, product, rooftop, category,
endpoint if configured, run, enrichment job, concurrent open exposure). A scope
without a configured ceiling refuses (only an endpoint row is optional).
Discretionary work is refused above 90% of a ceiling. Dispatch rechecks the stop
and release switch. Settlement: answered -> settled at the contract rate; no answer
-> `billing_uncertain` (still counted); never sent -> released. Reconcile needs
invoice evidence. Ledger states: reserved, dispatched, settled, billing_uncertain,
released, refused.

Proposed pilot ceilings (for Ken's approval, not installed): account 3,000 calls/month
(unchanged), $80/day, $150/month; AutoSpy product $150; startup enrichment $75,
recurring enrichment $75, syndication $75; run $2; concurrent $5; 2 syndication
pages/day. Alerts at 50/75/90/100% of $75 = $37.50 / $56.25 / $67.50 / $75.00.

## 4. Acceptance results (actually run)

| Check | Command | Result |
| --- | --- | --- |
| Rollout unit + synthetic acceptance | `bunx vitest run src/lib/autospy/rollout/` | 5 files, 71 tests passed |
| Full suite | `bun run test` | 881 files passed, 2 skipped; 14,566 tests passed, 39 skipped |
| Typecheck | `bunx tsc -p tsconfig.app.json --noEmit` | clean |
| Build | `bun run build` | built (chunk-size warnings only, pre-existing) |
| SQL proposal | `bash scripts/test-autospy-rollout-sql.sh` on PostgreSQL 16.16 | 46 checks ok, exit 0 |
| PostgreSQL 17 | not installed in this container | NOT RUN |
| Sandbox integration | see section 5 | NOT RUN (no credential) |

Synthetic scenarios pinned by the tests:

- Economics: startup $61, recurring $54, combined $114 (125 own, 5 x 125 competitors,
  300 new VINs, $1 page, $0.08 VIN, 30 runs).
- National fixture: 42 own vehicles, 210 offers, 8 material, 32 competitive,
  $8,750 total; equipment-unknown competitors never become exact matches.
- N8142: MSRP $60,000, own $54,995 (discount $5,005); competitors $55,695 / $56,495 /
  $57,995 / $58,495 / $59,495 (fifth discount $505); advantage $700; proposal $55,495;
  gross $500; remaining $200. (The handoff's $1,005 fifth discount is an arithmetic
  error; $505 is pinned, as in PR #270.)
- Pagination: 1,499 / 1,500 / 1,501 rows -> 1 / 1 / 2 pages; stop at the validated
  total; a changing total stops as `unstable_total`.
- Ledger races (SQL): 16 concurrent reservations against a $0.24 ceiling grant exactly
  3; 8 concurrent planners claim 50 VINs exactly once in total.
- NeoVIN batch: a submission timeout is `submission_uncertain` and is never resubmitted;
  a VIN with sufficient evidence is not decoded again.
- Outage: own inventory via SFTP while the provider is down keeps the snapshot,
  marks it stale, and withholds the customer claim.
- Emergency stop: refuses new work, blocks a queued dispatch, keeps in-flight exposure.

## 5. Sandbox and zero-production evidence

- `curl https://api.sandbox.marketcheck.com/v2/dealerships/inventory` (no key) answered
  401 "Invalid authentication credentials": the host is reachable, a key is needed.
- No MarketCheck sandbox (`mc_test_`) credential exists in this environment, so no
  authenticated sandbox call was made. The adapters are certified against
  contract-faithful mocks only.
- No request was sent to `api.marketcheck.com`. Tests run in `local`/`ci` mode, where
  `resolveProviderEndpoint` returns the mock only; the production path refuses a test
  credential and requires `productionAuthorized`.
- No provider data was sent to any external AI service; no dealership data was sent
  to the sandbox.

## 6. Install and rollback (for later, each step needs Ken's approval)

1. Ken approves contract rates, ceilings and the release state (rows in
   `autospy_rollout_rate` / `autospy_rollout_ceiling`; ceiling changes need an approver
   and reason and are recorded in history).
2. Promote `supabase/proposed/autospy_rollout_backend.sql` to a migration and apply once
   (idempotent; ends with `NOTIFY pgrst`). Controls default to `production`, release off.
3. Wire `autospy-jobs` to call `autospy_rollout_reserve` / `_dispatch` / `_settle` around
   each provider request, after `admitProviderCall`. The edge size guard has about
   100 B of headroom on autospy + `_shared`, so this needs trimming or a split function.
4. Sandbox run with Ken's `mc_test_` key (environment `sandbox`).
5. Production activation: separate approval.

Rollback: `supabase/proposed/autospy_rollout_backend.rollback.sql` drops the functions
and trigger and keeps the tables for audit; reapplying after rollback is tested.

## 7. Outstanding owner decisions and approvals

- MarketCheck contract rates (syndication page, NeoVIN per VIN) and contract reference;
  licensing, retention and cross-tenant reuse terms (the registry defaults to
  per-product scope and refuses cross-tenant reuse until permitted).
- Ceilings above (proposed only) and alert recipients (notifier is simulated outside
  production).
- A sandbox `mc_test_` key entered by Ken, and whether NeoVIN batch is enabled on the
  account.
- Applying the SQL, wiring autospy-jobs, deploying, scheduling (4:30 preflight,
  7:00 report target in the rooftop's IANA zone).
- Super Admin screens for these controls were not built and no screenshots were
  produced; PostgreSQL 17 and a CI job for the SQL script are not set up (adding a CI
  job costs runner minutes; not added without approval).

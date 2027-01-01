# AutoSpy Hartford INFINITI release candidate

Branch `claude/autospy-release-completion-20261231`, based on `5d4e4fe7` with ChatGPT PR #279 head `6eb4c647` merged in. Nothing on this branch is merged to main, installed on the hosted database, deployed or scheduled.

Status words used below:

- **Implemented**: code on the branch.
- **Tested**: covered by automated tests on the branch.
- **Merged**: on main.
- **Installed**: hosted SQL applied.
- **Deployed**: edge function live.
- **Operational**: running on a schedule with real data.

## 1. Requirements traceability

| Requirement | Where | State |
| --- | --- | --- |
| Gate refusals named, not `provider_status_0` | `src/lib/autospy/provider.ts`, `collect.ts` | Implemented, tested |
| Daily cycle endpoint on the #279 ledger | `supabase/functions/autospy-jobs/cycleJob.ts` | Implemented, type-checked; default off |
| Combined syndication (up to 10 rooftop ids per request) | `rollout/collection.ts` `planCollection` | Implemented, tested (1 request for 5 competitors) |
| Interrupted-run recovery, no repeat of paid work | `rollout/orchestrator.ts` `rpcCycleStore`, `supabase/proposed/autospy_rollout_cycle_store.sql` | Implemented, tested; SQL certified on PG16 and PG17 (CI) |
| VIN evidence reuse, no decode bought | `rollout/cycleRuntime.ts`, `evidenceInventory.ts` | Implemented, tested |
| Six evidence tiers; exact build only with trusted codes + MSRP | `evidenceInventory.ts` `evidenceTier` | Implemented, tested |
| Registry import, dry run | `planRegistryImport`, `scripts/autospy-vin-evidence-dryrun.ts` | Implemented, tested; no hosted write |
| Quality assurance and immutable snapshot | `qualityAssurance`, append-only `autospy_rollout_snapshot` | Implemented, tested |
| Morning report from the snapshot | `rollout/cycleReport.ts` | Implemented, tested; delivery not wired (separate approval) |
| Live national dashboard | `national_snapshot` op + `src/lib/autospyNational/live.ts` | Implemented, tested |
| Separate demo environment | `/autospy-national-demo` | Implemented, tested |
| Customer projections (MarketProof, Customer Room, MarketPASS) | `rollout/sharedProjection.ts` | Contract implemented, tested; surfaces not wired |
| Super Admin operations | `operator_operations_status`, `AutospyOperations.tsx` | Implemented, tested |
| Cron secret migration + per-job verify | `supabase/manual/cron_secret_*.sql`, `docs/autospy/cron-secret-runbook.md` | Prepared; owner-run |
| Simulated morning email | `scripts/autospy-simulate-morning-delivery.ts` | Implemented; sends nothing |
| Sandbox certification | `scripts/autospy-sandbox-certify.ts` | Harness passes offline; **not run against the sandbox** (no `mc_test_` key, no network path here) |

Live national screens: dashboard, inventory, market position, model drill, VIN price/discount/equipment/evidence, aging, supply, reports, competitors, collection, More. Still demo-only (they say so in live mode): price history, channels, decisions, assignments, simulator, review, executive, monthly impact, MarketProof. The decision and executive screens wait on the management SQL in ChatGPT's lane (#147/#148/#182/#190).

## 2. Migration order (owner-approved installs, through Lovable)

1. ChatGPT's aggregate ceiling SQL (`chatgpt/autospy-aggregate-ceiling-20261231`), when certified.
2. `supabase/proposed/autospy_rollout_cycle_store.sql`. No `BEGIN`/`COMMIT`, no `DROP TABLE`, no `sandbox_exec`. Safe to apply twice.
3. Owner-run in the SQL editor: `supabase/manual/cron_secret_to_vault.sql`, then the rotation in `docs/autospy/cron-secret-runbook.md`.
4. Registry import: dry run only in this release. Hosted writes wait on MarketCheck licensing terms.

## 3. Edge deployment order

1. `autospy` adds the `national_snapshot` and `operator_operations_status` reads. It is read-only and makes no provider calls.
2. `autospy-jobs` adds #279's ledger enforcement and `/cycle`. It deploys with `AUTOSPY_CYCLE_ENABLED` unset, so `/cycle` answers `cycle_disabled`.

After each deploy: confirm that file hashes match the branch, and that `POST /autospy-jobs/cycle` with no secret returns 401.

## 4. Environment (AutoLabels Supabase edge secrets)

| Name | Value for install | Value at activation |
| --- | --- | --- |
| `AUTOSPY_ROLLOUT_LEDGER` | `enforce` | `enforce` |
| `AUTOSPY_CYCLE_ENABLED` | unset | `true` (owner) |
| `AUTOSPY_CYCLE_ROOFTOPS` | `45cdc1e0-7e88-4b44-9d07-27369d74ab21` | same |
| `MARKETCHECK_API_KEY` | present (production) | same |
| `RESEND_API_KEY`, `AUTOSPY_DIGEST_FROM` | per `morning-delivery-setup.md` | same |
| `AUTOSPY_DELIVERY_ENABLED` | unset | `true` only after the simulated and one supervised send |

The MarketCheck launch control (`marketcheck_launch_control`, currently `not_ready`, syndication paused) is switched by the owner, not by code.

## 5. Database permission verification

Run `supabase/manual/autospy_release_verify.sql` (read-only) before install, after install and after deploy. Baseline on 31 Dec 2026:

| Check | Result |
| --- | --- |
| Cycle store installed | no (expected) |
| Cycle store not callable by anon/authenticated | ok |
| Spend ledger installed | ok |
| Syndication contract rate | ok, 1,000,000 microusd per page |
| Global release on / Harte not stopped | ok / ok |
| Launch state | not_ready, syndication paused |
| Hartford watchlist, 5 competitors | ok |
| Hartford feed trusted in 36 h | ok (1 Jan 02:20 UTC) |
| No literal cron secret | **17 jobs still have one** |
| Daily cycle not scheduled | ok |
| No paid AutoSpy call since 17 Dec | ok, 0 |

## 6. Financial enforcement evidence

- Owner policy: $75 one-time startup enrichment, $75 combined recurring monthly, $150 first month, 3,000 shared MarketCheck calls per month, no automatic increases. Enforcement belongs to ChatGPT (PR #279 and the aggregate branch).
- The cycle adds no spending path. Every paid page needs a hosted ledger reservation (`autospy_rollout_reserve`, no replay), the account gate (`admitProviderCall`) and dispatch. A refused request is settled `never_sent` and is not billable. A per-run in-process bound ($2 per run, 2 syndication pages per day) sits under it.
- Hartford's expected daily spend is one combined request for five competitors. At $1.00 per call that is about $30 a month if every competitor fits on one page. The cycle buys no VIN decodes.

## 7. Test evidence (branch head)

- Full application suite: 14,690 tests passed, 39 skipped (at `683238c2`). AutoSpy suites re-run at each later commit.
- `tsc` clean; `bun run build` succeeds; `deno check` clean for `autospy` and `autospy-jobs`; edge mirror and upload checks pass.
- PostgreSQL: cycle store proposal installed twice and checked on PG16 and PG17 (GitHub Actions "AutoSpy cycle store candidate", `ea563738`, success).

## 8. Installation checklist (each line needs owner approval)

1. Merge #279 and the aggregate ceiling branch (ChatGPT certification), then this branch.
2. Install the cycle store (section 2). Run the verify query.
3. Deploy `autospy`, then `autospy-jobs` (section 3). Check hashes and the 401 probe.
4. Move and rotate the cron secret (runbook). Verify all 17 jobs.
5. Run the sandbox certification with a `mc_test_` key from a machine that can reach the sandbox.
6. Switch the launch control for syndication, set `AUTOSPY_CYCLE_ENABLED=true`, then run `/cycle` once by hand.
7. Check: one ledger row settled, one provider event answered, snapshot quality, the report subject, the Super Admin panel.
8. Schedule: `supabase/manual/autospy_rollout_schedule.sql` with its confirmation value.

## 9. Rollback

- Stop collection at once: Super Admin "Stop AutoSpy for Harte" (tenant stop), or unset `AUTOSPY_CYCLE_ENABLED`. Either takes effect before the next request.
- Remove the schedule: `SELECT cron.unschedule('autospy-daily-cycle');`
- Functions: redeploy `autospy` and `autospy-jobs` from `5d4e4fe7`.
- The cycle store tables stay for audit. Their functions can be revoked from `service_role`; published snapshots are append-only.
- Cron secret: runbook rollback section.

## 10. First-day operating acceptance

- 04:30 ET preflight ran once; a second firing returned `already_published`.
- Exactly one syndication request per batch in `autospy_rollout_ledger`, settled, with no `billing_uncertain`.
- The snapshot for Hartford is `complete` with 5 of 5 competitors, or the report states which were not checked and why.
- Stored decodes reused (38 Hartford VINs); 0 decodes bought.
- The dashboard shows today's positions, and the live screens show no demo content.
- The morning report subject and body match the snapshot facts.
- Month-to-date spend in Super Admin matches the ledger.

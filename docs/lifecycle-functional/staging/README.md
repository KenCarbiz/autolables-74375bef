# Lifecycle staging manifest

Pinned source: `49066ab` on `claude/lifecycle-increment-e`. That is main at `057e3b8` plus PR #230. Base for every diff: `19c8dc2`, the main commit just before #224.
Scope: #224, #225, #227, #228, #229 and #230. #226 (MarketCheck Launch Control) is excluded entirely, and it shares no file with these PRs.
Nothing here has been pushed to staging, applied to a database, or deployed.

`manifest.tsv` lists 119 paths. Each row has the action, the source PRs, the base blob, the pinned blob and the pinned sha256.

| Action | Count | What to do |
| --- | --- | --- |
| copy_new | 30 | New runtime files. Copy them as is. |
| copy_if_base_matches | 7 | Modified runtime files. Copy the pinned file only if the staging blob equals `base_blob`. If it doesn't, the file drifted on staging, so apply the PR hunks instead. |
| hunk_review | 3 | Shared files. Apply only the hunks below, never the whole file. |
| regenerate | 1 | `bun.lock`. Regenerate it with `bun install` after the `package.json` hunk. Don't copy it. |
| copy_nonruntime | 61 | Tests, docs, handoff references and test scripts. These are optional on staging, but bring them along to run the suites. |
| sql_apply_in_order | 10 | Five proposed SQL files and their rollbacks. Order and rules are below. |
| deploy_separately | 1 | `supabase/functions/notify-getready`. Not part of a frontend sync. |
| production_only_do_not_run | 6 | Harte isolation runbook. It is hardcoded to the production tenant. |

No non-lifecycle commit between base and pin touched any manifest path. That includes #226, the MarketPASS and autofilm commits, migration 0088 and the Lovable plan commits. A pinned file therefore carries only lifecycle changes, provided staging matches the base.

## Never copy

`.env*`, `supabase/config.toml` (the project ref), `src/integrations/supabase/types.ts`, `drizzle/**` (the journal and snapshots, including 0085 from `e1d4600`), and anything from #226. The lifecycle code reads tables through an untyped client, so it doesn't need regenerated types to typecheck.

## Shared-file hunks

- `src/App.tsx`, from #224 and #228. It adds three lazy imports: `LotAddendums`, `VehicleJourney` and `ShowroomDesk`. It adds a DEV-only `LifecycleDesignFixture` import and route, `/lifecycle/design-fixture/:screen`, behind `import.meta.env.DEV`. It adds four gated routes inside `GatedLayout`: `/lot-addendums`, `/lifecycle/showroom`, `/lifecycle/vehicle/:vehicleId` and `/lifecycle/vehicle/:vehicleId/:step`. Nothing else changes, and navigation (AppRail) is untouched.
- `src/hooks/useCommandCenter.ts`, from #227. It imports `canonicalStockNumber`. `fetchVehicleRow` also reads `vehicle_files.stock_number`, and `toCommandVehicle` uses `canonicalStockNumber` for the file, listing and market stock numbers.
- `src/hooks/useCommandCenter.ts`, from #229. It adds the `getready_dispatch_failed` audit title. `AuthorizationOutcome.lifecycle` and `moveLifecycleToAuthorized` call the `authorize_vehicle_for_get_ready` RPC after a confirmed dispatch, and a failed call adds a note.
- `package.json`, from #225. It adds one devDependency, `"@fontsource/selawik": "^5.2.1"`, which only the DEV fixture imports. That is the only new package in the whole closure.

## Code closure

The imports of every runtime file resolve inside the manifest or to files present at base. One prerequisite changed after base: `src/pages/admin/childRoutes.tsx`, which #226 changed and the existing `App.tsx` imports. The lifecycle hunks don't depend on that change, so the staging copy stays as it is.

## Database closure (staging must already have these)

Tables read: addendum_signings, addendums, audit_log, deal_versions, dealer_profiles, dept_signoff_tokens, description_cases, description_channel_versions, detail_signoffs, document_lifecycle_events, generated_documents, get_ready_holds, get_ready_invoices, get_ready_policies, get_ready_records, get_ready_tasks, install_proofs, lot_label_replacement_tasks, marketcheck_sync_config, pdi_signoffs, prep_sign_offs, qr_codes, recall_service_tasks, recon_estimates, safety_inspection_item_failures, safety_inspections, service_requests, stale_document_flags, vehicle_delivery_clearance, vehicle_exceptions, vehicle_files, vehicle_ingest_ledger, vehicle_instances, vehicle_lifecycle, vehicle_listings, zebra_print_jobs.

RPCs: accept_addendum, authorize_vehicle_for_get_ready, decide_service_request, issue_vehicle_ready_token, mark_addendum_getready_dispatched, mark_vehicle_retail_ready, record_vehicle_handover, review_install_proof.

Edge functions the touched hook calls: crawl-advertised-prices, factory-sticker-orchestrate, generate-vehicle-forms, marketcheck-recalls and notify-getready. Before any walkthrough, staging must point these at mocked or disabled transports: no live email, no paid calls, no crawl.

## SQL order (staging only, each needs approval)

1. `20261217000000_lot_label_replacement_tasks.sql`, then `20261217100000_lot_label_replacement_capability_hardening.sql`, in one transaction. The base file alone leaves the replacement RPCs open to any member and to anon's default EXECUTE. Never apply it without the hardening. The hardening file is byte-identical to `7dfd5d8`, the version that matches the live bodies.
2. `20261217110000_record_vehicle_handover.sql`
3. `20261217120000_lifecycle_marker_event_guard.sql`
4. `20261217130000_install_proof_review.sql`

Rollbacks run in reverse order. These files live outside `supabase/migrations`, so no sync auto-applies them. Steps 2 to 4 match the production package in `increment-b/APPLY-ALL-THREE.sql`.

## Before any push to the staging repo

- Find the staging-synced repo and branch from the owner or from the staging Lovable settings. Staging HEAD `98cb775` is not in this repository.
- Confirm that a sync deploys no edge functions and applies no migrations.
- No force-push. Land it as one commit or PR on the staging branch.
- Run the staging checks: typecheck, `bun run test`, the 15 fixtures, and `supabase/tests/lifecycle_certification.sh` on scratch Postgres.

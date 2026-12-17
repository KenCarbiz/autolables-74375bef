# Lifecycle functional integration: Increment A evidence

Branch `claude/lifecycle-functional-integration`, from main `d4083e3` (after PRs #224 and #225).
This is development only. Nothing here was deployed, migrated, published, activated or written to live data.

## 1. What changed

**New production code.** Read-only. Pilot-gated by `lot_addendums_pilot`, which is off by default.

| File | Purpose |
|---|---|
| `src/lib/lifecycle/readModels/journeyFacts.ts` | Typed facts for one vehicle, built from existing tables. Every source is a `Read<T>`, so a failed read shows as unknown and never as complete. Also holds the phase derivation, episode filters and stage-clock events. |
| `src/lib/lifecycle/readModels/screenViews.ts` | Pure builders that turn facts into the approved view models for Lifecycle 01-07 and Workspace 04. |
| `src/lib/lifecycle/readModels/inventoryDesk.ts` | One read model for the Inventory Desk, Showroom metrics and selection summary, built on `planBatch`. |
| `src/hooks/lifecycle/useVehicleJourney.ts` | Supabase reads, scoped to the primary rooftop through `loadScopedInventory`. Fails closed. Deal data is never requested without `can_view_deals`, and no customer name or contact data is selected. |
| `src/pages/lifecycle/live/VehicleJourney.tsx` | `/lifecycle/vehicle/:vehicleId/:step?`. The steps are intake, authorize, get-ready, verify-install, print, retail-clearance, delivery and installation-proof. |
| `src/pages/lifecycle/live/ShowroomDesk.tsx` | `/lifecycle/showroom`: Workspace 02 over the same rows as the Lot Addendums desk. |

**Presentation components.** These edits are additive only and change no markup when the new props are absent.

- `NextHandoff` accepts `onNavigate`. A `blockedReason` shows the reason and disables the button instead of leaving an inert control.
- `PhaseStepper` accepts `onSelect` for deep links.
- `InventoryDeskScreen` and `ShowroomHeaderScreen` accept `live` (`DeskInteraction`).
- `InstallationProofScreen` accepts `onSubmit`.
- `HandoffView` gains the optional fields `to` and `blockedReason`.

**Proposed SQL.** It is not applied and lives outside the migrations folder:

- `supabase/proposed/20261217100000_lot_label_replacement_capability_hardening.sql`, with its `.rollback.sql`
- `supabase/tests/lot_label_replacement/20_capability_hardening.sql`

**Protected paths.** These were not touched: `docs/lifecycle-handoff/*`, `src/pages/lifecycle/fixtures.ts`, `scripts/render-lifecycle-fixtures.cjs`, the AppRail and navigation, the artwork, `LotAddendums.tsx`, `ReadyBoard.tsx` and `useLotAddendums.ts`.

## 2. Screen-to-source map

"Episode" means `vehicle_instances.id` with `status='active'`.

| Screen | Authoritative sources read | Permission authority | Actions (existing routes) |
|---|---|---|---|
| WS01 Inventory Desk | Existing `/lot-addendums` (`useLotAddendums`: `loadScopedInventory`, `generated_documents`, `install_proofs`, `vehicle_instances`, `stale_document_flags`) | `can_view_print_queue` (route rule), `can_print` (print button) | Existing verified implementation |
| WS02 Showroom Header | Same rows and selection rules via `deskCounts` | `can_view_print_queue` | Row action opens the vehicle journey. Review opens `/lot-addendums` |
| WS03 Print Workbench | Existing `/lot-addendums` batch review: `planBatch`, `openPacketPrintSheet`, `transitionDocument`, `lot_addendum_batch_printed` | `can_print` | Existing verified implementation |
| WS04 Installation Proof | `install_proofs` for the current episode (photo and signature as booleans only) | `can_view_inventory`. Installers submit at `/install/:token` | Opens `/vehicle-file/:id` |
| L01 Intake | `vehicle_lifecycle`, `vehicle_instances`, `vehicle_ingest_ledger`, `vehicle_files.stock_number` | `can_view_inventory` | Opens `/get-ready-command`. Blocked on a preload exception or running preload |
| L02 Authorization | `get_ready_tasks` (episode), `vehicle_lifecycle.authorized_at`, `audit_log` `getready_dispatched` | Server manager role set (`authorize_vehicle_for_get_ready`, notify-getready) | Opens `/get-ready-command/:id` |
| L03 Get Ready | `get_ready_tasks`, `get_ready_holds`, `get_ready_policies.timezone`, `get_ready_records.delivery_target` | `get_ready_can_act_on_task` (server) | Opens `/get-ready-command/:id` |
| L04 Install Verification | `install_proofs` (episode, catalog, deduplicated), `generated_documents` printed versions, `lot_label_replacement_tasks` | `can_view_inventory` | Opens `/vehicle-file/:id` |
| L05 Print and Replacement | `generated_documents`, `lot_label_replacement_tasks` (episode) | `can_print`, plus the RPCs (see section 9) | Opens `/print-center/:id` |
| L06 Retail Clearance | `vehicle_delivery_clearance` (episode-checked), `vehicle_listings.published_at`, replacement task, `addendums.price_verified` | Manager role set (`mark_vehicle_retail_ready`) | Opens `/get-ready-command/:id`. Blocked unless the server says cleared |
| L07 Deal and Delivery | `addendums` (no PII columns), `deal_versions`, `addendum_signings` | `can_view_deals`, checked before any read | Opens `/deals/:id`. Blocked by clearance and current-version consent |

## 3. How the journey phase is derived

There is no new enum. The server `vehicle_lifecycle.state` decides the first three steps:

- INGESTED and PRELOAD_* map to Intake.
- AWAITING_MANAGER_AUTHORIZATION maps to Authorize.
- The service-floor states map to Get Ready.

After Get Ready, the first unmet evidence gate decides the step, in this order: unverified current-episode proof, then an open replacement or unprinted addendum, then retail clearance not met, then deal and delivery.

ON_HOLD, WHOLESALE, REMOVED, a missing state or an unreadable state has no step. All seven steps then show as upcoming, with a notice naming the hold.

## 4. Test results (commit at PR head)

| Check | Result |
|---|---|
| `bunx tsc -p tsconfig.app.json --noEmit` | Clean |
| `bun run test` | 791 files, 12,540 passed, 34 skipped, 0 failed |
| New tests: read models | 26 |
| New tests: live routes | 10 |
| New tests: icon geometry (SVG and container sizes) | 6 |
| `bun run build` | Passes. No Selawik in `dist/`. The design-fixture route is not in the production bundle |
| Original replacement-task SQL suite | 17 PASS |
| Hardening SQL suite (scratch PostgreSQL 16) | 8 PASS checks and 6 refusals. Rollback restores the applied functions |

## 5. Visual certification

The 11 fixtures were rendered with `scripts/render-lifecycle-fixtures.cjs` and scored with the handoff `06-qa/score_screens.cjs`. References, masks, viewport and scorer are unchanged.

Every screen is at or above its PR #225 floor. Five are byte-identical to the committed candidates. The rest differ by +1.5e-5 to +1.4e-4.

Fixture pixels from this branch are byte-identical to main in the same environment. The new optional props change nothing in the fixtures.

There is one measurement variance:

- **Cause.** This container ships `/etc/fonts/conf.d/56-prefer-inter.conf`, which aliases "Segoe UI" to Inter. Under it, both main and this branch score 0.88-0.94.
- **Fix.** Rendering with that one alias excluded (`FONTCONFIG_FILE`) reproduces the PR #225 numbers.
- **Scope.** Only the rendering environment changes. The repo does not.

Candidates are in `candidates/` and the scorer report is in `scores.json`.

## 6. Security findings

1. **Replacement-task RPCs are applied in production and check only accepted tenant membership.** Any member can open, print-confirm and replace-confirm a lot-label task. That includes a salesperson, a read-only user or a vendor member.
   - Confirming print also needs `document_status = 'printed'`, so it fails once a document is published.
   - It does not reject a newer live version or a closed episode.
   - The proposed hardening fixes all of these.
2. **Delivery is a direct client UPDATE.** `SavedAddendums.tsx:49` writes `addendums.delivered_at`, and `delivered_by` is free text. There is no capability check, clearance gate or receipt.
3. **`document_lifecycle_events` accepts inserts from any tenant member.** The `get_ready_authorized` marker and the `lot_addendum_batch_printed` record are client-written with no role check.
4. **There are two authorization paths.** Get Ready Command's `authorizeAndDispatch` does not call `authorize_vehicle_for_get_ready`, so `vehicle_lifecycle.authorized_at` and the event marker can disagree.
5. **Install proofs are verified when they are inserted.** `record_install_proof` sets `verified_at`, and there is no reviewer or reject state. The acceptance rule "a submitted photo does not automatically become verified equipment" cannot be met without a schema change.
6. **Some records are keyed by tenant and VIN, not by rooftop and episode.** These are `vehicle_lifecycle` (which has no `vehicle_instance_id`), `vehicle_delivery_clearance` (unique per tenant and VIN) and `generated_documents`. This branch scopes reads through the primary-rooftop registry and checks the episode on clearance and tasks.
7. **Failed dispatches leave no server record.** The notify-getready audit row is written only on success, so the dispatch ledger cannot show a server-recorded failure.
8. **There is no durable phase-entry history.** Phase entry uses `vehicle_lifecycle.state_changed_at`, `authorized_at` and `retail_ready_at`, and only for the current state. Earlier phase entries show as Unknown.
9. **The `vehicle_instances` DDL is not in this repo's migrations.**

## 7. Status by item

**Existing verified implementation**

- WS01 and WS03 (`/lot-addendums`)
- `stageClock`, `dispatch`, `labelReplacement` and `retailDelivery` rules

**Newly implemented and locally certified**

- Typed read models and views for all 11 screens
- WS02 live desk
- Vehicle journey route with deep links and blocked-reason handoffs
- The icon geometry tests

**Proposed database change**

- Replacement RPC capability hardening, which is ready
- Delivery handover RPC, not written yet
- Install-proof review state, not written yet
- Phase-entry history, not written yet
- Server-side dispatch failure ledger, not written yet

**Awaiting isolated integration proof**

- The live routes against a seeded local Supabase. The unit and route tests use mocked reads.

**Awaiting authorized staging validation**

- Every live read path
- Harte pilot walkthroughs A and B

**Awaiting owner approval**

- The hardening SQL
- Turning `lot_addendums_pilot` on for any rooftop
- Merging this branch

## 8. Not done in this increment

- **Increments B to D (write paths).** Authorization, dispatch, evidence submission, verification, print and replacement confirmation, clearance confirmation and handover are not wired as new actions.
  - Each screen routes to the existing authorized surface that performs them today.
  - Several of those surfaces lack the server gates listed in section 6. Building new write paths first would bake those gaps in.
- **The pilot measurement scripts (clicks, waits).** These need staff.

## 9. Owner approval requests

1. Apply `20261217100000_lot_label_replacement_capability_hardening.sql` to the live database, the same way the base migration was applied. The rollback file is included.
2. Choose whether Increment B starts with the server-side fixes (delivery handover RPC, single authorization path, role-checked lifecycle events) or with UI wiring.
3. Choose whether to merge this branch. Every new route stays dark until `lot_addendums_pilot` is on.

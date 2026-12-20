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

## 10. Increment B: server-side fixes (Dec 17 2026)

Ken chose server-side fixes first. Nothing here is applied or deployed. The three SQL files sit in `supabase/proposed/` with rollbacks, and each one ran against a scratch PostgreSQL 16 with stand-ins copied from the hosted schema (read Dec 17 2026).

| Finding (section 6) | Change | Proof |
| --- | --- | --- |
| 2. Delivery is a client UPDATE | `20261217110000_record_vehicle_handover.sql`: `record_vehicle_handover(addendum, receipt)`. Needs a deal role (the `can_manage_deals` roles), a customer-signed newest revision with no pending re-consent, a customer signing on the newest `deal_versions` row when one exists, the active episode, `cleared_for_delivery` for that episode and a 1-200 character receipt. Stamps `delivered_by = auth.uid()`, marks only that tenant's vehicle file, writes one audit row. A replay returns `replayed` and changes nothing. | `supabase/tests/vehicle_handover/run.sh`: 28 PASS (16 refusals, 12 checks), rollback included |
| 3. Marker events need no role | `20261217120000_lifecycle_marker_event_guard.sql`: a trigger on `document_lifecycle_events`. `get_ready_authorized` and `lot_addendum_batch_printed` need one of the eight dispatch/print roles, `actor_id` must be the caller, and the two are append-only for clients. Other events are untouched. Service role and platform admins pass. | `supabase/tests/lifecycle_marker_guard/run.sh`: 12 PASS |
| 4. Two authorization paths | `useCommandCenter.authorizeAndDispatch` now calls `authorize_vehicle_for_get_ready` after a confirmed dispatch. Already authorized, past the gate, or no lifecycle row read as "unchanged". A server refusal is reported ("Do not authorize again") and never retried. Uses an RPC that is already live. | 5 new tests in `useCommandCenter.authorizationEffects.test.tsx` |
| 5. Installs auto-verified | `20261217130000_install_proof_review.sql`: `review_state` / `reviewed_by` / `reviewed_at` / `review_reason`, existing rows read `verified`. With the new dealer setting `require_install_review` on (off by default), new proofs land pending with `is_verified = false`. `review_install_proof(proof, verify or reject, reason)` for the `can_approve_service_work` roles; reject needs a reason; decisions are final. | `supabase/tests/install_proof_review/run.sh`: 23 PASS |
| 7. Failed dispatch leaves no record | `notify-getready` writes `getready_dispatch_failed` for a failed send, and both row kinds carry one `attempt_id` per call. The journey reads both and shows "Failed 8:50 AM, not reached". The Command's re-dispatch check still reads only `getready_dispatched`. | `notifyGetReadySource.test.ts` (2), readModels test (1) |

**New live finding.** The hosted `block_signed_addendum_update` trigger refuses any update to a signed addendum unless the caller is a platform admin. So the "Mark delivered" button in Saved Addendums fails today for every dealer user on a signed addendum. Live data: 2 signed addendums, 1 delivered, 0 `deal_versions` rows, 0 vehicles `cleared_for_delivery`. The handover RPC uses the same `app.allow_lifecycle_update` bypass the signing RPCs use, and the test reproduces the hosted refusal (H0).

**Consequence to decide before wiring.** With 0 vehicles cleared for delivery live, a gated handover refuses every delivery until the K-208 clearance flow produces `cleared_for_delivery`. Saved Addendums is not rewired in this increment, so nothing changes until Ken approves the SQL and the wiring.

**Checks at branch head.** Typecheck clean. `bun run test`: 792 files, 12,548 passed, 34 skipped. Build passes, with no Selawik and no design-fixture route in `dist`. No file under `src/components/lifecycle`, `src/pages/lifecycle/fixtures.ts`, `scripts/` or `docs/lifecycle-handoff/` changed, so the 11 certified screens render from identical code.

**Needs Ken's approval, each separately**

1. Apply `20261217110000_record_vehicle_handover.sql` (adds two functions, changes no data).
2. Apply `20261217120000_lifecycle_marker_event_guard.sql` (adds a trigger; 0 marker rows exist live).
3. Apply `20261217130000_install_proof_review.sql` (adds four columns, a trigger and an RPC; inert until a dealer turns on `require_install_review`).
4. Deploy `notify-getready` (adds failure rows; sends nothing new).
5. Merge the branch. The Command change runs on the live Get Ready Command for every dealer: after a successful dispatch it moves `vehicle_lifecycle` to authorized and inserts in-app `vehicle_released_to_service` notices for service staff, as Manager Intake already does.

## 11. Increments C and D: screens wired to the server actions (Dec 17 2026)

Ken applied the three Increment B SQL files on Dec 17 (verified live: 5 functions, 2 triggers, 4 install_proofs columns, anon denied). This branch now uses them. It is not merged, and nothing is deployed.

- **Saved Addendums, Signed tab.** "Mark Delivered" opens a receipt dialog and calls `record_vehicle_handover`. The browser no longer writes `addendums` or `vehicle_files`. Each server refusal is shown as plain text, for example "not cleared for delivery yet" or "must re-sign the current version". (`src/lib/lifecycle/handover.ts`, `src/components/deals/HandoverDialog.tsx`)
- **Deal detail, Delivery tab.** "Record handover" uses the same dialog. It shows for signed, undelivered deals and the `can_manage_deals` roles. The journey's delivery handoff already opens this page.
- **Vehicle file, Compliance tab, installer proofs.** Each proof shows Verified, Waiting for review, or Rejected with its reason. The `can_approve_service_work` roles get Verify, and Reject with a required reason, through `review_install_proof`. The copy now says "Submitted by" the installer, not "Verified by".
- **Lifecycle journey.** Install verification shows pending and rejected proofs and never shows them as verified. A resubmission replaces a rejected proof for the same product.
- **Not changed.** No file under `src/components/lifecycle`, the fixtures, `scripts/` or `docs/lifecycle-handoff/` changed.

**Checks.** Typecheck is clean. `bun run test`: 795 files, 12,560 passed, 34 skipped. The build passes, with no Selawik and no design-fixture route in `dist`.

**Behavior change when merged.** Every delivery now needs `cleared_for_delivery`, and live has 0 such vehicles today. Signed deals will stay in "Signed" until the K-208 clearance flow clears them. Today non-admin staff are already refused by the signed-addendum guard.

## 12. Install proof review corrected (Dec 20 2026)

The Dec 17 `20261217130000_install_proof_review.sql` could not work on the hosted schema, and its test fixture hid both reasons:

- `install_proofs.is_verified` is a generated column (photo and installer signature). Every review failed with "column is_verified can only be updated to DEFAULT", and a pending proof still read as verified and cleared its installed line.
- `install_proofs` is append-only evidence, so the guard refused every review update.

The file in `supabase/proposed/` is now the corrected version, and `20261220100000_install_proof_review_readers.sql` is its follow-up.

- **Gate column.** `is_verified` is generated from photo, signature and `review_state = 'verified'` (PostgreSQL 17 `SET EXPRESSION`), so every reader of it respects review.
- **Evidence guard.** The review columns are registered with the guard. The file refuses if any proof is already in the evidence ledger.
- **Transition guard.** It allows only pending to verified or rejected, with a reviewer and, to reject, a reason. A review cannot verify a proof without a photo and signature (`proof_incomplete`).
- **Readers.** `equipment_has_verified_proof` and the passport's `get_install_proofs_public` skip pending and rejected proofs.
- **No change while review is off.** With `require_install_review` off (the default) nothing changes for any dealer.

**Tests.** `supabase/tests/install_proof_review/run.sh` uses the hosted column set and the real evidence guard: 103 assertions, plain and guarded. The same files ran unmodified on PostgreSQL 17.12, including `SET EXPRESSION`.

**Staging.** Applied as migrations 0005 and 0006 on Dec 20. The checksums of the functions on staging match these files.

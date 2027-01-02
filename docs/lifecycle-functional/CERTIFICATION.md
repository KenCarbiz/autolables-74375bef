# Lifecycle functional integration: Increment E certification

Date: Dec 17 2026. Certified commit: `0409757`, the certification branch with main at `057e3b8` merged in (includes #227 at `d4fee1a`). First certified at `729ad60` (PR #229 merge). Certification branch: `claude/lifecycle-increment-e`.

Increment E only reads and tests. It writes nothing live, turns on no flag and deploys nothing.

## 1. What is live today

| Item | State | Evidence |
| --- | --- | --- |
| Read models and pilot-gated routes (Increment A) | Live. Dark until `lot_addendums_pilot` is on | PR #228, published Dec 17 |
| Lot-label replacement tasks and their permission hardening | Applied by Ken Dec 17 | Live check: 2 helpers, 3 RPCs hardened, anon denied |
| Handover RPC, marker guard, install proof review | Applied by Ken Dec 17 | Live check: 5 functions, 2 triggers, 4 columns, anon denied |
| `notify-getready` failure rows | Deployed by Lovable Dec 17 from `729ad60` | Lovable deploy report |
| Handover dialog, proof review, single authorization path | Published Dec 17 | Live bundle `index-Hy1KClqX.js`; `HandoverDialog` chunk calls `record_vehicle_handover` |
| Crawler pause | Still paused | `crawl-advertised-prices` answers 503 `crawl_paused` |

## 2. Pre-pilot runtime checks (Harte Auto Group, read-only, Dec 17 2026)

| Check | Result | Consequence |
| --- | --- | --- |
| `vehicle_instance_isolation_rollout.enforced_at` | **Not set** | `vehicle_evidence_counts()` returns true for every episode. Evidence from a prior stay of a reacquired VIN still counts in the hosted gates (`installs_block_finalize`, `get_ready_installs_unverified`). The new UI read models filter by episode, but the server gates do not until isolation is enforced. **This blocks the live pilot.** |
| `lot_addendums_pilot` | Off (unset) | The lifecycle routes and `/lot-addendums` stay dark |
| `require_install_review` | Off (unset) | New install proofs keep self-verifying until it is turned on |
| Active episodes without a lifecycle row | 238 of 484 | Their listing has no `vehicle_lifecycle` row, so the journey shows no step for those vehicles |
| Vehicles `cleared_for_delivery` | 0 | Every handover is refused until K-208 clearance produces one |

## 3. Permission matrix (actual capabilities and server checks)

The client gate hides or disables the control. The server gate is what actually refuses the request, independent of the UI.

| Operation | Client gate | Server gate | Roles allowed |
| --- | --- | --- | --- |
| View journey / desk | `can_view_inventory`, `can_view_print_queue` + pilot flag | RLS: accepted tenant member | Members with the capability |
| Authorize Get Ready | `canDispatchGetReady` | `authorize_vehicle_for_get_ready` role list; `notify-getready` `MANAGER_ROLES` | owner, general_manager, gsm, admin, manager, sales_manager, used_car_manager, inventory_manager; platform admin |
| Write `get_ready_authorized` / `lot_addendum_batch_printed` | `canDispatchGetReady` / `can_print` | `trg_lifecycle_marker_event_guard`: role, `actor_id = auth.uid()`, append-only | Same eight; platform admin; service role |
| Print, open or confirm lot-label replacement | `can_print` | `lot_label_print_role` in all three RPCs | Same eight |
| Verify or reject install proof | `can_approve_service_work` | `review_install_proof` role list | owner, general_manager, gsm, admin, manager, sales_manager, used_car_manager, service_manager |
| Record vehicle handover | `can_manage_deals` | `record_vehicle_handover` via `vehicle_handover_role` | owner, general_manager, gsm, admin, manager, sales_manager, used_car_manager, finance |
| Submit install evidence | `/install/:token` | `record_install_proof` (token-scoped, fail-closed, existing) | Assigned installer token |

No lifecycle write is open to `third_party_vendor`, `detail`, `readonly` or `biller`. `src/lib/lifecycle/permissionParity.test.ts` pins each client capability to its server role list. Its 6 checks read the role lists straight from the SQL and the edge function, so drift on either side fails CI.

## 4. Negative and isolation tests

`supabase/tests/lifecycle_certification.sh` runs every suite on throwaway databases:

| Suite | Checks | What it refuses |
| --- | --- | --- |
| lot_label_base | 17 | Cross-tenant, unaccepted member, prior episode, older version, replace before print, duplicate task, concurrent open |
| lot_label_hardening | 8 + refusals | Salesperson / vendor confirm, newer live version, closed episode, anon execute |
| vehicle_handover | 28 (16 refusals) | Anonymous, salesperson, unaccepted owner, other store, missing or oversized receipt, unsigned, superseded revision, v2 signature for v3, blocked clearance, clearance for another episode, closed episode, replay, anon execute, hosted signed-addendum guard (H0) |
| lifecycle_marker_guard | 12 | Non-manager marker, forged `actor_id`, edit, delete or retype of a marker |
| install_proof_review | 23 | Anonymous, vendor, wrong role, other store, reject without reason, decision reversal, invalid state; pending and rejected never clear a line |
| harte_isolation_rollout | 6 | Dry runs write nothing; step 1 leaves other dealers and enforcement alone; link rollback refuses while enforced; any quarantine aborts step 1 whole; relax + rollback restore every link exactly |

Result at `0409757`: **94 PASS, 0 FAIL** (88 lifecycle checks plus the 6 rollout checks). Frontend at `0409757`: typecheck clean; `bun run test` 798 files, 12,579 tests passed, 0 failed.

Not covered here, because these are existing paths outside the lifecycle changes: expired or replayed vendor tokens on `/install/:token`, and signature or photo retrieval by an unrelated account. The storage policies were reviewed in Increment A (anon policies dropped). Token expiry stays with the existing install-token suite.

## 5. Visual certification

All 15 fixtures (the 11 lifecycle screens and the 4 polish screens from #227) were rendered from `0409757` with `scripts/render-lifecycle-fixtures.cjs`, using fontconfig without the sandbox's Segoe UI to Inter alias. The 11 were scored with the lifecycle handoff scorer and the 4 with the polish handoff scorer. Scores are in `increment-e-scores.json`.

| Screen | Full | Work area | Vs recorded score |
| --- | --- | --- | --- |
| Workspace 01 Inventory Desk | 0.971839 | 0.972555 | equal to recorded |
| Workspace 02 Showroom Header | 0.969614 | 0.973015 | equal to recorded |
| Workspace 03 Print Workbench | 0.969111 | 0.969225 | equal to recorded |
| Workspace 04 Installation Proof | 0.969381 | 0.967266 | equal to recorded |
| Lifecycle 01 Intake | 0.968287 | 0.970503 | equal to recorded |
| Lifecycle 02 Manager Authorization | 0.971087 | 0.974159 | equal to recorded |
| Lifecycle 03 Get Ready | 0.969624 | 0.972759 | equal to recorded |
| Lifecycle 04 Install Verification | 0.970537 | 0.972078 | equal to recorded |
| Lifecycle 05 Print and Replacement | 0.967277 | 0.969967 | equal to recorded |
| Lifecycle 06 Retail Clearance | 0.970821 | 0.972085 | equal to recorded |
| Lifecycle 07 Deal and Delivery | 0.970349 | 0.973329 | equal to recorded |
| Polish 01 Today | 0.970821 | 0.973455 | #227 evidence: equal |
| Polish 02 Vehicle Overview | 0.971656 | 0.975452 | #227 evidence: equal |
| Polish 03 Print Ready | 0.975707 | 0.979404 | #227 evidence: equal |
| Polish 04 Print Blocked | 0.979835 | 0.985635 | #227 evidence: equal |

All 15 are above 0.96 in both regions. The 11 lifecycle scores equal the recorded floors in `docs/lifecycle-handoff/scores.json` to full precision. At `729ad60` six of them were up to 1.4e-4 above their floor; the #227 merge brought those six renders back to the recorded baseline, so they are no longer byte-identical to `docs/lifecycle-functional/candidates/` but sit exactly on the floor. The 4 polish scores equal the #227 evidence. The build has no Selawik and no design-fixture route.

## 6. Pilot scripts

These run first on synthetic records (a seeded local or staging tenant), and only after separate approval with Harte staff on staging. Every step names the screen, the role, the server record it must produce, and what to measure.

### Scenario A: new vehicle (synthetic "2027 INFINITI QX60, stock T100N")

| # | Role | Screen | Action | Server proof |
| --- | --- | --- | --- | --- |
| A1 | Inventory | `/lifecycle/vehicle/:id/intake` | Confirm identity, rooftop and condition | `vehicle_lifecycle` = AWAITING_MANAGER_AUTHORIZATION; one active `vehicle_instances` row |
| A2 | Sales / used-car manager | `/get-ready-command/:id` | Checklist, assign detail + vendor, authorize and dispatch | One `get_ready_authorized` (actor = manager); `authorized_at` set; `getready_dispatched` / `getready_dispatch_failed` rows share one `attempt_id` |
| A3 | Detail / prep | Ready Board, `/ready/:token` | Start, block 15 min, resume, complete | `get_ready_tasks` start / complete; `get_ready_holds` placed / released |
| A4 | Vendor | `/install/:token` | Photo + signature for an assigned catalog product | `install_proofs` row on the active episode; `pending` if `require_install_review` is on |
| A5 | Service manager | Vehicle file, Compliance tab | Verify the proof (and on a second product, reject with a reason, resubmit, verify) | `review_state`, `reviewed_by`, `install_proof_verified/rejected` audit rows |
| A6 | Lot / print | `/lot-addendums` then Print Center | Release, print, confirm the printed subset | `lot_addendum_batch_printed` (actor = printer); `printed_at` only on confirmed docs |
| A7 | Lot / print | Print Center | If verified equipment changed the label after print: confirm replacement print, then physical replacement | One `lot_label_replacement_tasks` row, print then replaced |
| A8 | Manager | `/lifecycle/vehicle/:id/retail-clearance` | Review the five checks | `vehicle_delivery_clearance` = cleared_for_delivery for this episode |
| A9 | F&I | `/sign/:token` | Customer signs the current deal version | `addendum_signings.deal_version_id` = newest `deal_versions` |
| A10 | Delivery (F&I or manager) | `/deals/:id`, Delivery tab | Record handover with receipt | `delivered_at`, `delivered_by = auth.uid()`, one `vehicle_handover_recorded` audit row; a replay changes nothing |

### Scenario B: used / CPO vehicle (synthetic "2023 INFINITI QX50, stock U2041")

| # | Role | Screen | Action | Server proof |
| --- | --- | --- | --- | --- |
| B1 | Inventory | Intake step | As A1, with a VIN that had a prior episode (reacquired) | New episode; prior evidence not counted (requires isolation enforced) |
| B2 | Manager | `/get-ready-command/:id` | Authorize service K-208 + recon | As A2 |
| B3 | Technician | `/service-inspection`, `/k208/:vin` | Inspection with findings | K208_IN_PROGRESS then SERVICE_FINDINGS_RECORDED |
| B4 | Manager | Get Ready Command | Approve recon scope | WORK_AUTHORIZED |
| B5 | Technician | `/k208/:vin` | Repair, reinspect, certify | REPAIR_VERIFICATION_REQUIRED then K208_FINALIZED |
| B6 | Detail | Ready Board | Detail (cannot start before service clearance) | DETAIL_PENDING then DETAIL_IN_PROGRESS then done |
| B7 | Vendor + service manager | As A4-A5 | Install evidence and review | As A4-A5 |
| B8 | Office | Buyers Guide / addendum | Generate, print, confirm | As A6 |
| B9 | Manager | Retail clearance | Five checks; change the price and confirm the clearance re-evaluates | Clearance recomputed; stale price blocks |
| B10 | F&I | `/sign/:token` | Change the deal after signing; confirm re-consent is demanded, then re-sign | Handover refused `reconsent_required` until the new version is signed |
| B11 | Delivery | Deal Delivery tab | Handover with receipt | As A10 |

### Measurement sheet (one row per step, both the current workflow and the integrated one)

| Step | Clicks | Screen changes | Active work (min) | Waiting (min) | Duplicate entries | Failed handoffs | Error recovery (min) |
| --- | --- | --- | --- | --- | --- | --- | --- |

Total lifecycle time comes from the server timestamps (A1 inventory entry to A10 `delivered_at`), not from a stopwatch. No improvement is claimed until both columns are measured.

## 7. Remaining blockers and findings

1. **Episode isolation is not enforced for Harte** (section 2). Required before any live pilot. The rollout runbook is in `supabase/proposed/ops/harte_isolation_*.sql` (precheck, link, enforce, verify, two rollbacks). Read-only dry run, Dec 17 2026, 120-day gap rule:

   | Table | Link | Quarantine | No episode |
   | --- | --- | --- | --- |
   | addendum_signings | 3 | 0 | 0 |
   | addendums | 3 | 0 | 0 |
   | advertised_prices | 1,978 | 0 | 476 |
   | get_ready_records | 248 | 0 | 56 |
   | recon_estimates | 429 | 0 | 99 |
   | safety_inspections | 246 | 0 | 50 |
   | **Total** | **2,907** | **0** | **681** (577 VINs) |

   The relink refuses to apply while 30 published listings (added Dec 12-16) have no custody episode. While isolation is off, a new listing does not open an episode (`vehicle_instance_on_listing_change` returns early), so this count grows daily until enforcement; step 1 opens them in the same transaction. Opening them fires `trg_get_ready_on_episode`, which links each VIN's existing Get Ready record (all 30 have one); for a backfill episode it only links and never resets the worklist. "No episode" rows belong to VINs with no listing (sold or gone) and stay unlinked; they never count once enforced. `trg_get_ready_on_episode` is already on the enforce switch's reviewed list (20261207050000).
2. **0 vehicles cleared for delivery live.** Handover is refused for every deal until the K-208 clearance flow produces `cleared_for_delivery`. Before the handover gate shipped, non-admin staff were already refused by the hosted signed-addendum guard.
3. **238 of 484 active Harte episodes have no lifecycle row.** Those vehicles show no journey step. A backfill needs its own proposal and approval.
4. **No durable phase-entry history.** Earlier phase entries show as Unknown (Increment A finding 8, unchanged).
5. **`require_install_review` is off.** Proofs keep self-verifying until a dealer turns it on.

## 8. Status by item (brief section 25)

| Category | Items |
| --- | --- |
| Existing verified implementation | WS01/WS03 `/lot-addendums`; stageClock, dispatch, labelReplacement, retailDelivery rules; `record_install_proof`; `authorize_vehicle_for_get_ready` |
| Newly implemented and locally certified | Read models for all 11 screens; journey and showroom routes; handover dialog (Saved Addendums, deal Delivery tab); install proof review UI; single authorization path; dispatch failure ledger; permission parity test |
| Applied by Ken (live, verified) | Lot-label replacement tasks + hardening; handover RPC; marker guard; install proof review schema |
| Deployed / published on Ken's OK | PR #228 and #229 frontend; `notify-getready` |
| Awaiting isolated integration proof | Full scenario A/B run on a seeded tenant |
| Awaiting authorized staging validation | Scenarios A and B with Harte staff; measurement sheet |
| Awaiting owner approval | Enforce episode isolation for Harte; turn on `lot_addendums_pilot` for one rooftop; turn on `require_install_review`; lifecycle-row backfill proposal |

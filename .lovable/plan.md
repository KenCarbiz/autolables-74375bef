# AutoLabels production release preflight: lot-label replacement

Read-only plan. Nothing in it has been executed, and nothing in it is approved.

## 1. What production actually looks like today (checked this turn)

| Item | Finding |
|---|---|
| Repository main | `d4fee1a7` (merge of PR #227), clean tree. PR #224 = `1a416095`, PR #225 = `9831f69e`, both in main. Later on main: #226, #228 (`c6c80c37`), #229 (`729ad606`), #227. |
| Recorded migrations | Journal ends at `0088_marketcheck_baseline_no_syndication`. The database history holds 90 rows, newest 2026-12-17 04:37 UTC, which matches `0088`. No pending entry. |
| Base lot-label SQL (blob `75c7139e`, 8,911 bytes) | **Already live.** It was applied in this project as `0085_lot_label_replacement_tasks` (commit `e1d4600b`), byte-identical to the proposed file. "Do not apply as-is" arrives after the fact. |
| Hardening SQL (`20261217100000_..._capability_hardening.sql`, blob `aa513cb6`) | **Appears live but is not recorded.** `lot_label_print_role` and `lot_label_episode_active` exist; the three actions call the print-role check, check the active episode, and print confirmation checks `printed_at`. No journal entry exists for it, so it was run outside the migration record. Byte equality with the file is not yet confirmed. |
| Who can call the three actions | Signed-in users and the backend only; signed-out callers cannot. The helper functions are backend-only. |
| Reading the task table | Row security is on; any accepted member of the dealership can read every task in that dealership (no rooftop limit). |
| Table shape | 16 columns, one row per open task, updated in place. No history table, no triggers. |
| Screens that call the three actions | **None.** No file under `src` or `supabase/functions` calls them, and the live site's code does not contain them either. |
| Live website | autolabels.io serves `index-CE4aNAUs.js`. It contains none of `open_lot_label_replacement`, `record_vehicle_handover`, `review_install_proof`, so it predates the handover wiring in `7b396150` (#229). `crawl-advertised-prices` answers 503. |
| Edge functions changed on main since `e1d4600b` | `notify-getready` (deployed from `729ad606`), `files-inventory-worker` and `marketcheck-specs` plus the shared budget files (deployed from `a3f675cf`). **Not deployed from this chat:** `autofilm-feed` (hero config, #117) and the MarketPASS page-view files inside the factory-sticker bundle (#111, #192). |
| Unapplied SQL sitting in the repository | AutoSpy accountability, AutoSpy studio, `autospy_v2_nightly_control`, `autospy_runtime_preflight`, crawl fee treatment, and everything under `supabase/manual`. None belongs to this release. |

## 2. What I could not verify from here

- The exact commit the live website was published from. The only marker in the repository (`_agent-publish`) points at `a539259d` from 7 December, 469 commits behind main; I cannot confirm it is the publish source.
- The exact revision each deployed edge function is running.
- Whether the live function bodies are byte-identical to the hardening file.
- Where the `lot_addendums_pilot` switch is stored and its current value per dealership (the lifecycle routes in `src/App.tsx` name it as their gate).
- Whether the staging project is isolated from this database, and whether Claude's code is certified. Both are owned elsewhere.
- No dealership rows were read. Whether the task table holds any rows is unknown; it was empty when `0085` was applied.

## 3. Review findings against the live state

| Reviewer finding | Status in the live database |
|---|---|
| Any member can mutate regardless of capability | Closed by the hardening (print-capable roles only) |
| Print and placement do not recheck the active episode | Closed |
| Concurrent open silently dropped | Closed (loser updates the winning task) |
| No rooftop assignment check on the three actions | **Open** |
| Reading is dealership-wide, not rooftop-scoped | **Open** |
| Open accepts a client reason, version and fingerprint with no server evidence | **Open** |
| Print confirmation does not check the document's own type or stored fingerprint | **Open** (it checks dealership, vehicle, version, `printed_at`, and that no newer addendum exists) |
| Placement confirmation takes only a task id | **Open** |
| `greatest(target_version, p_target_version)` can pair a new fingerprint with an older caller's version | **Open** |
| Reopening after a completed task | **Open** |
| Rollback drops the table and its history | **Open** (base rollback, blob `c5375cfa`) |
| No immutable history | **Open** (rows are overwritten; print fields are cleared on update) |
| Tests stub the schema; no capability, rooftop or true concurrency test | **Open** |

Exposure today is limited because no screen calls the actions, but a signed-in manager could call them directly.

## 4. Hard stops

The release does not proceed if any of these is true:

1. Staging is not confirmed isolated from this database.
2. Claude's corrected SQL and screens are not certified on staging, with a commit and file hash.
3. The live function bodies differ from what main records (drift not reconciled).
4. The release revision contains edge-function or SQL changes outside this feature that the owner has not approved by name.
5. The pilot switch is on for any dealership before sign-off.

## 5. Corrected proposal to coordinate with Claude

One additive file, no drops, no renames, no table rewrite:

- **Rooftop**: the three actions and the read policy require the caller to be assigned to the vehicle episode's store, using the existing store-assignment source. Decision needed from Ken: do dealership-level owners and general managers see all rooftops?
- **Server evidence on open**: the server derives target version and fingerprint from the newest live addendum document for the vehicle; the client sends only the vehicle, a reason from a fixed list, and the fingerprint it saw, which must match or the call returns `stale_version`. Remove `greatest(...)`.
- **Print confirmation**: the document must be an addendum, belong to the task's episode, and carry the stored fingerprint; the caller's fingerprint is compared, never stored.
- **Placement confirmation**: add expected document id, version and fingerprint as required inputs. Because the signature changes, ship it as a new function name and stop granting the old one, leaving the old function in place.
- **Reopen**: open returns `already_current` when the newest completed task for the episode already has the current fingerprint.
- **Immutable history**: new append-only `lot_label_replacement_task_events` table (who, what, before and after, when), written by the actions, with update and delete blocked by trigger, read under the same rooftop rule.
- **Safe rollback**: restores the previous function bodies and grants only. It never drops the task or event tables.
- **Tests**: run against the real schema snapshot, covering each role, wrong rooftop, closed episode, stale fingerprint, and two real concurrent sessions.

## 6. Release sequence (each step needs its own approval)

1. Reconcile: read-only comparison of live function bodies against the hardening file; then record the hardening in the migration history as a re-runnable no-change migration so history and database agree.
2. Claude delivers the corrected file on main with commit, SHA-256 and byte size; staging certification attached.
3. Preflight (read-only): main revision and clean tree, file hash, journal has no pending entry, objects named by the file exist or are absent as expected, pilot switch off everywhere, crawler still paused, no schedule added.
4. Apply the corrected migration, byte for byte, as one migration. Read back grants, policies and trigger.
5. Edge functions: none are required by this feature. Deploy nothing unless Claude's change names one; `autofilm-feed` and the factory-sticker bundle stay out unless approved by name.
6. Publish the website from one named commit. This ships everything on main up to that commit, including the lifecycle screens from #224, #225, #228, #229 and the MarketPASS and AutoSpy screen changes since the last publish. The pilot switch stays off.
7. After publish: confirm the live bundle changed, `crawl-advertised-prices` still answers 503, the pilot switch is still off, and no dealership row changed.

## 7. Backup and rollback

- Before step 4: note the time for point-in-time recovery, and save the current definitions of the three actions and their grants as the rollback file.
- Database rollback: restore the saved bodies and grants. Tables and history stay.
- Website rollback: republish the previous commit (must be identified first, see section 2).
- Replace the base rollback file (blob `c5375cfa`) so it can no longer drop the task table.

## 8. Owner approvals requested (separate, none assumed)

| # | Action | Target | Revision | Impact |
|---|---|---|---|---|
| A | Read-only body comparison and switch check | Production database, schema and settings only | main `d4fee1a7` | None |
| B | Record the already-live hardening in migration history | Production database | Hardening file, blob `aa513cb6`, exact commit to be named | No behaviour change if step A shows identical bodies |
| C | Apply the corrected lot-label migration | Production database | Commit and SHA-256 from Claude, after staging sign-off | Tightens who can act; adds history table; no data rewritten |
| D | Deploy any edge function | Named function only | Named commit | Only if Claude's change requires it; otherwise not requested |
| E | Publish the website | autolabels.io | One named commit | Ships all screen changes on main up to it; pilot switch off |

Interim option for Ken to consider under its own approval: withdraw the signed-in grant on the three actions until C lands. Nothing calls them today, so no screen is affected.

## Technical details

- Live grants: `open_lot_label_replacement`, `confirm_lot_label_replacement_print`, `confirm_lot_label_replaced` = `authenticated`, `service_role`; `lot_label_member`, `lot_label_print_role`, `lot_label_episode_active` = `service_role` only. All `SECURITY DEFINER`, owner `postgres`.
- Policy `lot_label_replacement_read`: `tenant_id IN (SELECT tenant_id FROM tenant_members WHERE user_id = (SELECT auth.uid()) AND accepted_at IS NOT NULL)`.
- Hardened roles: owner, general_manager, gsm, admin, manager, sales_manager, used_car_manager, inventory_manager, via `tenant_role_in`.
- Existing tests: `supabase/tests/lot_label_replacement`, `lifecycle_marker_guard`, `vehicle_handover`.
- No interface change is part of this plan: the eleven design scores, AppRail, palette and icons are untouched.

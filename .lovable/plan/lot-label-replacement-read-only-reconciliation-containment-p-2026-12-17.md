# Lot-label replacement: read-only reconciliation, containment proposal, corrected specification

Nothing was changed. No DDL, DML, deployment, publish, switch or secret was touched, and no dealership record was read (only catalog metadata and one aggregate count of a settings key). Nothing below is approved.

## A. Reconciliation results

### A1. Release revision

| Item | Evidence |
|---|---|
| Repository HEAD | `d3102597` ("Update plan"). It differs from `d4fee1a7` (merge of PR #227) only in the plan document. |
| Published website | Publish settings report published 2026-12-17 14:58:44 UTC, commit `d3102597`, no unpublished changes. `d4fee1a7` was committed at 14:54:56 UTC, so the app code that is live is the tree of **`d4fee1a7`**. |
| Live bundle | `index-CE4aNAUs.js`, 483 script files scanned. `record_vehicle_handover` is in `HandoverDialog-BgMe3JJI.js`, `review_install_proof` in `installReview-CryoAyh5.js`, so PRs #224, #225, #228 and #229 are live. |
| Correction to my earlier report | I said the live site predated the handover wiring. That was wrong: I had searched only the entry file, not the lazily loaded ones. |
| Edge functions | The revision each deployed function runs cannot be read from here. Deployments made from this chat are in section 1 of the earlier report; `autofilm-feed` and the factory-sticker bundle were not deployed here after #117, #111, #192. |

### A2. Migration history against the journal

| History id | Hash recorded in the database | File | Match |
|---|---|---|---|
| 87 | `e2434c5e…9915` | `0085_lot_label_replacement_tasks.sql` | identical |
| 88 | `9f3d1ae4…367b` | `0086_marketcheck_launch_control.sql` | identical |
| 89 | `802543ff…05dc` | `0087_scheduler_invocation_secret.sql` | identical |
| 90 | `6d393980…20f1` | `0088_marketcheck_baseline_no_syndication.sql` | identical |

90 rows, journal ends at index 88, nothing pending. There is **no** history row for the hardening.

### A3. Live functions against the repository hardening file

Hardening file at `7dfd5d8a` (still current at HEAD): SHA-256 `f5001c8d…608f`, 8,779 bytes, git blob `aa513cb6`.

| Function | Live body hash (md5) | Hardening file | Base 0085 | Verdict |
|---|---|---|---|---|
| `open_lot_label_replacement` | `9ef245b6…888e` | `9ef245b6…888e` | `9c2642b5…` | hardening, identical |
| `confirm_lot_label_replacement_print` | `0331ca4a…17ef` | `0331ca4a…17ef` | `873100ca…` | hardening, identical |
| `confirm_lot_label_replaced` | `95d56f22…2ff2` | `95d56f22…2ff2` | `4de2bc9d…` | hardening, identical |
| `lot_label_print_role` | `2a4ee485…1697` | `2a4ee485…1697` | not in base | identical |
| `lot_label_episode_active` | `1a8863fc…306a` | `1a8863fc…306a` | not in base | identical |
| `lot_label_member` | `98ef7c11…0e39` | not redefined | `98ef7c11…0e39` | base body, now unused |

All six are `SECURITY DEFINER`, `search_path=public`, owner `postgres`.

**Drift found: one item.** The hardening is live, body-for-body and grant-for-grant equal to the file at `7dfd5d8a`, but unrecorded in the migration history. Its commit `c48f0352` and `7dfd5d8a` differ only in the grant lines, and the live grants match `7dfd5d8a`.

### A4. Grants, policy, columns

- Direct grants on the three actions: `postgres`, `authenticated`, `service_role`. No `PUBLIC`, no `anon`.
- Effective EXECUTE: `authenticated`, `service_role`, `postgres`, `supabase_admin`. `authenticator` is a member of the three API roles without inheritance, so it gains nothing by itself.
- Helpers (`lot_label_member`, `lot_label_print_role`, `lot_label_episode_active`): `postgres`, `service_role` only, as the file specifies.
- Table: row security on, not forced. `authenticated` has SELECT only. Policy `lot_label_replacement_read` (SELECT, `authenticated`) is the accepted-member rule from 0085, unchanged.
- 16 columns, 3 indexes (including the one-open-task unique index), 5 checks and 3 foreign keys, all as written in 0085. No triggers.
- Nothing else in the database refers to these objects: no other function, policy, view or trigger.

### A5. Pilot switch

`lot_addendums_pilot` is a key in the dealership settings document. Aggregate only: 2 settings rows exist and the key is unset in both, so the pilot screens are off for every dealership.

### A6. Callers of the three actions

- Website source and all 483 live script files: none.
- Edge functions and shared code: none.
- Database: none.
- Only `scripts/test-lot-label-replacement-sql.sh` and the scratch tests name them.
- The live Vehicle Journey screen reads the task table (SELECT). It does not call the actions.

## B. Interim containment proposal (not executed)

Target: production database, the three actions only. Internal backend access is kept.

```sql
REVOKE EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) FROM PUBLIC, anon, authenticated;
```

Three lines, each ending in a newline: 345 bytes, SHA-256 `e0b56e7d882238a0ef26a36a7ec536019e53828dbf032d6c2d52e97c3c4b68ea`.

Reverse (returns to today's hardened state, not to the original open grant):

```sql
GRANT EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) TO authenticated;
```

294 bytes, SHA-256 `4fc4ab224e469d5252d51775e59ad86c33dfd7cf6df59409092a04513ccefec4`.

Impact: after it, only the backend role and the database owner can run the three actions. No screen, edge function or schedule calls them, so nothing a dealer sees changes. Reading tasks is unaffected. No rows change. Readback after apply: effective EXECUTE for `authenticated` and `anon` is false on all three, `service_role` true.

## C. Corrected migration specification (additive, for Claude to author)

Reconcile, do not reapply 0085: every statement creates new objects or replaces a function body; no drop, rename or type change.

1. **Rooftop membership.** No per-rooftop assignment exists today: membership is dealership-wide and `vehicle_instances.store_id` is the only rooftop link. Add `tenant_member_stores(tenant_id, user_id, store_id, granted_by, granted_at)` with backend-only writes. Owner decision needed: which roles act across all rooftops.
2. **Operation capabilities.** Separate helpers for open, print-confirm and placement-confirm, each combining role and rooftop, replacing the single print-role check.
3. **Authoritative evidence on open.** The server finds the newest live addendum document for the vehicle's active episode and takes version and fingerprint from it; opening requires a prior printed label for that episode and verified installed equipment. The client sends vehicle, a reason from a fixed list, and the fingerprint it saw; mismatch returns `stale_version`. `greatest(...)` is removed.
4. **Document, episode, fingerprint.** `generated_documents` has no stored fingerprint or episode column. Add nullable `content_fingerprint` and `vehicle_instance_id`, filled by the document writer. Print confirmation requires an addendum type, the task's episode, the stored fingerprint, a recorded print, and no newer live version. The caller's fingerprint is compared, never saved.
5. **Placement with expected revision.** New function `confirm_lot_label_placed(task_id, expected_document_id, expected_version, expected_fingerprint)`; all three must equal the task. The old one-argument function stays in place with no client grant.
6. **Concurrency and replay.** Row lock on the open task; the insert race resolves to the winning task and re-evaluates against server evidence; reopening returns `already_current` when the latest completed task for the episode has the current fingerprint.
7. **Immutable events.** `lot_label_replacement_task_events` (task, action, actor, before, after, time), inserted by the functions, update and delete blocked by trigger, read under the rooftop rule. The read policy on tasks is narrowed to the same rule.
8. **Rollback.** Revokes client EXECUTE on the new functions and keeps every table and event. It never restores the 0085 bodies or grants. The two rollback files now in the repository (`c5375cfa` drops the table; `4ce971a9…` restores the member-only bodies) must be replaced.
9. **Tests.** Against the real schema snapshot, not the stub: each role allowed and refused, wrong rooftop, closed episode, non-addendum document, stale and forged fingerprint, wrong expected revision, replay after completion, event immutability, and two real sessions racing on open.

## D. Owner approvals requested (each separate, none assumed)

| # | Action | Target | Exact revision | Impact |
|---|---|---|---|---|
| 1 | Apply the containment SQL in section B | Production database | SHA-256 `e0b56e7d…68ea`, 345 bytes | Signed-in users can no longer run the three actions; no screen affected |
| 2 | Record the already-live hardening in migration history | Production database | Hardening file SHA-256 `f5001c8d…608f` at `7dfd5d8a` | Re-running it resets the same bodies and re-grants `authenticated`; do this before item 1, or have the file's grant lines removed first |
| 3 | Apply the corrected migration | Production database | Commit and hash from Claude after staging sign-off | As section C |
| 4 | Any edge deployment or publish | Named function or autolabels.io | Named commit | Not requested now |

Hard stops stay: staging not confirmed isolated, or Claude's code not certified, means items 2 to 4 do not proceed.

Not verified from here: staging isolation, Claude's certification, the revision each deployed edge function runs. No interface change is involved; design scores, AppRail, palette and icons are untouched.

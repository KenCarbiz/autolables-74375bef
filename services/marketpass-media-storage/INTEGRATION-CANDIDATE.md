# Integration candidate checkpoint

Base: b78f3a33 (head of marketpass/runtime-control-fence-20261210). Branch: claude/project-thread-enl5ki.
Nothing here is deployed, pushed to a hosted database, or applied anywhere except disposable local databases.
No existing migration file was edited. Source of the repairs: the independent reviews media-governance-2b287b73 (M1-M14) and media-governance-5558ee89 (N1-N11), each re-checked against the current code first.

## Repairs (one commit each, in order)

| Defect | Change | Commit |
| --- | --- | --- |
| M8 | Query the region heading by role in the planning-preview vitest so duplicate text no longer fails it | 99147f1f |
| M7 | media-usage.mjs reports null (Unknown) for delivery figures with no finalized meter day and for spend with no budget row; a measured zero stays zero | eb3e497f |
| M4 | regional-artwork-matrix.json carries an explicit snowPermitted per region; regional-season.mjs enforces it (no permission, no snow), refuses snow overrides there, and treats a region absent from the matrix as unknown geography (neutral scenery) | 97cef1ea |
| M6 | vin-artwork-command.mjs: original and suppress need verified authority and current scope only, not stock, custody or subscription | ed3fcf1a |
| M10 | delivery-selection.mjs: each profile must carry nativeWidth; wider variants are excluded; a missing or invalid nativeWidth returns unavailable (native-width-unknown), the fail-closed choice | cf1e0a76 |
| N4 | Migration 20261210118000: registration lets every unique index arbitrate (ON CONFLICT DO NOTHING) | 64a0317c |
| M3 | Migration 20261210118100: service-only mp_effective_dealer_media_preferences, stored rows untouched | cf0f37ec |
| N2 | Migration 20261210118200: service-callable mp_media_head_servable (control fence, custody, serving pause); mp_delivery_reviews_current withdrawn from service_role | 93d2ee9d |
| Tests, CI | supabase/tests/marketpass_media_integration/, scripts/test-marketpass-integration-repairs.sh, isolated certification workflow job on PostgreSQL 16 and 17 and this branch as a trigger | 886385fd |

## Skipped because the current code already covers it

- M1 and M2 (proposal p5): the 117000 and 117100 fence replaces claim and dispatch and adds a controlled reservation that checks both master switches and custody. Test 30_paid_path_fence.sql shows reservation, claim and dispatch each refused with the platform switch, the rooftop switch, both, and each paid switch off, and refused for a sold car whose presence and stay are still open. The older unfenced reservation function (115600) is executable by no API role and not by sandbox_exec (anon, authenticated, service_role, sandbox_exec all false), so no revoke migration was added. The design team's 66 concurrency script already covers a dispatch racing a global pause; 31_dispatch_shutdown_race.sh repeats it independently in both orders.

## Tests and results (local PostgreSQL 16.15, Node 22)

- scripts/test-marketpass-media-contracts.sh: 15 files passed (media-usage 45, regional-season 36, vin-artwork-command 72, delivery-selection 69 cases).
- python3 scripts/marketpass-media/test_optimize_master.py: 14 tests, OK.
- scripts/test-marketpass-integration-repairs.sh: passes. 34 chain migrations, 3 repair migrations, schema fingerprint unchanged after two replays; assertions 13 + 23 + 42 + 19; registration race of 8 sessions over 1500 shared digests with 0 errors; dispatch against shutdown in both orders with the second session observed blocked.
- scripts/test-marketpass-snapshot-sql.sh (database name overridden to mpi_snapmain): exit 0, 126 ok lines. It applies only six migrations by name (110000 to 114000 and 116000), so it does not exercise the new chain.
- Local emulation of the combined runner without Docker (same order, scratch database, plus the three repair migrations): tests 20, 30, 50 (both), 60 to 68, and concurrency scripts 40 and 66, all passed.
- bunx tsc -p tsconfig.app.json --noEmit: no errors.
- bun run test: 11436 passed, 1 failed, 34 skipped. The failure is edgeLibSync "shared edge folder small enough", which also fails on b78f3a33 (4,335,736 bytes against a 4,300,000 limit); this branch adds about 10 KB to marketpass-media-storage, so the margin got larger. Not fixed here.

## Planted defects (each goes red)

Scratch copies under /tmp/mpi-plants, never in tracked files: original media-usage, regional-season (and matrix opting south-florida into snow, month coercion removed, region check removed), vin-artwork-command and delivery-selection (and window filter removed, native check removed); SQL: registration conflict target restored, CPO and platform-delivery gating removed from the effective read, serving-pause predicate removed, service_role grant on the review-only check kept, claim and dispatch replaced by the unfenced 115700 and 115800 bodies, platform-row share lock removed from the processing fence. The vitest fix reproduces red against the original test.

## Not verified

- PostgreSQL 17 locally (CI matrix only; unrun).
- Real object storage, signed URLs, the private gateway over HTTP (scripts/test-marketpass-media-combined.sh needs Docker; not run).
- Deno: regional-season.mjs now imports the matrix JSON with an import attribute (Node 22 verified; Deno unverified). No Swift or Deno type check.
- Browser fixture acceptance, and any hosted Supabase behaviour.
- The snow region list (northeast, great-lakes, central-plains, high-desert, mountain-west, alaska) is a design decision taken from the matrix art direction text and needs owner confirmation.
- chooseDeliveryVariant has no caller in the tree yet; whichever adapter calls it must supply nativeWidth per profile or every selection is unavailable.

No readiness claim is made by this document.

# MarketPASS pilot: first-generation runbook

Status: preparation only. Nothing in this repository can send a request to
OpenAI today: `REAL_DISPATCH_ENABLED` is `false` in
`services/marketpass-generation-providers/openai-image-provider.mjs` and in
`services/marketpass-media-storage/generation-provider-adapter.mjs`, and the
generation worker accepts only providers created by `registerMockProvider`.
Every step marked AUTHORIZATION below needs Ken's explicit, separate approval.

## 1. Scope and money

| Item | Value |
|---|---|
| Images | 4 background plates + 8 vehicle images, Inventory only |
| Owner approvals (2026-12-15) | plates $20, vehicles $40, combined $60 |
| Batches | INFINITI and Hyundai, independent, each with half of each approval: plates $10, vehicles $20 |
| Planning price per attempt | plate 75 cents, vehicle 80 cents (ceiling estimate, unconfirmed) |
| Worst case if every attempt is used | $14.10 per batch, $28.20 total |
| Per-attempt ceiling | $5.00 (owner approval) and the request's own computed ceiling, checked against the provider's billed usage after the answer; it does not stop a charge before it happens. The only pre-send hard cap is the OpenAI project spending limit (P2), which must be set at or below $60 |
| Canary | first attempt of each batch, its straight-on plate; must bill at most half its planning price (37 cents) |

Files that define the run:

- `out/pilot-generation-manifest-v1.json`: items, specs, holds, per-OEM batches and stages
- `out/pilot-prompts-v1.json`: the frozen prompt for every item (digest-pinned)
- `out/pilot-evidence-validation-v1.json`: OEM evidence re-check
- `out/staging-readiness-v1.json`: controller drills and the offline suites register
- `photographic/real-render-acceptance-protocol-v1.json`: how each image is accepted
- `pilot_batch_controller.py`: the only source of "what may be sent next"

## 2. Prerequisites

Each must be true before an authorization is requested. A batch needs only its own OEM's items.

| # | Prerequisite | Owner | How it is verified |
|---|---|---|---|
| P1 | OpenAI confirms, in writing or in its published docs, the chosen model's price, custom-size support at 1920x1440 and 1920x1280, and tokens per image at quality high | Ken obtains | `pilotReadiness(model).blockers` is empty after the profile is updated from the new evidence |
| P2 | Dedicated OpenAI project with a spending limit at or below $60, a project-scoped API key, and an admin key for the read-only Costs API | Ken | keys stored as server secrets only, never in the repo |
| P3 | Authorized architecture reference: INFINITI IREDI elevation (INFINITI batch), Hyundai GDSI 2.0 elevation (Hyundai batch) | Ken | reference digests registered; plate hold cleared |
| P4 | Independent reviewer: a person who is not Ken and not a Super Admin | Ken names them | `mp_provision_reviewer` grant with artwork-engineering-certification and qc-control-certification, at most 90 days |
| P5 | Reviewer certifies the camera targets and reviews the 12 frozen prompts | reviewer | certification recorded; prompts digest unchanged |
| P6 | Vehicle configuration: 2027 QX60 order guide (INFINITI vehicles); 2026 Tucson order guide and door-jamb paint label photo (Hyundai vehicles) | Ken | vehicle holds cleared in the manifest; plates do not need these |
| P7 | #221 integrated certification by ChatGPT (application, PG16/17, browser, regression) | ChatGPT | green checks on #221 |
| P8 | Hosted staging: the 11 proposed migrations applied, generation mode left `disabled` | AUTHORIZATION | staging check query shows the migrations and mode `disabled` |
| P9 | Live provider change: a reviewed commit that sets `REAL_DISPATCH_ENABLED` to true and adds the live provider registration, deployed to the worker only | AUTHORIZATION | code review by the independent reviewer; CI green |

## 2a. Clearing holds: the evidence state

Holds clear only through `scripts/marketpass-media/pilot-evidence-state-v1.json`, committed and bound into the manifest digest (and so into the prompts and every plan):

- `cleared`: one entry per item and hold (`item` may be `*`), with the evidence SHA-256 and who recorded it;
- `registered_configurations`: VIN to the registered configuration digest (P6); the runner takes a vehicle's configuration only from here;
- `authorized_references`: per OEM, the architecture references the runner may send (P3).

Every evidence digest and registered configuration digest must name a committed file in `scripts/marketpass-media/evidence/pilot-state/` (`<sha256>` or `<sha256>.<ext>`) whose bytes hash to it; a cleared hold must be a hold of the item it names, and only `provider-model-not-ready` and `staging-not-activated` may be cleared for every item (`"item": "*"`).

The manifest lists each item's `open_holds`; an item enters a plan only with none open, and `verify_pilot_inputs.py` refuses any plan that admits an item with an open hold. The runtime holds (Ken's authorization of the exact plan, and the approved plate under a vehicle) are enforced by the controller and the runner. Synthetic evidence is refused outside tests.

## 3. Offline verification (run before every authorization request)

All commands are zero-cost and need no network.

```sh
cd scripts/marketpass-media
python pilot_generation_manifest.py      # expect "admitted": 0, what_if_worst_case_cents 2820
python pilot_prompts.py                  # expect 12 items; digest equals the committed file
python validate_pilot_evidence.py        # expect "failures": []
python staging_readiness.py              # expect "failed_drills": []
python -m unittest test_pilot_generation_manifest test_pilot_prompts test_validate_pilot_evidence test_staging_readiness test_pilot_batch_controller_cli test_pilot_rehearsal
cd photographic && python -m unittest test_image_qc test_qc_tolerance_tuning test_acceptance_protocol && cd ../../..
node services/marketpass-generation-providers/test-openai-image-provider.mjs
ALX_SHARP_MODULE=... node services/marketpass-generation-providers/test-openai-worker-port.mjs
ALX_SHARP_MODULE=... node services/marketpass-generation-providers/test-pilot-plate-runner.mjs
bash scripts/test-marketpass-artwork-library.sh 16 && bash scripts/test-marketpass-artwork-library.sh 17
bash scripts/test-marketpass-generation-jobs.sh
```

Expected: every command passes; no plan admits an item; `REAL_DISPATCH_ENABLED` is false.

## 4. Execution, per batch (AUTHORIZATION: Ken authorizes one named batch)

All commands run from the repository root through the plate runner, which asks the controller, sends at most one attempt and appends to a hash-chained log. `<oem>` is `infiniti` or `hyundai`; `$R` is `node services/marketpass-generation-providers/pilot-plate-runner.mjs`; `$LOG` is the batch's JSONL log, always passed explicitly with `--log` (there is no default; the first entry is a genesis entry naming the OEM and plan digest, and a log for another OEM or plan is refused; keep a copy of the head hash printed by `verify-log` outside the repository). `send` needs `ALX_SHARP_MODULE`, `OPENAI_API_KEY`, optionally `OPENAI_PROJECT_ID`, and `--references <file>` mapping the OEM to `{path, sha256}` of its authorized architecture reference. Pass `--plan <file>` for the admitted plan; the default is the manifest's own plan, which admits nothing today. The plan file is untrusted: the runner recomputes its digest, dispatch keys and prices and requires its authorizations to equal the manifest's. A reference is accepted only if its digest is listed in `manifest.authorized_references.<oem>` (empty today, which is the P3 hold) and is not in the pinned historical artwork set (`--historical-manifest <file>` or `MARKETPASS_ORIGINALS_MANIFEST`; if it cannot be loaded the reference is refused). `send` also takes `--timeout-ms` (default 600000).

1. Record the authorization: `$R record --oem <oem> --log $LOG --type authorize --actor "Ken"`; the event carries the plan digest, and `send` refuses if the latest authorization names a different plan. Then `$R next --oem <oem> --log $LOG` must return `send` for `plate-<oem>-straight-on` with `canary: true`.
2. Send that one attempt: `$R send --oem <oem> --log $LOG --plan <plan> --references <refs> --out <dir>`. It checks the output directory is writable, creates the `dispatch-<key>.started` marker (a key already marked in this directory is refused even if the log was lost), writes `attempt-started` (log fsynced), sends, and writes the `attempt` event (accepted, refused or uncertain, billed cents from the answer's usage, request id, UTC day). A 200 answer that is refused (charge above the ceiling, wrong size, missing usage, changed model) is never discarded: the PNG and a `<png_sha256>.refused.json` (request id, usage, computed cents, reason) are kept, and the attempt is recorded `refused` with the usage-derived cents, or `uncertain` when usage is unusable. A quota or billing-limit answer records the attempt as uncertain and appends an `emergency-stop` by `system`. On acceptance it stores `<webp_sha256>.webp`, `<png_sha256>.png` and `<webp_sha256>.provenance.json` in `<dir>`. If the process died mid-send, `next` reports the unresolved attempt and `send` refuses; close it with `$R record --oem <oem> --log $LOG --type attempt-resolved --actor "<name>" --dispatch-key <key> --outcome uncertain`.
3. Run `$R next --oem <oem> --log $LOG`. Continue only if it returns `wait` for reviewer certification. Any `stop` ends the batch.
4. The system stores the PNG digest and the verified lossless WebP, runs QC under the pinned profile, and registers lineage (the provenance JSON carries the arguments for `mp_admin_record_plate_provenance`; the runner writes nothing to a database).
5. The reviewer certifies under the acceptance protocol, then Ken decides: `$R record ... --type certified --actor "<reviewer>" --item <id> --image <webp_sha256>`, then `--type approved --actor "Ken" --item <id> --image <webp_sha256>` (or `--type rejected`). The image must equal the `webp_sha256` of the item's latest accepted attempt in the log, and the reviewer and Ken must be different actors. Only after the canary plate is approved does `next` return the next `send`.
6. Repeat: one `next`, one `send`, review and decide. Vehicles run through the same runner and controller (E2b): they start only once the straight-on plate is approved and the other plate is approved or out of attempts, and a vehicle `send` needs `--plates <json> --configurations <json> [--compositions <json>]` (plates registry `{oem: {"master": {sha256, path}, "3x2"|"4x3": {sha256, path, derived_from}}}` with paths relative to the file: `master` is the image this log approved for the straight-on plate, and each ratio entry names it in `derived_from` and must equal its pixels (4:3) or its centred crop (3:2), which the runner verifies before sending; configuration digest to VIN map, and RI-01/RI-02 `composition_sha`, by default read from the lifecycle migration). Only items of the verified plan are sent; the request, attempt events, provenance and refused-bytes handling are those of plates.
7. Next UTC day: read OpenAI's daily costs for the project and record the reconciliation: `$R record ... --type reconciled --actor "Ken" --day <YYYY-MM-DD> --findings '[]'`. Any finding stops the batch. Emergency stop and resume use `--type emergency-stop --reason "<why>"` and `--type resume`. If a `send` holds the log lock, the stop is written to `$LOG.STOP`, which `send` and `next` both honour, and is appended to the log as soon as the lock is free.
8. Check the log at any time: `$R verify-log --oem <oem> --log $LOG [--head <saved head sha256>]` prints `OK` or the first bad sequence number. A removed last line is only caught by comparing against the saved head.

## 4a. INFINITI background plates first (owner priority, 2026-12-16)

The INFINITI plates run as a plates-only plan (`plate_pilot.py`, `out/plate-pilot-v1.json`): two plates, worst case $4.50, inside the INFINITI plate share of $10. A plate is admitted once all of its own holds clear, and only these hold it:

| Hold | Cleared by |
|---|---|
| architecture-reference-missing | P3: the authorized IREDI elevation, recorded in the manifest's `authorized_references.infiniti` |
| camera-calibration-uncertified | P5: reviewer certifies the camera targets |
| reviewer-not-provisioned | P4: named reviewer with an active grant |
| provider-model-not-ready | P1 and P2 |
| staging-not-activated | P8 and P9 |
| generation-execution-authorization | Ken authorizes the plates-only plan by its plan_sha256 |

No order guide, paint code, vehicle prompt, emblem artwork or Hyundai evidence holds an INFINITI plate; `test_plate_pilot.py` enforces this. Build the admitted plan with `plate_plan("infiniti", cleared)` and run section 4 with it; the controller ends the batch with `done` after the two plates.

## 5. Stop conditions (enforced by `pilot_batch_controller.py`)

- No execution authorization for the batch: nothing is sent.
- Canary refused, or billed above half its planning price: stop.
- Uncertain outcome (lost answer, gateway 502/503/504, transient error without a request id): wait for a clean daily reconciliation of that day; never retried blind.
- Any reconciliation finding (mismatch, provider charge without a ledger entry, duplicate day): stop.
- Emergency stop (`mp_generation_emergency_stop`): stop. Resume needs Ken's resume and clean reconciliation of every charged or uncertain day.
- Next attempt would exceed the batch share, or an item's attempts are used up: stop or skip.
- An event for an item outside the batch: stop (operator error).
- Outside the controller: OpenAI quota or billing-limit errors stop the run; moderation or user errors go to review; tolerances and the checklist are never lowered; generated images are never retouched; historical artwork is never a reference; nothing is promoted to MarketPASS or Customer Room.

## 6. Remaining blockers

### Engineering (no input from Ken needed)

| # | Item | State |
|---|---|---|
| E1 | HTTPS transport for images and the read-only Costs API reader, tested against a local server (`openai-transport.mjs`, `openai-costs.mjs`) | done; locked by `REAL_DISPATCH_ENABLED` |
| E2a | Plate runner (`pilot-plate-runner.mjs`): asks the controller for the next step, builds the request from the frozen prompt and the registered reference, sends it through the transport, verifies and stores the image, appends the event to a hash-chained log, and writes the plate provenance arguments; tested against a loopback server and the real controller; production transport still refuses before any HTTP request | done; locked by `REAL_DISPATCH_ENABLED` |
| E2b | Vehicle queue binding (`vehicle-job-binding.mjs`): `bindVehicleItem` turns each of the 8 vehicle images into a job spec that satisfies `mp_generation_spec_valid` and the real admission gate, using the registered codes: `compositionCode` RI-01 (signature) or RI-02 (sport) and `manifestRevision` equal to the native profiles' registered revision (`2026-12-11-r2`). `createVehicleComposer` is the port's `compose`: it needs `approvedPromptsSha256` (the digest approved with the batch; any other prompts file is refused), `compositions` (RI-01/RI-02 -> `composition_sha` read from `mp_generation_composition_matrix`, so `prepared.compositionSha` and the worker's lineage agree), the registered configurations, and the approved plates only; it resolves the frozen prompt, plate bytes and prepared dispatch. The composer also requires the job's database lineage (`backgroundSha`, `compositionSha`, `configurationSha`, `vehicleSourceSha`) and refuses unless each equals what it resolved (approved plate digest, matrix `composition_sha`, the job's `configurationSha`, the manifest item's evidence document digest). The worker reads that lineage before dispatch and passes it to the provider; unavailable or malformed lineage fails the job before any dispatch. The prompt text is bound through `providerRequestSha`, and the port's v2 receipt `{"v":2,"rid","png","req","model"}` always carries the request id, the provider PNG digest and `providerRequestSha` (the model is dropped first, then the request id is replaced by its sha256 if the receipt would exceed 256 characters). Its default verifier runs `verify_pilot_inputs.py` without a plan on the manifest and prompts files. Tested end to end through the port and loopback transport, and in the worker integration on the scratch database (the real gate returns `ok`), with SYNTHETIC configuration digests and plates (`test-support/`, never read by production code) | done with synthetic fixtures; the real registered configuration digests and the approved plates registered as slot backgrounds await P6 and plate approval |
| E3 | Live provider change (P9) | ready to write after P1; held for authorization by design |

Residual items from the independent review (no open HIGH; recorded so they are not lost):

- Closed: the worker now keeps the bytes of a refused answer (a thrown error that carries `png`, or a result refused in settle) in private storage under `mp-private/generation/refused/<sha256>.<png|webp>` (put, readback, digest check) before it fails the job; the failure record names the key, or says NOT KEPT with the evidence if storage fails, and the job is still failed non-retryable when the provider has no lookup. Refused bytes are never registered as an output. The storage orphan scan (`mp_generation_reconcile_storage`, in an applied migration and not changed) will list `mp-private/generation/refused/*`; those objects are billed-answer evidence and must never be cleaned up as orphans (the prefix is the exported `REFUSED_KEY_PREFIX` in `generation-worker.mjs`). A transient refusal that will be requeued (provider with lookup) keeps nothing.
- Engineering certification is one immutable row per output: if the reviewer's grant lapses between certification and Ken's decision, that output cannot be approved and the image is generated again.
- A crash between the dispatch marker and the `attempt-started` entry leaves a marker with no log entry; the runner then refuses that key (safe, no request was sent) and the operator clears it by hand after checking the provider usage.
- `--plan` and `--log` are required on every runner command except verify-log; `--out` is required to send.
- Reconciliation entries are recorded by the operator from `openai-costs.mjs` output, not yet produced by it directly.

Emblems and model lettering (owner directive 2026-12-16): vehicle prompts ask for plain, unmarked emblem areas; authorized, licensed OEM artwork is composited by `photographic/emblem_compositor.py` after the reviewer marks each area, and the emblem checks join vehicle-identity and equipment in the acceptance protocol. Every vehicle item holds on `emblem-artwork-missing` until Ken supplies the authorized artwork and licence (registry `photographic/oem-emblem-registry-v1.json`, empty today). Plates are unaffected.

### Needs Ken (external evidence or authorization)

P1 OpenAI confirmation · P2 OpenAI project and keys · P3 IREDI and GDSI references · P4 reviewer named · P6 order guides and the Tucson paint label · authorized emblem and model lettering artwork with licence (vehicles only) · P8 hosted migrations · P9 live provider change · per-batch execution authorization.

The INFINITI plates need only P1, P2, P3, P4, P5, P7, P8, P9 and the batch authorization. No Hyundai item holds them.

## Queue use for vehicles (pilot rule)

The pilot sends vehicles through the plate runner, which is gated by the batch controller. If the job queue is used for a vehicle instead, `enqueueGate({plan, controllerStep, item})` in `vehicle-job-binding.mjs` must be true first: it holds only when the controller's step is `{action: "send", item}` for this exact vehicle and the item is a vehicle of the verified plan. Enqueue exactly one job per controller send decision, and set the database authorization for vehicle jobs equal to the OEM's vehicle share of the manifest batch (`max_total_cents` and the attempt caps of the `vehicle` authorization), so the queue can never spend more than the controller would permit.

## 7. Commissioning (owner directive 2026-12-18)

Run the dry run before every step and before every authorization request. It reads the readiness report, the authority ledger, the virtual calibration gate, the regeneration calculator, the evidence state, the provider profile source and the registered accounts; it prints each step's unmet preconditions and the command it would run, and refuses with exit status 3 in every case. It never dispatches and opens no connection.

```sh
python3 scripts/marketpass-media/commissioning_dry_run.py                  # all seven steps
python3 scripts/marketpass-media/commissioning_dry_run.py --step 1 --out /tmp/commissioning.json
python3 scripts/marketpass-media/commissioning_dry_run.py --log <calibration batch log>   # steps 2-5 read it
```

With `--log`, the dry run re-verifies the runner's hash chain and reads the latest accepted attempt, a `certified` record for that exact image, a clean `reconciled` record for its day and an `approved` record by an actor other than the certifier; a broken or edited log satisfies nothing. Keep running `$R verify-log --head <saved head>` as well: only the saved head detects a removed last line.

A step starts only when its own dry-run entry shows `ready: true`, and then only through the command listed for it, under its own owner authorization (seven days or less, `mp_generation_authorize`). The $60 pilot ceiling is a spending cap, not dispatch authorization. Every identity below is an immutable registered account id; the generator, the independent reviewer and the owner are three different accounts.

| Step | Preconditions (dry-run ids) | Command | Expected checks | Stop conditions |
|---|---|---|---|---|
| 1. First private INFINITI background calibration candidate: MP-G01 (closest: owner camera, contract and virtual scene exist) | `calibration-gate` (V0-V8 for MP-G01: deterministic scene, reprojection, pinned canvas, owner targets, pinned OEM dimension sheet, reviewer reproduction, owner authorization for a private calibration candidate), `runner-scope`, `worst-case-within-ceiling`, `accounts`, `historical-fingerprints`, `provider-price`, `provider-model-dated`, `provider-project` (P2), `staging` (P8), `live-provider-change` (P9), `owner-authorization`, `lineage-gate` | `$R record --type authorize`, `$R next`, `$R send` with the calibration plan (section 4) | canary send; private lossless WebP and PNG, readback-verified, calibration-only; lineage has no historical ancestor; billed cents from usage within the ceiling | any precondition unmet; canary over half its planning price; uncertain outcome; three refused attempts; emergency stop; quota or billing error |
| 2. Independent photographic inspection | `candidate-stored`, `acceptance-protocol`, `reviewer-grant` (camera-calibration-certification, not generator or owner) | `$R record --type certified --actor <reviewer id> --item <item> --image <webp_sha256>` | geometry, horizon, roofline, shadow, reflection and ground plane against the virtual scene within the pinned tolerances; no historical artwork or signage | any tolerance missed (never lowered); reviewer grant lapses before the owner decision |
| 3. Actual provider cost reconciliation | `charged-day`, `costs-reader` (read-only admin key, P2) | read the day with `createOpenAICostsReader` and `reconcileDaily` (no CLI), then `$R record --type reconciled --day <YYYY-MM-DD> --findings '[]'` | provider cents equal ledger cents within one cent per attempt | any finding; duplicate day; unsettled uncertain attempt |
| 4. Owner acceptance | `certified`, `reconciled`, `owner-account` | `$R record --type approved --actor <owner id> --item <item> --image <webp_sha256>` | approved digest equals the certified image; the image stays calibration-only and never counts as coverage | owner rejects; digest differs |
| 5. Remaining background masters | `<layout>-first-background-permitted` for all six layouts (readiness report), `customer-room-sql-profiles` (C9), `calibration-accepted` | `python3 scripts/marketpass-media/plate_pilot.py`, then `$R next` / `$R send` per layout batch | 22 native background compositions, each composed natively; one batch per layout, each image certified, reconciled and approved before the next | batch worst case above its authorization; any step-1 stop |
| 6. First verified INFINITI vehicle | `verified-configuration`, `catalog-pinned`, `emblem-licence`, `steering-authority` (C10), `approved-plate`, and the shared step-1 preconditions | `$R send ... --plates <plates.json> --configurations <configurations.json>` | job lineage binds the registered configuration, the approved plate and the matrix composition; layer, compositions and renditions derive from the approved master | lineage mismatch; any step-1 stop |
| 7. Full verified catalog in controlled batches | `full-catalog-permitted`, `verified-configurations`, `batch-authorization` | `python3 scripts/marketpass-media/infiniti_regeneration_manifest.py`, then `$R next` per batch plan | completed coverage computed from independently approved generated outputs only | batch over its authorization; a refused coverage claim; any earlier stop |

`$R` is `node services/marketpass-generation-providers/pilot-plate-runner.mjs` with `--oem infiniti --plan <plan> --log <log>` as in section 4.

Engineering item E4 (Claude): the calibration-only MP-G01 plan is prepared from the approved design with no specification change (`mp_g01_calibration_runbook.py`, output `out/mp-g01-calibration-runbook-v1.json`): one item, three attempts at most, private, calibration-only, with its preconditions, commands, expected checks, stop conditions and blockers. It is refused today. Step 1 also lists each unmet calibration gate requirement with its owner, `calibration-canvas` (the virtual calibration is pinned at mp-ref02-desktop 1920x1080, which the provider cannot produce because 1080 is not a multiple of 16; the owner chooses an MP-G01 profile that the selected model accepts, per model in `out/provider-canvas-compatibility-v1.json`; mp-ref02-ultrawide passes only the undated 2.6), `mp-g01-prompt-accepted` (Ken) and `runner-scope`, which the controller satisfies once the prompt and canvas are accepted; it adds no new queue.

```sh
python3 scripts/marketpass-media/mp_g01_calibration_runbook.py     # writes the runbook and refuses (exit 3)
python3 scripts/marketpass-media/account_requirements.py first_image
bash scripts/test-marketpass-commissioning-rehearsal.sh 16        # synthetic end-to-end rehearsal, mock providers only
```

The dry run and the readiness report list first-image blockers (the MP-G01 private calibration candidate) apart from what the full catalog adds, each with its owner (Claude, ChatGPT, external evidence, Ken).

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
| Hard cap per attempt | $5.00 (owner approval) and the request's own computed ceiling |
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

## 3. Offline verification (run before every authorization request)

All commands are zero-cost and need no network.

```sh
cd scripts/marketpass-media
python pilot_generation_manifest.py      # expect "admitted": 0, what_if_worst_case_cents 2820
python pilot_prompts.py                  # expect 12 items; digest equals the committed file
python validate_pilot_evidence.py        # expect "failures": []
python staging_readiness.py              # expect "failed_drills": []
python -m unittest test_pilot_generation_manifest test_pilot_prompts test_validate_pilot_evidence test_staging_readiness test_pilot_rehearsal
cd photographic && python -m unittest test_image_qc test_qc_tolerance_tuning test_acceptance_protocol && cd ../../..
node services/marketpass-generation-providers/test-openai-image-provider.mjs
ALX_SHARP_MODULE=... node services/marketpass-generation-providers/test-openai-worker-port.mjs
bash scripts/test-marketpass-artwork-library.sh 16 && bash scripts/test-marketpass-artwork-library.sh 17
bash scripts/test-marketpass-generation-jobs.sh
```

Expected: every command passes; no plan admits an item; `REAL_DISPATCH_ENABLED` is false.

## 4. Execution, per batch (AUTHORIZATION: Ken authorizes one named batch)

1. Record the authorization event for the batch. Run the controller (through the plate runner, E2a); it must return `send` for `plate-<oem>-straight-on` with `canary: true`.
2. Send that one attempt. Record the answer: accepted, refused or uncertain, billed cents from the answer's usage, request id, UTC day.
3. Run the controller. Continue only if it returns `wait` for reviewer certification. Any `stop` ends the batch.
4. The system stores the PNG digest and the verified lossless WebP, runs QC under the pinned profile, and registers lineage.
5. The reviewer certifies under the acceptance protocol, then Ken decides. Only after the canary plate is approved does the controller return the next `send`.
6. Repeat: one `send` from the controller, one attempt, record it, review and decide. Vehicles start only once the straight-on plate is approved and the other plate is approved or out of attempts.
7. Next UTC day: read OpenAI's daily costs for the project and record the reconciliation. Any finding stops the batch.

Expected end state: the controller returns `done` with billed cents at or below the batch share ($30). Approved images are eligible for Inventory only.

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
| E2a | Plate runner: an operator command that asks the controller for the next step, builds the request from the frozen prompt and the registered reference, sends it through the transport, verifies and stores the image, appends the event to a hash-chained log, and records plate provenance under the plate production authorization | next |
| E2b | Vehicle queue binding: enqueue each admitted vehicle item as a generation job (`manifestRevision` carries the prompts version and digest prefix); the port's `compose` resolves the frozen prompt, prepared dispatch and reference bytes from the job; needs the registered configuration digest from P6 | after E2a |
| E3 | Live provider change (P9) | ready to write after P1; held for authorization by design |

### Needs Ken (external evidence or authorization)

P1 OpenAI confirmation · P2 OpenAI project and keys · P3 IREDI and GDSI references · P4 reviewer named · P6 order guides and the Tucson paint label · P8 hosted migrations · P9 live provider change · per-batch execution authorization.

The INFINITI plates need only P1, P2, P3, P4, P5, P7, P8, P9 and the batch authorization. No Hyundai item holds them.

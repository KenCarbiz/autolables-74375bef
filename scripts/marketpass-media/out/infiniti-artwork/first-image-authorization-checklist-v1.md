# INFINITI MarketPASS: first-image authorization checklist

Generated from the runbook, the readiness report and the commissioning dry run. Nothing here authorizes, dispatches, migrates, deploys or activates.

Calibration plan `78c2c38c0a00`: calibration-infiniti-mp-g01, 3 attempts, worst case 675 cents; real provider refused today on 6 of 6 conditions.

## (a) First private calibration image: 11 open

| Blocker | Owner | Dry-run step | What clears it | Status |
|---|---|---|---|---|
| calibration-V5-oem-dimensions-from-pinned-evidence | external-evidence | - | Ken's decision: supply one OEM document that prints all seven dimensions and allow its bytes to be committed, or authorize a reviewed V5 gate change; plus a registered reviewer of the transcription | open |
| calibration-V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author | ken | - | a registered reviewer (not the generator or the owner) reproduces the MP-G01 virtual geometry and records it | open |
| calibration-V7-owner-authorization-for-a-private-calibration-candidate | ken | - | the registry owner authorizes the MP-G01 scene digests for one private calibration candidate | open |
| calibration-canvas-records-active | ken | - | Ken posts the record adoption statement in final-prompt-acceptance-packet-v1.md: the re-derived MP-G01 records (dry light-grey concrete, comment 7858510008) and the proposed 2560x1440 MP-G01 and MP-G02 records | open |
| mp-g01-prompt-accepted | ken | - | Ken records final approval of the frozen pair; the freeze candidate then carries that approval under its own digest | open |
| accounts | ken | - | Ken provisions three distinct registered active accounts (generator, independent reviewer, owner) by the account procedure: python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>, then its SQL steps and confirmation queries | open |
| provider-price | external-evidence | - | Ken confirms the model's price, custom-size support and tokens per image at 2560x1440 in his own OpenAI account; the gate reads provider-price-evidence-v1.json status and readiness S5-provider-price-confirmed; provider-confirmation-v1.json lists what is web-verified and what is still unconfirmed | open |
| provider-project | ken | - | Ken completes the owner OpenAI dashboard checklist (provider-confirmation-v1.json owner_dashboard_checklist): dedicated project, hard cap, model allow-list, restricted key (P2) | open |
| staging | ken | - | the hosted migrations are applied with generation mode disabled, by Lovable, under Ken's approval of that exact operation (P8) | open |
| live-provider-change | ken | - | a reviewed commit enables real dispatch for the worker only, under Ken's written authorization (P9) | open |
| owner-authorization | ken | - | Ken authorizes the calibration plan by its plan_sha256 for seven days or less: the hosted mp_generation_authorize record and its mirror, the batch-log authorize event recorded with his owner account id, valid_from and valid_until | open |

## (b) Full catalog (in addition): 47 open

| Blocker | Owner | Dry-run step | What clears it | Status |
|---|---|---|---|---|
| candidate-stored | claude | 2 | a calibration-only candidate is stored privately with its digest in the batch log (accepted attempt) | open |
| reviewer-grant | ken | 2 | the reviewer holds an active camera-calibration-certification grant and is not the generator or owner | open |
| charged-day | claude | 3 | the candidate's UTC day has an accepted attempt in the log | open |
| costs-reader | ken | 3 | read-only admin key for the OpenAI Costs API stored as a server secret (P2) | open |
| certified | ken | 4 | the independent reviewer certified the exact image digest after its accepted attempt | open |
| reconciled | ken | 4 | the attempt's day is reconciled with no findings | open |
| owner-account | ken | 4 | the owner is a registered account distinct from generator and reviewer | open |
| MP-G01-first-background-permitted | external-evidence | 5 | MP-G01 first background generation permitted by the readiness report | open |
| MP-G02-first-background-permitted | external-evidence | 5 | MP-G02 first background generation permitted by the readiness report | open |
| RI-G01-first-background-permitted | external-evidence | 5 | RI-G01 first background generation permitted by the readiness report | open |
| RI-G02-first-background-permitted | external-evidence | 5 | RI-G02 first background generation permitted by the readiness report | open |
| CR-G01-first-background-permitted | external-evidence | 5 | CR-G01 first background generation permitted by the readiness report | open |
| CR-G02-first-background-permitted | external-evidence | 5 | CR-G02 first background generation permitted by the readiness report | open |
| customer-room-sql-profiles | chatgpt | 5 | cr-g01-dusk and cr-g02-daylight accepted in SQL (C9, ChatGPT) | open |
| calibration-accepted | ken | 5 | the MP-G01 calibration candidate is owner-accepted after certification by another actor (step 4) | open |
| verified-configuration | external-evidence | 6 | a VIN with an OEM window sticker or build record, an independently reviewed transcription and a pinned model catalog | open |
| catalog-pinned | external-evidence | 6 | the model's order guide catalog is pinned | open |
| emblem-licence | external-evidence | 6 | authorized INFINITI emblem and lettering artwork with licence | open |
| steering-authority | chatgpt | 6 | OEM-scoped steering calibration authority adopted (C10) for the Sport profile | open |
| approved-plate | ken | 6 | the background master under the vehicle is owner-approved (step 5) | open |
| full-catalog-permitted | external-evidence | 7 | the readiness report permits the full catalog | open |
| verified-configurations | external-evidence | 7 | every model revision in scope has verified configurations | open |
| batch-authorization | ken | 7 | each batch has its own owner authorization (seven days or less) covering its worst case | open |
| S2-reviewer-generator-owner-accounts-provisioned | ken | - | S2-reviewer-generator-owner-accounts-provisioned is satisfied in the generation readiness report from its own evidence | open |
| S4-owner-spend-authorization | ken | - | S4-owner-spend-authorization is satisfied in the generation readiness report from its own evidence | open |
| S5-provider-price-confirmed | external-evidence | - | S5-provider-price-confirmed is satisfied in the generation readiness report from its own evidence | open |
| L-G1-every-photographic-parameter-at-production-authority | external-evidence | - | L-G1-every-photographic-parameter-at-production-authority is satisfied in the generation readiness report from its own evidence | open |
| L-G5-shadow-reflection-ground-plane-certified | external-evidence | - | L-G5-shadow-reflection-ground-plane-certified is satisfied in the generation readiness report from its own evidence | open |
| L-G7-primary-reference-is-a-pinned-non-historical-original | external-evidence | - | L-G7-primary-reference-is-a-pinned-non-historical-original is satisfied in the generation readiness report from its own evidence | open |
| L-G3-geometry-measured-for-this-oem | external-evidence | - | L-G3-geometry-measured-for-this-oem is satisfied in the generation readiness report from its own evidence | open |
| L-G4-steering-measured-on-matching-profile | external-evidence | - | L-G4-steering-measured-on-matching-profile is satisfied in the generation readiness report from its own evidence | open |
| L-G9-authenticated-infiniti-visual-authority-bound | external-evidence | - | L-G9-authenticated-infiniti-visual-authority-bound is satisfied in the generation readiness report from its own evidence | open |
| L-G8-infiniti-inventory-calibration-slots-reviewed | external-evidence | - | L-G8-infiniti-inventory-calibration-slots-reviewed is satisfied in the generation readiness report from its own evidence | open |
| L-G2-native-dimensions-pinned | ken | - | L-G2-native-dimensions-pinned is satisfied in the generation readiness report from its own evidence | open |
| L-G10-distinct-measurement-evidence | external-evidence | - | L-G10-distinct-measurement-evidence is satisfied in the generation readiness report from its own evidence | open |
| C1-every-layout-generation-eligible | external-evidence | - | C1-every-layout-generation-eligible is satisfied in the generation readiness report from its own evidence | open |
| C2-verified-configuration-per-model | external-evidence | - | C2-verified-configuration-per-model is satisfied in the generation readiness report from its own evidence | open |
| C3-model-catalogs-pinned | external-evidence | - | C3-model-catalogs-pinned is satisfied in the generation readiness report from its own evidence | open |
| C4-emblem-licence | external-evidence | - | C4-emblem-licence is satisfied in the generation readiness report from its own evidence | open |
| C5-every-layout-deliverable | ken | - | C5-every-layout-deliverable is satisfied in the generation readiness report from its own evidence | open |
| C6-completed-coverage-computed-from-approved-outputs | external-evidence | - | C6-completed-coverage-computed-from-approved-outputs is satisfied in the generation readiness report from its own evidence | open |
| C11-reviewer-grant-covers-every-certification-scope | ken | - | C11-reviewer-grant-covers-every-certification-scope is satisfied in the generation readiness report from its own evidence | open |
| C12-historical-bytes-on-a-pinned-ref | ken | - | Ken merges private PR #1 or tags 587fc9b9 on KenCarbiz/marketpass-artwork himself (this session's proxy refused tag and ref writes with 403); the 210 records' bytes then sit on a pinned ref | open |
| C7-master-visual-authority-sheet | chatgpt | - | C7-master-visual-authority-sheet is satisfied in the generation readiness report from its own evidence | open |
| C8-super-admin-coverage-integration | chatgpt | - | C8-super-admin-coverage-integration is satisfied in the generation readiness report from its own evidence | open |
| C9-customer-room-per-layout-camera-profile-in-sql | chatgpt | - | C9-customer-room-per-layout-camera-profile-in-sql is satisfied in the generation readiness report from its own evidence | open |
| C10-oem-scoped-steering-calibration-authority | chatgpt | - | C10-oem-scoped-steering-calibration-authority is satisfied in the generation readiness report from its own evidence | open |

## (c) Production launch (in addition; owner policy list, not derived): 4 open

| Blocker | Owner | Dry-run step | What clears it | Status |
|---|---|---|---|---|
| production-deployment | ken | - | Ken approves each production deployment or publication of the MarketPASS surfaces, per operation | open |
| destination-activation | ken | - | Ken activates each destination per rooftop after independent approval of its outputs | open |
| official-logo-file | ken | - | official INFINITI logo files received privately and pinned by sha256 (primary black PNG with alpha 9f4b7fb0..., horizontal white-on-black JPG 58dd3757..., palette a93b77cc...); a white version with transparency or vector is preferred; placement after generation (D8 option 1) is not implemented, so the sign zones stay blank | received (raster); a white version with transparency or vector is preferred |
| production-records-adoption | ken | - | Ken adopts production background masters for every layout after the calibration candidate is accepted | open |

## QX60 V5 gate trial (unchanged gate, temporary intake)

Passes: False.

- document path must name a git-tracked file inside the repository
- front_overhang_m: positive value, printed text and location required
- tyre_radius_m: positive value, printed text and location required
- transcription needs a registered reviewer who is neither the generator nor the owner

## First-image commissioning procedure

1. **Ken**: post the record adoption statement from final-prompt-acceptance-packet-v1.md (re-derived MP-G01 records on the dry concrete apron and the proposed 2560x1440 MP-G01 and MP-G02 records). Verify: the comment names exactly the record digests in the current packet; if any digest changed, the packet is regenerated and the new statement posted instead.
2. **Claude, by reviewed commit**: re-point the active MP-G01 calibration records to the adopted ones (only if the adoption is recorded); nothing is re-pointed before that. Verify: the freeze candidate digest is unchanged by the re-pointing (adoption-invariant); the dry run reports calibration-canvas-records-active met. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
3. **Ken**: record final approval of the frozen MP-G01/MP-G02 prompt pair in a new owner comment on #239, naming the digests f2ec6f415450 (MP-G01 dusk) and 4ecefbafd22d (MP-G02 daylight); the in-principle acceptance (comment 7871693720) does not count. Verify: the comment names the CURRENT freeze candidate digest 14ad533e3133 (after adoption it is unchanged); a statement naming any other freeze digest is refused.
4. **Claude, by reviewed commit**: record the final approval and rebuild the calibration plan. Verify: record_final_approval accepts it only when the approved freeze digest and the one named in the quote equal the candidate's own; the dry run reports mp-g01-prompt-accepted met; the prompt digests are unchanged; the plan digest changes and is rebuilt. `python3 scripts/marketpass-media/infiniti_artwork/calibration_prompt.py --final-approval-comment <owner comment id> --final-approval-quote <text> --approved-freeze-sha256 <freeze digest the comment names>`
5. **Ken, then the reviewer**: decide the V5 path (one OEM document with all seven dimensions committed, or a reviewed gate change); the reviewer checks the transcription. Verify: virtual-layout-calibration reports V5 met for MP-G01. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
6. **Ken**: provision the generator, independent reviewer and owner accounts by the account procedure (account_registration_plan.py on a filled copy of the proposal template; its steps and confirmation queries). Verify: the plan reports ok and ready_to_run; the dry run reports accounts met. `python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>`
7. **reviewer**: reproduce the MP-G01 virtual geometry. Verify: V6 met for MP-G01. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
8. **Ken**: authorize the MP-G01 scene digests for one private calibration candidate (V7). Verify: V7 met for MP-G01. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
9. **Ken**: work through the owner OpenAI dashboard checklist in provider-confirmation-v1.json and record the confirmation on #239. Verify: the gate reads provider-price-evidence-v1.json (status no longer 'web-retrieved, owner confirmation required') and readiness S5-provider-price-confirmed satisfied; provider-project needs provider-model-not-ready cleared in pilot-evidence-state-v1.json; the dry run reports provider-price and provider-project met. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
10. **Ken, through Lovable**: approve the exact hosted-migration operation with generation mode disabled (P8). Verify: staging-not-activated cleared in pilot-evidence-state-v1.json; the dry run reports staging met; at staging the hosted mp_generation_authorize record and the batch-log authorize event must agree on owner, plan_sha256 and window. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
11. **Claude, under Ken's written authorization**: reviewed commit enabling real dispatch for the worker only (P9). Verify: the dry run reports live-provider-change met; every other step still refuses. `python3 scripts/marketpass-media/commissioning_dry_run.py --step 1`
12. **operator**: build the calibration plan from the committed inputs. Verify: the printed plan_sha256 equals the one Ken authorizes (today 78c2c38c0a00; it changes when the freeze candidate records final approval). `python3 scripts/marketpass-media/pilot_batch_controller.py --oem infiniti --build-calibration <private dir>/mp-g01-calibration-plan.json`
13. **Ken**: authorize the calibration plan for seven days or less in mp_generation_authorize and mirror it in the batch log under his registered owner account id. Verify: the dry run with --log <private dir>/mp-g01-calibration.log.jsonl reports owner-authorization met; node services/marketpass-generation-providers/pilot-plate-runner.mjs next returns send, item calibration-infiniti-mp-g01, canary true, which needs all six real-provider conditions, the controller reading the authorization from the verified log. `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type authorize --actor <owner account id> --valid-from <ISO-8601 with offset> --valid-until <ISO-8601 with offset, at most seven days later>`
14. **operator**: send the single calibration attempt (environment variable names only; values come from the secret store). Verify: accepted attempt in the log; output exactly 2560x1440; provenance calibration-only, destination calibration-private, never delivered; its digests appended to <private dir>/calibration-original-exclusions.json, mandatory wherever calibration outputs exist (the runner refuses a send and registration_refusal refuses everything while any output is missing from it; $MARKETPASS_CALIBRATION_DIR); digest differs from every historical digest. `ALX_SHARP_MODULE=<sharp module path> OPENAI_API_KEY=<from the runner's secret store> OPENAI_PROJECT_ID=<the dedicated project> node services/marketpass-generation-providers/pilot-plate-runner.mjs send --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --out <private dir> --historical-manifest <private historical manifest path (or MARKETPASS_ORIGINALS_MANIFEST)>`
15. **Ken**: reconcile the day's provider cost against the ledger. Verify: no findings; billed cents within one cent per attempt. `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type reconciled --actor <owner account id> --day <YYYY-MM-DD> --findings '[]'`
16. **reviewer**: inspect and certify the exact image digest (geometry, horizon at 55.8 percent, roofline, shadow, ground plane, photorealism). Verify: certified record for the accepted image by a reviewer who is not the generator or owner. `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type certified --actor <reviewer account id> --item calibration-infiniti-mp-g01 --image <webp_sha256>`
17. **Ken**: accept or reject the certified calibration image. Verify: approved digest equals the latest accepted attempt; it stays calibration-only. `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type approved --actor <owner account id> --item calibration-infiniti-mp-g01 --image <webp_sha256>`

## Owner references (not repeated here)

- OpenAI dashboard checklist: `scripts/marketpass-media/provider-confirmation-v1.json` (owner_dashboard_checklist, 9 items; web-verified, owner confirmation in his OpenAI account still required; 6 facts still unconfirmed).
- Account procedure: `python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>` (dry run: it renders the steps and confirmation queries and creates nothing).

Owner authorization: the hosted mp_generation_authorize record stays authoritative at staging; the batch-log authorize event (owner account id, plan_sha256, valid_from, valid_until, at most seven days) mirrors it, and the staging step verifies that both agree before any send.

Historical provenance (tier (b), full catalog, owner Ken): Ken merges private PR #1 or tags 587fc9b9 on KenCarbiz/marketpass-artwork himself (this session's proxy refused tag and ref writes with 403); the 210 records' bytes then sit on a pinned ref. Note: the historical manifest byte proof (scripts/marketpass-media/test-clean-start-historical-pin.mjs) runs only where the private manifest is mounted; CI without it cannot prove the bytes.

Checklist digest `1a5f402211b5`.

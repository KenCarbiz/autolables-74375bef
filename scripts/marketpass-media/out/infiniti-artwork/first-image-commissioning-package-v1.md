# First-image commissioning package (MP-G01 private calibration)

Status: package only; nothing authorized.

- Item `calibration-infiniti-mp-g01`: private MP-G01 empty-showroom calibration background (no vehicle; never a QX60 deliverable); at most 3 attempts; worst case $6.75 (planning estimate, provider-unconfirmed; not authorization); plan `78c2c38c0a00` (the plan digest regenerates after final prompt approval; authorize the rebuilt plan only).
- Authorization: at most 7 days; mp_generation_authorize (authoritative at staging), mirrored by the batch-log authorize event with owner account id, plan_sha256, valid_from, valid_until.
- Accounts: three distinct registered active accounts: owner, independent reviewer, generator (`python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>`).
- Provider: restricted dedicated OpenAI project: hard cap, model allow-list (the pinned model only), restricted key (scripts/marketpass-media/provider-confirmation-v1.json owner_dashboard_checklist).
- Real-provider conditions, all together: prompt-final-approval, v7-owner-authorization, accounts, owner-authorization-seven-days, provider-price-confirmed, live-switch.

## Emergency stop

`node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type emergency-stop --actor <owner account id> --reason "<reason>"`

Verify: node services/marketpass-generation-providers/pilot-plate-runner.mjs next --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl returns action stop with the emergency-stop reason; node services/marketpass-generation-providers/pilot-plate-runner.mjs verify-log --oem infiniti --log <private dir>/mp-g01-calibration.log.jsonl prints OK.

Revocation: an emergency stop is the revocation path: the controller reads the most recent VALID authorization for the plan, so recording a narrower or later authorization does not revoke an earlier one that is still in force; only an emergency stop (or the window ending) stops sends, and resuming needs a resume event plus a clean reconciliation after the last attempt.

Resume: `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type resume --actor <owner account id>` then `node services/marketpass-generation-providers/pilot-plate-runner.mjs record --oem infiniti --plan <private dir>/mp-g01-calibration-plan.json --log <private dir>/mp-g01-calibration.log.jsonl --type reconciled --actor <owner account id> --day <YYYY-MM-DD> --findings '[]'`

## Rollback

1. **owner**: emergency stop (command above). Verify: next returns stop.
2. **Claude, by reviewed commit under Ken's authorization**: revert the P9 live-switch commit so REAL_DISPATCH_ENABLED is false in openai-image-provider.mjs and generation-provider-adapter.mjs. Verify: python3 scripts/marketpass-media/commissioning_dry_run.py --step 1 reports live-provider-change unmet.
3. **Ken**: in the OpenAI dashboard, revoke the project key and set the project budget to $0. Verify: a dashboard screenshot attached to #239; any later request fails with an authentication or spend-limit error.
4. **owner**: reconcile every day with an attempt (command above). Verify: no findings, or the findings recorded.
5. **operator**: keep every output private; confirm the exclusion record names each calibration output. Verify: MARKETPASS_CALIBRATION_DIR=<private dir> makes registration_refusal refuse every calibration output digest; calibration_runner.calibration_dir_problems returns [].
6. **Ken, through Lovable**: staging rollback, only if needed, as its own approved operation (never part of this package). Verify: pg_catalog and the GitHub API, not a narrative.

Never delivered: calibration assets and every descendant are never delivered, registered, published or counted.

## First-image requirements (11)

- calibration-V5-oem-dimensions-from-pinned-evidence (external-evidence): Ken's decision: supply one OEM document that prints all seven dimensions and allow its bytes to be committed, or authorize a reviewed V5 gate change; plus a registered reviewer of the transcription
- calibration-V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author (ken): a registered reviewer (not the generator or the owner) reproduces the MP-G01 virtual geometry and records it
- calibration-V7-owner-authorization-for-a-private-calibration-candidate (ken): the registry owner authorizes the MP-G01 scene digests for one private calibration candidate
- calibration-canvas-records-active (ken): Ken posts the record adoption statement in final-prompt-acceptance-packet-v1.md: the re-derived MP-G01 records (dry light-grey concrete, comment 7858510008) and the proposed 2560x1440 MP-G01 and MP-G02 records
- mp-g01-prompt-accepted (ken): Ken records final approval of the frozen pair; the freeze candidate then carries that approval under its own digest
- accounts (ken): Ken provisions three distinct registered active accounts (generator, independent reviewer, owner) by the account procedure: python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>, then its SQL steps and confirmation queries
- provider-price (external-evidence): Ken confirms the model's price, custom-size support and tokens per image at 2560x1440 in his own OpenAI account; the gate reads provider-price-evidence-v1.json status and readiness S5-provider-price-confirmed; provider-confirmation-v1.json lists what is web-verified and what is still unconfirmed
- provider-project (ken): Ken completes the owner OpenAI dashboard checklist (provider-confirmation-v1.json owner_dashboard_checklist): dedicated project, hard cap, model allow-list, restricted key (P2)
- staging (ken): the hosted migrations are applied with generation mode disabled, by Lovable, under Ken's approval of that exact operation (P8)
- live-provider-change (ken): a reviewed commit enables real dispatch for the worker only, under Ken's written authorization (P9)
- owner-authorization (ken): Ken authorizes the calibration plan by its plan_sha256 for seven days or less: the hosted mp_generation_authorize record and its mirror, the batch-log authorize event recorded with his owner account id, valid_from and valid_until

Official logo files: received (raster); a white version with transparency or vector is preferred; placement post-generation only; not implemented.

Package digest `9aafe5f9d451`.

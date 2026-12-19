"""Final staging and first-image authorization checklist for INFINITI MarketPASS (issue #239), generated, never hand-written.

Reads the MP-G01 calibration runbook, the generation readiness report, the commissioning dry run, the freeze candidate, the
calibration plan the batch controller builds and the QX60 V5 gate trial, and separates three blocker lists: (a) the first private
calibration image, (b) the full catalog, (c) production launch. Each blocker names its owner, what clears it and its status. The
first-image commissioning procedure is listed step by step with who acts, in what order, and the verification after each step.
Nothing here authorizes, dispatches, migrates, deploys or activates anything.
"""
import sys

from common import MEDIA, OUT, digest, load, rel, sha_file, write

import calibration_prompt as CP  # noqa: E402
import commissioning_dry_run as D  # noqa: E402
import evidence_intake as EI  # noqa: E402
import pilot_batch_controller as PBC  # noqa: E402

SCHEMA = "mp-infiniti-first-image-authorization-checklist-v1"
JSON_OUT = OUT / "first-image-authorization-checklist-v1.json"
MD_OUT = OUT / "first-image-authorization-checklist-v1.md"
RUNBOOK = MEDIA / "out" / "mp-g01-calibration-runbook-v1.json"
READINESS = MEDIA / "out" / "generation-readiness-report-v1.json"
PROVIDER = MEDIA / "provider-confirmation-v1.json"
ACCOUNT_PLAN = MEDIA / "account_registration_plan.py"
ACCOUNT_TEMPLATE = MEDIA / "account-registration-proposal-template-v1.json"
ACCOUNT_CMD = "python3 scripts/marketpass-media/account_registration_plan.py <copy of account-registration-proposal-template-v1.json>"
HISTORICAL_PROOF = ("the historical manifest byte proof (scripts/marketpass-media/test-clean-start-historical-pin.mjs) runs only where the "
                    "private manifest is mounted; CI without it cannot prove the bytes")
DRY = "python3 scripts/marketpass-media/commissioning_dry_run.py --step 1"
RUNNER = "node services/marketpass-generation-providers/pilot-plate-runner.mjs"
PLAN = "<private dir>/mp-g01-calibration-plan.json"
LOG = "<private dir>/mp-g01-calibration.log.jsonl"
OPEN = "open"
HISTORICAL = ("Ken merges private PR #1 or tags 587fc9b9 on KenCarbiz/marketpass-artwork himself (this session's proxy refused tag and ref "
              "writes with 403); the 210 records' bytes then sit on a pinned ref")
CLEARS = {
    "calibration-V5-oem-dimensions-from-pinned-evidence": "Ken's decision: supply one OEM document that prints all seven dimensions and allow its bytes "
                                                          "to be committed, or authorize a reviewed V5 gate change; plus a registered reviewer of the transcription",
    "calibration-V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author": "a registered reviewer (not the generator or the owner) "
                                                                                          "reproduces the MP-G01 virtual geometry and records it",
    "calibration-V7-owner-authorization-for-a-private-calibration-candidate": "the registry owner authorizes the MP-G01 scene digests for one private "
                                                                             "calibration candidate",
    "calibration-canvas-records-active": "Ken posts the record adoption statement in final-prompt-acceptance-packet-v1.md: the re-derived MP-G01 "
                                         "records (dry light-grey concrete, comment 7858510008) and the proposed 2560x1440 MP-G01 and MP-G02 records",
    "mp-g01-prompt-accepted": "Ken records final approval of the frozen pair; the freeze candidate then carries that approval under its own digest",
    "accounts": "Ken provisions three distinct registered active accounts (generator, independent reviewer, owner) by the account procedure: "
                f"{ACCOUNT_CMD}, then its SQL steps and confirmation queries",
    "provider-price": "Ken confirms the model's price, custom-size support and tokens per image at 2560x1440 in his own OpenAI account; the gate "
                      "reads provider-price-evidence-v1.json status and readiness S5-provider-price-confirmed; provider-confirmation-v1.json lists what is "
                      "web-verified and what is still unconfirmed",
    "provider-project": "Ken completes the owner OpenAI dashboard checklist (provider-confirmation-v1.json owner_dashboard_checklist): dedicated "
                        "project, hard cap, model allow-list, restricted key (P2)",
    "staging": "the hosted migrations are applied with generation mode disabled, by Lovable, under Ken's approval of that exact operation (P8)",
    "live-provider-change": "a reviewed commit enables real dispatch for the worker only, under Ken's written authorization (P9)",
    "owner-authorization": "Ken authorizes the calibration plan by its plan_sha256 for seven days or less: the hosted mp_generation_authorize record "
                           "and its mirror, the batch-log authorize event recorded with his owner account id, valid_from and valid_until",
    "C12-historical-bytes-on-a-pinned-ref": HISTORICAL,
}
PRICE_EVIDENCE = MEDIA / "provider-price-evidence-v1.json"
AUTHORIZATION_MIRROR = ("the hosted mp_generation_authorize record stays authoritative at staging; the batch-log authorize event (owner account id, "
                        "plan_sha256, valid_from, valid_until, at most seven days) mirrors it, and the staging step verifies that both agree before any send")
SEND_ENV = "ALX_SHARP_MODULE=<sharp module path> OPENAI_API_KEY=<from the runner's secret store> OPENAI_PROJECT_ID=<the dedicated project>"
PRODUCTION_SOURCE = "owner policy list (CLAUDE.md production rules and the #239 decisions), not derived from the runbook, readiness report or dry run"
POSTING_ORDER = ["Ken posts record adoption", "a reviewed commit re-points the active records (if needed); the freeze digest does not change",
                 "Ken posts final prompt approval naming the current freeze digest", "the approval is recorded and the calibration plan rebuilt",
                 "V7 and the remaining gates", "Ken authorizes the rebuilt plan last",
                 "regenerate and re-post any statement whose digests change before it is posted"]
STATUS_OVERRIDE = {"official-logo-file": "received (raster); a white version with transparency or vector is preferred"}
EMERGENCY_STOP = ("an emergency stop is the revocation path: a narrower or later authorization does not revoke an earlier one still in force; "
                  "the commissioning package lists the stop, resume and rollback commands")
PRODUCTION = [
    ("production-deployment", "ken", "Ken approves each production deployment or publication of the MarketPASS surfaces, per operation"),
    ("destination-activation", "ken", "Ken activates each destination per rooftop after independent approval of its outputs"),
    ("official-logo-file", "ken", "official INFINITI logo files received privately and pinned by sha256 (primary black PNG with alpha "
                                  "9f4b7fb0..., horizontal white-on-black JPG 58dd3757..., palette a93b77cc...); a white version with transparency or "
                                  "vector is preferred; placement after generation (D8 option 1) is not implemented, so the sign zones stay blank"),
    ("production-records-adoption", "ken", "Ken adopts production background masters for every layout after the calibration candidate is accepted"),
]


def _row(i, owner, clears, now, step=None):
    return {"id": i, "owner": owner, "what_clears_it": clears, "now": now, "status": OPEN, **({"step": step} if step is not None else {})}


def sections(runbook, report):
    b = runbook["blockers"]
    first = [_row(x["id"], x["owner"], CLEARS.get(x["id"], x["description"]), x["blocking"]) for x in b["first_image"]]
    full = [_row(x["id"], x["owner"], CLEARS.get(x["id"], x["description"] if x["description"] != "readiness report requirement"
                                                  else f"{x['id']} is satisfied in the generation readiness report from its own evidence"),
                 x["blocking"], x["step"]) for x in b["full_catalog_additional"]]
    seen = {x["id"] for x in first + full}
    prod = [dict(_row(i, o, c, "not authorized"), source=PRODUCTION_SOURCE, status=STATUS_OVERRIDE.get(i, OPEN)) for i, o, c in PRODUCTION if i not in seen]
    return {"a_first_private_calibration_image": first, "b_full_catalog": full, "c_production_launch": prod}


def procedure(plan_sha256, freeze):
    def step(_, who, action, verify, command=None):
        return {"order": 0, "who": who, "action": action, "verification": verify, **({"command": command} if command else {})}
    steps = [
        step(0, "Ken", "post the record adoption statement from final-prompt-acceptance-packet-v1.md (re-derived MP-G01 records on the dry "
                       "concrete apron and the proposed 2560x1440 MP-G01 and MP-G02 records)",
             "the comment names exactly the record digests in the current packet; if any digest changed, the packet is regenerated and the new "
             "statement posted instead", None),
        step(0, "Claude, by reviewed commit", "re-point the active MP-G01 calibration records to the adopted ones (only if the adoption is "
                                              "recorded); nothing is re-pointed before that",
             "the freeze candidate digest is unchanged by the re-pointing (adoption-invariant); the dry run reports calibration-canvas-records-active "
             "met", DRY),
        step(0, "Ken", "record final approval of the frozen MP-G01/MP-G02 prompt pair in a new owner comment on #239, naming the digests "
                       f"{freeze['prompts']['MP-G01']['prompt_sha256'][:12]} (MP-G01 dusk) and {freeze['prompts']['MP-G02']['prompt_sha256'][:12]} (MP-G02 daylight); "
                       "the in-principle acceptance (comment 7871693720) does not count",
             "the comment names the CURRENT freeze candidate digest "
             f"{freeze['freeze_candidate_sha256'][:12]} (after adoption it is unchanged); a statement naming any other freeze digest is refused",
             None),
        step(0, "Claude, by reviewed commit", "record the final approval and rebuild the calibration plan",
             "record_final_approval accepts it only when the approved freeze digest and the one named in the quote equal the candidate's own; "
             "the dry run reports mp-g01-prompt-accepted met; the prompt digests are unchanged; the plan digest changes and is rebuilt",
             "python3 scripts/marketpass-media/infiniti_artwork/calibration_prompt.py --final-approval-comment <owner comment id> --final-approval-quote "
             "<text> --approved-freeze-sha256 <freeze digest the comment names>"),
        step(0, "Ken, then the reviewer", "decide the V5 path (one OEM document with all seven dimensions committed, or a reviewed gate change); the "
                                          "reviewer checks the transcription", "virtual-layout-calibration reports V5 met for MP-G01", DRY),
        step(0, "Ken", "provision the generator, independent reviewer and owner accounts by the account procedure (account_registration_plan.py on a "
                       "filled copy of the proposal template; its steps and confirmation queries)", "the plan reports ok and ready_to_run; the dry run "
                       "reports accounts met", ACCOUNT_CMD),
        step(0, "reviewer", "reproduce the MP-G01 virtual geometry", "V6 met for MP-G01", DRY),
        step(0, "Ken", "authorize the MP-G01 scene digests for one private calibration candidate (V7)", "V7 met for MP-G01", DRY),
        step(0, "Ken", "work through the owner OpenAI dashboard checklist in provider-confirmation-v1.json and record the confirmation on #239",
             "the gate reads provider-price-evidence-v1.json (status no longer 'web-retrieved, owner confirmation required') and readiness "
             "S5-provider-price-confirmed satisfied; provider-project needs provider-model-not-ready cleared in pilot-evidence-state-v1.json; "
             "the dry run reports provider-price and provider-project met", DRY),
        step(0, "Ken, through Lovable", "approve the exact hosted-migration operation with generation mode disabled (P8)",
             "staging-not-activated cleared in pilot-evidence-state-v1.json; the dry run reports staging met; at staging the hosted mp_generation_authorize "
             "record and the batch-log authorize event must agree on owner, plan_sha256 and window", DRY),
        step(0, "Claude, under Ken's written authorization", "reviewed commit enabling real dispatch for the worker only (P9)",
             "the dry run reports live-provider-change met; every other step still refuses", DRY),
        step(0, "operator", "build the calibration plan from the committed inputs", "the printed plan_sha256 equals the one Ken authorizes "
                                                                                       f"(today {plan_sha256[:12]}; it changes when the freeze candidate records final approval)",
             f"python3 scripts/marketpass-media/pilot_batch_controller.py --oem infiniti --build-calibration {PLAN}"),
        step(0, "Ken", "authorize the calibration plan for seven days or less in mp_generation_authorize and mirror it in the batch log under his "
                        "registered owner account id",
             f"the dry run with --log {LOG} reports owner-authorization met; {RUNNER} next returns send, item {PBC.calibration_item_id('infiniti')}, "
             "canary true, which needs all six real-provider conditions, the controller reading the authorization from the verified log",
             f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type authorize --actor <owner account id> --valid-from <ISO-8601 with offset> "
             "--valid-until <ISO-8601 with offset, at most seven days later>"),
        step(0, "operator", "send the single calibration attempt (environment variable names only; values come from the secret store)",
             "accepted attempt in the log; output exactly 2560x1440; provenance calibration-only, destination calibration-private, never delivered; "
             "its digests appended to <private dir>/calibration-original-exclusions.json, mandatory wherever calibration outputs exist (the "
             "runner refuses a send and registration_refusal refuses everything while any output is missing from it; "
             "$MARKETPASS_CALIBRATION_DIR); digest differs from every historical digest",
             f"{SEND_ENV} {RUNNER} send --oem infiniti --plan {PLAN} --log {LOG} --out <private dir> --historical-manifest <private historical manifest path (or MARKETPASS_ORIGINALS_MANIFEST)>"),
        step(0, "Ken", "reconcile the day's provider cost against the ledger", "no findings; billed cents within one cent per attempt",
             f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type reconciled --actor <owner account id> --day <YYYY-MM-DD> --findings '[]'"),
        step(0, "reviewer", "inspect and certify the exact image digest (geometry, horizon at 55.8 percent, roofline, shadow, ground plane, photorealism)",
             "certified record for the accepted image by a reviewer who is not the generator or owner",
             f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type certified --actor <reviewer account id> --item {PBC.calibration_item_id('infiniti')} --image <webp_sha256>"),
        step(0, "Ken", "accept or reject the certified calibration image", "approved digest equals the latest accepted attempt; it stays calibration-only",
             f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type approved --actor <owner account id> --item {PBC.calibration_item_id('infiniti')} --image <webp_sha256>"),
    ]
    return [dict(x, order=i) for i, x in enumerate(steps, 1)]


def build():
    runbook, report = load(RUNBOOK), load(READINESS)
    dry = D.evaluate()
    queue = load(EI.QUEUE_OUT)
    freeze = load(CP.FREEZE_OUT)
    plan = PBC.calibration_plan("infiniti", *PBC.committed_calibration_inputs())
    provider = load(PROVIDER)
    secs = sections(runbook, report)
    step1 = {p["id"]: p for p in dry["steps"][0]["preconditions"]}
    body = {
        "schema": SCHEMA, "issue": 239,
        "inputs": {"runbook": {"file": rel(RUNBOOK), "sha256": sha_file(RUNBOOK)}, "readiness": {"file": rel(READINESS), "report_sha256": report["report_sha256"]},
                   "price_evidence": {"file": rel(PRICE_EVIDENCE), "sha256": sha_file(PRICE_EVIDENCE), "status": load(PRICE_EVIDENCE).get("status")},
                   "dry_run_sha256": digest(dry), "freeze_candidate_sha256": freeze["freeze_candidate_sha256"], "review_queue_sha256": queue["queue_sha256"]},
        "sections": secs,
        "counts": {k: len(v) for k, v in secs.items()},
        "first_image_met_in_this_build": sorted(i for i, p in step1.items() if p["met"]),
        "calibration_plan": {"plan_sha256": plan["plan_sha256"], "item": plan["items"][0]["id"], "attempts_allowed": plan["items"][0]["attempts_allowed"],
                             "worst_case_cents": plan["worst_case_cents"], "dispatch_authorized": plan["dispatch_authorized"],
                             "real_provider_conditions": list(PBC.REAL_PROVIDER_CONDITIONS),
                             "real_provider_refusals_today": PBC.real_provider_refusals(PBC.real_provider_evidence(), plan["plan_sha256"])},
        "qx60_v5_gate_trial": queue["qx60_v5_gate_trial"],
        "first_image_procedure": procedure(plan["plan_sha256"], freeze),
        "posting_order": POSTING_ORDER,
        "owner_authorization_mirror": AUTHORIZATION_MIRROR,
        "emergency_stop_revocation": EMERGENCY_STOP,
        "historical_provenance": {"id": "C12-historical-bytes-on-a-pinned-ref", "tier": "b_full_catalog", "owner": "ken", "what_clears_it": HISTORICAL,
                                  "byte_proof": HISTORICAL_PROOF},
        "owner_references": {
            "openai_dashboard_checklist": {"file": rel(PROVIDER), "sha256": sha_file(PROVIDER), "key": "owner_dashboard_checklist",
                                           "items": len(provider["owner_dashboard_checklist"]), "status": provider["status"],
                                           "still_unconfirmed": len(provider["still_unconfirmed"])},
            "account_procedure": {"file": rel(ACCOUNT_PLAN), "sha256": sha_file(ACCOUNT_PLAN), "template": rel(ACCOUNT_TEMPLATE), "command": ACCOUNT_CMD,
                                  "standing": "dry run: it renders the steps and confirmation queries and creates nothing"}},
        "dispatched": False, "authorized": False,
        "standing": "checklist only, generated from committed outputs; nothing is authorized, dispatched, migrated, deployed or activated",
    }
    body["checklist_sha256"] = digest(body)
    return body


def markdown(b):
    out = ["# INFINITI MarketPASS: first-image authorization checklist", "",
           "Generated from the runbook, the readiness report and the commissioning dry run. Nothing here authorizes, dispatches, migrates, deploys or activates.", "",
           f"Calibration plan `{b['calibration_plan']['plan_sha256'][:12]}`: {b['calibration_plan']['item']}, {b['calibration_plan']['attempts_allowed']} attempts, "
           f"worst case {b['calibration_plan']['worst_case_cents']} cents; real provider refused today on "
           f"{len(b['calibration_plan']['real_provider_refusals_today'])} of {len(b['calibration_plan']['real_provider_conditions'])} conditions.", ""]
    titles = {"a_first_private_calibration_image": "(a) First private calibration image", "b_full_catalog": "(b) Full catalog (in addition)",
              "c_production_launch": "(c) Production launch (in addition; owner policy list, not derived)"}
    for k, title in titles.items():
        out += [f"## {title}: {len(b['sections'][k])} open", "", "| Blocker | Owner | Dry-run step | What clears it | Status |", "|---|---|---|---|---|"]
        out += [f"| {r['id']} | {r['owner']} | {r.get('step') or '-'} | {r['what_clears_it']} | {r['status']} |" for r in b["sections"][k]]
        out.append("")
    t = b["qx60_v5_gate_trial"]["trial_from_brochure_pin"]
    out += ["## QX60 V5 gate trial (unchanged gate, temporary intake)", "", f"Passes: {t['passes']}.", ""] + [f"- {r}" for r in t["reasons"]] + [""]
    out += ["## First-image commissioning procedure", ""]
    for s in b["first_image_procedure"]:
        out.append(f"{s['order']}. **{s['who']}**: {s['action']}. Verify: {s['verification']}." + (f" `{s['command']}`" if "command" in s else ""))
    o = b["owner_references"]
    out += ["", "## Owner references (not repeated here)", "",
            f"- OpenAI dashboard checklist: `{o['openai_dashboard_checklist']['file']}` ({o['openai_dashboard_checklist']['key']}, "
            f"{o['openai_dashboard_checklist']['items']} items; {o['openai_dashboard_checklist']['status']}; "
            f"{o['openai_dashboard_checklist']['still_unconfirmed']} facts still unconfirmed).",
            f"- Account procedure: `{o['account_procedure']['command']}` ({o['account_procedure']['standing']}).", "",
            f"Owner authorization: {b['owner_authorization_mirror']}.", "",
            f"Historical provenance (tier (b), full catalog, owner Ken): {b['historical_provenance']['what_clears_it']}. "
            f"Note: {b['historical_provenance']['byte_proof']}.", "",
            f"Checklist digest `{b['checklist_sha256'][:12]}`.", ""]
    return "\n".join(out)


def main(argv=None):
    b = build()
    write(JSON_OUT, b)
    write(MD_OUT, markdown(b))
    print(f"first-image checklist {b['checklist_sha256'][:12]}: " + ", ".join(f"{k} {v}" for k, v in b["counts"].items()))
    return 0


if __name__ == "__main__":
    sys.exit(main())

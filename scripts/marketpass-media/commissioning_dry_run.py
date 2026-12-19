"""Commissioning dry run: evaluates every precondition of every commissioning step and refuses.

Steps (PILOT-FIRST-GENERATION-RUNBOOK.md section 7): the first private INFINITI background calibration candidate (MP-G01),
independent photographic inspection, provider cost reconciliation, owner acceptance, the remaining background masters,
the first verified INFINITI vehicle and the full catalog in controlled batches. Each precondition is read from committed
evidence, the readiness report, the ledger, the calculator or the provider profile source; none is assumed. The dry run
never dispatches, never opens a network connection and never writes outside its --out file: it prints the command each
step would run and refuses, even when every precondition is met. Exit status is 3 (refused) in every case.
"""
import argparse
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE / "photographic"))
import identity as ID  # noqa: E402
sys.path.insert(0, str(HERE))
import account_requirements as AR  # noqa: E402
import calibration_canvas_authority as CA  # noqa: E402
import mp_g01_calibration_runbook as RB  # noqa: E402
import pilot_batch_controller as PBC  # noqa: E402

REFUSED = 3
RUNNER = "node services/marketpass-generation-providers/pilot-plate-runner.mjs"
CALIBRATION_LAYOUT = "MP-G01"
SPEND_CEILING_CENTS = 6000
# Who supplies what each unmet calibration gate requirement needs.
GATE_OWNER = {"V5": "external-evidence", "V6": "ken", "V7": "ken"}


def _json(p):
    return json.loads(Path(p).read_text())


ZERO = "0" * 64


def _canonical(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def parse_log(text):
    """Entries of a pilot-plate-runner batch log, with the runner's hash chain re-verified (parseLog in pilot-plate-runner.mjs).
    Raises ValueError on any break; a broken log satisfies nothing."""
    import hashlib
    entries, prev = [], ZERO
    for i, line in enumerate([x for x in text.split("\n") if x != ""], 1):
        try:
            e = json.loads(line)
        except ValueError:
            raise ValueError(f"log broken at seq {i}: not JSON")
        if not isinstance(e, dict) or sorted(e) != ["actor", "at", "event", "prev_sha256", "seq", "sha256"] or e["seq"] != i or e["prev_sha256"] != prev \
                or not isinstance(e.get("event"), dict) or not isinstance(e["event"].get("type"), str):
            raise ValueError(f"log broken at seq {i}: malformed or out of order")
        body = {k: e[k] for k in ("seq", "at", "actor", "event", "prev_sha256")}
        if hashlib.sha256(_canonical(body).encode("ascii")).hexdigest() != e["sha256"]:
            raise ValueError(f"log broken at seq {i}: entry was edited")
        prev = e["sha256"]
        entries.append(e)
    return entries


def calibration_progress(entries):
    """What the calibration batch log records for its latest accepted image: stored, certified, reconciled, approved."""
    out = {"stored": False, "certified": False, "reconciled": False, "approved": False, "image": None, "item": None}
    if not entries:
        return out
    acc = [e for e in entries if e["event"]["type"] == "attempt" and e["event"].get("outcome") == "accepted" and e["event"].get("image")]
    if not acc:
        return out
    last = acc[-1]
    ev, img = last["event"], last["event"]["image"]
    out.update(stored=True, image=img, item=ev.get("item"))
    later = [e for e in entries if e["seq"] > last["seq"]]
    cert = [e for e in later if e["event"]["type"] == "certified" and e["event"].get("item") == ev.get("item") and e["event"].get("image") == img]
    out["certified"] = bool(cert)
    out["reconciled"] = any(e["event"]["type"] == "reconciled" and e["event"].get("day") == ev.get("day") and e["event"].get("findings") == [] for e in later)
    out["approved"] = bool(cert) and any(e["event"]["type"] == "approved" and e["event"].get("item") == ev.get("item") and e["event"].get("image") == img
                                         and e["seq"] > cert[0]["seq"] and e["actor"] != cert[0]["actor"] for e in later)
    return out


def load_log(path):
    if not path:
        return {"path": None, "entries": [], "error": "no calibration batch log given (--log)"}
    p = Path(path)
    if not p.is_file():
        return {"path": str(p), "entries": [], "error": "calibration batch log not found"}
    try:
        return {"path": str(p), "entries": parse_log(p.read_text()), "error": None}
    except ValueError as e:
        return {"path": str(p), "entries": [], "error": str(e)}


def calibration_runner_scope(inputs=None, probe=None):
    """Computed: the batch controller builds and admits exactly the pinned calibration item (canary first, nothing else may join),
    and the operator runner, probed by behaviour, recognises the calibration plan and verifies it through the controller."""
    try:
        inputs = inputs if inputs is not None else PBC.committed_calibration_inputs()
        plan = PBC.calibration_plan("infiniti", *inputs)
    except (ValueError, KeyError, TypeError, OSError):
        return False
    auth = [{"type": "authorize", "actor": "owner", "plan_sha256": plan["plan_sha256"]}]
    step = PBC.next_step(plan, auth, "infiniti")
    mixed = dict(plan, items=plan["items"] + [dict(plan["items"][0], id="plate-infiniti-straight-on")])
    return PBC.calibration_plan_problems(plan, "infiniti", inputs) == [] and (step.get("action"), step.get("item"), step.get("canary")) == \
        ("send", PBC.calibration_item_id("infiniti"), True) and PBC.next_step(mixed, auth, "infiniti")["action"] == "stop" \
        and (probe or PBC.runner_probe)(plan) is True


def owner_authorization(log, roles, accounts, now=None):
    """The owner authorization the calibration batch log records for the committed calibration plan, if it is in force now, by the
    registered owner, for that exact plan and at most seven days long; otherwise None. A broken chain records nothing."""
    try:
        plan = PBC.calibration_plan("infiniti", *PBC.committed_calibration_inputs())
    except (ValueError, KeyError, TypeError, OSError):
        return None
    from datetime import datetime, timezone
    return PBC.log_authorization(log.get("entries"), plan["plan_sha256"], PBC.registered_owner({"roles": roles, "accounts": accounts}),
                                 now or datetime.now(timezone.utc))


def load_state(log_path=None):
    """Everything the dry run reads, from committed files and the calibration batch log. Tests replace parts of it to prove
    no precondition is a constant."""
    prov = (REPO / "services" / "marketpass-generation-providers" / "openai-image-provider.mjs").read_text()
    adapter = (REPO / "services" / "marketpass-media-storage" / "generation-provider-adapter.mjs").read_text()
    pilot = _json(HERE / "out" / "pilot-generation-manifest-v1.json")
    model = pilot["price_estimate"]["model"]
    calibration = _json(HERE / "out" / "virtual-layout-calibration-v1.json")
    authority, stale = CA.load_verified()
    authority = authority if authority is not None and not stale else {}
    selection = ((authority.get("authorities") or {}).get("records") or {}).get("owner_canvas_selection")
    log, accounts, roles = load_log(log_path), sorted(ID.load_accounts()), ID.load_roles()
    return {
        "readiness": _json(HERE / "out" / "generation-readiness-report-v1.json"),
        "ledger": _json(HERE / "photographic" / "out" / "six-layout-authority-v1.json"),
        "calibration": calibration,
        "regeneration": _json(HERE / "out" / "infiniti-regeneration-requirement-v1.json"),
        "evidence_state": _json(HERE / "pilot-evidence-state-v1.json"),
        "plate_pilot": _json(HERE / "out" / "plate-pilot-v1.json"),
        "price_evidence": _json(HERE / "provider-price-evidence-v1.json"),
        "emblems": _json(HERE / "photographic" / "oem-emblem-registry-v1.json"),
        "accounts": accounts, "roles": roles,
        "reviewers": (_json(HERE / "photographic" / "reviewer-registry-v1.json").get("accounts") or []),
        "real_dispatch_enabled": bool(re.search(r"export const REAL_DISPATCH_ENABLED = true;", prov)) and bool(re.search(r"export const REAL_DISPATCH_ENABLED = true;", adapter)),
        "provider_model": model, "provider_model_dated": bool(re.search(r"-\d{4}-\d{2}-\d{2}$", model)),
        "calibration_runner_scope": calibration_runner_scope(),
        "logs": {"calibration": log}, "owner_spend_authorization": owner_authorization(log, roles, accounts),
        "account_check": AR.validate(scope="first_image"), "account_check_full": AR.validate(scope="full_catalog"),
        "calibration_plan": RB.load_plan(), "mp_g01_prompt_accepted": PBC.prompt_final_approval(_json(PBC.FREEZE_FILE)),
        "calibration_canvas_selection": selection, "calibration_canvas_choice": selection["profile"] if CA.selection_valid(selection) else None,
        "calibration_canvas_engineering": bool((authority.get("engineering") or {}).get("complete")), "calibration_canvas_contract_problems": stale,
        "calibration_records_profile": sorted({r["canvas"]["profile"] for r in calibration["layouts"][CALIBRATION_LAYOUT]["records"]}),
    }


def _req(readiness, scope, rid):
    reqs = readiness["full_catalog"]["requirements"] if scope is None else readiness["layouts"][scope]["first_background_generation"]["requirements"]
    r = next((x for x in reqs if x["id"] == rid), None)
    return (r is not None and r["status"] == "satisfied"), (r or {}).get("blocking") or ("requirement not present" if r is None else None)


def _cleared(state, hold):
    return any(c.get("hold") == hold and c.get("item") == "*" and re.fullmatch(r"[0-9a-f]{64}", str(c.get("evidence_sha256", ""))) for c in state["evidence_state"].get("cleared", []))


def canvas_ok(plan, model, choice):
    """The calibration canvas is one the selected model accepts exactly: the pinned virtual canvas, or the owner's choice."""
    c = plan["canvas"]
    by = c["compatible_native_profiles_by_model"].get(model)
    if by is None:
        return False
    return (c["virtual_calibration_profile"] in by) or (choice in by)


def pre(pid, description, owner, met, evidence):
    return {"id": pid, "description": description, "owner": owner, "met": bool(met), "evidence": evidence}


def shared_preconditions(s, layout=None):
    rd = s["readiness"]
    acc_ok, acc_why = _req(rd, layout, "S2-reviewer-generator-owner-accounts-provisioned")
    acc = s["account_check"] if layout is not None else s["account_check_full"]
    acc_ok = acc_ok and acc["satisfied"]
    acc_why = "; ".join(AR.unmet(acc)) or acc_why
    hist_ok, hist_why = _req(rd, layout, "S1-historical-fingerprint-coverage-complete")
    price_ok, price_why = _req(rd, layout, "S5-provider-price-confirmed")
    auth_ok, auth_why = _req(rd, layout, "S4-owner-spend-authorization")
    gate_ok, _ = _req(rd, layout, "S3-worker-lineage-gate-required")
    return [
        pre("accounts", "generator, independent reviewer and owner are three distinct registered active accounts (immutable ids) meeting account-requirements-v1.json, "
            "confirmed on the server", "ken", acc_ok, acc_why),
        pre("historical-fingerprints", "every one of the 716 pinned historical digests has a fingerprint from stored bytes (fail closed)", "external-evidence", hist_ok, hist_why),
        pre("provider-price", "OpenAI confirms the model's price, custom-size support and tokens per image at the native canvas",
            "external-evidence", price_ok and s["price_evidence"].get("status") != "web-retrieved, owner confirmation required",
            price_why or "price evidence is " + s["price_evidence"].get("status", "missing")),
        pre("provider-model-dated", "a dated model snapshot is pinned so the model cannot change under an approved plan (gpt-image-2.6 has no dated "
            "snapshot; only gpt-image-2.5-*-2026-09-08 can be pinned by date)", "ken", s["provider_model_dated"],
            s["provider_model"] + (" is dated, but its price and tokens per image at the native canvas are unconfirmed" if s["provider_model_dated"] else " is not dated")),
        pre("provider-project", "dedicated OpenAI project with a spending limit at or below $60 and project-scoped keys (P2)", "ken",
            _cleared(s, "provider-model-not-ready"), "provider-model-not-ready is not cleared in pilot-evidence-state-v1.json"),
        pre("staging", "hosted migrations applied with generation mode disabled, under their own authorization (P8)", "ken",
            _cleared(s, "staging-not-activated"), "staging-not-activated is not cleared in pilot-evidence-state-v1.json"),
        pre("live-provider-change", "a reviewed commit enables real dispatch for the worker only (P9)", "ken", s["real_dispatch_enabled"],
            "REAL_DISPATCH_ENABLED is false in the provider profile and the adapter"),
        pre("owner-authorization", "an owner authorization of seven days or less (mp_generation_authorize, mirrored by the batch-log authorize event "
            "read from the verified --log) covering this exact plan and its worst case, in force now", "ken",
            auth_ok and bool(s["owner_spend_authorization"]), auth_why or "no owner authorization in force in the batch log"),
        pre("lineage-gate", "the worker refuses construction without the transitive historical lineage gate", "claude", gate_ok, None),
    ]


def steps(s):
    rd, cal, reg = s["readiness"], s["calibration"], s["regeneration"]
    gate = cal["layouts"][CALIBRATION_LAYOUT]["calibration_render_eligible"]
    cp = s["calibration_plan"]
    choice = s["calibration_canvas_choice"]
    calc = reg["calculator"]
    cost = calc["generation_attempts_and_projected_cost"]
    first_worst = cost["backgrounds"]["cents"]["max"] // max(1, cost["backgrounds"]["items"])
    log = s["logs"].get("calibration") or {"entries": [], "error": "no calibration batch log"}
    prog = calibration_progress(log["entries"])
    why = log.get("error")
    out = []
    out.append({"step": 1, "title": "First private INFINITI background calibration candidate (MP-G01, MarketPASS cinematic dusk)",
                "preconditions": [pre("calibration-gate", f"{CALIBRATION_LAYOUT} calibration_render_eligible (V0-V8)", "external-evidence",
                                      gate["calibration_render_eligible"], gate["unmet"])]
                + [pre("calibration-" + r["id"], f"{CALIBRATION_LAYOUT} calibration gate: {r['id']}", GATE_OWNER.get(r["id"].split("-")[0], "claude"), r["met"],
                       r.get("detail") or r["id"]) for r in gate["requirements"] if not r["met"]]
                + [pre("calibration-plan",
                                      "the calibration-only MP-G01 plan is prepared from the approved design with no specification change "
                                      "(mp_g01_calibration_runbook.py)", "claude", bool(cp) and cp.get("output_class") == "calibration-only"
                                      and cp["design"]["spec_changes"].startswith("none") and cp["items"] == 1, None),
                                  pre("calibration-canvas", "the calibration candidate's native canvas is one the pinned model accepts exactly: the owner-selected "
                                      f"calibration canvas ({choice or 'none recorded'}) or the canvas of the active virtual records "
                                      f"({cp['canvas']['virtual_calibration_profile']} {cp['canvas']['virtual_calibration_canvas']})", "ken",
                                      canvas_ok(cp, s["provider_model"], choice),
                                      f"{s['provider_model']} refuses {cp['canvas']['virtual_calibration_canvas']} "
                                      f"({', '.join(cp['canvas']['virtual_canvas_violations_by_model'].get(s['provider_model'], ['no compatibility record']))}); "
                                      f"the owner chooses one of {', '.join(cp['canvas']['compatible_native_profiles_by_model'].get(s['provider_model'], []))} "
                                      "and the virtual calibration is recomputed for it"),
                                  pre("calibration-canvas-owner-selection", "the owner selected the MP-G01 private calibration canvas (a scoped record: "
                                      "not V7, spend authorization, prompt acceptance, independent certification or a production transformation)", "ken",
                                      CA.selection_valid(s["calibration_canvas_selection"]),
                                      "no scoped owner canvas selection in a verified out/calibration-canvas-authority-v1.json"
                                      + (f" ({'; '.join(s['calibration_canvas_contract_problems'])})" if s.get("calibration_canvas_contract_problems") else "")),
                                  pre("calibration-canvas-engineering", "the proposed MP-G01 records on the selected canvas are recomputed from the authoritative "
                                      "scene: reprojection passes, normalized geometry equals the desktop records, owner targets met, destination isolation clean "
                                      "(calibration_canvas_authority.py)", "claude", s["calibration_canvas_engineering"],
                                      "the proposed calibration canvas records are missing or fail their engineering checks"),
                                  pre("calibration-canvas-records-active", "the active MP-G01 calibration records are on the owner-selected canvas, which needs the "
                                      "owner to adopt the proposed records; this checks the active records' canvas profile only, and V6 and V7 are separate gates "
                                      "evaluated on the active records' digests", "ken",
                                      choice is not None and s["calibration_records_profile"] == [choice],
                                      f"the active MP-G01 records are on {', '.join(s['calibration_records_profile'])}; the proposed {choice} records stay "
                                      "alongside them, inactive, until the owner adopts them"),
                                  pre("mp-g01-prompt-accepted", "the owner gives final approval of the frozen MP-G01 calibration prompt (pinned digest "
                                      f"{PBC.CALIBRATION_PROMPT_SHA256[:12]}...) built from the approved design", "ken",
                                      s["mp_g01_prompt_accepted"], "the freeze candidate is accepted in principle; the owner's final approval is not recorded"),
                                  pre("runner-scope", "the batch controller admits exactly the pinned private MP-G01 calibration item (calibration_plan) and the "
                                      "operator runner verifies the calibration plan through the controller before sending", "claude", s["calibration_runner_scope"],
                                      "the controller does not admit the pinned calibration plan or the runner does not verify calibration plans"),
                                  pre("worst-case-within-ceiling", f"one calibration candidate's worst case ({first_worst * 3} cents for three attempts) stays within the $60 pilot ceiling",
                                      "claude", first_worst * 3 <= SPEND_CEILING_CENTS, None)]
                + shared_preconditions(s, CALIBRATION_LAYOUT),
                "command": [f"python3 scripts/marketpass-media/commissioning_dry_run.py --step 1",
                            f"{RUNNER} record --oem infiniti --plan <calibration plan> --log <log> --type authorize --actor <owner account id> "
                            "--valid-from <ISO-8601 with offset> --valid-until <at most seven days later>",
                            f"{RUNNER} next --oem infiniti --plan <calibration plan> --log <log>",
                            f"{RUNNER} send --oem infiniti --plan <calibration plan> --log <log> --out <private dir> --historical-manifest <private manifest>"],
                "expected_checks": ["next returns send with canary true for the single calibration item",
                                    "the stored output is private, lossless WebP plus PNG, digest-verified on readback, marked calibration-only",
                                    "lineage records no historical ancestor at any depth; the fingerprint differs from every historical fingerprint",
                                    "billed cents come from the answer's usage and stay within the request ceiling"],
                "stop_conditions": ["any precondition unmet", "canary bills more than half its planning price", "uncertain outcome (wait for reconciliation)",
                                    "refused, moderated or failed QC after three attempts", "emergency stop", "quota or billing-limit error"]})
    out.append({"step": 2, "title": "Independent photographic inspection of the calibration candidate",
                "preconditions": [pre("candidate-stored", "a calibration-only candidate is stored privately with its digest in the batch log (accepted attempt)", "claude", prog["stored"], why or "no accepted attempt in the log"),
                                  pre("acceptance-protocol", "the real-render acceptance protocol and QC tolerances are committed", "claude",
                                      (HERE / "photographic" / "real-render-acceptance-protocol-v1.json").exists() and (HERE / "photographic" / "image-qc-tolerances-v1.json").exists(), None),
                                  pre("reviewer-grant", "the reviewer holds an active camera-calibration-certification grant and is not the generator or owner", "ken",
                                      _req(rd, CALIBRATION_LAYOUT, "S2-reviewer-generator-owner-accounts-provisioned")[0], "no registered reviewer")],
                "command": [f"{RUNNER} record --oem infiniti --plan <calibration plan> --log <log> --type certified --actor <reviewer account id> --item <item> --image <webp_sha256>"],
                "expected_checks": ["geometry, horizon, roofline, shadow, reflection and ground plane measured against the virtual scene within tolerance",
                                    "no historical artwork, dealer name or fabricated signage; the output stays calibration-only"],
                "stop_conditions": ["any tolerance missed (never lowered)", "reviewer is the generator or the owner", "reviewer grant lapses before the owner decision"]})
    out.append({"step": 3, "title": "Actual provider cost reconciliation",
                "preconditions": [pre("charged-day", "the candidate's UTC day has an accepted attempt in the log", "claude", prog["stored"], why or "no accepted attempt in the log"),
                                  pre("costs-reader", "read-only admin key for the OpenAI Costs API stored as a server secret (P2)", "ken",
                                      _cleared(s, "provider-model-not-ready"), "provider-model-not-ready is not cleared")],
                "command": ["read the day's buckets with createOpenAICostsReader({adminKey, projectId}) (openai-costs.mjs, read-only; no CLI) and compare them with "
                            "reconcileDaily(ledger, buckets) from openai-image-provider.mjs",
                            f"{RUNNER} record --oem infiniti --plan <calibration plan> --log <log> --type reconciled --actor <owner account id> --day <YYYY-MM-DD> --findings '[]'"],
                "expected_checks": ["provider daily cents equal the ledger's cents for the day within one cent per attempt", "no provider charge without a ledger entry"],
                "stop_conditions": ["any reconciliation finding", "a duplicate day", "an uncertain attempt left unsettled"]})
    out.append({"step": 4, "title": "Owner acceptance of the calibration candidate",
                "preconditions": [pre("certified", "the independent reviewer certified the exact image digest after its accepted attempt", "ken", prog["certified"], why or "no certified record for the accepted image"),
                                  pre("reconciled", "the attempt's day is reconciled with no findings", "ken", prog["reconciled"], why or "no clean reconciled record for the attempt's day"),
                                  pre("owner-account", "the owner is a registered account distinct from generator and reviewer", "ken",
                                      _req(rd, CALIBRATION_LAYOUT, "S2-reviewer-generator-owner-accounts-provisioned")[0], "no registered owner account")],
                "command": [f"{RUNNER} record --oem infiniti --plan <calibration plan> --log <log> --type approved --actor <owner account id> --item <item> --image <webp_sha256>"],
                "expected_checks": ["the approved digest equals the latest accepted attempt", "the approval stays calibration-only and never counts toward coverage"],
                "stop_conditions": ["owner rejects", "digest differs from the certified image"]})
    remaining = [L["id"] for L in s["ledger"]["layouts"] if L["id"] != CALIBRATION_LAYOUT]
    out.append({"step": 5, "title": "Remaining background masters (MP-G02, RI-G01, RI-G02, CR-G01, CR-G02, and production MP-G01)",
                "preconditions": [pre(f"{lid}-first-background-permitted", f"{lid} first background generation permitted by the readiness report", "external-evidence",
                                      rd["layouts"][lid]["first_background_generation"]["permitted"], rd["layouts"][lid]["first_background_generation"]["blocked_by"])
                                  for lid in [CALIBRATION_LAYOUT] + remaining]
                + [pre("customer-room-sql-profiles", "cr-g01-dusk and cr-g02-daylight accepted in SQL (C9, ChatGPT)", "chatgpt", *_req(rd, None, "C9-customer-room-per-layout-camera-profile-in-sql")),
                   pre("calibration-accepted", "the MP-G01 calibration candidate is owner-accepted after certification by another actor (step 4)", "ken", prog["approved"], why or "no approved record")],
                "command": ["python3 scripts/marketpass-media/plate_pilot.py",
                            f"{RUNNER} next --oem infiniti --plan <admitted plate plan> --log <log>",
                            f"{RUNNER} send --oem infiniti --plan <admitted plate plan> --log <log> --out <private dir> --references <registry>"],
                "expected_checks": [f"{calc['primary_background_masters']['native_background_compositions']} native background compositions, each composed natively (no crop or rescale)",
                                    "one batch per layout; each image certified, reconciled and owner-approved before the next"],
                "stop_conditions": ["the batch's worst case exceeds its authorization", "any step-1 stop condition"]})
    reg_cfg = reg["verified_configurations"]
    out.append({"step": 6, "title": "First verified INFINITI vehicle",
                "preconditions": [pre("verified-configuration", "a VIN with an OEM window sticker or build record, an independently reviewed transcription and a pinned model catalog", "external-evidence",
                                      bool(reg_cfg), [p["holds"] for p in reg["pending_configurations"]]),
                                  pre("catalog-pinned", "the model's order guide catalog is pinned", "external-evidence", *_req(rd, None, "C3-model-catalogs-pinned")),
                                  pre("emblem-licence", "authorized INFINITI emblem and lettering artwork with licence", "external-evidence",
                                      bool(s["emblems"].get("entries") or s["emblems"].get("emblems")), "emblem registry empty"),
                                  pre("steering-authority", "OEM-scoped steering calibration authority adopted (C10) for the Sport profile", "chatgpt",
                                      *_req(rd, None, "C10-oem-scoped-steering-calibration-authority")),
                                  pre("approved-plate", "the background master under the vehicle is owner-approved (step 5)", "ken", False, "no approved master")]
                + shared_preconditions(s, None),
                "command": [f"{RUNNER} send --oem infiniti --plan <admitted vehicle plan> --log <log> --out <private dir> --references <registry> --plates <plates.json> --configurations <configurations.json>"],
                "expected_checks": ["the vehicle job binds the registered configuration digest, the approved plate and the matrix composition digest",
                                    "transparent layer, destination compositions and native renditions derive from the approved master only"],
                "stop_conditions": ["configuration or plate digest differs from the job lineage", "any step-1 stop condition"]})
    full_ok = rd["full_catalog"]["permitted"]
    out.append({"step": 7, "title": "Full verified catalog in controlled batches",
                "preconditions": [pre("full-catalog-permitted", "the readiness report permits the full catalog", "external-evidence", full_ok, rd["full_catalog"]["blocked_by"]),
                                  pre("verified-configurations", "every model revision in scope has verified configurations", "external-evidence",
                                      calc["scope"]["totals"]["verified_configurations"] > 0, calc["scope"]["totals"]),
                                  pre("batch-authorization", "each batch has its own owner authorization (seven days or less) covering its worst case", "ken", False,
                                      "no batch authorization; the projection is not authorized spend")],
                "command": ["python3 scripts/marketpass-media/infiniti_regeneration_manifest.py",
                            f"{RUNNER} next --oem infiniti --plan <batch plan> --log <batch log>"],
                "expected_checks": ["completed coverage is computed from independently approved generated outputs only", "historical artwork never counts"],
                "stop_conditions": ["a batch exceeds its authorization", "coverage refuses a claim", "any earlier stop condition"]})
    for st in out:
        st["unmet"] = [p["id"] for p in st["preconditions"] if not p["met"]]
        st["ready"] = not st["unmet"]
        st["dispatched"] = False
    return out


def separate_blockers(st, readiness):
    """First image (step 1, the MP-G01 private calibration candidate) apart from what the full catalog adds, each with its owner."""
    parts = any(p["id"].startswith("calibration-V") and not p["met"] for p in st[0]["preconditions"])
    first = [{"id": p["id"], "owner": p["owner"], "description": p["description"], "blocking": p["evidence"]} for p in st[0]["preconditions"]
             if not p["met"] and not (parts and p["id"] == "calibration-gate")]
    seen = {b["id"] for b in first}
    full = []
    for x in st[1:]:
        for p in x["preconditions"]:
            if not p["met"] and p["id"] not in seen:
                seen.add(p["id"])
                full.append({"id": p["id"], "owner": p["owner"], "step": x["step"], "description": p["description"], "blocking": p["evidence"]})
    for r in readiness["full_catalog"]["requirements"]:
        if r["status"] == "blocked" and r["id"] not in seen:
            seen.add(r["id"])
            full.append({"id": r["id"], "owner": r["owner"], "step": None, "description": "readiness report requirement", "blocking": r.get("blocking")})
    by = lambda xs: {o: sorted(b["id"] for b in xs if b["owner"] == o) for o in ("claude", "chatgpt", "external-evidence", "ken")}  # noqa: E731
    return {"first_image": first, "first_image_by_owner": by(first), "full_catalog_additional": full, "full_catalog_additional_by_owner": by(full),
            "rule": "the first image is the private MP-G01 calibration candidate; the full catalog needs every first-image blocker cleared and its own"}


def evaluate(state=None):
    s = state if state is not None else load_state()
    st = steps(s)
    return {"schema": "mp-commissioning-dry-run-v1", "steps": st, "blockers": separate_blockers(st, s["readiness"]), "dispatched": False, "refused": True,
            "standing": "dry run only: every step is refused here whatever its preconditions; nothing was sent, charged or written"}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--step", type=int, choices=range(1, 8))
    ap.add_argument("--out", help="write the full JSON report here")
    ap.add_argument("--log", help="the calibration batch log (pilot-plate-runner JSONL); read only, its hash chain re-verified")
    a = ap.parse_args(argv)
    r = evaluate(load_state(a.log))
    if a.step:
        r["steps"] = [x for x in r["steps"] if x["step"] == a.step]
    if a.out:
        Path(a.out).write_text(json.dumps(r, indent=1, sort_keys=True) + "\n")
    for x in r["steps"]:
        print(f"step {x['step']}: {x['title']}")
        print(f"  ready: {x['ready']}; unmet ({len(x['unmet'])}): {', '.join(x['unmet']) or 'none'}")
        print(f"  would run: {x['command'][-1]}")
        print("  REFUSED: dry run never dispatches")
    b = r["blockers"]
    for title, key in (("first-image blockers (MP-G01 private calibration)", "first_image_by_owner"), ("full-catalog blockers (in addition)", "full_catalog_additional_by_owner")):
        print(title + ":")
        for owner, ids in b[key].items():
            print(f"  {owner}: {', '.join(ids) or 'none'}")
    return REFUSED


if __name__ == "__main__":
    sys.exit(main())

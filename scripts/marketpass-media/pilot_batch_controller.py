"""Decide the next permitted step of one OEM pilot batch from its admitted plan
and what has happened so far. Pure and deterministic: it never sends, spends
or approves anything; the operator's runner may only take the step it returns.

Rules, in order:
  0. Every event is validated; an invalid event, or one for an item outside
     this batch, stops the batch.
  1. Nothing is sent without Ken's authorization of this exact plan (its
     plan_sha256).
  2. Any reconciliation finding stops the batch.
  3. An emergency stop halts the batch. It resumes only after a resume event
     and a clean reconciliation, recorded after that day's last attempt, of
     every day with an attempt.
  4. An uncertain attempt (lost answer, gateway error, transient error without
     a request id) pauses the batch until a clean reconciliation recorded after
     it states the settled cents for that day.
  5. Decisions are per image: certified, then approved or rejected, each
     naming the image of the item's latest accepted attempt, recorded after it;
     the approver is never the certifier. The latest decision wins. Nothing new
     is sent while an accepted image awaits review.
  6. The canary is one attempt of the straight-on plate. Nothing else is sent
     until it was accepted, billed at or below half its planning price, its
     day reconciled clean after it, and its image certified and approved. A
     canary attempted again after a rejection meets the same rules.
  7. Plates come before vehicles: vehicles start once the straight-on plate is
     approved and every other plate is approved or out of attempts.
  8. Before every send: within the item's attempts_allowed, the kind's
     authorization total and the batch share, counting billed and settled cents.

A calibration plan (calibration_plan) holds exactly one pinned private MP-G01
calibration item; that item is its canary and nothing else may join it. Its
real-provider path is refused unless all six real_provider_refusals conditions
hold together.
"""

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent


ACCEPTED, REFUSED, UNCERTAIN = "accepted", "refused", "uncertain"
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
SHA = re.compile(r"[0-9a-f]{64}")
TYPES = {"authorize", "emergency-stop", "resume", "attempt", "reconciled", "certified", "approved", "rejected"}

CALIBRATION_LAYOUT = "MP-G01"
CALIBRATION_PROMPT_SHA256 = "f2ec6f4154509c7449ea88b5b2237b32343897a48a5c2876c1a1b8db5a57f8a7"
CALIBRATION_CANVAS = [2560, 1440]
CALIBRATION_PROFILE = "mp-ref02-desktop-hidpi"
CALIBRATION_ATTEMPTS = 3
CALIBRATION_OUTPUT_CLASS = "calibration-only"
CALIBRATION_QUALITY = "high"
FREEZE_FILE = HERE / "out" / "infiniti-artwork" / "mp-g01-g02-freeze-candidate-v1.json"
DRAFT_FILE = HERE / "out" / "infiniti-artwork" / "mp-g01-calibration-prompt-draft-v1.json"
PROMPT_FINAL_STATUS = "final owner approval recorded"
REAL_PROVIDER_CONDITIONS = ("prompt-final-approval", "v7-owner-authorization", "accounts", "owner-authorization-seven-days", "provider-price-confirmed", "live-switch")
MAX_AUTHORIZATION_DAYS = 7


def calibration_item_id(oem):
    return f"calibration-{oem}-{CALIBRATION_LAYOUT.lower()}"


def _canonical_sha(v):
    import hashlib
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("ascii")).hexdigest()


def freeze_integrity(freeze):
    body = {k: v for k, v in freeze.items() if k != "freeze_candidate_sha256"}
    return isinstance(freeze, dict) and SHA.fullmatch(str(freeze.get("freeze_candidate_sha256", ""))) is not None \
        and _canonical_sha(body) == freeze["freeze_candidate_sha256"]


CALIBRATION_OEM = "infiniti"
IN_PRINCIPLE_COMMENTS = (7871693720, 7871614153)


def calibration_inputs_problems(freeze, after, runbook_plan, price, oem=CALIBRATION_OEM):
    """Why the pinned private calibration item cannot be admitted from these inputs: every one must name the pinned prompt,
    canvas, model, attempts and output class, and agree with the others."""
    if oem != CALIBRATION_OEM:
        return [f"oem: the pinned calibration item is {CALIBRATION_OEM} only"]
    why = []
    if not freeze_integrity(freeze):
        return ["the freeze candidate does not match its own digest"]
    p = (freeze.get("prompts") or {}).get(CALIBRATION_LAYOUT) or {}
    if p.get("prompt_sha256") != CALIBRATION_PROMPT_SHA256 or _canonical_sha(p.get("prompt")) != CALIBRATION_PROMPT_SHA256:
        why.append("prompt: the MP-G01 prompt is not the pinned freeze-candidate prompt")
    if after.get("prompt_sha256") != CALIBRATION_PROMPT_SHA256:
        why.append("prompt: the draft's calibration item names another prompt")
    cv = runbook_plan.get("canvas") or {}
    if list(freeze.get("canvas") or []) != CALIBRATION_CANVAS or list(after.get("canvas") or []) != CALIBRATION_CANVAS \
            or list(cv.get("proposed_calibration_canvas") or []) != CALIBRATION_CANVAS \
            or after.get("profile") != CALIBRATION_PROFILE or cv.get("proposed_calibration_profile") != CALIBRATION_PROFILE:
        why.append("canvas: the calibration canvas is not the pinned 2560x1440 private calibration canvas")
    model = cv.get("selected_model")
    if not model or after.get("model") != model or price.get("model") != model:
        why.append("model: the draft, the runbook plan and the price name different models")
    if after.get("max_attempts") != CALIBRATION_ATTEMPTS or runbook_plan.get("max_attempts") != CALIBRATION_ATTEMPTS \
            or after.get("items") != 1 or runbook_plan.get("items") != 1:
        why.append(f"attempts: one item with at most {CALIBRATION_ATTEMPTS} attempts")
    if after.get("output_class") != CALIBRATION_OUTPUT_CLASS or runbook_plan.get("output_class") != CALIBRATION_OUTPUT_CLASS \
            or runbook_plan.get("private") is not True or after.get("layout") != CALIBRATION_LAYOUT or runbook_plan.get("layout") != CALIBRATION_LAYOUT:
        why.append("output class: private calibration-only MP-G01")
    if after.get("kind") != "plate" or after.get("planning_cents_per_attempt") != runbook_plan.get("planning_cents_per_attempt"):
        why.append("price: the draft and the runbook plan disagree on the planning price")
    return why


def calibration_spec(freeze, after):
    return {"layout": CALIBRATION_LAYOUT, "prompt_sha256": CALIBRATION_PROMPT_SHA256, "quality": CALIBRATION_QUALITY,
            "canvas": CALIBRATION_CANVAS, "profile": CALIBRATION_PROFILE, "model": after["model"], "max_attempts": CALIBRATION_ATTEMPTS,
            "output_class": CALIBRATION_OUTPUT_CLASS, "private": True, "references": [],
            "freeze_candidate_sha256": freeze["freeze_candidate_sha256"], "shared_specification_sha256": freeze["shared_specification_sha256"],
            "camera_sha256": _canonical_sha(freeze["lens_shift_authority"])}


def calibration_plan(oem, freeze, after, runbook_plan, price):
    """The calibration batch plan: exactly the pinned private MP-G01 calibration item, admitted by generation_batch_plan.plan
    under its own envelope (one item, three attempts at the planning price). Raises on any changed input."""
    sys.path.insert(0, str(HERE))
    from generation_batch_plan import plan as batch_plan
    why = calibration_inputs_problems(freeze, after, runbook_plan, price, oem)
    if why:
        raise ValueError("; ".join(why))
    cents = runbook_plan["planning_cents_per_attempt"]
    envelope = {"id": f"calibration-{oem}-{CALIBRATION_LAYOUT.lower()}-envelope", "kind": "plate", "max_total_cents": cents * CALIBRATION_ATTEMPTS,
                "max_per_attempt_cents": cents, "max_attempts_per_item": CALIBRATION_ATTEMPTS, "max_attempts_total": CALIBRATION_ATTEMPTS, "max_items": 1}
    item = {"kind": "plate", "id": calibration_item_id(oem), "spec_sha256": _canonical_sha(calibration_spec(freeze, after)), "status": "ready"}
    out = batch_plan([item], [envelope], price)
    if [i["id"] for i in out["items"]] != [item["id"]] or out["items"][0]["attempts_allowed"] != CALIBRATION_ATTEMPTS:
        raise ValueError("the calibration item was not admitted whole")
    return out


def calibration_price(after):
    """The calibration planning price: the runbook's per-attempt planning cents for the selected model."""
    c = after["planning_cents_per_attempt"]
    return {"provider": "openai", "model": after["model"], "source_sha256": _canonical_sha(after), "cents_per_attempt": {"plate": c, "vehicle": c}}


def committed_calibration_inputs():
    sys.path.insert(0, str(HERE))
    import mp_g01_calibration_runbook as RB
    draft = json.loads(DRAFT_FILE.read_text())
    after = draft["runner_scope"]["after_acceptance"]
    return json.loads(FREEZE_FILE.read_text()), after, RB.load_plan(), calibration_price(after)


def calibration_plan_problems(candidate, oem, inputs=None):
    """Why a supplied plan is not the calibration plan the committed inputs build. Empty means admitted."""
    if oem != CALIBRATION_OEM:
        return [f"oem: a calibration plan is {CALIBRATION_OEM} only"]
    freeze, after, rb, price = inputs if inputs is not None else committed_calibration_inputs()
    try:
        expected = calibration_plan(oem, freeze, after, rb, price)
    except (ValueError, KeyError, TypeError) as e:
        return ["the committed calibration inputs are refused: " + str(e)]
    if not isinstance(candidate, dict):
        return ["not a batch plan"]
    why = []
    if candidate.get("plan_sha256") != expected["plan_sha256"] or _canonical_sha({k: v for k, v in candidate.items() if k != "plan_sha256"}) != expected["plan_sha256"]:
        why.append("the plan differs from the calibration plan built from the pinned freeze candidate, draft, runbook plan and price")
    return why


def calibration_verdict(candidate, oem, inputs=None):
    """What the operator runner needs to send the admitted calibration item, or why it is refused."""
    inputs = inputs if inputs is not None else committed_calibration_inputs()
    why = calibration_plan_problems(candidate, oem, inputs)
    if why:
        return {"ok": False, "reason": "; ".join(why)}
    freeze, after, _, _ = inputs
    spec = calibration_spec(freeze, after)
    return {"ok": True, "item": dict(spec, id=calibration_item_id(oem), spec_sha256=_canonical_sha(spec), prompt=freeze["prompts"][CALIBRATION_LAYOUT]["prompt"])}


RUNNER_SOURCE = HERE.parents[1] / "services" / "marketpass-generation-providers" / "pilot-plate-runner.mjs"
_PROBES = {}
PROBE_JS = """
import {readFileSync} from "node:fs";
const runner = await import(process.argv[1]);
const plan = JSON.parse(readFileSync(process.argv[2], "utf8"));
const plate = {items: [{id: "plate-infiniti-straight-on"}]};
const v = runner.pythonCalibrationVerifier()({planPath: process.argv[2], oem: "infiniti"});
console.log(JSON.stringify({calibration: runner.isCalibrationPlan(plan), plate: runner.isCalibrationPlan(plate), ok: v.ok === true,
  spec_sha256: v.item?.spec_sha256 ?? null}));
"""


def runner_probe(plan):
    """Behavioural probe of the operator runner: its own isCalibrationPlan recognises the plan (and not a plate plan), and its
    calibration verifier admits exactly this plan's item. It imports the runner module and calls only those two functions, never
    send or the transport. Cached per plan digest; any failure is False."""
    key = plan["plan_sha256"]
    if key not in _PROBES:
        import subprocess
        import tempfile
        try:
            with tempfile.TemporaryDirectory() as t:
                f = Path(t) / "plan.json"
                f.write_text(json.dumps(plan))
                r = subprocess.run(["node", "--input-type=module", "-e", PROBE_JS, RUNNER_SOURCE.as_uri(), str(f)], capture_output=True, text=True,
                                   timeout=120, cwd=t)
            out = json.loads(r.stdout.strip().splitlines()[-1]) if r.returncode == 0 and r.stdout.strip() else {}
        except (OSError, ValueError, subprocess.SubprocessError):
            out = {}
        _PROBES[key] = out.get("calibration") is True and out.get("plate") is False and out.get("ok") is True \
            and out.get("spec_sha256") == plan["items"][0]["spec_sha256"]
    return _PROBES[key]


def is_calibration_plan(plan):
    return any(str(i.get("id", "")).startswith("calibration-") for i in plan.get("items", []))


AUTHORIZATION_KEYS = {"plan_sha256", "actor_id", "owner_account_id", "valid_from", "valid_until"}


def _authorization_ok(a, plan_sha256, owner_id, now):
    """An owner authorization of this exact plan by the registered owner, at most seven days long, and in force now (start inclusive,
    end exclusive). now must be timezone-aware."""
    if not isinstance(now, datetime) or now.tzinfo is None or now.utcoffset() is None:
        return False
    if not isinstance(a, dict) or set(a) != AUTHORIZATION_KEYS or a["plan_sha256"] != plan_sha256 or not owner_id \
            or a["actor_id"] != owner_id or a["owner_account_id"] != owner_id:
        return False
    try:
        start, end = datetime.fromisoformat(str(a["valid_from"])), datetime.fromisoformat(str(a["valid_until"]))
    except ValueError:
        return False
    if start.tzinfo is None or end.tzinfo is None:
        return False
    return 0 < (end - start).total_seconds() <= MAX_AUTHORIZATION_DAYS * 86400 and start <= now < end


def log_authorization(entries, plan_sha256, owner_id, now):
    """The most recent valid authorize event bound to this plan in a verified batch log, as an authorization record (None if there is
    none): by the registered owner, at most seven days long, in force now. The hosted mp_generation_authorize record stays authoritative
    at staging; this log event mirrors it."""
    for e in reversed(entries or []):
        ev = e.get("event") or {}
        if ev.get("type") == "authorize" and ev.get("plan_sha256") == plan_sha256:
            rec = {"plan_sha256": ev.get("plan_sha256"), "actor_id": e.get("actor")}
            for k in ("owner_account_id", "valid_from", "valid_until"):
                if k in ev:
                    rec[k] = ev[k]
            if _authorization_ok(rec, plan_sha256, owner_id, now):
                return rec
    return None


def real_provider_refusals(e, plan_sha256, now=None):
    """The six conditions the real-provider path needs together; each unmet one is a refusal. e: prompt_final_approval, v7_met, accounts_satisfied, owner_id, owner_authorization, price_confirmed, real_dispatch_enabled."""
    why = []
    if e.get("prompt_final_approval") is not True:
        why.append("prompt-final-approval: the frozen prompt has no recorded final owner approval")
    if e.get("v7_met") is not True:
        why.append("v7-owner-authorization: V7 is not met for MP-G01")
    if e.get("accounts_satisfied") is not True:
        why.append("accounts: generator, reviewer and owner are not three distinct registered active accounts")
    now = datetime.now(timezone.utc) if now is None else now
    if e.get("log_error"):
        why.append("owner-authorization-seven-days: the batch log is refused (" + str(e["log_error"]) + ")")
    elif not _authorization_ok(e.get("owner_authorization"), plan_sha256, e.get("owner_id"), now):
        why.append("owner-authorization-seven-days: no owner authorization in force now, of seven days or less, by the registered owner, for this exact plan")
    if e.get("price_confirmed") is not True:
        why.append("provider-price-confirmed: the provider price is not owner-confirmed")
    if e.get("real_dispatch_enabled") is not True:
        why.append("live-switch: REAL_DISPATCH_ENABLED is false")
    return why


def registered_owner(state):
    owner = (state.get("roles") or {}).get("owner_approval_id")
    return owner if owner and owner in set(state.get("accounts") or []) else None


def real_provider_evidence(state=None, freeze=None, plan_sha256=None, log_path=None, now=None):
    """The six conditions read from committed evidence (commissioning_dry_run.load_state, the freeze candidate) and the owner
    authorization from the hash-chained batch log; a broken chain is refused."""
    sys.path.insert(0, str(HERE))
    import commissioning_dry_run as D
    s = state if state is not None else D.load_state(log_path)
    f = freeze if freeze is not None else json.loads(FREEZE_FILE.read_text())
    log = (s.get("logs") or {}).get("calibration") or {"entries": [], "error": "no calibration batch log"}
    broken = log["error"] if str(log.get("error") or "").startswith("log broken") else None
    gate = s["calibration"]["layouts"][CALIBRATION_LAYOUT]["calibration_render_eligible"]["requirements"]
    return {"prompt_final_approval": prompt_final_approval(f),
            "v7_met": any(r["id"].startswith("V7-") and r["met"] for r in gate),
            "accounts_satisfied": bool(s["account_check"]["satisfied"]) and D._req(s["readiness"], CALIBRATION_LAYOUT, "S2-reviewer-generator-owner-accounts-provisioned")[0],
            "owner_id": registered_owner(s), "log_error": broken,
            "owner_authorization": log_authorization(log.get("entries"), plan_sha256, registered_owner(s), now or datetime.now(timezone.utc))
            if plan_sha256 else None,
            "price_confirmed": D._req(s["readiness"], CALIBRATION_LAYOUT, "S5-provider-price-confirmed")[0]
            and s["price_evidence"].get("status") != "web-retrieved, owner confirmation required",
            "real_dispatch_enabled": bool(s["real_dispatch_enabled"])}


def prompt_final_approval(freeze):
    """True only for an intact freeze candidate whose MP-G01 prompt is the pinned one and whose final owner approval is recorded."""
    fa = freeze.get("final_approval") if isinstance(freeze, dict) else None
    return freeze_integrity(freeze) and freeze.get("status") == PROMPT_FINAL_STATUS \
        and ((freeze.get("prompts") or {}).get(CALIBRATION_LAYOUT) or {}).get("prompt_sha256") == CALIBRATION_PROMPT_SHA256 \
        and isinstance(fa, dict) and fa.get("issue") == 239 and isinstance(fa.get("comment_id"), int) and not isinstance(fa.get("comment_id"), bool) \
        and fa.get("comment_id") not in IN_PRINCIPLE_COMMENTS


def _int0(v):
    return isinstance(v, int) and not isinstance(v, bool) and v >= 0


def _actor(e):
    return isinstance(e.get("actor"), str) and e["actor"].strip() != ""


def _invalid(e, items):
    t = e.get("type") if isinstance(e, dict) else None
    if t not in TYPES:
        return "unknown event type"
    if "item" in e and e["item"] not in items:
        return "item outside this batch: " + str(e["item"])
    if t in ("authorize", "emergency-stop", "resume", "certified", "approved", "rejected") and not _actor(e):
        return t + " needs an actor"
    if t == "authorize" and not SHA.fullmatch(str(e.get("plan_sha256", ""))):
        return "authorize needs the plan_sha256 it authorizes"
    if t == "attempt":
        if e.get("item") not in items or e.get("outcome") not in (ACCEPTED, REFUSED, UNCERTAIN) or not DAY.fullmatch(str(e.get("day", ""))):
            return "attempt needs item, outcome and day"
        if e["outcome"] == UNCERTAIN and e.get("billed_cents") is not None:
            return "an uncertain attempt has no billed cents"
        if e["outcome"] != UNCERTAIN and not _int0(e.get("billed_cents")):
            return "a settled attempt needs non-negative billed cents"
        if e["outcome"] == ACCEPTED and not SHA.fullmatch(str(e.get("image", ""))):
            return "an accepted attempt needs its image digest"
    if t == "reconciled":
        if not DAY.fullmatch(str(e.get("day", ""))) or not isinstance(e.get("findings"), list):
            return "reconciled needs day and findings"
        if "settled_uncertain_cents" in e and not _int0(e["settled_uncertain_cents"]):
            return "settled cents must be non-negative"
    if t in ("certified", "approved", "rejected") and (e.get("item") not in items or not SHA.fullmatch(str(e.get("image", "")))):
        return t + " needs item and image"
    return None


def next_step(plan, events, oem):
    """events: ordered list of dicts (see rules above). Returns {action: send|wait|stop|done, ...}."""
    items = {i["id"]: i for i in plan["items"]}
    kinds = {k: t["max_total_cents"] for k, t in plan["totals"].items()}
    share = sum(kinds.values())
    calibration = is_calibration_plan(plan)
    canary = calibration_item_id(oem) if calibration else f"plate-{oem}-straight-on"
    billed = {"total": 0, **{k: 0 for k in kinds}}
    authorized = False
    stopped, resumed = None, False
    attempts, last_attempt_at, clean_at, uncertain_open = {}, {}, {}, {}
    findings = []
    latest_image, decisions, canary_result = {}, {}, None

    def stop(reason):
        return {"action": "stop", "reason": reason, "billed_cents": billed["total"]}

    def wait(reason):
        return {"action": "wait", "reason": reason, "billed_cents": billed["total"]}

    for n, e in enumerate(events):
        bad = _invalid(e, items)
        if bad:
            return stop(f"invalid event {n}: {bad}")
        t = e["type"]
        if t == "authorize":
            if e["plan_sha256"] != plan.get("plan_sha256"):
                return stop("authorization is for a different plan")
            authorized = True
        elif t == "emergency-stop":
            stopped, resumed = e.get("reason", "emergency stop"), False
        elif t == "resume":
            if stopped:
                resumed = True
        elif t == "attempt":
            it, day = e["item"], e["day"]
            attempts[it] = attempts.get(it, 0) + 1
            last_attempt_at[day] = n
            kind = items[it]["kind"]
            if e["outcome"] == UNCERTAIN:
                uncertain_open.setdefault(day, []).append(kind)
            else:
                billed["total"] += e["billed_cents"]
                billed[kind] += e["billed_cents"]
            if e["outcome"] == ACCEPTED:
                latest_image[it] = (e["image"], n)
                decisions[it] = {"certified_by": None, "decision": None, "decided_by": None}
            if it == canary and e["outcome"] != UNCERTAIN:
                canary_result = (e["outcome"], e["billed_cents"], day)
        elif t == "reconciled":
            day = e["day"]
            if e["findings"]:
                findings += [str(f) for f in e["findings"]]
                continue
            if uncertain_open.get(day):
                if "settled_uncertain_cents" not in e:
                    return stop(f"reconciliation of {day} must state the settled cents of its uncertain attempts")
                cents = e["settled_uncertain_cents"]
                billed["total"] += cents
                open_kinds = uncertain_open.pop(day)
                billed[open_kinds[0]] += cents
            clean_at[day] = n
        else:
            it, img = e["item"], e["image"]
            if it not in latest_image or latest_image[it][0] != img:
                return stop(f"event {n}: {t} names an image that is not the latest accepted image of {it}")
            d = decisions[it]
            if t == "certified":
                d["certified_by"] = e["actor"]
            else:
                if t == "approved" and d["certified_by"] is None:
                    return stop(f"event {n}: approval of {it} before certification")
                if t == "approved" and e["actor"] == d["certified_by"]:
                    return stop(f"event {n}: the approver of {it} is its certifier")
                d["decision"], d["decided_by"] = t, e["actor"]

    def unreconciled():
        return sorted(d for d, at in last_attempt_at.items() if clean_at.get(d, -1) < at)

    def status(it):
        if it not in latest_image:
            return "none"
        d = decisions[it]
        return d["decision"] or ("certified" if d["certified_by"] else "accepted")

    if not authorized:
        return wait("Ken has not authorized executing this plan")
    if findings:
        return stop("reconciliation findings: " + ", ".join(sorted(set(findings))))
    if stopped:
        if not resumed:
            return stop("emergency stop: " + stopped)
        if unreconciled():
            return wait("resume needs clean reconciliation, recorded after the last attempt, for " + ", ".join(unreconciled()))
    if uncertain_open:
        return wait("uncertain attempt outcome on " + ", ".join(sorted(uncertain_open)) + ": wait for the daily cost reconciliation")
    for k, cap in kinds.items():
        if billed[k] > cap:
            return stop(f"billed {k} cents exceed the {k} authorization")
    if billed["total"] > share:
        return stop("billed cents exceed the batch share")

    def send(iid, is_canary):
        it = items[iid]
        price = it["cents_per_attempt"]
        if billed[it["kind"]] + price > kinds[it["kind"]] or billed["total"] + price > share:
            return stop(f"the next attempt of {iid} would exceed the {it['kind']} authorization or the batch share")
        return {"action": "send", "item": iid, "attempt": attempts.get(iid, 0) + 1, "billed_cents": billed["total"], "canary": is_canary}

    if calibration and list(items) != [canary]:
        return stop("a calibration plan holds exactly the pinned calibration item")
    if canary not in items:
        return stop("canary plate not admitted in the plan")
    price = items[canary]["cents_per_attempt"]
    if canary_result is None:
        if attempts.get(canary, 0) >= items[canary]["attempts_allowed"]:
            return stop("canary attempts exhausted without a settled answer")
        return send(canary, True)
    outcome, cents, cday = canary_result
    if outcome != ACCEPTED:
        return stop("canary answer refused")
    if cents * 2 > price:
        return stop(f"canary billed {cents} cents, above half the planning price ({price})")
    if cday in unreconciled():
        return wait(f"canary day {cday} needs a clean reconciliation recorded after it")

    pending = sorted(i for i in items if status(i) in ("accepted", "certified"))
    if pending:
        return wait("review and decision pending for " + ", ".join(pending)
                    + (" (certification)" if any(status(i) == "accepted" for i in pending) else " (Ken's approval)"))
    if status(canary) == "rejected":
        if attempts.get(canary, 0) >= items[canary]["attempts_allowed"]:
            return stop("canary plate rejected and out of attempts")

    order = sorted(items, key=lambda i: (items[i]["kind"] != "plate", i != canary, i))
    for iid in order:
        it = items[iid]
        if status(iid) == "approved":
            continue
        if attempts.get(iid, 0) >= it["attempts_allowed"]:
            continue
        if it["kind"] == "vehicle":
            if status(canary) != "approved":
                return wait("vehicles need the approved straight-on plate")
            if any(items[p]["kind"] == "plate" and status(p) != "approved" and attempts.get(p, 0) < items[p]["attempts_allowed"] for p in items):
                return wait("every plate of the batch approved or out of attempts before vehicles")
        return send(iid, iid == canary)
    return {"action": "done", "billed_cents": billed["total"],
            "failed_items": sorted(i for i in items if status(i) != "approved")}


def calibration_step(plan, events, oem, inputs=None, evidence=None, log_path=None, now=None):
    """next_step for a calibration plan, refused unless the plan is the committed calibration plan and, before any send,
    all six real-provider conditions hold."""
    why = calibration_plan_problems(plan, oem, inputs)
    if why:
        return {"action": "stop", "reason": "calibration plan refused: " + "; ".join(why), "billed_cents": 0}
    step = next_step(plan, events, oem)
    if step["action"] == "send":
        e = evidence if evidence is not None else real_provider_evidence(plan_sha256=plan["plan_sha256"], log_path=log_path, now=now)
        refused = real_provider_refusals(e, plan["plan_sha256"], now)
        if refused:
            return {"action": "stop", "reason": "real provider refused: " + "; ".join(refused), "billed_cents": step["billed_cents"]}
    return step


def main(argv=None):
    ap = argparse.ArgumentParser(description="Print the next permitted step of one OEM pilot batch.")
    ap.add_argument("--plan", help="admitted batch plan JSON")
    ap.add_argument("--events", help="JSON list of events so far")
    ap.add_argument("--oem", required=True)
    ap.add_argument("--verify-calibration", action="store_true", help="print the calibration verdict for --plan instead of a step")
    ap.add_argument("--build-calibration", metavar="OUT", help="write the calibration plan built from the committed inputs to OUT")
    ap.add_argument("--log", help="the hash-chained batch log; a calibration send reads the owner authorization from it")
    args = ap.parse_args(argv)
    if args.build_calibration:
        out = calibration_plan(args.oem, *committed_calibration_inputs())
        Path(args.build_calibration).write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
        print(json.dumps({"plan_sha256": out["plan_sha256"], "items": [i["id"] for i in out["items"]], "worst_case_cents": out["worst_case_cents"]}, sort_keys=True))
        return 0
    if not args.plan:
        ap.error("--plan is required")
    with open(args.plan) as f:
        plan = json.load(f)
    if args.verify_calibration:
        print(json.dumps(calibration_verdict(plan, args.oem), sort_keys=True))
        return 0
    if not args.events:
        ap.error("--events is required")
    with open(args.events) as f:
        events = json.load(f)
    if isinstance(events, dict):
        events = events["events"]
    print(json.dumps(calibration_step(plan, events, args.oem, log_path=args.log) if is_calibration_plan(plan) else next_step(plan, events, args.oem), sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())

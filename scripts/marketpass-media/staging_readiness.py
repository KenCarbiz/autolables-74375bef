"""Zero-cost staging readiness for the pilot: drills of the batch controller
against every stop condition, and the register of existing offline suites
that prove storage, billing reconciliation, emergency stop and recovery.

The drills run on each OEM batch's what-if plan (every item treated as ready),
clearly labelled: the real plans admit nothing. No provider is called.
"""
import json
import sys
from pathlib import Path

from generation_batch_plan import canonical_digest, plan
from pilot_batch_controller import next_step
from pilot_generation_manifest import AUTHORIZATIONS, PRICE_ESTIMATE, _share, build as build_manifest

HERE = Path(__file__).resolve().parent
OUT = HERE / "out" / "staging-readiness-v1.json"

# What already proves each area offline, with the command CI runs. The
# readiness report lists them so a reviewer can re-run each one.
SUITES = {
    "storage": [
        {"proves": "private write, readback by digest and identical re-decode before registration; WebP only",
         "command": "bash scripts/test-marketpass-generation-jobs.sh (test-generation-worker-integration.mjs)"},
        {"proves": "private storage adapter refuses redirects, oversize and digest mismatches",
         "command": "node services/marketpass-media-storage/test-private-storage-adapter.mjs"},
        {"proves": "provider PNG converted to WebP only when the decoded pixels are identical",
         "command": "node services/marketpass-generation-providers/test-openai-worker-port.mjs"}],
    "billing_reconciliation": [
        {"proves": "per-attempt usage pricing, ceiling refusal, daily bucket reconciliation and duplicate-day findings",
         "command": "node services/marketpass-generation-providers/test-openai-image-provider.mjs"},
        {"proves": "batch plan reconciliation of settlements against dispatch keys",
         "command": "python -m unittest test_generation_batch_plan"},
        {"proves": "single charge per dispatch under concurrency; settlement ledger",
         "command": "bash scripts/test-marketpass-artwork-library.sh (20_provider_reconciliation, charge race)"}],
    "emergency_stop": [
        {"proves": "emergency stop works while disabled and during a cost anomaly; state restored to disabled",
         "command": "bash scripts/test-marketpass-generation-jobs.sh (20_generation_lifecycle)"},
        {"proves": "a stop waits only for an in-flight record, never on authorization or budget rows",
         "command": "bash scripts/test-marketpass-artwork-library.sh (stop races)"}],
    "recovery": [
        {"proves": "a crash after dispatch is never generated again; without provider lookup it is held for reconciliation",
         "command": "bash scripts/test-marketpass-generation-jobs.sh (test-generation-worker-integration.mjs)"},
        {"proves": "lost or gateway answers are held, only transient answers with a request id are retried",
         "command": "node services/marketpass-generation-providers/test-openai-worker-port.mjs"}],
}


def what_if_plan(oem):
    m = build_manifest()
    mine = [{"kind": k, "id": i["id"], "spec_sha256": i["spec_sha256"], "status": "ready"}
            for k, group in (("plate", m["plates"]), ("vehicle", m["vehicle_images"])) for i in group if i["oem"] == oem]
    price = {"provider": PRICE_ESTIMATE["provider"], "model": PRICE_ESTIMATE["model"],
             "source_sha256": canonical_digest(PRICE_ESTIMATE), "cents_per_attempt": PRICE_ESTIMATE["cents_per_attempt"]}
    return plan(mine, [_share(a, oem) for a in AUTHORIZATIONS], price)


IMG = {n: format(n, "064x") for n in range(1, 64)}


def _attempt(item, outcome, cents, day="2027-01-05", image=None):
    e = {"type": "attempt", "item": item, "outcome": outcome, "billed_cents": cents, "day": day}
    if outcome == "accepted":
        e["image"] = image or IMG[1]
    return e


def _decide(item, image, certifier="reviewer", approver="ken", decision="approved"):
    return [{"type": "certified", "item": item, "image": image, "actor": certifier},
            {"type": "approved" if decision == "approved" else "rejected", "item": item, "image": image, "actor": approver}]


def _clean(day="2027-01-05", **kw):
    return {"type": "reconciled", "day": day, "findings": [], **kw}


def drills(oem):
    p = what_if_plan(oem)
    c, a = f"plate-{oem}-straight-on", f"plate-{oem}-angled"
    auth = {"type": "authorize", "actor": "ken", "plan_sha256": p["plan_sha256"]}
    ok_canary = [auth, _attempt(c, "accepted", 30, image=IMG[1]), _clean()] + _decide(c, IMG[1])
    angled_ok = [_attempt(a, "accepted", 30, "2027-01-06", IMG[2]), _clean("2027-01-06")] + _decide(a, IMG[2])
    cases = {
        "not-authorized": ([], "wait", "not authorized"),
        "wrong-plan-authorized": ([dict(auth, plan_sha256="0" * 64)], "stop", "different plan"),
        "invalid-event": ([auth, {"type": "attempt", "item": c, "outcome": "accepted", "billed_cents": -1, "day": "2027-01-05"}], "stop", "invalid event"),
        "foreign-item": ([auth, _attempt(f"plate-{'hyundai' if oem == 'infiniti' else 'infiniti'}-straight-on", "accepted", 30)], "stop", "outside this batch"),
        "canary-first": ([auth], "send", None),
        "canary-over-half-price": ([auth, _attempt(c, "accepted", 40)], "stop", "above half"),
        "canary-refused": ([auth, _attempt(c, "refused", 12)], "stop", "canary answer refused"),
        "canary-uncertain-waits": ([auth, _attempt(c, "uncertain", None)], "wait", "daily cost reconciliation"),
        "uncertain-needs-settled-cents": ([auth, _attempt(c, "uncertain", None), _clean()], "stop", "settled cents"),
        "canary-day-unreconciled": ([auth, _attempt(c, "accepted", 30)], "wait", "canary day"),
        "canary-awaiting-certification": ([auth, _attempt(c, "accepted", 30), _clean()], "wait", "(certification)"),
        "approval-without-certification": ([auth, _attempt(c, "accepted", 30), _clean(),
                                            {"type": "approved", "item": c, "image": IMG[1], "actor": "ken"}], "stop", "before certification"),
        "approver-is-certifier": ([auth, _attempt(c, "accepted", 30), _clean()] + _decide(c, IMG[1], "ken", "ken"), "stop", "is its certifier"),
        "decision-on-other-image": ([auth, _attempt(c, "accepted", 30), _clean(),
                                     {"type": "certified", "item": c, "image": IMG[9], "actor": "reviewer"}], "stop", "not the latest accepted image"),
        "approval-before-attempt": ([auth, {"type": "certified", "item": c, "image": IMG[1], "actor": "reviewer"}], "stop", "not the latest accepted image"),
        "canary-approved-continues": (ok_canary, "send", None),
        "reaccepted-image-waits-for-review": (ok_canary + [_attempt(a, "accepted", 30, "2027-01-06", IMG[2]), _clean("2027-01-06")]
                                              + _decide(a, IMG[2], decision="rejected")
                                              + [_attempt(a, "accepted", 30, "2027-01-07", IMG[3]), _clean("2027-01-07")], "wait", "review and decision pending"),
        "reconciliation-finding-stops": (ok_canary + [{"type": "reconciled", "day": "2027-01-05", "findings": ["daily-mismatch"]}], "stop", "daily-mismatch"),
        "emergency-stop-holds": (ok_canary + [{"type": "emergency-stop", "actor": "ken", "reason": "operator"}], "stop", "emergency stop"),
        "stale-reconciliation-does-not-resume": (ok_canary + [_clean("2027-01-06"), _attempt(a, "accepted", 30, "2027-01-06", IMG[2]),
                                                              {"type": "emergency-stop", "actor": "ken"}, {"type": "resume", "actor": "ken"}],
                                                 "wait", "resume needs clean reconciliation"),
        "resume-after-clean-days": (ok_canary + angled_ok + [{"type": "emergency-stop", "actor": "ken"}, {"type": "resume", "actor": "ken"}],
                                    "send", None),
        "vehicles-wait-for-plates": (ok_canary + [_attempt(a, "accepted", 30, "2027-01-06", IMG[2]), _clean("2027-01-06")], "wait", "pending"),
        "canary-retry-meets-canary-rules": (ok_canary + [{"type": "rejected", "item": c, "image": IMG[1], "actor": "ken"},
                                                         _attempt(c, "accepted", 70, "2027-01-06", IMG[4])], "stop", "above half"),
        "plate-cap-enforced": ([auth, _attempt(c, "accepted", 30, image=IMG[1]), _clean()] + _decide(c, IMG[1])
                               + [_attempt(a, "refused", 980, "2027-01-06")], "stop", "plate authorization"),
    }
    out = {}
    for name, (events, expect, why) in cases.items():
        step = next_step(p, events, oem)
        ok = step["action"] == expect and (why is None or why in step.get("reason", ""))
        out[name] = {"expected": expect, "reason_contains": why, "got": step["action"], "step": step, "pass": ok}
    ev = list(ok_canary)
    day, img = 6, 10
    for _ in range(40):
        s = next_step(p, ev, oem)
        if s["action"] != "send":
            break
        d = f"2027-01-{day:02d}"
        ev += [_attempt(s["item"], "accepted", 30, d, IMG[img]), _clean(d)] + _decide(s["item"], IMG[img])
        day, img = day + 1, img + 1
    final = next_step(p, ev, oem)
    share = sum(t["max_total_cents"] for t in p["totals"].values())
    out["happy-path"] = {"expected": "done", "reason_contains": None, "got": final["action"], "step": final,
                         "pass": final["action"] == "done" and final["billed_cents"] <= share and not final["failed_items"]}
    return {"plan_label": "what-if: every item treated as ready; not an authorization", "plan_sha256": p["plan_sha256"],
            "share_cents": share, "cases": out}


def build():
    body = {"schema": "mp-staging-readiness-v1",
            "standing": "offline drills only: no provider call, no spend, no hosted change",
            "drills": {oem: drills(oem) for oem in ("infiniti", "hyundai")}, "suites": SUITES}
    return {**body, "readiness_sha256": canonical_digest(body)}


def main():
    out = build()
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    bad = [f"{o}:{n}" for o, d in out["drills"].items() for n, c in d["cases"].items() if not c["pass"]]
    print(json.dumps({"readiness_sha256": out["readiness_sha256"], "failed_drills": bad}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

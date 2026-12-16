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


def _attempt(item, outcome, cents, day="2027-01-05"):
    return {"type": "attempt", "item": item, "outcome": outcome, "billed_cents": cents, "day": day}


def drills(oem):
    p = what_if_plan(oem)
    c = f"plate-{oem}-straight-on"
    auth = {"type": "authorize"}
    ok_canary = [auth, _attempt(c, "accepted", 30), {"type": "reconciled", "day": "2027-01-05", "findings": []},
                 {"type": "certified", "item": c}, {"type": "approved", "item": c}]
    cases = {
        "not-authorized": ([], "wait"),
        "canary-first": ([auth], "send"),
        "canary-over-half-price": ([auth, _attempt(c, "accepted", 40)], "stop"),
        "canary-refused": ([auth, _attempt(c, "refused", 12)], "stop"),
        "canary-uncertain-waits": ([auth, _attempt(c, "uncertain", None)], "wait"),
        "canary-awaiting-review": ([auth, _attempt(c, "accepted", 30)], "wait"),
        "canary-approved-continues": (ok_canary, "send"),
        "reconciliation-finding-stops": (ok_canary + [{"type": "reconciled", "day": "2027-01-05", "findings": ["daily-mismatch"]}], "stop"),
        "emergency-stop-holds": (ok_canary + [{"type": "emergency-stop", "reason": "operator"}], "stop"),
        "resume-needs-clean-days": (ok_canary + [_attempt(f"plate-{oem}-angled", "accepted", 30, "2027-01-06"),
                                                 {"type": "emergency-stop"}, {"type": "resume"}], "wait"),
        "resume-after-clean-days": (ok_canary + [_attempt(f"plate-{oem}-angled", "accepted", 30, "2027-01-06"),
                                                 {"type": "emergency-stop"}, {"type": "resume"},
                                                 {"type": "reconciled", "day": "2027-01-06", "findings": []}], "wait"),
        "vehicles-wait-for-plates": (ok_canary + [_attempt(f"plate-{oem}-angled", "accepted", 30, "2027-01-06"),
                                                  {"type": "reconciled", "day": "2027-01-06", "findings": []}], "wait"),
    }
    out = {}
    for name, (events, expect) in cases.items():
        step = next_step(p, events, oem)
        out[name] = {"expected": expect, "got": step["action"], "step": step, "pass": step["action"] == expect}
    # A full happy path: every item approved at one attempt each stays inside the share.
    ev = list(ok_canary)
    for _ in range(40):
        s = next_step(p, ev, oem)
        if s["action"] != "send":
            break
        ev += [_attempt(s["item"], "accepted", 30), {"type": "reconciled", "day": "2027-01-05", "findings": []},
               {"type": "certified", "item": s["item"]}, {"type": "approved", "item": s["item"]}]
    final = next_step(p, ev, oem)
    share = sum(t["max_total_cents"] for t in p["totals"].values())
    out["happy-path"] = {"expected": "done", "got": final["action"], "step": final,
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

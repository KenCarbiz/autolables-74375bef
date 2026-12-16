"""Decide the next permitted step of one OEM pilot batch from its admitted plan
and what has happened so far. Pure and deterministic: it never sends, spends
or approves anything; the operator (and later the worker) may only take the
step it returns.

Rules, in order:
  0. An event for an item outside this batch is an operator error and stops it.
  1. Without Ken's execution authorization for this batch, nothing is sent.
  2. An emergency stop halts the batch. It resumes only after Ken resumes it
     and every day with charges has reconciled with no findings.
  3. An attempt whose outcome or charge is uncertain (lost answer, gateway
     error, transient error without a request id) pauses the batch until the
     daily cost reconciliation for its day is clean.
  4. Any reconciliation finding stops the batch.
  5. The canary is one attempt of the straight-on plate. Nothing else is sent
     until it was accepted, billed at or below half its planning price, and
     the plate was certified by the reviewer and approved by Ken.
  6. Plates come before vehicles: vehicles start once the straight-on plate
     is approved and every other plate is approved or out of attempts.
  7. No attempt is sent beyond an item's attempts_allowed, beyond the batch's
     worst-case plan, or once billed cents would exceed the batch share.
"""

import argparse
import json
import sys

ACCEPTED, REFUSED, UNCERTAIN = "accepted", "refused", "uncertain"


def _items(plan):
    return {i["id"]: i for i in plan["items"]}


def next_step(plan, events, oem):
    """events: ordered list of dicts with 'type' among
    authorize, emergency-stop, resume, attempt, reconciled, certified, approved, rejected.
    attempt: {item, outcome: accepted|refused|uncertain, billed_cents (None when uncertain), day}
    reconciled: {day, findings: [...]}; certified / approved / rejected: {item}."""
    items = _items(plan)
    share = sum(t["max_total_cents"] for t in plan["totals"].values())
    canary = f"plate-{oem}-straight-on"
    state = {"authorized": False, "stopped": None, "resumed_after_stop": False, "attempts": {}, "billed": 0,
             "uncertain_days": set(), "charged_days": set(), "clean_days": set(), "findings": [],
             "accepted": set(), "certified": set(), "approved": set(), "rejected": set(), "canary_billed": None, "foreign": set()}
    for e in events:
        t = e["type"]
        if "item" in e and e["item"] not in items:
            state["foreign"].add(e["item"])
            continue
        if t == "authorize":
            state["authorized"] = True
        elif t == "emergency-stop":
            state["stopped"], state["resumed_after_stop"] = e.get("reason", "emergency stop"), False
        elif t == "resume":
            state["resumed_after_stop"] = True
        elif t == "attempt":
            it = e["item"]
            state["attempts"][it] = state["attempts"].get(it, 0) + 1
            if e["outcome"] == UNCERTAIN:
                state["uncertain_days"].add(e["day"])
            else:
                state["billed"] += e["billed_cents"]
                if e["billed_cents"] > 0:
                    state["charged_days"].add(e["day"])
            if e["outcome"] == ACCEPTED:
                state["accepted"].add(it)
            if it == canary and state["canary_billed"] is None and e["outcome"] != UNCERTAIN:
                state["canary_billed"] = (e["outcome"], e["billed_cents"])
        elif t == "reconciled":
            if e["findings"]:
                state["findings"] += e["findings"]
            else:
                state["clean_days"].add(e["day"])
                state["uncertain_days"].discard(e["day"])
                state["billed"] += e.get("settled_uncertain_cents", 0)
        elif t in ("certified", "approved", "rejected"):
            state[t].add(e["item"])

    def stop(reason):
        return {"action": "stop", "reason": reason, "billed_cents": state["billed"]}

    def wait(reason):
        return {"action": "wait", "reason": reason, "billed_cents": state["billed"]}

    if state["foreign"]:
        return stop("events for items outside this batch: " + ", ".join(sorted(state["foreign"])))
    if not state["authorized"]:
        return wait("Ken has not authorized executing this batch")
    if state["findings"]:
        return stop("reconciliation findings: " + ", ".join(sorted({str(f) for f in state["findings"]})))
    if state["stopped"]:
        unreconciled = (state["charged_days"] | state["uncertain_days"]) - state["clean_days"]
        if not state["resumed_after_stop"]:
            return stop("emergency stop: " + state["stopped"])
        if unreconciled:
            return wait("resume needs clean reconciliation for " + ", ".join(sorted(unreconciled)))
    if state["uncertain_days"]:
        return wait("uncertain attempt outcome on " + ", ".join(sorted(state["uncertain_days"])) + ": wait for the daily cost reconciliation")
    if state["billed"] > share:
        return stop("billed cents exceed the batch share")

    if canary not in items:
        return stop("canary plate not admitted in the plan")
    price = items[canary]["cents_per_attempt"]
    if state["canary_billed"] is None:
        if state["attempts"].get(canary, 0) >= items[canary]["attempts_allowed"]:
            return stop("canary attempts exhausted without a settled answer")
        return {"action": "send", "item": canary, "attempt": state["attempts"].get(canary, 0) + 1, "billed_cents": state["billed"], "canary": True}
    outcome, cents = state["canary_billed"]
    if outcome != ACCEPTED:
        return stop("canary answer refused")
    if cents * 2 > price:
        return stop(f"canary billed {cents} cents, above half the planning price ({price})")
    if canary not in state["approved"]:
        if canary in state["rejected"]:
            return stop("canary plate rejected")
        return wait("canary plate needs reviewer certification and Ken's approval" if canary in state["certified"]
                    else "canary plate needs reviewer certification")

    order = sorted(items, key=lambda i: (items[i]["kind"] != "plate", i))
    for iid in order:
        it = items[iid]
        if iid in state["approved"] or iid in state["accepted"] and iid not in state["rejected"]:
            continue
        if it["kind"] == "vehicle" and canary not in state["approved"]:
            return wait("vehicles need the approved straight-on plate")
        if it["kind"] == "vehicle" and any(items[p]["kind"] == "plate" and p not in state["approved"]
                                           and state["attempts"].get(p, 0) < items[p]["attempts_allowed"] for p in items):
            return wait("every plate of the batch approved or out of attempts before vehicles")
        used = state["attempts"].get(iid, 0)
        if used >= it["attempts_allowed"]:
            continue
        if state["billed"] + it["cents_per_attempt"] > share:
            return stop("next attempt would exceed the batch share")
        return {"action": "send", "item": iid, "attempt": used + 1, "billed_cents": state["billed"], "canary": False}
    pending = [i for i in items if i in state["accepted"] and i not in state["approved"] | state["rejected"]]
    if pending:
        return wait("review and decision pending for " + ", ".join(sorted(pending)))
    return {"action": "done", "billed_cents": state["billed"],
            "failed_items": sorted(i for i in items if i not in state["approved"])}


def main(argv=None):
    ap = argparse.ArgumentParser(description="Print the next permitted step of one OEM pilot batch.")
    ap.add_argument("--plan", required=True, help="admitted batch plan JSON")
    ap.add_argument("--events", required=True, help="JSON list of events so far")
    ap.add_argument("--oem", required=True)
    args = ap.parse_args(argv)
    with open(args.plan) as f:
        plan = json.load(f)
    with open(args.events) as f:
        events = json.load(f)
    if isinstance(events, dict):
        events = events["events"]
    print(json.dumps(next_step(plan, events, args.oem), sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())

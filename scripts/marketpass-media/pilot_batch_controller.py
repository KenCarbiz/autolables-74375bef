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
"""

import argparse
import json
import re
import sys


ACCEPTED, REFUSED, UNCERTAIN = "accepted", "refused", "uncertain"
DAY = re.compile(r"\d{4}-\d{2}-\d{2}")
SHA = re.compile(r"[0-9a-f]{64}")
TYPES = {"authorize", "emergency-stop", "resume", "attempt", "reconciled", "certified", "approved", "rejected"}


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
    canary = f"plate-{oem}-straight-on"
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

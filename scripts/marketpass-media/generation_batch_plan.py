"""Deterministic generation batch planning and estimated-versus-actual cost
reconciliation. Planning and reconciliation only: nothing here dispatches,
spends or approves. The database authorization, budget and settlement ledger
(proposed 185000, 230000, 250000) remain the enforcing authority; this plan is
what an owner reviews before authorizing, and what the settlement export is
reconciled against afterwards.
"""
import hashlib
import json
import re

SCHEMA = "mp-generation-batch-plan-v1"
KINDS = ("plate", "vehicle")
SHA = re.compile(r"[0-9a-f]{64}")
MAX_CENTS = 2 ** 53 - 1
TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")


def canonical_digest(value):
    raw = json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode("ascii")
    return hashlib.sha256(raw).hexdigest()


def _int(v, name, low=0):
    if type(v) is not int or not low <= v <= MAX_CENTS:
        raise ValueError(name + " must be an integer in [" + str(low) + ", 2^53)")
    return v


def _token(v):
    return isinstance(v, str) and TOKEN.fullmatch(v) is not None


def _authorization(a):
    keys = {"id", "kind", "max_total_cents", "max_per_attempt_cents", "max_attempts_per_item", "max_attempts_total", "max_items"}
    if not isinstance(a, dict) or set(a) != keys or a["kind"] not in KINDS or not _token(a["id"]):
        raise ValueError("authorization shape")
    for k in keys - {"id", "kind"}:
        _int(a[k], k, 1)
    return a


def _price(p):
    if not isinstance(p, dict) or set(p) != {"provider", "model", "source_sha256", "cents_per_attempt"}:
        raise ValueError("price shape")
    if not SHA.fullmatch(str(p["source_sha256"])) or not isinstance(p["cents_per_attempt"], dict) \
            or set(p["cents_per_attempt"]) != set(KINDS):
        raise ValueError("price evidence")
    for k in KINDS:
        _int(p["cents_per_attempt"][k], "cents_per_attempt." + k, 1)
    return p


def plan(items, authorizations, price):
    """Admit ready items per authorization in a fixed order while every admitted
    item's worst case (all attempts at the per-attempt price) still fits the
    authorization. Ordering, admission and keys depend only on the inputs, so
    the same inputs always give the same plan digest. When the authorization's
    total attempt cap runs low, a later item is admitted with fewer attempts
    (attempts_allowed), never more."""
    price = _price(price)
    auths = {}
    for a in authorizations:
        a = _authorization(a)
        if a["kind"] in auths:
            raise ValueError("one authorization per kind")
        auths[a["kind"]] = a
    seen, ready, excluded = set(), [], []
    for it in items:
        if not isinstance(it, dict) or set(it) != {"kind", "id", "spec_sha256", "status"} or it["kind"] not in KINDS:
            raise ValueError("item shape")
        if not _token(it["id"]) or not isinstance(it["spec_sha256"], str) or not SHA.fullmatch(it["spec_sha256"]):
            raise ValueError("item identity")
        key = (it["kind"], it["id"])
        if key in seen:
            raise ValueError("duplicate item " + it["id"])
        seen.add(key)
        if it["status"] != "ready":
            excluded.append({"kind": it["kind"], "id": it["id"], "reason": "not-ready:" + str(it["status"])})
        elif it["kind"] not in auths:
            excluded.append({"kind": it["kind"], "id": it["id"], "reason": "no-authorization-for-kind"})
        else:
            ready.append(it)
    ready.sort(key=lambda it: (it["kind"], it["id"], it["spec_sha256"]))
    admitted, totals = [], {}
    for kind, a in sorted(auths.items()):
        cents = price["cents_per_attempt"][kind]
        if cents > a["max_per_attempt_cents"]:
            excluded += [{"kind": it["kind"], "id": it["id"], "reason": "price-above-per-attempt-cap"} for it in ready if it["kind"] == kind]
            totals[kind] = {"authorization_id": a["id"], "items": 0, "attempts": 0, "expected_cents": 0, "worst_case_cents": 0,
                            "max_total_cents": a["max_total_cents"]}
            continue
        attempts_each = min(a["max_attempts_per_item"], a["max_attempts_total"])
        n_items = attempts = worst = 0
        for it in (x for x in ready if x["kind"] == kind):
            per = min(attempts_each, a["max_attempts_total"] - attempts)
            reason = None
            if n_items >= a["max_items"]:
                reason = "deferred-item-cap"
            elif per < 1:
                reason = "deferred-attempt-cap"
            elif worst + per * cents > a["max_total_cents"]:
                reason = "deferred-ceiling"
            if reason:
                excluded.append({"kind": kind, "id": it["id"], "reason": reason})
                continue
            item_key = canonical_digest([SCHEMA, a["id"], kind, it["id"], it["spec_sha256"]])
            admitted.append({"kind": kind, "id": it["id"], "spec_sha256": it["spec_sha256"], "authorization_id": a["id"],
                             "attempts_allowed": per, "cents_per_attempt": cents, "expected_cents": cents,
                             "worst_case_cents": per * cents,
                             "dispatch_keys": [canonical_digest([item_key, n]) for n in range(1, per + 1)]})
            n_items, attempts, worst = n_items + 1, attempts + per, worst + per * cents
        totals[kind] = {"authorization_id": a["id"], "items": n_items, "attempts": attempts, "expected_cents": n_items * cents,
                        "worst_case_cents": worst, "max_total_cents": a["max_total_cents"]}
    excluded.sort(key=lambda e: (e["kind"], e["id"]))
    body = {"schema": SCHEMA, "price": price, "authorizations": [auths[k] for k in sorted(auths)], "items": admitted,
            "excluded": excluded, "totals": totals,
            "worst_case_cents": sum(t["worst_case_cents"] for t in totals.values()),
            "dispatch_authorized": False}
    return {**body, "plan_sha256": canonical_digest(body)}


def _expected_keys(batch):
    out = {}
    for it in batch["items"]:
        item_key = canonical_digest([SCHEMA, it["authorization_id"], it["kind"], it["id"], it["spec_sha256"]])
        keys = [canonical_digest([item_key, n]) for n in range(1, it["attempts_allowed"] + 1)]
        if keys != it["dispatch_keys"]:
            raise ValueError("plan dispatch keys do not derive from the plan")
        for n, key in enumerate(keys, 1):
            out[key] = (it, n)
    return out


def reconcile(batch, settlements):
    """Estimated versus actual: every settled charge must belong to a planned
    attempt, be settled once, stay within the per-attempt price and the item's
    and authorization's worst case. Anything else is a finding, never adjusted.
    Every well-formed charge counts toward the totals, duplicates included."""
    keys = {"schema", "price", "authorizations", "items", "excluded", "totals", "worst_case_cents", "dispatch_authorized", "plan_sha256"}
    if not isinstance(batch, dict) or set(batch) != keys or batch["schema"] != SCHEMA or batch["dispatch_authorized"] is not False:
        raise ValueError("not a batch plan")
    try:
        if canonical_digest({k: v for k, v in batch.items() if k != "plan_sha256"}) != batch["plan_sha256"]:
            raise ValueError("plan digest mismatch")
        owner = _expected_keys(batch)
    except (KeyError, TypeError) as e:
        raise ValueError("plan shape") from e
    if not isinstance(settlements, list):
        raise ValueError("settlements must be a list")
    findings, per_item, used, unplanned = [], {}, set(), 0
    for i, s in enumerate(settlements):
        if not isinstance(s, dict) or set(s) != {"dispatch_key", "cents", "settled_via"} or s["settled_via"] not in ("completion", "release") \
                or not isinstance(s["dispatch_key"], str):
            findings.append({"row": i, "finding": "settlement-shape"})
            continue
        if type(s["cents"]) is not int or not 0 <= s["cents"] <= MAX_CENTS:
            findings.append({"row": i, "finding": "settlement-cents"})
            continue
        key = s["dispatch_key"]
        if key in used:
            findings.append({"row": i, "finding": "settled-twice", "dispatch_key": key, "cents": s["cents"]})
        used.add(key)
        if key not in owner:
            findings.append({"row": i, "finding": "unplanned-charge", "dispatch_key": key, "cents": s["cents"]})
            unplanned += s["cents"]
            continue
        it, n = owner[key]
        if s["cents"] > it["cents_per_attempt"]:
            findings.append({"row": i, "finding": "above-estimated-price", "id": it["id"], "attempt": n,
                             "estimated_cents": it["cents_per_attempt"], "actual_cents": s["cents"]})
        r = per_item.setdefault((it["kind"], it["id"]), {"kind": it["kind"], "id": it["id"], "attempts_settled": 0,
                                                       "actual_cents": 0, "expected_cents": it["expected_cents"],
                                                       "worst_case_cents": it["worst_case_cents"]})
        r["attempts_settled"] += 1
        r["actual_cents"] += s["cents"]
    rows = sorted(per_item.values(), key=lambda r: (r["kind"], r["id"]))
    for r in rows:
        r["variance_cents"] = r["actual_cents"] - r["expected_cents"]
        if r["actual_cents"] > r["worst_case_cents"]:
            findings.append({"finding": "item-above-worst-case", "id": r["id"]})
    for kind, t in batch["totals"].items():
        actual = sum(r["actual_cents"] for r in rows if r["kind"] == kind)
        if actual > t["max_total_cents"]:
            findings.append({"finding": "authorization-ceiling-exceeded", "kind": kind, "actual_cents": actual})
    return {"plan_sha256": batch["plan_sha256"], "items": rows, "findings": findings,
            "expected_cents": sum(t["expected_cents"] for t in batch["totals"].values()),
            "actual_cents": sum(r["actual_cents"] for r in rows) + unplanned,
            "status": "reconciled" if not findings else "findings"}

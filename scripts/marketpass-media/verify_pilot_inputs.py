"""Verify the files a pilot plate runner acts on, with the same canonical
digest that produced them: the manifest, the frozen prompts and the batch plan.
The plan's money bounds must be exactly the manifest batch's authorizations,
and every plan item must be an item of that batch with the same specification.
Prints {"ok": true} or {"ok": false, "reason": ...}; exit code 0 or 1.
"""
import argparse
import json
import sys
from pathlib import Path

# The runner starts this with python -I, which leaves the script's own folder
# off sys.path; the helper it needs sits next to it in the repository.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from generation_batch_plan import canonical_digest  # noqa: E402
from pilot_generation_manifest import AUTHORIZATIONS, OEMS, _share  # noqa: E402

# Owner approvals of 2026-12-15: plates $20 + vehicles $40 = $60 for the pilot.
OWNER_CEILING_CENTS = 6000


def verify(manifest, prompts, plan=None, oem=None):
    body = {k: v for k, v in manifest.items() if k != "manifest_sha256"}
    if canonical_digest(body) != manifest.get("manifest_sha256"):
        return "manifest digest does not match its content"
    pbody = {k: v for k, v in prompts.items() if k != "prompts_sha256"}
    if canonical_digest(pbody) != prompts.get("prompts_sha256"):
        return "prompts digest does not match its content"
    if prompts.get("manifest_sha256") != manifest["manifest_sha256"]:
        return "prompts were built from another manifest"
    if sum(a["max_total_cents"] for a in AUTHORIZATIONS) > OWNER_CEILING_CENTS:
        return "approvals in the code exceed the owner's ceiling"
    for o in OEMS:
        if manifest.get("batches", {}).get(o, {}).get("authorizations") != [_share(a, o) for a in AUTHORIZATIONS]:
            return f"batch authorizations for {o} are not the owner-approved shares"
    for o in (OEMS if oem is None else (oem,)):
        if not isinstance(manifest.get("authorized_references", {}).get(o), list):
            return "manifest has no authorized reference list for " + o
    if plan is None:
        return None
    if oem is None:
        return "a plan needs its oem"
    batch = manifest.get("batches", {}).get(oem)
    if not batch:
        return "no batch for " + oem
    pl = {k: v for k, v in plan.items() if k != "plan_sha256"}
    if canonical_digest(pl) != plan.get("plan_sha256"):
        return "plan digest does not match its content"
    if plan.get("dispatch_authorized") is not False:
        return "plan claims dispatch authorization"
    auths = {a["kind"]: a for a in batch["authorizations"]}
    if plan.get("authorizations") != batch["authorizations"]:
        return "plan authorizations differ from the manifest batch"
    price = manifest["price_estimate"]
    if plan.get("price", {}).get("source_sha256") != canonical_digest(price) or plan["price"].get("model") != price["model"] \
            or plan["price"].get("cents_per_attempt") != price["cents_per_attempt"]:
        return "plan price differs from the manifest estimate"
    specs = {i["id"]: i["spec_sha256"] for i in manifest["plates"] + manifest["vehicle_images"]}
    open_of = {i["id"]: i.get("open_holds") for i in manifest["plates"] + manifest["vehicle_images"]}
    counts = {}
    for it in plan["items"]:
        if it["id"] not in batch["items"] or specs.get(it["id"]) != it["spec_sha256"]:
            return f"plan item {it['id']} is not this batch's item with its specification"
        if open_of.get(it["id"]) != []:
            return f"plan item {it['id']} still has open holds: " + "; ".join(h.split(":", 1)[0] for h in open_of.get(it["id"]) or ["unknown"])
        a = auths.get(it["kind"])
        if not a or it["authorization_id"] != a["id"] or it["cents_per_attempt"] != price["cents_per_attempt"][it["kind"]] \
                or not 1 <= it["attempts_allowed"] <= a["max_attempts_per_item"] or it["worst_case_cents"] != it["attempts_allowed"] * it["cents_per_attempt"]:
            return f"plan item {it['id']} exceeds or misstates its authorization"
        c = counts.setdefault(it["kind"], [0, 0, 0])
        c[0], c[1], c[2] = c[0] + 1, c[1] + it["attempts_allowed"], c[2] + it["worst_case_cents"]
    if set(plan.get("totals", {})) != set(auths):
        return "plan totals do not cover exactly the batch authorizations"
    for kind, t in plan["totals"].items():
        a = auths[kind]
        n, att, worst = counts.get(kind, [0, 0, 0])
        if t.get("authorization_id") != a["id"] or t.get("max_total_cents") != a["max_total_cents"] \
                or t.get("items") != n or t.get("attempts") != att or t.get("worst_case_cents") != worst:
            return f"plan totals for {kind} differ from its items or its authorization"
        if n > a["max_items"] or att > a["max_attempts_total"] or worst > a["max_total_cents"]:
            return f"plan for {kind} exceeds its authorization"
    if plan.get("worst_case_cents") != sum(t["worst_case_cents"] for t in plan["totals"].values()):
        return "plan worst case does not add up"
    return None


def main(argv=None):
    ap = argparse.ArgumentParser()
    for k in ("manifest", "prompts"):
        ap.add_argument("--" + k, required=True)
    for k in ("plan", "oem"):
        ap.add_argument("--" + k)
    a = ap.parse_args(argv)
    load = lambda p: json.load(open(p))
    reason = verify(load(a.manifest), load(a.prompts), load(a.plan) if a.plan else None, a.oem)
    print(json.dumps({"ok": reason is None, "reason": reason}))
    return 0 if reason is None else 1


if __name__ == "__main__":
    sys.exit(main())

"""Validate the registered generator, independent reviewer and owner accounts against account-requirements-v1.json.

Reads the reviewer registry (an unverified mirror of the server's grants) and reports, per role, what is unmet. A role
is met only by an active registered account with an immutable id; the reviewer also needs an unexpired, unrevoked grant
from the owner, at most 90 days long, covering the scopes of the requested scope (first image or full catalog). The
three accounts must be different. Even when the mirror satisfies every requirement, the server confirms each account
with the confirmation queries before any step runs; this module never creates, approves or certifies an account.
"""
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "photographic"))
import identity as ID  # noqa: E402

REQUIREMENTS = HERE / "account-requirements-v1.json"
REGISTRY = HERE / "photographic" / "reviewer-registry-v1.json"
SCOPES = ("first_image", "full_catalog")


def _when(v):
    try:
        t = datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else None


def load_requirements(path=REQUIREMENTS):
    r = json.loads(Path(path).read_text())
    if r.get("schema") != "mp-account-requirements-v1" or set(r.get("roles", {})) != {"owner", "reviewer", "generator"}:
        raise ValueError("account requirements")
    return r


def validate(registry=None, requirements=None, scope="first_image", now=None):
    if scope not in SCOPES:
        raise ValueError("scope")
    reg = json.loads(REGISTRY.read_text()) if registry is None else registry
    req = load_requirements() if requirements is None else requirements
    now = now or datetime.now(timezone.utc)
    entries = {a.get("account_id"): a for a in reg.get("accounts") or [] if ID.is_account_id(a.get("account_id"))}
    active = {k for k, a in entries.items() if a.get("status") == "active"}
    roles = reg.get("roles") or {}
    ids = {"owner": roles.get("owner_approval_id"), "reviewer": roles.get("reviewer_id"), "generator": roles.get("generator_id")}
    separation = []
    present = [v for v in ids.values() if ID.is_account_id(v)]
    if len(set(present)) < len(present):
        separation.append("owner, reviewer and generator must be three different accounts")
    out = {}
    for role, rid in ids.items():
        unmet = []
        if not ID.is_account_id(rid):
            unmet.append(f"no {role} account id in the registry roles")
        elif rid not in active:
            unmet.append(f"the {role} account is not a registered active account")
        elif entries[rid].get("role") != role:
            unmet.append(f"the {role} account's registry entry does not name the role {role}")
        out[role] = {"account_id": rid if ID.is_account_id(rid) else None, "unmet": unmet}
    rv = out["reviewer"]
    if not rv["unmet"]:
        g = entries[ids["reviewer"]].get("grant") or {}
        need = set(req["roles"]["reviewer"]["scopes"][scope])
        start, end = _when(g.get("granted_at")), _when(g.get("expires_at"))
        if g.get("granted_by") != ids["owner"] or not ID.is_account_id(g.get("granted_by")):
            rv["unmet"].append("the reviewer grant was not made by the owner account")
        if start is None or end is None or end <= now or end > start + timedelta(days=90) or start > now:
            rv["unmet"].append("the reviewer grant is not current or is longer than 90 days")
        if g.get("revoked_at"):
            rv["unmet"].append("the reviewer grant is revoked")
        if not need <= set(g.get("scopes") or []):
            rv["unmet"].append("the reviewer grant does not cover " + ", ".join(sorted(need - set(g.get("scopes") or []))))
    satisfied = not separation and all(not r["unmet"] for r in out.values())
    return {"scope": scope, "roles": out, "separation": separation, "satisfied": satisfied,
            "server_confirmation_required": True,
            "confirmation_queries": [req["confirmation_queries"][i] for i in req["confirmation_query_scope"][scope]],
            "standing": "a mirror check only; the server confirms every account before any step runs; nothing is created here"}


def unmet(result):
    return [f"{role}: {u}" for role, r in result["roles"].items() for u in r["unmet"]] + result["separation"]


if __name__ == "__main__":
    r = validate(scope=sys.argv[1] if len(sys.argv) > 1 else "first_image")
    print(json.dumps({"satisfied": r["satisfied"], "unmet": unmet(r)}, indent=1))
    sys.exit(0 if r["satisfied"] else 3)

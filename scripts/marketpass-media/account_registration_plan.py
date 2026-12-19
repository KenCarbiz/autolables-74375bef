"""Dry-run validator for a proposed owner, reviewer and generator registration (nothing is created or executed).

Takes a proposal (see account-registration-proposal-template-v1.json), checks it against account-requirements-v1.json
and the reviewer provisioning function's own argument rules (supabase/proposed/20261216270000_marketpass_reviewer_
provisioning.sql), and renders the exact SQL Ken would run once the hosted migrations are approved, plus the mirror
entries for reviewer-registry-v1.json and the server confirmation queries. It never connects to a database, never
creates an account and never invents an id: placeholders such as <owner id> are accepted only with allow_placeholders
and then only produce a template. Standard library only.
"""
import copy
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import account_requirements as AR  # noqa: E402

ID = AR.ID
PLACEHOLDER = re.compile(r"<(owner|reviewer|generator) id>")
NIL = "00000000-0000-0000-0000-000000000000"
REVIEWER_SCOPES = ("artwork-engineering-certification", "camera-calibration-certification", "oem-evidence-review", "qc-control-certification")
ROLE_KEYS = (("owner", "owner_id"), ("reviewer", "reviewer_id"), ("generator", "generator_id"))


def _sql_text(s):
    return "'" + str(s).replace("'", "''") + "'"


def check(proposal, scope="first_image", now=None, allow_placeholders=False):
    if scope not in AR.SCOPES:
        raise ValueError("scope")
    now = now or datetime.now(timezone.utc)
    req = AR.load_requirements()
    errors, placeholders, ids = [], [], {}
    for role, key in ROLE_KEYS:
        v = proposal.get(key)
        if isinstance(v, str) and PLACEHOLDER.fullmatch(v) and v == f"<{role} id>":
            placeholders.append(key)
            if not allow_placeholders:
                errors.append(f"{key} is still the placeholder {v}; no id may be invented")
        elif not ID.is_account_id(v) or v == NIL:
            errors.append(f"{key} must be a canonical lowercase auth.users UUID (not the nil UUID)")
        else:
            ids[role] = v
    if len(set(ids.values())) < len(ids):
        errors.append("owner, reviewer and generator must be three different accounts")
    rv = proposal.get("reviewer") or {}
    purpose = rv.get("purpose")
    if not isinstance(purpose, str) or not 10 <= len(purpose.strip()) <= 500:
        errors.append("reviewer.purpose must be 10 to 500 characters")
    scopes = rv.get("scopes")
    if not isinstance(scopes, list) or not scopes or not all(isinstance(s, str) for s in scopes) or not set(scopes) <= set(REVIEWER_SCOPES):
        errors.append("reviewer.scopes must be a non-empty subset of " + ", ".join(REVIEWER_SCOPES))
        scopes = []
    else:
        missing = set(req["roles"]["reviewer"]["scopes"][scope]) - set(scopes)
        if missing:
            errors.append(f"reviewer.scopes does not cover the {scope} scopes: " + ", ".join(sorted(missing)))
    exp_raw = rv.get("expires_at")
    exp = AR._when(exp_raw)
    if isinstance(exp_raw, str) and exp_raw.startswith("<"):
        placeholders.append("reviewer.expires_at")
        if not allow_placeholders:
            errors.append("reviewer.expires_at is still a placeholder")
    elif exp is None:
        errors.append("reviewer.expires_at must be an ISO-8601 timestamp with a UTC offset")
    elif exp <= now or exp > now + timedelta(days=90):
        errors.append("reviewer.expires_at must be in the future and within 90 days of now")
    out = {"scope": scope, "ok": not errors, "ready_to_run": not errors and not placeholders, "errors": errors, "placeholders": sorted(set(placeholders)),
           "executes_nothing": True, "standing": "a dry run: nothing is created, executed or certified; the server confirms every account before any step runs"}
    shown = {role: ids.get(role, f"<{role} id>") for role, _ in ROLE_KEYS}
    steps = []
    for st in req["provisioning_on_proposed_sql"]:
        sql = st["sql"]
        if sql:
            sql = sql.replace("<owner id>", shown["owner"]).replace("<reviewer id>", shown["reviewer"])
            if st["step"] == 4:
                st = dict(st, who=st["who"] + "; run as an RPC call from the owner's authenticated session (it uses auth.uid() via mp_admin_require_super), NOT from the SQL editor as postgres")
                arr = ",".join(_sql_text(s) for s in sorted(set(scopes)))
                when = _sql_text(exp.astimezone(timezone.utc).isoformat()) + "::timestamptz" if exp else "<expires_at>"
                sql = f"SELECT public.mp_provision_reviewer({_sql_text(shown['reviewer'])},{_sql_text((purpose or '<purpose>').strip())},ARRAY[{arr}],{when});"
        steps.append({"step": st["step"], "who": st["who"], "sql": sql, **({"action": st["action"]} if st.get("action") else {})})
    out["steps"] = steps
    out["confirmation_queries"] = [q.replace("<owner id>", shown["owner"]).replace("<reviewer id>", shown["reviewer"]).replace("<generator id>", shown["generator"])
                                   for q in (req["confirmation_queries"][i] for i in req["confirmation_query_scope"][scope])]
    if not errors and not placeholders:
        reg = {"accounts": [{"account_id": ids["generator"], "status": "active", "role": "generator"},
                            {"account_id": ids["owner"], "status": "active", "role": "owner"},
                            {"account_id": ids["reviewer"], "status": "active", "role": "reviewer",
                             "grant": {"granted_by": ids["owner"], "scopes": sorted(set(scopes)), "granted_at": now.isoformat(), "granted_at_note": "dry-run time; replace with the server row's granted_at", "expires_at": exp.isoformat()}}],
               "roles": {"generator_id": ids["generator"], "owner_approval_id": ids["owner"], "reviewer_id": ids["reviewer"]}}
        # The grant must satisfy the existing mirror validator; granted_at is mirrored from the server row after step 4.
        check_reg = copy.deepcopy(reg)
        v = AR.validate(check_reg, scope=scope, now=now + timedelta(seconds=1))
        if not v["satisfied"]:
            out["ok"] = False
            out["errors"] += AR.unmet(v)
        out["registry_mirror_preview"] = reg
    return out


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = {a for a in sys.argv[1:] if a.startswith("--")}
    path = Path(args[0]) if args else HERE / "account-registration-proposal-template-v1.json"
    r = check(json.loads(path.read_text()), scope=args[1] if len(args) > 1 else "first_image", allow_placeholders="--template" in flags)
    print(json.dumps(r, indent=1))
    sys.exit(0 if r["ok"] else 3)

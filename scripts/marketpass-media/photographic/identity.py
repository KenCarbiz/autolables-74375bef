"""Reviewer, measurer, generator and owner identity by immutable account id.

Display names are never compared. An identity is a canonical lowercase UUID (the auth.users id that the
SQL reviewer grants in supabase/proposed/20261216270000_marketpass_reviewer_provisioning.sql are keyed on)
and must be present in the reviewer registry, reviewer-registry-v1.json, which mirrors those grants.
"""
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def is_account_id(v):
    return isinstance(v, str) and bool(UUID.fullmatch(v))


def load_accounts(path=None):
    """Registered ACTIVE account ids. An entry needs status "active"; "revoked", missing or any other status is refused."""
    doc = json.loads((Path(path) if path else HERE / "reviewer-registry-v1.json").read_text())
    return frozenset(a["account_id"] for a in doc.get("accounts", []) if is_account_id(a.get("account_id")) and a.get("status") == "active")


def load_roles(path=None):
    """The registry's generator and owner-approval account ids; absent roles are None, which no gate accepts."""
    doc = json.loads((Path(path) if path else HERE / "reviewer-registry-v1.json").read_text())
    r = doc.get("roles") or {}
    return {k: (r.get(k) if is_account_id(r.get(k)) else None) for k in ("generator_id", "owner_approval_id")}


def separated(ids, accounts):
    """True only when every id is a registered account id and all ids are different."""
    ids = list(ids)
    return bool(ids) and all(is_account_id(i) and i in accounts for i in ids) and len(set(ids)) == len(ids)

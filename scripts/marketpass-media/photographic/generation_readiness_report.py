"""Machine-checkable generation readiness: first background generation per layout, and the full catalog.

Every requirement is listed as satisfied or blocked, with the exact evidence or authorization that blocks it and who must
supply it (claude, chatgpt, external evidence, ken). Generation is permitted for a scope only when nothing in that scope is
blocked, and generation_authorized stays false in this build whatever the report says. The historical fingerprint
coverage blocker fails closed: it is satisfied only by a fingerprint for every pinned historical digest. A virtual
calibration result is listed for information and never satisfies any requirement here.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import identity as ID  # noqa: E402
import account_requirements as AR  # noqa: E402

SCHEMA = "mp-generation-readiness-report-v1"
OUT = HERE.parent / "out" / "generation-readiness-report-v1.json"
OWNERS = ("claude", "chatgpt", "external-evidence", "ken")
# Who supplies the evidence for each layout requirement of the ledger.
LEDGER_OWNER = {"G1": "external-evidence", "G2": "ken", "G3": "external-evidence", "G4": "external-evidence", "G5": "external-evidence",
                "G6": "claude", "G7": "external-evidence", "G8": "external-evidence", "G9": "external-evidence", "G10": "external-evidence",
                "P1": "claude", "P2": "claude", "P3": "external-evidence", "P4": "ken"}
MODELS = ("QX60", "QX65", "QX80")
FIRST_IMAGE = "MP-G01"
CALIBRATION_OWNER = {"V5": "external-evidence", "V6": "ken", "V7": "ken"}


def req(rid, ok, owner, blocking=None):
    assert owner in OWNERS
    return {"id": rid, "status": "satisfied" if ok else "blocked", "owner": owner, **({"blocking": blocking} if not ok else {})}


def load_inputs():
    """Everything the report reads, from committed files and code. Tests replace parts of this to prove the report is not a constant."""
    import historical_set as HS
    ledger = json.loads((HERE / "out" / "six-layout-authority-v1.json").read_text())
    manifest = json.loads((HERE.parent / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
    recovery = json.loads((HERE.parent / "out" / "historical-asset-recovery-manifest-v1.json").read_text())
    reg = json.loads((HERE / "reviewer-registry-v1.json").read_text())
    calib_path = HERE.parent / "out" / "virtual-layout-calibration-v1.json"
    calib = json.loads(calib_path.read_text()) if calib_path.exists() else {"layouts": {}}
    return {"ledger": ledger, "fingerprints": HS.load_historical_fingerprints(), "historical": sorted(HS.load_full_historical()),
            "bytes_not_received": recovery["summary"]["bytes_never_received"],
            "provenance_risks": recovery.get("provenance_risks", []), "accounts": sorted(ID.load_accounts()), "roles": ID.load_roles(),
            "registry_accounts": len(reg.get("accounts") or []),
            "account_check": AR.validate(reg, scope="first_image"), "account_check_full": AR.validate(reg, scope="full_catalog"), "missing_evidence": manifest["missing_evidence"],
            "verified_configurations": manifest["verified_configurations"], "completed_coverage": manifest["completed_coverage"]["count"],
            "owner_spend_authorization": None, "worker_lineage_gate_required": worker_gate_required(),
            "master_sheet": False, "super_admin_coverage": False, "sql_cr_profiles": sql_has_cr_profiles(), "sql_steering_scoped": sql_steering_scoped(),
            "calibration": {lid: L["calibration_render_eligible"]["calibration_render_eligible"] for lid, L in calib.get("layouts", {}).items()},
            "calibration_unmet": {lid: [r for r in L["calibration_render_eligible"]["requirements"] if not r["met"]] for lid, L in calib.get("layouts", {}).items()}}


def sql_has_cr_profiles():
    sql = (HERE.parents[2] / "supabase" / "proposed" / "20261215220000_marketpass_photographic_design_authority.sql").read_text()
    return "cr-g01-dusk" in sql and "cr-g02-daylight" in sql


STEERING_SCOPE = ("oem", "vehicle_configuration", "photographic_profile", "calibration_revision", "approved_evidence")


REFERENCE_MARKER = "reference for chatgpt adoption"


def _strip_sql(sql):
    """SQL text without comments and string literals, so neither can satisfy a structural check."""
    out, i, n = [], 0, len(sql)
    while i < n:
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j < 0 else j
        elif sql.startswith("/*", i):
            j = sql.find("*/", i + 2)
            i = n if j < 0 else j + 2
        elif sql[i] == "'":
            j = i + 1
            while j < n and not (sql[j] == "'" and not sql.startswith("''", j)):
                j += 2 if sql.startswith("''", j) else 1
            out.append("''")
            i = j + 1
        elif sql[i] == "$":
            m = re.match(r"\$[A-Za-z_]*\$", sql[i:])
            if m:
                j = sql.find(m.group(0), i + len(m.group(0)))
                out.append(" ")
                i = n if j < 0 else j + len(m.group(0))
            else:
                out.append(sql[i])
                i += 1
        else:
            out.append(sql[i])
            i += 1
    return "".join(out)


def steering_tables(sql):
    """{table: [column names]} for every CREATE TABLE whose name contains steering_calibration, parsed outside comments and strings."""
    text = _strip_sql(sql)
    tables = {}
    for m in re.finditer(r"create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_.\"]*)\s*\(", text, re.I):
        name = m.group(1).replace('"', "").lower()
        if "steering_calibration" not in name:
            continue
        depth, j = 1, m.end()
        while j < len(text) and depth:
            depth += {"(": 1, ")": -1}.get(text[j], 0)
            j += 1
        body, parts, cur, d = text[m.end():j - 1], [], "", 0
        for ch in body:
            d += {"(": 1, ")": -1}.get(ch, 0)
            if ch == "," and d == 0:
                parts.append(cur)
                cur = ""
            else:
                cur += ch
        parts.append(cur)
        cols = []
        for part in parts:
            w = part.strip().split()
            if w and w[0].lower() not in ("constraint", "primary", "unique", "check", "foreign", "exclude", "like"):
                cols.append(w[0].replace('"', "").lower())
        tables[name] = cols
    return tables


def sql_steering_scoped(proposed_dir=None):
    """True only when an adopted proposed SQL file creates an OEM-specific steering calibration table with a column for every
    scope (named the scope or the scope plus a suffix), parsed outside comments and string literals, and the global Sport
    list in 20261215220000 has not simply been widened (an 18 deg entry there is the wrong fix). A file marked as a
    reference for ChatGPT adoption, or kept outside supabase/proposed itself, never counts: ChatGPT owns the adoption."""
    d = Path(proposed_dir) if proposed_dir else HERE.parents[2] / "supabase" / "proposed"
    base = (d / "20261215220000_marketpass_photographic_design_authority.sql").read_text()
    if "o NOT IN (12,15,20,22)" not in base:
        return False
    for f in sorted(d.glob("*.sql")):
        raw = f.read_text()
        if REFERENCE_MARKER in raw.lower():
            continue
        for cols in steering_tables(raw).values():
            if all(any(c == s or c.startswith(s + "_") for c in cols) for s in STEERING_SCOPE):
                return True
    return False


def worker_gate_required():
    """The worker refuses construction without a lineage gate (read from the source, not asserted)."""
    src = (HERE.parents[2] / "services" / "marketpass-media-storage" / "generation-worker.mjs").read_text()
    return 'if(!gateOk)throw Error("lineage gate required' in src


def shared_requirements(x):
    fp = x["fingerprints"]
    covered = len(set(fp) & set(x["historical"]))
    need = len(x["historical"])
    accounts, roles = set(x["accounts"]), x["roles"]
    parties = [roles.get("generator_id"), roles.get("owner_approval_id")]
    missing = {e["kind"] for e in x["missing_evidence"]}
    return [
        req("S1-historical-fingerprint-coverage-complete", covered >= need and need > 0, "external-evidence",
            f"{covered} of {need} historical assets fingerprinted from stored bytes; {x['bytes_not_received']} assets have no digest-matched bytes; "
            "coverage fails closed until every pinned digest has a fingerprint"),
        req("S2-reviewer-generator-owner-accounts-provisioned",
            len(accounts) >= 3 and ID.separated(parties, accounts) and x["account_check"]["satisfied"], "ken",
            f"{x['registry_accounts']} registered accounts; " + "; ".join(AR.unmet(x["account_check"]) or ["generator and owner-approval ids must be distinct registered active accounts"])
            + " (account-requirements-v1.json; reviewer-registry-v1.json is an unverified mirror the server confirms)"),
        req("S3-worker-lineage-gate-required", x["worker_lineage_gate_required"], "claude", "the worker can be built without the transitive lineage gate"),
        req("S4-owner-spend-authorization", bool(x["owner_spend_authorization"]), "ken",
            "no owner authorization record (mp_generation_authorize, seven days at most) for this generation; the pilot ceiling is $60"),
        req("S5-provider-price-confirmed", "provider-price-confirmation" not in missing, "external-evidence", "provider price is an unconfirmed estimate"),
    ]


def layout_requirements(L, x):
    ge = L["readiness"]["generation_eligible"]
    out = [req(f"L-{r['id']}", r["met"], LEDGER_OWNER.get(r["id"].split("-")[0], "external-evidence"), r.get("detail") or r["id"])
           for r in L["readiness"]["planned"]["requirements"] + ge["requirements"]]
    return out


def catalog_requirements(x, ledger):
    missing = x["missing_evidence"]
    kinds = {e["kind"] for e in missing}
    verified = {c.get("model") for c in x["verified_configurations"]}
    out = [req("C1-every-layout-generation-eligible", all(L["readiness"]["generation_eligible"]["achieved"] for L in ledger["layouts"]), "external-evidence",
               ",".join(L["id"] for L in ledger["layouts"] if not L["readiness"]["generation_eligible"]["achieved"]) + " not generation_eligible"),
           req("C2-verified-configuration-per-model", all(m in verified for m in MODELS), "external-evidence",
               "verified configurations: " + (",".join(sorted(m for m in verified if m)) or "none") + "; each needs an OEM document, a reviewed transcription and a pinned catalog"),
           req("C3-model-catalogs-pinned", "oem-order-guide-or-dealer-data-feed" not in kinds and "model-catalog-for-configuration" not in kinds, "external-evidence",
               "; ".join(e.get("model", e.get("vin", "")) for e in missing if e["kind"] in ("oem-order-guide-or-dealer-data-feed", "model-catalog-for-configuration"))),
           req("C4-emblem-licence", "emblem-licence" not in kinds, "external-evidence", "authorized INFINITI emblem and model-lettering artwork"),
           req("C5-every-layout-deliverable", all(L["readiness"]["deliverable"]["achieved"] for L in ledger["layouts"]), "ken",
               "independent approval, destination activation and delivery are not recorded for any layout"),
           req("C6-completed-coverage-computed-from-approved-outputs", x["completed_coverage"] > 0, "external-evidence", "completed coverage is 0"),
           req("C11-reviewer-grant-covers-every-certification-scope", x["account_check_full"]["satisfied"], "ken",
               "; ".join(AR.unmet(x["account_check_full"])) or "the reviewer grant must cover every scope"),
           req("C12-historical-bytes-on-a-pinned-ref", not x.get("provenance_risks"), "ken",
               "; ".join(r["risk"] + ": " + r["action"] for r in x.get("provenance_risks", [])) or "historical byte provenance"),
           req("C7-master-visual-authority-sheet", x.get("master_sheet", False), "chatgpt", "the master visual authority sheet is owned by ChatGPT and is not in this branch"),
           req("C8-super-admin-coverage-integration", x.get("super_admin_coverage", False), "chatgpt",
               "Super Admin coverage and final integration of the proposed SQL are owned by ChatGPT"),
           req("C9-customer-room-per-layout-camera-profile-in-sql", x.get("sql_cr_profiles", False), "chatgpt",
               "the proposed photographic design SQL accepts only cr-independent for Customer Room compositions; cr-g01-dusk and cr-g02-daylight need SQL support"),
           req("C10-oem-scoped-steering-calibration-authority", x.get("sql_steering_scoped", False), "chatgpt",
               "the proposed SQL accepts Sport steering of 12, 15, 20 or 22 deg from one global list; the owner's INFINITI Sport target (18 deg) "
               "needs a proposed OEM-specific steering calibration authority scoped by " + ", ".join(STEERING_SCOPE)
               + " (independently approved), not an 18 deg entry in the global list")]
    return out


def evaluate(x):
    ledger = x["ledger"]
    shared = shared_requirements(x)
    layouts = {}
    for L in ledger["layouts"]:
        reqs = shared + layout_requirements(L, x)
        blocked = [r for r in reqs if r["status"] == "blocked"]
        layouts[L["id"]] = {"first_background_generation": {"requirements": reqs, "permitted": not blocked, "blocked_by": [r["id"] for r in blocked]},
                            "virtual_calibration_render_eligible": bool(x["calibration"].get(L["id"])),
                            "virtual_calibration_counts_toward_generation": False}
    cat = shared + [r for lid in layouts for r in layouts[lid]["first_background_generation"]["requirements"] if r["id"].startswith("L-")] + catalog_requirements(x, ledger)
    catalog = {"requirements": cat, "permitted": not [r for r in cat if r["status"] == "blocked"],
               "blocked_by": sorted({r["id"] for r in cat if r["status"] == "blocked"})}
    split = {o: sorted({r["id"] for r in cat if r["status"] == "blocked" and r["owner"] == o}) for o in OWNERS}
    first = [{"id": r["id"], "owner": r["owner"], "blocking": r.get("blocking")} for r in layouts[FIRST_IMAGE]["first_background_generation"]["requirements"]
             if r["status"] == "blocked" and r["id"].startswith("S")]
    first += [{"id": "calibration-" + r["id"], "owner": CALIBRATION_OWNER.get(r["id"].split("-")[0], "claude"), "blocking": r.get("detail") or r["id"]}
              for r in x.get("calibration_unmet", {}).get(FIRST_IMAGE, [])]
    ids = {b["id"] for b in first}
    rest = []
    for r in cat:
        if r["status"] == "blocked" and r["id"] not in ids:
            ids.add(r["id"])
            rest.append({"id": r["id"], "owner": r["owner"], "blocking": r.get("blocking")})
    separation = {"first_image": {"scope": FIRST_IMAGE + " private calibration candidate (calibration-only; its production background also needs the layout requirements listed with the full catalog)",
                                  "blockers": first,
                                  "by_owner": {o: sorted(b["id"] for b in first if b["owner"] == o) for o in OWNERS}},
                  "full_catalog_additional": {"blockers": rest, "by_owner": {o: sorted(b["id"] for b in rest if b["owner"] == o) for o in OWNERS}},
                  "rule": "the full catalog needs every first-image blocker cleared and these as well; the commissioning dry run adds the operational "
                          "preconditions (provider project, staging, live provider change, canvas, prompt, runner)"}
    body = {"schema": SCHEMA, "layouts": layouts, "full_catalog": catalog, "blockers_by_owner": split, "blocker_separation": separation,
            "historical_fingerprint_coverage": {"required": len(x["historical"]), "computed": len(set(x["fingerprints"]) & set(x["historical"])),
                                                "bytes_not_received": x["bytes_not_received"], "fail_closed": True},
            "generation_authorized": False,
            "standing": "readiness only; generation stays impossible while any blocker exists, and generation_authorized is false in this build regardless"}
    body["report_sha256"] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return body


def generation_permitted(report, layout=None):
    """True only when the scope has no blocked requirement. A calibration result is never consulted."""
    scope = report["full_catalog"] if layout is None else report["layouts"][layout]["first_background_generation"]
    return bool(scope["requirements"]) and all(r["status"] == "satisfied" for r in scope["requirements"])


def build():
    return evaluate(load_inputs())


def main():
    b = build()
    OUT.write_text(json.dumps(b, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"first_background_generation": {k: v["first_background_generation"]["permitted"] for k, v in b["layouts"].items()},
                      "full_catalog": b["full_catalog"]["permitted"], "blockers_by_owner": b["blockers_by_owner"]}, indent=1))


if __name__ == "__main__":
    main()

"""Missing-evidence report for the 2027 INFINITI catalog intake; prints, never writes.

Combines the intake record (what INFINITI publishes and what the order guide must
supply) with the configuration scope and any reviewed catalogs, so the report says
exactly what is still needed per model. Code hints are shown only as cross-checks.
"""
import json
import sys
from pathlib import Path

from import_oem_evidence import _load_dir, requirements
from oem_configuration_evidence import load_scope

INTAKE = Path(__file__).with_name("infiniti-2027-catalog-intake-v1.json")


def load_intake(path=INTAKE):
    d = json.loads(Path(path).read_text())
    if d.get("schema") != "mp-oem-catalog-intake-v1" or d.get("approved") is not False or d.get("production_eligible") is not False:
        raise ValueError("intake record invalid")
    for m in d["models"]:
        if m.get("catalog_sha256") is not None:
            raise ValueError("an intake record never pins a catalog")
        if m["code_hints"]["status"] != "unverified-hint":
            raise ValueError("code hints must stay unverified")
    return d


def report(intake, scope=None, catalogs=()):
    req = {(r["oem"], r["model_year"], r["model"]): r for r in requirements(scope, catalogs)}
    out = []
    for m in intake["models"]:
        r = req.get((intake["oem"], m["model_year"], m["model"]))
        if r is None:
            raise ValueError("model not in configuration scope: " + m["model"])
        out.append({"model": m["model"], "model_year": m["model_year"], "scope_status": r["status"],
                    "missing_evidence": r["needs"], "required_fields": intake["required_per_model"],
                    "public_oem_sources": m["public_oem_sources"], "public_grades": m["public_grades"]["names"],
                    "public_paints": m["public_paints"], "code_hints_unverified": m["code_hints"]["values"],
                    "conflicts": [x for x in (m["public_grades"].get("conflict"), m["code_hints"].get("conflict")) if x]})
    return {"schema": "mp-oem-catalog-missing-evidence-v1", "oem": intake["oem"], "models": out,
            "sources_needed": [s["kind"] for s in intake["authoritative_sources"] if s["status"] != "supplied"],
            "ingestion": intake["ingestion"], "generation_authorized": False}


if __name__ == "__main__":
    cats = [c for _, c in _load_dir(sys.argv[1])] if len(sys.argv) > 1 else ()
    print(json.dumps(report(load_intake(), load_scope(), cats), indent=1))

"""Import and validate authoritative OEM configuration evidence; fail closed.

Bridges Ken's manufacturer documents to the generation lifecycle
(20261214110000) without inventing anything:

  catalog   validate one model code catalog transcribed from an OEM order guide
            or dealer data feed; print its canonical SHA-256 and the exact
            mp_generation_pin_catalog arguments. Nothing is pinned here.
  bundles   resolve per-VIN evidence bundles (window sticker or build record
            first) against pinned catalogs; emit mp_generation_register_configuration
            arguments for verified vehicles and a hold for every other one.
  required  report, per in-scope model, what authoritative information is still
            missing before any vehicle of that model can be generated.

Every code comes verbatim from the supplied documents. No network, database,
approval, generation or delivery happens here.
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

from oem_configuration_evidence import (
    AUTHORITATIVE, canonical_digest, load_scope, resolve_identity, validate_catalog,
)

CONFIG_SCHEMA = "mp-generation-configuration-v1"
IMPORT_SCHEMA = "mp-oem-evidence-import-v1"
STICKER_FIRST = ("oem-window-sticker", "oem-build-record")
OEMS = ("infiniti", "nissan", "hyundai", "volkswagen")


def configuration_digest(result):
    """The appearance-defining configuration of a verified vehicle: its exact
    identity and confirmed exterior equipment. The VIN is excluded so vehicles
    of one configuration share one generated artwork set."""
    if not isinstance(result, dict) or result.get("verified") is not True:
        raise ValueError("identity not verified")
    return canonical_digest({"schema": CONFIG_SCHEMA, "identity": result["identity"],
                             "visible_equipment": result["visible_equipment"]})


def primary_document(bundle):
    """The authoritative document that establishes the configuration: a window
    sticker when present, else a build record."""
    for kind in STICKER_FIRST:
        for s in bundle["sources"]:
            if s["kind"] == kind:
                return s
    raise ValueError("no authoritative document")


def check_catalog(catalog, today):
    validate_catalog(catalog, today)
    if catalog["oem"] not in OEMS:
        raise ValueError("catalog oem out of program")
    sha = canonical_digest(catalog)
    return {"oem": catalog["oem"], "model_year": catalog["model_year"], "model": catalog["model"],
            "catalog_sha256": sha, "source_kind": catalog["source"]["kind"],
            "evidence_ref": "order-guide document " + catalog["source"]["document_sha256"],
            "pin_call": ["mp_generation_pin_catalog", catalog["oem"], catalog["model_year"], catalog["model"], sha,
                         catalog["source"]["kind"], "order-guide document " + catalog["source"]["document_sha256"]]}


def import_bundles(bundles, catalogs, today, scope=None, excluded=frozenset()):
    scope = load_scope() if scope is None else scope
    registrations, holds, seen = [], [], {}
    for name, b in bundles:
        result = resolve_identity(b, today, catalogs, scope)
        if result.get("verified") is not True:
            holds.append({"bundle": name, "vin": b.get("vin") if isinstance(b, dict) else None,
                          "reason": result["reason"], "detail": result.get("detail")})
            continue
        doc = primary_document(b)
        cfg = configuration_digest(result)
        if doc["document_sha256"] in excluded or cfg in excluded:
            holds.append({"bundle": name, "vin": b["vin"], "reason": "excluded-digest", "detail": None})
            continue
        ident = result["identity"]
        key = (cfg, ident["oem"])
        if key in seen:
            seen[key]["vins"].append(b["vin"])
            continue
        row = {"configuration_sha256": cfg, "oem": ident["oem"], "model_year": ident["model_year"], "model": ident["model"],
               "catalog_sha256": result["catalog_sha256"], "source_kind": doc["kind"], "source_document_sha256": doc["document_sha256"],
               "evidence_sha256": result["evidence_sha256"], "vins": [b["vin"]],
               "register_call": ["mp_generation_register_configuration", cfg, ident["oem"], ident["model_year"], ident["model"],
                                 doc["kind"], doc["document_sha256"]]}
        seen[key] = row
        registrations.append(row)
    return {"schema": IMPORT_SCHEMA, "as_of": today, "registrations": registrations, "holds": holds,
            "approved": False, "production_eligible": False}


def requirements(scope=None, catalogs=(), today=None):
    """What Ken still has to supply, per in-scope model. Never filled from memory."""
    scope = load_scope() if scope is None else scope
    pinned = {canonical_digest(c) for c in catalogs}
    out = []
    for (oem, year, model, revision), entry in sorted(scope.items()):
        needs = []
        if entry["catalog_sha256"] is None:
            needs.append("model code catalog transcribed from the " + oem.upper() + " order guide or dealer data feed for "
                         + str(year) + " " + model + " (production revision " + revision + "): trims, paint and roof paint codes, wheel codes, appearance packages, "
                         "body style, powertrain and drivetrain codes, OEM configuration codes, exterior-visible versus "
                         "non-exterior equipment codes, and the WMI list printed in that document")
            needs.append("the catalog source document itself (for its SHA-256), the reviewer and review dates")
        elif entry["catalog_sha256"] not in pinned:
            needs.append("the reviewed catalog file whose canonical SHA-256 is pinned in scope (" + entry["catalog_sha256"] + ")")
        needs.append("per-VIN window stickers (or OEM build records) for every vehicle to generate")
        out.append({"oem": oem, "model_year": year, "model": model, "production_revision": revision,
                    "status": entry["status"], "needs": needs})
    for oem in OEMS:
        if not any(r["oem"] == oem for r in out):
            out.append({"oem": oem, "model_year": None, "model": None, "production_revision": None, "status": "no-model-in-scope",
                        "needs": ["which " + oem.upper() + " models and model years are in the initial program"]})
    return out


def _load_dir(path):
    p = Path(path)
    return [(f.name, json.loads(f.read_text())) for f in sorted(p.glob("*.json"))] if p.is_dir() else []


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("catalog"); c.add_argument("file"); c.add_argument("--date", default=date.today().isoformat())
    b = sub.add_parser("bundles"); b.add_argument("dir"); b.add_argument("--catalogs", required=True)
    b.add_argument("--date", default=date.today().isoformat()); b.add_argument("--excluded", help="JSON array of excluded SHA-256 digests")
    r = sub.add_parser("required"); r.add_argument("--catalogs")
    a = ap.parse_args(argv)
    if a.cmd == "catalog":
        try:
            out = check_catalog(json.loads(Path(a.file).read_text()), date.fromisoformat(a.date))
        except (ValueError, KeyError, TypeError, json.JSONDecodeError) as e:
            print(json.dumps({"valid": False, "error": str(e)})); return 1
        print(json.dumps({"valid": True, **out}, indent=1)); return 0
    if a.cmd == "bundles":
        excluded = frozenset(json.loads(Path(a.excluded).read_text())) if a.excluded else frozenset()
        out = import_bundles(_load_dir(a.dir), [c for _, c in _load_dir(a.catalogs)], a.date, excluded=excluded)
        print(json.dumps(out, indent=1)); return 0 if not out["holds"] else 2
    print(json.dumps(requirements(catalogs=[c for _, c in _load_dir(a.catalogs)] if a.catalogs else ()), indent=1)); return 0


if __name__ == "__main__":
    sys.exit(main())

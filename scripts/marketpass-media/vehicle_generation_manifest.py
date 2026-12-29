"""Missing-artwork report and deterministic vehicle generation manifest; fail closed.

Joins three things that already exist and invents none of them:
  - the clean-start background manifest (background-generation-manifest.mjs
    --full), which fixes the native cells each OEM needs;
  - reviewed model code catalogs and per-VIN evidence, resolved by
    import_oem_evidence (window sticker first, codes verbatim);
  - the dealer's inventory conditions, so used and CPO vehicles keep their
    actual VIN photography and never enter generation.

A configuration exists only when a real vehicle's OEM documents establish it;
combinations are never expanded from catalog lists. Every manifest entry is
held: nothing here authorizes, dispatches or spends. Customer Room cells are
excluded until that destination is separately approved.
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

from import_oem_evidence import import_bundles, requirements, _load_dir
from oem_configuration_evidence import canonical_digest, load_scope

SCHEMA = "mp-vehicle-generation-manifest-v1"
CONDITIONS = {"new", "used", "cpo"}
CONTRACT = Path(__file__).with_name("composition-contract-v1.json")


def camera_for(contract=None):
    contract = contract or json.loads(CONTRACT.read_text())
    return {c["code"]: c["camera_profile"] for c in contract["compositions"]}


def generation_cells(background_manifest, cameras=None):
    """The native cells one configuration of an OEM needs: every base background
    entry outside Customer Room, once per composition it serves."""
    if background_manifest.get("schema") != "mp-background-generation-manifest-v1" or background_manifest.get("baseEntries") != 88:
        raise ValueError("background manifest invalid")
    cameras = cameras or camera_for()
    cells = {}
    for r in background_manifest["base"]:
        if r["destination"] == "customer-room":
            continue
        for code in r["compositions"]:
            cell = {"oem": r["oem"], "destination": r["destination"], "background_family": r["family"], "composition": code,
                    "camera_profile": cameras[code], "device_profile": r["deviceProfile"], "width": r["width"], "height": r["height"]}
            cell["cell_id"] = "/".join([r["oem"], r["family"], code, r["deviceProfile"]])
            cells.setdefault(r["oem"], []).append(cell)
    for v in cells.values():
        v.sort(key=lambda c: c["cell_id"])
    return cells


def build(scope, catalogs, bundles, inventory, cells, today, existing=(), excluded=frozenset()):
    conditions = {}
    for i, row in enumerate(inventory):
        if not isinstance(row, dict) or row.get("condition") not in CONDITIONS or not isinstance(row.get("vin"), str):
            raise ValueError("inventory row %d invalid" % i)
        if conditions.setdefault(row["vin"], row["condition"]) != row["condition"]:
            raise ValueError("conflicting conditions for " + row["vin"])
    new_bundles, holds = [], []
    for name, b in bundles:
        vin = b.get("vin") if isinstance(b, dict) else None
        cond = conditions.get(vin)
        if cond is None:
            holds.append({"bundle": name, "vin": vin, "reason": "condition-unknown"})
        elif cond != "new":
            holds.append({"bundle": name, "vin": vin, "reason": "used-or-cpo-retains-vin-photography"})
        else:
            new_bundles.append((name, b))
    imported = import_bundles(new_bundles, catalogs, today, scope, excluded=excluded)
    holds += [{"bundle": h["bundle"], "vin": h["vin"], "reason": h["reason"]} for h in imported["holds"]]
    have = {(e["configuration_sha256"], e["cell_id"]) for e in existing}

    missing, entries = [], []
    for reg in imported["registrations"]:
        oem_cells = cells.get(reg["oem"], [])
        gaps = [c for c in oem_cells if (reg["configuration_sha256"], c["cell_id"]) not in have]
        missing.append({"configuration_sha256": reg["configuration_sha256"], "oem": reg["oem"], "model_year": reg["model_year"],
                        "model": reg["model"], "vins": sorted(reg["vins"]), "cells_required": len(oem_cells),
                        "cells_missing": len(gaps)})
        for c in gaps:
            entries.append({"configuration_sha256": reg["configuration_sha256"], "catalog_sha256": reg["catalog_sha256"],
                            "source_document_sha256": reg["source_document_sha256"], "model_year": reg["model_year"],
                            "model": reg["model"], **{k: c[k] for k in sorted(c)},
                            "status": "held", "holds": ["generation-not-authorized", "camera-calibration-pending"]})
    entries.sort(key=lambda e: (e["oem"], e["model"], e["configuration_sha256"], e["cell_id"]))
    missing.sort(key=lambda m: (m["oem"], m["model"], m["configuration_sha256"]))
    models = [{"oem": r["oem"], "model_year": r["model_year"], "model": r["model"],
               "production_revision": r["production_revision"], "status": r["status"], "needs": r["needs"]}
              for r in requirements(scope, catalogs)]
    body = {"schema": SCHEMA, "as_of": today, "catalog_intake": models, "missing_artwork": missing,
            "holds": sorted(holds, key=lambda h: (h["reason"], str(h["vin"]), h["bundle"])), "entries": entries,
            "generation_authorized": False, "production_eligible": False, "customer_room_included": False}
    return {**body, "manifest_sha256": canonical_digest(body)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--cells", required=True, help="output of background-generation-manifest.mjs --full")
    ap.add_argument("--bundles", required=True); ap.add_argument("--catalogs", required=True)
    ap.add_argument("--inventory", required=True, help="JSON array of {vin, condition: new|used|cpo}")
    ap.add_argument("--existing", help="JSON array of {configuration_sha256, cell_id} already approved in the library")
    ap.add_argument("--excluded", help="JSON array of excluded SHA-256 digests")
    ap.add_argument("--date", default=date.today().isoformat())
    a = ap.parse_args(argv)
    cells = generation_cells(json.loads(Path(a.cells).read_text()))
    out = build(load_scope(), [c for _, c in _load_dir(a.catalogs)], _load_dir(a.bundles), json.loads(Path(a.inventory).read_text()),
                cells, a.date, json.loads(Path(a.existing).read_text()) if a.existing else (),
                frozenset(json.loads(Path(a.excluded).read_text())) if a.excluded else frozenset())
    print(json.dumps(out, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())

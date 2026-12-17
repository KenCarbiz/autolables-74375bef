"""Complete INFINITI regeneration requirement, from scratch; fail closed.

Totals what rebuilding the whole INFINITI catalog requires, joining what exists:
  - background-generation-manifest.mjs --full (native cells and held expansions);
  - per-VIN OEM document intakes (evidence/*.intake.json); a configuration
    counts only when its intake says configuration_registered is true;
  - the six-layout authority ledger (photographic/out/six-layout-authority-v1.json);
  - the pilot provider price estimate (estimate, unconfirmed).

Vehicle configurations are never expanded from catalog lists or provider
decodes. Hosted provider-decoded VINs appear only as a labelled demand ceiling.
Historical artwork never counts as coverage. Nothing is authorized, dispatched,
written to storage or spent; the $60 pilot ceiling does not cover this.
"""
import argparse
import json
import subprocess
import sys
from collections import Counter
from pathlib import Path

from oem_configuration_evidence import canonical_digest

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-infiniti-regeneration-requirement-v1"
MODELS = ["QX60", "QX65", "QX80"]
PILOT_CEILING_CENTS = 6000
MAX_ATTEMPTS = 3
# Vehicle masters per configuration: one per distinct camera and steering.
# MarketPASS dusk and daylight share the owner's standardized camera; the
# Inventory signature and sport profiles share a camera but differ in steering.
VEHICLE_MASTERS = [
    {"id": "marketpass-signature-straight", "destination": "marketpass", "camera": "mp-locked-straight", "steering": "straight",
     "compositions": ["MP-01", "MP-02", "MP-03", "MP-04"]},
    {"id": "inventory-signature-straight", "destination": "inventory", "camera": "ri-signature-straight", "steering": "straight",
     "compositions": ["RI-01", "RI-03"]},
    {"id": "inventory-sport-turned", "destination": "inventory", "camera": "ri-sport-turned", "steering": "turned",
     "compositions": ["RI-02", "RI-04"]},
    {"id": "customer-room-independent", "destination": "customer-room", "camera": "cr-independent", "steering": "straight",
     "compositions": ["CR-01", "CR-02"], "held": "customer-room-design-pending"},
]


def build(background, intakes, ledger, price, demand, model_scope):
    base = [c for c in background["base"] if c["oem"] == "infiniti"]
    exp = [c for c in background["expansions"] if c["oem"] == "infiniti"]
    families = sorted({c["family"] for c in base})
    held_dest = {"customer-room"}
    cells_by_dest = Counter(c["destination"] for c in base)
    profiles_by_dest = {d: sorted({c["deviceProfile"] for c in base if c["destination"] == d}) for d in cells_by_dest}

    def exp_kind(c):
        i = c["id"].split("#", 1)[1] if "#" in c["id"] else ""
        return i.split(":", 1)[0] or "other"

    expansions = Counter(f"{c['destination']}/{exp_kind(c)}" for c in exp)

    backgrounds = [{"family": f, "destination": next(c["destination"] for c in base if c["family"] == f),
                    "native_cells": sum(1 for c in base if c["family"] == f),
                    "held": sorted(set(background["holds"]) | ({"customer-room-design-pending"} if f.startswith("customer-room") else set()))}
                   for f in families]

    configs, pending = [], []
    for i in intakes:
        t = i.get("transcription") or {}
        st = i.get("status") or {}
        vin = t.get("vin")
        model = (t.get("title") or "").split()[2] if t.get("title") else None
        entry = {"vin": vin, "model": model, "document_sha256": i["document"]["sha256"], "title": t.get("title")}
        if st.get("configuration_registered") is True and not st.get("holds"):
            configs.append(entry)
        else:
            pending.append({**entry, "holds": st.get("holds", ["not-registered"])})

    per_config = {
        "vehicle_masters": [m["id"] for m in VEHICLE_MASTERS if "held" not in m],
        "transparent_layers": [m["id"] + ":alpha" for m in VEHICLE_MASTERS if "held" not in m],
        "compositions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d and "held" not in m)
                         for d in ("marketpass", "inventory")},
        "native_renditions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d and "held" not in m)
                              * len(profiles_by_dest.get(d, [])) for d in ("marketpass", "inventory")},
        "held_customer_room": {"vehicle_masters": 1, "transparent_layers": 1, "compositions": 2,
                               "native_renditions": 2 * len(profiles_by_dest.get("customer-room", []))},
    }
    plate_c, veh_c = price["cents_per_attempt"]["plate"], price["cents_per_attempt"]["vehicle"]
    servable_bg = [b for b in backgrounds if b["destination"] not in held_dest]

    def cost(n_configs):
        vm = n_configs * len(per_config["vehicle_masters"])
        return {"background_masters": len(servable_bg), "vehicle_masters": vm,
                "attempts": {"min": len(servable_bg) + vm, "max": MAX_ATTEMPTS * (len(servable_bg) + vm)},
                "cents": {"min": len(servable_bg) * plate_c + vm * veh_c,
                          "max": MAX_ATTEMPTS * (len(servable_bg) * plate_c + vm * veh_c)}}

    verified = cost(len(configs))
    ceiling = None
    if demand:
        vins = demand.get("provider_decoded_vins") or 0
        ceiling = {"basis": "hosted provider-decoded QX60 VINs (not OEM evidence; upper bound only, never configurations)",
                   "vins": vins, "if_each_vin_were_a_distinct_verified_configuration": cost(vins)}
        ceiling["exceeds_pilot_ceiling"] = ceiling["if_each_vin_were_a_distinct_verified_configuration"]["cents"]["min"] > PILOT_CEILING_CENTS

    layouts = {L["id"]: L["status"] for L in ledger["layouts"]}
    missing = []
    for m in model_scope:
        if m["oem"] == "infiniti" and m["catalog_sha256"] is None:
            missing.append({"kind": "oem-order-guide-or-dealer-data-feed", "model": f"{m['model_year']} {m['model']}",
                            "production_revision": m.get("production_revision")})
    for p in pending:
        missing.append({"kind": "per-vin-registration", "vin": p["vin"], "holds": p["holds"]})
    if not configs:
        missing.append({"kind": "window-sticker-or-build-record", "detail": "no INFINITI VIN has a registered configuration"})
    for lid, st in layouts.items():
        if st != "certified":
            missing.append({"kind": "photographic-certification", "layout": lid})
    if any(f["kind"] == "not-infiniti-geometry" for f in ledger["findings"]):
        missing.append({"kind": "infiniti-inventory-geometry", "detail": "Inventory specifications are measured for the Hyundai pilot; INFINITI uses the classic native family"})
    missing.append({"kind": "emblem-licence", "detail": "authorized INFINITI emblem and model-lettering artwork for the approved compositing mechanism"})
    missing.append({"kind": "provider-price-confirmation", "detail": price.get("basis")})

    body = {"schema": SCHEMA, "oem": "infiniti", "models": MODELS,
            "sources": {"background_manifest_sha256": background["manifestSha256"], "ledger_sha256": ledger["ledger_sha256"]},
            "completed_coverage": {"count": 0, "rule": "historical artwork, derivatives, backgrounds and cutouts never count"},
            "background_masters": backgrounds,
            "native_cells_by_destination": dict(sorted(cells_by_dest.items())),
            "native_profiles_by_destination": profiles_by_dest,
            "held_expansions": dict(sorted(expansions.items())),
            "vehicle_master_kinds": VEHICLE_MASTERS,
            "per_verified_configuration": per_config,
            "verified_configurations": configs, "pending_configurations": pending,
            "estimate_for_verified": verified, "demand_ceiling": ceiling,
            "price_basis": {"cents_per_attempt": price["cents_per_attempt"], "basis": price.get("basis"), "max_attempts_per_item": MAX_ATTEMPTS},
            "six_layouts": layouts, "missing_evidence": missing,
            "generation_authorized": False, "paid_dispatch": False, "historical_artwork_eligible": False,
            "pilot_ceiling_cents": PILOT_CEILING_CENTS,
            "standing": "requirement calculation only; nothing generated, dispatched or spent"}
    body["manifest_sha256"] = canonical_digest(body)
    return body


def load():
    bg = json.loads(subprocess.run(["node", str(HERE / "background-generation-manifest.mjs"), "--full"],
                                   capture_output=True, text=True, check=True).stdout)
    intakes = [json.loads(p.read_text()) for p in sorted((HERE / "evidence").glob("infiniti-*.intake.json"))]
    for i in intakes:
        for k in ("transcription", "status", "derived_without_catalog", "cross_check_against_hosted_provider_decode"):
            if isinstance(i.get(k), str):
                i[k] = json.loads(i[k])
    ledger = json.loads((HERE / "photographic" / "out" / "six-layout-authority-v1.json").read_text())
    price = json.loads((HERE / "out" / "pilot-generation-manifest-v1.json").read_text())["price_estimate"]
    snap = json.loads((HERE / "photographic" / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    scope = json.loads((HERE / "oem-configuration-scope-v1.json").read_text())["models"]
    return bg, intakes, ledger, price, snap["by_model"].get("infiniti-2027-QX60"), scope


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE / "out" / "infiniti-regeneration-requirement-v1.json"))
    a = ap.parse_args()
    m = build(*load())
    Path(a.out).write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"verified_configurations": len(m["verified_configurations"]), "pending": len(m["pending_configurations"]),
                      "estimate_for_verified": m["estimate_for_verified"], "demand_ceiling": m["demand_ceiling"],
                      "missing_evidence": len(m["missing_evidence"]), "manifest_sha256": m["manifest_sha256"]}, indent=1))


if __name__ == "__main__":
    sys.exit(main())

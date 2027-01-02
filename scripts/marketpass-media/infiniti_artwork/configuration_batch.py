"""Smallest INFINITI in-stock configuration batch and coverage report (QX60 first), from VIN-level evidence only.

A configuration enters the batch only when all of these hold for one VIN:
  - an owner-held OEM informational copy identifies the VIN (model line, paint and interior codes, options as printed);
  - the VIN is model year 2027 and its revision label is kept as printed (2027, 2027.5, 2027 MID-YEAR CHANGE);
  - the VIN is one of the pilot_candidates of the hosted read-only snapshot of 2026-12-15. That snapshot counts 41 active and 65 new
    QX60 listings and 29 provider-decoded VINs, and names 3 QX60 pilot candidates; it records no rooftop and no per-candidate active
    flag, so this is weak in-stock evidence that must be re-confirmed;
  - the printed paint code is in the trim's publicly displayed paint list and the trim has a wheel descriptor.
Everything else is listed with the evidence it is missing. Configurations are never enumerated as a paint x interior x option
product. Options are classified: appearance-affecting options visible at the locked camera (crossbars, splash guards, dark exterior
package) make a distinct hero; cabin-only or not-visible options never do. Every row stays a candidate until the evidence is
independently reviewed, so the verified count is zero; current stock must be re-confirmed before any generation.
"""
import sys
from collections import defaultdict

from common import MEDIA, OUT, digest, load, rel, write

import evidence_intake as EI  # noqa: E402

SCHEMA = "mp-infiniti-configuration-batch-v1"
SNAPSHOT = MEDIA / "photographic" / "hosted-oem-evidence-snapshot-2026-12-15.json"
LEDGER = MEDIA / "photographic" / "out" / "six-layout-authority-v1.json"
BATCH_OUT = OUT / "configuration-batch-v1.json"
HOME = "HARTE INFINITI, INC."
ORDER = {"QX60": 0, "QX65": 1, "QX80": 2}  # owner directive 2027-01-01


def marketpass_compositions():
    ledger = load(LEDGER)
    return sorted(c for L in ledger["layouts"] if L["destination"] == "marketpass" for c in L["compositions"])


def snapshot_vins():
    snap = load(SNAPSHOT)
    return {c["vin"]: {"model_key": k, "grade": c["grade"], "decoded_paint": c["paint"]} for k, m in snap["by_model"].items() for c in m.get("pilot_candidates", [])}


def evaluate(rec, trims, listed):
    p, s = rec["printed"], rec["structural_reading"]
    trim = next((t for t in trims if t["model"] == p["model"] and t["trim"] == p["trim"]), None)
    appearance = sorted({o["tag"] for o in rec["options_classified"] if o["class"] == "appearance-affecting"})
    cabin = sorted(o["name"] for o in rec["options_classified"] if o["class"] == "cabin-or-not-visible")
    missing = []
    if not str(p["title_year"]).startswith("2027"):
        missing.append(f"model year {p['title_year']} is outside the 2027 scope")
    if rec["vin"] not in listed:
        missing.append("no in-stock evidence: not a snapshot pilot candidate (dealer printed: " + p["dealer_printed"] + "); current stock must be confirmed")
    if trim is None:
        missing.append("no trim paint/wheel mapping for " + p["trim"])
    else:
        if s["paint_code"] not in trim["paint_codes"]["codes"]:
            missing.append(f"paint {s['paint_code']} is not in the displayed {p['model']} {p['trim']} paint list")
        if not trim["wheel"]["descriptor"]:
            missing.append("no wheel descriptor for the trim")
    key = {"model": p["model"], "revision": rec["revision_label"], "trim": p["trim"], "drivetrain": p["drivetrain"], "paint_code": s["paint_code"],
           "wheel": trim["wheel"]["descriptor"] if trim else None, "appearance_options": appearance}
    return {"vin": rec["vin"], "model_code": s["model_code"], "interior_code": s["interior_code"], "interior_printed": p["interior"],
            "exterior_printed": p["exterior"], "dealer_printed": p["dealer_printed"], "in_stock_evidence": listed.get(rec["vin"]),
            "appearance_key": key, "appearance_key_sha256": digest(key), "cabin_only_options_no_extra_hero": cabin,
            "trim_mapping_claims": None if trim is None else {"paint": trim["paint_codes"]["claim"], "wheel": trim["wheel"]["claim"]},
            "missing": missing, "eligible": not missing, "status": "candidate", "review": EI.REVIEW}


def build():
    docs = EI.load_all()
    trims = docs["trims"]["trims"]
    snap = snapshot_vins()
    snapshot = load(SNAPSHOT)
    listed = {v: {"source": rel(SNAPSHOT), "captured": snapshot["captured"],
                  "kind": "pilot candidate in the hosted read-only snapshot; no rooftop or per-candidate active flag recorded",
                  "model_counts": {k: snapshot["by_model"][d["model_key"]][k] for k in ("new_listings", "active_listings", "provider_decoded_vins")}}
              for v, d in snap.items()}
    rows = sorted((evaluate(r, trims, listed) for r in docs["stickers"]["owner_held"]),
                  key=lambda r: (ORDER[r["appearance_key"]["model"]], not r["eligible"], r["vin"]))
    listing = next((r for r in docs["pass4"]["records"] if r["id"] == "P4-G5-01"), None)
    for r in rows:
        if listing and r["vin"] in listing["quoted_value"]:
            r["third_party_listing"] = {"record": listing["id"], "reading": next(x.strip() for x in listing["quoted_value"].split(";") if r["vin"] in x),
                                        "source_type": listing["source_type"], "retrieved": listing["retrieved"],
                                        "caveat": "the dealer page returned 403; no Monroney was read and the paint code is unconfirmed for this listing"}
    heroes = defaultdict(list)
    for r in rows:
        if r["eligible"]:
            heroes[r["appearance_key_sha256"]].append(r["vin"])
    comps = marketpass_compositions()
    batch = [{"appearance_key": next(r["appearance_key"] for r in rows if r["appearance_key_sha256"] == k), "appearance_key_sha256": k, "vins": v,
              "marketpass_compositions": comps} for k, v in heroes.items()]
    decoded_only = [{"vin": v, "grade": d["grade"], "decoded_paint": d["decoded_paint"],
                     "missing": ["no OEM document for this VIN: a provider decode is not configuration evidence"]}
                    for v, d in sorted(snap.items()) if v not in {r["vin"] for r in rows}]
    coverage = {}
    for t in trims:
        vins = [r["vin"] for r in rows if (r["appearance_key"]["model"], r["appearance_key"]["trim"]) == (t["model"], t["trim"])]
        coverage[f"{t['model']} {t['trim']}"] = {"owner_held_vins": vins, "in_batch": [r["vin"] for r in rows if r["vin"] in vins and r["eligible"]],
                                                 "displayed_paint_codes": len(t["paint_codes"]["codes"]),
                                                 "status": "covered by a candidate" if any(r["eligible"] for r in rows if r["vin"] in vins) else "missing VIN-level in-stock evidence"}
    body = {"schema": SCHEMA, "issue": 239, "order": "QX60 first, then QX65, then QX80",
            "rule": "VIN-level OEM evidence plus trim-level paint and wheel mapping plus in-stock evidence; never a Cartesian enumeration; cabin-only options add no hero",
            "batch": batch, "batch_configurations": len(batch), "batch_hero_compositions": len(batch) * len(comps),
            "rows": rows, "provider_decoded_only": decoded_only, "coverage": coverage, "enumerated_combinations": 0,
            "counts": {"verified_configurations": 0, "candidate_configurations_in_batch": len(batch), "owner_held_vins": len(rows),
                       "rows_missing_evidence": sum(1 for r in rows if not r["eligible"]), "provider_decoded_only": len(decoded_only)},
            "stock_caveat": ("a third-party listing lookup (research pass 4) places 5N1AL1F83VC332112 at Kelly INFINITI and 5N1AL1HZ6VC346379 at George Harte "
                             "INFINITI; neither page could be read (403), so QBE and XKJ stay unconfirmed and the Hartford snapshot evidence is in question; "
                             "the Harte group can print 5N1AL1HZ6VC346379's label from its DMS"),
            "before_generation": ["independent review of each batch VIN's transcription against its original copy (or an original Monroney label, D2)",
                                  "re-confirm the VIN is in Hartford stock on the day (the snapshot records no rooftop)", "order guide confirmation of paint and wheel by trim (D3)",
                                  "vehicle generation stays held by the vehicle-side gates; this batch authorizes nothing"],
            "standing": "candidate batch for review; nothing verified, generated or authorized"}
    body["batch_sha256"] = digest(body)
    return body


def main(argv=None):
    b = build()
    write(BATCH_OUT, b)
    print(f"configuration batch: {b['batch_configurations']} candidate configurations ({b['batch_hero_compositions']} MarketPASS hero compositions); "
          f"{b['counts']['rows_missing_evidence']} rows missing evidence; verified 0")
    return 0


if __name__ == "__main__":
    sys.exit(main())

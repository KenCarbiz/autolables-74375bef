"""Reconcile the numbers printed on the authenticated reference sheets; proposals only.

Reads reference-annotations-v1.json (hand-transcribed illustrated values) and reports, per scope
(marketpass, customer-room) and parameter, where the sheets agree, where they conflict and what
PROPOSED value follows from a fixed rule. Rows from tiles that show a Hyundai vehicle are listed but
never used. A reconciled value is a design proposal; it is not a measurement and nothing here
promotes it. Rule, in order:
  1. all usable rows within the parameter tolerance: proposed = median of the rows;
  2. a recorded owner direction (the MarketPASS camera) covers the parameter: the owner value stays,
     the conflicting rows are listed;
  3. otherwise unresolved: no value is invented.
"""
import json
import statistics
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
SCHEMA = "mp-annotation-reconciliation-v1"
TOLERANCE = {"vehicle_yaw_deg": 0.5, "facade_yaw_deg": 0.5, "roofline_deg": 0.5, "horizon_y_norm": 0.01, "camera_height_m": 0.01, "focal_mm": 1,
             "pitch_deg": 0.25, "roll_deg": 0.25, "camera_distance_m": 0.5, "vehicle_width_pct": 2, "sky_pct": 2, "wheel_steer_deg": 1,
             "wheel_turn_deg": 1, "facade_height_m": 0.25, "sky_min_pct": 1}
CAMERA = ("camera_height_m", "focal_mm", "pitch_deg", "roll_deg", "vehicle_yaw_deg", "camera_distance_m")
SCOPE = {"MP": "marketpass", "CR": "customer-room", "RI": "inventory"}
# registry illustrated_values key -> annotation parameter, with a scale to the annotation unit
REGISTRY_KEYS = {"roofline_deg": ("roofline_deg", 1), "facade_recession_deg": ("facade_yaw_deg", 1), "building_perspective_deg": ("facade_yaw_deg", 1),
                 "facade_deg": ("facade_yaw_deg", 1), "building_yaw_deg": ("facade_yaw_deg", 1), "horizon": ("horizon_y_norm", 1),
                 "vehicle_width": ("vehicle_width_pct", 100), "facade_height_m": ("facade_height_m", 1), "distance_m": ("camera_distance_m", 1),
                 "camera_height_m": ("camera_height_m", 1), "focal_mm": ("focal_mm", 1), "vehicle_yaw_deg": ("vehicle_yaw_deg", 1),
                 "wheel_steer_deg": ("wheel_steer_deg", 1)}
REGISTRY_ROWS = {"mp-dusk": ("ref-mp-dusk", "whole"), "mp-daylight": ("ref-mp-daylight", "whole"), "ri-frontal": ("ref-grid-b", "RI-G01"),
                 "ri-offangle": ("ref-grid-b", "RI-G02"), "cr-dusk": ("ref-cr-calibration-3", "whole")}


def load():
    return (json.loads((HERE / "reference-annotations-v1.json").read_text()), json.loads((HERE / "approved-visual-references-v1.json").read_text()),
            {p.stem.split(".")[0]: json.loads(p.read_text()) for p in sorted((HERE / "out").glob("*.spec.json"))})


def usable(doc, row):
    if row["image"] == "specification":
        return True
    return doc["images"][row["image"]]["tiles"][row["tile"]]["vehicle"] == "infiniti"


def all_rows(doc, registry):
    """Transcribed rows plus drawn-horizon rows from the registry and the sheets' own drawn lines."""
    rows = [dict(r) for r in doc["illustrated_values"] if isinstance(r["value"], (int, float))]
    for m in registry["measurements"]:
        if m["id"] in REGISTRY_ROWS and m.get("horizon_y") is not None:
            img, tile = REGISTRY_ROWS[m["id"]]
            x0, y0, x1, y1 = m["canvas"]
            rows.append({"image": img, "tile": tile, "layout": None, "parameter": "horizon_y_norm", "value": round((m["horizon_y"] - y0) / (y1 - y0), 4),
                         "printed": f"registry image-space horizon row {m['horizon_y']} on canvas {m['canvas']}", "kind": "drawn-registry"})
    for iid, im in doc["images"].items():
        d = im.get("drawn")
        if d:
            rows.append({"image": iid, "tile": "whole", "layout": None, "parameter": "horizon_y_norm", "value": d["horizon_line_y_over_height"],
                         "printed": d["note"], "kind": "drawn-estimate"})
    for r in rows:
        if r["layout"] is None:
            r["layout"] = next(l for l, v in doc["visual_authority"]["layouts"].items() if (v["primary"] or {}).get("image") == r["image"] or
                               any(c["image"] == r["image"] and c["tile"] == r["tile"] for c in v["corroborating"] + v["excluded"] + v.get("superseded", []))) \
                if r["tile"] == "whole" else r["tile"]
    return rows


def owner_values(specs):
    """The MarketPASS owner design direction, read from the specification (never edited here)."""
    e = specs["MP-01"]["evidence"]
    d3 = e["3_proposed_design_specification"]
    return {"camera_height_m": d3["camera_height_m"], "focal_mm": d3["lens_equivalent_mm"], "vehicle_yaw_deg": d3["vehicle_yaw_deg"],
            "pitch_deg": d3["pitch_deg"], "roll_deg": d3["roll_deg"]}


def reconcile(doc, registry, specs):
    rows = all_rows(doc, registry)
    owner = owner_values(specs)
    out = {}
    for scope in ("marketpass", "customer-room", "inventory"):
        params = {}
        for p in sorted({r["parameter"] for r in rows if SCOPE[r["layout"][:2]] == scope}):
            mine = [r for r in rows if r["parameter"] == p and SCOPE[r["layout"][:2]] == scope]
            if scope == "marketpass" and p in owner:
                mine = mine + [{"image": "specification", "tile": "MP-01", "layout": "MP-G01", "value": owner[p], "kind": "owner-direction-spec",
                                "printed": "owner design direction 2026-12-17 22:13 (spec camera mp-locked-straight; supersedes 0.61 m of 2026-12-15 11:37)"}]
            used = [r for r in mine if usable(doc, r)]
            e = {"tolerance": TOLERANCE.get(p), "rows": [{k: r[k] for k in ("image", "tile", "layout", "value", "kind", "printed")} | {"used": usable(doc, r)} for r in mine]}
            if scope == "inventory":
                e.update(status="excluded", proposed=None, reason="Inventory tiles and sheets show a Hyundai vehicle and dealership; nothing is borrowed for INFINITI")
            elif not used:
                e.update(status="unresolved", proposed=None, reason="no usable INFINITI row")
            else:
                vals = [r["value"] for r in used]
                spread = max(vals) - min(vals)
                tol = TOLERANCE.get(p, 0)
                e["spread"] = round(spread, 4)
                if spread <= tol:
                    e.update(status="agreed-within-tolerance", proposed=round(statistics.median(vals), 4), reason="all usable rows within tolerance; proposed, not measured")
                elif scope == "marketpass" and p in owner:
                    e.update(status="owner-direction-retained", proposed=owner[p], reason="rows conflict; the recorded owner design direction stays; it is a design pairing, not a measurement",
                             conflicting_values=sorted(set(vals)))
                else:
                    e.update(status="unresolved", proposed=None, reason="rows conflict beyond tolerance and no owner direction covers it; no value is invented",
                             conflicting_values=sorted(set(vals)))
            params[p] = e
        out[scope] = params
    return out


def same_camera(doc, registry, specs):
    """Do the dusk and daylight sheets describe one camera? Compares the MarketPASS camera parameters per source."""
    rows = [r for r in all_rows(doc, registry) if r["layout"] in ("MP-G01", "MP-G02") and r["parameter"] in CAMERA and usable(doc, r)]
    result, conflicts = [], []
    sources = sorted({r["image"] for r in rows})
    by = {}
    for r in rows:
        by.setdefault((r["parameter"], r["image"] if r["image"] not in ("ref-mp-dusk", "ref-mp-daylight") else "single-sheets"), {}).setdefault(r["layout"], []).append(r["value"])
    for (p, src), d in sorted(by.items()):
        if "MP-G01" in d and "MP-G02" in d:
            a, b = statistics.median(d["MP-G01"]), statistics.median(d["MP-G02"])
            ok = abs(a - b) <= TOLERANCE[p]
            result.append({"parameter": p, "source": src, "dusk": a, "daylight": b, "same": ok})
            if not ok:
                conflicts.append(result[-1])
    import marketpass_camera_standard as MC
    cam = MC.check(specs)
    return {"compared": result, "conflicts": conflicts, "sources": sources,
            "specification_camera_uniform": cam["uniform"], "specification_camera_digest": (cam["standard"] or {}).get("digest"),
            "verdict": "same camera on every sheet pair that states it" if not conflicts and result else "conflict",
            "note": "the dusk sheet prints no camera height, yaw or focal length; only the sheets that print both are compared"}


def registry_consistency(doc, registry):
    """Hand transcription must equal the numbers already recorded in the registry for the same sheet."""
    rows = {(r["image"], r["tile"], r["parameter"]): r["value"] for r in doc["illustrated_values"] if isinstance(r["value"], (int, float))}
    bad = []
    for m in registry["measurements"]:
        if m["id"] not in REGISTRY_ROWS:
            continue
        img, tile = REGISTRY_ROWS[m["id"]]
        for k, v in (m.get("illustrated_values") or {}).items():
            p, scale = REGISTRY_KEYS[k]
            got = rows.get((img, tile, p))
            if got is None or abs(got - v * scale) > 1e-6:
                bad.append({"measurement": m["id"], "key": k, "registry": v * scale, "transcribed": got})
    return bad


def build():
    doc, registry, specs = load()
    return {"schema": SCHEMA, "standing": "proposals only; nothing here is a measurement, certification or approval", "rule": __doc__.split("Rule, in order:")[1].strip(),
            "tolerances": TOLERANCE, "owner_direction": owner_values(specs), "reconciled": reconcile(doc, registry, specs),
            "marketpass_same_camera": same_camera(doc, registry, specs), "registry_consistency_mismatches": registry_consistency(doc, registry)}


def main():
    out = HERE.parent / "out" / "annotation-reconciliation-v1.json"
    b = build()
    out.write_text(json.dumps(b, indent=1, sort_keys=True) + "\n")
    c = {s: {k: v["status"] for k, v in p.items()} for s, p in b["reconciled"].items()}
    print(json.dumps({"camera": b["marketpass_same_camera"]["verdict"], "mismatches": len(b["registry_consistency_mismatches"]),
                      "unresolved": {s: sorted(k for k, v in x.items() if v == "unresolved") for s, x in c.items()}}))


if __name__ == "__main__":
    main()

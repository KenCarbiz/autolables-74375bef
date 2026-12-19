"""Missing-reference checklist for the six layouts; derived, never invented.

For every layout it lists each original reference the photographic authority still
needs: the ORIGINAL filename to supply, the SHA-256 where this repository already
pins one (otherwise "not yet supplied"), the layout and parameters it governs, and
what supplying it unblocks. A digest is never made up. Filenames follow the pinned
registry convention
  originals/<family>/<oem>/<year>/<model>/<trim>/<color>/<a>/<b>/<scene>/<role>/<name>.webp
with unknown segments written "unknown", as the registry does.
"""
import argparse
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import six_layout_authority as S  # noqa: E402
import infiniti_inventory_calibration as F  # noqa: E402
import surface_acceptance as SA  # noqa: E402

SCHEMA = "mp-missing-reference-checklist-v1"
NOT_SUPPLIED = "not yet supplied"
FAMILY = {"marketpass": "marketpass-signature", "customer-room": "customer-room-signature", "inventory": "inventory-signature"}
SCENE_ROLE = "dealership/composite-master"


def fname(destination, slug):
    return f"originals/{FAMILY[destination]}/infiniti/unknown/unknown/unknown/unknown/unknown/unknown/{SCENE_ROLE}/{slug}.webp"


def classify_bound(ref):
    f = ref["file"]
    if f.lower().endswith(".png"):
        return "pinned-illustration-not-an-original"
    if f.startswith("originals/"):
        return "pinned-historical-original-measurement-reference-only"
    return "other"


def build(specs, registry, visual=None):
    items = []

    def add(layout, kind, slug, governs, unblocks, bound=None, note=None, may_share=None):
        e = {"id": f"{layout['id']}:{kind}", "layout": layout["id"], "destination": layout["destination"], "reference_kind": kind,
             "required_original_filename": fname(layout["destination"], slug), "expected_sha256": NOT_SUPPLIED, "status": "missing-original",
             "governs": governs, "unblocks": unblocks}
        if bound:
            e["currently_bound_reference"] = bound
        if note:
            e["note"] = note
        if may_share:
            e["may_be_the_same_file_as"] = may_share
        items.append(e)

    for L in S.LAYOUTS:
        lid = L["id"].lower()
        bounds = {c: specs[c]["evidence"]["1_original_approved_visual_reference"] for c in L["compositions"] if c in specs}
        bound_list = [{"composition": c, "file": r["reference"], "sha256": r["sha256"], "status": classify_bound({"file": r["reference"]}),
                       "measurement": r["measurement_id"]} for c, r in sorted(bounds.items())]
        if L["destination"] == "inventory":
            bg = "frontal" if L["id"] == "RI-G01" else "off-angle"
            for prof, steer in F.PROFILES.items():
                slot = F.slot_id(bg, prof)
                add(L, f"geometry-original:{prof}", f"{lid}-{prof}-dealership-original",
                    [f"INFINITI Inventory calibration slot {slot}", "camera_height", "vehicle_yaw", "lens", "distance", "horizon", "wheel_steering", "building_perspective"],
                    ["G1", "G3", "G4", "G7", "G8"], bound_list,
                    f"A {steer}-wheel INFINITI vehicle at the INFINITI dealership; the current binding is a Hyundai Tucson illustration and may not be reused")
        else:
            add(L, "geometry-original", f"{lid}-{'dusk' if L['lighting'] == 'dusk' else 'daylight'}-dealership-original",
                ["camera_height", "vehicle_yaw_pitch", "lens", "building_perspective", "architectural_proportions", "vehicle_distance_scale", "horizon_vanishing_points",
                 "vehicle_placement", "lighting"], ["G1", "G7"] + (["G8"] if L["destination"] == "customer-room" else []), bound_list)
        add(L, "shadow-reflection-ground-original", f"{lid}-shadow-reflection-ground-original",
            ["shadows_reflections", "ground_plane_geometry"], ["G5"],
            may_share=f"{L['id']}:geometry-original" if L["destination"] != "inventory" else None,
            note="a photograph that shows shadows, reflections and the ground; if it is the geometry original, supply the same file and digest once")
    cr = {r["id"]: r for r in registry["original_photographic_references"]["items"]}
    for e in items:
        if e["layout"] == "CR-G01" and e["reference_kind"] == "geometry-original":
            r = cr["orig-cr-qx60-white-dealership"]
            e.update({"expected_sha256": r["sha256"], "status": "pinned-historical-original-measurement-reference-only",
                      "required_original_filename": r["repo_path"],
                      "note": "pinned in the registry; measurement reference only; still needs the native 3x1 canvas decision and an independent review"})
        if e["layout"] == "CR-G02" and e["reference_kind"] == "geometry-original":
            r = cr["orig-cr-qx80-white-dealership"]
            e["note"] = ("CR-G02 currently shares CR-G01's reference at the measurement level; its distinct VISUAL reference is the INFINITI daylight Customer Room tile of ref-grid-a. A distinct historical original already exists in the registry (" + r["repo_path"] +
                         ", sha256 " + r["sha256"] + ", with its own measurement record); the owner must designate it, or supply another, as CR-G02's own reference. "
                         "It is not bound by this checklist.")
            e["candidate_distinct_reference"] = {"filename": r["repo_path"], "sha256": r["sha256"], "measurement": "m-orig-cr-qx80-white-dealership"}
    need = {"geometry-original": "an original photograph or a measured scene of an INFINITI vehicle at this dealership background, with the camera data needed to measure it",
            "shadow-reflection-ground-original": "an original photograph (or measured scene) that shows the shadows, reflections and ground plane, for the independent shadow, reflection and ground-plane measurements"}
    for e in items:
        e["evidence_still_needed"] = need[e["reference_kind"].split(":")[0]]
        e["supplied_png_status"] = "the supplied PNGs are authenticated design illustrations: visual authority only; they cannot satisfy G7 or surface certification"
    supplied = []
    for lid, v in sorted((visual or {}).items()):
        if lid.startswith("_"):
            continue
        p = v.get("primary")
        supplied.append({"layout": lid, "bound": v["bound"], "evidence_class": v["class"],
                         "image": f"{p['image']}#{p['tile']}" if p else None, "file": p["file"] if p else None, "sha256": p["sha256"] if p else None,
                         "authenticated": p["authenticated"] if p else False, "blocker": v.get("blocker")})
    return {"schema": SCHEMA, "rule": "digests are never invented; 'not yet supplied' means the repository pins none", "items": items,
            "supplied_design_illustrations": supplied,
            "supplied_design_illustrations_note": "seven PNGs authenticated against the registry; they are rendered illustrations with annotation overlays, not photographs; none is an original for measurement",
            "inventory_blocker": "none of the seven shows an INFINITI vehicle at an INFINITI Inventory dealership: INFINITI frontal and off-angle Inventory references, each with a Signature straight-wheel and a Sport turned-wheel vehicle, are still required",
            "count": len(items), "missing_count": sum(1 for i in items if i["status"] == "missing-original"),
            "standing": "checklist only; nothing supplied, measured, approved or generated"}


def markdown(doc):
    rows = ["| Layout | Reference | Required original filename | Expected SHA-256 | Governs | Unblocks | Status |", "|---|---|---|---|---|---|---|"]
    for i in doc["items"]:
        rows.append(f"| {i['layout']} | {i['reference_kind']} | `{i['required_original_filename']}` | "
                    f"{'`' + i['expected_sha256'] + '`' if i['expected_sha256'] != NOT_SUPPLIED else NOT_SUPPLIED} | "
                    f"{', '.join(i['governs'][:3])}{'...' if len(i['governs']) > 3 else ''} | {', '.join(i['unblocks'])} | {i['status']} |")
    return "\n".join(rows) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE.parent / "out" / "missing-reference-checklist-v1.json"))
    ap.add_argument("--md", default=str(HERE / "out" / "missing-reference-checklist.md"))
    a = ap.parse_args()
    specs, registry, _ = S.load(None)
    import visual_authority as VA
    doc = build(specs, registry, VA.evaluate(*VA.load()))
    Path(a.out).write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    Path(a.md).write_text(markdown(doc))
    print(json.dumps({"items": doc["count"], "missing": doc["missing_count"]}))


if __name__ == "__main__":
    main()

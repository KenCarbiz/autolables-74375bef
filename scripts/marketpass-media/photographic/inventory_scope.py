"""Split the Hyundai pilot Inventory specifications from the INFINITI-scoped ones.

out/hyundai-pilot/RI-0x.hyundai-pilot.spec.json keeps every Hyundai pilot number, labelled as such. The INFINITI-scoped
out/RI-0x.spec.json keeps the structure (canvas, native profile, placement, steering profile, lighting) and carries no
camera, building, anchor, image-space or reproduced number, so nothing downstream can mistake the pilot for INFINITI geometry.
"""
import copy
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
PILOT = OUT / "hyundai-pilot"
RI = ("RI-01", "RI-02", "RI-03", "RI-04")
NOTE = "no INFINITI measurement exists; the Hyundai pilot values are in out/hyundai-pilot and are never reused"


def _null(v):
    if isinstance(v, dict):
        return {k: _null(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return None
    return None if isinstance(v, (int, float)) and not isinstance(v, bool) else v


def scrub(spec):
    s = copy.deepcopy(spec)
    s["oem"] = "infiniti"
    s["building_profile_id"] = str(s.get("building_profile_id", "")).replace(":hyundai", ":infiniti")
    for k in ("vehicle_bbox_norm", "vehicle_centre_norm", "building_anchor_norm", "building_bbox_norm", "horizon_norm"):
        s["anchors_normalized"][k] = None
    e = s["evidence"]
    e["2_image_space_measurement"] = {"vehicle_points_px": None, "building_points_px": None, "horizon_y_px": None, "method": NOTE}
    d3 = e["3_proposed_design_specification"]
    for k in ("vehicle_yaw_deg", "camera_height_m", "lens_equivalent_mm", "steering_candidate_deg"):
        d3[k] = None
    d3["steering_candidates_deg"] = []
    d3["status"] = "INFINITI Inventory camera is not designed or measured; " + NOTE
    r4 = e["4_reproduced_virtual_scene_parameter"]
    e["4_reproduced_virtual_scene_parameter"] = {"camera": _null(r4["camera"]), "building_fit": None, "vehicle_fit_rms_px_on_reference": None,
                                                 "framing": {}, "architecture_reconstruction": None, "measured_on_proof": {}, "note": NOTE}
    e["validation_against_originals"] = {"note": NOTE}
    s["holds"] = sorted(set(s.get("holds", [])) | {"INFINITI Inventory geometry not measured"})
    return s


def pilot_of(spec):
    p = copy.deepcopy(spec)
    p["scope"] = "hyundai-pilot-only"
    p["oem"] = "hyundai"
    p["standing"] = "Hyundai pilot values; never INFINITI geometry and never an input to an INFINITI specification"
    return p


def split():
    PILOT.mkdir(parents=True, exist_ok=True)
    for cid in RI:
        pf = PILOT / f"{cid}.hyundai-pilot.spec.json"
        src = json.loads(pf.read_text()) if pf.exists() else json.loads((OUT / f"{cid}.spec.json").read_text())
        if pf.exists():
            pilot = src
        else:
            pilot = pilot_of(src)
        pf.write_text(json.dumps(pilot, indent=1) + "\n")
        (OUT / f"{cid}.spec.json").write_text(json.dumps(scrub(pilot), indent=1) + "\n")


if __name__ == "__main__":
    split()
    print(json.dumps({"pilot_files": sorted(p.name for p in PILOT.glob("*.json"))}))

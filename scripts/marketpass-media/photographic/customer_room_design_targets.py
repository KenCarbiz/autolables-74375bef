"""Owner-approved Customer Room design targets; visual-design-target class, never a measurement.

Source: owner direction 2026-12-17 20:01. These values are design directions for implementation planning. They are not
physical measurements, not measured virtual geometry and not an authorization to generate. Neither Customer Room layout
may inherit or approximate the standardized MarketPASS camera, and the two layouts must differ from each other.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
CLASS = "visual-design-target"
SOURCE = "owner direction 2026-12-17 20:01"
TARGETS = {
    "CR-G01": {"lighting": "dusk", "camera_height_m": 1.25, "focal_mm": 55.0, "vehicle_yaw_deg": 30.0, "pitch_deg": 0.6, "roll_deg": 0.0,
               "vehicle_frame_width_pct": 72.0, "vehicle_frame_width_tolerance_pct": 5.0,
               "visual_reference": "ref-grid-a#CR-G01"},
    "CR-G02": {"lighting": "daylight", "camera_height_m": 1.15, "focal_mm": 50.0, "vehicle_yaw_deg": 24.0, "pitch_deg": 0.4, "roll_deg": 0.0,
               "vehicle_frame_width_pct": 70.0, "vehicle_frame_width_tolerance_pct": 5.0,
               "visual_reference": "ref-grid-a#CR-G02"},
}
# A Customer Room parameter within these distances of the MarketPASS camera counts as inherited from it.
INHERIT_TOLERANCE = {"camera_height_m": 0.05, "focal_mm": 2.0, "vehicle_yaw_deg": 2.0, "pitch_deg": 0.25}
CAMERA_KEYS = tuple(INHERIT_TOLERANCE)


def marketpass_camera(spec):
    """The standardized MarketPASS camera as comparable numbers, read from a specification."""
    d3 = (spec.get("evidence") or {}).get("3_proposed_design_specification") or {}
    return {"camera_height_m": d3.get("camera_height_m"), "focal_mm": d3.get("lens_equivalent_mm"), "vehicle_yaw_deg": d3.get("vehicle_yaw_deg"),
            "pitch_deg": d3.get("pitch_deg")}


def inherits_marketpass(target, mp):
    """Names of the parameters that equal (within tolerance) the MarketPASS camera; the set that equals all of them is an inherited camera."""
    return [k for k in CAMERA_KEYS if isinstance(target.get(k), (int, float)) and isinstance(mp.get(k), (int, float))
            and abs(target[k] - mp[k]) <= INHERIT_TOLERANCE[k]]


def problems(targets, mp):
    """Reasons a Customer Room target set is refused: inherited MarketPASS geometry, identical layouts or an unlabelled value."""
    out = []
    for lid, t in sorted(targets.items()):
        near = inherits_marketpass(t, mp)
        if len(near) == len(CAMERA_KEYS):
            out.append(f"{lid}:camera-equals-the-marketpass-camera")
        elif len(near) >= 3:
            out.append(f"{lid}:camera-approximates-the-marketpass-camera:" + ",".join(near))
    a, b = targets.get("CR-G01"), targets.get("CR-G02")
    if a and b and all(abs(a[k] - b[k]) <= INHERIT_TOLERANCE[k] for k in CAMERA_KEYS):
        out.append("CR-G01-and-CR-G02-targets-are-the-same-camera")
    return out


PROFILES = {"CR-G01": "cr-g01-dusk", "CR-G02": "cr-g02-daylight"}
COMPOSITION = {"CR-01": "CR-G01", "CR-02": "CR-G02"}
SPEC_TOLERANCE = 1e-9


def spec_camera(spec):
    d3 = (spec.get("evidence") or {}).get("3_proposed_design_specification") or {}
    return {"camera_height_m": d3.get("camera_height_m"), "focal_mm": d3.get("lens_equivalent_mm"), "vehicle_yaw_deg": d3.get("vehicle_yaw_deg"),
            "pitch_deg": d3.get("pitch_deg"), "roll_deg": d3.get("roll_deg")}


def spec_problems(cid, spec, mp=None):
    """Reasons a Customer Room specification does not follow its layout's owner design target, or inherits the MarketPASS camera."""
    lid = COMPOSITION.get(cid)
    if lid is None:
        return ["not-a-customer-room-composition"]
    t, cam, out = TARGETS[lid], spec_camera(spec), []
    if spec.get("camera_profile_id") != PROFILES[lid]:
        out.append(f"{cid}:camera-profile-is-not-{PROFILES[lid]}")
    for k in ("camera_height_m", "focal_mm", "vehicle_yaw_deg", "pitch_deg", "roll_deg"):
        if not isinstance(cam.get(k), (int, float)) or abs(cam[k] - t[k]) > SPEC_TOLERANCE:
            out.append(f"{cid}:{k}-differs-from-owner-target")
    if mp is not None:
        near = inherits_marketpass(cam, mp)
        if len(near) >= 3:
            out.append(f"{cid}:specification-camera-approximates-the-marketpass-camera:" + ",".join(near))
    return out


def scope_spec(cid, spec):
    """The Customer Room specification bound to its own layout profile and the owner design target. The superseded
    0.73 m / 70 mm / 28.3 deg / pitch 0 camera and its fitted distance and shift are removed, not reused."""
    import copy
    lid = COMPOSITION[cid]
    t, s = TARGETS[lid], copy.deepcopy(spec)
    s["camera_profile_id"] = PROFILES[lid]
    e = s["evidence"]
    e["3_proposed_design_specification"] = {"vehicle_yaw_deg": t["vehicle_yaw_deg"], "camera_height_m": t["camera_height_m"], "lens_equivalent_mm": t["focal_mm"],
                                            "roll_deg": t["roll_deg"], "pitch_deg": t["pitch_deg"], "steering_candidate_deg": 0,
                                            "vehicle_frame_width_pct": t["vehicle_frame_width_pct"], "vehicle_frame_width_tolerance_pct": t["vehicle_frame_width_tolerance_pct"],
                                            "class": CLASS, "status": f"{CLASS}: {SOURCE}; not a measurement and not authorization to generate",
                                            "steering_candidates_deg": []}
    r4 = e["4_reproduced_virtual_scene_parameter"]
    r4["camera"] = {k: None for k in ("azimuth_deg", "camera_height_m", "focal_mm", "pitch_deg", "distance_m", "shift_x", "shift_y")}
    r4["note"] = "the superseded 0.73 m / 70 mm Customer Room fit is removed; no reproduction of the owner target exists yet"
    s["holds"] = sorted(set(s.get("holds", [])) | {"customer-room-held", "reproduction-of-owner-target-pending"})
    return s


def apply_to_specs(out_dir=None):
    out = Path(out_dir) if out_dir else HERE / "out"
    for cid in COMPOSITION:
        p = out / f"{cid}.spec.json"
        p.write_text(json.dumps(scope_spec(cid, json.loads(p.read_text())), indent=1) + "\n")


def record():
    return {"schema": "mp-customer-room-design-targets-v1", "class": CLASS, "source": SOURCE, "targets": TARGETS,
            "standing": "visual design targets for implementation planning; not measurements, not measured virtual geometry, not authorization to generate"}


def main():
    (HERE / "customer-room-design-targets-v1.json").write_text(json.dumps(record(), indent=1, sort_keys=True) + "\n")
    apply_to_specs()


if __name__ == "__main__":
    main()

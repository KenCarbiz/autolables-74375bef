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


def record():
    return {"schema": "mp-customer-room-design-targets-v1", "class": CLASS, "source": SOURCE, "targets": TARGETS,
            "standing": "visual design targets for implementation planning; not measurements, not measured virtual geometry, not authorization to generate"}


def main():
    (HERE / "customer-room-design-targets-v1.json").write_text(json.dumps(record(), indent=1, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()

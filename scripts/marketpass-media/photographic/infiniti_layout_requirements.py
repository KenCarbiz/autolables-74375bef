"""INFINITI photographic requirements and validators for the six layouts; definitions only.

For each layout and each of camera, vehicle angle, wheel steering, building perspective, shadow, reflection and
positioning this module defines the requirement, its acceptance criteria (what is measured, how, and the tolerance)
and a validator that checks a measured record against them. It needs no new evidence.

A proposed value is filled only from two sources, and each carries its class and source:
  visual-design-target        an owner design target on record (MarketPASS camera 2026-12-15, Customer Room 2026-12-17)
  authenticated-reference-printed  a number printed on the layout's authenticated primary reference (an AI design
                              illustration; illustrated, never a measurement)
Anything else is left missing. Inventory has no authenticated INFINITI reference and no owner target, so its values are
missing; only its structural requirements (frontal facade parallel, Signature straight, Sport explicitly turned) apply.
Nothing here measures, certifies, approves or authorizes generation.
"""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import customer_room_design_targets as DT  # noqa: E402
import surface_acceptance as SA  # noqa: E402

SCHEMA = "mp-infiniti-layout-requirements-v1"
LAYOUT_IDS = ["MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"]
PARAMETERS = ["camera", "vehicle_angle", "wheel_steering", "building_perspective", "shadow", "reflection", "positioning"]
OWNER = "visual-design-target"
PRINTED = "authenticated-reference-printed"
_MPT = json.loads((HERE.parent / "marketpass-virtual-scene-contract-v1.json").read_text())["cameras"]["marketpass-signature"]
MP_OWNER = {"source": "owner design direction 2026-12-17 22:13 (camera mp-locked-straight, one record for dusk and daylight)",
            "camera_height_m": float(_MPT["design_targets"]["camera_height_m"]), "focal_mm": float(_MPT["design_targets"]["lens_equivalent_mm"]),
            "pitch_deg": 0.0, "roll_deg": float(_MPT["design_targets"]["roll_deg"]), "vehicle_yaw_deg": float(_MPT["design_targets"]["yaw_deg_from_head_on"]),
            "wheel_steer_deg": float(_MPT["design_targets"]["wheel_steering_deg"])}
MP_OWNER_HISTORY = [dict(h) for h in _MPT.get("design_target_history", [])]
# Owner final photographic handoff 2026-12-17 22:13: the INFINITI Inventory baseline, shared by RI-G01 (frontal) and RI-G02
# (off-angle) and by the Signature and Sport profiles. It adopts the values of Claude's engineering proposal of 2026-12-17
# (kept below as provenance). Pitch, roll, framing and the off-angle facade are not part of the owner baseline.
INV_OWNER = {"source": "owner final photographic handoff 2026-12-17 22:13 (INFINITI Inventory baseline)",
             "camera_height_m": 1.0, "focal_mm": 60.0, "vehicle_yaw_deg": 33.0, "wheel_steer_deg": 0.0, "sport_steer_deg": 18.0}
INV_PROVENANCE = [{"source": "Claude engineering proposal 2026-12-17", "class": "proposed-virtual-design",
                   "values": {"camera_height_m": 1.0, "focal_mm": 60.0, "vehicle_yaw_deg": 33.0, "sport_steer_deg": 18.0},
                   "status": "superseded by the owner design target of 2026-12-17 22:13 (same values)"}]
SUPERSEDED = "superseded-illustrated-value"
CR_SUPERSEDED_BY = ("owner final photographic handoff 2026-12-17 22:13: physically consistent architectural geometry takes precedence; "
                    "the roofline and sky follow from the calibrated building and the camera projection")
PRIMARY = {"MP-G01": ("ref-mp-dusk", "whole"), "MP-G02": ("ref-mp-daylight", "whole"), "CR-G01": ("ref-grid-a", "CR-G01"),
           "CR-G02": ("ref-grid-a", "CR-G02"), "RI-G01": None, "RI-G02": None}
# Tolerances. Where the primary reference prints one it is used and cited; otherwise the engineering tolerance below.
TOL = {"camera_height_m": 0.02, "focal_mm": 1.0, "pitch_deg": 0.25, "roll_deg": 0.25, "vehicle_yaw_deg": 2.0, "vehicle_level_deg": 0.25,
       "signature_steer_deg": 0.5, "sport_steer_deg": 1.0, "sport_min_steer_deg": 5.0, "facade_yaw_deg": 0.5, "frontal_facade_deg": 0.5,
       "horizon_y_norm": 0.010, "vp_on_horizon_px": 0.5, "frame_width_pct": 2.0, "anchor_norm": 0.01, "frame_margin_norm": 0.02,
       "shadow_direction_deg": 5.0, "mirror_plane_px": 0.5, "contact_on_ground_m": 0.001}
TOL_SOURCE = {"vehicle_yaw_deg": "ref-grid-a prints yaw +-2", "frame_width_pct": "ref-mp-dusk prints width +-0.02; owner Customer Room targets +-5",
              "horizon_y_norm": "ref-mp-dusk prints horizon +-0.010; ref-grid-a legend +-0.02",
              "facade_yaw_deg": "ref-mp-dusk prints facade recession +-0.5; ref-grid-a frontal facade +-0.5"}


def _rows():
    doc = json.loads((HERE / "reference-annotations-v1.json").read_text())
    return {(r["image"], r["tile"], r["parameter"]): r for r in doc["illustrated_values"] if isinstance(r["value"], (int, float))}


def _printed(rows, lid, param):
    p = PRIMARY[lid]
    r = rows.get((p[0], p[1], param)) if p else None
    return None if r is None else {"value": r["value"], "class": PRINTED, "source": f"{p[0]}#{p[1]}: {r['printed']}"}


def _owner(lid, key):
    if lid.startswith("MP"):
        return {"value": MP_OWNER[key], "class": OWNER, "source": MP_OWNER["source"]} if key in MP_OWNER else None
    if lid.startswith("CR"):
        t = DT.TARGETS[lid]
        return {"value": t[key], "class": OWNER, "source": DT.SOURCE} if key in t else None
    if lid.startswith("RI"):
        return {"value": INV_OWNER[key], "class": OWNER, "source": INV_OWNER["source"]} if key in INV_OWNER else None
    return None


def proposed_values(lid, rows=None):
    """Every proposed value for a layout, keyed by parameter name, owner targets first, then the primary reference's printed numbers."""
    rows = rows if rows is not None else _rows()
    out = {}
    for k in ("camera_height_m", "focal_mm", "pitch_deg", "roll_deg", "vehicle_yaw_deg", "wheel_steer_deg"):
        out[k] = _owner(lid, k) or _printed(rows, lid, k)
    out["vehicle_frame_width_pct"] = _owner(lid, "vehicle_frame_width_pct") or _printed(rows, lid, "vehicle_width_pct")
    if lid.startswith("CR"):
        out["vehicle_frame_width_tolerance_pct"] = _owner(lid, "vehicle_frame_width_tolerance_pct")
    for k in ("facade_yaw_deg", "roofline_deg", "horizon_y_norm", "sky_pct", "sky_min_pct", "camera_distance_m", "facade_height_m",
              "focal_point_x_norm", "focal_point_y_norm"):
        out[k] = _printed(rows, lid, k)
    if lid.startswith("CR"):
        for k in ("roofline_deg", "sky_pct"):
            if out[k] is not None:
                out[k] = dict(out[k], class_printed=out[k]["class"], **{"class": SUPERSEDED, "superseded_by": CR_SUPERSEDED_BY})
    if lid.startswith("RI"):
        out["sport_steer_deg"] = _owner(lid, "sport_steer_deg")
    return out


def active(e):
    """A proposed value that still constrains the design (not superseded)."""
    return e if isinstance(e, dict) and e.get("class") != SUPERSEDED else None


def definitions(lid, rows=None):
    """Requirement, acceptance criteria and proposed values per parameter for one layout."""
    pv = proposed_values(lid, rows)
    inv, cr, mp = lid.startswith("RI"), lid.startswith("CR"), lid.startswith("MP")
    frontal = lid == "RI-G01"
    width_tol = (pv.get("vehicle_frame_width_tolerance_pct") or {}).get("value", TOL["frame_width_pct"])
    camera_req = {"MP": "One standardized MarketPASS camera shared by dusk and daylight: height, 35 mm-equivalent focal length, pitch and roll equal the owner design direction.",
                  "CR": "An independent Customer Room camera: equal to this layout's owner target, never equal to or approximating the MarketPASS camera, and distinct from the other Customer Room layout.",
                  "RI": "An independent INFINITI Inventory camera, equal for the Signature and Sport profiles of this layout, never borrowed from the Hyundai pilot, MarketPASS or Customer Room."}[lid[:2]]
    d = {
        "camera": {"requirement": camera_req,
                   "acceptance": [{"id": "camera-height", "measure": "camera centre height above the ground plane (m)", "tolerance": TOL["camera_height_m"]},
                                  {"id": "camera-focal", "measure": "35 mm-equivalent focal length on the canvas horizontal (mm)", "tolerance": TOL["focal_mm"]},
                                  {"id": "camera-pitch", "measure": "optical-axis elevation (deg, + up)", "tolerance": TOL["pitch_deg"]},
                                  {"id": "camera-roll", "measure": "horizon tilt in the image (deg)", "tolerance": TOL["roll_deg"]}]
                   + ([{"id": "single-marketpass-camera", "measure": "MP-G01 and MP-G02 camera records", "tolerance": 0}] if mp else [])
                   + ([{"id": "not-marketpass-camera", "measure": "parameters within the inheritance tolerance of the MarketPASS camera", "tolerance": "fewer than 3 of 4"}] if cr else []),
                   "proposed": {k: pv[k] for k in ("camera_height_m", "focal_mm", "pitch_deg", "roll_deg")}},
        "vehicle_angle": {"requirement": "Driver-side front three-quarter, nose left; vehicle yaw from head-on equals the target; the vehicle stands level on the ground plane (pitch and roll 0).",
                          "acceptance": [{"id": "vehicle-yaw", "measure": "angle between the vehicle axis recovered from the four tyre contacts and the camera line of sight (deg)",
                                          "tolerance": TOL["vehicle_yaw_deg"], "tolerance_source": TOL_SOURCE["vehicle_yaw_deg"]},
                                         {"id": "vehicle-level", "measure": "vehicle pitch and roll from the contact plane (deg)", "tolerance": TOL["vehicle_level_deg"]}],
                          "proposed": {"vehicle_yaw_deg": pv["vehicle_yaw_deg"], "vehicle_pitch_deg": {"value": 0.0, "class": "structural", "source": "level ground"},
                                       "vehicle_roll_deg": {"value": 0.0, "class": "structural", "source": "level ground"}}},
        "wheel_steering": {"requirement": ("Signature: front wheels straight. Sport: front wheels turned toward the owner's 18 deg target, rim face toward the camera; "
                                           "the inner and outer wheel angles are calibrated as separate parameters (Ackermann from the target only with "
                                           "pinned OEM wheelbase and track, otherwise unresolved); never 0 and never a Hyundai pilot value.") if inv else "Signature only: front wheels straight.",
                           "acceptance": [{"id": "signature-straight", "measure": "front-wheel heading relative to the vehicle axis, recovered on the ground plane (deg)", "tolerance": TOL["signature_steer_deg"]}]
                           + ([{"id": "sport-explicit-turn", "measure": "same, Sport profile", "tolerance": TOL["sport_steer_deg"], "minimum_abs_deg": TOL["sport_min_steer_deg"]}] if inv else []),
                           "proposed": {"signature_steer_deg": {"value": 0.0, "class": "structural", "source": "Signature profile is straight"} if not mp else pv["wheel_steer_deg"],
                                        **({"sport_steer_deg": pv["sport_steer_deg"]} if inv else {})}},
        "building_perspective": {"requirement": ("Frontal INFINITI dealership: facade parallel to the image plane, horizontal edges level, verticals vertical." if frontal else
                                                 "Angled INFINITI dealership: facade yaw to the image plane equals the target; two-point perspective with every vanishing point on the horizon; verticals vertical."),
                                 "acceptance": [{"id": "facade-yaw", "measure": "facade yaw to the image plane (deg)", "tolerance": TOL["frontal_facade_deg" if frontal else "facade_yaw_deg"],
                                                 "tolerance_source": TOL_SOURCE["facade_yaw_deg"]},
                                                {"id": "vanishing-points-on-horizon", "measure": "row of each facade vanishing point minus the horizon row (px)", "tolerance": TOL["vp_on_horizon_px"]},
                                                {"id": "horizon-row", "measure": "horizon row / canvas height", "tolerance": horizon_tol(lid), "tolerance_source": TOL_SOURCE["horizon_y_norm"]}],
                                 "proposed": {"facade_yaw_deg": {"value": 0.0, "class": "structural", "source": "frontal means parallel"} if frontal else pv["facade_yaw_deg"],
                                              "roofline_deg": pv["roofline_deg"], "horizon_y_norm": pv["horizon_y_norm"], "facade_height_m": pv["facade_height_m"]}},
        "shadow": {"requirement": "Shadows agree with one light: contact shadow under every tyre; cast-shadow direction equals the key-light direction projected on the ground plane; "
                                  "softness follows the lighting (no hard cast shadow at dusk).",
                   "acceptance": [{"id": i, "criterion": t} for i, t in SA.COMMON["shadow"]] +
                                 [{"id": "cast-shadow-azimuth", "measure": "ground-plane azimuth of the cast shadow minus the sun azimuth + 180 (deg)", "tolerance": TOL["shadow_direction_deg"]}],
                   "proposed": {"lighting": {"value": "dusk" if lid in ("MP-G01", "CR-G01") else "daylight", "class": "layout-definition",
                                             "source": "six_layout_authority.LAYOUTS lighting"}}},
        "reflection": {"requirement": "Reflections agree with the scene: the ground is the mirror plane (z = 0); paint and glass show the surrounding scene; ground reflection strength matches the surface.",
                       "acceptance": [{"id": i, "criterion": t} for i, t in SA.COMMON["reflection"]] +
                                     [{"id": "mirror-plane-is-ground", "measure": "image distance between each tyre contact and its mirror image (px)", "tolerance": TOL["mirror_plane_px"]}],
                       "proposed": {}},
        "positioning": {"requirement": "Exact native canvas; vehicle frame width equals the target; vehicle anchored at the authorized placement; whole vehicle and all four tyre contacts inside the frame; "
                                       "tyre contacts on the ground plane; sky visible above the facade.",
                        "acceptance": [{"id": "frame-width", "measure": "vehicle body width / canvas width (%)", "tolerance": width_tol, "tolerance_source": TOL_SOURCE["frame_width_pct"]},
                                       {"id": "anchor", "measure": "vehicle bounding-box centre x / canvas width", "tolerance": TOL["anchor_norm"]},
                                       {"id": "whole-vehicle-in-frame", "measure": "body margin to every canvas edge / canvas size", "minimum": TOL["frame_margin_norm"]},
                                       {"id": "contacts-on-ground", "measure": "back-projected tyre contacts reproduce wheelbase and track (m)", "tolerance": TOL["contact_on_ground_m"]},
                                       {"id": "sky-visible", "measure": "canvas rows above the facade top / canvas height (%)", "minimum": (pv.get("sky_min_pct") or {}).get("value", 0)}],
                        "proposed": {"vehicle_frame_width_pct": pv["vehicle_frame_width_pct"], "sky_pct": pv["sky_pct"], "sky_min_pct": pv["sky_min_pct"],
                                     "anchor_x_norm": pv["focal_point_x_norm"] if cr else {"value": 0.5, "class": "layout-definition",
                                                                                           "source": "owner composition choice 2026-12-11: centred (MarketPASS also right)"},
                                     **({"anchor_y_norm": pv["focal_point_y_norm"]} if cr else {})}},
    }
    return d


def horizon_tol(lid):
    return 0.02 if lid.startswith("CR") else TOL["horizon_y_norm"]


def _num(e):
    return None if not isinstance(e, dict) else e.get("value")


def validate(lid, parameter, measured, targets):
    """Check one measured record against the acceptance criteria and explicit targets. Returns (met, reasons).

    measured holds the quantities named in the acceptance criteria; targets holds the values to compare with
    (owner, printed or, for a virtual scene, its own design). A missing target is a reason, never a pass."""
    why = []

    def near(name, got, want, tol):
        if want is None:
            why.append(f"{name}:no-target")
        elif got is None:
            why.append(f"{name}:not-measured")
        elif abs(got - want) > tol + 1e-9:
            why.append(f"{name}:off-by-{round(got - want, 4)}")
    m, t = measured, targets
    if parameter == "camera":
        near("camera-height", m.get("camera_height_m"), t.get("camera_height_m"), TOL["camera_height_m"])
        near("camera-focal", m.get("focal_mm"), t.get("focal_mm"), TOL["focal_mm"])
        near("camera-pitch", m.get("pitch_deg"), t.get("pitch_deg"), TOL["pitch_deg"])
        near("camera-roll", m.get("horizon_tilt_deg"), t.get("roll_deg"), TOL["roll_deg"])
    elif parameter == "vehicle_angle":
        near("vehicle-yaw", m.get("vehicle_yaw_deg"), t.get("vehicle_yaw_deg"), TOL["vehicle_yaw_deg"])
        near("vehicle-pitch", m.get("vehicle_pitch_deg"), 0.0, TOL["vehicle_level_deg"])
        near("vehicle-roll", m.get("vehicle_roll_deg"), 0.0, TOL["vehicle_level_deg"])
    elif parameter == "wheel_steering":
        prof = t.get("steering_profile", "signature-straight")
        if prof == "signature-straight":
            near("signature-straight", m.get("front_steer_deg"), 0.0, TOL["signature_steer_deg"])
        else:
            near("sport-explicit-turn", m.get("front_steer_deg"), t.get("sport_steer_deg"), TOL["sport_steer_deg"])
            if m.get("front_steer_deg") is None or abs(m["front_steer_deg"]) < TOL["sport_min_steer_deg"]:
                why.append("sport-explicit-turn:not-turned")
    elif parameter == "building_perspective":
        near("facade-yaw", m.get("facade_yaw_deg"), t.get("facade_yaw_deg"), TOL["facade_yaw_deg"])
        for i, r in enumerate(m.get("vp_rows_minus_horizon_px") or [None]):
            if r is None or abs(r) > TOL["vp_on_horizon_px"]:
                why.append(f"vanishing-point-{i}-off-horizon")
        if t.get("horizon_y_norm") is not None:
            near("horizon-row", m.get("horizon_y_norm"), t["horizon_y_norm"], t.get("horizon_tolerance", TOL["horizon_y_norm"]))
    elif parameter == "shadow":
        if m.get("contact_shadows") != 4:
            why.append("contact-shadow-under-every-tyre:missing")
        if t.get("lighting") == "dusk":
            if m.get("cast_shadow") is not None:
                why.append("cast-shadow-at-dusk")
        else:
            near("cast-shadow-azimuth", m.get("cast_shadow_azimuth_error_deg"), 0.0, TOL["shadow_direction_deg"])
    elif parameter == "reflection":
        near("mirror-plane-is-ground", m.get("contact_mirror_offset_px"), 0.0, TOL["mirror_plane_px"])
        if not isinstance(m.get("ground_reflectance"), (int, float)) or not 0 <= m["ground_reflectance"] <= 1:
            why.append("ground-reflectance-missing")
    elif parameter == "positioning":
        near("frame-width", m.get("frame_width_pct"), t.get("frame_width_pct"), t.get("frame_width_tolerance_pct", TOL["frame_width_pct"]))
        near("anchor", m.get("anchor_x_norm"), t.get("anchor_x_norm"), TOL["anchor_norm"])
        if (m.get("min_margin_norm") or -1) < TOL["frame_margin_norm"]:
            why.append("whole-vehicle-in-frame:margin")
        near("contacts-on-ground", m.get("contact_reconstruction_error_m"), 0.0, TOL["contact_on_ground_m"])
        if (m.get("sky_pct") or 0) < t.get("sky_min_pct", 0) or (m.get("sky_pct") or 0) <= 0:
            why.append("sky-visible:below-minimum")
    else:
        raise ValueError(parameter)
    return not why, why


def build():
    rows = _rows()
    layouts = {lid: definitions(lid, rows) for lid in LAYOUT_IDS}
    classes = sorted({e["class"] for L in layouts.values() for p in L.values() for e in p["proposed"].values() if isinstance(e, dict)})
    body = {"schema": SCHEMA, "parameters": PARAMETERS, "tolerances": TOL, "tolerance_sources": TOL_SOURCE, "layouts": layouts,
            "proposed_value_classes": classes,
            "missing": {lid: sorted(f"{p}.{k}" for p, d in L.items() for k, e in d["proposed"].items() if e is None) for lid, L in layouts.items()},
            "standing": "requirements and acceptance criteria only; proposed values are owner design targets or numbers printed on authenticated illustrations; "
                        "nothing is a measurement, certification, approval or authorization to generate"}
    body["requirements_sha256"] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return body


def main():
    out = HERE.parent / "out" / "infiniti-layout-requirements-v1.json"
    out.write_text(json.dumps(build(), indent=1, sort_keys=True) + "\n")
    print(json.dumps({"layouts": len(LAYOUT_IDS), "parameters": len(PARAMETERS), "sha256": build()["requirements_sha256"]}))


if __name__ == "__main__":
    main()

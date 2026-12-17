"""Independent calibration framework for INFINITI Inventory (classic native family).

Covers the frontal and the off-angle Inventory backgrounds, each with separate
geometry slots for the Signature straight-wheel vehicle and the Sport
turned-wheel vehicle: four slots. Every slot starts empty. Nothing is borrowed
from the Hyundai Tucson pilot, whose Inventory specifications were measured for a
different vehicle and a different dealership. This module defines what has to be
measured and refuses any value that traces back to the Hyundai pilot; it invents
no number.
"""
import argparse
import datetime
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-infiniti-inventory-calibration-framework-v1"
SHA = re.compile(r"[0-9a-f]{64}")
BACKGROUNDS = {"frontal": "RI-G01", "off-angle": "RI-G02"}
PROFILES = {"signature-straight": "straight", "sport-turned": "turned"}
STATUSES = ["missing", "proposed", "measured", "independently_reviewed"]
# Provenance that is refused outright.
FORBIDDEN_TERMS = ("hyundai", "tucson", "gdsi", "5nmjecde8th818500", "dealership_camera_geometry_spec_sheet")
PARAMETERS = {
    "camera_height_m": {"unit": "m", "measure": "Camera eye height above the ground plane at the INFINITI Inventory dealership viewpoint."},
    "vehicle_yaw_deg": {"unit": "deg", "measure": "Vehicle yaw to the image plane for this background."},
    "lens_equivalent_mm": {"unit": "mm", "measure": "35 mm equivalent focal length of the reference photograph."},
    "camera_distance_m": {"unit": "m", "measure": "Camera to vehicle reference point distance."},
    "horizon_y_norm": {"unit": "fraction of canvas height", "measure": "Horizon line height on the reference."},
    "vehicle_anchor_norm": {"unit": "fraction of canvas", "measure": "Vehicle contact-point anchor on the reference."},
    "vehicle_width_norm": {"unit": "fraction of canvas width", "measure": "Vehicle width on the reference."},
    "front_wheel_steer_deg": {"unit": "deg", "measure": "Front wheel steering angle on the reference vehicle; straight slot is 0 by definition, turned slot is measured."},
    "facade_perspective_deg": {"unit": "deg", "measure": "Building facade angle to the image plane for this background."},
    "facade_vanishing_points_px": {"unit": "px", "measure": "Facade vanishing points on the reference, if finite."},
}
PROCEDURE = {
    "inputs": [
        "an approved ORIGINAL photographic reference of an INFINITI vehicle at the INFINITI dealership for this background and wheel profile, supplied with its filename and SHA-256",
        "the native classic-family canvas size from the pinned native screen-profile matrix",
        "the vehicle's published OEM dimensions, with the document and its SHA-256",
    ],
    "who": {"measurer": "a named person who marks and fits the reference", "independent_reviewer": "a different named person who repeats the marking without seeing the first result"},
    "from_which_reference": "the original for this slot only; a reference measured for another background, another wheel profile or another OEM is refused",
    "method_requirements": [
        "mark image-space points on the original, not on an annotated illustration",
        "record the method, the residual of the fit and the uncertainty with each value",
        "the Signature straight slot is measured on a straight-wheel reference and the Sport turned slot on a turned-wheel reference",
    ],
    "never": ["use a Hyundai or Tucson value, reference or fit", "copy a value between slots", "state a number printed on an illustration as a measurement"],
}


def slot_id(bg, prof):
    return f"inv-infiniti-{bg}-{prof}"


def build():
    slots = []
    for bg, layout in BACKGROUNDS.items():
        for prof, steer in PROFILES.items():
            slots.append({"id": slot_id(bg, prof), "layout": layout, "background": bg, "vehicle_profile": prof, "wheel_steering": steer,
                          "native_family": "classic",
                          "required_original_reference": f"INFINITI Inventory {bg} dealership background with a {steer}-wheel INFINITI vehicle",
                          "parameters": {k: {"status": "missing", "value": None, "provenance": None, **{"unit": v["unit"]}} for k, v in PARAMETERS.items()}})
    return {"schema": SCHEMA, "revision": "2026-12-17-r1", "oem": "infiniti", "destination": "inventory", "native_family": "classic",
            "independence": {"borrowed_from": None, "forbidden_provenance_terms": list(FORBIDDEN_TERMS)},
            "status_order": STATUSES, "parameter_definitions": PARAMETERS, "measurement_procedure": PROCEDURE, "slots": slots,
            "standing": "framework only; every value is missing; nothing measured, proposed-as-fact, borrowed or certified"}


def _strings(o):
    if isinstance(o, dict):
        for v in o.values():
            yield from _strings(v)
    elif isinstance(o, (list, tuple)):
        for v in o:
            yield from _strings(v)
    elif isinstance(o, str):
        yield o


def hyundai_pilot_values():
    """Numbers in the Hyundai-measured Inventory specifications, by parameter alias, used to flag silent reuse."""
    out = {}
    for cid in ("RI-01", "RI-02", "RI-03", "RI-04"):
        p = HERE / "out" / f"{cid}.spec.json"
        if not p.exists():
            continue
        e = json.loads(p.read_text())["evidence"]
        d3, cam = e["3_proposed_design_specification"], e["4_reproduced_virtual_scene_parameter"]["camera"]
        for k, name in (("camera_height_m", "camera_height_m"), ("vehicle_yaw_deg", "vehicle_yaw_deg"), ("lens_equivalent_mm", "lens_equivalent_mm"),
                        ("steering_candidate_deg", "front_wheel_steer_deg")):
            if d3.get(k) not in (None, 0):
                out.setdefault(name, set()).add(float(d3[k]))
        if cam.get("distance_m"):
            out.setdefault("camera_distance_m", set()).add(float(cam["distance_m"]))
    return out


def refuse(slot, name, entry, hyundai=None):
    """Reasons a slot parameter entry is refused; empty means it is acceptable for its status."""
    why = []
    st = entry.get("status")
    if st not in STATUSES:
        return ["unknown-status"]
    if name not in PARAMETERS:
        why.append("unknown-parameter")
    if st == "missing":
        if entry.get("value") not in (None, "") or entry.get("provenance"):
            why.append("missing-entry-carries-a-value")
        return why
    pv = entry.get("provenance")
    if not isinstance(pv, dict):
        return why + ["provenance-missing"]
    blob = " ".join(s.lower() for s in _strings(pv))
    if any(t in blob for t in FORBIDDEN_TERMS):
        why.append("hyundai-provenance")
    if str(pv.get("oem", "infiniti")).lower() != "infiniti":
        why.append("provenance-oem-is-not-infiniti")
    if pv.get("slot", slot["id"]) != slot["id"]:
        why.append("value-copied-from-another-slot")
    if entry.get("value") in (None, ""):
        why.append("value-missing")
    if name == "front_wheel_steer_deg" and entry.get("value") is not None:
        v = float(entry["value"])
        if slot["wheel_steering"] == "straight" and v != 0:
            why.append("steering-on-straight-wheel-slot")
        if slot["wheel_steering"] == "turned" and v == 0:
            why.append("zero-steering-on-turned-wheel-slot")
    if st == "proposed":
        if not (pv.get("rationale") and pv.get("source")):
            why.append("proposed-needs-rationale-and-source")
        return why
    if not (str(pv.get("original_reference_filename") or "").strip() and SHA.fullmatch(str(pv.get("original_reference_sha256") or ""))):
        why.append("original-reference-filename-and-sha256-required")
    if not str(pv.get("measurer") or "").strip():
        why.append("measurer-required")
    try:
        datetime.date.fromisoformat(str(pv.get("date")))
    except ValueError:
        why.append("date-required")
    hv = (hyundai or {}).get(name, set())
    try:
        if entry.get("value") is not None and float(entry["value"]) in hv and pv.get("attests_not_derived_from_hyundai") is not True:
            why.append("equals-hyundai-pilot-value-without-attestation")
    except (TypeError, ValueError):
        pass
    if st == "independently_reviewed":
        rv = str(pv.get("independent_reviewer") or "").strip()
        if not rv:
            why.append("independent-reviewer-required")
        elif rv == str(pv.get("measurer") or "").strip():
            why.append("reviewer-is-the-measurer")
    return why


def evaluate(fw, hyundai=None):
    """Per Inventory layout: whether all its slots are independently reviewed, and what is not."""
    hyundai = hyundai_pilot_values() if hyundai is None else hyundai
    per_layout, slots_out = {}, {}
    for s in fw["slots"]:
        refused, unreviewed = {}, []
        for name in PARAMETERS:
            e = (s["parameters"] or {}).get(name) or {"status": "missing"}
            why = refuse(s, name, e, hyundai)
            if why:
                refused[name] = why
            if why or e.get("status") != "independently_reviewed":
                unreviewed.append(name)
        slots_out[s["id"]] = {"complete": not unreviewed, "unreviewed_parameters": unreviewed, "refused": refused}
        L = per_layout.setdefault(s["layout"], {"independently_reviewed": True, "unreviewed": []})
        if unreviewed:
            L["independently_reviewed"] = False
            L["unreviewed"].append(s["id"])
    return per_layout, slots_out


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE / "infiniti-inventory-calibration-framework-v1.json"))
    a = ap.parse_args()
    fw = build()
    Path(a.out).write_text(json.dumps(fw, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"slots": len(fw["slots"]), "layouts": evaluate(fw)[0]}))


if __name__ == "__main__":
    sys.exit(main())

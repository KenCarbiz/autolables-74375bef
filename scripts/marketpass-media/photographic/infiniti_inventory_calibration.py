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
sys.path.insert(0, str(HERE))
import identity as ID  # noqa: E402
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
            "reference_survey": {"images_reviewed": 7, "infiniti_inventory_references": 0,
                                 "result": "none of the seven authenticated reference sheets shows an INFINITI vehicle at an INFINITI Inventory dealership",
                                 "not_usable": ["ref-grid-a#RI-G01 (Hyundai)", "ref-grid-a#RI-G02 (Hyundai)", "ref-grid-b#RI-G01 (Hyundai)", "ref-grid-b#RI-G02 (Hyundai)",
                                                "ref-inventory-blueprint (Hyundai; MarketPASS rear-right building)"],
                                 "blocker": "an INFINITI Inventory frontal and off-angle dealership reference, each with a Signature straight-wheel and a Sport turned-wheel INFINITI vehicle, is still required; all four slots stay missing"},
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


# A value within this absolute distance of a Hyundai pilot number for the same parameter is treated as that number.
HYUNDAI_TOLERANCE = 1e-3
# A value this close to a Hyundai pilot value counts as reused (near copies included), by parameter unit.
HYUNDAI_MATCH = {"camera_height_m": 0.005, "vehicle_yaw_deg": 0.5, "lens_equivalent_mm": 1.0, "camera_distance_m": 0.05, "horizon_y_norm": 0.005,
                 "vehicle_anchor_norm": 0.005, "vehicle_width_norm": 0.005, "facade_vanishing_points_px": 2.0, "front_wheel_steer_deg": 0.5,
                 "facade_perspective_deg": 0.5}
HYUNDAI_PILOT_FILES = ("RI-01", "RI-02", "RI-03", "RI-04")


def hyundai_match(name, x, hyundai):
    """The Hyundai pilot value x matches (within the parameter tolerance), or None."""
    tol = max(HYUNDAI_TOLERANCE, HYUNDAI_MATCH.get(name, HYUNDAI_TOLERANCE))
    return next((h for h in sorted(hyundai.get(name, ())) if x != 0 and abs(x - h) <= tol), None)


def _flat(v):
    if isinstance(v, (list, tuple)):
        for x in v:
            yield from _flat(x)
    elif isinstance(v, (int, float)) and not isinstance(v, bool):
        yield float(v)


def hyundai_pilot_values(pilot_dir=None, steering_file=None):
    """Every number in the Hyundai-measured Inventory specifications, by framework parameter, used to flag silent reuse,
    plus every Hyundai Sport steering candidate (12, 15, 20 and 22 deg on the Tucson). A missing file or one not marked
    oem hyundai raises, so reuse can never be checked against a partial set."""
    out = {}
    pilot_dir = Path(pilot_dir) if pilot_dir else HERE / "out" / "hyundai-pilot"

    def add(name, v):
        for x in _flat(v):
            if x != 0:
                out.setdefault(name, set()).add(x)
    for cid in HYUNDAI_PILOT_FILES:
        p = pilot_dir / f"{cid}.hyundai-pilot.spec.json"
        if not p.exists():
            raise FileNotFoundError("Hyundai pilot specification missing; reuse cannot be checked: " + p.name)
        sp = json.loads(p.read_text())
        if sp.get("oem") != "hyundai":
            raise ValueError("Hyundai pilot specification is not marked oem hyundai: " + p.name)
        e = sp["evidence"]
        d3, rep_ = e["3_proposed_design_specification"], e["4_reproduced_virtual_scene_parameter"]
        cam, fit, proof = rep_["camera"], rep_.get("building_fit") or {}, rep_.get("measured_on_proof") or {}
        for k, name in (("camera_height_m", "camera_height_m"), ("vehicle_yaw_deg", "vehicle_yaw_deg"), ("lens_equivalent_mm", "lens_equivalent_mm"),
                        ("steering_candidate_deg", "front_wheel_steer_deg")):
            add(name, d3.get(k))
        add("camera_distance_m", cam.get("distance_m"))
        add("horizon_y_norm", (sp.get("anchors_normalized") or {}).get("horizon_norm"))
        add("vehicle_anchor_norm", (sp.get("anchors_normalized") or {}).get("vehicle_centre_norm"))
        add("vehicle_width_norm", proof.get("vehicle_width_norm"))
        add("facade_perspective_deg", fit.get("facade_yaw_deg_to_image_plane"))
        add("facade_vanishing_points_px", fit.get("vanishing_point_px") or proof.get("vanishing_point_px"))
    sc = json.loads(Path(steering_file or HERE / "out" / "steering-candidates.json").read_text())
    cands = [c["steering_deg"]["outer"] for c in sc.get("candidates", [])]
    if not cands:
        raise ValueError("Hyundai Sport steering candidates missing")
    add("front_wheel_steer_deg", cands)
    return out


def norm(s):
    return " ".join(str(s or "").casefold().split())


def slot_set_problems(fw):
    """The slot set is derived in code; a document that drops, adds or alters a slot is refused."""
    want = {s["id"]: s for s in build()["slots"]}
    got = [s.get("id") for s in fw.get("slots") or []]
    bad = []
    if sorted(got) != sorted(want):
        bad.append("slot-set-differs-from-the-framework: " + ",".join(sorted(set(want) ^ set(got))))
    for s in fw.get("slots") or []:
        w = want.get(s.get("id"))
        if w and any(s.get(k) != w[k] for k in ("layout", "background", "vehicle_profile", "wheel_steering", "native_family")):
            bad.append(f"{s['id']}:slot-attributes-altered")
        if w and set(s.get("parameters") or {}) != set(PARAMETERS):
            bad.append(f"{s['id']}:parameter-set-altered")
    return bad


def refuse(slot, name, entry, hyundai=None, blocked_digests=frozenset(), accounts=frozenset(), pinned=frozenset(), roles=None):
    """Reasons a slot parameter entry is refused; empty means it is acceptable for its status.

    roles: the registry generator and owner-approval ids; neither may measure or review a slot."""
    why = []
    parties = {v for v in ((roles or {}).get("generator_id"), (roles or {}).get("owner_approval_id")) if ID.is_account_id(v)}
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
    if pv.get("slot") != slot["id"]:
        why.append("provenance-slot-missing-or-another-slot")
    if entry.get("value") in (None, ""):
        why.append("value-missing")
    if name == "front_wheel_steer_deg" and entry.get("value") is not None:
        try:
            v = float(entry["value"])
        except (TypeError, ValueError):
            return why + ["steering-value-not-numeric"]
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
    d = str(pv.get("original_reference_sha256") or "")
    if d in blocked_digests:
        why.append("reference-is-an-illustration-historical-or-hyundai-digest")
    elif SHA.fullmatch(d) and d not in pinned:
        why.append("reference-digest-not-a-pinned-original")
    mid = pv.get("measurer_id")
    if not (ID.is_account_id(mid) and mid in accounts):
        why.append("measurer-account-id-missing-or-unregistered")
    hv = (hyundai or {}).get(name, set())
    try:
        flat = _flat(entry["value"]) if entry.get("value") is not None else []
        if any(hyundai_match(name, x, hyundai or {}) is not None for x in flat):
            why.append("equals-hyundai-pilot-value")
    except (TypeError, ValueError):
        why.append("value-not-numeric")
    if st == "independently_reviewed":
        rv = norm(pv.get("independent_reviewer"))
        rid = pv.get("independent_reviewer_id")
        if not rv:
            why.append("independent-reviewer-required")
        elif rv == norm(pv.get("measurer")):
            why.append("reviewer-is-the-measurer")
        if not (ID.is_account_id(rid) and rid in accounts):
            why.append("reviewer-account-id-missing-or-unregistered")
        elif rid == mid:
            why.append("reviewer-is-the-measurer")
        if rid in parties:
            why.append("reviewer-is-the-generator-or-owner")
    if mid in parties:
        why.append("measurer-is-the-generator-or-owner")
    return why


def evaluate(fw, hyundai=None, blocked_digests=frozenset(), accounts=frozenset(), pinned=frozenset(), roles=None):
    """Per Inventory layout: whether all its canonical slots are independently reviewed, and what is not.

    The required slots come from build(), not from the document. Each reference digest may serve one slot only."""
    hyundai = hyundai_pilot_values() if hyundai is None else hyundai
    problems = slot_set_problems(fw)
    canon = build()["slots"]
    have = {s.get("id"): s for s in fw.get("slots") or []}
    per_layout = {L: {"independently_reviewed": not problems, "unreviewed": [], "problems": list(problems), "values": {}} for L in BACKGROUNDS.values()}
    slots_out, seen = {}, {}
    for c in canon:
        s = have.get(c["id"]) or c
        refused, unreviewed = {}, []
        for name in PARAMETERS:
            e = (s.get("parameters") or {}).get(name) or {"status": "missing"}
            why = refuse(c, name, e, hyundai, blocked_digests, accounts, pinned, roles)
            d = str((e.get("provenance") or {}).get("original_reference_sha256") or "")
            if d and e.get("status") not in ("missing", None):
                seen.setdefault(d, set()).add(c["id"])
            if why:
                refused[name] = why
            if why or e.get("status") != "independently_reviewed":
                unreviewed.append(name)
        slots_out[c["id"]] = {"complete": not unreviewed, "unreviewed_parameters": unreviewed, "refused": refused}
    for d, ids in seen.items():
        if len(ids) > 1:
            for i in ids:
                slots_out[i]["complete"] = False
                slots_out[i]["refused"]["_reference"] = ["reference-digest-reused-across-slots"]
    for c in canon:
        L = per_layout[c["layout"]]
        r = slots_out[c["id"]]
        if not r["complete"]:
            L["independently_reviewed"] = False
            L["unreviewed"].append(c["id"])
        elif L["independently_reviewed"] or not problems:
            L["values"][c["id"]] = {n: ((have.get(c["id"]) or c)["parameters"][n]["value"]) for n in PARAMETERS}
    for L in per_layout.values():
        if not L["independently_reviewed"]:
            L["values"] = {}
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

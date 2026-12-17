"""The single standardized MarketPASS vehicle camera across daylight and dusk.

Owner direction 2026-12-15 11:37: one standardized MarketPASS Signature camera.
Every MarketPASS composition, in every lighting profile, must bind to the same
camera record. Lighting and season change the background and light only; they
never change the camera. This module reads the camera values and compares them;
it never edits them.
"""
import hashlib
import json
import re

CAMERA_KEYS_3 = ("vehicle_yaw_deg", "camera_height_m", "lens_equivalent_mm", "roll_deg", "pitch_deg", "steering_candidate_deg")
CAMERA_KEYS_4 = ("azimuth_deg", "camera_height_m", "focal_mm", "pitch_deg", "distance_m")
# shift_x and shift_y frame the vehicle for a placement; they are not the camera.
PLACEMENT_KEYS = ("shift_x", "shift_y")
OVERRIDE = re.compile(r"(season|daylight|dusk|lighting|time_of_day).*camera|camera.*(season|daylight|dusk|lighting|time_of_day)", re.I)


def _digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def camera_record(spec):
    ev = spec.get("evidence") or {}
    d3 = ev.get("3_proposed_design_specification") or {}
    d4 = (ev.get("4_reproduced_virtual_scene_parameter") or {}).get("camera") or {}
    rec = {"camera_profile_id": spec.get("camera_profile_id"), "camera_revision": spec.get("camera_revision"),
           "steering_profile": spec.get("steering_profile"),
           "design": {k: d3.get(k) for k in CAMERA_KEYS_3}, "reproduced": {k: d4.get(k) for k in CAMERA_KEYS_4}}
    return {"id": rec["camera_profile_id"], "digest": _digest(rec), "record": rec}


def _override_keys(o, path=""):
    hits = []
    if isinstance(o, dict):
        for k, v in o.items():
            if OVERRIDE.search(str(k)):
                hits.append(f"{path}/{k}")
            hits += _override_keys(v, f"{path}/{k}")
    return hits


def check(specs):
    """Return the standard record, which compositions are bound, and every divergence."""
    mp = {cid: s for cid, s in sorted(specs.items()) if s.get("destination") == "marketpass"}
    recs = {cid: camera_record(s) for cid, s in mp.items()}
    out = {"standard": None, "bound": [], "divergences": [], "lighting_profiles": sorted({s.get("lighting_profile") for s in mp.values()})}
    if not recs:
        return out
    ref_id = sorted(recs)[0]
    ref = recs[ref_id]
    out["standard"] = {"id": ref["id"], "digest": ref["digest"], "reference_composition": ref_id}
    for cid, r in recs.items():
        if r["digest"] == ref["digest"] and r["id"] == ref["id"]:
            out["bound"].append(cid)
        else:
            out["divergences"].append({"composition": cid, "kind": "camera-record-differs", "lighting": mp[cid].get("lighting_profile"),
                                       "expected_digest": ref["digest"], "digest": r["digest"]})
        for hit in _override_keys(mp[cid]):
            out["divergences"].append({"composition": cid, "kind": "time-of-day-or-season-camera-override", "detail": hit})
    by_place = {}
    for cid, s in mp.items():
        sh = (((s.get("evidence") or {}).get("4_reproduced_virtual_scene_parameter") or {}).get("camera") or {})
        by_place.setdefault(s.get("vehicle_placement"), {})[cid] = {k: sh.get(k) for k in PLACEMENT_KEYS}
    for place, members in sorted(by_place.items()):
        vals = {_digest(v) for v in members.values()}
        if len(vals) > 1:
            out["divergences"].append({"kind": "placement-framing-differs-across-lighting", "placement": place, "compositions": sorted(members)})
    out["divergences"].sort(key=lambda d: json.dumps(d, sort_keys=True))
    out["uniform"] = not out["divergences"]
    return out

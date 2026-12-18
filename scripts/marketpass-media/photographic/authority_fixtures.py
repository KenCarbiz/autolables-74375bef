"""Synthetic inputs for tests only: a fully satisfied authority, built by mutating copies.

Nothing here is evidence. It exists so tests can prove the ledger and the
regeneration calculator are not constants: they must accept a complete,
consistent, synthetic record and refuse every forged or partial one.
"""
import copy
import sys
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import six_layout_authority as S  # noqa: E402

ALL = ["MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"]


def account(name):
    return str(uuid.uuid5(uuid.NAMESPACE_URL, "synthetic-account/" + name))


def certify(spec, tag):
    ev = spec["evidence"]
    ev["5_verified_physical_measurement"] = {"evidence_sha256": (tag * 64)[:64], "reviewed_by": "reviewer-a-" + tag, "measured_by": "measurer-" + tag,
                                             "reviewed_by_id": account("reviewer-a-" + tag), "measured_by_id": account("measurer-" + tag)}
    ev["6_independently_approved_photographic_composition"] = {"evidence_sha256": ("f" + tag * 64)[:64], "reviewed_by": "independent-" + tag,
                                                               "reviewed_by_id": account("independent-" + tag)}


def accounts_for(specs):
    out = set()
    for sp in specs.values():
        for n in ("5_verified_physical_measurement", "6_independently_approved_photographic_composition"):
            r = sp["evidence"].get(n)
            if isinstance(r, dict):
                out |= {r.get("reviewed_by_id"), r.get("measured_by_id")} - {None}
    return sorted(out)


SYNTHETIC_RI = {"camera_height_m": 2.11, "vehicle_yaw_deg": 33.0, "lens_equivalent_mm": 85, "camera_distance_m": 9.99, "horizon_y_norm": 0.371,
                "vehicle_anchor_norm": [0.41, 0.52], "vehicle_width_norm": 0.61, "facade_perspective_deg": 7.5, "facade_vanishing_points_px": None}
SYNTHETIC_STEER = {"straight": 0, "turned": 17.5}


def full(specs, registry, layouts=ALL):
    """Return (specs, registry, evidence) in which the listed layouts meet every requirement.

    Reference digests are synthetic non-illustration digests; Inventory values are synthetic and not Hyundai values."""
    specs, registry = copy.deepcopy(specs), copy.deepcopy(registry)
    tags = iter("abcdef0123456789")
    by_layout = {L["id"]: L for L in S.LAYOUTS}
    items = {i["id"]: i for i in registry["original_photographic_references"]["items"]}
    framework = {}
    for lid in layouts:
        tag = next(tags)
        for cid in by_layout[lid]["compositions"]:
            sp = specs[cid]
            certify(sp, tag + cid[-1])
            ref = sp["evidence"]["1_original_approved_visual_reference"]
            ref["kind"] = "synthetic original photographic reference (test only)"
            if lid.startswith("MP") or lid.startswith("RI"):
                ref["sha256"] = ("e" + tag + cid[-1] * 62)[:64]
            sp["oem"] = "infiniti"
            if lid.startswith("RI"):
                mid = "synthetic-" + cid
                steer = "turned" if sp["steering_profile"].startswith("sport") else "straight"
                registry["original_measurements"].append({"id": mid, "steering": steer, "vehicle": "synthetic", "illustrated_values": {}})
                ref["measurement_id"] = mid
                e = sp["evidence"]
                e["3_proposed_design_specification"].update({"camera_height_m": 2.11, "vehicle_yaw_deg": 33.0, "lens_equivalent_mm": 85,
                                                              "steering_candidate_deg": SYNTHETIC_STEER[steer]})
                e["4_reproduced_virtual_scene_parameter"]["camera"]["distance_m"] = 9.99
                sp["anchors_normalized"]["horizon_norm"] = 0.371
                bg = "frontal" if lid == "RI-G01" else "off-angle"
                prof = "sport-turned" if steer == "turned" else "signature-straight"
                framework.setdefault(lid, {"independently_reviewed": True, "unreviewed": [], "problems": [], "values": {}})["values"][f"inv-infiniti-{bg}-{prof}"] = \
                    dict(SYNTHETIC_RI, front_wheel_steer_deg=SYNTHETIC_STEER[steer])
            if lid.startswith("CR"):
                sp["canvas"], sp["native_screen_profile"] = [1920, 1080], "mp-ref02-desktop"
                if lid == "CR-G02":
                    it = items["orig-cr-qx80-white-dealership"]
                    ref.update({"reference": it["repo_path"], "sha256": it["sha256"], "measurement_id": "m-orig-cr-qx80-white-dealership"})
    visual = {lid: {"bound": True, "class": "visual-direction", "primary": {"image": "synthetic", "tile": "whole", "sha256": "d" * 64, "vehicle": "infiniti", "lighting": "x"},
                    "corroborating": [], "problems": [], "blocker": None} for lid in layouts}
    visual["_customer_room_identity"] = {"distinct": True, "same": [], "rule": "synthetic"}
    evidence = {"visual": visual, "accounts": accounts_for(specs), "surface": {lid: {"certified": True, "unmet": []} for lid in layouts}, "framework": framework,
                "delivery": {"approved_outputs": {lid: 1 for lid in layouts}, "activation": {"marketpass": True, "inventory": True, "customer-room": True}}}
    return specs, registry, evidence

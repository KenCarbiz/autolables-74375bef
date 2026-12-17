"""Synthetic inputs for tests only: a fully satisfied authority, built by mutating copies.

Nothing here is evidence. It exists so tests can prove the ledger and the
regeneration calculator are not constants: they must accept a complete,
consistent, synthetic record and refuse every forged or partial one.
"""
import copy
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import six_layout_authority as S  # noqa: E402

ALL = ["MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"]


def certify(spec, tag):
    ev = spec["evidence"]
    ev["5_verified_physical_measurement"] = {"evidence_sha256": (tag * 64)[:64], "reviewed_by": "reviewer-a-" + tag, "measured_by": "measurer-" + tag}
    ev["6_independently_approved_photographic_composition"] = {"evidence_sha256": ("f" + tag * 64)[:64], "reviewed_by": "independent-" + tag}


def full(specs, registry, layouts=ALL):
    """Return (specs, registry, evidence) in which the listed layouts meet every requirement."""
    specs, registry = copy.deepcopy(specs), copy.deepcopy(registry)
    tags = iter("abcdef0123456789")
    by_layout = {L["id"]: L for L in S.LAYOUTS}
    for lid in layouts:
        tag = next(tags)
        for cid in by_layout[lid]["compositions"]:
            sp = specs[cid]
            certify(sp, tag + cid[-1])
            ref = sp["evidence"]["1_original_approved_visual_reference"]
            ref["kind"] = "synthetic original photographic reference (test only)"
            sp["oem"] = "infiniti"
            if lid.startswith("RI"):
                mid = "synthetic-" + cid
                steer = "turned" if sp["steering_profile"].startswith("sport") else "straight"
                registry["original_measurements"].append({"id": mid, "steering": steer, "vehicle": "synthetic", "illustrated_values": {}})
                ref["measurement_id"] = mid
                d3 = sp["evidence"]["3_proposed_design_specification"]
                d3["steering_candidate_deg"] = (d3.get("steering_candidate_deg") or 12) if steer == "turned" else 0
            if lid.startswith("CR"):
                sp["canvas"], sp["native_screen_profile"] = [1920, 1080], "mp-ref02-desktop"
                if lid == "CR-G02":
                    mid = "synthetic-cr-g02"
                    registry["original_measurements"].append({"id": mid, "steering": "straight", "vehicle": "synthetic", "vehicle_points": {"x": [1, 2]}, "illustrated_values": {}})
                    ref.update({"reference": "synthetic/cr-g02-original.webp", "sha256": "9" * 64, "measurement_id": mid})
    evidence = {"surface": {lid: {"certified": True, "unmet": []} for lid in layouts},
                "framework": {"RI-G01": {"independently_reviewed": True, "unreviewed": []}, "RI-G02": {"independently_reviewed": True, "unreviewed": []}},
                "delivery": {"approved_outputs": {lid: 1 for lid in layouts}, "activation": {"marketpass": True, "inventory": True, "customer-room": True}}}
    return specs, registry, evidence

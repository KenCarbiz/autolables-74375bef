"""Validate the provisional design specifications against Ken's original
approved artwork, not only against the annotated illustrations.

MarketPASS Signature (provisional 2026-12-15): yaw 27 deg, height 1.10 m,
70 mm, roll 0. Checked on the original QX65 Signature masters, with the
earlier 38 deg target and a free fit shown beside it for comparison.

Customer Room is calibrated independently: nothing from MarketPASS is
assumed. Its originals are fitted freely and its building measured with the
camera that fits the vehicle.

The originals are read from the pinned private repository and only their
digests and measured numbers are kept here. Overlays drawn on them are review
material for the owner and are never committed.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import geometry as G  # noqa: E402

PROVISIONAL_MP = {"azimuth_deg": 27.0, "camera_height_m": 1.10, "focal_mm": 70.0, "roll_deg": 0.0}
PREVIOUS_MP = {"azimuth_deg": 38.0, "camera_height_m": 1.10}
# Agreement band for a fixed-specification fit on a by-eye marking, as a
# fraction of the canvas width. A proposal for review, not a certified tolerance.
PROPOSED_RMS_FRACTION = 0.006


def _fit(m, veh, **kw):
    f = G.fit_camera(m, veh, kw.pop("height", 1.10), **kw)
    w = G.canvas_of(m)[0]
    return {"azimuth_deg": round(f["camera"]["azimuth_deg"], 2), "camera_height_m": round(f["camera"]["camera_height_m"], 3),
            "distance_m": round(f["camera"]["distance_m"], 2), "rms_px": round(f["rms_px"], 2), "rms_fraction_of_width": round(f["rms_px"] / w, 4),
            "horizon_residual_px": f.get("horizon_residual_px"), "per_point_px": f["per_point_px"], "camera": f["camera"]}


def validate(refs=None):
    refs = refs or G.load_refs()
    out = {"schema": "mp-original-reference-validation-v1", "provisional_marketpass": PROVISIONAL_MP,
           "proposed_rms_fraction": PROPOSED_RMS_FRACTION, "marketpass": [], "customer_room": [], "illustrations_at_provisional": []}
    for m in refs["original_measurements"]:
        veh = refs["vehicles"][m["vehicle"]]
        if m["family"] == "marketpass-signature-vehicle":
            prov = _fit(m, veh, azimuth=27.0, height=1.10, use_horizon=False)
            prev = _fit(m, veh, azimuth=38.0, height=1.10, use_horizon=False)
            free = _fit(m, veh, azimuth=30.0, height=1.0, free_azimuth=True, free_height=True, use_horizon=False)
            yaw_only = _fit(m, veh, azimuth=30.0, height=1.10, free_azimuth=True, use_horizon=False)
            for r in (prov, prev, free, yaw_only):
                r.pop("camera")
            out["marketpass"].append({"measurement": m["id"], "reference": m["reference"], "vehicle": veh["model"],
                                      "at_provisional_27deg_1_10m": prov, "at_previous_38deg_1_10m": prev,
                                      "free_yaw_at_1_10m": yaw_only, "free_yaw_and_height": free,
                                      "provisional_within_proposed_band": prov["rms_fraction_of_width"] <= PROPOSED_RMS_FRACTION})
        elif m["family"] == "customer-room":
            free = _fit(m, veh, azimuth=25.0, height=1.0, free_azimuth=True, free_height=True)
            b = G.fit_building(m, free["camera"])
            free.pop("camera")
            out["customer_room"].append({"measurement": m["id"], "reference": m["reference"], "vehicle": veh["model"], "independent_free_fit": free,
                                         "building": {k: b[k] for k in ("rms_px", "per_point_px", "facade_yaw_deg_to_image_plane", "projected_roofline_deg",
                                                                        "vanishing_point_px", "vanishing_point_sigma_x_px", "building_height_m")}})
    for m in refs["measurements"]:
        if m["family"] != "marketpass-default":
            continue
        veh = refs["vehicles"][m["vehicle"]]
        prov = _fit(m, veh, azimuth=27.0, height=1.10)
        b = G.fit_building(m, prov.pop("camera"))
        out["illustrations_at_provisional"].append({"measurement": m["id"], "vehicle_fit": prov,
                                                    "building": {k: b[k] for k in ("rms_px", "facade_yaw_deg_to_image_plane", "projected_roofline_deg", "vanishing_point_px", "building_height_m")}})
    mp = out["marketpass"]
    yaws = [r["free_yaw_at_1_10m"]["azimuth_deg"] for r in mp]
    hts = [r["free_yaw_and_height"]["camera_height_m"] for r in mp]
    out["summary"] = {
        "marketpass_originals": len(mp),
        "marketpass_free_yaw_at_1_10m_deg": {"min": min(yaws), "max": max(yaws), "mean": round(float(np.mean(yaws)), 2)},
        "marketpass_free_height_m": {"min": min(hts), "max": max(hts), "mean": round(float(np.mean(hts)), 3)},
        "provisional_rms_fraction": [r["at_provisional_27deg_1_10m"]["rms_fraction_of_width"] for r in mp],
        "previous_38deg_rms_fraction": [r["at_previous_38deg_1_10m"]["rms_fraction_of_width"] for r in mp],
        "customer_room_independent": [{"m": r["measurement"], "yaw": r["independent_free_fit"]["azimuth_deg"], "height": r["independent_free_fit"]["camera_height_m"],
                                       "facade_to_image_plane": r["building"]["facade_yaw_deg_to_image_plane"], "roofline_deg": r["building"]["projected_roofline_deg"]} for r in out["customer_room"]],
        "standing": "image-space estimates on by-eye markings; comparison evidence only; nothing verified, certified or registered"}
    return out


def overlays(out_dir, refs=None):
    """Review overlays on the originals (owner review only; never committed)."""
    from PIL import Image, ImageDraw
    from virtual_calibration_scene import vehicle_points
    refs = refs or G.load_refs()
    src = {i["id"]: Path("/tmp/orig") / Path(i["repo_path"]).name.replace(".webp", ".png") for i in refs["original_photographic_references"]["items"]}
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    for m in refs["original_measurements"]:
        veh = refs["vehicles"][m["vehicle"]]
        if m["family"] == "marketpass-signature-vehicle":
            f = G.fit_camera(m, veh, 1.10, azimuth=27.0, use_horizon=False); label = "27 deg / 1.10 m (provisional)"
        else:
            f = G.fit_camera(m, veh, 1.0, azimuth=25.0, free_azimuth=True, free_height=True); label = "independent free fit"
        cam = f["camera"]; w, h, _ = G.canvas_of(m)
        im = Image.open(src[m["reference"]]).convert("RGB"); d = ImageDraw.Draw(im, "RGBA")
        pts = vehicle_points(veh)
        for n in ("front_driver", "front_passenger", "rear_driver", "rear_passenger"):
            (x, y), = G.project(cam, [pts[n + "_contact"]], w, h)
            d.ellipse([x - 7, y - 7, x + 7, y + 7], outline=(0, 220, 255), width=3)
            (x, y), = G.project(cam, [pts[n + "_wheel_centre"]], w, h)
            d.line([(x - 14, y), (x + 14, y)], fill=(0, 220, 255), width=3); d.line([(x, y - 14), (x, y + 14)], fill=(0, 220, 255), width=3)
        for k, (x, y) in m["vehicle_points"].items():
            d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(235, 40, 40))
        K, R, c = G.camera_matrices(cam, w, h)
        d.line([(0, K[1, 2]), (w, K[1, 2])], fill=(235, 40, 40), width=2)
        if m.get("building_points"):
            b = G.fit_building(m, cam)
            bp = {k: np.array(v) for k, v in b["points_vehicle_frame"].items()}
            for a_, b_ in (("near_roof", "far_roof"), ("near_base", "far_base"), ("near_base", "near_roof"), ("far_base", "far_roof")):
                d.line([tuple(p) for p in G.project(cam, [bp[a_], bp[b_]], w, h)], fill=(255, 214, 0), width=3)
        d.rectangle([0, 0, w, 40], fill=(0, 0, 0, 190))
        d.text((10, 10), f"{m['reference']}  {label}: yaw {cam['azimuth_deg']:.1f}, h {cam['camera_height_m']:.2f} m, rms {f['rms_px']:.1f} px  (red = marked, cyan = model, yellow = fitted building, red line = horizon)  REVIEW ONLY - NOT VERIFIED",
               fill=(255, 255, 255))
        im.save(out / f"validate-{m['reference']}.png")


if __name__ == "__main__":
    res = validate()
    print(json.dumps(res["summary"], indent=1))
    print(json.dumps([(r["measurement"], r["vehicle_fit"]["rms_px"], r["building"]) for r in res["illustrations_at_provisional"]], indent=0))
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(res, indent=1) + "\n")
    if len(sys.argv) > 2:
        overlays(sys.argv[2])

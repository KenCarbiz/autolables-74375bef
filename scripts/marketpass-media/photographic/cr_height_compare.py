"""Customer Room: 0.73 m versus 0.82 m (yaw 28.3 deg, 70 mm) on the original
QX60 and QX80 panoramic references, with the horizon held at each image's
facade vanishing row and at a common row 420.

Before comparing rows the two originals are checked to share native
resolution and the top-left pixel origin (no annotation header is ever part
of these coordinates). Scores per candidate: vehicle landmark residual
(px, fraction of width, fraction of vehicle box diagonal), building residual
with the same camera, and the vehicle's width fraction of the canvas
(reference about 20%).
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
import original_calibration as OC  # noqa: E402

CANDIDATES_M = (0.73, 0.82)
YAW, FOCAL, COMMON_ROW = 28.3, 70.0, 420.0
REFS = ("orig-cr-qx60-white-dealership", "orig-cr-qx80-white-dealership")
FILES = {"orig-cr-qx60-white-dealership": "white-master-qx60-white-dealership.png", "orig-cr-qx80-white-dealership": "white-master-qx80-white-dealership.png"}


def check_coordinates(artwork_dir="/tmp/orig"):
    from PIL import Image
    sizes = {r: Image.open(Path(artwork_dir) / f).size for r, f in FILES.items()}
    same = len(set(sizes.values())) == 1
    return {"native_sizes": {k: list(v) for k, v in sizes.items()}, "same_native_resolution": same, "origin": "top-left pixel (0,0), y down, no header offset",
            "normalisation": "none needed" if same else "rows compared as fractions of each image height"}


def evaluate(height, horizon_rows, refs):
    out = {}
    for ref in REFS:
        o = next(x for x in OC.OBS if x["ref"] == ref)
        m = next(x for x in refs["original_measurements"] if x["reference"] == ref)
        m = dict(m, horizon_y=horizon_rows[ref])
        veh = refs["vehicles"][m["vehicle"]]
        saved = OC.HORIZON_SIGMA_PX; OC.HORIZON_SIGMA_PX = 0.5
        try:
            f = OC.fit_family([dict(o, horizon_y=horizon_rows[ref])], refs, FOCAL, fixed=(YAW, height))
        finally:
            OC.HORIZON_SIGMA_PX = saved
        r = f["per_reference"][0]
        cam = {"azimuth_deg": YAW, "camera_height_m": height, "focal_mm": FOCAL, "pitch_deg": 0.0, "distance_m": r["distance_m"], "shift_x": r["shift"][0], "shift_y": r["shift"][1]}
        b = G.fit_building(m, cam)
        W = o["canvas"][2]; bb = r["vehicle_bbox_px"]
        out[ref] = {"horizon_row": horizon_rows[ref], "vehicle_rms_px": r["rms_px"], "vehicle_rms_fraction_of_width": r["rms_fraction_of_width"],
                    "vehicle_rms_fraction_of_bbox_diagonal": r["rms_fraction_of_vehicle_bbox_diagonal"], "building_rms_px": round(b["rms_px"], 2),
                    "building_height_m": b["building_height_m"], "projected_roofline_deg": b["projected_roofline_deg"],
                    "vehicle_width_fraction_of_canvas": round((bb[2] - bb[0]) / W, 4), "distance_m": r["distance_m"]}
    tot = float(np.mean([v["vehicle_rms_fraction_of_bbox_diagonal"] for v in out.values()]) + np.mean([v["building_rms_px"] / 2172 for v in out.values()]))
    return {"per_reference": out, "combined_score": round(tot, 5)}


def compare(refs=None):
    refs = refs or G.load_refs()
    hz = json.loads((HERE / "out" / "customer-room-horizon-v1.json").read_text())
    per_image = {r: hz["references"][r]["horizon_row_px"] for r in REFS}
    res = {"schema": "mp-cr-height-comparison-v1", "yaw_deg": YAW, "focal_mm": FOCAL, "coordinates": check_coordinates(),
           "horizon_overlap": {"qx60_band": [hz["references"][REFS[0]]["bootstrap"]["row_p05"], hz["references"][REFS[0]]["bootstrap"]["row_p95"]],
                               "qx80_band": [hz["references"][REFS[1]]["bootstrap"]["row_p05"], hz["references"][REFS[1]]["bootstrap"]["row_p95"]]},
           "candidates": {}}
    lo = max(res["horizon_overlap"]["qx60_band"][0], res["horizon_overlap"]["qx80_band"][0]); hi = min(res["horizon_overlap"]["qx60_band"][1], res["horizon_overlap"]["qx80_band"][1])
    res["horizon_overlap"]["overlap_rows"] = [lo, hi]; res["horizon_overlap"]["common_row_tested"] = COMMON_ROW
    res["horizon_source"] = hz.get("revision", "r1")
    common = round(float(np.mean(list(per_image.values()))), 1)
    res["horizon_overlap"]["common_row_from_mean"] = common
    for h in CANDIDATES_M:
        res["candidates"][f"{h:.2f}"] = {"per_image_horizon": evaluate(h, per_image, refs), f"common_horizon_{common:g}": evaluate(h, {r: common for r in REFS}, refs),
                                         "common_horizon_420": evaluate(h, {r: COMMON_ROW for r in REFS}, refs)}
    # The vehicle alone leaves height and horizon coupled: best height at each common row.
    valley = []
    for row in (400.0, 410.0, 420.0, 430.0, 440.0, 450.0):
        obs = [dict(next(x for x in OC.OBS if x["ref"] == r), horizon_y=row) for r in REFS]
        saved = OC.HORIZON_SIGMA_PX; OC.HORIZON_SIGMA_PX = 0.5
        try:
            f = OC.fit_family(obs, refs, FOCAL)
        finally:
            OC.HORIZON_SIGMA_PX = saved
        valley.append({"common_row": row, "best_height_m": f["height_m"], "yaw_deg": f["yaw_deg"], "vehicle_rms_px": f["rms_px"]})
    res["height_horizon_coupling"] = valley
    best = min(((k, mode, v[mode]["combined_score"]) for k, v in res["candidates"].items() for mode in v), key=lambda t: t[2])
    res["closest_reproduction"] = {"camera_height_m": float(best[0]), "horizon_mode": best[1], "score": best[2],
                                   "standing": "selected for owner visual approval; not a verified measurement",
                                   "score_rule": "mean vehicle residual as a fraction of the vehicle box diagonal + mean building residual as a fraction of canvas width",
                                   "conflicting_evidence": "the vehicle alone cannot separate height from horizon (height_horizon_coupling: 0.59-1.00 m all fit within 5.0-5.3 px). The concurrency-tested facade horizons (and the independent reviewer's own rows, about 436-450) favour about 0.72-0.75 m; building heights implied by the marked facade base points favour 0.82 m with row 420 (6.5-7.3 m vs 8-22 m), but those base points are hidden by planting and are the weakest marks"}
    return res


def overlays(res, out_dir="/tmp/calimg"):
    from PIL import Image, ImageDraw, ImageFont
    from virtual_calibration_scene import vehicle_points
    refs = G.load_refs()
    F = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 18)
    hz = json.loads((HERE / "out" / "customer-room-horizon-v1.json").read_text())
    made = []
    for ref in REFS:
        o = next(x for x in OC.OBS if x["ref"] == ref)
        im = Image.open(Path("/tmp/orig") / FILES[ref]).convert("RGB"); d = ImageDraw.Draw(im, "RGBA")
        veh = refs["vehicles"][o["vehicle"]]; P3 = [vehicle_points(veh)[n] for n in OC.LANDMARKS]
        cols = {"0.73": (0, 220, 255), "0.82": (255, 214, 0)}
        mode = res["closest_reproduction"]["horizon_mode"]
        row = res["candidates"][f"{res['closest_reproduction']['camera_height_m']:.2f}"][mode]["per_reference"][ref]["horizon_row"]
        lines = [f"{ref}: Customer Room 28.3 deg / 70 mm, horizon held at row {row} ({mode}; facade VP row {hz['references'][ref]['horizon_row_px']})"]
        for k, c in cols.items():
            r = res["candidates"][k][mode]["per_reference"][ref]
            saved = OC.HORIZON_SIGMA_PX; OC.HORIZON_SIGMA_PX = 0.5
            f = OC.fit_family([dict(o, horizon_y=r["horizon_row"])], refs, FOCAL, fixed=(YAW, float(k)))
            OC.HORIZON_SIGMA_PX = saved
            p = f["per_reference"][0]["projected_px"]
            for n, mk in zip(OC.LANDMARKS, o["markers"]["author-v2"]):
                q = p[n]
                d.line([tuple(mk), tuple(q)], fill=c + (220,), width=2)
                d.line([(q[0] - 8, q[1]), (q[0] + 8, q[1])], fill=c, width=2); d.line([(q[0], q[1] - 8), (q[0], q[1] + 8)], fill=c, width=2)
            lines.append(f"{k} m: vehicle rms {r['vehicle_rms_px']} px ({100 * r['vehicle_rms_fraction_of_bbox_diagonal']:.2f}% of vehicle box), building rms {r['building_rms_px']} px, vehicle width {100 * r['vehicle_width_fraction_of_canvas']:.1f}% of canvas")
        for mk in o["markers"]["author-v2"]:
            d.ellipse([mk[0] - 4, mk[1] - 4, mk[0] + 4, mk[1] + 4], fill=(235, 40, 40))
        d.line([(0, row), (im.width, row)], fill=(235, 40, 40), width=2)
        lines.append("red = marked landmark; cyan = 0.73 m projection; yellow = 0.82 m projection; red line = horizon. REVIEW ONLY - not verified")
        d.rectangle([0, 0, im.width, 8 + 24 * len(lines)], fill=(0, 0, 0, 200))
        for i, t in enumerate(lines):
            d.text((10, 5 + 24 * i), t, fill=(255, 255, 255), font=F)
        pth = Path(out_dir) / f"cr-height-{ref}.png"; im.save(pth); made.append(str(pth))
    return made


if __name__ == "__main__":
    r = compare()
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(r, indent=1) + "\n")
    print(json.dumps(r["coordinates"]), json.dumps(r["horizon_overlap"]))
    for k, v in r["candidates"].items():
        for mode, e in v.items():
            print(k, mode, e["combined_score"], {ref[8:12]: (x["vehicle_rms_px"], x["building_rms_px"], x["vehicle_width_fraction_of_canvas"], x["building_height_m"]) for ref, x in e["per_reference"].items()})
    print(r["closest_reproduction"])
    if len(sys.argv) > 2:
        print(overlays(r, sys.argv[2]))

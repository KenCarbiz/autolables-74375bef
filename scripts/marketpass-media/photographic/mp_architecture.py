"""Constrained MarketPASS building reconstruction.

The unconstrained fit of the annotated illustration under the owner camera
(38 deg, 0.61 m, 70 mm; superseded by 0.65 m on 2026-12-17) returned a 41.8 m facade. That is not a showroom.
Here the showroom height is FIXED to an engineering comparison value
(5, 6, 7, 8 or 9 m) and the remaining plan geometry is solved so that the
building reproduces the illustration's image-space appearance:

  - near (right) roof corner at the illustration's normalized x;
  - far (left) roof end at the illustration's normalized x;
  - projected roofline angle +15.3 deg (rising to the upper right);
  - apparent near-end facade height relative to the vehicle's tyre radius,
    as drawn in the illustration (vehicle-to-building scale).

Four image targets, four unknowns (near-corner plan position, facade
direction, facade length). The base line is then a consequence, and its
offset below the horizon is compared with the illustration: a low camera
puts a distant base close to the horizon, which the illustration does not
draw. That is reported as an inconsistency of the illustration, not hidden.

Entrance, signage panel, fascia band and glass modules are sized from the
illustration's proportions of the near-end facade height and checked against
comparison ranges. Every value is a virtual comparison parameter.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
from virtual_calibration_scene import vehicle_points  # noqa: E402

HEIGHTS_M = (5.0, 6.0, 7.0, 8.0, 9.0)
# Owner selection 2026-12-15 13:59: shorter 60 m facade as the preferred virtual
# baseline; height stays at the selected 8 m comparison value.
BASELINE = {"showroom_height_m": 8.0, "facade_width_m": 60.0, "selected_by": "owner 2026-12-15 13:59", "standing": "selected virtual design target; not a verified physical measurement"}
RANGES = {
    "showroom_height_m": [5.0, 9.0], "entrance_height_m": [2.2, 3.5], "entrance_width_m": [2.0, 6.0],
    "roof_fascia_band_m": [0.8, 1.8], "signage_panel_height_m": [1.2, 3.5], "signage_panel_width_m": [4.0, 20.0],
    "glass_module_width_m": [1.2, 2.4], "facade_width_m": [25.0, 140.0], "building_depth_m": [20.0, 70.0],
    "vehicle_to_building_m": [6.0, 60.0], "camera_to_building_m": [15.0, 200.0]}
RANGE_STATUS = "engineering comparison ranges for virtual reconstruction; not approved OEM architectural dimensions"


def illustration_targets(refs):
    m = next(m for m in refs["measurements"] if m["id"] == "mp-daylight")
    w, h, o = G.canvas_of(m)
    b, v, f = m["building_points"], m["vehicle_points"], m["building_features"]
    tyre_px = v["front_driver_contact"][1] - v["front_driver_wheel_centre"][1]
    near_h = b["near_base"][1] - b["near_roof"][1]
    return {
        "near_roof_x": b["near_roof"][0] / w, "far_roof_x": b["far_roof"][0] / w,
        "roofline_deg": G.image_line_angle(b["far_roof"], b["near_roof"]),
        "near_height_over_tyre_radius": near_h / tyre_px,
        "entrance_height_fraction": (f["entrance"][3] - f["entrance"][1]) / near_h,
        "entrance_aspect": (f["entrance"][2] - f["entrance"][0]) / (f["entrance"][3] - f["entrance"][1]),
        "signage_height_fraction": (f["signage"][3] - f["signage"][1]) / near_h,
        "signage_x_norm": [f["signage"][0] / w, f["signage"][2] / w], "entrance_x_norm": [f["entrance"][0] / w, f["entrance"][2] / w],
        "near_base_below_horizon_fraction": (b["near_base"][1] - m["horizon_y"]) / h,
        "far_base_below_horizon_fraction": (b["far_base"][1] - m["horizon_y"]) / h,
        "source": "mp-daylight illustration (owner-supplied concept; printed values illustrative only)"}


def _project_pts(cam, pts, W, H):
    return G.project(cam, pts, W, H)


def solve(cam, veh, W, H, height_m, T, fixed_length=None):
    """Unknowns: near-corner plan point (x, y), facade direction beta (rad), length L."""
    f_px = cam["focal_mm"] / G.SENSOR_W_MM * W
    pts = vehicle_points(veh)
    (cx, cy), (tx, ty) = _project_pts(cam, [pts["front_driver_wheel_centre"], pts["front_driver_contact"]], W, H)
    tyre_px = abs(ty - cy)
    K, R, c = G.camera_matrices(cam, W, H)
    fwd = np.array([R[2][0], R[2][1], 0.0]); fwd /= np.linalg.norm(fwd)

    def model(x):
        nx, ny, beta = x[:3]
        L = fixed_length if fixed_length is not None else x[3]
        n = np.array([nx, ny, 0.0]); u = np.array([math.cos(beta), math.sin(beta), 0.0])
        z = np.array([0, 0, height_m])
        return {"near_base": n, "near_roof": n + z, "far_base": n + L * u, "far_roof": n + L * u + z, "u": u}

    def res(x):
        b = model(x)
        (nrx, nry), (frx, fry), (nbx, nby) = _project_pts(cam, [b["near_roof"], b["far_roof"], b["near_base"]], W, H)
        r = [(nrx / W - T["near_roof_x"]) * 50, (G.image_line_angle((frx, fry), (nrx, nry)) - T["roofline_deg"]) / 0.5,
             ((nby - nry) / tyre_px - T["near_height_over_tyre_radius"]) / 0.2]
        if fixed_length is None:
            r.append((frx / W - T["far_roof_x"]) * 50)
        elif frx > nrx:  # the facade must recede to the left
            r.append(1e3)
        return np.array(r)

    best = None
    for depth in (25.0, 40.0, 60.0):
        for beta0 in np.radians((150.0, 170.0, 190.0, 210.0, 230.0, 330.0)):
            # start: near corner straight ahead-right of the camera at this depth
            ray = R.T @ np.linalg.solve(K, [T["near_roof_x"] * W, H / 2, 1.0]); ray[2] = 0; ray /= np.linalg.norm(ray)
            n0 = c + ray * depth
            x0 = [n0[0], n0[1], beta0] + ([] if fixed_length is not None else [60.0])
            try:
                x, r, sd = G.lm(res, x0, iters=200)
            except ValueError:
                continue
            if best is None or r @ r < best[1] @ best[1]:
                best = (x, r)
    x, r = best
    if fixed_length is not None:
        x = np.array([x[0], x[1], x[2], fixed_length])
    if x[3] < 0:  # same facade line described from the other end
        x = np.array([x[0], x[1], x[2] + math.pi, -x[3]])
    b = model(x)
    u = b["u"]
    (nrx, nry), (frx, fry), (nbx, nby), (fbx, fby) = _project_pts(cam, [b["near_roof"], b["far_roof"], b["near_base"], b["far_base"]], W, H)
    hy = K[1, 2]
    # distances
    def dist_cam(p):
        return float(np.linalg.norm(p[:2] - c[:2]))
    seg = np.array([b["near_base"][:2], b["far_base"][:2]])
    def point_seg(p, a, bb):
        t = np.clip(np.dot(p - a, bb - a) / np.dot(bb - a, bb - a), 0, 1)
        return float(np.linalg.norm(p - (a + t * (bb - a))))
    veh_gap = point_seg(np.zeros(2), seg[0], seg[1]) - veh["length_m"] / 2
    facade_normal_dist = abs(np.cross(np.append(u[:2], 0), np.append(c[:2] - seg[0], 0))[2])
    img_right = np.array([R[0][0], R[0][1]]); img_right /= np.linalg.norm(img_right)
    facade_to_image_plane = math.degrees(math.acos(min(1.0, abs(float(u[:2] @ img_right)))))
    near_px = nby - nry
    det = {
        "showroom_height_m": height_m,
        "facade_width_fixed": fixed_length is not None, "far_roof_x_norm": round(float(frx / W), 4),
        "solution_residuals": {"near_roof_x_norm": round(float(nrx / W - T["near_roof_x"]), 5), "far_roof_x_norm": None if fixed_length is not None else round(float(frx / W - T["far_roof_x"]), 5),
                               "roofline_deg": round(float(G.image_line_angle((frx, fry), (nrx, nry)) - T["roofline_deg"]), 4),
                               "near_height_over_tyre": round(float(near_px / tyre_px - T["near_height_over_tyre_radius"]), 4)},
        "projected_roofline_deg": round(float(G.image_line_angle((frx, fry), (nrx, nry))), 3),
        "facade_yaw_to_image_plane_deg": round(facade_to_image_plane, 2),
        "facade_direction_vehicle_frame_deg": round(math.degrees(math.atan2(u[1], u[0])) % 360, 2),
        "facade_width_m": round(float(x[3]), 2),
        "camera_to_near_corner_m": round(dist_cam(b["near_base"]), 2), "camera_to_far_end_m": round(dist_cam(b["far_base"]), 2),
        "camera_to_facade_plane_m": round(float(facade_normal_dist), 2),
        "vehicle_to_building_m": round(float(veh_gap), 2),
        "near_base_below_horizon_fraction": round(float((nby - hy) / H), 4), "far_base_below_horizon_fraction": round(float((fby - hy) / H), 4),
        "illustration_near_base_below_horizon_fraction": round(T["near_base_below_horizon_fraction"], 4),
        "illustration_far_base_below_horizon_fraction": round(T["far_base_below_horizon_fraction"], 4),
        "points_vehicle_frame": {k: [round(float(t), 3) for t in v] for k, v in b.items() if k != "u"},
    }
    ent_h = T["entrance_height_fraction"] * height_m
    det["entrance_height_m"] = round(ent_h, 2)
    det["signage_panel_height_m"] = round(T["signage_height_fraction"] * height_m, 2)
    def t_at(xn):
        lo, hi = 0.0, 1.0
        px = lambda t: _project_pts(cam, [b["near_roof"] + t * (b["far_roof"] - b["near_roof"])], W, H)[0][0] / W
        for _ in range(60):
            mid = (lo + hi) / 2
            if (px(mid) - xn) * (px(lo) - xn) <= 0:
                hi = mid
            else:
                lo = mid
        return (lo + hi) / 2
    sx = [t_at(v) * x[3] for v in T["signage_x_norm"]]; ex = [t_at(v) * x[3] for v in T["entrance_x_norm"]]
    det["signage_panel_width_m"] = round(abs(sx[0] - sx[1]), 2)
    det["signage_panel_from_near_corner_m"] = [round(min(sx), 2), round(max(sx), 2)]
    det["entrance_width_m"] = round(abs(ex[0] - ex[1]), 2)
    det["entrance_width_from_aspect_m"] = round(ent_h * T["entrance_aspect"], 2)
    det["entrance_from_near_corner_m"] = [round(min(ex), 2), round(max(ex), 2)]
    det["roof_fascia_band_m"] = round(0.18 * height_m, 2)
    det["glass_module_width_m"] = round(min(2.0, max(1.5, ent_h * 0.62)), 2)
    det["building_depth_m"] = round(min(45.0, max(25.0, 0.4 * x[3])), 2)
    det["proportion_sources"] = {"entrance": "illustration entrance box relative to near-end facade height", "signage_height": "illustration signage box relative to near-end facade height",
                                 "signage_width": "illustration signage box back-projected onto the facade line", "fascia_band": "assumed 18% of height (comparison value)",
                                 "glass_module": "assumed 1.5-2.0 m mullion pitch (comparison value)", "depth": "not visible in the reference; comparison value 25-45 m"}
    checks = {}
    for k, (lo, hi) in RANGES.items():
        key = {"camera_to_building_m": "camera_to_facade_plane_m"}.get(k, k)
        val = det.get(key)
        if val is not None:
            checks[k] = {"value": val, "range": [lo, hi], "within": bool(lo <= val <= hi)}
    det["range_checks"] = checks
    det["plausible"] = all(v["within"] for v in checks.values()) and abs(det["solution_residuals"]["roofline_deg"]) < 0.5
    return det, b


def solve_capped(cam, veh, W, H, height_m, length_m, T):
    """Alternative: facade length capped, far-end position released. Shows
    how far the facade would end short of the illustration's left extent."""
    pts = vehicle_points(veh)
    (cx, cy), (tx, ty) = _project_pts(cam, [pts["front_driver_wheel_centre"], pts["front_driver_contact"]], W, H)
    tyre_px = abs(ty - cy)
    K, R, c = G.camera_matrices(cam, W, H)

    def model(x):
        nx, ny, beta = x
        n = np.array([nx, ny, 0.0]); u = np.array([math.cos(beta), math.sin(beta), 0.0]); z = np.array([0, 0, height_m])
        return n, n + z, n + length_m * u + z

    def res(x):
        nb, nr, fr = model(x)
        (nrx, nry), (frx, fry), (nbx, nby) = _project_pts(cam, [nr, fr, nb], W, H)
        return np.array([(nrx / W - T["near_roof_x"]) * 50, (G.image_line_angle((frx, fry), (nrx, nry)) - T["roofline_deg"]) / 0.5,
                         ((nby - nry) / tyre_px - T["near_height_over_tyre_radius"]) / 0.2])

    best = None
    for depth in (25.0, 40.0, 60.0):
        for b0 in np.radians((150.0, 190.0, 230.0, 330.0)):
            ray = R.T @ np.linalg.solve(K, [T["near_roof_x"] * W, H / 2, 1.0]); ray[2] = 0; ray /= np.linalg.norm(ray)
            n0 = c + ray * depth
            try:
                x, r, _ = G.lm(res, [n0[0], n0[1], b0], iters=200)
                nb, nr, fr = model(x)
                frx = _project_pts(cam, [fr], W, H)[0][0]
            except ValueError:
                continue
            if frx > T["near_roof_x"] * W:  # far end must lie to the left (facade recedes left)
                continue
            if best is None or r @ r < best[1] @ best[1]:
                best = (x, r, frx)
    if best is None:
        return {"showroom_height_m": height_m, "facade_width_m": length_m, "solved": False}
    x, r, frx = best
    return {"showroom_height_m": height_m, "facade_width_m": length_m, "solved": True, "residual": [round(float(v), 4) for v in r],
            "far_roof_x_norm": round(float(frx / W), 4), "illustration_far_roof_x_norm": round(T["far_roof_x"], 4)}


def reconstruct(cam, veh, W, H, refs=None):
    refs = refs or G.load_refs()
    T = illustration_targets(refs)
    rows = []
    for hm in HEIGHTS_M:
        d, _ = solve(cam, veh, W, H, hm, T)
        rows.append(d)
    plausible = [r for r in rows if r["plausible"]]
    # closest physically plausible: the plausible height whose entrance sits nearest the middle of its range
    pick = min(plausible or rows, key=lambda r: abs(r["entrance_height_m"] - 2.85) + (0 if r["plausible"] else 100))
    capped = [solve_capped(cam, veh, W, H, hm, Lm, T) for hm in (7.0, 8.0) for Lm in (40.0, 60.0)]
    base, _ = solve(cam, veh, W, H, BASELINE["showroom_height_m"], T, fixed_length=BASELINE["facade_width_m"])
    return {"schema": "mp-marketpass-architecture-v1", "status": RANGE_STATUS, "targets": T,
            "capped_facade_alternatives": capped,
            "facade_length_note": "At the superseded 0.61 m eye height, reproducing the illustration's left facade extent needed a 64-98 m facade ending 90-145 m from the camera (independent reviewer r3: an artefact of the targets). The capped alternatives keep the roofline, right corner and scale and show where a 40 m or 60 m facade would end instead; choosing between them is an owner design decision.", "camera": {k: (round(v, 5) if isinstance(v, float) else v) for k, v in cam.items()},
            "comparison": rows, "comparison_selected_height_m": pick["showroom_height_m"],
            "baseline": base, "selected_height_m": base["showroom_height_m"], "selected_plausible": base["plausible"],
            "baseline_decision": BASELINE,
            "selection_rule": "baseline = owner-selected 60 m facade at 8 m height; the free-length comparison (rule: plausible on every range, entrance nearest 2.85 m) is kept for reference",
            "inconsistency": ("The illustration draws the near facade base {:.3f}H below its horizon; a {:.2f} m camera puts a facade of this size {:.3f}H below. The illustration "
                              "was not drawn from a {:.2f} m eye height, so its base line cannot be reproduced with physically consistent dimensions; the roof, facade extent, "
                              "roofline angle and scale are reproduced instead.").format(T["near_base_below_horizon_fraction"], cam["camera_height_m"],
                                                                                          base["near_base_below_horizon_fraction"], cam["camera_height_m"])}


if __name__ == "__main__":
    import compositions as C
    refs = G.load_refs()
    comp = next(c for c in C.COMPOSITIONS if c["id"] == "MP-03")
    m = C.measurement(refs, comp["reference"]); veh = refs["vehicles"][m["vehicle"]]
    fit = C.fit_for(comp, m, veh)
    cam = dict(fit["camera"]); W, H = comp["size"]
    r = reconstruct(cam, veh, W, H, refs)
    print(json.dumps({k: r[k] for k in ("targets", "selected_height_m", "selected_plausible", "inconsistency")}, indent=1))
    for row in r["comparison"]:
        print(row["showroom_height_m"], row["solution_residuals"], {k: v["value"] for k, v in row["range_checks"].items()}, row["plausible"], row["facade_yaw_to_image_plane_deg"])

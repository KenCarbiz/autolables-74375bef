"""Reference-driven photographic geometry for the ten approved compositions.

Fits a pinhole camera and a building massing to image-space positions marked
on Ken's design references, so the virtual geometry reproduces the approved
appearance instead of redefining it. Every fitted number is an estimate with
its residual; nothing here is verified, registered or generated.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
from virtual_calibration_scene import vehicle_points  # noqa: E402

REFS = HERE / "approved-visual-references-v1.json"
SENSOR_W_MM = 36.0
HEIGHTS = (0.52, 0.65, 0.80, 1.10)


def load_refs(path=REFS):
    d = json.loads(Path(path).read_text())
    if d.get("schema") != "mp-approved-visual-references-v1":
        raise ValueError("reference record invalid")
    return d


# Camera: azimuth from head-on toward the driver side, height, distance from the
# vehicle origin, 35 mm-equivalent focal on the horizontal, pitch, roll 0, and a
# lens shift (fractions of the canvas) that moves the window without changing pose.
def camera_matrices(cam, w, h):
    az = math.radians(cam["azimuth_deg"])
    c = np.array([cam["distance_m"] * math.cos(az), cam["distance_m"] * math.sin(az), cam["camera_height_m"]])
    psi = math.atan2(-c[1], -c[0]) + math.radians(cam.get("pan_deg", 0.0))
    p = math.radians(cam.get("pitch_deg", 0.0))
    f = np.array([math.cos(p) * math.cos(psi), math.cos(p) * math.sin(psi), math.sin(p)])
    rgt = np.cross(f, [0.0, 0.0, 1.0]); rgt /= np.linalg.norm(rgt)
    dn = np.cross(f, rgt)
    fx = cam["focal_mm"] / SENSOR_W_MM * w
    K = np.array([[fx, 0, w / 2 + cam.get("shift_x", 0.0) * w], [0, fx, h / 2 + cam.get("shift_y", 0.0) * h], [0, 0, 1]])
    return K, np.stack([rgt, dn, f]), c


def project(cam, pts, w, h):
    K, R, c = camera_matrices(cam, w, h)
    X = (np.asarray(pts, float).reshape(-1, 3) - c) @ R.T
    if np.any(X[:, 2] <= 0.05):
        raise ValueError("point behind the camera")
    uv = X @ K.T
    return uv[:, :2] / uv[:, 2:3]


def vanishing_point(cam, direction, w, h):
    K, R, _ = camera_matrices(cam, w, h)
    d = R @ np.asarray(direction, float)
    if abs(d[2]) < 1e-9:
        return None
    uv = K @ d
    return uv[:2] / uv[2]


def ground_hit(cam, uv, w, h):
    K, R, c = camera_matrices(cam, w, h)
    ray = R.T @ np.linalg.solve(K, [uv[0], uv[1], 1.0])
    if ray[2] >= -1e-9:
        return None
    t = -c[2] / ray[2]
    return c + t * ray


def lm(res, x0, iters=300):
    x = np.asarray(x0, float); lam = 1e-3; r = res(x)
    J = None
    for _ in range(iters):
        J = np.empty((r.size, x.size))
        for i in range(x.size):
            e = 1e-6 * max(1.0, abs(x[i])); y = x.copy(); y[i] += e
            J[:, i] = (res(y) - r) / e
        A, g = J.T @ J, J.T @ r
        step = np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-12), -g)
        try:
            r2 = res(x + step)
        except ValueError:
            lam *= 10; continue
        if r2 @ r2 < r @ r:
            x, r, lam = x + step, r2, lam / 3
            if np.linalg.norm(step) < 1e-10:
                break
        else:
            lam *= 10
    dof = max(1, r.size - x.size)
    try:
        cov = np.linalg.inv(J.T @ J) * (r @ r) / dof
        sd = np.sqrt(np.clip(np.diag(cov), 0, None))
    except np.linalg.LinAlgError:
        sd = np.full(x.size, np.nan)
    return x, r, sd


def canvas_of(m):
    x0, y0, x1, y1 = m["canvas"]
    return x1 - x0, y1 - y0, np.array([x0, y0], float)


def fit_camera(m, vehicle, height, azimuth=38.0, focal=70.0, free_azimuth=False, free_height=False, use_horizon=True):
    """Fit distance and lens shift (and optionally azimuth) at a fixed height,
    focal length, pitch 0 and roll 0 to the marked vehicle points."""
    w, h, o = canvas_of(m)
    pts = vehicle_points(vehicle)
    names = sorted(m["vehicle_points"])
    P3 = np.array([pts[n] for n in names]); P2 = np.array([m["vehicle_points"][n] for n in names], float) - o
    keys = ["distance_m", "shift_x", "shift_y"] + (["azimuth_deg"] if free_azimuth else []) + (["camera_height_m"] if free_height else [])
    base = {"azimuth_deg": azimuth, "camera_height_m": height, "focal_mm": focal, "pitch_deg": 0.0, "distance_m": 10.0, "shift_x": 0.0, "shift_y": 0.0}

    hy = m.get("horizon_y") if use_horizon else None

    def res(v):
        c = dict(base); c.update(zip(keys, v))
        r = (project(c, P3, w, h) - P2).ravel()
        # With pitch 0 the horizon is the principal point's row; the marked
        # horizon is one more observation, weighted like a point.
        return r if hy is None else np.append(r, (h / 2 + c["shift_y"] * h) - (hy - o[1]))

    best = None
    for d0 in (6.0, 10.0, 16.0, 24.0):
        x0 = [d0, 0.0, 0.1] + ([azimuth] if free_azimuth else []) + ([height] if free_height else [])
        try:
            x, r, sd = lm(res, x0)
        except ValueError:
            continue
        if best is None or r @ r < best[1] @ best[1]:
            best = (x, r, sd)
    x, r, sd = best
    cam = dict(base); cam.update({k: float(v) for k, v in zip(keys, x)})
    rv = r[: 2 * len(names)]
    per = np.sqrt((rv.reshape(-1, 2) ** 2).sum(axis=1))
    r = rv
    return {"camera": cam, "horizon_residual_px": None if hy is None else round(float((h / 2 + cam["shift_y"] * h) - (hy - o[1])), 2), "rms_px": float(math.sqrt((r @ r) / len(names))), "rms_fraction_of_width": float(math.sqrt((r @ r) / len(names)) / w),
            "sigma": {k: float(s) for k, s in zip(keys, sd)}, "per_point_px": {n: round(float(e), 2) for n, e in zip(names, per)}}


def _rot(u, deg):
    a = math.radians(deg)
    return np.array([u[0] * math.cos(a) - u[1] * math.sin(a), u[0] * math.sin(a) + u[1] * math.cos(a), 0.0])


def image_line_angle(a, b):
    """Angle of an image line in degrees, counter-clockwise from the +x image
    axis, read left to right, so a line rising toward the upper right is
    positive whatever order its end points are given in."""
    (x0, y0), (x1, y1) = sorted([tuple(map(float, a)), tuple(map(float, b))])
    return math.degrees(math.atan2(-(y1 - y0), x1 - x0))


def building_model(kind, p):
    """Named 3D points of the massing for parameters p."""
    if kind == "frontal":
        cx, cy, beta, width, H = p
        u = np.array([math.cos(beta), math.sin(beta), 0.0])
        a = np.array([cx, cy, 0.0]) - u * width / 2; b = np.array([cx, cy, 0.0]) + u * width / 2
        z = np.array([0, 0, H])
        return {"left_base": a, "right_base": b, "left_roof": a + z, "right_roof": b + z}
    if kind == "receding":
        nx, ny, beta, L, H = p
        u = np.array([math.cos(beta), math.sin(beta), 0.0]); n = np.array([nx, ny, 0.0]); z = np.array([0, 0, H])
        return {"near_base": n, "near_roof": n + z, "far_base": n + L * u, "far_roof": n + L * u + z}
    if kind == "corner":
        cx, cy, beta, Lm, Ls, H = p
        u = np.array([math.cos(beta), math.sin(beta), 0.0]); c = np.array([cx, cy, 0.0]); z = np.array([0, 0, H])
        w = _rot(u, 90.0)
        return {"corner_base": c, "corner_roof": c + z, "main_far_base": c + Lm * u, "main_far_roof": c + Lm * u + z,
                "side_far_base": c + Ls * w, "side_far_roof": c + Ls * w + z}
    raise ValueError(kind)


KIND = {"marketpass-default": "receding", "customer-room-default": "receding", "customer-room": "receding", "inventory-frontal": "frontal", "inventory-off-angle": "corner"}


def fit_building(m, cam):
    """Fit the massing to the marked building points with the camera fixed."""
    kind = m.get("building_kind") or KIND[m["family"]]
    w, h, o = canvas_of(m)
    obs = {k: np.array(v, float) - o for k, v in m["building_points"].items()}
    g = {}
    for k, v in obs.items():
        if k.endswith("_base"):
            hit = ground_hit(cam, v, w, h)
            if hit is None:
                hit = ground_hit(cam, np.array([v[0], max(v[1], h / 2 + cam.get("shift_y", 0) * h + 5)]), w, h)
            g[k] = hit
    if kind == "frontal":
        a, b = g["left_base"], g["right_base"]
        mid = (a + b) / 2; d = b - a
        x0 = [mid[0], mid[1], math.atan2(d[1], d[0]), float(np.linalg.norm(d)), 6.5]
    elif kind == "receding":
        n, f = g["near_base"], g["far_base"]; d = f - n
        x0 = [n[0], n[1], math.atan2(d[1], d[0]), float(np.linalg.norm(d)), 7.0]
    else:
        c, f = g["corner_base"], g["main_far_base"]; d = f - c
        x0 = [c[0], c[1], math.atan2(d[1], d[0]), float(np.linalg.norm(d)), 15.0, 7.0]
    names = sorted(obs)

    def res(v):
        pts = building_model(kind, v)
        return (project(cam, [pts[n] for n in names], w, h) - np.array([obs[n] for n in names])).ravel()

    x, r, sd = lm(res, x0)
    pts = building_model(kind, x)
    per = np.sqrt((r.reshape(-1, 2) ** 2).sum(axis=1))
    u = np.array([math.cos(x[2]), math.sin(x[2]), 0.0])
    K, R, c = camera_matrices(cam, w, h)
    image_right = R[0] * np.array([1, 1, 0]); image_right /= np.linalg.norm(image_right)
    facade_vs_image_plane = math.degrees(math.acos(min(1.0, abs(float(u @ image_right)))))
    roof = [n for n in names if n.endswith("_roof")]
    rp = {n: project(cam, [pts[n]], w, h)[0] for n in roof}
    if kind == "corner":
        a, b = rp["corner_roof"], rp["main_far_roof"]
    elif kind == "frontal":
        a, b = rp["left_roof"], rp["right_roof"]
    else:
        a, b = rp["far_roof"], rp["near_roof"]
    roofline_deg = image_line_angle(a, b)
    vp = vanishing_point(cam, u, w, h)
    vp_sd = None
    if vp is not None and np.isfinite(sd[2]):
        vps = [vanishing_point(cam, [math.cos(x[2] + s), math.sin(x[2] + s), 0], w, h) for s in (-sd[2], sd[2])]
        vp_sd = float(max(abs(v[0] - vp[0]) for v in vps if v is not None)) if all(v is not None for v in vps) else None
    return {"kind": kind, "params": [float(v) for v in x], "sigma": [float(v) for v in sd],
            "rms_px": float(math.sqrt((r @ r) / len(names))), "per_point_px": {n: round(float(e), 2) for n, e in zip(names, per)},
            "facade_yaw_deg_vehicle_frame": round(math.degrees(x[2]) % 360, 2),
            "facade_yaw_deg_to_image_plane": round(facade_vs_image_plane, 2),
            "projected_roofline_deg": round(roofline_deg, 2),
            "vanishing_point_px": None if vp is None else [round(float(vp[0]), 1), round(float(vp[1]), 1)],
            "vanishing_point_sigma_x_px": None if vp_sd is None else round(vp_sd, 1),
            "building_height_m": round(float(x[-1]), 2),
            "points_vehicle_frame": {k: [round(float(t), 3) for t in v] for k, v in pts.items()}}


def height_comparison(refs):
    """For every reference: the vehicle-point residual and the horizon disagreement
    at each candidate height (azimuth fixed at 38 deg, 70 mm, pitch 0, roll 0), and
    the heights the reference itself implies. Comparison evidence only."""
    out = []
    for m in refs["measurements"]:
        veh = refs["vehicles"][m["vehicle"]]
        rows = []
        for hgt in HEIGHTS:
            f = fit_camera(m, veh, hgt, use_horizon=False)
            w, h, o = canvas_of(m)
            hz = (h / 2 + f["camera"]["shift_y"] * h) - (m["horizon_y"] - o[1])
            rows.append({"camera_height_m": hgt, "vehicle_rms_px": round(f["rms_px"], 2), "vehicle_rms_fraction_of_width": round(f["rms_fraction_of_width"], 4),
                         "horizon_offset_fraction_of_height": round(float(hz) / h, 4), "distance_m": round(f["camera"]["distance_m"], 2)})
        imp38 = fit_camera(m, veh, 0.65, free_height=True)
        impfree = fit_camera(m, veh, 0.65, free_height=True, free_azimuth=True)
        out.append({"measurement": m["id"], "family": m["family"], "vehicle": veh["model"], "rows": rows,
                    "implied_at_38deg": {"camera_height_m": round(imp38["camera"]["camera_height_m"], 2), "vehicle_rms_px": round(imp38["rms_px"], 2), "horizon_residual_px": imp38["horizon_residual_px"]},
                    "implied_free_yaw": {"camera_height_m": round(impfree["camera"]["camera_height_m"], 2), "azimuth_deg": round(impfree["camera"]["azimuth_deg"], 1),
                                         "vehicle_rms_px": round(impfree["rms_px"], 2), "horizon_residual_px": impfree["horizon_residual_px"]}})
    return out


if __name__ == "__main__":
    refs = load_refs()
    print(json.dumps(height_comparison(refs), indent=1))

"""Reproducible camera calibration through a virtual scene of known geometry.

Approved MarketPASS artwork is a rendered or composited picture: it carries no
sensor, lens or position metadata, so a physical camera height, focal length or
ground plane cannot be recovered from it. This module therefore separates two
things that must never be confused:

  image estimate   A pinhole camera fitted to points a person marks on an
                   approved reference (tyre contact points, wheel centres),
                   using cited vehicle dimensions. Always status "estimated",
                   with residual and uncertainty. Never verified.
  virtual capture  A metric virtual scene whose camera is set exactly, so every
                   value is known by construction and every projected point can
                   be recomputed by anyone. It is the calibration reference the
                   generation program uses once Ken approves that it matches
                   the approved design and an independent reviewer has
                   reproduced its numbers. It makes no claim about a physical
                   camera.

Conventions follow marketpass-artwork manifests/pilot-calibration-evidence-v1:
vehicle origin is the midpoint between the axle centres on the ground; +X
toward the nose, +Y to the driver side, +Z up; metres and degrees; image
coordinates have a top-left origin. Focal length is 35 mm-equivalent (36 mm
sensor width). No network, database, generation or delivery.
"""
import argparse
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

SENSOR_W_MM = 36.0
PARAMS = ("azimuth_deg", "camera_height_m", "distance_m", "focal_mm", "target_x_m", "target_y_m", "target_z_m")
ESTIMATE = "estimated"


def canonical(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def sha256_text(s):
    return hashlib.sha256(s.encode("ascii")).hexdigest()


def vehicle_points(v):
    """Named metric points of a vehicle described by cited dimensions."""
    wb, tr, r = v["wheelbase_m"], v["track_m"], v["tyre_radius_m"]
    L, W, H, fo = v["length_m"], v["width_m"], v["height_m"], v["front_overhang_m"]
    x_front, x_rear = wb / 2 + fo, wb / 2 + fo - L
    pts = {}
    for ax, x in (("front", wb / 2), ("rear", -wb / 2)):
        for side, y in (("driver", tr / 2), ("passenger", -tr / 2)):
            pts[f"{ax}_{side}_contact"] = (x, y, 0.0)
            pts[f"{ax}_{side}_wheel_centre"] = (x, y, r)
    for xs, x in (("front", x_front), ("rear", x_rear)):
        for side, y in (("driver", W / 2), ("passenger", -W / 2)):
            for zs, z in (("low", 0.25), ("belt", 1.0), ("roof", H)):
                pts[f"box_{xs}_{side}_{zs}"] = (x, y, z)
    return pts


def camera_matrices(p, width, height):
    az = math.radians(p["azimuth_deg"])
    t = np.array([p["target_x_m"], p["target_y_m"], p["target_z_m"]])
    # Azimuth is measured from head-on (+X axis) toward the driver side (+Y).
    c = t + np.array([p["distance_m"] * math.cos(az), p["distance_m"] * math.sin(az), 0.0])
    c[2] = p["camera_height_m"]
    f = t - c
    f /= np.linalg.norm(f)
    up = np.array([0.0, 0.0, 1.0])
    rgt = np.cross(f, up)
    rgt /= np.linalg.norm(rgt)
    dn = np.cross(f, rgt)
    R = np.stack([rgt, dn, f])
    fx = p["focal_mm"] / SENSOR_W_MM * width
    K = np.array([[fx, 0, width / 2], [0, fx, height / 2], [0, 0, 1]])
    return K, R, c


def project(p, pts, width, height):
    K, R, c = camera_matrices(p, width, height)
    X = np.asarray(pts, dtype=float) - c
    cam = X @ R.T
    if np.any(cam[:, 2] <= 0):
        raise ValueError("point behind camera")
    uv = cam @ K.T
    return uv[:, :2] / uv[:, 2:3]


def posed_matrices(cam, width, height):
    """Camera at azimuth_deg from head-on toward the driver side, horizontal distance_m from the vehicle origin and
    camera_height_m above the ground, heading toward the origin; pitch_deg (+ up) and roll_deg (+ clockwise in the image)
    about that heading; principal point = canvas centre + (shift_x * width, shift_y * height). Returns K, R, centre."""
    az, p, r = (math.radians(cam[k]) for k in ("azimuth_deg", "pitch_deg", "roll_deg"))
    c = np.array([cam["distance_m"] * math.cos(az), cam["distance_m"] * math.sin(az), cam["camera_height_m"]])
    psi = math.atan2(-c[1], -c[0])
    f = np.array([math.cos(p) * math.cos(psi), math.cos(p) * math.sin(psi), math.sin(p)])
    rgt = np.cross(f, [0.0, 0.0, 1.0])
    rgt /= np.linalg.norm(rgt)
    dn = np.cross(f, rgt)
    rgt, dn = math.cos(r) * rgt + math.sin(r) * dn, -math.sin(r) * rgt + math.cos(r) * dn
    fx = cam["focal_mm"] / SENSOR_W_MM * width
    K = np.array([[fx, 0, width / 2 + cam["shift_x"] * width], [0, fx, height / 2 + cam["shift_y"] * height], [0, 0, 1]])
    return K, np.stack([rgt, dn, f]), c


def posed_project(cam, pts, width, height):
    K, R, c = posed_matrices(cam, width, height)
    X = (np.asarray(pts, dtype=float) - c) @ R.T
    if np.any(X[:, 2] <= 0.05):
        raise ValueError("point behind camera")
    uv = X @ K.T
    return uv[:, :2] / uv[:, 2:3]


def posed_vanishing(cam, direction, width, height):
    """Image point of the vanishing point of a world direction (homogeneous; None when parallel to the image plane)."""
    K, R, _ = posed_matrices(cam, width, height)
    v = K @ (R @ np.asarray(direction, dtype=float))
    return None if abs(v[2]) < 1e-12 else v[:2] / v[2]


def posed_ground_point(cam, uv, width, height, z=0.0):
    """Back-project an image point to the horizontal plane at height z (the inverse of posed_project on that plane)."""
    K, R, c = posed_matrices(cam, width, height)
    ray = R.T @ np.linalg.solve(K, np.array([uv[0], uv[1], 1.0]))
    t = (z - c[2]) / ray[2]
    return c + t * ray


def horizon_y(p, width, height):
    """Image row of the ground plane's vanishing line at the image centre.

    Pitch is up-positive (the posed path's convention): a camera aimed below the horizon (negative pitch) puts the
    horizon above the principal point, a camera aimed above it puts the horizon below."""
    K, R, c = camera_matrices(p, width, height)
    f = R[2]
    pitch = math.asin(max(-1.0, min(1.0, f[2])))
    return K[1, 2] + K[1, 1] * math.tan(pitch)


def solve(points3d, points2d, width, height, init, fixed=(), iters=200):
    """Levenberg-Marquardt fit of the free camera parameters. Returns the fit,
    RMS reprojection error in pixels and a 1-sigma estimate per parameter."""
    free = [k for k in PARAMS if k not in fixed]
    x = np.array([init[k] for k in free], dtype=float)
    P3, P2 = np.asarray(points3d, float), np.asarray(points2d, float)

    def resid(v):
        p = dict(init)
        p.update(dict(zip(free, v)))
        return (project(p, P3, width, height) - P2).ravel()

    lam = 1e-3
    r = resid(x)
    for _ in range(iters):
        J = np.empty((r.size, x.size))
        for i in range(x.size):
            h = 1e-6 * max(1.0, abs(x[i]))
            d = x.copy(); d[i] += h
            J[:, i] = (resid(d) - r) / h
        A, g = J.T @ J, J.T @ r
        step = np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-12), -g)
        try:
            r2 = resid(x + step)
        except ValueError:
            lam *= 10; continue
        if r2 @ r2 < r @ r:
            x, r, lam = x + step, r2, lam / 3
            if np.linalg.norm(step) < 1e-10:
                break
        else:
            lam *= 10
    dof = max(1, r.size - x.size)
    sigma2 = (r @ r) / dof
    try:
        cov = np.linalg.inv(J.T @ J) * sigma2
        sd = {k: float(math.sqrt(max(cov[i, i], 0.0))) for i, k in enumerate(free)}
    except np.linalg.LinAlgError:
        sd = {k: None for k in free}
    fit = dict(init)
    fit.update({k: float(v) for k, v in zip(free, x)})
    return {"params": fit, "rms_px": float(math.sqrt((r @ r) / (r.size / 2))), "sigma": sd, "free": free, "fixed": list(fixed)}


def estimate_from_reference(annotation, vehicle, init, fixed=()):
    """Fit a camera to an approved reference. The result is always an estimate."""
    pts = vehicle_points(vehicle)
    names = sorted(annotation["points"])
    unknown = [n for n in names if n not in pts]
    if unknown:
        raise ValueError("unknown annotated points: " + ", ".join(unknown))
    if len(names) < 4:
        raise ValueError("at least four annotated points are required")
    fit = solve([pts[n] for n in names], [annotation["points"][n] for n in names], annotation["width"], annotation["height"], init, fixed)
    return {"schema": "mp-camera-image-estimate-v1", "status": ESTIMATE, "method_kind": "image-estimate",
            "reference_sha256": annotation["reference_sha256"], "annotation_sha256": sha256_text(canonical(annotation)),
            "vehicle_sha256": sha256_text(canonical(vehicle)), "annotated_points": names, **fit,
            "note": "Fitted to marked points on a rendered reference with cited dimensions; not a physical measurement and never registrable as verified."}


def virtual_capture(scene):
    """The exact virtual scene record. Every value is set, not measured."""
    for k in PARAMS:
        if not isinstance(scene["camera"].get(k), (int, float)):
            raise ValueError("virtual camera needs " + k)
    pts = vehicle_points(scene["vehicle"])
    names = sorted(pts)
    uv = project(scene["camera"], [pts[n] for n in names], scene["width"], scene["height"])
    projected = {n: [round(float(a), 3), round(float(b), 3)] for n, (a, b) in zip(names, uv)}
    body = {"schema": "mp-virtual-calibration-capture-v1", "method_kind": "virtual-reference-capture", "scene": scene,
            "projected_points": projected, "horizon_y_px": round(horizon_y(scene["camera"], scene["width"], scene["height"]), 3)}
    return {**body, "scene_sha256": sha256_text(canonical(scene)), "capture_sha256": sha256_text(canonical(body))}


def render(scene, out_path, background=None, label="VIRTUAL SCENE - KNOWN GEOMETRY"):
    """Wireframe proof at the native canvas: 1 m ground grid, body footprint guide,
    wheel contacts and centres, horizon. Optionally over a reference image."""
    w, h, cam = scene["width"], scene["height"], scene["camera"]
    img = Image.new("RGB", (w, h), (18, 20, 24))
    if background is not None:
        bg = Image.open(background).convert("RGBA")
        if bg.size != (w, h):
            raise ValueError("reference is not the scene canvas; no scaling is done")
        base = Image.new("RGBA", (w, h), (18, 20, 24, 255))
        base.alpha_composite(bg)
        img = base.convert("RGB")
    d = ImageDraw.Draw(img)
    for i in range(-8, 9):
        for a, b in (((i, -8, 0), (i, 8, 0)), ((-8, i, 0), (8, i, 0))):
            try:
                (x1, y1), (x2, y2) = project(cam, [a, b], w, h)
                d.line([(x1, y1), (x2, y2)], fill=(70, 110, 160), width=1)
            except ValueError:
                pass
    pts = vehicle_points(scene["vehicle"])
    # Body guide: footprint at 0.25 m and 1.0 m with corner posts. The roof is
    # not drawn as a box because a sloped hood and roofline would mislead.
    edges = []
    for zs in ("low", "belt"):
        for xs in ("front", "rear"):
            edges.append((f"box_{xs}_driver_{zs}", f"box_{xs}_passenger_{zs}"))
        for side in ("driver", "passenger"):
            edges.append((f"box_front_{side}_{zs}", f"box_rear_{side}_{zs}"))
    for xs in ("front", "rear"):
        for side in ("driver", "passenger"):
            edges.append((f"box_{xs}_{side}_low", f"box_{xs}_{side}_belt"))
    for a, b in edges:
        (x1, y1), (x2, y2) = project(cam, [pts[a], pts[b]], w, h)
        d.line([(x1, y1), (x2, y2)], fill=(240, 200, 60), width=2)
    for n, p in pts.items():
        if n.endswith("_contact") or n.endswith("_wheel_centre"):
            (x, y), = project(cam, [p], w, h)
            col = (60, 220, 120) if n.endswith("_contact") else (220, 90, 220)
            d.ellipse([x - 6, y - 6, x + 6, y + 6], outline=col, width=3)
    hy = horizon_y(cam, w, h)
    d.line([(0, hy), (w, hy)], fill=(230, 80, 80), width=1)
    d.rectangle([0, 0, w, 28], fill=(0, 0, 0))
    d.text((8, 8), label, fill=(255, 255, 255))
    img.save(out_path, "PNG")
    return hashlib.sha256(Path(out_path).read_bytes()).hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = ap.add_subparsers(dest="cmd", required=True)
    e = sub.add_parser("estimate"); e.add_argument("annotation"); e.add_argument("vehicle"); e.add_argument("init")
    e.add_argument("--fix", nargs="*", default=[])
    v = sub.add_parser("capture"); v.add_argument("scene"); v.add_argument("--render"); v.add_argument("--over")
    a = ap.parse_args(argv)
    load = lambda p: json.loads(Path(p).read_text())
    if a.cmd == "estimate":
        print(json.dumps(estimate_from_reference(load(a.annotation), load(a.vehicle), load(a.init), tuple(a.fix)), indent=1))
        return 0
    cap = virtual_capture(load(a.scene))
    if a.render:
        cap["render_sha256"] = render(cap["scene"], a.render, a.over,
                                      "OVERLAY: VIRTUAL SCENE ON APPROVED REFERENCE (visual comparison only)" if a.over else "VIRTUAL SCENE - KNOWN GEOMETRY")
    print(json.dumps(cap, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())

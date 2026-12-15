"""Customer Room horizon from vanishing directions.

With roll 0 and pitch 0 the horizon is the image row through the vanishing
point of every horizontal direction. It is estimated here from:

  - the dealership's horizontal facade lines (fascia, glazing heads, sills,
    roof edge): one direction, detected as straight segments (Canny + Hough)
    inside the building region with the vehicle masked out, intersected by
    weighted least squares with RANSAC-style outlier rejection;
  - the vehicle's own longitudinal direction (front and rear driver-side
    contact and wheel-centre lines, from both markers): a second, independent
    horizontal direction, much shorter and therefore much less certain.

The roofline is one segment among many and is not used on its own; the
building base and the landscape silhouette are not used at all.

Uncertainty is a bootstrap over segments with endpoint jitter, and its
effect on camera height is the family fit repeated at the horizon's
percentiles. Detection needs the original artwork (OpenCV, read from the
private repository copy); the detected segments are stored so the estimate
can be reproduced without the artwork.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(HERE.parent))

REFS = {
    "orig-cr-qx60-white-dealership": {"file": "white-master-qx60-white-dealership.png", "roi": [1140, 140, 2172, 470], "vehicle_mask": [1340, 280, 1800, 540]},
    "orig-cr-qx80-white-dealership": {"file": "white-master-qx80-white-dealership.png", "roi": [1220, 130, 2172, 470], "vehicle_mask": [1360, 270, 1800, 540]},
}


def detect_segments(path, roi, mask):
    import cv2
    g = cv2.cvtColor(cv2.imread(str(path)), cv2.COLOR_BGR2GRAY)
    x0, y0, x1, y1 = roi
    e = cv2.Canny(g[y0:y1, x0:x1], 50, 150)
    mx0, my0, mx1, my1 = mask
    e[max(0, my0 - y0):max(0, my1 - y0), max(0, mx0 - x0):max(0, mx1 - x0)] = 0
    L = cv2.HoughLinesP(e, 1, np.pi / 720, 80, minLineLength=110, maxLineGap=6)
    out = []
    for a, b, c, d in np.asarray(L).reshape(-1, 4):
        a, b, c, d = int(a + x0), int(b + y0), int(c + x0), int(d + y0)
        if a > c:
            a, b, c, d = c, d, a, b
        ang = math.degrees(math.atan2(-(d - b), c - a))
        if 2.0 < ang < 25.0:  # facade lines rising toward the upper right
            out.append([a, b, c, d])
    return out


def _line(s):
    a = np.array([s[0], s[1], 1.0]); b = np.array([s[2], s[3], 1.0])
    l = np.cross(a, b)
    return l / np.hypot(l[0], l[1])


def vanishing_point(segs, inlier_px=2.0):
    """Weighted least-squares intersection, refit on inliers (distance of each
    segment's end points to the line through the VP and its midpoint)."""
    S = np.asarray(segs, float)
    w = np.hypot(S[:, 2] - S[:, 0], S[:, 3] - S[:, 1])
    Ls = np.array([_line(s) for s in S])

    def solve(idx):
        A = Ls[idx, :2] * w[idx, None]; bb = -Ls[idx, 2] * w[idx]
        return np.linalg.lstsq(A, bb, rcond=None)[0]

    def residual(vp, s):
        m = np.array([(s[0] + s[2]) / 2, (s[1] + s[3]) / 2])
        l = np.cross([vp[0], vp[1], 1.0], [m[0], m[1], 1.0]); l /= np.hypot(l[0], l[1])
        return max(abs(l @ [s[0], s[1], 1.0]), abs(l @ [s[2], s[3], 1.0]))

    idx = np.arange(len(S))
    for _ in range(5):
        vp = solve(idx)
        r = np.array([residual(vp, s) for s in S])
        new = np.where(r <= inlier_px)[0]
        if len(new) < 4 or np.array_equal(new, idx):
            break
        idx = new
    vp = solve(idx)
    return vp, idx


def _endpoint_residual(vp, s):
    m = np.array([(s[0] + s[2]) / 2, (s[1] + s[3]) / 2])
    l = np.cross([vp[0], vp[1], 1.0], [m[0], m[1], 1.0]); l /= np.hypot(l[0], l[1])
    return max(abs(l @ [s[0], s[1], 1.0]), abs(l @ [s[2], s[3], 1.0]))


def vanishing_point_concurrent(segs, inlier_px=1.5):
    """Concurrency-tested estimate: every pair of segments proposes a vanishing
    point; the proposal that the most segments pass through (within
    inlier_px at both end points) wins, and the winner is refit on its
    inliers. Lines from volumes that are not parallel (wing vs main fascia)
    do not meet at that point and are rejected instead of averaged in."""
    S = np.asarray(segs, float)
    best = None
    for i in range(len(S)):
        for j in range(i + 1, len(S)):
            vp = np.cross(np.cross([*S[i][:2], 1.0], [*S[i][2:], 1.0]), np.cross([*S[j][:2], 1.0], [*S[j][2:], 1.0]))
            if abs(vp[2]) < 1e-9:
                continue
            vp = vp[:2] / vp[2]
            inl = [t for t in range(len(S)) if _endpoint_residual(vp, S[t]) <= inlier_px]
            if best is None or len(inl) > len(best):
                best = inl
    vp, _ = vanishing_point([S[t] for t in best], inlier_px=inlier_px)
    return vp, np.array(best)


def bootstrap(segs, n=400, jitter_px=1.0, seed=11, inlier_px=1.5):
    rng = np.random.default_rng(seed)
    S = np.asarray(segs, float)
    ys = []
    for _ in range(n):
        pick = S[rng.integers(0, len(S), len(S))] + rng.normal(0, jitter_px, (len(S), 4))
        try:
            vp, _ = vanishing_point(pick, inlier_px=inlier_px)
        except np.linalg.LinAlgError:
            continue
        ys.append(vp[1])
    ys = np.array(ys)
    return {"draws": int(len(ys)), "row_sd_px": round(float(ys.std()), 2), "row_p05": round(float(np.percentile(ys, 5)), 1), "row_p95": round(float(np.percentile(ys, 95)), 1)}


def vehicle_direction_vp(marks):
    """Vanishing point of the vehicle's longitudinal axis from the driver-side
    contact line and wheel-centre line of each marker."""
    segs = []
    for m in marks:
        fd_c, rd_c, _, fd_w, rd_w = m
        segs += [[*fd_c, *rd_c], [*fd_w, *rd_w]]
    S = np.asarray(segs, float)
    vp = np.linalg.lstsq(np.array([_line(s)[:2] for s in S]), -np.array([_line(s)[2] for s in S]), rcond=None)[0]
    rng = np.random.default_rng(5); ys = []
    for _ in range(400):
        J = S + rng.normal(0, 3.0, S.shape)
        try:
            ys.append(np.linalg.lstsq(np.array([_line(s)[:2] for s in J]), -np.array([_line(s)[2] for s in J]), rcond=None)[0][1])
        except np.linalg.LinAlgError:
            pass
    ys = np.array(ys)
    return {"vp_px": [round(float(vp[0]), 1), round(float(vp[1]), 1)], "row_p05": round(float(np.percentile(ys, 5)), 1), "row_p95": round(float(np.percentile(ys, 95)), 1),
            "note": "short baselines (about 160 px) make this direction weak; used only as a consistency check"}


def estimate(segments_by_ref=None, artwork_dir="/tmp/orig"):
    import original_calibration as OC
    out = {"schema": "mp-cr-horizon-v1", "revision": "r2-concurrency-tested", "method": __doc__.strip().split("\n\n")[0], "references": {}}
    for ref, cfg in REFS.items():
        segs = (segments_by_ref or {}).get(ref)
        if segs is None:
            segs = detect_segments(Path(artwork_dir) / cfg["file"], cfg["roi"], cfg["vehicle_mask"])
        vp, inl = vanishing_point_concurrent(segs)
        vp_prev, inl_prev = vanishing_point(segs)
        o = next(o for o in OC.OBS if o["ref"] == ref)
        marks = [o["markers"][k] for k in o["markers"]]
        out["references"][ref] = {"facade_segments": segs, "facade_inliers": [int(i) for i in inl], "facade_vp_px": [round(float(vp[0]), 1), round(float(vp[1]), 1)],
                                  "horizon_row_px": round(float(vp[1]), 1), "bootstrap": bootstrap([segs[i] for i in inl]),
                                  "superseded_estimate": {"method": "weighted least squares with iterative end-point rejection (r1); mixed non-concurrent wing and main-fascia lines",
                                                          "vp_px": [round(float(vp_prev[0]), 1), round(float(vp_prev[1]), 1)], "inliers": int(len(inl_prev))},
                                  "vehicle_direction_check": vehicle_direction_vp(marks),
                                  "previous_marks": {"author_building_row": o["horizon_y"], "reviewer_eye_row": {"orig-cr-qx60-white-dealership": 410, "orig-cr-qx80-white-dealership": 400}[ref]}}
    return out


def height_effect(hz, focal=70.0, yaw=28.3):
    """Camera height at the owner's yaw when the horizon is held at the
    estimate and at its 5th/95th percentiles (vehicle landmarks + horizon)."""
    import original_calibration as OC
    import geometry as G
    refs = G.load_refs()
    base = [o for o in OC.OBS if o["ref"] in hz["references"]]
    rows = {}
    for tag, key in (("p05", "row_p05"), ("estimate", None), ("p95", "row_p95")):
        obs = []
        for o in base:
            r = hz["references"][o["ref"]]
            obs.append(dict(o, horizon_y=r["horizon_row_px"] if key is None else r["bootstrap"][key]))
        saved = OC.HORIZON_SIGMA_PX; OC.HORIZON_SIGMA_PX = 0.5
        try:
            f = OC.fit_family(obs, refs, focal)
            fy = OC.fit_family(obs, refs, focal, fixed=(yaw, f["height_m"]))
        finally:
            OC.HORIZON_SIGMA_PX = saved
        rows[tag] = {"horizons_px": {o["ref"]: o["horizon_y"] for o in obs}, "free_yaw_deg": f["yaw_deg"], "height_m": f["height_m"], "rms_px": f["rms_px"],
                     "rms_px_at_owner_yaw": fy["rms_px"]}
    return rows


if __name__ == "__main__":
    hz = estimate()
    hz["camera_height_effect_70mm"] = height_effect(hz)
    hz["owner_starting_pairing"] = {"yaw_deg": 28.3, "camera_height_m": 0.73, "focal_mm": 70, "standing": "proposed virtual design pairing (owner 2026-12-15), not a measurement"}
    hz["standing"] = "image-space estimate on the original artwork; not verified"
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(hz, indent=1) + "\n")
    for ref, r in hz["references"].items():
        print(ref, "segs", len(r["facade_segments"]), "inliers", len(r["facade_inliers"]), "vp", r["facade_vp_px"], r["bootstrap"], "veh", r["vehicle_direction_check"]["vp_px"], r["vehicle_direction_check"]["row_p05"], r["vehicle_direction_check"]["row_p95"])
    print(json.dumps(hz["camera_height_effect_70mm"], indent=0))

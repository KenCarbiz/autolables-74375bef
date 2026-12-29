"""Calibration of the original approved artwork, independent of the annotated
illustrations.

For each photographic family (MarketPASS Signature, Customer Room) this fits
one common camera profile (yaw and height shared, distance and lens shift per
image) to several original vehicle references, at several assumed focal
lengths, because focal length and camera height cannot be separated from these
images. It reports:

  - residuals in pixels, as a fraction of canvas width and as a fraction of
    the fitted vehicle bounding-box diagonal;
  - landmark uncertainty (an assumed per-landmark sigma, two independent
    markers where available, and Monte Carlo propagation to yaw and height);
  - references whose geometry is incompatible with the family profile;
  - whether vehicle dimensions, markings or camera parameters explain the
    QX65 error at the provisional 27 deg / 1.10 m.

Everything here is an image-space estimate. Nothing is verified, certified or
registered. Vehicle dimensions are published third-party figures, not verified.
The original artwork is never stored in this repository; only digests and
measured numbers are.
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

FOCALS = (50.0, 70.0, 85.0, 105.0, 135.0)
LANDMARKS = ("front_driver_contact", "rear_driver_contact", "front_passenger_contact", "front_driver_wheel_centre", "rear_driver_wheel_centre")
# Assumed one-sigma marking uncertainty per landmark (px on the original
# canvas). The front-passenger contact is partly hidden under the bumper.
SIGMA_PX = {"front_driver_contact": 4.0, "rear_driver_contact": 4.0, "front_passenger_contact": 10.0, "front_driver_wheel_centre": 3.0, "rear_driver_wheel_centre": 3.0}
HORIZON_SIGMA_PX = 12.0
PROVISIONAL_MP = (27.0, 1.10, 70.0)
OWNER_MP = (38.0, 0.61, 70.0)
OWNER_CR = (28.3, 0.73, 70.0)

MP_CANVAS = [0, 0, 1536, 1024]
CR_CANVAS = [0, 0, 2172, 724]

OBS = [
    # MarketPASS Signature masters (cut-outs: no building, no visible horizon)
    {"ref": "orig-qx65-autograph-deep-emerald", "family": "marketpass", "vehicle": "qx65", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[738, 858], [1358, 800], [195, 835], [735, 705], [1360, 667]],
                 "reviewer": [[738, 866], [1355, 807], [210, 836], [738, 706], [1361, 666]]},
     "superseded_marking": {"author-v1": [[712, 832], [1340, 800], [240, 795], [742, 690], [1345, 652]], "reason": "front-driver contact 26 px high and 26 px left of the tyre's ground line on re-inspection at 2x zoom"}},
    {"ref": "orig-qx65-sport-grand-blue", "family": "marketpass", "vehicle": "qx65", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[708, 843], [1350, 792], [205, 795], [708, 695], [1345, 655]],
                 "reviewer": [[700, 853], [1350, 790], [225, 817], [707, 696], [1347, 655]]}},
    {"ref": "orig-qx65-luxe-radiant-white", "family": "marketpass", "vehicle": "qx65", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[675, 838], [1325, 795], [265, 790], [672, 697], [1322, 665]],
                 "reviewer": [[665, 841], [1322, 796], [240, 811], [672, 697], [1321, 667]]}},
    {"ref": "orig-qx80-autograph-radiant-white", "family": "marketpass", "vehicle": "qx80", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[752, 862], [1330, 822], [225, 800], [750, 712], [1328, 685]]}},
    {"ref": "orig-qx80-sport-radiant-white", "family": "marketpass", "vehicle": "qx80", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[737, 850], [1365, 800], [220, 830], [737, 695], [1362, 665]]}},
    {"ref": "orig-qx80-pure-radiant-white", "family": "marketpass", "vehicle": "qx80", "canvas": MP_CANVAS, "horizon_y": None,
     "markers": {"author-v2": [[785, 870], [1368, 805], [225, 855], [783, 712], [1365, 678]]}},
    # Customer Room dealership masters (horizon = row of the facade vanishing point from horizon_vp.py)
    {"ref": "orig-cr-qx60-white-dealership", "family": "customer-room", "vehicle": "qx60", "canvas": CR_CANVAS, "horizon_y": 428.4, "building": "receding-rear-right",
     "markers": {"author-v2": [[1582, 525], [1745, 510], [1390, 520], [1582, 480], [1745, 468]],
                 "reviewer": [[1578, 528], [1742, 508], [1390, 519], [1579, 477], [1745, 468]]}},
    {"ref": "orig-cr-qx80-white-dealership", "family": "customer-room", "vehicle": "qx80", "canvas": CR_CANVAS, "horizon_y": 440.4, "building": "receding-rear-right",
     "markers": {"author-v2": [[1595, 528], [1758, 513], [1410, 518], [1593, 480], [1758, 472]],
                 "reviewer": [[1592, 530], [1755, 514], [1409, 521], [1592, 485], [1756, 474]]}},
    {"ref": "orig-cr-qx65-white-dealership", "family": "customer-room", "vehicle": "qx65", "canvas": CR_CANVAS, "horizon_y": None, "building": "corner-two-facades",
     "markers": {"author-v2": [[1375, 489], [1485, 480], [1260, 488], [1375, 464], [1485, 456]]}},
]
NEW_ORIGINALS = {
    "orig-qx80-autograph-radiant-white": ("originals/marketpass-signature/infiniti/2027/qx80/autograph/radiant-white/unknown/unknown/showroom/composite-hero/master-2027-qx80-autograph-radiant-white-showroom-master-v4.webp", "c06cb05013e9"),
    "orig-qx80-sport-radiant-white": ("originals/marketpass-signature/infiniti/2027/qx80/sport/radiant-white/unknown/unknown/showroom/composite-hero/master-2027-qx80-sport-radiant-white-showroom-master-v4.webp", "37e4c9fea22f"),
    "orig-qx80-pure-radiant-white": ("originals/marketpass-signature/infiniti/2027/qx80/pure/radiant-white/unknown/unknown/showroom/composite-hero/master-2027-qx80-pure-radiant-white-showroom-master-v4.webp", "990294a6bebf"),
    "orig-cr-qx65-white-dealership": ("originals/customer-room-signature/infiniti/unknown/qx65/unknown/pearl-white/unknown/unknown/dealership/composite-master/white-master-qx65-white-dealership.webp", "adb93019c9c4"),
}


def _veh(refs, key, scale=None):
    v = dict(refs["vehicles"][key])
    if scale:
        for k, s in scale.items():
            v[k] = v[k] * s
    return v


def _setup(o, refs, marker, scale=None):
    v = _veh(refs, o["vehicle"], scale)
    pts = vehicle_points(v)
    P3 = np.array([pts[n] for n in LANDMARKS])
    P2 = np.array(o["markers"][marker], float)
    sig = np.repeat([SIGMA_PX[n] for n in LANDMARKS], 2)
    W, H = o["canvas"][2], o["canvas"][3]
    body = np.array([p for n, p in pts.items() if n.startswith("box_") or n.endswith("_contact")])
    return P3, P2, sig, W, H, body


def _cam(yaw, hgt, f, d, sx, sy):
    return {"azimuth_deg": yaw, "camera_height_m": hgt, "focal_mm": f, "pitch_deg": 0.0, "distance_m": d, "shift_x": sx, "shift_y": sy}


def fit_family(obs, refs, focal, marker="author-v2", fixed=None, scale=None, jitter=None, rng=None, use_horizon=True, x0=None, _raw=False):
    """Common yaw and height (or fixed values) with per-image distance and shift.
    Returns the fit and per-reference residuals."""
    sets = []
    for o in obs:
        P3, P2, sig, W, H, body = _setup(o, refs, marker if marker in o["markers"] else "author-v2", scale)
        if jitter is not None:
            P2 = P2 + rng.normal(0, 1, P2.shape) * sig.reshape(-1, 2) * jitter
        sets.append((o, P3, P2, sig, W, H, body))
    shared = 0 if fixed else 2

    def unpack(x):
        yaw, hgt = (fixed if fixed else x[:2])
        return yaw, hgt, x[shared:].reshape(-1, 3)

    def res(x):
        yaw, hgt, per = unpack(x)
        out = []
        for (o, P3, P2, sig, W, H, _), (d, sx, sy) in zip(sets, per):
            c = _cam(yaw, hgt, focal, d, sx, sy)
            out.append(((G.project(c, P3, W, H) - P2).ravel()) / sig)
            if use_horizon and o.get("horizon_y") is not None:
                out.append([((H / 2 + sy * H) - o["horizon_y"]) / HORIZON_SIGMA_PX])
        return np.concatenate([np.atleast_1d(np.asarray(a, float)) for a in out])

    candidates = []
    if x0 is not None:
        candidates = [list(x0)]
    elif len(sets) == 1:
        for y0 in (28.0, 40.0):
            for h0 in (0.7, 1.3):
                for d0 in (8.0, 25.0):
                    candidates.append(([y0, h0] if not fixed else []) + [d0, 0.0, 0.1])
    else:
        # warm start: each reference alone, then the family from their median
        ind = [fit_family([o], refs, focal, marker=marker, fixed=fixed, scale=scale, use_horizon=use_horizon, _raw=True) for o, *_ in sets]
        per = np.concatenate([i["x"][shared:] for i in ind])
        sh = [] if fixed else list(np.median([i["x"][:2] for i in ind], axis=0))
        candidates = [sh + list(per)]
    best = None
    for c0 in candidates:
        try:
            x, r, sd = G.lm(res, c0, iters=150)
        except ValueError:
            continue
        if best is None or r @ r < best[1] @ best[1]:
            best = (x, r, sd)
    x, r, sd = best
    if _raw:
        return {"x": x}
    yaw, hgt, per = unpack(x)
    rows = []
    for (o, P3, P2, sig, W, H, body), (d, sx, sy) in zip(sets, per):
        c = _cam(yaw, hgt, focal, d, sx, sy)
        uv = G.project(c, P3, W, H); e = np.sqrt(((uv - P2) ** 2).sum(axis=1))
        bb = G.project(c, body, W, H); diag = float(np.hypot(*(bb.max(axis=0) - bb.min(axis=0))))
        rms = float(math.sqrt((e ** 2).mean()))
        rows.append({"ref": o["ref"], "vehicle": o["vehicle"], "distance_m": round(float(d), 2), "shift": [round(float(sx), 4), round(float(sy), 4)],
                     "rms_px": round(rms, 2), "rms_fraction_of_width": round(rms / W, 5), "rms_fraction_of_vehicle_bbox_diagonal": round(rms / diag, 5),
                     "weighted_chi2": round(float((((uv - P2).ravel() / sig) ** 2).sum()), 2),
                     "per_landmark_px": {n: round(float(v), 1) for n, v in zip(LANDMARKS, e)},
                     "projected_px": {n: [round(float(a), 1) for a in p] for n, p in zip(LANDMARKS, uv)},
                     "vehicle_bbox_px": [round(float(v), 1) for v in (*bb.min(axis=0), *bb.max(axis=0))],
                     "horizon_row_px": round(H / 2 + float(sy) * H, 1)})
    return {"focal_mm": focal, "yaw_deg": round(float(yaw), 2), "height_m": round(float(hgt), 3),
            "yaw_sd_deg": None if fixed else round(float(sd[0]), 2), "height_sd_m": None if fixed else round(float(sd[1]), 3),
            "rms_px": round(float(math.sqrt(np.mean([r_["rms_px"] ** 2 for r_ in rows]))), 2),
            "rms_fraction_of_width": round(float(np.mean([r_["rms_fraction_of_width"] for r_ in rows])), 5),
            "rms_fraction_of_vehicle_bbox_diagonal": round(float(np.mean([r_["rms_fraction_of_vehicle_bbox_diagonal"] for r_ in rows])), 5),
            "per_reference": rows}


def monte_carlo(obs, refs, focal, n=25, seed=7):
    rng = np.random.default_rng(seed)
    x0 = fit_family(obs, refs, focal, _raw=True)["x"]
    ys, hs = [], []
    for _ in range(n):
        f = fit_family(obs, refs, focal, jitter=1.0, rng=rng, x0=x0)
        ys.append(f["yaw_deg"]); hs.append(f["height_m"])
    return {"draws": n, "yaw_sd_deg": round(float(np.std(ys)), 2), "height_sd_m": round(float(np.std(hs)), 3),
            "yaw_range_deg": [round(min(ys), 2), round(max(ys), 2)], "height_range_m": [round(min(hs), 3), round(max(hs), 3)]}


def compatibility(obs, refs, focal, common):
    out = []
    for o in obs:
        ind = fit_family([o], refs, focal)
        com = next(r for r in common["per_reference"] if r["ref"] == o["ref"])
        dyaw = ind["yaw_deg"] - common["yaw_deg"]
        sd = max(ind["yaw_sd_deg"] or 0.0, 0.5)
        flags = []
        if abs(dyaw) > 3 * sd:
            flags.append(f"yaw differs from family by {dyaw:+.1f} deg (> 3 sigma {3 * sd:.1f})")
        if com["rms_fraction_of_width"] > 2 * ind["per_reference"][0]["rms_fraction_of_width"] and com["rms_fraction_of_width"] > 0.006:
            flags.append("family profile at least doubles this reference's residual and exceeds 0.6% of width")
        if o.get("building") == "corner-two-facades":
            flags.append("building is a two-facade corner, not the family's receding rear-right building: incompatible architecture; vehicle-only evidence")
        out.append({"ref": o["ref"], "individual": {"yaw_deg": ind["yaw_deg"], "yaw_sd_deg": ind["yaw_sd_deg"], "height_m": ind["height_m"], "rms_px": ind["rms_px"]},
                    "under_family_profile_rms_px": com["rms_px"], "flags": flags, "compatible": not flags})
    return out


def marker_agreement(obs):
    rows = []
    for o in obs:
        if "reviewer" not in o["markers"]:
            continue
        a, b = np.array(o["markers"]["author-v2"], float), np.array(o["markers"]["reviewer"], float)
        d = np.sqrt(((a - b) ** 2).sum(axis=1))
        rows.append({"ref": o["ref"], "per_landmark_px": {n: round(float(v), 1) for n, v in zip(LANDMARKS, d)}, "max_px": round(float(d.max()), 1)})
    return rows


def explain_qx65_error(refs):
    """Does anything other than the camera explain the 27 deg / 1.10 m failure?"""
    qx65 = [o for o in OBS if o["vehicle"] == "qx65" and o["family"] == "marketpass"]
    out = {"provisional": {"yaw_deg": 27.0, "height_m": 1.10, "focal_mm": 70.0}}
    base = fit_family(qx65, refs, 70.0, fixed=(27.0, 1.10))
    out["at_provisional"] = {"rms_px": base["rms_px"], "rms_fraction_of_width": base["rms_fraction_of_width"]}
    out["at_provisional_reviewer_markings"] = {"rms_px": fit_family(qx65, refs, 70.0, marker="reviewer", fixed=(27.0, 1.10))["rms_px"]}
    sens = []
    for k in ("wheelbase_m", "track_m", "tyre_radius_m"):
        for s in (0.9, 1.1):
            f = fit_family(qx65, refs, 70.0, fixed=(27.0, 1.10), scale={k: s})
            sens.append({"dimension": k, "scale": s, "rms_px": f["rms_px"]})
    out["dimension_sensitivity_at_provisional"] = sens
    # Track-to-wheelbase ratio needed at 27 deg: scan track scale until the error is smallest.
    scan = [(s, fit_family(qx65, refs, 70.0, fixed=(27.0, 1.10), scale={"track_m": s})["rms_px"]) for s in (0.4, 0.55, 0.7, 0.85, 1.0, 1.3, 1.6, 2.0)]
    best = min(scan, key=lambda t: t[1])
    out["track_scale_scan_at_provisional"] = [{"track_scale": s, "rms_px": r} for s, r in scan]
    out["best_track_scale_at_provisional"] = {"track_scale": best[0], "rms_px": best[1]}
    for f in (70.0, 135.0):
        out[f"camera_free_{int(f)}mm"] = {k: v for k, v in fit_family(qx65, refs, f).items() if k != "per_reference"}
    cam = out["camera_free_70mm"]
    out["conclusion"] = (
        f"The provisional camera leaves {base['rms_px']:.0f} px ({100 * base['rms_fraction_of_width']:.1f}% of width) on three QX65 originals with either marker. "
        f"Changing any published dimension by +/-10% moves it by at most {max(abs(s['rms_px'] - base['rms_px']) for s in sens):.0f} px, and even the best track scale at 27 deg "
        f"({best[0]}x the published track, physically implausible) leaves {best[1]:.0f} px. Freeing the camera brings it to {cam['rms_px']:.0f} px at "
        f"{cam['yaw_deg']:.1f} deg. The error is explained by the camera yaw, not by vehicle dimensions or marking; camera height is not separable from focal length.")
    return out


def calibrate(refs=None):
    refs = refs or G.load_refs()
    res = {"schema": "mp-original-calibration-v1", "revision": "2026-12-15-r2",
           "standing": "image-space estimates on the original approved artwork; independent of the annotated illustrations; nothing verified, certified or registered",
           "vehicle_dimensions_status": "published third-party figures; no verified vehicle dimensions exist in this repository; sensitivity reported below",
           "landmark_sigma_px": SIGMA_PX, "horizon_sigma_px": HORIZON_SIGMA_PX,
           "normalization": "rms over the five landmarks; divided by canvas width and by the diagonal of the fitted vehicle bounding box",
           "new_original_references": {k: {"repo_path": v[0], "sha256_prefix": v[1]} for k, v in NEW_ORIGINALS.items()},
           "families": {}}
    for fam in ("marketpass", "customer-room"):
        obs = [o for o in OBS if o["family"] == fam]
        usable = [o for o in obs if o.get("building") != "corner-two-facades"]
        sweep = [{k: v for k, v in fit_family(usable, refs, f).items() if k != "per_reference"} for f in FOCALS]
        common = fit_family(usable, refs, 70.0)
        fam_out = {"references": [o["ref"] for o in obs], "used_for_common_profile": [o["ref"] for o in usable],
                   "focal_sweep": sweep, "common_at_70mm": common, "monte_carlo_at_70mm": monte_carlo(usable, refs, 70.0),
                   "compatibility_at_70mm": compatibility(obs, refs, 70.0, fit_family(obs, refs, 70.0)),
                   "marker_agreement": marker_agreement(obs)}
        if fam == "marketpass":
            fam_out["at_provisional_27deg_1_10m_70mm"] = fit_family(usable, refs, 70.0, fixed=PROVISIONAL_MP[:2])
            fam_out["at_owner_38deg_0_61m_70mm"] = fit_family(usable, refs, 70.0, fixed=OWNER_MP[:2])
            fam_out["at_previous_38deg_1_10m_70mm"] = {k: v for k, v in fit_family(usable, refs, 70.0, fixed=(38.0, 1.10)).items() if k != "per_reference"}
            fam_out["reviewer_markings_common_at_70mm"] = {k: v for k, v in fit_family([o for o in usable if "reviewer" in o["markers"]], refs, 70.0, marker="reviewer").items() if k != "per_reference"}
        else:
            fam_out["at_owner_28_3deg_0_73m_70mm"] = fit_family(usable, refs, 70.0, fixed=OWNER_CR[:2])
            fam_out["vehicle_only_common_at_70mm"] = {k: v for k, v in fit_family(usable, refs, 70.0, use_horizon=False).items() if k != "per_reference"}
        saved = SIGMA_PX["front_passenger_contact"]; SIGMA_PX["front_passenger_contact"] = 1e4
        try:
            fam_out["without_front_passenger_contact_at_70mm"] = {
                "note": "the partly hidden front-passenger contact is the weakest landmark and the main yaw lever; this repeats the fits with it effectively removed",
                "family": {k: v for k, v in fit_family(usable, refs, 70.0).items() if k in ("yaw_deg", "yaw_sd_deg", "height_m")},
                "individual_yaw_deg": {o["ref"]: fit_family([o], refs, 70.0)["yaw_deg"] for o in usable}}
        finally:
            SIGMA_PX["front_passenger_contact"] = saved
        ind = [c["individual"]["yaw_deg"] for c in fam_out["compatibility_at_70mm"] if c["ref"] in fam_out["used_for_common_profile"]]
        fam_out["per_image_yaw_spread_deg"] = [min(ind), max(ind)]
        yaws = [s["yaw_deg"] for s in sweep]
        fam_out["proposed_camera_profile"] = {
            "yaw_deg": common["yaw_deg"], "yaw_spread_over_focal_sweep_deg": [min(yaws), max(yaws)],
            "height_and_focal": "paired; not separable from these images: " + ", ".join(f"{int(s['focal_mm'])} mm -> {s['height_m']:.2f} m" for s in sweep),
            "roll_deg": 0.0, "pitch_deg": 0.0,
            "standing": "proposed from original artwork for owner decision; not verified; not registered; independent reproduction required before any certification"}
        res["families"][fam] = fam_out
    res["qx65_error_explanation"] = explain_qx65_error(refs)
    return res


def overlays(res, out_dir, refs=None):
    """Owner review overlays on the originals (never committed): marked
    landmarks (red), projected landmarks (cyan), residual lines (red), errors
    and the proposed common camera."""
    from PIL import Image, ImageDraw, ImageFont
    refs = refs or G.load_refs()
    F = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 18)
    names = {i["id"]: Path(i["repo_path"]).name for i in refs["original_photographic_references"]["items"]}
    names.update({k: Path(v[0]).name for k, v in NEW_ORIGINALS.items()})
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    made = []
    for fam, fr in res["families"].items():
        common = fr["common_at_70mm"]
        comp = {c["ref"]: c for c in fr["compatibility_at_70mm"]}
        prov = {r["ref"]: r for r in fr.get("at_provisional_27deg_1_10m_70mm", {}).get("per_reference", [])}
        for o in [o for o in OBS if o["family"] == fam]:
            row = next((r for r in common["per_reference"] if r["ref"] == o["ref"]), None)
            if row is None:
                row = fit_family([o], refs, 70.0)["per_reference"][0]
                label = f"individual fit (excluded from family: incompatible architecture)"
            else:
                label = f"family common camera @70mm: yaw {common['yaw_deg']:.1f} deg, height {common['height_m']:.2f} m (height paired with focal)"
            im = Image.open(Path("/tmp/orig") / names[o["ref"]]).convert("RGB"); d = ImageDraw.Draw(im, "RGBA")
            for n, m_ in zip(LANDMARKS, o["markers"]["author-v2"]):
                p = row["projected_px"][n]
                d.line([tuple(m_), tuple(p)], fill=(235, 40, 40), width=3)
                d.ellipse([m_[0] - 6, m_[1] - 6, m_[0] + 6, m_[1] + 6], fill=(235, 40, 40))
                d.line([(p[0] - 12, p[1]), (p[0] + 12, p[1])], fill=(0, 220, 255), width=3); d.line([(p[0], p[1] - 12), (p[0], p[1] + 12)], fill=(0, 220, 255), width=3)
                r_ = SIGMA_PX[n]
                d.ellipse([m_[0] - 2 * r_, m_[1] - 2 * r_, m_[0] + 2 * r_, m_[1] + 2 * r_], outline=(255, 255, 255, 160), width=1)
                d.text((m_[0] + 8, m_[1] + 4), f"{row['per_landmark_px'][n]:.0f}px", fill=(255, 255, 255), font=F)
            if "reviewer" in o["markers"]:
                for m_ in o["markers"]["reviewer"]:
                    d.rectangle([m_[0] - 4, m_[1] - 4, m_[0] + 4, m_[1] + 4], outline=(255, 214, 0), width=2)
            W = im.width
            d.line([(0, row["horizon_row_px"]), (W, row["horizon_row_px"])], fill=(235, 40, 40, 160), width=2)
            lines = [f"{o['ref']}  ({fam})", label,
                     f"RMS {row['rms_px']:.1f} px = {100 * row['rms_fraction_of_width']:.2f}% of width = {100 * row['rms_fraction_of_vehicle_bbox_diagonal']:.2f}% of vehicle bbox diagonal; distance {row['distance_m']:.1f} m",
                     ("provisional 27 deg / 1.10 m on this image: RMS %.1f px (%.2f%% of width)" % (prov[o["ref"]]["rms_px"], 100 * prov[o["ref"]]["rms_fraction_of_width"])) if o["ref"] in prov else "",
                     "compatibility: " + ("compatible" if comp[o["ref"]]["compatible"] else "; ".join(comp[o["ref"]]["flags"])),
                     "red dot = marked landmark (white ring = 2 sigma), cyan cross = projected, red line = residual, yellow square = independent reviewer's mark, red horizontal = fitted horizon",
                     "REVIEW ONLY - estimates, not verified"]
            lines = [s_ for s_ in lines if s_]
            d.rectangle([0, 0, W, 10 + 24 * len(lines)], fill=(0, 0, 0, 200))
            for i, s_ in enumerate(lines):
                d.text((10, 6 + 24 * i), s_, fill=(0, 220, 255) if i == 0 else (255, 255, 255), font=F)
            p = out / f"calibration-{o['ref']}.png"; im.save(p); made.append(str(p))
    return made


if __name__ == "__main__":
    r = calibrate()
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(r, indent=1) + "\n")
    for fam, fr in r["families"].items():
        print(fam, "common70", {k: fr["common_at_70mm"][k] for k in ("yaw_deg", "height_m", "yaw_sd_deg", "height_sd_m", "rms_px", "rms_fraction_of_width", "rms_fraction_of_vehicle_bbox_diagonal")})
        print("  sweep", [(s["focal_mm"], s["yaw_deg"], s["height_m"], s["rms_px"]) for s in fr["focal_sweep"]])
        print("  mc", fr["monte_carlo_at_70mm"])
        for c in fr["compatibility_at_70mm"]:
            print("  ", c["ref"], c["individual"], c["under_family_profile_rms_px"], c["flags"])
        print("  markers", [(m["ref"], m["max_px"]) for m in fr["marker_agreement"]])
        if "at_provisional_27deg_1_10m_70mm" in fr:
            print("  prov", fr["at_provisional_27deg_1_10m_70mm"]["rms_px"], fr["at_provisional_27deg_1_10m_70mm"]["rms_fraction_of_width"], "prev38", fr["at_previous_38deg_1_10m_70mm"]["rms_px"], "rev", fr["reviewer_markings_common_at_70mm"]["yaw_deg"], fr["reviewer_markings_common_at_70mm"]["height_m"])
        if "vehicle_only_common_at_70mm" in fr:
            print("  vehicle-only", fr["vehicle_only_common_at_70mm"]["yaw_deg"], fr["vehicle_only_common_at_70mm"]["height_m"])
    print(r["qx65_error_explanation"]["conclusion"])
    if len(sys.argv) > 2:
        print(overlays(r, sys.argv[2]))

"""Automated quality control for MarketPASS vehicle artwork; offline, no provider.

run_qc(case) returns {"overall", "checks", "failing_checks", "holding_checks"}.
Each check reports {status: pass|fail|hold, measured, tolerance, reason}. Overall
is pass only when every check passes, hold when any input or reference is
missing, otherwise fail. Missing or malformed evidence never passes.

case keys:
  expected_identity, registered_identity   exact OEM identity (EXACT_IDENTITY keys)
  spec                                     approved composition spec:
    native_width, native_height, camera (geometry.py camera dict),
    vehicle {wheelbase_m, track_m, tyre_radius_m, height_m}, steering_deg,
    contact_points_world {front_driver, front_passenger, rear_driver, rear_passenger},
    bbox_world [[x0,y0,z0],[x1,y1,z1]],
    visible_wheels (optional subset of the four wheels that are not occluded by the
    body or another wheel in the approved view; default all four),
    plate {approved_sha256, building {kind, points}},
    lighting {sun_azimuth_deg, sun_elevation_deg, vehicle_to_plate_luminance_ratio}
  files                                    paths: source, plate, vehicle_layer, shadow_layer, composite,
                                           plus tyre_mask and body_mask (L mode, native size, >=128 is
                                           inside; required by the steering, paint and luminance checks,
                                           optional extra digest roles in asset_digests)
  asset_digests                            ASSET_ROLES -> sha256
  lineage                                  {plate_sha256, vehicle_layer_sha256}
  paint_reference                          {patch_lab: >=2 [L,a,b], evidence_sha256, evidence_path} or None;
                                           the evidence file must hash to evidence_sha256 and its JSON
                                           "patch_lab" must equal patch_lab exactly
  historical_phashes                       16-hex perceptual hashes (optional prior_output_phashes,
                                           historical_sha256 exact digests)

World frame is the vehicle frame of geometry.py. Sun azimuth is measured like
the camera azimuth (from +X toward +Y) and names the direction toward the sun;
shadows fall the opposite way.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
import compositions as C  # noqa: E402
from retail_master_registry import ASSET_ROLES, exact_identity  # noqa: E402

PAINT_DE_MAX = 3.0
PAINT_REF_SPREAD_MAX = 3.0
PAINT_MIN_PIXELS = 2000
PAINT_MIN_PATCHES = 2
PAINT_BLACK_L = 15.0
PAINT_BLACK_DL_MAX = 1.5
COMPOSITE_MAD_MAX = 1.0
COMPOSITE_P99_MAX = 8.0
COMPOSITE_PX_TOL = 24
COMPOSITE_BAD_PX_MAX = 8
BODY_MASK_MIN_COVER = 0.90
TYRE_MASK_INSIDE_MIN = 0.90
TYRE_ANNULUS_COVER_MIN = 0.60
TYRE_ANNULUS_INNER = 0.6
TYRE_L_MARGIN = 8.0
TYRE_L_CAP = 20.0
PAINT_PATCH_DISTINCT_MIN = 0.1
FRAME_EXPANSION = 1.0
STRING_LEAVES = {"approved_sha256", "kind"}
MASK_THRESHOLD = 128
ALPHA_OPAQUE = 128
ALPHA_BODY = 250
WHEEL_WINDOW_MARGIN_PX = 12
BBOX_TOL_PX = 4.0
SCALE_TOL = 0.02
CONTACT_Y_TOL_PX = 3.0
CONTACT_X_TOL_PX = 12.0
STEER_TOL_DEG = 2.0
STEER_GRID_DEG = (-35.0, 35.0, 0.5)
STEER_COARSE_DEG = 2.0
STEER_IOU_MIN = 0.85
GROUND_PX_TOL = 3.0
GROUND_M_TOL = 0.15
ANGLE_TOL_DEG = 4.0
ORIENT_FRACTION_MIN = 0.75
FAMILY_SHARE_MIN = 0.15
EDGE_MAG_FRACTION = 0.25
EDGE_MIN_PIXELS = 200
FACADE_INSET = 0.9
SHADOW_MIN_PX = 2000
SHADOW_DIR_TOL_DEG = 35.0
SHADOW_LEN_RATIO = (0.4, 2.5)
SHADOW_UNDER_MIN = 0.6
LUM_REL_TOL = 0.30
PHASH_HAMMING_MAX = 6
MAX_PIXELS = 40_000_000
MAX_BYTES = 50 * 1024 * 1024
EXPECTED_MODES = {"composite": "RGB", "plate": "RGB", "vehicle_layer": "RGBA", "shadow_layer": "RGBA", "tyre_mask": "L", "body_mask": "L"}
OPTIONAL_ROLES = ("tyre_mask", "body_mask")
LAYER_ROLES = ("source", "plate", "vehicle_layer", "shadow_layer", "composite")
WHEELS = ("front_driver", "front_passenger", "rear_driver", "rear_passenger")
SHA = re.compile(r"[0-9a-f]{64}")
HEX64 = re.compile(r"[0-9a-f]{16}")


class Missing(Exception):
    pass


class Fail(Exception):
    pass


def _get(d, *path):
    cur = d
    for k in path:
        if not isinstance(cur, dict) or k not in cur or cur[k] is None:
            raise Missing(".".join(path))
        cur = cur[k]
    return cur


def _res(status, measured, tolerance, reason):
    return {"status": status, "measured": measured, "tolerance": tolerance, "reason": reason}


def _r(v, n=3):
    if isinstance(v, dict):
        return {k: _r(x, n) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_r(x, n) for x in v]
    if isinstance(v, (float, np.floating)):
        return round(float(v), n)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.ndarray):
        return _r(v.tolist(), n)
    return v


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class Context:
    def __init__(self, case):
        self.case = case
        self._images = {}

    def path(self, role):
        p = (self.case.get("files") or {}).get(role)
        if not p:
            raise Missing("files." + role)
        p = Path(p)
        if not p.is_file():
            raise Missing("file for " + role)
        return p

    def image(self, role):
        if role not in self._images:
            p = self.path(role)
            try:
                if p.stat().st_size > MAX_BYTES:
                    raise ValueError("file too large")
                with Image.open(p) as img:
                    if img.width * img.height > MAX_PIXELS:
                        raise ValueError("too many pixels")
                    img.load()
                self._images[role] = (img, None)
            except Exception as e:
                self._images[role] = (None, f"{type(e).__name__}: {e}")
        img, err = self._images[role]
        if err:
            raise Fail(f"{role} does not decode ({err})")
        return img

    def array(self, role, mode):
        key = (role, mode)
        if key not in self._images:
            self._images[key] = (np.asarray(self.image(role).convert(mode)), None)
        return self._images[key][0]


def srgb_to_lab(rgb):
    c = np.asarray(rgb, float) / 255.0
    lin = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = np.array([[0.4124564, 0.3575761, 0.1804375], [0.2126729, 0.7151522, 0.0721750], [0.0193339, 0.1191920, 0.9503041]])
    xyz = (lin @ m.T) / np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 216 / 24389, np.cbrt(xyz), (24389 / 27 * xyz + 16) / 116)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def ciede2000(lab1, lab2):
    L1, a1, b1 = (float(v) for v in lab1)
    L2, a2, b2 = (float(v) for v in lab2)
    C1, C2 = math.hypot(a1, b1), math.hypot(a2, b2)
    Cm = (C1 + C2) / 2
    g = 0.5 * (1 - math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)))
    a1p, a2p = (1 + g) * a1, (1 + g) * a2
    C1p, C2p = math.hypot(a1p, b1), math.hypot(a2p, b2)
    h1 = math.degrees(math.atan2(b1, a1p)) % 360 if C1p else 0.0
    h2 = math.degrees(math.atan2(b2, a2p)) % 360 if C2p else 0.0
    dL, dC = L2 - L1, C2p - C1p
    if C1p * C2p == 0:
        dh = 0.0
    else:
        dh = h2 - h1
        dh = dh - 360 if dh > 180 else dh + 360 if dh < -180 else dh
    dH = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dh / 2))
    Lp, Cp = (L1 + L2) / 2, (C1p + C2p) / 2
    if C1p * C2p == 0:
        hp = h1 + h2
    elif abs(h1 - h2) <= 180:
        hp = (h1 + h2) / 2
    else:
        hp = (h1 + h2 + 360) / 2 if h1 + h2 < 360 else (h1 + h2 - 360) / 2
    t = 1 - 0.17 * math.cos(math.radians(hp - 30)) + 0.24 * math.cos(math.radians(2 * hp)) + 0.32 * math.cos(math.radians(3 * hp + 6)) - 0.20 * math.cos(math.radians(4 * hp - 63))
    sl = 1 + 0.015 * (Lp - 50) ** 2 / math.sqrt(20 + (Lp - 50) ** 2)
    sc, sh = 1 + 0.045 * Cp, 1 + 0.015 * Cp * t
    rt = -2 * math.sqrt(Cp ** 7 / (Cp ** 7 + 25 ** 7)) * math.sin(math.radians(60 * math.exp(-(((hp - 275) / 25) ** 2))))
    return math.sqrt((dL / sl) ** 2 + (dC / sc) ** 2 + (dH / sh) ** 2 + rt * (dC / sc) * (dH / sh))


def phash(img):
    g = np.asarray(img.convert("L").resize((32, 32), Image.LANCZOS), float)
    k = np.arange(32)
    dct = np.cos(np.pi * (2 * k[None, :] + 1) * k[:, None] / 64)
    low = (dct @ g @ dct.T)[:8, :8]
    bits = (low > np.median(low)).ravel()
    v = 0
    for b in bits:
        v = (v << 1) | int(b)
    return f"{v:016x}"


def hamming(a, b):
    return bin(int(a, 16) ^ int(b, 16)).count("1")


def _finite_walk(v, path, key=None):
    if isinstance(v, dict):
        for k, x in v.items():
            _finite_walk(x, f"{path}.{k}", k)
    elif isinstance(v, (list, tuple)):
        for i, x in enumerate(v):
            _finite_walk(x, f"{path}[{i}]", key)
    elif isinstance(v, str):
        if key not in STRING_LEAVES and key != "visible_wheels":
            raise Missing("string where a number is required at " + path)
    elif isinstance(v, bool) or not isinstance(v, (int, float)):
        raise Missing("non-numeric value at " + path)
    elif not math.isfinite(v):
        raise Missing("non-finite value at " + path)


def _native(case):
    spec = _get(case, "spec")
    _finite_walk(spec, "spec")
    w, h = _get(spec, "native_width"), _get(spec, "native_height")
    if type(w) is not int or type(h) is not int or w <= 0 or h <= 0:
        raise Missing("spec native size must be positive integers")
    return spec, w, h


def _spec_frame(case):
    spec, w, h = _native(case)
    return spec, _get(spec, "camera"), w, h


def _wheel_geometry(spec, cam, w, h):
    veh = _get(spec, "vehicle")
    r = _get(veh, "tyre_radius_m")
    contacts = _get(spec, "contact_points_world")
    angles = C.wheel_angles(_get(spec, "steering_deg"), veh)
    out = {}
    for n in WHEELS:
        c = np.array(_get(contacts, n), float)
        centre = c + np.array([0, 0, r])
        poly = C.wheel_ellipse(cam, centre, r, angles[n], w, h)
        out[n] = {"contact_world": c, "centre": centre, "angle": angles[n], "poly": poly,
                  "contact_px": G.project(cam, [c], w, h)[0]}
    return out, r


def _visible(spec):
    v = spec.get("visible_wheels")
    if v is None:
        return WHEELS
    if not isinstance(v, (list, tuple)) or not set(v) <= set(WHEELS) or len(set(v)) < 2:
        raise Missing("spec.visible_wheels (at least two wheels)")
    if not (any(n.startswith("front") for n in v) and any(n.startswith("rear") for n in v)):
        raise Missing("spec.visible_wheels (one front and one rear wheel required)")
    if spec.get("steering_deg") != 0 and not {"front_driver", "front_passenger"} <= set(v):
        raise Missing("spec.visible_wheels (both front wheels required for a steered spec)")
    return tuple(n for n in WHEELS if n in v)


def _window(poly, w, h, margin=WHEEL_WINDOW_MARGIN_PX):
    x0, y0 = np.floor(poly.min(axis=0)).astype(int) - margin
    x1, y1 = np.ceil(poly.max(axis=0)).astype(int) + margin
    return max(0, x0), max(0, y0), min(w, x1), min(h, y1)


def _layer_arrays(ctx, role, w, h):
    arr = ctx.array(role, "RGBA")
    if arr.shape[:2] != (h, w):
        raise Fail(f"{role} is {arr.shape[1]}x{arr.shape[0]}, not the native {w}x{h}")
    return arr


def _mask(ctx, role, w, h):
    arr = ctx.array(role, "L")
    if arr.shape != (h, w):
        raise Fail(f"{role} is {arr.shape[1]}x{arr.shape[0]}, not the native {w}x{h}")
    return arr >= MASK_THRESHOLD


def _body_mask(ctx, rgba, w, h):
    return _mask(ctx, "body_mask", w, h) & (rgba[..., 3] >= ALPHA_BODY)


def _tyre_mask(ctx, rgba, win, w, h):
    x0, y0, x1, y1 = win
    return (_mask(ctx, "tyre_mask", w, h) & (rgba[..., 3] >= ALPHA_OPAQUE))[y0:y1, x0:x1]


def _bind_masks(case, ctx):
    if hasattr(ctx, "_bound"):
        return ctx._bound
    spec, cam, w, h = _spec_frame(case)
    wheels, r = _wheel_geometry(spec, cam, w, h)
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    tyre = _mask(ctx, "tyre_mask", w, h)
    body = _mask(ctx, "body_mask", w, h)
    opaque = rgba[..., 3] >= ALPHA_BODY
    union = np.zeros((h, w), bool)
    wins = {}
    for n, g in wheels.items():
        win = _window(g["poly"], w, h)
        x0, y0, x1, y1 = win
        e = _raster(g["poly"], (y1 - y0, x1 - x0), (x0, y0))
        union[y0:y1, x0:x1] |= e
        wins[n] = (win, e)
    measured, bad = {}, []
    target = opaque & ~tyre & ~union
    cover = float((body & target).sum() / max(1, target.sum()))
    measured["body_mask_cover"] = cover
    if not (target.sum() > 0 and cover >= BODY_MASK_MIN_COVER):
        bad.append("body mask does not cover the vehicle body panels")
    inside = float((tyre & union).sum() / max(1, tyre.sum()))
    measured["tyre_mask_inside_ellipses"] = inside
    if not (tyre.sum() > 0 and inside >= TYRE_MASK_INSIDE_MIN):
        bad.append("tyre mask lies outside the projected wheel ellipses")
    bm = body & opaque
    if bm.sum() > 0:
        body_l = float(srgb_to_lab(rgba[..., :3][bm][:: max(1, int(bm.sum()) // 100000)]).mean(axis=0)[0])
    else:
        body_l = float("nan")
    measured["body_L"] = body_l
    for n in _visible(spec):
        g = wheels[n]
        win, e = wins[n]
        x0, y0, x1, y1 = win
        inner = _raster(C.wheel_ellipse(cam, g["centre"], r * TYRE_ANNULUS_INNER, g["angle"], w, h), e.shape, (x0, y0))
        ring = e & ~inner
        t = tyre[y0:y1, x0:x1]
        acover = float((t & ring).sum() / max(1, ring.sum()))
        sel = t & e & (rgba[y0:y1, x0:x1, 3] >= ALPHA_OPAQUE)
        tl = float(srgb_to_lab(rgba[y0:y1, x0:x1, :3][sel]).mean(axis=0)[0]) if sel.sum() else float("nan")
        measured[n] = {"annulus_cover": acover, "tyre_L": tl}
        if not acover >= TYRE_ANNULUS_COVER_MIN:
            bad.append(f"{n}: tyre mask covers too little of the tyre annulus")
        if not (tl <= body_l + TYRE_L_MARGIN and tl <= TYRE_L_CAP):
            bad.append(f"{n}: tyre pixels are not tyre-dark")
    ctx._bound = (measured, bad)
    return ctx._bound


def check_mask_binding(case, ctx):
    tol = {"body_mask_cover_min": BODY_MASK_MIN_COVER, "tyre_inside_min": TYRE_MASK_INSIDE_MIN, "annulus_cover_min": TYRE_ANNULUS_COVER_MIN,
           "tyre_L_cap": TYRE_L_CAP, "tyre_L_margin_over_body": TYRE_L_MARGIN}
    measured, bad = _bind_masks(case, ctx)
    return _res("fail" if bad else "pass", measured, tol, "body and tyre masks agree with the vehicle layer and wheel geometry" if not bad else "; ".join(bad))


def _raster(poly, shape, offset):
    img = Image.new("1", (shape[1], shape[0]), 0)
    ImageDraw.Draw(img).polygon([(float(x - offset[0]), float(y - offset[1])) for x, y in poly], fill=1)
    return np.asarray(img, bool)


def check_identity(case, ctx):
    exp, reg = _get(case, "expected_identity"), _get(case, "registered_identity")
    try:
        te, tr = exact_identity(exp), exact_identity(reg)
    except ValueError as e:
        return _res("fail", {"error": str(e)}, "exact_identity valid", "identity incomplete or unresolved: " + str(e))
    diff = sorted(k for k in set(exp) | set(reg) if exp.get(k) != reg.get(k) or type(exp.get(k)) is not type(reg.get(k)))
    if te != tr or diff:
        return _res("fail", {"mismatched_keys": diff}, "exact equality of all identity keys", "expected identity differs from the registered verified identity")
    return _res("pass", {"mismatched_keys": []}, "exact equality of all identity keys", "identity matches the registered verified identity")


def check_paint(case, ctx):
    tol = {"deltaE2000_max": PAINT_DE_MAX, "reference_spread_max": PAINT_REF_SPREAD_MAX, "min_patches": PAINT_MIN_PATCHES,
           "near_black_L": PAINT_BLACK_L, "near_black_dL_max": PAINT_BLACK_DL_MAX}
    ref = case.get("paint_reference")
    if not ref:
        return _res("hold", None, tol, "no approved paint reference; no generic RGB fallback")
    ev = ref.get("evidence_sha256")
    patches = ref.get("patch_lab")
    if not isinstance(ev, str) or not SHA.fullmatch(ev) or not patches:
        return _res("hold", None, tol, "paint reference lacks evidence sha256 or patch values")
    patches = np.asarray(patches, float)
    if patches.ndim != 2 or patches.shape[1] != 3 or not np.isfinite(patches).all():
        return _res("hold", None, tol, "paint reference patch values malformed")
    if patches.shape[0] < PAINT_MIN_PATCHES:
        return _res("hold", None, tol, "paint reference needs at least two patches")
    ep = ref.get("evidence_path")
    if not ep or not Path(ep).is_file():
        return _res("hold", None, tol, "paint reference evidence file missing")
    if sha256_file(ep) != ev:
        return _res("fail", {"evidence_sha256": sha256_file(ep)}, tol, "paint evidence file does not match its recorded sha256")
    try:
        doc = np.asarray(json.loads(Path(ep).read_text())["patch_lab"], float)
    except Exception:
        return _res("fail", None, tol, "paint evidence file has no readable patch_lab")
    if doc.shape != patches.shape or not np.array_equal(doc, patches):
        return _res("fail", None, tol, "paint evidence file patches differ from the supplied patch values")
    pair = [ciede2000(patches[i], patches[j]) for i in range(len(patches)) for j in range(i + 1, len(patches))]
    if not min(pair) >= PAINT_PATCH_DISTINCT_MIN:
        return _res("hold", {"min_pairwise_deltaE": min(pair)}, tol, "paint reference patches are not distinct")
    spread = max(pair)
    if not spread <= PAINT_REF_SPREAD_MAX:
        return _res("hold", {"reference_spread": spread}, tol, "approved paint patches disagree with each other; reference unreliable")
    spec, cam, w, h = _spec_frame(case)
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    _, bound_bad = _bind_masks(case, ctx)
    if bound_bad:
        return _res("fail", None, tol, "; ".join(bound_bad))
    mask = _body_mask(ctx, rgba, w, h)
    n = int(mask.sum())
    if not n >= PAINT_MIN_PIXELS:
        return _res("fail", {"body_pixels": n}, tol, "vehicle layer has no measurable body-panel region")
    px = rgba[..., :3][mask]
    px = px[:: max(1, n // 200000)]
    lab = srgb_to_lab(px).mean(axis=0)
    ref_lab = patches.mean(axis=0)
    de = ciede2000(ref_lab, lab)
    dl = abs(float(lab[0] - ref_lab[0]))
    ok = de <= PAINT_DE_MAX and (not ref_lab[0] < PAINT_BLACK_L or dl <= PAINT_BLACK_DL_MAX)
    return _res("pass" if ok else "fail", {"deltaE2000": de, "dL": dl, "body_lab": lab, "reference_lab": ref_lab, "body_pixels": n}, tol,
                "body paint matches the approved reference" if ok else "body paint differs from the approved reference")


def check_camera_placement(case, ctx):
    tol = {"bbox_px": BBOX_TOL_PX, "scale": SCALE_TOL, "contact_y_px": CONTACT_Y_TOL_PX, "contact_x_px": CONTACT_X_TOL_PX}
    spec, cam, w, h = _spec_frame(case)
    wheels, _ = _wheel_geometry(spec, cam, w, h)
    lo, hi = (np.array(v, float) for v in _get(spec, "bbox_world"))
    corners = [[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
    pts = np.vstack([G.project(cam, corners, w, h)] + [g["contact_px"][None, :] for g in wheels.values()])
    exp = np.array([pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max()])
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    ys, xs = np.nonzero(rgba[..., 3] >= ALPHA_OPAQUE)
    if xs.size == 0:
        return _res("fail", {"opaque_pixels": 0}, tol, "vehicle layer is empty")
    got = np.array([xs.min(), ys.min(), xs.max() + 1, ys.max() + 1], float)
    side = np.abs(got - exp)
    scale = ((got[2] - got[0]) / (exp[2] - exp[0]) + (got[3] - got[1]) / (exp[3] - exp[1])) / 2
    contacts, worst_y, worst_x = {}, 0.0, 0.0
    for n in _visible(spec):
        g = wheels[n]
        x0, y0, x1, y1 = _window(g["poly"], w, h)
        a = rgba[y0:y1, x0:x1, 3] >= ALPHA_OPAQUE
        rows = np.nonzero(a.any(axis=1))[0]
        if rows.size == 0:
            contacts[n] = None
            worst_y = worst_x = float("inf")
            continue
        yb = rows.max()
        xb = np.nonzero(a[yb])[0].mean() + x0 + 0.5
        dy, dx = (yb + y0 + 1.0) - g["contact_px"][1], xb - g["contact_px"][0]
        contacts[n] = {"dy_px": dy, "dx_px": dx}
        worst_y, worst_x = max(worst_y, abs(dy)), max(worst_x, abs(dx))
    measured = {"bbox_px": got, "expected_bbox_px": exp, "side_error_px": side, "scale_ratio": scale, "contacts": contacts}
    bad = []
    if not side.max() <= BBOX_TOL_PX:
        bad.append("bbox")
    if not abs(scale - 1) <= SCALE_TOL:
        bad.append("scale")
    if not (worst_y <= CONTACT_Y_TOL_PX and worst_x <= CONTACT_X_TOL_PX):
        bad.append("wheel contact")
    return _res("fail" if bad else "pass", measured, tol,
                "vehicle placement, scale and wheel contacts match the spec camera" if not bad else "mismatch against the spec camera: " + ", ".join(bad))


def check_steering_ground(case, ctx):
    tol = {"steering_deg": STEER_TOL_DEG, "tyre_iou_min": STEER_IOU_MIN, "ground_px": GROUND_PX_TOL, "ground_m": GROUND_M_TOL}
    spec, cam, w, h = _spec_frame(case)
    wheels, r = _wheel_geometry(spec, cam, w, h)
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    _, bound_bad = _bind_masks(case, ctx)
    if bound_bad:
        return _res("fail", None, tol, "; ".join(bound_bad))
    lo, hi, step = STEER_GRID_DEG
    out, bad = {}, []
    for n in _visible(spec):
        g = wheels[n]
        win = _window(g["poly"], w, h)
        mask = _tyre_mask(ctx, rgba, win, w, h)
        if not mask.sum() >= 50:
            out[n] = {"tyre_pixels": int(mask.sum())}
            bad.append(n + ": no tyre")
            continue
        ys, xs = np.nonzero(mask)
        def fit(a):
            poly = C.wheel_ellipse(cam, g["centre"], r, float(a), w, h)
            m = _raster(poly, mask.shape, win[:2])
            return int(np.logical_xor(m, mask).sum()), float(a), int((m & mask).sum()) / max(1, int((m | mask).sum()))

        coarse = min(fit(a) for a in np.arange(lo, hi + 1e-9, STEER_COARSE_DEG))
        best = min([coarse] + [fit(coarse[1] + k * step) for k in range(-int(STEER_COARSE_DEG / step), int(STEER_COARSE_DEG / step) + 1)])
        est, iou = best[1], best[2]
        yb = ys.max()
        cx = xs[ys >= yb - 1].mean() + win[0] + 0.5
        cy = yb + win[1] + 1.0
        hit = G.ground_hit(cam, (cx, cy), w, h)
        dy = cy - g["contact_px"][1]
        dm = float(np.linalg.norm(hit[:2] - g["contact_world"][:2])) if hit is not None else float("inf")
        state = "grounded" if abs(dy) <= GROUND_PX_TOL else "floating" if dy < 0 else "sunk"
        out[n] = {"angle_deg": est, "expected_angle_deg": g["angle"], "tyre_iou": iou, "contact_dy_px": dy, "ground_error_m": dm, "ground_state": state}
        if not abs(est - g["angle"]) <= STEER_TOL_DEG:
            bad.append(f"{n}: steering {est:.1f} deg vs {g['angle']:.1f} deg")
        if not iou >= STEER_IOU_MIN:
            bad.append(f"{n}: tyre outline mismatch")
        if not (state == "grounded" and dm <= GROUND_M_TOL):
            bad.append(f"{n}: {state if state != 'grounded' else 'off the ground plane'}")
    return _res("fail" if bad else "pass", out, tol,
                "wheel geometry matches the spec steering and all contacts sit on the ground plane" if not bad else "; ".join(bad))


def _vp_angles(cam, direction, pts, w, h):
    vp = G.vanishing_point(cam, direction, w, h)
    if vp is not None and np.all(np.isfinite(vp)) and np.abs(vp).max() < 1e7:
        return np.arctan2(vp[1] - pts[:, 1], vp[0] - pts[:, 0])
    K, R, _ = G.camera_matrices(cam, w, h)
    d = (K @ (R @ np.asarray(direction, float)))[:2]
    return np.full(len(pts), math.atan2(d[1], d[0]))


def _angdiff(a, b):
    d = np.abs(a - b) % math.pi
    return np.degrees(np.minimum(d, math.pi - d))


def check_building_perspective(case, ctx):
    tol = {"angle_deg": ANGLE_TOL_DEG, "aligned_fraction_min": ORIENT_FRACTION_MIN, "family_share_min": FAMILY_SHARE_MIN}
    spec, cam, w, h = _spec_frame(case)
    plate = _get(spec, "plate")
    approved = _get(plate, "approved_sha256")
    building = _get(plate, "building")
    path = ctx.path("plate")
    actual = sha256_file(path)
    if actual != approved:
        return _res("fail", {"plate_sha256": actual, "approved_sha256": approved}, tol, "plate is not the approved plate")
    pts3 = {k: np.array(v, float) for k, v in _get(building, "points").items()}
    allpx = G.project(cam, list(pts3.values()), w, h)
    if not (np.all(allpx[:, 0] >= -FRAME_EXPANSION * w) and np.all(allpx[:, 0] <= (1 + FRAME_EXPANSION) * w)
            and np.all(allpx[:, 1] >= -FRAME_EXPANSION * h) and np.all(allpx[:, 1] <= (1 + FRAME_EXPANSION) * h)):
        raise Missing("spec.plate.building points outside the expanded frame")
    quads = C.facade_quads(_get(building, "kind"), pts3)
    lum = ctx.array("plate", "L").astype(float)
    if lum.shape != (h, w):
        raise Fail("plate is not the native size")
    out, bad = {}, []
    for name in ("facade", "side"):
        if name not in quads:
            continue
        q = np.array(quads[name], float)
        px = G.project(cam, q, w, h)
        c = px.mean(axis=0)
        inner = c + (px - c) * FACADE_INSET
        x0, y0 = np.maximum(np.floor(inner.min(axis=0)).astype(int) - 2, 0)
        x1, y1 = np.minimum(np.ceil(inner.max(axis=0)).astype(int) + 2, [w, h])
        crop = lum[y0:y1, x0:x1]
        pad = np.pad(crop, 1, mode="edge")
        sm = sum(pad[i:i + crop.shape[0], j:j + crop.shape[1]] for i in range(3) for j in range(3)) / 9
        gy, gx = np.gradient(sm)
        mag = np.hypot(gx, gy)
        region = _raster(inner, crop.shape, (x0, y0))
        sel = region & (mag >= max(EDGE_MAG_FRACTION * mag[region].max() if region.any() else 0, 1.0))
        if not sel.sum() >= EDGE_MIN_PIXELS:
            out[name] = {"edge_pixels": int(sel.sum())}
            bad.append(f"{name}: too few measurable edges")
            continue
        ys, xs = np.nonzero(sel)
        p = np.stack([xs + x0 + 0.5, ys + y0 + 0.5], axis=1)
        theta = np.arctan2(gy[sel], gx[sel]) + math.pi / 2
        wgt = mag[sel]
        horiz = q[1] - q[0]
        dh = _angdiff(theta, _vp_angles(cam, horiz / np.linalg.norm(horiz), p, w, h))
        dv = _angdiff(theta, _vp_angles(cam, [0.0, 0.0, 1.0], p, w, h))
        mh, mv = dh <= ANGLE_TOL_DEG, dv <= ANGLE_TOL_DEG
        tot = wgt.sum()
        sh, sv, al = wgt[mh].sum() / tot, wgt[mv].sum() / tot, wgt[mh | mv].sum() / tot
        out[name] = {"aligned_fraction": al, "horizontal_share": sh, "vertical_share": sv, "edge_pixels": int(sel.sum())}
        if not (al >= ORIENT_FRACTION_MIN and min(sh, sv) >= FAMILY_SHARE_MIN):
            bad.append(f"{name}: edge orientations do not match the spec vanishing points")
    if not out:
        raise Missing("spec.plate.building facade quads")
    return _res("fail" if bad else "pass", {"plate_sha256": actual, "quads": out}, tol,
                "approved plate; facade edges converge on the spec vanishing points" if not bad else "; ".join(bad))


def check_lighting_shadow(case, ctx):
    tol = {"shadow_min_px": SHADOW_MIN_PX, "direction_deg": SHADOW_DIR_TOL_DEG, "length_ratio": SHADOW_LEN_RATIO,
           "under_vehicle_min": SHADOW_UNDER_MIN, "luminance_rel": LUM_REL_TOL}
    spec, cam, w, h = _spec_frame(case)
    light = _get(spec, "lighting")
    az_d, el_d = _get(light, "sun_azimuth_deg"), _get(light, "sun_elevation_deg")
    ref_ratio = _get(light, "vehicle_to_plate_luminance_ratio")
    if not (ref_ratio > 0 and 0 <= az_d < 360 and 0 < el_d <= 90):
        raise Missing("spec.lighting reference out of range")
    az, el = math.radians(az_d), math.radians(el_d)
    veh_h = _get(spec, "vehicle", "height_m")
    wheels, _ = _wheel_geometry(spec, cam, w, h)
    veh = _layer_arrays(ctx, "vehicle_layer", w, h)
    sh = _layer_arrays(ctx, "shadow_layer", w, h)
    bad = []
    alpha = sh[..., 3].astype(float)
    cnt = int((alpha >= ALPHA_OPAQUE // 2).sum())
    measured = {"shadow_pixels": cnt}
    if not cnt >= SHADOW_MIN_PX:
        return _res("fail", measured, tol, "shadow layer is empty or negligible")
    ys, xs = np.nonzero(alpha)
    wt = alpha[ys, xs]
    sc = np.array([(xs * wt).sum() / wt.sum() + 0.5, (ys * wt).sum() / wt.sum() + 0.5])
    vy, vx = np.nonzero(veh[..., 3] >= ALPHA_OPAQUE)
    if vx.size == 0:
        return _res("fail", measured, tol, "vehicle layer is empty")
    vb = np.array([vx.min(), vy.min(), vx.max() + 1, vy.max() + 1], float)
    span = vb[2] - vb[0]
    inx = (xs >= vb[0] - 0.25 * span) & (xs <= vb[2] + 0.25 * span)
    under = float(wt[inx].sum() / wt.sum())
    low_half = bool(sc[1] > (vb[1] + vb[3]) / 2)
    measured.update({"shadow_centroid_px": sc, "under_vehicle_fraction": under, "centroid_in_lower_half": low_half})
    if not (under >= SHADOW_UNDER_MIN and low_half):
        bad.append("shadow is not under the vehicle")
    c0w = np.mean([g["contact_world"] for g in wheels.values()], axis=0)
    c0 = G.project(cam, [c0w], w, h)[0]
    s = -np.array([math.cos(az), math.sin(az), 0.0])
    half_len = veh_h / math.tan(el) / 2
    e = G.project(cam, [c0w + s * half_len], w, h)[0] - c0
    got = sc - c0
    if np.linalg.norm(got) < 1e-6 or np.linalg.norm(e) < 1e-6:
        cosang = 1.0
    else:
        cosang = float(got @ e / (np.linalg.norm(got) * np.linalg.norm(e)))
    if not math.isfinite(cosang):
        return _res("fail", measured, tol, "shadow offset not measurable")
    ang = math.degrees(math.acos(max(-1.0, min(1.0, cosang))))
    ratio = float(np.linalg.norm(got) / max(np.linalg.norm(e), 1e-6))
    measured.update({"offset_angle_error_deg": ang, "offset_length_ratio": ratio, "expected_offset_px": e, "measured_offset_px": got})
    if not ang <= SHADOW_DIR_TOL_DEG:
        bad.append("shadow offset direction contradicts the sun azimuth")
    elif not SHADOW_LEN_RATIO[0] <= ratio <= SHADOW_LEN_RATIO[1]:
        bad.append("shadow length contradicts the sun elevation")
    body = _body_mask(ctx, veh, w, h)
    plate = ctx.array("plate", "RGB")
    if plate.shape[:2] != (h, w):
        raise Fail("plate is not the native size")
    bx0, by0, bx1, by1 = (int(v) for v in vb)
    luma = lambda a: 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]
    if not body.sum() >= PAINT_MIN_PIXELS:
        bad.append("vehicle layer has no measurable body region")
    else:
        with np.errstate(all="ignore"):
            lr = float(luma(veh[..., :3].astype(float))[body].mean() / luma(plate[by0:by1, bx0:bx1].astype(float)).mean())
        measured["luminance_ratio"] = lr
        measured["reference_luminance_ratio"] = ref_ratio
        if not abs(lr / ref_ratio - 1) <= LUM_REL_TOL:
            bad.append("vehicle to plate luminance ratio outside tolerance")
    return _res("fail" if bad else "pass", measured, tol, "shadow and luminance consistent with the lighting reference" if not bad else "; ".join(bad))


def check_dimensions_decode(case, ctx):
    tol = {"native": None, "modes": EXPECTED_MODES}
    spec, w, h = _native(case)
    tol["native"] = [w, h]
    out, bad = {}, []
    extras = tuple(r for r in OPTIONAL_ROLES if r in (case.get("files") or {}))
    for role in LAYER_ROLES + extras:
        ctx.path(role)
        try:
            img = ctx.image(role)
        except Fail as e:
            out[role] = {"decoded": False}
            bad.append(str(e))
            continue
        out[role] = {"decoded": True, "size": [img.width, img.height], "mode": img.mode}
        if role in EXPECTED_MODES:
            if (img.width, img.height) != (w, h):
                bad.append(f"{role} is {img.width}x{img.height}, not {w}x{h}")
            if img.mode != EXPECTED_MODES[role]:
                bad.append(f"{role} mode {img.mode}, expected {EXPECTED_MODES[role]}")
    return _res("fail" if bad else "pass", out, tol, "all files fully decode at native size and expected modes" if not bad else "; ".join(bad))


def check_composite_consistency(case, ctx):
    tol = {"mean_abs_diff_max": COMPOSITE_MAD_MAX, "p99_abs_diff_max": COMPOSITE_P99_MAX, "pixel_tol": COMPOSITE_PX_TOL, "pixels_over_tolerance_max": COMPOSITE_BAD_PX_MAX}
    spec, w, h = _native(case)
    plate, shadow, vehicle = (ctx.array(r, "RGBA") for r in ("plate", "shadow_layer", "vehicle_layer"))
    comp = ctx.array("composite", "RGB")
    for name, a in (("plate", plate), ("shadow_layer", shadow), ("vehicle_layer", vehicle), ("composite", comp)):
        if a.shape[:2] != (h, w):
            raise Fail(f"{name} is {a.shape[1]}x{a.shape[0]}, not the native {w}x{h}")
    stack = Image.alpha_composite(Image.alpha_composite(Image.fromarray(plate, "RGBA"), Image.fromarray(shadow, "RGBA")), Image.fromarray(vehicle, "RGBA"))
    diff = np.abs(np.asarray(stack.convert("RGB"), np.int16) - comp.astype(np.int16)).max(axis=2)
    mad, p99 = float(diff.mean()), float(np.percentile(diff, 99))
    bad_px = int((diff > COMPOSITE_PX_TOL).sum())
    ys, xs = np.nonzero(vehicle[..., 3] >= ALPHA_OPAQUE)
    if xs.size:
        loc = diff[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    else:
        loc = diff
    lmad, lp99 = float(loc.mean()), float(np.percentile(loc, 99))
    ok = (mad <= COMPOSITE_MAD_MAX and p99 <= COMPOSITE_P99_MAX and lmad <= COMPOSITE_MAD_MAX and lp99 <= COMPOSITE_P99_MAX
          and bad_px <= COMPOSITE_BAD_PX_MAX)
    return _res("pass" if ok else "fail", {"mean_abs_diff": mad, "p99_abs_diff": p99, "vehicle_bbox_mean_abs_diff": lmad,
                                           "vehicle_bbox_p99_abs_diff": lp99, "pixels_over_tolerance": bad_px}, tol,
                "composite equals plate, shadow and vehicle layers recomposited" if ok else "composite does not match its plate, shadow and vehicle layers")


def check_duplicate_historical(case, ctx):
    tol = {"hamming_max": PHASH_HAMMING_MAX}
    hist = case.get("historical_phashes")
    if not hist:
        return _res("hold", None, tol, "no historical perceptual hashes supplied")
    prior = list(case.get("prior_output_phashes") or [])
    allh = list(hist) + prior
    if not all(isinstance(x, str) and HEX64.fullmatch(x) for x in allh):
        return _res("hold", None, tol, "historical hash list malformed")
    hs = case.get("historical_sha256")
    if hs is not None and (not isinstance(hs, list) or not all(isinstance(x, str) and SHA.fullmatch(x) for x in hs)):
        return _res("hold", None, tol, "historical_sha256 must be a list of lowercase sha256 strings")
    comp_path = ctx.path("composite")
    digest = sha256_file(comp_path)
    if digest in set(hs or []):
        return _res("fail", {"composite_sha256": digest}, tol, "composite is byte-identical to historical artwork")
    ph = phash(ctx.image("composite"))
    dist = min(hamming(ph, x) for x in allh)
    ok = dist > PHASH_HAMMING_MAX
    return _res("pass" if ok else "fail", {"phash": ph, "min_hamming": dist, "compared": len(allh)}, tol,
                "composite is distinct from every historical and prior output" if ok else "composite is a near-duplicate of historical or prior artwork")


def check_storage_lineage(case, ctx):
    tol = {"roles": sorted(ASSET_ROLES), "digest": "sha256 equality"}
    digests = _get(case, "asset_digests")
    lineage = _get(case, "lineage")
    approved = _get(case, "spec", "plate", "approved_sha256")
    missing = sorted(r for r in ASSET_ROLES if not isinstance(digests.get(r), str) or not SHA.fullmatch(digests[r]))
    if missing:
        raise Missing("asset_digests: " + ", ".join(missing))
    lp, lv = _get(lineage, "plate_sha256"), _get(lineage, "vehicle_layer_sha256")
    ls = _get(lineage, "source_sha256")
    spec, nw, nh = _native(case)
    actual, bad = {}, []
    src = ctx.image("source")
    if not (src.width >= nw and src.height >= nh):
        bad.append("source is smaller than the native size")
    if ls != digests["source"]:
        bad.append("lineage source differs from the asset digest")
    if len({digests[r] for r in ASSET_ROLES}) != len(ASSET_ROLES):
        bad.append("asset role digests are not distinct")
    roles = sorted(ASSET_ROLES) + [r for r in OPTIONAL_ROLES if r in (case.get("files") or {})]
    for role in roles:
        if role in OPTIONAL_ROLES and (not isinstance(digests.get(role), str) or not SHA.fullmatch(digests[role])):
            raise Missing("asset_digests." + role)
        actual[role] = sha256_file(ctx.path(role))
        if actual[role] != digests[role]:
            bad.append(f"{role} bytes do not match the recorded digest")
    if lp != approved:
        bad.append("lineage plate is not the approved plate")
    if lp != digests["plate"]:
        bad.append("lineage plate differs from the asset digest")
    if lv != digests["vehicle_layer"]:
        bad.append("lineage vehicle layer differs from the asset digest")
    return _res("fail" if bad else "pass", {"file_sha256": actual, "lineage": {"plate_sha256": lp, "vehicle_layer_sha256": lv, "source_sha256": ls}}, tol,
                "digests match file bytes and lineage" if not bad else "; ".join(bad))


CHECKS = (
    ("identity", check_identity),
    ("paint", check_paint),
    ("camera_scale_placement", check_camera_placement),
    ("steering_ground_plane", check_steering_ground),
    ("building_perspective", check_building_perspective),
    ("mask_binding", check_mask_binding),
    ("lighting_shadow", check_lighting_shadow),
    ("composite_consistency", check_composite_consistency),
    ("native_dimensions_decode", check_dimensions_decode),
    ("duplicate_historical", check_duplicate_historical),
    ("storage_lineage", check_storage_lineage),
)


def _all_finite(v):
    if isinstance(v, dict):
        return all(_all_finite(x) for x in v.values())
    if isinstance(v, (list, tuple)):
        return all(_all_finite(x) for x in v)
    if isinstance(v, float):
        return math.isfinite(v)
    return True


def _run_one(fn, case, ctx):
    try:
        res = fn(case, ctx)
    except Missing as e:
        res = _res("hold", None, None, "input or reference missing: " + str(e))
    except Fail as e:
        res = _res("fail", None, None, str(e))
    except Exception as e:
        res = _res("hold", None, None, f"evidence unusable: {type(e).__name__}: {e}")
    res["measured"] = _r(res["measured"])
    if res["status"] == "pass" and not _all_finite(res["measured"]):
        res = _res("hold", res["measured"], res["tolerance"], "measured value is not finite")
    if res["status"] not in ("pass", "fail", "hold"):
        res["status"] = "hold"
    return res


def run_check(case, name):
    return _run_one(dict(CHECKS)[name], case, Context(case))


def run_qc(case):
    ctx = Context(case)
    checks = {name: _run_one(fn, case, ctx) for name, fn in CHECKS}
    failing = [n for n, c in checks.items() if c["status"] == "fail"]
    holding = [n for n, c in checks.items() if c["status"] not in ("pass", "fail")]
    overall = "pass" if all(c["status"] == "pass" for c in checks.values()) else "hold" if holding else "fail"
    return {"overall": overall, "checks": checks, "failing_checks": failing, "holding_checks": holding}

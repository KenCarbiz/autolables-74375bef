"""Automated quality control for MarketPASS vehicle artwork; offline, no provider.

run_qc(case) returns {"overall", "checks", "failing_checks", "holding_checks", "tolerance_profile"}; overall is
pass only when every check passes, fail when any check fails, and hold otherwise.
Each check reports {status: pass|fail|hold, measured, tolerance, reason}; a
check holds when its input or reference is missing or malformed. Missing or
malformed evidence never passes.

case keys:
  expected_identity, registered_identity   exact OEM identity (EXACT_IDENTITY keys)
  spec                                     approved composition spec:
    native_width, native_height, camera (geometry.py camera dict),
    vehicle {wheelbase_m, track_m, tyre_radius_m, rim_ratio in (0.4, 0.9), height_m}, steering_deg,
    paint_region {path, sha256}: the approved reference body-panel mask recorded when the
    composition was certified (mode L, native size, >=128 is body panel; glass and trim are
    outside it). It comes from the spec, never from the output being checked,
    contact_points_world {front_driver, front_passenger, rear_driver, rear_passenger},
    bbox_world [[x0,y0,z0],[x1,y1,z1]],
    visible_wheels (optional subset of the four wheels that are not occluded by the
    body or another wheel in the approved view; default all four),
    plate {approved_sha256, building {kind, points}},
    lighting {sun_azimuth_deg, sun_elevation_deg, vehicle_to_plate_luminance_ratio}
  files                                    paths: source, plate, vehicle_layer, shadow_layer, composite
  asset_digests                            ASSET_ROLES -> sha256
  lineage                                  {plate_sha256, vehicle_layer_sha256, source_sha256}
  paint_reference                          {patch_lab: >=2 [L,a,b], evidence_sha256, evidence_path} or None;
                                           the evidence file must hash to evidence_sha256 and its JSON
                                           "patch_lab" must equal patch_lab exactly
  historical_phashes                       16-hex perceptual hashes (optional prior_output_phashes,
                                           historical_sha256 exact digests)

Tyres are located from geometry only: per visible wheel the tyre region is the projected
ellipse minus the inner rim ellipse (spec.vehicle.rim_ratio). No tyre or body mask is accepted
from the output.

The source file is bound only by digest, size and lineage. Its derivation into the vehicle layer
is certified by the background-removal step, outside this QC.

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

PROFILE_PATH = HERE / "image-qc-tolerances-v1.json"
# Canonical SHA-256 of the tolerance profile. Changing a tolerance means a new profile version
# reviewed through qc_tolerance_tuning.propose and a deliberate edit of this constant.
PINNED_PROFILE_SHA256 = "2602f6f59902391b9b13eaa137aca9053f70e80e9ea608b7f71418b21d8baed4"
PROFILE_HOLD_REASON = "tolerance-profile-not-pinned"
# Initial proposals, untuned; tightening only until certified renders. Values live in the profile.


def canonical_profile_sha256(profile):
    return hashlib.sha256(json.dumps(profile, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("utf-8")).hexdigest()


def _load_tolerances(path=PROFILE_PATH):
    try:
        profile = json.loads(Path(path).read_text(encoding="utf-8"))
        digest = canonical_profile_sha256(profile)
        if digest != PINNED_PROFILE_SHA256:
            return {"ok": False, "version": profile.get("version") if isinstance(profile, dict) else None, "sha256": digest, "values": {}}
        values = {t["name"]: t["value"] for t in profile["tolerances"]}
        values.update({t["name"]: t["value"] for t in profile["fixed_parameters"]})
        return {"ok": True, "version": profile["version"], "sha256": digest, "values": values}
    except Exception:
        return {"ok": False, "version": None, "sha256": None, "values": {}}


_PROFILE = _load_tolerances()
_V = _PROFILE["values"]


def _tol(name):
    return _V.get(name)


def _tol_report():
    return {"version": _PROFILE["version"], "sha256": _PROFILE["sha256"]}


PAINT_DE_MAX = _tol("PAINT_DE_MAX")
PAINT_REF_SPREAD_MAX = _tol("PAINT_REF_SPREAD_MAX")
PAINT_MIN_PIXELS = _tol("PAINT_MIN_PIXELS")
PAINT_MIN_PATCHES = _tol("PAINT_MIN_PATCHES")
PAINT_BLACK_L = _tol("PAINT_BLACK_L")
PAINT_BLACK_DL_MAX = _tol("PAINT_BLACK_DL_MAX")
COMPOSITE_MAX_ABS = _tol("COMPOSITE_MAX_ABS")
REGION_TRANSPARENT_MAX = _tol("REGION_TRANSPARENT_MAX")
PAINT_OUTLIER_LAB = _tol("PAINT_OUTLIER_LAB")
# Far outliers split by kind. A specular highlight is lighter than the reference
# and washed out toward white: near-neutral, or at most half the reference chroma
# in the same hue. Any other far outlier (a lighter same-hue shade, a different
# hue, more saturated or darker) is a paint defect and allowed only as noise. A
# washed-out lighter panel (white or pale grey on a coloured body) is
# indistinguishable from a highlight here and is bounded only by
# PAINT_HIGHLIGHT_FRAC and the mean deltaE.
PAINT_HIGHLIGHT_FRAC = _tol("PAINT_HIGHLIGHT_FRAC")
PAINT_DEFECT_FRAC = _tol("PAINT_DEFECT_FRAC")
PAINT_HIGHLIGHT_CHROMA_RATIO = _tol("PAINT_HIGHLIGHT_CHROMA_RATIO")
PAINT_HIGHLIGHT_NEUTRAL_C = _tol("PAINT_HIGHLIGHT_NEUTRAL_C")
PAINT_HIGHLIGHT_HUE_DEG = _tol("PAINT_HIGHLIGHT_HUE_DEG")
TYRE_OPAQUE_MIN = _tol("TYRE_OPAQUE_MIN")
TYRE_L_P25_CAP = _tol("TYRE_L_P25_CAP")
TYRE_RIM_CONTRAST_MIN = _tol("TYRE_RIM_CONTRAST_MIN")
RIM_RATIO_RANGE = (_tol("RIM_RATIO_MIN"), _tol("RIM_RATIO_MAX"))
STEER_WINDOW_MARGIN_PX = _tol("STEER_WINDOW_MARGIN_PX")
RIM_BAND_RATIO = _tol("RIM_BAND_RATIO")
CONTACT_BAND_PX = _tol("CONTACT_BAND_PX")
PAINT_PATCH_DISTINCT_MIN = _tol("PAINT_PATCH_DISTINCT_MIN")
FRAME_EXPANSION = _tol("FRAME_EXPANSION")
STRING_LEAVES = {"approved_sha256", "kind", "path", "sha256"}
MASK_THRESHOLD = _tol("MASK_THRESHOLD")
ALPHA_OPAQUE = _tol("ALPHA_OPAQUE")
ALPHA_BODY = _tol("ALPHA_BODY")
WHEEL_WINDOW_MARGIN_PX = _tol("WHEEL_WINDOW_MARGIN_PX")
BBOX_TOL_PX = _tol("BBOX_TOL_PX")
SCALE_TOL = _tol("SCALE_TOL")
CONTACT_Y_TOL_PX = _tol("CONTACT_Y_TOL_PX")
CONTACT_X_TOL_PX = _tol("CONTACT_X_TOL_PX")
STEER_TOL_DEG = _tol("STEER_TOL_DEG")
STEER_GRID_DEG = (_tol("STEER_GRID_LO_DEG"), _tol("STEER_GRID_HI_DEG"), _tol("STEER_GRID_STEP_DEG"))
STEER_COARSE_DEG = _tol("STEER_COARSE_DEG")
STEER_IOU_MIN = _tol("STEER_IOU_MIN")
GROUND_PX_TOL = _tol("GROUND_PX_TOL")
GROUND_M_TOL = _tol("GROUND_M_TOL")
ANGLE_TOL_DEG = _tol("ANGLE_TOL_DEG")
ORIENT_FRACTION_MIN = _tol("ORIENT_FRACTION_MIN")
FAMILY_SHARE_MIN = _tol("FAMILY_SHARE_MIN")
EDGE_MAG_FRACTION = _tol("EDGE_MAG_FRACTION")
EDGE_MIN_PIXELS = _tol("EDGE_MIN_PIXELS")
FACADE_INSET = _tol("FACADE_INSET")
SHADOW_MIN_PX = _tol("SHADOW_MIN_PX")
SHADOW_DIR_TOL_DEG = _tol("SHADOW_DIR_TOL_DEG")
SHADOW_LEN_RATIO = (_tol("SHADOW_LEN_RATIO_MIN"), _tol("SHADOW_LEN_RATIO_MAX"))
SHADOW_UNDER_MIN = _tol("SHADOW_UNDER_MIN")
LUM_REL_TOL = _tol("LUM_REL_TOL")
PHASH_HAMMING_MAX = _tol("PHASH_HAMMING_MAX")
MAX_PIXELS = _tol("MAX_PIXELS")
MAX_BYTES = _tol("MAX_BYTES")
EXPECTED_MODES = {"composite": "RGB", "plate": "RGB", "vehicle_layer": "RGBA", "shadow_layer": "RGBA"}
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


def _paint_region(case, ctx, w, h):
    if hasattr(ctx, "_region"):
        return ctx._region
    ref = _get(case, "spec", "paint_region")
    path, sha = _get(ref, "path"), _get(ref, "sha256")
    if not isinstance(path, str) or not isinstance(sha, str) or not SHA.fullmatch(sha) or not Path(path).is_file():
        raise Missing("spec.paint_region")
    if sha256_file(path) != sha:
        raise Fail("paint region reference does not match its approved sha256")
    try:
        with Image.open(path) as im:
            im.load()
            mode, arr = im.mode, np.asarray(im)
    except Exception as e:
        raise Fail(f"paint region reference does not decode ({type(e).__name__})")
    if mode != "L" or arr.shape != (h, w):
        raise Fail("paint region reference must be a native-size mode L image")
    ctx._region = arr >= MASK_THRESHOLD
    return ctx._region


def _body_mask(case, ctx, rgba, w, h):
    return _paint_region(case, ctx, w, h) & (rgba[..., 3] >= ALPHA_BODY)


def _rim_ratio(spec):
    rr = _get(spec, "vehicle", "rim_ratio")
    if not (RIM_RATIO_RANGE[0] < rr < RIM_RATIO_RANGE[1]):
        raise Missing("spec.vehicle.rim_ratio")
    return rr


def _luma(a):
    a = a.astype(float)
    return 0.2126 * a[..., 0] + 0.7152 * a[..., 1] + 0.0722 * a[..., 2]


def _wheel_masks(cam, g, r, rim, win, angle, w, h, dy=0.0):
    x0, y0, x1, y1 = win
    shape = (y1 - y0, x1 - x0)
    def ell(rad):
        return _raster(C.wheel_ellipse(cam, g["centre"], rad, angle, w, h), shape, (x0, y0 - dy))
    return ell(r), ell(r * rim), ell(min(r, r * rim * RIM_BAND_RATIO))


def _bind_masks(case, ctx):
    if hasattr(ctx, "_bound"):
        return ctx._bound
    spec, cam, w, h = _spec_frame(case)
    wheels, r = _wheel_geometry(spec, cam, w, h)
    rim = _rim_ratio(spec)
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    region = _paint_region(case, ctx, w, h)
    measured, bad = {}, []
    # Same cutoff as the paint and luminance measurement: a translucent pixel is
    # neither measured as paint nor allowed to hide inside the body region.
    transparent = float((rgba[..., 3][region] < ALPHA_BODY).mean()) if region.any() else 1.0
    measured["region_transparent_fraction"] = transparent
    if not (region.any() and transparent <= REGION_TRANSPARENT_MAX):
        bad.append("vehicle layer is transparent inside the approved body region")
    for n in _visible(spec):
        win = _window(wheels[n]["poly"], w, h)
        outer, inner, _ = _wheel_masks(cam, wheels[n], r, rim, win, wheels[n]["angle"], w, h)
        x0, y0, x1, y1 = win
        ring = outer & ~inner
        a = rgba[y0:y1, x0:x1]
        opaque = float((a[..., 3][ring] >= ALPHA_OPAQUE).mean()) if ring.any() else 0.0
        sel = ring & (a[..., 3] >= ALPHA_OPAQUE)
        p25 = float(np.percentile(srgb_to_lab(a[..., :3][sel])[:, 0], 25)) if sel.any() else float("nan")
        measured[n] = {"annulus_opaque": opaque, "annulus_L_p25": p25}
        if not opaque >= TYRE_OPAQUE_MIN:
            bad.append(f"{n}: tyre annulus is not present in the vehicle layer")
        if not p25 <= TYRE_L_P25_CAP:
            bad.append(f"{n}: tyre annulus is not tyre-dark")
    ctx._bound = (measured, bad)
    return ctx._bound


def check_region_binding(case, ctx):
    tol = {"region_transparent_max": REGION_TRANSPARENT_MAX, "annulus_opaque_min": TYRE_OPAQUE_MIN, "annulus_L_p25_cap": TYRE_L_P25_CAP}
    measured, bad = _bind_masks(case, ctx)
    return _res("fail" if bad else "pass", measured, tol, "body region and tyre annuli agree with the approved geometry" if not bad else "; ".join(bad))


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
    tol = {"deltaE2000_max": PAINT_DE_MAX, "outlier_lab_distance": PAINT_OUTLIER_LAB, "highlight_fraction_max": PAINT_HIGHLIGHT_FRAC, "defect_fraction_max": PAINT_DEFECT_FRAC, "reference_spread_max": PAINT_REF_SPREAD_MAX, "min_patches": PAINT_MIN_PATCHES,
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
    mask = _body_mask(case, ctx, rgba, w, h)
    n = int(mask.sum())
    if not n >= PAINT_MIN_PIXELS:
        return _res("fail", {"body_pixels": n}, tol, "vehicle layer has no measurable body-panel region")
    px = rgba[..., :3][mask]
    px = px[:: max(1, n // 200000)]
    pl = srgb_to_lab(px)
    lab = pl.mean(axis=0)
    ref_lab = patches.mean(axis=0)
    de = ciede2000(ref_lab, lab)
    dl = abs(float(lab[0] - ref_lab[0]))
    far = np.linalg.norm(pl - ref_lab, axis=1) > PAINT_OUTLIER_LAB
    chroma = np.hypot(pl[:, 1], pl[:, 2])
    ref_c = float(np.hypot(ref_lab[1], ref_lab[2]))
    hue_gap = np.degrees(np.abs((np.arctan2(pl[:, 2], pl[:, 1]) - math.atan2(ref_lab[2], ref_lab[1]) + math.pi) % (2 * math.pi) - math.pi))
    highlight = (pl[:, 0] > ref_lab[0]) & ((chroma < PAINT_HIGHLIGHT_NEUTRAL_C) |
                                          ((chroma <= PAINT_HIGHLIGHT_CHROMA_RATIO * ref_c) & (hue_gap <= PAINT_HIGHLIGHT_HUE_DEG)))
    hi_frac = float((far & highlight).mean())
    defect_frac = float((far & ~highlight).mean())
    ok = (de <= PAINT_DE_MAX and (not ref_lab[0] < PAINT_BLACK_L or dl <= PAINT_BLACK_DL_MAX)
          and hi_frac <= PAINT_HIGHLIGHT_FRAC and defect_frac <= PAINT_DEFECT_FRAC)
    return _res("pass" if ok else "fail", {"deltaE2000": de, "dL": dl, "highlight_fraction": hi_frac, "defect_fraction": defect_frac, "body_lab": lab, "reference_lab": ref_lab, "body_pixels": n}, tol,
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
    """Steering from the observed tyre structure, with no supplied mask.

    The lowest dark pixel near the spec contact gives a vertical offset (floating or sunk), which
    is applied to the model before fitting so it is reported separately. For each candidate steer
    angle the model rim ellipse (spec.vehicle.rim_ratio of the tyre) is compared with the observed
    rim: pixels lighter than the midpoint of the rim-disc and tyre-band mean luma, inside the
    candidate outer ellipse. The best angle is the minimum XOR count. The lighter rim inside the
    darker tyre is visible whatever the body paint, and a sidewall gradient does not matter
    because the threshold sits between rim and band means. The best angle must match the spec angle. The rim-disc to annulus-band luma contrast must reach TYRE_RIM_CONTRAST_MIN, and
    the observed tyre (pixels in the fitted outer ellipse darker than the midpoint of rim and
    band means) must reach STEER_IOU_MIN against the fitted annulus.
    """
    tol = {"steering_deg": STEER_TOL_DEG, "tyre_iou_min": STEER_IOU_MIN, "ground_px": GROUND_PX_TOL, "ground_m": GROUND_M_TOL,
           "rim_contrast_min": TYRE_RIM_CONTRAST_MIN}
    spec, cam, w, h = _spec_frame(case)
    wheels, r = _wheel_geometry(spec, cam, w, h)
    rim = _rim_ratio(spec)
    rgba = _layer_arrays(ctx, "vehicle_layer", w, h)
    _, bound_bad = _bind_masks(case, ctx)
    if bound_bad:
        return _res("fail", None, tol, "; ".join(bound_bad))
    lo, hi, step = STEER_GRID_DEG
    out, bad, unmeasurable = {}, [], []
    for n in _visible(spec):
        g = wheels[n]
        win = _window(g["poly"], w, h, STEER_WINDOW_MARGIN_PX)
        x0, y0, x1, y1 = win
        crop = rgba[y0:y1, x0:x1]
        luma = _luma(crop[..., :3])
        opq = crop[..., 3] >= ALPHA_OPAQUE

        def parts(angle, dy):
            outer, inner, band = _wheel_masks(cam, g, r, rim, win, angle, w, h, dy)
            return outer, inner, band & ~inner & opq, inner & opq

        def fit(a, dy):
            outer, inner, _ = _wheel_masks(cam, g, r, rim, win, float(a), w, h, dy)
            return -float(np.logical_xor(bright & outer, inner).sum()), float(a)

        _, _, band0, disc0 = parts(g["angle"], 0.0)
        if not (band0.sum() > 50 and disc0.sum() > 50):
            out[n] = {"contrast": None}
            bad.append(f"{n}: no tyre-to-rim structure")
            continue
        mid0 = (luma[band0].mean() + luma[disc0].mean()) / 2
        dark0 = opq & (luma < mid0)
        cxm = int(g["contact_px"][0] - x0)
        cols = dark0[:, max(0, cxm - CONTACT_BAND_PX):cxm + CONTACT_BAND_PX]
        rows = np.nonzero(cols.any(axis=1))[0]
        if rows.size == 0:
            out[n] = {"contrast": None}
            bad.append(f"{n}: no tyre pixels found")
            continue
        cy = rows.max() + y0 + 1.0
        dy = cy - g["contact_px"][1]
        _, _, band1, disc1 = parts(g["angle"], dy)
        mid1 = (luma[band1].mean() + luma[disc1].mean()) / 2 if band1.sum() > 50 and disc1.sum() > 50 else mid0
        bright = opq & (luma > mid1)
        coarse = max(fit(a, dy) for a in np.arange(lo, hi + 1e-9, STEER_COARSE_DEG))
        k = int(STEER_COARSE_DEG / step)
        score, est = max([coarse] + [fit(coarse[1] + j * step, dy) for j in range(-k, k + 1)])
        outer, inner, band, disc = parts(est, dy)
        contrast = float(luma[disc].mean() - luma[band].mean()) if band.sum() > 50 and disc.sum() > 50 else -1e9
        if not contrast >= TYRE_RIM_CONTRAST_MIN:
            # Dark alloys on black rubber leave no measurable rim: steering cannot
            # be verified automatically, so this wheel holds for manual review.
            out[n] = {"contrast": contrast}
            unmeasurable.append(f"{n}: no measurable tyre-to-rim contrast (dark rim); manual steering review")
            continue
        mid = (luma[disc].mean() + luma[band].mean()) / 2
        dark = outer & opq & (luma < mid)
        ringm = outer & ~inner
        iou = float((dark & ringm).sum() / max(1, (dark | ringm).sum()))
        yb = int(rows.max())
        sub = np.nonzero(dark0[yb - 1:yb + 1, max(0, cxm - CONTACT_BAND_PX):cxm + CONTACT_BAND_PX])
        cx = sub[1].mean() + max(0, cxm - CONTACT_BAND_PX) + x0 + 0.5
        hit = G.ground_hit(cam, (cx, cy), w, h)
        dm = float(np.linalg.norm(hit[:2] - g["contact_world"][:2])) if hit is not None else float("inf")
        state = "grounded" if abs(dy) <= GROUND_PX_TOL else "floating" if dy < 0 else "sunk"
        out[n] = {"angle_deg": est, "expected_angle_deg": g["angle"], "tyre_iou": iou, "contrast": contrast, "rim_xor_px": -score, "contact_dy_px": dy, "ground_error_m": dm, "ground_state": state}
        if not abs(est - g["angle"]) <= STEER_TOL_DEG:
            bad.append(f"{n}: steering {est:.1f} deg vs {g['angle']:.1f} deg")
        if not iou >= STEER_IOU_MIN:
            bad.append(f"{n}: tyre outline mismatch")
        if not (state == "grounded" and dm <= GROUND_M_TOL):
            bad.append(f"{n}: {state if state != 'grounded' else 'off the ground plane'}")
    if bad:
        return _res("fail", out, tol, "; ".join(bad + unmeasurable))
    if unmeasurable:
        return _res("hold", out, tol, "; ".join(unmeasurable))
    return _res("pass", out, tol, "wheel geometry matches the spec steering and all contacts sit on the ground plane")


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
    body = _body_mask(case, ctx, veh, w, h)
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
    for role in LAYER_ROLES:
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
    tol = {"max_abs_diff_per_channel": COMPOSITE_MAX_ABS}
    spec, w, h = _native(case)
    plate, shadow, vehicle = (ctx.array(r, "RGBA") for r in ("plate", "shadow_layer", "vehicle_layer"))
    comp = ctx.array("composite", "RGB")
    for name, a in (("plate", plate), ("shadow_layer", shadow), ("vehicle_layer", vehicle), ("composite", comp)):
        if a.shape[:2] != (h, w):
            raise Fail(f"{name} is {a.shape[1]}x{a.shape[0]}, not the native {w}x{h}")
    stack = Image.alpha_composite(Image.alpha_composite(Image.fromarray(plate, "RGBA"), Image.fromarray(shadow, "RGBA")), Image.fromarray(vehicle, "RGBA"))
    diff = np.abs(np.asarray(stack.convert("RGB"), np.int16) - comp.astype(np.int16))
    worst = int(diff.max())
    over = int((diff.max(axis=2) > COMPOSITE_MAX_ABS).sum())
    ok = worst <= COMPOSITE_MAX_ABS
    return _res("pass" if ok else "fail", {"max_abs_diff": worst, "pixels_over_tolerance": over}, tol,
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
    for role in sorted(ASSET_ROLES):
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
    ("region_binding", check_region_binding),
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


def _unpinned_report():
    return {"overall": "hold", "reason": PROFILE_HOLD_REASON, "checks": {}, "failing_checks": [], "holding_checks": [], "tolerance_profile": _tol_report()}


def run_check(case, name):
    if not _PROFILE["ok"] or not _constants_intact():
        return _res("hold", None, None, PROFILE_HOLD_REASON)
    return _run_one(dict(CHECKS)[name], case, Context(case))


def _constants_intact():
    g = globals()
    derived = {"RIM_RATIO_RANGE": (_V.get("RIM_RATIO_MIN"), _V.get("RIM_RATIO_MAX")),
               "STEER_GRID_DEG": (_V.get("STEER_GRID_LO_DEG"), _V.get("STEER_GRID_HI_DEG"), _V.get("STEER_GRID_STEP_DEG")),
               "SHADOW_LEN_RATIO": (_V.get("SHADOW_LEN_RATIO_MIN"), _V.get("SHADOW_LEN_RATIO_MAX"))}
    return (all(g.get(name) == value for name, value in _V.items() if name in g)
            and all(g.get(name) == value for name, value in derived.items()))


def run_qc(case):
    # The pin covers the file at import and the bound constants at every run.
    if not _PROFILE["ok"] or not _constants_intact():
        return _unpinned_report()
    ctx = Context(case)
    checks = {name: _run_one(fn, case, ctx) for name, fn in CHECKS}
    failing = [n for n, c in checks.items() if c["status"] == "fail"]
    holding = [n for n, c in checks.items() if c["status"] not in ("pass", "fail")]
    # A failure is never hidden behind a hold: any failing check fails the output.
    overall = "pass" if all(c["status"] == "pass" for c in checks.values()) else "fail" if failing else "hold"
    return {"overall": overall, "checks": checks, "failing_checks": failing, "holding_checks": holding, "tolerance_profile": _tol_report()}

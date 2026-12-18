"""Controlled compositing of authorized OEM emblem and model-lettering artwork; offline, no provider.

The generator is told to draw brand emblems and model lettering as plain shapes (PROMPT_INSTRUCTION).
An independent reviewer then marks the four corners of each plain area on the generated image. Only
artwork from the registry (digest-pinned, licence scope inventory, unexpired, same OEM as the vehicle)
is warped into those quads. Nothing is composited unless every check passes, and a missing registry
entry, licence or placement holds; a hold is never a pass.

Registry entry: {id, oem, kind emblem|lettering, text_or_mark as the OEM prints it, format {type, width_px,
height_px[, vector_sha256]}, sha256 of the PNG bytes, file, licence {holder, evidence_sha256, scope
"inventory", expires YYYY-MM-DD}, approved_by}.

Placement record: {image_sha256, placements: [{artwork_id, location, quad: 4 [x, y] points clockwise from the
top-left, surface: {finish chrome|painted|black-gloss[, normal_hint [x, y, z] in the vehicle frame]},
annotated_by}]}. image_sha256 is the digest of the generated image file bytes.

Authorization is never taken from the case. The production path loads the committed oem-emblem-registry-v1.json and
looks for licence evidence in evidence/emblem-licences/ (a file named by its sha256 whose bytes hash to it). Tests
alone may pass the keyword-only arguments test_registry, test_evidence_dir and allow_synthetic to the check functions;
a registry or allow_synthetic key in the case is ignored.

case keys of the checks:
  artwork_bytes {id: PNG bytes}, on_date (YYYY-MM-DD), expected_registry_sha256 (optional pin),
  placement_record, image_bytes, vehicle_image (pilot manifest entry: oem, spec.camera, spec.canvas),
  vehicle_box {length_m, width_m, height_m, front_overhang_m, wheelbase_m},
  required_locations (optional; default the visible locations), composite_bytes, layer_records.

Determinism: composition is pixel-exact on the pinned environment (PINNED_ENVIRONMENT: Pillow, zlib, numpy versions,
recorded in the spec). The integrity check re-derives the pixels with the running environment and compares them.

Tolerances live in emblem-tolerances-v1.json, pinned below; image-qc-tolerances-v1.json is untouched.
"""
import datetime
import hashlib
import io
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
from retail_scene_gate import OEM, SHA  # noqa: E402

REVISION = "emblem-compositor-v1"
PROFILE_PATH = HERE / "emblem-tolerances-v1.json"
PINNED_PROFILE_SHA256 = "8dd48b3fd302482aa6cc8642f10dc0c3c949036235ce1b0480f14cea9e8b267c"
PROFILE_HOLD_REASON = "emblem-tolerance-profile-not-pinned"
REGISTRY_PATH = HERE / "oem-emblem-registry-v1.json"
REGISTRY_SCHEMA_PATH = HERE / "oem-emblem-registry-v1.schema.json"
SPEC_PATH = HERE / "emblem-compositing-spec-v1.json"
MANIFEST_PATH = HERE.parent / "out" / "pilot-generation-manifest-v1.json"
CHECKLIST_PATH = HERE / "real-render-acceptance-checklist-v2.json"
EVIDENCE_DIR = HERE / "evidence" / "emblem-licences"
PINNED_ENVIRONMENT = {"pillow": "11.3.0", "numpy": "2.2.6", "zlib_runtime": "1.3.1.zlib-ng"}

PROMPT_INSTRUCTION = ("Brand emblems and model lettering are rendered as smooth, plain, unmarked shapes in their factory "
                      "positions, sizes and finishes, with no letters, numbers, marks or symbols on them, because authorized "
                      "artwork is applied afterwards.")

FINISHES = ("chrome", "painted", "black-gloss")
KINDS = ("emblem", "lettering")
FORMAT_TYPES = ("png-rgba", "png-rasterized-from-vector")
SYNTHETIC_PREFIX = "SYNTHETIC-"
ENTRY_KEYS = ("id", "oem", "kind", "text_or_mark", "format", "sha256", "file", "licence", "approved_by")
LICENCE_KEYS = ("holder", "evidence_sha256", "scope", "expires")
PLACEMENT_KEYS = ("artwork_id", "location", "quad", "surface", "annotated_by")
RECORD_KEYS = ("image_sha256", "placements")
BOX_KEYS = ("length_m", "width_m", "height_m", "front_overhang_m", "wheelbase_m")
ID_RE = re.compile(r"[a-z0-9][a-z0-9-]{2,63}")
FILE_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
DATE_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def canonical_sha256(obj):
    return hashlib.sha256(json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("utf-8")).hexdigest()


def _load_tolerances(path=PROFILE_PATH):
    try:
        profile = json.loads(Path(path).read_text(encoding="utf-8"))
        digest = canonical_sha256(profile)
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


PRIOR_MARGIN_FRAC = _tol("PRIOR_MARGIN_FRAC")
ASPECT_REL_TOL = _tol("ASPECT_REL_TOL")
NORMAL_HINT_MAX_DEG = _tol("NORMAL_HINT_MAX_DEG")
QUAD_MIN_EDGE_PX = _tol("QUAD_MIN_EDGE_PX")
QUAD_MIN_CORNER_SIN = _tol("QUAD_MIN_CORNER_SIN")
QUAD_MAX_AREA_FRAC = _tol("QUAD_MAX_AREA_FRAC")
PLAIN_RESIDUAL_STD_MAX = _tol("PLAIN_RESIDUAL_STD_MAX")
REPROJ_NCC_MIN = _tol("REPROJ_NCC_MIN")
REPROJ_MIN_DIFF_MEAN = _tol("REPROJ_MIN_DIFF_MEAN")
HOMOGRAPHY_CORNER_TOL_PX = _tol("HOMOGRAPHY_CORNER_TOL_PX")
OUTSIDE_MASK_MAX_ABS = _tol("OUTSIDE_MASK_MAX_ABS")
MASK_DILATE_PX = _tol("MASK_DILATE_PX")
REPROJ_NORM_FRAC = _tol("REPROJ_NORM_FRAC")
SHADE_BLUR_FRAC = _tol("SHADE_BLUR_FRAC")
SHADE_CLIP_LO = _tol("SHADE_CLIP_LO")
SHADE_CLIP_HI = _tol("SHADE_CLIP_HI")
ARTWORK_MIN_PX = _tol("ARTWORK_MIN_PX")
ARTWORK_MAX_PX = _tol("ARTWORK_MAX_PX")
PRIOR_MIN_VIEW_COS = _tol("PRIOR_MIN_VIEW_COS")
PNG_COMPRESS_LEVEL = _tol("PNG_COMPRESS_LEVEL")
FINISH_MODELS = _tol("FINISH_MODELS")
BOX_LIMITS = _tol("BOX_LIMITS")
PRIOR_LOCATIONS = _tol("PRIOR_LOCATIONS")
NO_MARK_TILE_FRAC = _tol("NO_MARK_TILE_FRAC")


def _constants_intact():
    g = globals()
    return _PROFILE["ok"] and all(g.get(name) == value for name, value in _V.items() if name in g)


class Missing(Exception):
    pass


class Fail(Exception):
    pass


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
    return v


def _get(d, *path):
    cur = d
    for k in path:
        if not isinstance(cur, dict) or k not in cur or cur[k] is None:
            raise Missing(".".join(path))
        cur = cur[k]
    return cur


def _sha(raw):
    return hashlib.sha256(raw).hexdigest()


def _finite(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


# Registry -----------------------------------------------------------------

def _entry_problems(e):
    """(missing, invalid): missing keys hold a placement, invalid values fail it."""
    missing, invalid = [], []
    if not isinstance(e, dict):
        return [], ["entry is not an object"]
    for k in ENTRY_KEYS:
        if k not in e or e[k] is None:
            missing.append(k)
    extra = sorted(set(e) - set(ENTRY_KEYS))
    if extra:
        invalid.append("unknown keys: " + ",".join(extra))
    if "id" not in missing and not (isinstance(e["id"], str) and ID_RE.fullmatch(e["id"])):
        invalid.append("id")
    if "oem" not in missing and e["oem"] not in OEM:
        invalid.append("unknown OEM")
    if "kind" not in missing and e["kind"] not in KINDS:
        invalid.append("kind")
    if "text_or_mark" not in missing and not (isinstance(e["text_or_mark"], str) and 0 < len(e["text_or_mark"]) <= 64 and e["text_or_mark"].isprintable()):
        invalid.append("text_or_mark")
    if "sha256" not in missing and not (isinstance(e["sha256"], str) and SHA.fullmatch(e["sha256"])):
        invalid.append("sha256 is not a lowercase 64-hex digest")
    if "file" not in missing and not (isinstance(e["file"], str) and FILE_RE.fullmatch(e["file"])):
        invalid.append("file")
    if "approved_by" not in missing and not (isinstance(e["approved_by"], str) and e["approved_by"].strip()):
        invalid.append("approved_by")
    if "format" not in missing:
        f = e["format"]
        if not isinstance(f, dict) or f.get("type") not in FORMAT_TYPES:
            invalid.append("format.type")
        else:
            for k in ("width_px", "height_px"):
                v = f.get(k)
                if type(v) is not int or not ARTWORK_MIN_PX <= v <= ARTWORK_MAX_PX:
                    invalid.append("format." + k)
            vs = f.get("vector_sha256")
            if f["type"] == "png-rasterized-from-vector" and not (isinstance(vs, str) and SHA.fullmatch(vs)):
                invalid.append("format.vector_sha256 required for a rasterized vector")
            if f["type"] == "png-rgba" and vs is not None:
                invalid.append("format.vector_sha256 only for a rasterized vector")
            if set(f) - {"type", "width_px", "height_px", "vector_sha256"}:
                invalid.append("format has unknown keys")
    if "licence" not in missing:
        lic = e["licence"]
        if not isinstance(lic, dict):
            invalid.append("licence")
        else:
            for k in LICENCE_KEYS:
                if k not in lic or lic[k] is None:
                    missing.append("licence." + k)
            if set(lic) - set(LICENCE_KEYS):
                invalid.append("licence has unknown keys")
            if "holder" in lic and not (isinstance(lic["holder"], str) and lic["holder"].strip()):
                invalid.append("licence.holder")
            if "evidence_sha256" in lic and not (isinstance(lic["evidence_sha256"], str) and SHA.fullmatch(lic["evidence_sha256"])):
                invalid.append("licence.evidence_sha256")
            if "scope" in lic and lic["scope"] != "inventory":
                invalid.append("licence scope is not inventory")
            if "expires" in lic and _date(lic["expires"]) is None:
                invalid.append("licence.expires")
    return missing, invalid


def _date(s):
    if not isinstance(s, str) or not DATE_RE.fullmatch(s):
        return None
    try:
        return datetime.date.fromisoformat(s)
    except ValueError:
        return None


def validate_registry(registry, on_date=None, allow_synthetic=False):
    """Refuse a registry with any malformed, expired or synthetic entry. Returns {ok, errors, entries, sha256}."""
    errors = []
    if not isinstance(registry, dict) or registry.get("schema") != "mp-oem-emblem-registry-v1" or registry.get("version") != 1:
        return {"ok": False, "errors": ["registry schema or version"], "entries": {}, "sha256": None}
    if set(registry) != {"schema", "version", "standing", "entries"} or not isinstance(registry["entries"], list):
        return {"ok": False, "errors": ["registry shape"], "entries": {}, "sha256": None}
    today = None
    if on_date is not None:
        today = _date(on_date)
        if today is None:
            errors.append("on_date")
    entries = {}
    for i, e in enumerate(registry["entries"]):
        missing, invalid = _entry_problems(e)
        label = e.get("id") if isinstance(e, dict) and isinstance(e.get("id"), str) else f"#{i}"
        errors += [f"{label}: missing {m}" for m in missing] + [f"{label}: {m}" for m in invalid]
        if missing or invalid:
            continue
        if label in entries:
            errors.append(f"{label}: duplicate id")
        if e["text_or_mark"].startswith(SYNTHETIC_PREFIX) and not allow_synthetic:
            errors.append(f"{label}: synthetic artwork is not allowed in a production registry")
        if today is not None and _date(e["licence"]["expires"]) < today:
            errors.append(f"{label}: licence expired {e['licence']['expires']}")
        entries[label] = e
    return {"ok": not errors, "errors": errors, "entries": entries, "sha256": canonical_sha256(registry)}


def load_registry(path=REGISTRY_PATH):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _decode_rgba(raw, entry):
    with Image.open(io.BytesIO(raw)) as im:
        if im.format != "PNG" or im.mode != "RGBA":
            raise Fail("artwork is not a PNG in RGBA")
        f = entry["format"]
        if im.size != (f["width_px"], f["height_px"]):
            raise Fail(f"artwork size {im.size} differs from the registry format")
        im.load()
        arr = np.asarray(im, dtype=np.uint8).copy()
    if arr[..., 3].max() == 0:
        raise Fail("artwork is fully transparent")
    return arr


# Geometry ------------------------------------------------------------------

def vehicle_camera(vehicle_image):
    c = _get(vehicle_image, "spec", "camera")
    sh = c.get("shift", [0.0, 0.0])
    return {"azimuth_deg": float(c["yaw_deg_from_head_on"]), "camera_height_m": float(c["camera_height_m"]), "focal_mm": float(c["lens_equivalent_mm"]),
            "distance_m": float(c["distance_m"]), "pitch_deg": float(c.get("pitch_deg", 0.0)), "shift_x": float(sh[0]), "shift_y": float(sh[1])}


def _canvas(vehicle_image):
    w, h = _get(vehicle_image, "spec", "canvas")
    return int(w), int(h)


def _check_box(box):
    if not isinstance(box, dict):
        raise Missing("vehicle_box")
    for k in BOX_KEYS:
        if k not in box or box[k] is None:
            raise Missing("vehicle_box." + k)
        lo, hi = BOX_LIMITS[k]
        if not _finite(box[k]) or not lo <= box[k] <= hi:
            raise Fail(f"vehicle_box.{k} outside the plausible range {lo}..{hi}")
    return box


def _face(box, face):
    if face == "left":
        return box["width_m"] / 2, np.array([0.0, 1.0, 0.0])
    wb, fo, L = box["wheelbase_m"], box["front_overhang_m"], box["length_m"]
    x_front = wb / 2 + fo
    x_rear = x_front - L
    return (x_front, np.array([1.0, 0.0, 0.0])) if face == "front" else (x_rear, np.array([-1.0, 0.0, 0.0]))


def expected_region(vehicle_image, vehicle_box, location):
    """Prior region of a location: {"visible", "polygon"} in image px; polygon is None when the face is not visible."""
    if location not in PRIOR_LOCATIONS:
        raise Fail("unknown location " + str(location))
    box = _check_box(vehicle_box)
    spec = PRIOR_LOCATIONS[location]
    cam = vehicle_camera(vehicle_image)
    w, h = _canvas(vehicle_image)
    plane, normal = _face(box, spec["face"])
    _, _, c = G.camera_matrices(cam, w, h)
    side = spec["face"] == "left"
    z0, z1 = (f * box["height_m"] for f in spec["z_frac"])
    if side:
        x0, x1 = (f * box["wheelbase_m"] for f in spec["x_frac"])
        centre = np.array([(x0 + x1) / 2, plane, box["height_m"] / 2])
    else:
        centre = np.array([plane, 0.0, box["height_m"] / 2])
    to_cam = c - centre
    cosv = float(normal @ to_cam / np.linalg.norm(to_cam))
    if cosv < PRIOR_MIN_VIEW_COS:
        return {"visible": False, "polygon": None, "view_cos": cosv}
    if side:
        pts = [(x0, plane, z0), (x1, plane, z0), (x1, plane, z1), (x0, plane, z1)]
    else:
        y0, y1 = (f * box["width_m"] for f in spec["y_frac"])
        pts = [(plane, y0, z0), (plane, y1, z0), (plane, y1, z1), (plane, y0, z1)]
    uv = G.project(cam, pts, w, h)
    return {"visible": True, "polygon": _hull([tuple(p) for p in uv.tolist()]), "view_cos": cosv}


def visible_locations(vehicle_image, vehicle_box):
    return [loc for loc in PRIOR_LOCATIONS if expected_region(vehicle_image, vehicle_box, loc)["visible"]]


def _hull(points):
    pts = sorted(set(points))
    if len(pts) < 3:
        return pts

    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def _dist_to_convex(poly, p):
    """Distance from p to a convex polygon (0 inside)."""
    n = len(poly)
    inside, best = True, math.inf
    px, py = p
    for i in range(n):
        ax, ay = poly[i]
        bx, by = poly[(i + 1) % n]
        ex, ey = bx - ax, by - ay
        if ex * (py - ay) - ey * (px - ax) < 0:
            inside = False
        t = max(0.0, min(1.0, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey)))
        best = min(best, math.hypot(px - (ax + t * ex), py - (ay + t * ey)))
    return 0.0 if inside else best


def order_quad_clockwise(points):
    """Annotator helper: four image points to clockwise from the top-left (y down)."""
    pts = [tuple(map(float, p)) for p in points]
    cx = sum(p[0] for p in pts) / 4
    cy = sum(p[1] for p in pts) / 4
    pts.sort(key=lambda p: math.atan2(p[1] - cy, p[0] - cx))
    top_left = min(range(4), key=lambda i: pts[i][0] + pts[i][1])
    return [list(pts[(top_left + k) % 4]) for k in range(4)]


def _quad_array(quad):
    if isinstance(quad, np.ndarray):
        quad = quad.tolist()
    if not isinstance(quad, (list, tuple)) or len(quad) != 4:
        raise Fail("quad needs four points")
    out = []
    for p in quad:
        if not isinstance(p, (list, tuple)) or len(p) != 2 or not all(_finite(v) for v in p):
            raise Fail("quad points must be finite [x, y]")
        out.append((float(p[0]), float(p[1])))
    return np.array(out)


def _check_quad_shape(q, w, h):
    n = 4
    area2 = sum(q[i][0] * q[(i + 1) % n][1] - q[(i + 1) % n][0] * q[i][1] for i in range(n))
    if area2 <= 0:
        raise Fail("quad is not clockwise from the top-left")
    if q.min() < 0 or q[:, 0].max() > w or q[:, 1].max() > h:
        raise Fail("quad outside the canvas")
    if area2 / 2 > QUAD_MAX_AREA_FRAC * w * h:
        raise Fail("quad area exceeds the emblem limit")
    for i in range(n):
        a, b, c = q[i], q[(i + 1) % n], q[(i + 2) % n]
        e1, e2 = b - a, c - b
        l1, l2 = np.hypot(*e1), np.hypot(*e2)
        if l1 < QUAD_MIN_EDGE_PX:
            raise Fail("quad edge shorter than the minimum")
        s = (e1[0] * e2[1] - e1[1] * e2[0]) / (l1 * l2)
        if s < QUAD_MIN_CORNER_SIN:
            raise Fail("quad is not strictly convex")
    return area2 / 2


def quad_aspect(quad, cam, w, h):
    """Width over height of the rectangle imaged as the quad, from the camera intrinsics (Zhang and He)."""
    K, _, _ = G.camera_matrices(cam, w, h)
    q = _quad_array(quad)
    m1, m2, m4, m3 = (np.array([p[0], p[1], 1.0]) for p in q)
    k2 = (np.cross(m1, m4) @ m3) / (np.cross(m2, m4) @ m3)
    k3 = (np.cross(m1, m4) @ m2) / (np.cross(m3, m4) @ m2)
    n2, n3 = k2 * m2 - m1, k3 * m3 - m1
    Ai = np.linalg.inv(K)
    a2 = (Ai @ n2) @ (Ai @ n2)
    a3 = (Ai @ n3) @ (Ai @ n3)
    return math.sqrt(a2 / a3)


def _homography(src, dst):
    A, b = [], []
    for (x, y), (u, v) in zip(src, dst):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        b.append(u)
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y])
        b.append(v)
    hh = np.linalg.solve(np.array(A, float), np.array(b, float))
    return np.append(hh, 1.0).reshape(3, 3)


def _apply(Hm, x, y):
    d = Hm[2, 0] * x + Hm[2, 1] * y + Hm[2, 2]
    return (Hm[0, 0] * x + Hm[0, 1] * y + Hm[0, 2]) / d, (Hm[1, 0] * x + Hm[1, 1] * y + Hm[1, 2]) / d


def _rect(wa, ha):
    return [(0.0, 0.0), (float(wa), 0.0), (float(wa), float(ha)), (0.0, float(ha))]


def _signed_distance(q, X, Y):
    sd = None
    for i in range(4):
        a, b = q[i], q[(i + 1) % 4]
        e = b - a
        d = (e[0] * (Y - a[1]) - e[1] * (X - a[0])) / math.hypot(*e)
        sd = d if sd is None else np.minimum(sd, d)
    return sd


def _bilinear(tex, x, y):
    hh, ww = tex.shape[:2]
    x = np.clip(x, 0, ww - 1)
    y = np.clip(y, 0, hh - 1)
    x0 = np.floor(x).astype(np.int64)
    y0 = np.floor(y).astype(np.int64)
    x1 = np.minimum(x0 + 1, ww - 1)
    y1 = np.minimum(y0 + 1, hh - 1)
    fx = (x - x0)[..., None]
    fy = (y - y0)[..., None]
    return (tex[y0, x0] * (1 - fx) * (1 - fy) + tex[y0, x1] * fx * (1 - fy) + tex[y1, x0] * (1 - fx) * fy + tex[y1, x1] * fx * fy)


def _prefilter(tex, k):
    if k <= 1:
        return tex
    hh, ww = tex.shape[:2]
    ph, pw = (-hh) % k, (-ww) % k
    t = np.pad(tex, ((0, ph), (0, pw), (0, 0)), mode="edge")
    return t.reshape(t.shape[0] // k, k, t.shape[1] // k, k, t.shape[2]).mean(axis=(1, 3))


def _premultiplied(art):
    a = art[..., 3:4].astype(np.float64) / 255.0
    return np.concatenate([art[..., :3].astype(np.float64) * a, a], axis=-1)


def _box_blur(a, r):
    a = np.asarray(a, np.float64)
    squeeze = a.ndim == 2
    if squeeze:
        a = a[..., None]
    out = a
    for axis in (0, 1):
        pad = [(0, 0)] * 3
        pad[axis] = (r + 1, r)
        c = np.cumsum(np.pad(out, pad, mode="edge"), axis=axis)
        n = out.shape[axis]
        hi = np.take(c, np.arange(2 * r + 1, 2 * r + 1 + n), axis=axis)
        lo = np.take(c, np.arange(0, n), axis=axis)
        out = (hi - lo) / (2 * r + 1)
    return out[..., 0] if squeeze else out


def _lum(rgb):
    return 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]


def _edge_lengths(q):
    return [float(np.hypot(*(q[(i + 1) % 4] - q[i]))) for i in range(4)]


def _blur_radius(q):
    return max(1, int(round(SHADE_BLUR_FRAC * min(_edge_lengths(q)))))


def _bbox(q, w, h, pad):
    x0 = max(0, int(math.floor(q[:, 0].min())) - pad)
    y0 = max(0, int(math.floor(q[:, 1].min())) - pad)
    x1 = min(w, int(math.ceil(q[:, 0].max())) + pad)
    y1 = min(h, int(math.ceil(q[:, 1].max())) + pad)
    return x0, y0, x1, y1


def _grid(box):
    x0, y0, x1, y1 = box
    X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
    return X, Y


def _mask_digest(box, mask):
    return _sha(("%d,%d,%d,%d:" % box).encode() + mask.astype(np.uint8).tobytes())


def _pixels_digest(arr):
    return _sha(arr.tobytes())


def plain_residual_std(img, quad):
    """Standard deviation of the luminance left in the quad after removing its smooth lighting."""
    q = _quad_array(quad)
    h, w = img.shape[:2]
    box = _bbox(q, w, h, 2)
    X, Y = _grid(box)
    sd = _signed_distance(q, X, Y)
    wgt = (sd > 1.0).astype(np.float64)
    if wgt.sum() < 16:
        raise Fail("quad too small to assess")
    L = _lum(img[box[1]:box[3], box[0]:box[2]].astype(np.float64))
    r = _blur_radius(q)
    smooth = _box_blur(L * wgt, r) / np.maximum(_box_blur(wgt, r), 1e-9)
    inner = wgt > 0
    return float(np.std((L - smooth)[inner]))


def _poly_distance(poly, X, Y):
    """Signed distance to a convex polygon with positive shoelace area; positive inside."""
    n = len(poly)
    sd = None
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        e = b - a
        d = (e[0] * (Y - a[1]) - e[1] * (X - a[0])) / math.hypot(*e)
        sd = d if sd is None else np.minimum(sd, d)
    return sd


def region_residual_std(img, polygon, quads):
    """Luminance texture left in a prior region after removing its smooth lighting, ignoring pixels covered by placed quads (dilated by the mask).
    Returns (std over the whole region, largest std over half-overlapping tiles), so a small mark is not diluted by a large plain region."""
    poly = np.array(polygon, float)
    if len(poly) < 3:
        raise Missing("prior region is degenerate")
    h, w = img.shape[:2]
    box = _bbox(poly, w, h, 2)
    if box[2] <= box[0] or box[3] <= box[1]:
        raise Missing("prior region lies outside the canvas")
    X, Y = _grid(box)
    wgt = _poly_distance(poly, X, Y) > 1.0
    if wgt.sum() < 16:
        raise Missing("prior region too small to assess")
    for q in quads:
        wgt &= ~(_signed_distance(q, X, Y) > -MASK_DILATE_PX)
    if wgt.sum() < 16:
        return 0.0, 0.0
    wf = wgt.astype(np.float64)
    L = _lum(img[box[1]:box[3], box[0]:box[2]].astype(np.float64))
    r = max(1, int(round(SHADE_BLUR_FRAC * min(math.hypot(*(poly[(i + 1) % len(poly)] - poly[i])) for i in range(len(poly))))))
    smooth = _box_blur(L * wf, r) / np.maximum(_box_blur(wf, r), 1e-9)
    res = L - smooth
    side = max(8, int(round(NO_MARK_TILE_FRAC * min(math.hypot(*(poly[(i + 1) % len(poly)] - poly[i])) for i in range(len(poly))))))
    step = max(1, side // 2)
    worst = 0.0
    for y in range(0, max(1, res.shape[0] - side + step), step):
        for x in range(0, max(1, res.shape[1] - side + step), step):
            m = wgt[y:y + side, x:x + side]
            if m.sum() >= side * side / 2:
                worst = max(worst, float(np.std(res[y:y + side, x:x + side][m])))
    return float(np.std(res[wgt])), worst


def check_no_generated_marks(case, **_):
    img_raw = _get(case, "image_bytes")
    vehicle_image = _get(case, "vehicle_image")
    box = _check_box(case.get("vehicle_box"))
    record = case.get("placement_record")
    if record is None:
        raise Missing("placement_record")
    try:
        placements = _record_placements(record)
    except Missing:
        if isinstance(record, dict) and record.get("placements") == [] and isinstance(record.get("image_sha256"), str) and SHA.fullmatch(record["image_sha256"]):
            placements = []
        else:
            raise
    if _sha(img_raw) != record["image_sha256"]:
        raise Fail("placement record belongs to a different image")
    img = decode_image(img_raw)
    w, h = _canvas(vehicle_image)
    if img.shape[1] != w or img.shape[0] != h:
        raise Fail("image size differs from the native canvas of the vehicle image")
    quads = []
    for p in placements:
        q = _quad_array(p["quad"])
        _check_quad_shape(q, w, h)
        quads.append(q)
    measured, bad = [], []
    for loc in visible_locations(vehicle_image, box):
        std, tile = region_residual_std(img, expected_region(vehicle_image, box, loc)["polygon"], quads)
        measured.append({"location": loc, "plain_residual_std": std, "worst_tile_residual_std": tile})
        if max(std, tile) > PLAIN_RESIDUAL_STD_MAX:
            bad.append(f"{loc}: texture {max(std, tile):.1f} grey levels outside the placed areas")
    if bad:
        raise Fail("a mark was generated where none was placed: " + "; ".join(bad))
    return _res("pass", measured, {"PLAIN_RESIDUAL_STD_MAX": PLAIN_RESIDUAL_STD_MAX, "NO_MARK_TILE_FRAC": NO_MARK_TILE_FRAC},
                "every visible emblem area is plain outside the placed quads, so nothing was generated where none was composited")


# Compositing ---------------------------------------------------------------

def _warp_alpha_rgb(art, q, X, Y):
    """Artwork colour and alpha sampled at pixel centres through the inverse homography, with minification prefiltering."""
    wa, ha = art.shape[1], art.shape[0]
    Hm = _homography(_rect(wa, ha), [tuple(p) for p in q])
    Hi = np.linalg.inv(Hm)
    u, v = _apply(Hi, X, Y)
    el = _edge_lengths(q)
    sx = wa / ((el[0] + el[2]) / 2)
    sy = ha / ((el[1] + el[3]) / 2)
    k = max(1, int(math.floor(min(sx, sy))))
    tex = _prefilter(_premultiplied(art), k)
    s = _bilinear(tex, u / k - 0.5, v / k - 0.5)
    a = s[..., 3]
    rgb = np.where(a[..., None] > 1e-9, s[..., :3] / np.maximum(a[..., None], 1e-9), 0.0)
    return rgb, a, Hm


def composite_layer(img, art, quad, finish):
    """Warp authorized artwork into one quad over img (uint8 HxWx3). Returns (new image, layer facts); pixels outside the dilated mask are copied."""
    if finish not in FINISH_MODELS:
        raise Fail("unknown finish " + str(finish))
    model = FINISH_MODELS[finish]
    q = _quad_array(quad)
    h, w = img.shape[:2]
    _check_quad_shape(q, w, h)
    box = _bbox(q, w, h, MASK_DILATE_PX + 2)
    X, Y = _grid(box)
    sd = _signed_distance(q, X, Y)
    mask = sd > -MASK_DILATE_PX
    cov = np.clip(sd + 0.5, 0.0, 1.0)
    rgb_a, a_art, Hm = _warp_alpha_rgb(art, q, X, Y)
    corner_err = max(math.hypot(*(np.array(_apply(Hm, *c)) - p)) for c, p in zip(_rect(art.shape[1], art.shape[0]), q))
    base = img[box[1]:box[3], box[0]:box[2]].astype(np.float64)
    inner = (sd > 0.5).astype(np.float64)
    r = _blur_radius(q)
    den = np.maximum(_box_blur(inner, r), 1e-9)
    L = _lum(base)
    Ls = _box_blur(L * inner, r) / den
    mean_l = max(float((L * inner).sum() / max(inner.sum(), 1.0)), 1.0)
    shade = np.clip((Ls / mean_l) ** model["gamma"], SHADE_CLIP_LO, SHADE_CLIP_HI)[..., None]
    base_s = _box_blur(base * inner[..., None], r) / den[..., None]
    colour = rgb_a * shade * (1 - model["base_tint"]) + base_s * model["base_tint"]
    alpha = (cov * a_art * model["opacity"])[..., None]
    out = np.clip(np.rint(base * (1 - alpha) + colour * alpha), 0, 255).astype(np.uint8)
    result = img.copy()
    region = result[box[1]:box[3], box[0]:box[2]]
    region[mask] = out[mask]
    facts = {"bbox": list(box), "mask_sha256": _mask_digest(box, mask), "mask_pixels": int(mask.sum()), "homography_corner_error_px": corner_err}
    return result, facts, (box, mask)


def _webp_is_lossless(raw):
    if raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        return False
    kinds, pos = set(), 12
    while pos + 8 <= len(raw):
        size = int.from_bytes(raw[pos + 4:pos + 8], "little")
        kinds.add(raw[pos:pos + 4])
        pos += 8 + size + (size & 1)
    return b"VP8L" in kinds and b"VP8 " not in kinds


def decode_image(raw):
    with Image.open(io.BytesIO(raw)) as im:
        if im.format not in ("PNG", "WEBP") or im.mode != "RGB":
            raise Fail("generated image must be an RGB PNG or lossless WebP")
        if im.format == "WEBP" and not _webp_is_lossless(raw):
            raise Fail("lossy WebP is refused; only PNG or lossless WebP")
        im.load()
        return np.asarray(im, dtype=np.uint8).copy()


def encode_png(arr):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG", compress_level=PNG_COMPRESS_LEVEL, optimize=False)
    return buf.getvalue()


def _record_placements(record):
    if not isinstance(record, dict):
        raise Fail("placement record is not an object")
    if "placements" not in record or record["placements"] is None:
        raise Missing("placements")
    if set(record) != set(RECORD_KEYS):
        raise Fail("placement record keys")
    if not (isinstance(record["image_sha256"], str) and SHA.fullmatch(record["image_sha256"])):
        raise Fail("placement record image_sha256")
    ps = record["placements"]
    if not isinstance(ps, list):
        raise Fail("placements is not a list")
    if not ps:
        raise Missing("no placements recorded; the emblem areas stay plain")
    for p in ps:
        if not isinstance(p, dict):
            raise Fail("placement is not an object")
        miss = [k for k in PLACEMENT_KEYS if k not in p or p[k] is None]
        if miss:
            raise Missing("placement." + ",".join(miss))
        if set(p) - set(PLACEMENT_KEYS):
            raise Fail("placement has unknown keys")
        if not (isinstance(p["annotated_by"], str) and p["annotated_by"].strip()):
            raise Fail("annotated_by")
        s = p["surface"]
        if not isinstance(s, dict) or s.get("finish") not in FINISHES or set(s) - {"finish", "normal_hint"}:
            raise Fail("surface needs a finish of " + "|".join(FINISHES))
        nh = s.get("normal_hint")
        if nh is not None and not (isinstance(nh, list) and len(nh) == 3 and all(_finite(v) for v in nh) and any(nh)):
            raise Fail("normal_hint must be three finite numbers")
    return ps


def evidence_present(evidence_dir, digest):
    """True when the store holds a file named by the digest (optionally with an extension) whose bytes hash to it."""
    d = Path(evidence_dir)
    if not d.is_dir():
        return False
    for f in sorted(d.iterdir()):
        if f.is_file() and (f.name == digest or f.name.startswith(digest + ".")) and _sha(f.read_bytes()) == digest:
            return True
    return False


def _authorized(case, test_registry=None, test_evidence_dir=None, allow_synthetic=False):
    """Registry entries and decoded artwork for every placement, or Missing/Fail. The registry is the committed one unless a test passes its own."""
    registry = load_registry() if test_registry is None else test_registry
    evidence_dir = EVIDENCE_DIR if test_evidence_dir is None else test_evidence_dir
    on_date = _get(case, "on_date")
    if _date(on_date) is None:
        raise Fail("on_date must be YYYY-MM-DD")
    oem = _get(case, "vehicle_image", "oem")
    placements = _record_placements(_get(case, "placement_record"))
    reg = validate_registry(registry, on_date=None, allow_synthetic=allow_synthetic)
    if not isinstance(registry, dict) or not isinstance(registry.get("entries"), list):
        raise Fail("registry shape")
    if not registry["entries"]:
        raise Missing("registry has no entries")
    pin = case.get("expected_registry_sha256")
    if pin is not None and pin != reg["sha256"]:
        raise Fail("registry digest differs from the pinned digest")
    ids = [e.get("id") for e in registry["entries"] if isinstance(e, dict)]
    if len(ids) != len(set(ids)):
        raise Fail("registry has duplicate ids")
    by_id = {e.get("id"): e for e in registry["entries"] if isinstance(e, dict)}
    today = _date(on_date)
    out, seen = {}, []
    for p in placements:
        aid = p["artwork_id"]
        e = by_id.get(aid)
        if e is None:
            raise Missing("no registry entry for " + str(aid))
        missing, invalid = _entry_problems(e)
        if missing:
            raise Missing(f"{aid}: missing {', '.join(missing)}")
        if invalid:
            raise Fail(f"{aid}: " + "; ".join(invalid))
        if e["text_or_mark"].startswith(SYNTHETIC_PREFIX) and not allow_synthetic:
            raise Fail(f"{aid}: synthetic artwork is not allowed in a production registry")
        if _date(e["licence"]["expires"]) < today:
            raise Fail(f"{aid}: licence expired {e['licence']['expires']}")
        if e["oem"] != oem:
            raise Fail(f"{aid}: artwork is for {e['oem']}, the vehicle is {oem}")
        if not evidence_present(evidence_dir, e["licence"]["evidence_sha256"]):
            raise Missing(f"{aid}: licence evidence {e['licence']['evidence_sha256'][:12]} is not in the evidence store or its bytes differ")
        raw = _get(case, "artwork_bytes").get(aid) if isinstance(case.get("artwork_bytes"), dict) else None
        if not isinstance(raw, bytes):
            raise Missing("artwork bytes for " + aid)
        if _sha(raw) != e["sha256"]:
            raise Fail(f"{aid}: artwork bytes do not match the registry digest")
        if aid not in out:
            out[aid] = (e, _decode_rgba(raw, e))
            seen.append({"id": aid, "sha256": e["sha256"], "scope": e["licence"]["scope"], "expires": e["licence"]["expires"], "oem": e["oem"],
                         "licence_evidence_sha256": e["licence"]["evidence_sha256"]})
    whole = validate_registry(registry, on_date=on_date, allow_synthetic=allow_synthetic)
    if not whole["ok"]:
        raise Fail("registry is not valid as a whole: " + "; ".join(whole["errors"][:5]))
    return placements, out, {"registry_sha256": reg["sha256"], "artworks": seen}


def check_artwork_authorized(case, **kw):
    _, _, measured = _authorized(case, **kw)
    return _res("pass", measured, {"scope": "inventory", "unexpired_on": case["on_date"], "digest": "registry sha256 of the artwork bytes"},
                "the committed registry is valid as a whole and every placed artwork is in it with a matching digest, inventory scope, an unexpired licence with evidence in the store and the vehicle's OEM")


def _normal_angle(hint, normal):
    n = np.array(hint, float)
    return math.degrees(math.acos(max(-1.0, min(1.0, float(n @ normal) / np.linalg.norm(n)))))


def _masks(quads, w, h):
    union = np.zeros((h, w), bool)
    for q in quads:
        box = _bbox(q, w, h, MASK_DILATE_PX + 2)
        X, Y = _grid(box)
        m = _signed_distance(q, X, Y) > -MASK_DILATE_PX
        view = union[box[1]:box[3], box[0]:box[2]]
        if (view & m).any():
            raise Fail("dilated masks of two placements overlap")
        view |= m
    return union


def check_placement_plausible(case, **kw):
    placements, arts, _ = _authorized(case, **kw)
    raw = _get(case, "image_bytes")
    vehicle_image = _get(case, "vehicle_image")
    box = _check_box(case.get("vehicle_box"))
    record = case["placement_record"]
    if _sha(raw) != record["image_sha256"]:
        raise Fail("placement record belongs to a different image")
    img = decode_image(raw)
    w, h = _canvas(vehicle_image)
    if img.shape[1] != w or img.shape[0] != h:
        raise Fail("image size differs from the native canvas of the vehicle image")
    cam = vehicle_camera(vehicle_image)
    measured, quads, used = [], [], set()
    for p in placements:
        e, _art = arts[p["artwork_id"]]
        loc = p["location"]
        if loc not in PRIOR_LOCATIONS:
            raise Fail("unknown location " + str(loc))
        if loc in used:
            raise Fail("two placements at " + loc)
        used.add(loc)
        if e["kind"] not in PRIOR_LOCATIONS[loc]["kinds"]:
            raise Fail(f"{p['artwork_id']} is {e['kind']} artwork, not allowed at {loc}")
        region = expected_region(vehicle_image, box, loc)
        if not region["visible"]:
            raise Fail(f"{loc} is not visible in this pose")
        q = _quad_array(p["quad"])
        area = _check_quad_shape(q, w, h)
        poly = region["polygon"]
        diag = math.hypot(max(x for x, _ in poly) - min(x for x, _ in poly), max(y for _, y in poly) - min(y for _, y in poly))
        out = max(_dist_to_convex(poly, tuple(pt)) for pt in q)
        if out > PRIOR_MARGIN_FRAC * diag:
            raise Fail(f"{loc}: quad lies {out:.1f} px outside the expected region (limit {PRIOR_MARGIN_FRAC * diag:.1f})")
        f = e["format"]
        aspect_art = f["width_px"] / f["height_px"]
        aspect_q = quad_aspect(q, cam, w, h)
        rel = abs(aspect_q / aspect_art - 1)
        if rel > ASPECT_REL_TOL:
            raise Fail(f"{loc}: aspect {aspect_q:.3f} after perspective differs from the artwork's {aspect_art:.3f} by {rel:.2f}")
        hint = p["surface"].get("normal_hint")
        ang = None
        if hint is not None:
            _, normal = _face(box, PRIOR_LOCATIONS[loc]["face"])
            ang = _normal_angle(hint, normal)
            if ang > NORMAL_HINT_MAX_DEG:
                raise Fail(f"{loc}: normal hint {ang:.1f} deg from the face normal")
        resid = plain_residual_std(img, p["quad"])
        if resid > PLAIN_RESIDUAL_STD_MAX:
            raise Fail(f"{loc}: marked area is not plain (texture {resid:.1f} grey levels); the generator drew marks there")
        quads.append(q)
        measured.append({"location": loc, "outside_prior_px": out, "aspect_quad": aspect_q, "aspect_artwork": aspect_art, "aspect_rel_diff": rel,
                         "normal_hint_deg": ang, "plain_residual_std": resid, "area_px": area})
    _masks(quads, w, h)
    required = case.get("required_locations")
    if required is None:
        required = visible_locations(vehicle_image, box)
    absent = [loc for loc in required if loc not in used]
    if absent:
        raise Missing("no placement for required location(s): " + ", ".join(absent))
    return _res("pass", measured, {"PRIOR_MARGIN_FRAC": PRIOR_MARGIN_FRAC, "ASPECT_REL_TOL": ASPECT_REL_TOL, "PLAIN_RESIDUAL_STD_MAX": PLAIN_RESIDUAL_STD_MAX},
                "every quad is convex, inside its expected region, matches the artwork aspect and marks a plain area")


def render(img, placements, arts, image_sha256):
    """Composite every placement in order; returns (array, layer records)."""
    h, w = img.shape[:2]
    cur, layers, masks = img, [], []
    for p in placements:
        e, art = arts[p["artwork_id"]]
        before = _pixels_digest(cur)
        cur, facts, (box, mask) = composite_layer(cur, art, p["quad"], p["surface"]["finish"])
        layers.append({"artwork_id": p["artwork_id"], "artwork_sha256": e["sha256"], "location": p["location"], "finish": p["surface"]["finish"],
                       "quad": [[float(a), float(b)] for a, b in p["quad"]], "annotated_by": p["annotated_by"], "bbox": facts["bbox"],
                       "mask_sha256": facts["mask_sha256"], "mask_pixels": facts["mask_pixels"], "before_pixels_sha256": before,
                       "after_pixels_sha256": _pixels_digest(cur)})
    return cur, layers


def _rectify(arr, q, wr, hr):
    """Sample a single-channel image into the rectangle imaged as the quad (reprojection into the artwork frame)."""
    Hm = _homography(_rect(wr, hr), [tuple(p) for p in q])
    X, Y = np.meshgrid(np.arange(wr) + 0.5, np.arange(hr) + 0.5)
    x, y = _apply(Hm, X, Y)
    return _bilinear(arr[..., None], x - 0.5, y - 0.5)[..., 0]


def _downscale_alpha(art, wr, hr):
    a = art[..., 3].astype(np.float64)[..., None] / 255.0
    k = max(1, int(math.floor(min(art.shape[1] / wr, art.shape[0] / hr))))
    t = _prefilter(a, k)
    X, Y = np.meshgrid(np.arange(wr) + 0.5, np.arange(hr) + 0.5)
    return _bilinear(t, (X * art.shape[1] / wr) / k - 0.5, (Y * art.shape[0] / hr) / k - 0.5)[..., 0]


def reprojection(original, composite, art, quad):
    """Correlation of the composite change, rectified through the quad, with the authorized artwork alpha."""
    q = _quad_array(quad)
    el = _edge_lengths(q)
    wr = max(8, int(round((el[0] + el[2]) / 2)))
    hr = max(8, int(round((el[1] + el[3]) / 2)))
    diff = np.abs(composite.astype(np.float64) - original.astype(np.float64)).sum(axis=2) / 3.0
    rect = _rectify(diff, q, wr, hr)
    ref = _downscale_alpha(art, wr, hr)
    mean_diff = float(rect.mean())
    r = max(2, int(round(REPROJ_NORM_FRAC * min(wr, hr))))
    rect, ref = rect / (_box_blur(rect, r) + 1.0), ref / (_box_blur(ref, r) + 1.0)
    a, b = rect - rect.mean(), ref - ref.mean()
    den = math.sqrt(float((a * a).sum() * (b * b).sum()))
    ncc = float((a * b).sum() / den) if den > 0 else 0.0
    return {"ncc": ncc, "mean_diff": mean_diff, "size": [wr, hr]}


def check_composite_integrity(case, **kw):
    placements, arts, _ = _authorized(case, **kw)
    raw = _get(case, "image_bytes")
    comp_raw = _get(case, "composite_bytes")
    records = _get(case, "layer_records")
    if _sha(raw) != case["placement_record"]["image_sha256"]:
        raise Fail("placement record belongs to a different image")
    original = decode_image(raw)
    composite = decode_image(comp_raw)
    if composite.shape != original.shape:
        raise Fail("composite size differs from the original")
    problems, measured = [], {"layers": []}
    quads = [_quad_array(p["quad"]) for p in placements]
    h, w = original.shape[:2]
    union = _masks(quads, w, h)
    outside = int(np.abs(composite.astype(np.int16) - original.astype(np.int16))[~union].max(initial=0))
    measured["max_abs_change_outside_masks"] = outside
    if outside > OUTSIDE_MASK_MAX_ABS:
        problems.append(f"pixels outside the dilated masks changed by up to {outside}")
    holds = []
    for p, q in zip(placements, quads):
        e, art = arts[p["artwork_id"]]
        rp = reprojection(original, composite, art, q)
        Hm = _homography(_rect(art.shape[1], art.shape[0]), [tuple(pt) for pt in q])
        rp["homography_corner_error_px"] = max(math.hypot(*(np.array(_apply(Hm, *c)) - pt)) for c, pt in zip(_rect(art.shape[1], art.shape[0]), q))
        measured["layers"].append({"location": p["location"], **rp})
        if rp["homography_corner_error_px"] > HOMOGRAPHY_CORNER_TOL_PX:
            problems.append(f"{p['location']}: homography corner error {rp['homography_corner_error_px']:.4f} px")
        if rp["mean_diff"] < REPROJ_MIN_DIFF_MEAN:
            holds.append(f"{p['location']}: composite change too small to verify the reprojection (mean {rp['mean_diff']:.2f})")
        elif rp["ncc"] < REPROJ_NCC_MIN:
            problems.append(f"{p['location']}: composite change correlates {rp['ncc']:.3f} with the authorized artwork (minimum {REPROJ_NCC_MIN})")
    expected, layers = render(original, placements, arts, case["placement_record"]["image_sha256"])
    measured["rederived_max_abs"] = int(np.abs(composite.astype(np.int16) - expected.astype(np.int16)).max())
    if measured["rederived_max_abs"] != 0:
        problems.append("composite is not re-derivable from the image, placements and authorized artwork")
    if not isinstance(records, list) or records != layers:
        problems.append("layer records differ from the re-derived records")
    elif layers and layers[0]["before_pixels_sha256"] != _pixels_digest(original):
        problems.append("first layer does not start from the original pixels")
    if problems:
        raise Fail("; ".join(problems))
    if holds:
        raise Missing("; ".join(holds))
    return _res("pass", measured, {"OUTSIDE_MASK_MAX_ABS": OUTSIDE_MASK_MAX_ABS, "REPROJ_NCC_MIN": REPROJ_NCC_MIN},
                "outside the masks unchanged, composite re-derived exactly, reprojection matches the authorized artwork")


CHECKS = (
    ("emblem_artwork_authorized", check_artwork_authorized),
    ("emblem_placement_plausible", check_placement_plausible),
    ("emblem_no_generated_marks", check_no_generated_marks),
    ("emblem_composite_integrity", check_composite_integrity),
)
PRE_CHECKS = CHECKS[:3]


def environment_report():
    import zlib
    import PIL
    live = {"pillow": PIL.__version__, "numpy": np.__version__, "zlib_runtime": getattr(zlib, "ZLIB_RUNTIME_VERSION", zlib.ZLIB_VERSION)}
    return {"pinned": PINNED_ENVIRONMENT, "live": live, "matches": live == PINNED_ENVIRONMENT}


def _run_one(fn, case, **kw):
    try:
        res = fn(case, **kw)
    except Missing as e:
        res = _res("hold", None, None, "input or reference missing: " + str(e))
    except Fail as e:
        res = _res("fail", None, None, str(e))
    except Exception as e:
        res = _res("hold", None, None, f"evidence unusable: {type(e).__name__}: {e}")
    res["measured"] = _r(res["measured"])
    return res


def _unpinned_report():
    return {"overall": "hold", "reason": PROFILE_HOLD_REASON, "checks": {}, "failing_checks": [], "holding_checks": [], "tolerance_profile": _tol_report()}


def _overall(checks):
    failing = [n for n, c in checks.items() if c["status"] == "fail"]
    holding = [n for n, c in checks.items() if c["status"] not in ("pass", "fail")]
    overall = "pass" if all(c["status"] == "pass" for c in checks.values()) else "fail" if failing else "hold"
    return overall, failing, holding


def run_check(case, name, *, test_registry=None, test_evidence_dir=None, allow_synthetic=False):
    if not _constants_intact():
        return _res("hold", None, None, PROFILE_HOLD_REASON)
    return _run_one(dict(CHECKS)[name], case, test_registry=test_registry, test_evidence_dir=test_evidence_dir, allow_synthetic=allow_synthetic)


def run_emblem_qc(case, *, test_registry=None, test_evidence_dir=None, allow_synthetic=False):
    if not _constants_intact():
        return _unpinned_report()
    kw = {"test_registry": test_registry, "test_evidence_dir": test_evidence_dir, "allow_synthetic": allow_synthetic}
    checks = {name: _run_one(fn, case, **kw) for name, fn in PRE_CHECKS}
    if all(c["status"] == "pass" for c in checks.values()) and "composite_bytes" in case:
        checks["emblem_composite_integrity"] = _run_one(check_composite_integrity, case, **kw)
    else:
        checks["emblem_composite_integrity"] = _res("hold", None, None, "input or reference missing: composite_bytes" if "composite_bytes" not in case
                                                    else "authorization or placement did not pass")
    overall, failing, holding = _overall(checks)
    return {"overall": overall, "checks": checks, "failing_checks": failing, "holding_checks": holding, "tolerance_profile": _tol_report()}


def composite(case, *, test_registry=None, test_evidence_dir=None, allow_synthetic=False):
    """Composite authorized artwork into the image. Nothing is produced unless authorization, placement and the no-generated-marks check pass and the result passes integrity."""
    if not _constants_intact():
        return {"overall": "hold", "reason": PROFILE_HOLD_REASON, "composite_png": None, "layers": None}
    kw = {"test_registry": test_registry, "test_evidence_dir": test_evidence_dir, "allow_synthetic": allow_synthetic}
    pre = {name: _run_one(fn, case, **kw) for name, fn in PRE_CHECKS}
    if not all(c["status"] == "pass" for c in pre.values()):
        overall, failing, holding = _overall(pre)
        return {"overall": overall, "checks": pre, "failing_checks": failing, "holding_checks": holding, "composite_png": None, "layers": None}
    placements, arts, _ = _authorized(case, **kw)
    original = decode_image(case["image_bytes"])
    out, layers = render(original, placements, arts, case["placement_record"]["image_sha256"])
    png = encode_png(out)
    final = dict(case, composite_bytes=png, layer_records=layers)
    checks = dict(pre, emblem_composite_integrity=_run_one(check_composite_integrity, final, **kw))
    overall, failing, holding = _overall(checks)
    return {"overall": overall, "checks": checks, "failing_checks": failing, "holding_checks": holding,
            "composite_png": png if overall == "pass" else None, "composite_sha256": _sha(png) if overall == "pass" else None,
            "layers": layers if overall == "pass" else None, "revision": REVISION, "tolerance_profile": _tol_report(),
            "environment": environment_report()}


# Spec ----------------------------------------------------------------------

def build_spec():
    manifest = json.loads(MANIFEST_PATH.read_text())
    checklist = json.loads(CHECKLIST_PATH.read_text())
    items = {i["id"]: i for i in checklist["items"]}
    lo, hi = {k: v[0] for k, v in BOX_LIMITS.items()}, {k: v[1] for k, v in BOX_LIMITS.items()}
    poses = []
    for v in manifest["vehicle_images"]:
        vis = []
        for loc in PRIOR_LOCATIONS:
            a = expected_region(v, lo, loc)["visible"]
            b = expected_region(v, hi, loc)["visible"]
            if a != b:
                raise ValueError("visibility depends on the box for " + v["id"])
            if a:
                vis.append(loc)
        poses.append({"vehicle_image": v["id"], "oem": v["oem"], "pose": v["spec"]["pose"], "profile": v["spec"]["device_profile"],
                      "canvas": v["spec"]["canvas"], "visible_locations": vis})
    return {
        "schema": "mp-emblem-compositing-spec-v1",
        "revision": REVISION,
        "owner_directive": "OEM emblems and model lettering are applied only from authorized OEM artwork; the final vehicle accurately represents its factory configuration; distorted generated emblems are never relied on",
        "standing": "mechanism only; the production registry is empty, so every image holds at emblem authorization until authorized artwork with licence evidence is registered; Inventory only, MarketPASS and Customer Room stay blocked",
        "prompt_instruction": PROMPT_INSTRUCTION,
        "tolerance_profile": {"file": PROFILE_PATH.name, "sha256": PINNED_PROFILE_SHA256},
        "registry": {"file": REGISTRY_PATH.name, "schema_file": REGISTRY_SCHEMA_PATH.name,
                     "schema_sha256": _sha(REGISTRY_SCHEMA_PATH.read_bytes()), "known_oems": sorted(OEM)},
        "pilot_manifest_sha256": manifest["manifest_sha256"],
        "acceptance_checklist": {"version": checklist["version"], "sha256": _sha(CHECKLIST_PATH.read_bytes()),
                                 "serves": [{"id": k, "requirement": items[k]["requirement"]} for k in ("vehicle-identity", "equipment", "no-generated-marks")]},
        "licence_evidence": {"store": "evidence/emblem-licences/", "rule": "a file named by licence.evidence_sha256 (optionally with an extension) whose bytes hash to it; absent or different bytes hold the placement"},
        "authorization_source": "the committed oem-emblem-registry-v1.json only; a registry or synthetic flag in case data is ignored; test arguments exist only for tests",
        "determinism": {"claim": "composition is pixel-exact on the pinned environment; the integrity check re-derives the pixels in the running environment and compares them",
                        "pinned_environment": PINNED_ENVIRONMENT, "png_compress_level": PNG_COMPRESS_LEVEL},
        "procedure": [
            {"step": 1, "who": "system", "action": "generate the vehicle image with PROMPT_INSTRUCTION in its prompt, so emblem and lettering areas are plain",
             "stop_if": "the prompt lacks the instruction"},
            {"step": 2, "who": "independent reviewer (artwork-engineering-certification grant)",
             "action": "mark the four corners of every plain emblem and lettering area, clockwise from the top-left, and the surface finish; record annotated_by; the reviewer never paints or edits pixels",
             "stop_if": "an area shows drawn letters, marks or distorted shapes; the image is rejected, never retouched"},
            {"step": 3, "who": "system", "action": "emblem_artwork_authorized: committed registry valid as a whole, artwork digest, licence scope inventory, unexpired on the run date, licence evidence present in the store, OEM equals the vehicle's",
             "stop_if": "any entry is missing, not authorized or its bytes differ; a hold is never a pass"},
            {"step": 4, "who": "system", "action": "emblem_placement_plausible: expected region from the camera and the parametric box, convexity, aspect after perspective, plain area; emblem_no_generated_marks: every visible prior region, including the wheel centres, is plain outside the placed quads",
             "stop_if": "any quad is refused, a required location has no placement or a region outside the placements shows a generated mark"},
            {"step": 5, "who": "system", "action": "composite the authorized artwork by perspective warp with antialiased coverage and finish-dependent shading from the plain area; write only inside the dilated mask",
             "stop_if": "steps 3 or 4 did not pass"},
            {"step": 6, "who": "system", "action": "emblem_composite_integrity: outside pixels unchanged, composite re-derived exactly, reprojection matches the authorized artwork",
             "stop_if": "fail or hold"},
            {"step": 7, "who": "independent reviewer", "action": "then answer the acceptance checklist, including vehicle-identity and equipment, on the composited image and record the layer records and tolerance digest",
             "stop_if": "any item fails"},
        ],
        "held_until_authorized": "every vehicle image: no emblem or lettering artwork is registered, so none is composited and none is accepted as shown",
        "checks": [n for n, _ in CHECKS],
        "locations": {k: {"face": v["face"], "kinds": v["kinds"]} for k, v in PRIOR_LOCATIONS.items()},
        "pilot_poses": poses,
        "rules": ["no fabricated OEM codes, artwork or model names", "only digest-pinned artwork with licence evidence is composited",
                  "no historical MarketPASS artwork is an input", "composition is pixel-exact on the pinned environment: same inputs give identical output there"],
    }


def main():
    out = build_spec()
    SPEC_PATH.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"poses": len(out["pilot_poses"]), "checks": out["checks"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

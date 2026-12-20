"""Offline retail scene calibration and evidence gate; never grants delivery.

Pixel measurements describe an isolated, full-canvas vehicle mask, not proof
of correct 3D geometry or lighting. Pose and photometry are reviewer evidence.
Only trusted, isolated local source inputs; no generation, writes or network.
"""
import hashlib
import io
import math
import re
import warnings
from PIL import Image, ImageFile

TARGET = (1920, 1280)
MAX_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000
REVISION = "retail-daylight-v1-calibration"
SHA = re.compile(r"[a-f0-9]{64}")
OEM = {"infiniti", "nissan", "hyundai", "volkswagen"}
ROLES = {"source", "plate", "vehicle_layer", "composite"}
CHECKS = {"building-perspective", "vehicle-angle", "vehicle-scale",
          "vehicle-identity", "wheel-alignment", "ground-contact",
          "shadow-direction", "reflection-coherence", "paint-accuracy",
          "lighting-coherence", "native-geometry", "rights-and-branding",
          "no-artifacts", "oem-facade-identity", "facade-proportions",
          "material-and-panel-pattern", "signage-proportion-and-clearance",
          "vehicle-to-building-scale"}
IDENTITY_KEYS = {"oem", "model_year", "model", "trim", "drivetrain",
                 "paint_code", "roof_paint_code"}
# Proposed pilot acceptance windows. Revision stays pending until visual
# calibration is approved; do not silently change them by vehicle or rooftop.
WIDTH_RANGE = (0.66, 0.78)
CENTER_RANGE = (0.485, 0.515)
BOTTOM_RANGE = (0.80, 0.84)
POSE_RANGES = {
    "building_yaw_deg": (-2, 2),
    "vehicle_yaw_deg_from_head_on": (28, 32),
    "camera_height_m": (1.20, 1.30),
    "lens_equivalent_mm": (68, 72),
    "wheel_steering_deg": (-1, 1),
    "shadow_azimuth_delta_deg": (0, 10),
}


def valid_text(value):
    return isinstance(value, str) and 0 < len(value) <= 128 and value == value.strip() and all(ord(c) >= 32 and ord(c) != 127 for c in value)


def within(value, limits):
    return type(value) in (int, float) and math.isfinite(value) and limits[0] <= value <= limits[1]


def inspect(role, raw):
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("invalid source bytes")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw)) as im:
            if im.width * im.height > MAX_PIXELS or im.width > 16384 or im.height > 16384:
                raise ValueError("pixel budget")
            if im.format not in ({"PNG", "JPEG", "WEBP"} if role == "source" else {"PNG"}):
                raise ValueError("format")
            if getattr(im, "n_frames", 1 if im.format == "JPEG" else None) != 1:
                raise ValueError("animated")
            if role != "source" and im.size != TARGET:
                raise ValueError("wrong native retail geometry")
            im.verify()
        with Image.open(io.BytesIO(raw)) as im:
            im.load()
            if im.getexif().get(274, 1) != 1:
                raise ValueError("orientation")
            facts = {"sha256": hashlib.sha256(raw).hexdigest(), "byte_count": len(raw),
                     "width": im.width, "height": im.height, "format": im.format,
                     "mode": im.mode, "metadata_present": bool(im.info)}
            if role == "vehicle_layer":
                if im.mode != "RGBA":
                    raise ValueError("vehicle layer must preserve transparency")
                alpha = im.getchannel("A")
                if alpha.getextrema() != (0, 255):
                    raise ValueError("vehicle mask requires clear and opaque pixels")
                # Shadow is a separate scene effect, never part of the mask.
                # Threshold removes subpixel antialiasing from framing bounds.
                box = alpha.point(lambda x: 255 if x >= 128 else 0).getbbox()
                if box is None:
                    raise ValueError("empty mask")
                l, t, r, b = box
                if min(l, t, im.width-r, im.height-b) <= 0:
                    raise ValueError("clipped vehicle mask")
                facts["mask_bounds_px"] = list(box)
                facts["width_fraction"] = (r-l)/im.width
                facts["center_x_fraction"] = (l+r)/(2*im.width)
                facts["bottom_fraction"] = b/im.height
                for key, limits in (("width_fraction", WIDTH_RANGE), ("center_x_fraction", CENTER_RANGE), ("bottom_fraction", BOTTOM_RANGE)):
                    if not within(facts[key], limits):
                        raise ValueError("vehicle framing: " + key)
            if role in {"plate", "composite"} and im.mode != "RGB":
                raise ValueError("opaque scene required")
            return facts


def evaluate(identity, inputs, expected_digests, visual_review=None):
    """Returns technical evidence and review holds; delivery is always false."""
    if not isinstance(identity, dict) or set(identity) != IDENTITY_KEYS or not isinstance(identity["oem"], str) or identity["oem"] not in OEM:
        raise ValueError("explicit OEM identity required")
    if type(identity["model_year"]) is not int or not 1900 <= identity["model_year"] <= 2100:
        raise ValueError("model year")
    for key in IDENTITY_KEYS - {"oem", "model_year", "roof_paint_code"}:
        if not valid_text(identity[key]):
            raise ValueError("identity field missing")
    if identity["roof_paint_code"] is not None and not valid_text(identity["roof_paint_code"]):
        raise ValueError("explicit roof paint code or null")
    if not isinstance(inputs, dict) or set(inputs) != ROLES or not isinstance(expected_digests, dict) or set(expected_digests) != ROLES:
        raise ValueError("four exact asset roles required")
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("unsafe decoder setting")
    facts = {}
    for role in sorted(ROLES):
        digest = expected_digests[role]
        if not isinstance(digest, str) or not SHA.fullmatch(digest):
            raise ValueError("expected digest required")
        try:
            facts[role] = inspect(role, inputs[role])
        except (OSError, SyntaxError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
            raise ValueError("invalid image: " + role) from exc
        if facts[role]["sha256"] != digest:
            raise ValueError("identity mismatch: " + role)
    if len(set(expected_digests.values())) != len(ROLES):
        raise ValueError("duplicate scene role bytes")
    pending = sorted(CHECKS)
    pose_holds = sorted(POSE_RANGES) + ["view_orientation"]
    if visual_review is not None:
        required = {"reviewer", "scene_digests", "identity", "revision", "checks", "pose"}
        if not isinstance(visual_review, dict) or set(visual_review) != required:
            raise ValueError("review shape")
        if not valid_text(visual_review["reviewer"]) or visual_review["scene_digests"] != expected_digests or visual_review["identity"] != identity or visual_review["revision"] != REVISION:
            raise ValueError("review not bound to current scene and calibration")
        checks = visual_review["checks"]
        if not isinstance(checks, dict) or set(checks) != CHECKS or any(type(v) is not bool for v in checks.values()):
            raise ValueError("all visual checks require explicit results")
        pose = visual_review["pose"]
        if not isinstance(pose, dict) or set(pose) != set(POSE_RANGES) | {"view_orientation"}:
            raise ValueError("explicit pose evidence required")
        pending = sorted(k for k, passed in checks.items() if not passed)
        pose_holds = sorted(k for k, limits in POSE_RANGES.items() if not within(pose[k], limits))
        if pose["view_orientation"] != "driver-side-front-three-quarter-nose-left":
            pose_holds.append("view_orientation")
    return {"schema": "mp-retail-scene-evidence-v1", "revision": REVISION,
            "technical_bytes_verified": True, "identity_declared": dict(identity),
            "assets": facts, "review_holds": pending, "pose_holds": pose_holds,
            "review_assertion_present": visual_review is not None,
            "appearance_verified_by_system": False, "rights_verified_by_system": False,
            "pose_verified_by_system": False, "approved": False, "production_eligible": False,
            "delivery_authorized": False, "fallback": "original-dealer-photography"}

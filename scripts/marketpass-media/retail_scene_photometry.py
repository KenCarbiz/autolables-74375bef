"""Offline photometry evidence for an exact locked retail scene.

No relighting, 3D reconstruction, inferred OEM paint, or approval is performed.
Reference patches and shadow direction are operator-selected calibration inputs.
Pixel measurements catch inconsistencies; human review of surface reflections,
material response and source rights remains mandatory. Trusted local input only.
"""
import io
import math
from PIL import ImageStat

from retail_locked_compositor import decode, digest
from retail_master_registry import (
    resolve_candidate, verify_candidate, review_digest, sha, hold,
    valid_text, TARGET,
)

REVISION = "retail-scene-photometry-v1"
PATCHES = {"sky", "facade", "neutral-reference", "pavement"}
CHECKS = {"paint-reflections", "glass-reflections", "brightwork-and-trim",
          "sky-and-facade-coherence", "exposure-and-white-balance",
          "ground-contact", "shadow-direction-and-softness", "paint-code-fidelity",
          "no-unrelated-studio-reflections"}
PROFILE_KEYS = {"revision", "plate_id", "plate_sha256", "reference_patches",
                "lighting_mode", "cast_shadow_direction_deg", "shadow_tolerance_deg",
                "calibration_source_sha256", "reviewer"}
EVIDENCE_KEYS = {"revision", "scene_id", "identity", "asset_digests",
                 "lighting_reference_sha256", "reviewer", "checks",
                 "contact_points_px"}
# Minimum detectable exposed-shadow centroid displacement for directional
# scenes. A diffuse sky deliberately has no directional angle requirement.
MIN_DIRECT_DISPLACEMENT_PX = 24


def number(value, lo, hi):
    return type(value) in (float, int) and math.isfinite(value) and lo <= value <= hi


def patch_values(image, box):
    """Deterministic medians of a small, native-resolution reference patch."""
    return [int(x) for x in ImageStat.Stat(image.crop(tuple(box))).median]


def validate_profile(match, plate_raw, profile):
    if not isinstance(profile, dict) or set(profile) != PROFILE_KEYS:
        raise ValueError("lighting profile shape")
    if profile["revision"] != REVISION or profile["plate_id"] != match["plate_id"] or profile["plate_sha256"] != match["plate_pin"]["plate_sha256"]:
        raise ValueError("lighting profile not bound to selected plate")
    if review_digest(profile) != match["lighting_reference_sha256"]:
        raise ValueError("lighting profile digest mismatch")
    if not sha(profile["calibration_source_sha256"]) or not valid_text(profile["reviewer"]):
        raise ValueError("calibration provenance required")
    if digest(plate_raw) != profile["plate_sha256"]:
        raise ValueError("lighting plate bytes mismatch")
    mode = profile["lighting_mode"]
    direction, tolerance = profile["cast_shadow_direction_deg"], profile["shadow_tolerance_deg"]
    if mode == "direct":
        # Screen coordinates: zero is right, 90 is down. This is a reviewed
        # image-plane shadow direction, not a geographic sun bearing.
        if not number(direction, 0, 359.999999) or not number(tolerance, 1, 10):
            raise ValueError("explicit bounded directional calibration required")
    elif mode == "diffuse":
        if direction is not None or tolerance is not None:
            raise ValueError("diffuse calibration cannot claim a directional angle")
    else:
        raise ValueError("unsupported lighting mode")
    patches = profile["reference_patches"]
    if not isinstance(patches, dict) or set(patches) != PATCHES:
        raise ValueError("four reviewed reference patches required")
    plate = decode(plate_raw, "RGB")
    boxes = []
    observed = {}
    pavement = match["plate_pin"]["pavement_start_y"]
    for name in sorted(PATCHES):
        record = patches[name]
        if not isinstance(record, dict) or set(record) != {"box_px", "median_rgb"}:
            raise ValueError("reference patch shape")
        box, expected = record["box_px"], record["median_rgb"]
        if not isinstance(box, list) or len(box) != 4 or any(type(v) is not int for v in box):
            raise ValueError("reference patch coordinates")
        l, t, r, b = box
        if not (0 <= l < r <= TARGET[0] and 0 <= t < b <= TARGET[1] and 8 <= r-l <= 128 and 8 <= b-t <= 128):
            raise ValueError("reference patch outside native bounds")
        if (name == "pavement" and t < pavement) or (name != "pavement" and b > pavement):
            raise ValueError("reference patch in wrong scene zone")
        if any(l < rr and r > ll and t < bb and b > tt for ll, tt, rr, bb in boxes):
            raise ValueError("overlapping calibration patches")
        boxes.append(box)
        if not isinstance(expected, list) or len(expected) != 3 or any(type(v) is not int or not 0 <= v <= 255 for v in expected):
            raise ValueError("reference RGB evidence")
        observed[name] = patch_values(plate, box)
        if observed[name] != expected:
            raise ValueError("plate reference patch mismatch: " + name)
    return observed


def exposed_shadow_measure(vehicle_raw, shadow_raw, points):
    """Measure exposed alpha-weighted shadow centroid in image coordinates.

    Two reviewed tire contact locations anchor the estimate. Their presence
    near the mask bottom and shadow support is checked, not tire semantics.
    """
    vehicle = decode(vehicle_raw, "RGBA").getchannel("A")
    shadow = decode(shadow_raw, "RGBA").getchannel("A")
    mask_box = vehicle.point(lambda a: 255 if a >= 128 else 0).getbbox()
    if mask_box is None:
        raise ValueError("missing vehicle mask")
    if not isinstance(points, list) or len(points) != 2:
        raise ValueError("two reviewed tire contact points required")
    l, t, r, b = mask_box
    for p in points:
        if not isinstance(p, list) or len(p) != 2 or any(type(v) is not int for v in p):
            raise ValueError("contact point coordinates")
        x, y = p
        if not l <= x < r or not b-48 <= y < min(TARGET[1], b+8):
            raise ValueError("contact outside local ground zone")
        # Contact may fall on a subpixel tire edge. Require nearby actual mask
        # and shadow alpha support, never use a reviewer point alone.
        box = (max(0, x-8), max(0, y-8), min(TARGET[0], x+9), min(TARGET[1], y+9))
        if vehicle.crop(box).getextrema()[1] < 128 or shadow.crop(box).getextrema()[1] == 0:
            raise ValueError("contact lacks nearby vehicle and shadow support")
    if abs(points[0][0]-points[1][0]) < (r-l)//4:
        raise ValueError("contact points not sufficiently separated")
    cx = sum(p[0] for p in points)/2
    cy = sum(p[1] for p in points)/2
    sb = shadow.getbbox()
    if sb is None:
        raise ValueError("missing shadow")
    sl, st, sr, sbottom = sb
    vs = vehicle.crop(sb).tobytes()
    ss = shadow.crop(sb).tobytes()
    width = sr-sl
    weight = sx = sy = 0
    for i, (v, s) in enumerate(zip(vs, ss)):
        # Exclude fully occluded shadow; weight by remaining transparency.
        w = s * (255-v)
        if w:
            weight += w
            sx += (sl+i%width)*w
            sy += (st+i//width)*w
    if not weight:
        raise ValueError("no exposed shadow evidence")
    dx, dy = sx/weight-cx, sy/weight-cy
    length = math.hypot(dx, dy)
    direction = math.degrees(math.atan2(dy, dx)) % 360 if length else None
    return {"exposed_shadow_centroid_px": [sx/weight, sy/weight],
            "contact_midpoint_px": [cx, cy], "displacement_px": length,
            "measured_direction_deg": direction}


def verify_calibrated_candidate(registry, request, current_date, inputs,
                                visual_review=None, lighting_profile=None,
                                photometry_review=None):
    """Verify evidence and return review holds, never delivery authorization."""
    match = resolve_candidate(registry, request, current_date)
    if not match["match"]:
        return match
    base = verify_candidate(registry, request, current_date, inputs, visual_review)
    if not base["match"]:
        return base
    result = {**base, "photometry_revision": REVISION,
              "lighting_profile_verified": False, "photometry_evidence_matched": False,
              "photometry_holds": sorted(CHECKS | {"missing-lighting-profile",
                                                  "missing-photometry-evidence"}),
              "physical_reflections_verified_by_system": False,
              "approved": False, "production_eligible": False,
              "delivery_authorized": False}
    try:
        if lighting_profile is None:
            return result
        patches = validate_profile(match, inputs["plate"], lighting_profile)
        result.update(lighting_profile_verified=True, observed_reference_patches=patches)
        result["photometry_holds"].remove("missing-lighting-profile")
        if photometry_review is None:
            return result
        if not isinstance(photometry_review, dict) or set(photometry_review) != EVIDENCE_KEYS:
            raise ValueError("photometry review shape")
        if not isinstance(visual_review, dict) or not sha(visual_review.get("photometry_evidence_sha256")) or review_digest(photometry_review) != visual_review["photometry_evidence_sha256"]:
            raise ValueError("photometry evidence not bound to catalog review")
        e = photometry_review
        if (e["revision"] != REVISION or e["scene_id"] != match["scene_id"] or
            e["identity"] != request["identity"] or e["asset_digests"] != match["expected_digests"] or
            e["lighting_reference_sha256"] != match["lighting_reference_sha256"] or not valid_text(e["reviewer"])):
            raise ValueError("stale or substituted photometry evidence")
        checks = e["checks"]
        if not isinstance(checks, dict) or set(checks) != CHECKS or any(type(v) is not bool for v in checks.values()):
            raise ValueError("explicit material and light findings required")
        measure = exposed_shadow_measure(inputs["vehicle_layer"], inputs["shadow_layer"], e["contact_points_px"])
        holds = {k for k, passed in checks.items() if not passed}
        if lighting_profile["lighting_mode"] == "direct":
            direction = measure["measured_direction_deg"]
            if direction is None or measure["displacement_px"] < MIN_DIRECT_DISPLACEMENT_PX:
                holds.add("directional-shadow-insufficient-evidence")
            else:
                delta = abs((direction-lighting_profile["cast_shadow_direction_deg"]+180)%360-180)
                measure["direction_delta_deg"] = delta
                if delta > lighting_profile["shadow_tolerance_deg"]:
                    holds.add("directional-shadow-mismatch")
        result.update(photometry_evidence_matched=True, photometry_holds=sorted(holds),
                      shadow_measurement=measure)
        return result
    except (ValueError, TypeError, KeyError, OverflowError, OSError):
        return hold("lighting-or-photometry-evidence-invalid")

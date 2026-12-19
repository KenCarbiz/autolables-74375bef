"""Deterministic offline retail compositor and immutable-plate verification.

This candidate worker accepts trusted, separately reviewed local assets only.
The pinned plate digest and pavement boundary must originate from a trusted
plate registry, not from a renderer or customer request. Never serves imagery,
approves rights or changes production. All outputs remain review candidates.
"""
import hashlib
import io
import warnings
from PIL import Image, ImageChops, ImageFile
from retail_scene_gate import inspect, evaluate, TARGET, MAX_BYTES, SHA, OEM

REVISION = "retail-locked-plate-v1"
ROLES = frozenset(("plate", "vehicle_layer", "shadow_layer", "composite"))
MAX_SHADOW_ALPHA = 192
# Only opaque RGB or full-canvas RGBA, in the same canonical sRGB working space.
# Reject embedded color information until a separately reviewed normalization.
COLOR_METADATA = frozenset(("icc_profile", "gamma", "chromaticity", "srgb", "transparency"))


def digest(raw):
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("invalid image bytes")
    return hashlib.sha256(raw).hexdigest()


def validate_pin(pin, oem):
    if not isinstance(pin, dict) or set(pin) != {"oem", "plate_sha256", "pavement_start_y", "revision"}:
        raise ValueError("trusted plate pin required")
    if not isinstance(oem, str) or oem not in OEM or pin["oem"] != oem or pin["revision"] != REVISION:
        raise ValueError("plate OEM or revision mismatch")
    h = pin["plate_sha256"]
    y = pin["pavement_start_y"]
    if not isinstance(h, str) or not SHA.fullmatch(h):
        raise ValueError("invalid plate digest")
    if type(y) is not int or not TARGET[1]//2 <= y <= TARGET[1]*4//5:
        raise ValueError("invalid reviewed pavement boundary")


def decode(raw, mode):
    digest(raw)
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("unsafe decoder setting")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as im:
                if im.format != "PNG" or im.size != TARGET or im.mode != mode or getattr(im, "n_frames", None) != 1:
                    raise ValueError("native canvas, format or mode mismatch")
                if COLOR_METADATA.intersection(im.info):
                    raise ValueError("normalize color metadata in separate reviewed revision")
                im.verify()
            with Image.open(io.BytesIO(raw)) as im:
                im.load()
                if im.getexif().get(274, 1) != 1:
                    raise ValueError("orientation")
                if COLOR_METADATA.intersection(im.info):
                    raise ValueError("color metadata")
                return im.copy()
    except (OSError, SyntaxError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError("invalid image encoding") from exc


def validate_shadow(shadow, vehicle, pin):
    r, g, b, alpha = shadow.split()
    if any(c.getextrema() != (0, 0) for c in (r, g, b)):
        raise ValueError("shadow must only attenuate light; no painted background")
    box = alpha.getbbox()
    if box is None or alpha.getextrema()[1] > MAX_SHADOW_ALPHA:
        raise ValueError("missing or excessive shadow")
    l, t, rr, bb = box
    if t < pin["pavement_start_y"] or min(l, TARGET[0]-rr, TARGET[1]-bb) <= 0:
        raise ValueError("shadow exceeds reviewed pavement or canvas")
    vehicle_alpha = vehicle.getchannel("A")
    vehicle_box = vehicle_alpha.point(lambda a: 255 if a >= 128 else 0).getbbox()
    if vehicle_box is None:
        raise ValueError("missing vehicle")
    vl, vt, vr, vb = vehicle_box
    # Coarse guard only: an actual contact and lighting review is still needed.
    if l >= vr or rr <= vl or not t <= vb <= bb:
        raise ValueError("shadow is disconnected from vehicle ground zone")
    margin = TARGET[0]//8
    if l < max(0, vl-margin) or rr > min(TARGET[0], vr+margin) or bb > vb+TARGET[1]//10:
        raise ValueError("shadow exceeds allowed local ground zone")
    return box


def compose_images(oem, pin, plate_raw, vehicle_raw, shadow_raw):
    validate_pin(pin, oem)
    if digest(plate_raw) != pin["plate_sha256"]:
        raise ValueError("locked plate digest mismatch")
    # Reuse the existing framing and geometry requirements. Also bound every
    # nonzero alpha pixel, not just the >=128 framing mask: otherwise a faint
    # full-canvas overlay could silently recolor the protected facade.
    framing = inspect("vehicle_layer", vehicle_raw)
    plate = decode(plate_raw, "RGB")
    vehicle = decode(vehicle_raw, "RGBA")
    support = vehicle.getchannel("A").getbbox()
    l, t, r, b = framing["mask_bounds_px"]
    # Eight pixels of antialiasing/edge support, never a painted scene overlay.
    margin = 8
    if support is None or support[0] < max(1, l-margin) or support[1] < max(1, t-margin) or support[2] > min(TARGET[0]-1, r+margin) or support[3] > min(TARGET[1]-1, b+margin):
        raise ValueError("vehicle alpha exceeds reviewed local support")
    shadow = decode(shadow_raw, "RGBA")
    shadow_box = validate_shadow(shadow, vehicle, pin)
    result = Image.alpha_composite(plate.convert("RGBA"), shadow)
    result = Image.alpha_composite(result, vehicle).convert("RGB")
    # Every pixel outside the explicit alpha support must equal the master.
    union = ImageChops.lighter(vehicle.getchannel("A"), shadow.getchannel("A"))
    outside = union.point(lambda a: 255 if a == 0 else 0)
    delta = ImageChops.difference(result, plate)
    if Image.composite(delta, Image.new("RGB", TARGET), outside).getbbox() is not None:
        raise ValueError("unexpected background mutation")
    return result, shadow_box, outside


def render_candidate(oem, pin, plate_raw, vehicle_raw, shadow_raw):
    result, _, _ = compose_images(oem, pin, plate_raw, vehicle_raw, shadow_raw)
    output = io.BytesIO()
    result.save(output, format="PNG", compress_level=6)
    raw = output.getvalue()
    digest(raw)
    return raw


def verify_locked_scene(identity, pin, inputs, expected_digests, visual_review=None):
    """Check exact scene composition and prior visual gate, never authorize it.

    A visual review, if supplied, additionally binds the shadow digest and
    trusted plate pin; these declarations do not authenticate the reviewer.
    """
    roles = ROLES | {"source"}
    if not isinstance(inputs, dict) or set(inputs) != roles or not isinstance(expected_digests, dict) or set(expected_digests) != roles:
        raise ValueError("five exact scene roles required")
    if not isinstance(identity, dict):
        raise ValueError("identity required")
    for role in sorted(roles):
        expected = expected_digests[role]
        if not isinstance(expected, str) or not SHA.fullmatch(expected) or digest(inputs[role]) != expected:
            raise ValueError("asset identity mismatch: " + role)
    if len(set(expected_digests.values())) != len(roles):
        raise ValueError("duplicate asset roles")
    oem = identity.get("oem")
    generated, shadow_box, outside = compose_images(oem, pin, inputs["plate"], inputs["vehicle_layer"], inputs["shadow_layer"])
    submitted = decode(inputs["composite"], "RGB")
    if ImageChops.difference(generated, submitted).getbbox() is not None:
        raise ValueError("composite differs from deterministic locked-plate render")
    prior_roles = roles - {"shadow_layer"}
    prior_inputs = {k: inputs[k] for k in prior_roles}
    prior_digests = {k: expected_digests[k] for k in prior_roles}
    prior_review = None
    if visual_review is not None:
        if not isinstance(visual_review, dict) or set(visual_review) != {"scene_review", "shadow_sha256", "plate_pin"}:
            raise ValueError("locked-scene review shape")
        if visual_review["shadow_sha256"] != expected_digests["shadow_layer"] or visual_review["plate_pin"] != pin:
            raise ValueError("stale shadow or plate review")
        prior_review = visual_review["scene_review"]
        if not isinstance(prior_review, dict):
            raise ValueError("scene review required")
    report = evaluate(identity, prior_inputs, prior_digests, prior_review)
    report.update(locked_plate_revision=REVISION, plate_sha256=pin["plate_sha256"],
                  shadow_sha256=expected_digests["shadow_layer"], shadow_bounds_px=list(shadow_box),
                  unchanged_background_pixels=outside.histogram()[255],
                  deterministic_composite_verified=True,
                  approved=False, production_eligible=False, delivery_authorized=False)
    return report

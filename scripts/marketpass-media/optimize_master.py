"""Offline reference worker for trusted, previously reviewed master assets.
No hosted writes, network, approval or publication. Not an untrusted upload parser.
"""
import hashlib
import io
import warnings
from PIL import Image, features

MAX_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_DIM = 16384
PROFILES = {
    "wide-16x9": (16, 9, (780, 1280, 1672, 1920, 2560)),
    "compact-4x3": (4, 3, (780, 1280, 1600)),
    "landscape-4x3": (4, 3, (780, 1280, 1920)),
    "landscape-3x2": (3, 2, (780, 1280, 1920)),
    "square-1x1": (1, 1, (780, 1280)),
    "ultrawide-3440x1440": (43, 18, (1280, 1920, 2560, 3440)),
}


def plan_delivery_sizes(w, h, composition_profile):
    if type(w) is not int or type(h) is not int or not 0 < w <= MAX_DIM or not 0 < h <= MAX_DIM or w*h > MAX_PIXELS:
        raise ValueError("source dimensions")
    if composition_profile not in PROFILES:
        raise ValueError("unknown composition profile")
    rw, rh, targets = PROFILES[composition_profile]
    # Permit only one pixel of integer rounding in source height.
    if abs(h - w*rh/rw) > 1:
        raise ValueError("source does not match native composition profile")
    widths = sorted({min(w, target) for target in targets})
    return [(width, max(1, round(h*width/w))) for width in widths]



def optimize_master(raw, expected, profile_revision, master_kind, composition_profile=None):
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("source size")
    if not isinstance(profile_revision, str) or not 1 <= len(profile_revision) <= 128:
        raise ValueError("profile revision")
    if master_kind not in ("opaque-composition", "transparent-master"):
        raise ValueError("master kind")
    if master_kind == "transparent-master" and composition_profile is not None:
        raise ValueError("transparent masters have no delivery composition profile")
    if master_kind == "opaque-composition" and composition_profile not in PROFILES:
        raise ValueError("explicit composition profile required")
    digest = hashlib.sha256(raw).hexdigest()
    if digest != expected["sha256"] or len(raw) != expected["byte_count"]:
        raise ValueError("source identity")
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(raw)) as source:
            if source.format not in ("PNG", "WEBP", "JPEG"):
                raise ValueError("source format")
            if source.format != expected["format"]:
                raise ValueError("source format mismatch")
            w, h = source.size
            if (w, h) != (expected["width"], expected["height"]):
                raise ValueError("source dimensions")
            if not 0 < w <= MAX_DIM or not 0 < h <= MAX_DIM or w*h > MAX_PIXELS:
                raise ValueError("source pixel budget")
            if getattr(source, "n_frames", 1 if source.format == "JPEG" else None) != 1 or source.info:
                raise ValueError("source metadata or animation; normalize separately")
            required_mode = "RGBA" if master_kind == "transparent-master" else "RGB"
            if source.mode != required_mode:
                raise ValueError("source mode")
            source.load()
            # This offline worker accepts canonical metadata-free source only.
            # It is not a security boundary against hostile encoded input.
            sizes = [(w, h)] if master_kind == "transparent-master" else plan_delivery_sizes(w, h, composition_profile)
            outputs = []
            for width, height in sizes:
                reference = source.copy() if width == w else source.resize((width, height), Image.Resampling.LANCZOS)
                lossless = master_kind == "transparent-master"
                target = io.BytesIO()
                reference.save(target, format="WEBP", quality=100 if lossless else 95,
                               lossless=lossless, method=4, exact=True)
                encoded = target.getvalue()
                if not 0 < len(encoded) <= MAX_BYTES:
                    raise ValueError("output size")
                with Image.open(io.BytesIO(encoded)) as check:
                    check.load()
                    if check.format != "WEBP" or check.size != reference.size or check.mode != required_mode or check.n_frames != 1:
                        raise ValueError("output decode")
                    if lossless and check.tobytes() != reference.tobytes():
                        raise ValueError("lossless output differs")
                meta = dict(source_sha256=digest, sha256=hashlib.sha256(encoded).hexdigest(),
                            byte_count=len(encoded), width=width, height=height,
                            profile_revision=profile_revision, master_kind=master_kind,
                            composition_profile=composition_profile,
                            encoder="Pillow/"+Image.__version__+"/libwebp/"+str(features.version("webp")),
                            quality=100 if lossless else 95, lossless=lossless,
                            mime_type="image/webp", approval="pending", production_eligible=False)
                outputs.append((meta, encoded))
            return outputs

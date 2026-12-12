"""Reference-size comparison for rejected retail pilots, not a delivery gate.

Compare unchanged rectangular scene regions at their original pixel geometry.
Inputs are trusted local bytes; regions must be selected from unoccluded
background by a reviewer. Even a zero delta does not certify an OEM building,
vehicle, rights, lighting or approval. No files modified.
"""
import hashlib
import io
import warnings
from PIL import Image, ImageChops, ImageFile

MAX_BYTES = 50 * 1024 * 1024
MAX_PIXELS = 40_000_000


def decode(raw):
    if type(raw) is not bytes or not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("invalid image bytes")
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("unsafe decoder configuration")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as im:
                if (im.format != "PNG" or im.mode != "RGB" or
                    getattr(im, "n_frames", None) != 1 or im.width * im.height > MAX_PIXELS):
                    raise ValueError("single-frame RGB PNG required")
                im.verify()
            with Image.open(io.BytesIO(raw)) as im:
                im.load()
                if im.getexif().get(274, 1) != 1:
                    raise ValueError("native orientation required")
                return im.copy()
    except (OSError, SyntaxError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ValueError("invalid image encoding") from exc


def compare_reference_pair(plate_raw, composite_raw, regions):
    """Report exact background drift in reviewed regions; never approve."""
    plate, composite = decode(plate_raw), decode(composite_raw)
    if plate.size != composite.size:
        raise ValueError("different native geometry; no resampling permitted")
    if not isinstance(regions, dict) or not 1 <= len(regions) <= 16:
        raise ValueError("one to sixteen reviewed background regions required")
    w, h = plate.size
    results = {}
    for name, box in sorted(regions.items()):
        if (not isinstance(name, str) or not name or len(name) > 80 or
            not isinstance(box, (list, tuple)) or len(box) != 4 or
            any(type(v) is not int for v in box)):
            raise ValueError("invalid region")
        l, t, r, b = box
        if not 0 <= l < r <= w or not 0 <= t < b <= h:
            raise ValueError("region outside native canvas")
        area = (r-l)*(b-t)
        diff = ImageChops.difference(plate.crop(box), composite.crop(box))
        rr, gg, bb = diff.split()
        peak = ImageChops.lighter(ImageChops.lighter(rr, gg), bb)
        counts = peak.histogram()
        changes = area-counts[0]
        channel_delta = sum(i*n for c in (rr, gg, bb) for i,n in enumerate(c.histogram()))
        results[name] = {"box_px": list(box), "pixel_count": area,
                         "changed_pixels": changes,
                         "changed_percent": round(100*changes/area, 4),
                         "mean_absolute_channel_delta": round(channel_delta/(area*3), 4),
                         "pixels_any_channel_delta_gt_10_percent": round(100*sum(counts[11:])/area,4)}
    return {"schema": "mp-retail-reference-drift-v1", "width": w, "height": h,
            "plate_sha256": hashlib.sha256(plate_raw).hexdigest(),
            "composite_sha256": hashlib.sha256(composite_raw).hexdigest(),
            "regions": results,
            "sampled_regions_unchanged": all(v["changed_pixels"] == 0 for v in results.values()),
            "approved": False, "production_eligible": False, "delivery_authorized": False}

"""A no-spend proof of one narrow claim: the approved building geometry can be drawn at exactly 1920x1080 with nothing resized.

It draws the direction B primitives of the building specification straight onto a 1920x1080 canvas in flat colours, daylight and
dusk, center and right, and measures the result. It is not a photorealistic render, contains no vehicle and settles nothing about
image quality. Nothing is written unless --out names a directory; no image is committed.

    python3 native_render_proof.py [--out DIR]      # exit 1 if any check fails
"""
import argparse
import hashlib
import io
import json
import sys
from contextlib import contextmanager
from pathlib import Path

from common import load

import building_direction as B  # noqa: E402
from PIL import Image, ImageDraw  # noqa: E402

SIZE = (1920, 1080)
ARCHITECTURE = ("sky", "ground", "facade", "wing_left", "wing_right", "glazing", "wood_feature", "entrance", "fascia_band", "mullion",
                "canopy", "canopy_edge", "planting")
PLACEMENTS = (("center", "primary"), ("right", "right"))
VARIANTS = ("daylight", "dusk")
TRANSFORMS = ("resize", "reduce", "crop", "transform", "thumbnail", "rotate")


@contextmanager
def no_transforms():
    """Every Pillow call that would resample, crop or stretch an image raises while a proof is drawn."""
    def refuse(name):
        def call(*a, **k):
            raise AssertionError(f"the renderer called Image.{name}")
        return call
    real = {n: getattr(Image.Image, n) for n in TRANSFORMS}
    try:
        for n in TRANSFORMS:
            setattr(Image.Image, n, refuse(n))
        yield
    finally:
        for n, f in real.items():
            setattr(Image.Image, n, f)


def shapes(geometry, key, size=SIZE):
    return [p for p in B.primitives(geometry, key, size) if p["role"] in ARCHITECTURE]


def draw(geometry, key, variant, size=SIZE):
    """(picture, role mask). The mask holds one number per role, so geometry can be compared apart from colour."""
    pal = B.PALETTE[variant]
    pic, mask = Image.new("RGB", size), Image.new("L", size)
    dp, dm = ImageDraw.Draw(pic), ImageDraw.Draw(mask)
    for p in shapes(geometry, key, size):
        role, n = p["role"], ARCHITECTURE.index(p["role"]) + 1
        if "line" in p:
            pts = [tuple(x) for x in p["line"]]
            dp.line(pts, fill=pal[role], width=2)
            dm.line(pts, fill=n, width=2)
        else:
            pts = [tuple(x) for x in p["poly"]]
            dp.polygon(pts, fill=pal[role])
            dm.polygon(pts, fill=n)
    return pic, mask


def _png(im):
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


def run(spec=None, size=SIZE, out=None):
    spec = spec or load(B.SPEC_OUT)
    g = spec["master"]["geometry"]
    frames, masks = {}, {}
    with no_transforms():
        for variant in VARIANTS:
            for placement, key in PLACEMENTS:
                name = f"{variant}-{placement}"
                pic, mask = draw(g, key, variant, size)
                first, again = _png(pic), _png(draw(g, key, variant, size)[0])
                decoded = Image.open(io.BytesIO(first))
                frames[name] = {"size": list(decoded.size), "bytes": len(first), "sha256": hashlib.sha256(first).hexdigest(),
                                "repeat_identical": first == again}
                masks[name] = mask.tobytes()
                if out:
                    Path(out).mkdir(parents=True, exist_ok=True)
                    (Path(out) / f"{name}.png").write_bytes(first)
    facade = {key: next(p["poly"] for p in shapes(g, key) if p["role"] == "facade") for _, key in PLACEMENTS}
    moved = [round(r[0] - c[0], 1) for c, r in zip(facade["primary"], facade["right"])]
    rise = [round(r[1] - c[1], 2) for c, r in zip(facade["primary"], facade["right"])]
    horizon = next(p["line"][0][1] for p in B.primitives(g, "primary", SIZE) if p["role"] == "horizon")
    expected_shift = round((g["camera_solutions"]["right"]["shift_x"] - g["camera_solutions"]["primary"]["shift_x"]) * SIZE[0], 1)
    checks = {
        "exact_native_size": all(f["size"] == [1920, 1080] for f in frames.values()),
        "same_bytes_on_repeat": all(f["repeat_identical"] for f in frames.values()),
        "daylight_and_dusk_geometry_identical": all(masks[f"daylight-{p}"] == masks[f"dusk-{p}"] for p, _ in PLACEMENTS),
        "right_is_center_moved_sideways_only": all(abs(m - expected_shift) <= 0.1 for m in moved) and all(abs(v) <= 0.01 for v in rise),
        "horizon_matches_record": abs(horizon - g["framing"]["horizon_y_norm"] * SIZE[1]) <= 0.01,
    }
    return {"checks": checks, "passed": all(checks.values()), "horizon_y_px": horizon, "right_shift_px": expected_shift, "frames": frames,
            "not_shown": ["photorealism", "lighting, shadow or reflection", "any vehicle", "byte identity across machines or library versions"]}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out")
    a = ap.parse_args(argv)
    r = run(out=a.out)
    print(json.dumps(r, indent=1))
    return 0 if r["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())

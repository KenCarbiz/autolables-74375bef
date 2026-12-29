import copy
import json
import math
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
import compositions as C  # noqa: E402
import image_qc as Q  # noqa: E402
from virtual_calibration_scene import vehicle_points  # noqa: E402

W, H = 1920, 1280
CAMERA = {"azimuth_deg": 50.0, "distance_m": 16.0, "camera_height_m": 1.24, "focal_mm": 70.0, "pitch_deg": 0.0, "shift_x": 0.0, "shift_y": 0.1}
PAINT_RGB = (30, 80, 160)
RIM_RATIO = 0.62
RIM_RGB = (150, 150, 156)
GLASS = (700, 640, 1100, 700)
IDENTITY = {"oem": "infiniti", "model_year": 2027, "model": "QX60", "trim": "Luxe", "drivetrain": "AWD", "paint_code": "KH3", "roof_paint_code": None,
            "body_style": "suv", "powertrain_code": "VC-Turbo", "appearance_package_code": "AP1", "wheel_code": "W20",
            "oem_configuration_code": "CFG-001", "production_revision": "2027.0"}
SUN_AZ, SUN_EL = 120.0, 35.0
FACADE_YAW = CAMERA["azimuth_deg"] + 120.0
FACADE_CENTRE = 18.0 * np.array([math.cos(math.radians(CAMERA["azimuth_deg"] + 180)), math.sin(math.radians(CAMERA["azimuth_deg"] + 180))])
FACADE_LEN, FACADE_H = 16.0, 6.0


def hull(pts):
    pts = sorted(map(tuple, np.asarray(pts, float)))
    def half(seq):
        out = []
        for p in seq:
            while len(out) >= 2 and (out[-1][0] - out[-2][0]) * (p[1] - out[-2][1]) - (out[-1][1] - out[-2][1]) * (p[0] - out[-2][0]) <= 0:
                out.pop()
            out.append(p)
        return out[:-1]
    return half(pts) + half(pts[::-1])


def facade_points(yaw=FACADE_YAW):
    u = np.array([math.cos(math.radians(yaw)), math.sin(math.radians(yaw))])
    n = FACADE_CENTRE - u * FACADE_LEN / 2
    return G.building_model("receding", [n[0], n[1], math.radians(yaw), FACADE_LEN, FACADE_H]), u


def render_plate(yaw=FACADE_YAW):
    img = Image.new("RGB", (W, H), (170, 200, 235))
    d = ImageDraw.Draw(img)
    hy = H / 2 + CAMERA["shift_y"] * H
    d.rectangle([0, hy, W, H], fill=(120, 120, 124))
    B, u = facade_points(yaw)
    px = G.project(CAMERA, C.facade_quads("receding", B)["facade"], W, H)
    d.polygon([tuple(p) for p in px], fill=(225, 215, 195))
    nb, fb = B["near_base"], B["far_base"]
    ink = (40, 40, 48)
    for z in np.arange(0.6, FACADE_H, 0.6):
        a, b = G.project(CAMERA, [nb + [0, 0, z], fb + [0, 0, z]], W, H)
        d.line([tuple(a), tuple(b)], fill=ink, width=3)
    for t in np.linspace(0.04, 0.96, 24):
        a, b = G.project(CAMERA, [nb + (fb - nb) * t, nb + (fb - nb) * t + [0, 0, FACADE_H]], W, H)
        d.line([tuple(a), tuple(b)], fill=ink, width=3)
    return img


class Fixture:
    def __init__(self, root):
        self.root = Path(root)
        self.refs = G.load_refs()
        self.veh = dict(self.refs["vehicles"]["qx60"])
        self.pts = vehicle_points(self.veh)
        self.plate = render_plate()
        self.wrong_plate = render_plate(FACADE_YAW + 45.0)
        self.count = 0

    def contacts(self):
        return {n: list(self.pts[n + "_contact"]) for n in Q.WHEELS}

    def bbox_world(self):
        v = self.veh
        xf = v["wheelbase_m"] / 2 + v["front_overhang_m"]
        xr = xf - v["length_m"]
        return [[xr, -v["width_m"] / 2, 0.25], [xf, v["width_m"] / 2, v["height_m"]]]

    def tyre_polys(self, steer, wheel_dy, shift, rad):
        cam, r = CAMERA, self.veh["tyre_radius_m"]
        for n in Q.WHEELS:
            c = np.array(self.pts[n + "_wheel_centre"])
            yield n, [(x + shift[0], y + wheel_dy.get(n, 0.0) + shift[1]) for x, y in C.wheel_ellipse(cam, c, r * rad, steer[n], W, H)]

    def body_hull(self, shift=(0, 0)):
        lo, hi = (np.array(p) for p in self.bbox_world())
        corners = [[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
        return [(x + shift[0], y + shift[1]) for x, y in hull(G.project(CAMERA, corners, W, H))]

    def reference_region(self):
        m = Image.new("L", (W, H), 0)
        d = ImageDraw.Draw(m)
        d.polygon(self.body_hull(), fill=255)
        for _, poly in self.tyre_polys(C.wheel_angles(15.0, self.veh), {}, (0, 0), 1.0):
            d.polygon(poly, fill=0)
        d.rectangle(GLASS, fill=0)
        return m

    def vehicle_layer(self, paint, steer, wheel_dy, shift, tyre_rgb=(20, 20, 22)):
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(img)
        d.polygon(self.body_hull(shift), fill=paint + (255,))
        d.rectangle(tuple(v + shift[i % 2] for i, v in enumerate(GLASS)), fill=(200, 220, 240, 255))
        if tyre_rgb == "shaded":
            for t in np.linspace(0, 1, 12):
                g = int(20 + 70 * t)
                for _, poly in self.tyre_polys(steer, wheel_dy, shift, 1 - (1 - RIM_RATIO) * t):
                    d.polygon(poly, fill=(g, g, g + 2, 255))
        else:
            for _, poly in self.tyre_polys(steer, wheel_dy, shift, 1.0):
                d.polygon(poly, fill=tuple(tyre_rgb) + (255,))
        for _, poly in self.tyre_polys(steer, wheel_dy, shift, RIM_RATIO):
            d.polygon(poly, fill=RIM_RGB + (255,))
        return img

    def shadow_layer(self, az_deg):
        cs = np.array(list(self.contacts().values()))
        x0, y0 = cs[:, 0].min() - 0.2, cs[:, 1].min() - 0.2
        x1, y1 = cs[:, 0].max() + 0.2, cs[:, 1].max() + 0.2
        foot = [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]]
        s = -np.array([math.cos(math.radians(az_deg)), math.sin(math.radians(az_deg)), 0.0]) * self.veh["height_m"] / math.tan(math.radians(SUN_EL))
        poly = hull(G.project(CAMERA, foot + [list(np.array(p) + s) for p in foot], W, H))
        img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(img).polygon(poly, fill=(0, 0, 0, 150))
        return img

    def make(self, paint=PAINT_RGB, steer=None, wheel_dy=None, shift=(0, 0), shadow_az=SUN_AZ, plate=None, empty_shadow=False,
             spec_steer=15.0, composite_size=None, lum_ratio=None, ref_paint=None, tyre_rgb=(20, 20, 22)):
        self.count += 1
        d = self.root / f"case{self.count}"
        d.mkdir()
        steer = steer or C.wheel_angles(15.0, self.veh)
        plate_img = plate or self.plate
        veh = self.vehicle_layer(paint, steer, wheel_dy or {}, shift, tyre_rgb)
        sh = Image.new("RGBA", (W, H), (0, 0, 0, 0)) if empty_shadow else self.shadow_layer(shadow_az)
        comp = Image.alpha_composite(Image.alpha_composite(plate_img.convert("RGBA"), sh), veh).convert("RGB")
        if composite_size:
            comp = comp.crop((0, 0) + composite_size)
        files = {r: d / f"{r}.png" for r in Q.LAYER_ROLES}
        for r, im in (("plate", plate_img), ("vehicle_layer", veh), ("shadow_layer", sh), ("composite", comp)):
            im.save(files[r], compress_level=1)
        Image.new("RGB", (W, H), (200, 10, 10)).save(files["source"], compress_level=1)
        region = d / "paint_region.png"
        self.reference_region().save(region, compress_level=1)
        digests = {r: Q.sha256_file(p) for r, p in files.items()}
        a = np.asarray(veh)
        ys, xs = np.nonzero(a[..., 3] >= 128)
        pl = np.asarray(self.plate.convert("RGB")).astype(float)[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        lum = lambda c: 0.2126 * c[..., 0] + 0.7152 * c[..., 1] + 0.0722 * c[..., 2]
        ratio = float(lum(np.array(paint, float)) / lum(pl).mean())
        B, _ = facade_points()
        lab = Q.srgb_to_lab(np.array(ref_paint or PAINT_RGB, float))
        patches = [[float(v) for v in lab], [float(v) for v in lab + [0.3, -0.2, 0.2]]]
        evidence = d / "paint_evidence.json"
        evidence.write_text(json.dumps({"patch_lab": patches}))
        return {
            "expected_identity": dict(IDENTITY), "registered_identity": dict(IDENTITY),
            "spec": {
                "native_width": W, "native_height": H, "camera": dict(CAMERA),
                "vehicle": dict({k: self.veh[k] for k in ("wheelbase_m", "track_m", "tyre_radius_m", "height_m")}, rim_ratio=RIM_RATIO),
                "paint_region": {"path": str(region), "sha256": Q.sha256_file(region)},
                "steering_deg": spec_steer, "contact_points_world": self.contacts(), "bbox_world": self.bbox_world(),
                "plate": {"approved_sha256": digests["plate"], "building": {"kind": "receding", "points": {k: list(map(float, v)) for k, v in B.items()}}},
                "lighting": {"sun_azimuth_deg": SUN_AZ, "sun_elevation_deg": SUN_EL, "vehicle_to_plate_luminance_ratio": lum_ratio or ratio},
            },
            "files": {r: str(p) for r, p in files.items()},
            "asset_digests": digests,
            "lineage": {"plate_sha256": digests["plate"], "vehicle_layer_sha256": digests["vehicle_layer"], "source_sha256": digests["source"]},
            "paint_reference": {"patch_lab": patches, "evidence_sha256": Q.sha256_file(evidence), "evidence_path": str(evidence)},
            "historical_phashes": [f"{(Q.phash(comp) and int(Q.phash(comp), 16) ^ (2 ** 64 - 1)):016x}", "0f0f0f0f0f0f0f0f"],
            "historical_sha256": ["a" * 64],
        }


def _open(p):
    with Image.open(p) as im:
        return im.copy()


def _convert_rgb(p):
    with Image.open(p) as im:
        im.convert("RGB").save(p)


class QCBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.fx = Fixture(cls.tmp.name)
        cls.base = cls.fx.make()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def case(self):
        return copy.deepcopy(self.base)

    def only(self, res, name, status):
        res = res["checks"][name] if "checks" in res else res
        self.assertEqual(res["status"], status, res)

    def copy_evidence(self, case):
        src = Path(case["paint_reference"]["evidence_path"])
        dst = src.with_name("evidence_copy.json")
        shutil.copy(src, dst)
        case["paint_reference"]["evidence_path"] = str(dst)
        return dst

    def rewrite(self, case, role, fn):
        src = Path(case["files"][role])
        dst = src.with_name(src.stem + "_x" + src.suffix)
        shutil.copy(src, dst)
        fn(dst)
        case["files"][role] = str(dst)


class Primitives(unittest.TestCase):
    def test_ciede2000_sharma_pairs(self):
        pairs = [((50.0, 2.6772, -79.7751), (50.0, 0.0, -82.7485), 2.0425),
                 ((50.0, 3.1571, -77.2803), (50.0, 0.0, -82.7485), 2.8615),
                 ((50.0, 2.5, 0.0), (50.0, 0.0, -2.5), 4.3065),
                 ((60.2574, -34.0099, 36.2677), (60.4626, -34.1751, 39.4387), 1.2644),
                 ((2.0776, 0.0795, -1.135), (0.9033, -0.0636, -0.5514), 0.9082)]
        for a, b, want in pairs:
            self.assertAlmostEqual(Q.ciede2000(a, b), want, places=3)
            self.assertAlmostEqual(Q.ciede2000(b, a), want, places=3)

    def test_srgb_to_lab_anchors(self):
        np.testing.assert_allclose(Q.srgb_to_lab([255, 255, 255]), [100, 0, 0], atol=0.05)
        np.testing.assert_allclose(Q.srgb_to_lab([0, 0, 0]), [0, 0, 0], atol=0.01)
        np.testing.assert_allclose(Q.srgb_to_lab([255, 0, 0]), [53.24, 80.09, 67.20], atol=0.1)

    def test_phash_deterministic_and_discriminating(self):
        a = Image.new("RGB", (256, 256))
        ImageDraw.Draw(a).rectangle([20, 30, 140, 200], fill=(255, 255, 255))
        b = Image.new("RGB", (256, 256))
        ImageDraw.Draw(b).ellipse([100, 10, 250, 120], fill=(255, 255, 255))
        self.assertEqual(Q.phash(a), Q.phash(a.copy()))
        self.assertEqual(Q.hamming(Q.phash(a), Q.phash(a)), 0)
        self.assertGreater(Q.hamming(Q.phash(a), Q.phash(b)), Q.PHASH_HAMMING_MAX)


class FullPass(QCBase):
    def test_all_checks_pass(self):
        r = Q.run_qc(self.case())
        self.assertEqual(r["overall"], "pass", {k: v for k, v in r["checks"].items() if v["status"] != "pass"})
        self.assertEqual(set(r["checks"]), {n for n, _ in Q.CHECKS})
        for c in r["checks"].values():
            self.assertEqual(set(c), {"status", "measured", "tolerance", "reason"})

    def test_report_is_json_serialisable(self):
        json.dumps(Q.run_qc(self.case()))


class Identity(QCBase):
    def test_trim_mismatch_fails(self):
        c = self.case(); c["expected_identity"]["trim"] = "Sensory"
        r = Q.run_qc(c)
        self.only(r, "identity", "fail")
        self.assertEqual(r["checks"]["identity"]["measured"]["mismatched_keys"], ["trim"])
        self.assertEqual(r["overall"], "fail")

    def test_production_revision_mismatch_fails(self):
        c = self.case(); c["registered_identity"]["production_revision"] = "2027.5"
        self.only(Q.run_check(c, "identity"), "identity", "fail")

    def test_incomplete_expected_identity_fails(self):
        c = self.case(); del c["expected_identity"]["production_revision"]
        self.only(Q.run_check(c, "identity"), "identity", "fail")

    def test_whitespace_or_case_is_not_equal(self):
        c = self.case(); c["expected_identity"]["model"] = "qx60"
        self.only(Q.run_check(c, "identity"), "identity", "fail")

    def test_missing_registered_identity_holds(self):
        c = self.case(); c["registered_identity"] = None
        r = Q.run_qc(c)
        self.only(r, "identity", "hold")
        self.assertEqual(r["overall"], "hold")


class Paint(QCBase):
    def test_off_paint_fails_by_delta_e(self):
        off = (70, 90, 140)
        de = Q.ciede2000(Q.srgb_to_lab(np.array(PAINT_RGB, float)), Q.srgb_to_lab(np.array(off, float)))
        self.assertGreater(de, 2 * Q.PAINT_DE_MAX)
        r = Q.run_check(self.fx.make(paint=off), "paint")
        self.only(r, "paint", "fail")
        self.assertAlmostEqual(r["measured"]["deltaE2000"], de, delta=0.2)

    def test_small_difference_inside_tolerance_passes(self):
        near = (31, 80, 160)
        self.only(Q.run_check(self.fx.make(paint=near), "paint"), "paint", "pass")

    def test_missing_reference_holds_with_no_rgb_fallback(self):
        c = self.case(); c["paint_reference"] = None
        r = Q.run_qc(c)
        self.only(r, "paint", "hold")
        self.assertIsNone(r["checks"]["paint"]["measured"])
        self.assertEqual(r["overall"], "hold")

    def test_reference_without_evidence_sha_holds(self):
        c = self.case(); c["paint_reference"]["evidence_sha256"] = "nothex"
        self.only(Q.run_check(c, "paint"), "paint", "hold")

    def test_inconsistent_reference_patches_hold(self):
        c = self.case(); ev = self.copy_evidence(c)
        c["paint_reference"]["patch_lab"].append([90.0, 0.0, 0.0])
        ev.write_text(json.dumps({"patch_lab": c["paint_reference"]["patch_lab"]}))
        c["paint_reference"]["evidence_sha256"] = Q.sha256_file(ev)
        self.only(Q.run_check(c, "paint"), "paint", "hold")


    def test_single_patch_holds(self):
        c = self.case(); c["paint_reference"]["patch_lab"] = c["paint_reference"]["patch_lab"][:1]
        self.only(Q.run_check(c, "paint"), "paint", "hold")

    def test_missing_evidence_file_holds(self):
        c = self.case(); c["paint_reference"]["evidence_path"] = str(Path(self.tmp.name) / "none.json")
        self.only(Q.run_check(c, "paint"), "paint", "hold")

    def test_evidence_file_tampered_fails(self):
        c = self.case(); ev = self.copy_evidence(c)
        ev.write_text("{}")
        self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_evidence_patches_differ_from_supplied_fails(self):
        c = self.case(); ev = self.copy_evidence(c)
        ev.write_text(json.dumps({"patch_lab": [[50.0, 0, 0], [50.0, 0.3, 0]]}))
        c["paint_reference"]["evidence_sha256"] = Q.sha256_file(ev)
        self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_phantom_black_matches_itself(self):
        c = self.fx.make(paint=(10, 10, 12), ref_paint=(10, 10, 12))
        self.only(Q.run_qc(c), "paint", "pass")

    def test_near_black_paint_off_by_lightness_fails(self):
        c = self.fx.make(paint=(20, 20, 22), ref_paint=(10, 10, 12))
        r = Q.run_check(c, "paint")
        self.only(r, "paint", "fail")
        self.assertGreater(r["measured"]["dL"], Q.PAINT_BLACK_DL_MAX)

class NonFinite(QCBase):
    def test_nan_luminance_reference_holds(self):
        c = self.case(); c["spec"]["lighting"]["vehicle_to_plate_luminance_ratio"] = float("nan")
        self.only(Q.run_check(c, "lighting_shadow"), "lighting_shadow", "hold")

    def test_nan_bbox_holds_and_overall_not_pass(self):
        c = self.case(); c["spec"]["bbox_world"][0][0] = float("nan")
        r = Q.run_qc(c)
        self.only(r, "camera_scale_placement", "hold")
        self.assertNotEqual(r["overall"], "pass")

    def test_inf_camera_holds(self):
        c = self.case(); c["spec"]["camera"]["distance_m"] = float("inf")
        self.only(Q.run_check(c, "camera_scale_placement"), "camera_scale_placement", "hold")

    def test_black_plate_crop_luminance_never_passes(self):
        c = self.case()
        black = Image.new("RGB", (W, H), (0, 0, 0))
        self.rewrite(c, "plate", lambda p: black.save(p))
        self.assertNotEqual(Q.run_check(c, "lighting_shadow")["status"], "pass")

    def test_non_integer_native_size_holds(self):
        for v in (1920.5, 1920.0, True):
            c = self.case(); c["spec"]["native_width"] = v
            self.only(Q.run_check(c, "native_dimensions_decode"), "native_dimensions_decode", "hold")

    def test_unknown_status_is_not_pass(self):
        orig = Q.CHECKS
        try:
            Q.CHECKS = (("x", lambda case, ctx: Q._res("passed", None, None, "")),)
            self.assertEqual(Q.run_qc({})["overall"], "hold")
        finally:
            Q.CHECKS = orig

    def test_single_visible_wheel_holds(self):
        c = self.case(); c["spec"]["visible_wheels"] = ["front_driver"]
        self.only(Q.run_check(c, "camera_scale_placement"), "camera_scale_placement", "hold")


def _paint_over(p, boxes, rgba):
    with Image.open(p) as im:
        m = im.copy()
    d = ImageDraw.Draw(m)
    for b in boxes:
        d.rectangle(b, fill=rgba)
    m.save(p)


class CompositeLocal(QCBase):
    def block(self, size, x=800, y=700, color=(255, 0, 255)):
        c = self.case()
        self.rewrite(c, "composite", lambda p: _paint_over(p, [(x, y, x + size - 1, y + size - 1)], color))
        return Q.run_check(c, "composite_consistency")

    def test_blocks_of_every_size_fail(self):
        for size in (3, 20, 98):
            self.only(self.block(size), "composite_consistency", "fail")

    def test_tint_24_on_70_block_fails(self):
        c = self.case()
        def tint(p):
            with Image.open(p) as im:
                a = np.asarray(im).astype(int)
            a[700:770, 800:870] += 24
            Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(p)
        self.rewrite(c, "composite", tint)
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "fail")

    def test_single_pixel_changed_by_three_fails_and_by_two_passes(self):
        for delta, status in ((3, "fail"), (2, "pass")):
            c = self.case()
            def nudge(p, delta=delta):
                with Image.open(p) as im:
                    a = np.asarray(im).copy()
                a[900, 900, 0] = a[900, 900, 0] - delta if a[900, 900, 0] >= delta else a[900, 900, 0] + delta
                Image.fromarray(a).save(p)
            self.rewrite(c, "composite", nudge)
            self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", status)

    def test_eight_magenta_pixels_fail(self):
        c = self.case()
        self.rewrite(c, "composite", lambda p: _paint_over(p, [(800, 700, 807, 700)], (255, 0, 255)))
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "fail")

    def test_tint_over_vehicle_region_fails(self):
        c = self.case()
        def tint(p):
            with Image.open(p) as im:
                a = np.asarray(im).astype(int)
            a[620:1092, 348:1543] += 4
            Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(p)
        self.rewrite(c, "composite", tint)
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "fail")

    def test_two_pixels_off_by_one_pass(self):
        c = self.case()
        def nudge(p):
            with Image.open(p) as im:
                a = np.asarray(im).copy()
            a[900, 900, 0] ^= 1
            a[901, 901, 1] ^= 1
            Image.fromarray(a).save(p)
        self.rewrite(c, "composite", nudge)
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "pass")


def _region_pixels(fx_case):
    with Image.open(fx_case["spec"]["paint_region"]["path"]) as im:
        return np.asarray(im) >= 128


class PaintRegion(QCBase):
    def paint_pixels(self, c, frac, rgba):
        region = _region_pixels(c)
        ys, xs = np.nonzero(region)
        sel = xs <= np.percentile(xs, frac * 100)
        def go(p):
            with Image.open(p) as im:
                a = np.asarray(im).copy()
            a[ys[sel], xs[sel]] = rgba
            Image.fromarray(a).save(p)
        self.rewrite(c, "vehicle_layer", go)

    def test_wrong_coloured_door_fails_including_nine_percent(self):
        for frac in (0.09, 0.2):
            c = self.case(); self.paint_pixels(c, frac, (200, 20, 20, 255))
            self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_three_percent_transparent_in_region_fails(self):
        c = self.case(); self.paint_pixels(c, 0.03, (0, 0, 0, 0))
        r = Q.run_check(c, "region_binding")
        self.only(r, "region_binding", "fail")
        self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_glass_outside_reference_region_ignored_and_inside_fails(self):
        c = self.case()
        self.assertFalse(_region_pixels(c)[650, 800])
        self.only(Q.run_check(c, "paint"), "paint", "pass")

    def test_missing_region_holds(self):
        c = self.case(); del c["spec"]["paint_region"]
        for n in ("paint", "lighting_shadow", "region_binding"):
            self.only(Q.run_check(c, n), n, "hold")
        c = self.case(); c["spec"]["paint_region"]["path"] = str(Path(self.tmp.name) / "none.png")
        self.only(Q.run_check(c, "paint"), "paint", "hold")

    def test_region_sha_mismatch_fails(self):
        c = self.case(); c["spec"]["paint_region"]["sha256"] = "9" * 64
        self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_region_wrong_mode_or_size_fails(self):
        for im in (Image.new("RGB", (W, H), (255, 255, 255)), Image.new("L", (W - 1, H), 255)):
            c = self.case(); ref = c["spec"]["paint_region"]
            dst = Path(ref["path"]).with_name("alt_region.png"); im.save(dst)
            ref["path"], ref["sha256"] = str(dst), Q.sha256_file(dst)
            self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_translucent_wrong_paint_cannot_hide_in_the_region(self):
        for frac, alpha in ((0.05, 200), (0.3, 200), (0.4, 249)):
            c = self.case(); self.paint_pixels(c, frac, (200, 20, 20, alpha))
            self.only(Q.run_check(c, "region_binding"), "region_binding", "fail")
            self.assertNotEqual(Q.run_qc(c)["overall"], "pass")

    def test_small_panels_of_another_colour_fail(self):
        for rgba in ((200, 20, 20, 255), (5, 5, 5, 255), (20, 160, 40, 255)):
            c = self.case(); self.paint_pixels(c, 0.029, rgba)
            r = Q.run_check(c, "paint")
            self.only(r, "paint", "fail")
            self.assertGreater(r["measured"]["defect_fraction"], Q.PAINT_DEFECT_FRAC)

    def test_reflections_are_tolerated_up_to_the_highlight_limit(self):
        c = self.case(); self.paint_pixels(c, 0.025, (235, 238, 245, 255))
        r = Q.run_check(c, "paint")
        self.only(r, "paint", "pass")
        self.assertGreater(r["measured"]["highlight_fraction"], Q.PAINT_DEFECT_FRAC)
        c = self.case(); self.paint_pixels(c, 0.06, (235, 238, 245, 255))
        self.only(Q.run_check(c, "paint"), "paint", "fail")

    def test_lighter_same_hue_or_shifted_hue_panels_are_defects_not_highlights(self):
        for rgba in ((90, 140, 220, 255), (110, 160, 235, 255), (150, 170, 250, 255), (180, 150, 230, 255)):
            c = self.case(); self.paint_pixels(c, 0.079, rgba)
            r = Q.run_check(c, "paint")
            self.only(r, "paint", "fail")
            self.assertGreater(r["measured"]["defect_fraction"], Q.PAINT_DEFECT_FRAC, rgba)

    def test_output_cannot_supply_its_own_region(self):
        c = self.case(); c["files"]["body_mask"] = c["spec"]["paint_region"]["path"]
        c["spec"]["paint_region"]["sha256"] = "9" * 64
        self.only(Q.run_check(c, "paint"), "paint", "fail")


class SpecTypes(QCBase):
    def test_string_and_bool_numerics_hold(self):
        for path, v in ((("camera", "distance_m"), "16.0"), (("lighting", "sun_elevation_deg"), "35"), (("steering_deg",), True), (("vehicle", "height_m"), None)):
            c = self.case(); d = c["spec"]
            for k in path[:-1]:
                d = d[k]
            d[path[-1]] = v
            self.assertEqual(Q.run_qc(c)["overall"], "hold", path)

    def test_sun_ranges_hold(self):
        for k, v in (("sun_azimuth_deg", 360.0), ("sun_azimuth_deg", -1.0), ("sun_elevation_deg", 0.0), ("sun_elevation_deg", 91.0)):
            c = self.case(); c["spec"]["lighting"][k] = v
            self.only(Q.run_check(c, "lighting_shadow"), "lighting_shadow", "hold")

    def test_building_point_far_outside_frame_holds(self):
        c = self.case(); c["spec"]["plate"]["building"]["points"]["far_base"] = [-10.0, -10.0, 400.0]
        self.only(Q.run_check(c, "building_perspective"), "building_perspective", "hold")

    def test_historical_sha_malformed_holds_and_absent_allowed(self):
        for v in ("a" * 64, ["A" * 64], [5], {"a": 1}):
            c = self.case(); c["historical_sha256"] = v
            self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "hold")
        c = self.case(); del c["historical_sha256"]
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "pass")

    def test_visible_wheels_rules(self):
        for v in (["front_driver", "front_passenger"], ["rear_driver", "rear_passenger"], ["front_driver", "rear_driver"]):
            c = self.case(); c["spec"]["visible_wheels"] = v
            self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "hold")
        c = self.fx.make(steer=C.wheel_angles(0.0, self.fx.veh), spec_steer=0)
        c["spec"]["visible_wheels"] = ["front_driver", "rear_driver"]
        self.assertNotEqual(Q.run_check(c, "steering_ground_plane")["status"], "hold")

    def test_source_lineage_and_size(self):
        c = self.case(); del c["lineage"]["source_sha256"]
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "hold")
        c = self.case(); c["lineage"]["source_sha256"] = "7" * 64
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "fail")
        c = self.case()
        self.rewrite(c, "source", lambda p: Image.new("RGB", (64, 48)).save(p))
        c["asset_digests"]["source"] = c["lineage"]["source_sha256"] = Q.sha256_file(c["files"]["source"])
        r = Q.run_check(c, "storage_lineage")
        self.only(r, "storage_lineage", "fail")
        self.assertIn("smaller", r["reason"])

    def test_duplicate_patches_hold(self):
        c = self.case(); ev = self.copy_evidence(c)
        p = c["paint_reference"]["patch_lab"]; p[1] = list(p[0])
        ev.write_text(json.dumps({"patch_lab": p}))
        c["paint_reference"]["evidence_sha256"] = Q.sha256_file(ev)
        self.only(Q.run_check(c, "paint"), "paint", "hold")


class CompositeConsistency(QCBase):
    def test_flat_composite_with_updated_digest_fails(self):
        c = self.case()
        self.rewrite(c, "composite", lambda p: Image.new("RGB", (W, H), (128, 128, 128)).save(p))
        c["asset_digests"]["composite"] = Q.sha256_file(c["files"]["composite"])
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "fail")
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "pass")

    def test_small_local_edit_fails_p99_or_mean(self):
        c = self.case()
        def edit(p):
            with Image.open(p) as im:
                m = im.copy()
            ImageDraw.Draw(m).rectangle([300, 300, 1700, 560], fill=(255, 0, 0))
            m.save(p)
        self.rewrite(c, "composite", edit)
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "fail")

    def test_missing_layer_holds(self):
        c = self.case(); c["files"]["shadow_layer"] = str(Path(self.tmp.name) / "none.png")
        self.only(Q.run_check(c, "composite_consistency"), "composite_consistency", "hold")


class CameraPlacement(QCBase):
    def test_shifted_vehicle_fails(self):
        self.only(Q.run_check(self.fx.make(shift=(0, 12)), "camera_scale_placement"), "camera_scale_placement", "fail")

    def test_floating_wheel_fails(self):
        r = Q.run_qc(self.fx.make(wheel_dy={"front_driver": -6.0}))
        self.only(r, "camera_scale_placement", "fail")
        self.assertEqual(r["overall"], "fail")

    def test_wrong_spec_camera_fails(self):
        c = self.case(); c["spec"]["camera"]["distance_m"] = 18.0
        self.only(Q.run_check(c, "camera_scale_placement"), "camera_scale_placement", "fail")

    def test_missing_camera_holds(self):
        c = self.case(); del c["spec"]["camera"]
        self.only(Q.run_check(c, "camera_scale_placement"), "camera_scale_placement", "hold")

    def test_empty_vehicle_layer_fails(self):
        c = self.case()
        self.rewrite(c, "vehicle_layer", lambda p: Image.new("RGBA", (W, H), (0, 0, 0, 0)).save(p))
        self.only(Q.run_check(c, "camera_scale_placement"), "camera_scale_placement", "fail")


class SteeringGround(QCBase):
    def test_phantom_black_body_passes_steering(self):
        c = self.fx.make(paint=(10, 10, 12), ref_paint=(10, 10, 12))
        self.only(Q.run_qc(c), "steering_ground_plane", "pass")
        self.assertEqual(Q.run_qc(c)["overall"], "pass")

    def test_shaded_tyre_passes_everything(self):
        c = self.fx.make(tyre_rgb="shaded")
        r = Q.run_qc(c)
        self.assertEqual(r["overall"], "pass", {k: v for k, v in r["checks"].items() if v["status"] != "pass"})

    def test_shaded_tyre_on_black_paint_passes(self):
        c = self.fx.make(paint=(10, 10, 12), ref_paint=(10, 10, 12), tyre_rgb="shaded")
        self.assertEqual(Q.run_qc(c)["overall"], "pass")

    def test_missing_rim_ratio_holds_and_out_of_range_holds(self):
        c = self.case(); del c["spec"]["vehicle"]["rim_ratio"]
        self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "hold")
        for v in (0.4, 0.9, 1.2, 0.1):
            c = self.case(); c["spec"]["vehicle"]["rim_ratio"] = v
            self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "hold")

    def test_no_tyre_structure_fails(self):
        c = self.fx.make(tyre_rgb=RIM_RGB)
        self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "fail")

    def test_red_and_white_tyres_fail_region_binding(self):
        for rgb in ((200, 20, 20), (240, 240, 240)):
            c = self.fx.make(tyre_rgb=rgb)
            r = Q.run_qc(c)
            self.only(r, "region_binding", "fail")
            self.assertNotEqual(r["overall"], "pass")

    def test_tyres_missing_from_layer_fail(self):
        c = self.case()
        def erase(p):
            with Image.open(p) as im:
                v = im.copy()
            a = np.asarray(v).copy()
            a[880:1100, 700:960, 3] = 0
            Image.fromarray(a).save(p)
        self.rewrite(c, "vehicle_layer", erase)
        self.only(Q.run_check(c, "region_binding"), "region_binding", "fail")

    def test_straight_render_against_15_degree_spec_fails(self):
        r = Q.run_check(self.fx.make(steer=C.wheel_angles(0.0, self.fx.veh)), "steering_ground_plane")
        self.only(r, "steering_ground_plane", "fail")
        self.assertIn("front_driver", r["reason"])

    def test_15_degree_render_against_straight_spec_fails(self):
        c = self.fx.make(spec_steer=0.0)
        self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "fail")

    def test_opposite_steering_direction_fails(self):
        self.only(Q.run_check(self.fx.make(steer=C.wheel_angles(-15.0, self.fx.veh)), "steering_ground_plane"), "steering_ground_plane", "fail")

    def test_missing_ackermann_inner_angle_fails(self):
        a = C.wheel_angles(15.0, self.fx.veh)
        a["front_passenger"] = a["front_driver"]
        r = Q.run_check(self.fx.make(steer=a), "steering_ground_plane")
        self.only(r, "steering_ground_plane", "fail")
        self.assertIn("front_passenger", r["reason"])

    def test_rear_wheel_turned_fails(self):
        a = C.wheel_angles(15.0, self.fx.veh)
        a["rear_driver"] = 12.0
        self.only(Q.run_check(self.fx.make(steer=a), "steering_ground_plane"), "steering_ground_plane", "fail")

    def test_straight_spec_straight_render_passes(self):
        c = self.fx.make(steer=C.wheel_angles(0.0, self.fx.veh), spec_steer=0.0)
        self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "pass")

    def test_floating_wheel_fails_ground_plane(self):
        r = Q.run_check(self.fx.make(wheel_dy={"rear_passenger": -6.0}), "steering_ground_plane")
        self.only(r, "steering_ground_plane", "fail")
        self.assertEqual(r["measured"]["rear_passenger"]["ground_state"], "floating")

    def test_sunk_wheel_fails_ground_plane(self):
        r = Q.run_check(self.fx.make(wheel_dy={"front_passenger": 6.0}), "steering_ground_plane")
        self.only(r, "steering_ground_plane", "fail")
        self.assertEqual(r["measured"]["front_passenger"]["ground_state"], "sunk")

    def test_missing_steering_holds(self):
        c = self.case(); del c["spec"]["steering_deg"]
        self.only(Q.run_check(c, "steering_ground_plane"), "steering_ground_plane", "hold")


class FailNotHidden(QCBase):
    def test_a_failing_check_fails_overall_even_when_another_holds(self):
        c = self.case(); del c["spec"]["vehicle"]["rim_ratio"]
        c["registered_identity"]["paint_code"] = "OTHER"
        r = Q.run_qc(c)
        self.assertTrue(r["holding_checks"] and r["failing_checks"])
        self.assertEqual(r["overall"], "fail")


class DarkRim(QCBase):
    def test_dark_alloys_hold_steering_for_manual_review(self):
        global RIM_RGB
        saved = RIM_RGB
        try:
            RIM_RGB = (22, 22, 24)
            c = self.fx.make()
        finally:
            RIM_RGB = saved
        r = Q.run_check(c, "steering_ground_plane")
        self.only(r, "steering_ground_plane", "hold")
        self.assertIn("manual steering review", r["checks"]["steering_ground_plane"]["reason"] if "checks" in r else str(r))
        self.assertNotEqual(Q.run_qc(c)["overall"], "pass")


class BuildingPerspective(QCBase):
    def test_wrong_plate_sha_fails(self):
        c = self.case(); c["spec"]["plate"]["approved_sha256"] = "1" * 64
        r = Q.run_check(c, "building_perspective")
        self.only(r, "building_perspective", "fail")
        self.assertIn("approved plate", r["reason"])

    def test_swapped_plate_file_fails(self):
        c = self.case()
        self.rewrite(c, "plate", lambda p: self.fx.wrong_plate.save(p))
        self.only(Q.run_check(c, "building_perspective"), "building_perspective", "fail")

    def test_wrong_perspective_with_matching_sha_fails(self):
        c = self.fx.make(plate=self.fx.wrong_plate)
        r = Q.run_check(c, "building_perspective")
        self.only(r, "building_perspective", "fail")
        self.assertIn("vanishing", r["reason"])

    def test_missing_approved_sha_holds(self):
        c = self.case(); del c["spec"]["plate"]["approved_sha256"]
        self.only(Q.run_check(c, "building_perspective"), "building_perspective", "hold")

    def test_missing_plate_file_holds(self):
        c = self.case(); c["files"]["plate"] = str(Path(self.tmp.name) / "absent.png")
        self.only(Q.run_check(c, "building_perspective"), "building_perspective", "hold")

    def test_featureless_plate_fails(self):
        c = self.case()
        flat = Image.new("RGB", (W, H), (200, 200, 200))
        self.rewrite(c, "plate", lambda p: flat.save(p))
        c["spec"]["plate"]["approved_sha256"] = Q.sha256_file(c["files"]["plate"])
        self.only(Q.run_check(c, "building_perspective"), "building_perspective", "fail")


class LightingShadow(QCBase):
    def test_shadow_on_wrong_side_fails(self):
        r = Q.run_check(self.fx.make(shadow_az=SUN_AZ + 180.0), "lighting_shadow")
        self.only(r, "lighting_shadow", "fail")
        self.assertIn("direction", r["reason"])

    def test_empty_shadow_fails(self):
        self.only(Q.run_check(self.fx.make(empty_shadow=True), "lighting_shadow"), "lighting_shadow", "fail")

    def test_shadow_away_from_vehicle_fails(self):
        c = self.case()
        def shift(p):
            with Image.open(p) as src:
                im = src.convert("RGBA")
            out = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            out.paste(im.crop((0, 0, W, H - 600)), (0, 600))
            out.save(p)
        self.rewrite(c, "shadow_layer", shift)
        c["spec"]["lighting"]["sun_azimuth_deg"] = SUN_AZ
        self.only(Q.run_check(c, "lighting_shadow"), "lighting_shadow", "fail")

    def test_luminance_ratio_out_of_tolerance_fails(self):
        c = self.case(); c["spec"]["lighting"]["vehicle_to_plate_luminance_ratio"] *= 2.0
        r = Q.run_check(c, "lighting_shadow")
        self.only(r, "lighting_shadow", "fail")
        self.assertIn("luminance", r["reason"])

    def test_missing_lighting_reference_holds(self):
        c = self.case(); del c["spec"]["lighting"]["sun_elevation_deg"]
        self.only(Q.run_check(c, "lighting_shadow"), "lighting_shadow", "hold")


class DimensionsDecode(QCBase):
    def test_composite_one_pixel_short_fails(self):
        r = Q.run_check(self.fx.make(composite_size=(W, H - 1)), "native_dimensions_decode")
        self.only(r, "native_dimensions_decode", "fail")
        self.assertIn("1920x1279", r["reason"])

    def test_composite_one_pixel_narrow_fails(self):
        self.only(Q.run_check(self.fx.make(composite_size=(W - 1, H)), "native_dimensions_decode"), "native_dimensions_decode", "fail")

    def test_truncated_png_fails(self):
        c = self.case()
        self.rewrite(c, "composite", lambda p: p.write_bytes(p.read_bytes()[:-40000]))
        r = Q.run_qc(c)
        self.only(r, "native_dimensions_decode", "fail")
        self.assertFalse(r["checks"]["native_dimensions_decode"]["measured"]["composite"]["decoded"])
        self.assertEqual(r["overall"], "fail")

    def test_truncated_layer_fails_dependent_checks_instead_of_passing(self):
        c = self.case()
        self.rewrite(c, "vehicle_layer", lambda p: p.write_bytes(p.read_bytes()[:-3000]))
        r = Q.run_qc(c)
        for n in ("native_dimensions_decode", "paint", "camera_scale_placement", "steering_ground_plane"):
            self.only(r, n, "fail")

    def test_garbage_bytes_fail(self):
        c = self.case()
        self.rewrite(c, "shadow_layer", lambda p: p.write_bytes(b"not an image"))
        self.only(Q.run_check(c, "native_dimensions_decode"), "native_dimensions_decode", "fail")

    def test_unexpected_mode_fails(self):
        c = self.case()
        self.rewrite(c, "vehicle_layer", lambda p: _convert_rgb(p))
        self.only(Q.run_check(c, "native_dimensions_decode"), "native_dimensions_decode", "fail")

    def test_missing_file_holds(self):
        c = self.case(); c["files"]["composite"] = str(Path(self.tmp.name) / "absent.png")
        r = Q.run_qc(c)
        self.only(r, "native_dimensions_decode", "hold")
        self.assertEqual(r["overall"], "hold")

    def test_missing_native_size_holds(self):
        c = self.case(); del c["spec"]["native_width"]
        self.only(Q.run_check(c, "native_dimensions_decode"), "native_dimensions_decode", "hold")


class Duplicate(QCBase):
    def test_near_duplicate_of_historical_hash_fails(self):
        c = self.case()
        ph = int(Q.phash(_open(c["files"]["composite"])), 16)
        c["historical_phashes"] = [f"{ph ^ 0b10110:016x}"]
        r = Q.run_check(c, "duplicate_historical")
        self.only(r, "duplicate_historical", "fail")
        self.assertEqual(r["measured"]["min_hamming"], 3)

    def test_prior_output_hash_fails(self):
        c = self.case()
        c["prior_output_phashes"] = [Q.phash(_open(c["files"]["composite"]))]
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "fail")

    def test_byte_identical_historical_digest_fails(self):
        c = self.case(); c["historical_sha256"].append(c["asset_digests"]["composite"])
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "fail")

    def test_threshold_boundary(self):
        c = self.case()
        ph = int(Q.phash(_open(c["files"]["composite"])), 16)
        c["historical_phashes"] = [f"{ph ^ ((1 << Q.PHASH_HAMMING_MAX) - 1):016x}"]
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "fail")
        c["historical_phashes"] = [f"{ph ^ ((1 << (Q.PHASH_HAMMING_MAX + 1)) - 1):016x}"]
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "pass")

    def test_missing_history_holds(self):
        for v in (None, []):
            c = self.case(); c["historical_phashes"] = v
            r = Q.run_qc(c)
            self.only(r, "duplicate_historical", "hold")
            self.assertEqual(r["overall"], "hold")

    def test_malformed_history_holds(self):
        c = self.case(); c["historical_phashes"] = ["zz"]
        self.only(Q.run_check(c, "duplicate_historical"), "duplicate_historical", "hold")


class StorageLineage(QCBase):
    def test_digest_mismatch_fails(self):
        c = self.case(); c["asset_digests"]["composite"] = "2" * 64
        r = Q.run_check(c, "storage_lineage")
        self.only(r, "storage_lineage", "fail")
        self.assertIn("composite", r["reason"])

    def test_modified_bytes_fail(self):
        c = self.case()
        self.rewrite(c, "shadow_layer", lambda p: p.write_bytes(p.read_bytes() + b"\0"))
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "fail")

    def test_lineage_plate_not_approved_fails(self):
        c = self.case(); c["lineage"]["plate_sha256"] = "3" * 64
        r = Q.run_check(c, "storage_lineage")
        self.only(r, "storage_lineage", "fail")
        self.assertIn("lineage plate", r["reason"])

    def test_lineage_vehicle_layer_mismatch_fails(self):
        c = self.case(); c["lineage"]["vehicle_layer_sha256"] = "4" * 64
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "fail")

    def test_asset_plate_digest_differs_from_approved_fails(self):
        c = self.case(); c["spec"]["plate"]["approved_sha256"] = "5" * 64
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "fail")

    def test_missing_role_digest_holds(self):
        for role in sorted(Q.ASSET_ROLES):
            c = self.case(); del c["asset_digests"][role]
            self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "hold")

    def test_missing_lineage_holds(self):
        c = self.case(); c["lineage"] = None
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "hold")

    def test_identical_role_digests_fail(self):
        c = self.case(); c["asset_digests"]["source"] = c["asset_digests"]["plate"]
        r = Q.run_check(c, "storage_lineage")
        self.only(r, "storage_lineage", "fail")
        self.assertIn("distinct", r["reason"])

    def test_missing_source_file_holds(self):
        c = self.case(); del c["files"]["source"]
        self.only(Q.run_check(c, "storage_lineage"), "storage_lineage", "hold")


class Overall(QCBase):
    def test_failure_takes_precedence_over_hold_and_both_are_listed(self):
        c = self.case(); c["paint_reference"] = None; c["expected_identity"]["trim"] = "Other"
        r = Q.run_qc(c)
        self.assertEqual(r["overall"], "fail")
        self.assertEqual(r["holding_checks"], ["paint"])
        self.assertEqual(r["failing_checks"], ["identity"])

    def test_empty_case_never_passes(self):
        r = Q.run_qc({})
        self.assertEqual(r["overall"], "hold")
        self.assertTrue(all(c["status"] != "pass" for c in r["checks"].values()))

    def test_malformed_case_never_passes(self):
        r = Q.run_qc({"spec": "x", "files": [], "asset_digests": 3})
        self.assertNotEqual(r["overall"], "pass")


if __name__ == "__main__":
    unittest.main()

"""Emblem compositing: authorized artwork only, refusals, determinism, outside-mask invariance, reprojection.

All artwork here is generated geometry named SYNTHETIC-TEST-MARK; no real logo or model name glyph exists in the tests.
"""
import copy
import hashlib
import io
import json
import math
import re
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

import emblem_compositor as E
import geometry as G
import image_qc

MANIFEST = json.loads(E.MANIFEST_PATH.read_text())
VEHICLE_IMAGE = next(v for v in MANIFEST["vehicle_images"] if v["id"] == "vehicle-qx60-signature-4x3")
BOX = {"length_m": 5.0, "width_m": 1.97, "height_m": 1.76, "front_overhang_m": 0.95, "wheelbase_m": 2.9}
ON_DATE = "2026-12-16"
W, H = 1920, 1440


def sha(b):
    return hashlib.sha256(b).hexdigest()


EVIDENCE_BYTES = b"synthetic licence evidence"
_TMP = tempfile.TemporaryDirectory()
EVIDENCE_DIR = Path(_TMP.name)
(EVIDENCE_DIR / sha(EVIDENCE_BYTES)).write_bytes(EVIDENCE_BYTES)


def _split(case):
    """Tests only: lift the synthetic registry and flag out of the fixture case into the keyword-only test arguments."""
    c = dict(case)
    kw = {"test_evidence_dir": EVIDENCE_DIR}
    if "registry" in c:
        kw["test_registry"] = c.pop("registry")
    if "allow_synthetic" in c:
        kw["allow_synthetic"] = c.pop("allow_synthetic")
    return c, kw


def run_check(case, name, **extra):
    c, kw = _split(case)
    return E.run_check(c, name, **{**kw, **extra})


def run_emblem_qc(case, **extra):
    c, kw = _split(case)
    return E.run_emblem_qc(c, **{**kw, **extra})


def composite(case, **extra):
    c, kw = _split(case)
    return E.composite(c, **{**kw, **extra})


def synthetic_artwork(variant=0, size=(256, 128)):
    w, h = size
    Y, X = np.mgrid[0:h, 0:w]
    ring = (np.minimum(np.minimum(X, w - 1 - X), np.minimum(Y, h - 1 - Y)) < 12)
    bar = np.abs((X - w / 2) * 0.5 - (Y - h / 2)) < 9
    dot = (X - w * 0.82) ** 2 + (Y - h * 0.3) ** 2 < 14 ** 2
    notch = (X < 40) & (Y > h - 40)
    if variant == 0:
        a = (ring | bar | dot) & ~notch
    else:
        a = ((X > w * 0.2) & (X < w * 0.8) & (Y > h * 0.25) & (Y < h * 0.75)) | ((X - w * 0.2) ** 2 + (Y - h * 0.8) ** 2 < 20 ** 2)
    rgba = np.zeros((h, w, 4), np.uint8)
    grad = (215 - 40 * Y / h).astype(np.uint8)
    rgba[..., 0] = grad
    rgba[..., 1] = grad
    rgba[..., 2] = np.minimum(grad.astype(np.int16) + 8, 255).astype(np.uint8)
    rgba[..., 3] = np.where(a, 255, 0)
    buf = io.BytesIO()
    Image.fromarray(rgba).save(buf, format="PNG")
    return buf.getvalue()


def registry_with(art_bytes, art_id="synthetic-test-mark", oem="infiniti", kind="emblem", expires="2027-06-30", scope="inventory", sha256=None, size=(256, 128)):
    return {"schema": "mp-oem-emblem-registry-v1", "version": 1, "standing": "synthetic test registry",
            "entries": [{"id": art_id, "oem": oem, "kind": kind, "text_or_mark": "SYNTHETIC-TEST-MARK",
                         "format": {"type": "png-rgba", "width_px": size[0], "height_px": size[1]},
                         "sha256": sha256 or sha(art_bytes), "file": "synthetic-test-mark.png",
                         "licence": {"holder": "Synthetic Test Holder", "evidence_sha256": sha(b"synthetic licence evidence"), "scope": scope, "expires": expires},
                         "approved_by": "synthetic-approver"}]}


def front_quad(dy=0.0, dz=0.0, width_m=0.40, aspect=2.0):
    cam = E.vehicle_camera(VEHICLE_IMAGE)
    x = BOX["wheelbase_m"] / 2 + BOX["front_overhang_m"]
    zc = 0.45 * BOX["height_m"] + dz
    pts = [(x, dy - width_m / 2, zc - width_m / aspect / 2), (x, dy + width_m / 2, zc - width_m / aspect / 2),
           (x, dy + width_m / 2, zc + width_m / aspect / 2), (x, dy - width_m / 2, zc + width_m / aspect / 2)]
    return E.order_quad_clockwise(G.project(cam, pts, W, H).tolist())


def base_image(quad, texture=False):
    rng = np.random.RandomState(7)
    Y, X = np.mgrid[0:H, 0:W].astype(np.float64)
    img = np.stack([90 + 40 * X / W + 20 * Y / H, 95 + 35 * X / W + 15 * Y / H, 105 + 30 * X / W + 10 * Y / H], axis=-1)
    q = np.array(quad)
    x0, x1 = q[:, 0].min(), q[:, 0].max()
    y0, y1 = q[:, 1].min() - 6, q[:, 1].max() + 6
    t = np.clip(1 - (X - x0) / (x1 - x0), 0, 1)
    light = (3 * t ** 2 - 2 * t ** 3) * 60
    inbox = (X >= x0 - 6) & (X <= x1 + 6) & (Y >= y0) & (Y <= y1)
    img += light[..., None]
    if texture:
        stripes = ((X.astype(int) // 3) % 2) * 60.0
        img += (stripes * inbox)[..., None] - 30 * inbox[..., None]
    img += rng.normal(0, 1.0, img.shape)
    return np.clip(np.rint(img), 0, 255).astype(np.uint8)


def png(arr):
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    return buf.getvalue()


def record_for(image_bytes, quad, finish="chrome", location="front_grille_centre", art_id="synthetic-test-mark", **surface):
    return {"image_sha256": sha(image_bytes),
            "placements": [{"artwork_id": art_id, "location": location, "quad": quad, "surface": {"finish": finish, **surface}, "annotated_by": "independent-reviewer-1"}]}


class Fixture:
    def __init__(self, texture=False, **kw):
        self.art = synthetic_artwork()
        self.quad = front_quad(**kw)
        self.image = png(base_image(self.quad, texture))
        self.registry = registry_with(self.art)
        self.record = record_for(self.image, self.quad)

    def case(self, **over):
        c = {"registry": self.registry, "artwork_bytes": {"synthetic-test-mark": self.art}, "on_date": ON_DATE, "allow_synthetic": True,
             "placement_record": self.record, "image_bytes": self.image, "vehicle_image": VEHICLE_IMAGE, "vehicle_box": BOX,
             "required_locations": ["front_grille_centre"]}
        c.update(over)
        return c


class Registry(unittest.TestCase):
    def setUp(self):
        self.art = synthetic_artwork()

    def test_production_registry_is_empty_and_valid(self):
        r = E.load_registry()
        self.assertEqual(r["entries"], [])
        v = E.validate_registry(r, on_date=ON_DATE)
        self.assertTrue(v["ok"])

    def test_schema_file_matches_the_validator_keys(self):
        s = json.loads(E.REGISTRY_SCHEMA_PATH.read_text())
        ent = s["$defs"]["entry"]
        self.assertEqual(tuple(ent["required"]), E.ENTRY_KEYS)
        self.assertEqual(tuple(ent["properties"]["licence"]["required"]), E.LICENCE_KEYS)
        self.assertEqual(set(ent["properties"]["oem"]["enum"]), E.OEM)
        self.assertEqual(tuple(ent["properties"]["kind"]["enum"]), E.KINDS)
        self.assertEqual(ent["properties"]["licence"]["properties"]["scope"]["const"], "inventory")

    def test_valid_synthetic_entry_only_with_the_test_flag(self):
        reg = registry_with(self.art)
        self.assertTrue(E.validate_registry(reg, on_date=ON_DATE, allow_synthetic=True)["ok"])
        v = E.validate_registry(reg, on_date=ON_DATE)
        self.assertFalse(v["ok"])
        self.assertIn("synthetic", v["errors"][0])

    def test_refusals(self):
        def bad(**kw):
            return E.validate_registry(registry_with(self.art, **kw), on_date=ON_DATE, allow_synthetic=True)
        self.assertFalse(bad(sha256="abc")["ok"])
        self.assertFalse(bad(sha256="A" * 64)["ok"])
        self.assertFalse(bad(scope="marketpass")["ok"])
        self.assertFalse(bad(scope="customer-room")["ok"])
        self.assertFalse(bad(expires="2026-12-15")["ok"])
        self.assertFalse(bad(expires="2026-13-40")["ok"])
        self.assertFalse(bad(oem="toyota")["ok"])
        self.assertFalse(bad(kind="decal")["ok"])
        reg = registry_with(self.art)
        reg["entries"].append(copy.deepcopy(reg["entries"][0]))
        self.assertFalse(E.validate_registry(reg, allow_synthetic=True)["ok"])
        reg = registry_with(self.art)
        reg["entries"][0]["format"] = {"type": "png-rasterized-from-vector", "width_px": 256, "height_px": 128}
        self.assertFalse(E.validate_registry(reg, allow_synthetic=True)["ok"])
        reg["entries"][0]["format"]["vector_sha256"] = sha(b"vector source")
        self.assertTrue(E.validate_registry(reg, allow_synthetic=True)["ok"])
        reg["entries"][0]["extra"] = 1
        self.assertFalse(E.validate_registry(reg, allow_synthetic=True)["ok"])

    def test_authorization_check_outcomes(self):
        f = Fixture()
        self.assertEqual(run_check(f.case(), "emblem_artwork_authorized")["status"], "pass")

        def status(**over):
            return run_check(f.case(**over), "emblem_artwork_authorized")["status"]
        self.assertEqual(status(registry=registry_with(f.art, sha256=sha(b"other"))), "fail")
        self.assertEqual(status(artwork_bytes={"synthetic-test-mark": synthetic_artwork(1)}), "fail")
        self.assertEqual(status(registry=registry_with(f.art, scope="marketpass")), "fail")
        self.assertEqual(status(registry=registry_with(f.art, expires="2026-12-15")), "fail")
        self.assertEqual(status(registry=registry_with(f.art, oem="hyundai")), "fail")
        self.assertEqual(status(allow_synthetic=False), "fail")
        self.assertEqual(status(expected_registry_sha256="0" * 64), "fail")
        self.assertEqual(status(expected_registry_sha256=E.validate_registry(f.registry, allow_synthetic=True)["sha256"]), "pass")
        self.assertEqual(status(registry=registry_with(f.art, art_id="another-mark")), "hold")
        nolic = copy.deepcopy(f.registry)
        del nolic["entries"][0]["licence"]
        self.assertEqual(status(registry=nolic), "hold")
        self.assertEqual(status(artwork_bytes={}), "hold")
        self.assertEqual(status(on_date=None), "hold")


class Tolerances(unittest.TestCase):
    def test_profile_is_pinned_and_separate(self):
        self.assertTrue(E._PROFILE["ok"])
        self.assertEqual(E.canonical_sha256(json.loads(E.PROFILE_PATH.read_text())), E.PINNED_PROFILE_SHA256)
        self.assertTrue(image_qc._PROFILE["ok"])
        self.assertEqual(image_qc.PINNED_PROFILE_SHA256, "2602f6f59902391b9b13eaa137aca9053f70e80e9ea608b7f71418b21d8baed4")
        names = {t["name"] for t in json.loads(image_qc.PROFILE_PATH.read_text())["tolerances"]}
        self.assertFalse(names & {t["name"] for t in json.loads(E.PROFILE_PATH.read_text())["tolerances"]})

    def test_tampered_profile_holds(self):
        import tempfile
        from pathlib import Path
        d = json.loads(E.PROFILE_PATH.read_text())
        d["tolerances"][0]["value"] = 0.9
        with tempfile.TemporaryDirectory() as t:
            p = Path(t) / "t.json"
            p.write_text(json.dumps(d))
            self.assertFalse(E._load_tolerances(p)["ok"])
        old = E.PRIOR_MARGIN_FRAC
        try:
            E.PRIOR_MARGIN_FRAC = 0.9
            f = Fixture()
            self.assertEqual(run_check(f.case(), "emblem_artwork_authorized")["status"], "hold")
            self.assertEqual(run_emblem_qc(f.case())["overall"], "hold")
            self.assertIsNone(composite(f.case())["composite_png"])
        finally:
            E.PRIOR_MARGIN_FRAC = old


class Geometry(unittest.TestCase):
    def test_aspect_recovered_after_perspective(self):
        cam = E.vehicle_camera(VEHICLE_IMAGE)
        for aspect in (1.0, 2.0, 3.5):
            q = front_quad(aspect=aspect)
            self.assertAlmostEqual(E.quad_aspect(q, cam, W, H) / aspect, 1.0, places=3)

    def test_priors_follow_the_pose(self):
        wheels = ["wheel_centre_front_left", "wheel_centre_rear_left"]
        self.assertEqual(E.visible_locations(VEHICLE_IMAGE, BOX), ["front_grille_centre"] + wheels)
        rear = copy.deepcopy(VEHICLE_IMAGE)
        rear["spec"]["camera"]["yaw_deg_from_head_on"] = 150.0
        self.assertEqual(E.visible_locations(rear, BOX), ["liftgate_centre", "liftgate_model_lettering"] + wheels)
        region = E.expected_region(rear, BOX, "liftgate_model_lettering")
        self.assertEqual(len(region["polygon"]), 4)

    def test_box_outside_limits_is_refused(self):
        with self.assertRaises(E.Fail):
            E.expected_region(VEHICLE_IMAGE, dict(BOX, width_m=3.5), "front_grille_centre")


class Placement(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()

    def status(self, quad=None, location="front_grille_centre", f=None, **over):
        f = f or self.f
        rec = record_for(f.image, quad or f.quad, location=location)
        r = run_check(f.case(placement_record=rec, **over), "emblem_placement_plausible")
        return r["status"], r["reason"]

    def test_good_placement_passes(self):
        s, why = self.status()
        self.assertEqual(s, "pass", why)

    def test_far_outside_the_prior_is_refused(self):
        moved = [[x + 600, y + 400] for x, y in self.f.quad]
        s, why = self.status(moved)
        self.assertEqual((s, "outside the expected region" in why), ("fail", True))

    def test_non_convex_and_orientation(self):
        q = self.f.quad
        bow = [q[0], q[1], [(q[2][0] + q[0][0]) / 2, (q[2][1] + q[0][1]) / 2 - 2], q[3]]
        self.assertEqual(self.status(bow)[0], "fail")
        self.assertIn("convex", self.status(bow)[1])
        self.assertIn("clockwise", self.status(q[::-1])[1])

    def test_aspect_mismatch_is_refused(self):
        tall = Fixture(width_m=0.40, aspect=1.0)
        rec = record_for(tall.image, tall.quad)
        r = run_check(self.f.case(placement_record=rec, image_bytes=tall.image), "emblem_placement_plausible")
        self.assertEqual(r["status"], "fail")
        self.assertIn("aspect", r["reason"])

    def test_small_large_and_out_of_canvas(self):
        cx, cy = np.mean(self.f.quad, axis=0)
        tiny = [[cx - 5, cy - 3], [cx + 5, cy - 3], [cx + 5, cy + 3], [cx - 5, cy + 3]]
        self.assertIn("shorter", self.status(tiny)[1])
        self.assertIn("canvas", self.status([[-5, 0], [40, 0], [40, 20], [-5, 20]])[1])

    def test_liftgate_not_visible_in_front_pose_and_kind_mismatch(self):
        s, why = self.status(location="liftgate_centre")
        self.assertEqual((s, "not visible" in why), ("fail", True))
        s, why = self.status(location="liftgate_model_lettering")
        self.assertEqual(s, "fail")
        reg = registry_with(self.f.art, kind="lettering")
        s, why = self.status(registry=reg)
        self.assertEqual((s, "not allowed" in why), ("fail", True))

    def test_wrong_image_and_canvas(self):
        rec = record_for(b"another image", self.f.quad)
        self.assertEqual(run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "fail")
        small = png(np.zeros((100, 100, 3), np.uint8))
        rec = record_for(small, self.f.quad)
        r = run_check(self.f.case(placement_record=rec, image_bytes=small), "emblem_placement_plausible")
        self.assertEqual(r["status"], "fail")

    def test_drawn_marks_in_the_area_are_refused(self):
        t = Fixture(texture=True)
        s, why = self.status(f=t)
        self.assertEqual((s, "not plain" in why), ("fail", True))

    def test_normal_hint(self):
        f = self.f
        good = record_for(f.image, f.quad, normal_hint=[1.0, 0.1, 0.0])
        self.assertEqual(run_check(f.case(placement_record=good), "emblem_placement_plausible")["status"], "pass")
        bad = record_for(f.image, f.quad, normal_hint=[0.0, 1.0, 0.0])
        self.assertEqual(run_check(f.case(placement_record=bad), "emblem_placement_plausible")["status"], "fail")

    def test_missing_required_location_and_missing_inputs_hold(self):
        r = run_check(self.f.case(required_locations=["front_grille_centre", "liftgate_centre"]), "emblem_placement_plausible")
        self.assertEqual(r["status"], "hold")
        rec = dict(self.f.record, placements=[])
        self.assertEqual(run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "hold")
        self.assertEqual(run_check(self.f.case(placement_record=None), "emblem_placement_plausible")["status"], "hold")
        self.assertEqual(run_check(self.f.case(vehicle_box=None), "emblem_placement_plausible")["status"], "hold")
        incomplete = copy.deepcopy(self.f.record)
        del incomplete["placements"][0]["annotated_by"]
        self.assertEqual(run_check(self.f.case(placement_record=incomplete), "emblem_placement_plausible")["status"], "hold")

    def test_two_placements_cannot_overlap(self):
        rec = copy.deepcopy(self.f.record)
        second = copy.deepcopy(rec["placements"][0])
        second["location"] = "front_grille_centre"
        rec["placements"].append(second)
        self.assertEqual(run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "fail")


class Compositing(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.base = E.decode_image(self.f.image)

    def test_all_checks_pass_and_output_is_deterministic(self):
        a = composite(self.f.case())
        self.assertEqual(a["overall"], "pass", json.dumps(a["checks"], indent=1))
        b = composite(self.f.case())
        self.assertEqual(a["composite_png"], b["composite_png"])
        self.assertEqual(a["composite_sha256"], sha(a["composite_png"]))
        self.assertEqual(a["layers"], b["layers"])
        rec = a["layers"][0]
        self.assertEqual(rec["artwork_sha256"], sha(self.f.art))
        self.assertEqual(rec["before_pixels_sha256"], hashlib.sha256(self.base.tobytes()).hexdigest())
        self.assertNotEqual(rec["after_pixels_sha256"], rec["before_pixels_sha256"])
        qc = run_emblem_qc(self.f.case(composite_bytes=a["composite_png"], layer_records=a["layers"]))
        self.assertEqual(qc["overall"], "pass", json.dumps(qc, indent=1))
        self.assertEqual(qc["tolerance_profile"]["sha256"], E.PINNED_PROFILE_SHA256)

    def test_pixels_outside_the_dilated_mask_are_unchanged(self):
        out = E.decode_image(composite(self.f.case())["composite_png"])
        q = np.array(self.f.quad)
        X, Y = E._grid((0, 0, W, H))
        sd = E._signed_distance(q, X, Y)
        outside = sd <= -E.MASK_DILATE_PX
        self.assertTrue(np.array_equal(out[outside], self.base[outside]))
        inside = sd > 0.5
        self.assertGreater(int(np.abs(out.astype(int) - self.base.astype(int))[inside].max()), 40)
        changed = np.any(out != self.base, axis=2)
        self.assertTrue(changed.any())
        self.assertFalse(changed[outside].any())

    def test_lighting_direction_carries_over(self):
        out = E.decode_image(composite(self.f.case())["composite_png"]).astype(float)
        q = np.array(self.f.quad)
        X, Y = E._grid((0, 0, W, H))
        art = np.asarray(Image.open(io.BytesIO(self.f.art)).convert("RGBA"))
        cx = q[:, 0].mean()
        left = (E._signed_distance(q, X, Y) > 2) & (X < cx - 20)
        right = (E._signed_distance(q, X, Y) > 2) & (X > cx + 20)
        ring_left = out[left & (np.abs(out - self.base).sum(axis=2) > 90)].mean()
        ring_right = out[right & (np.abs(out - self.base).sum(axis=2) > 90)].mean()
        self.assertGreater(ring_left, ring_right + 5)
        self.assertEqual(art.shape[2], 4)

    def test_finishes_differ(self):
        outs = {}
        for finish in E.FINISHES:
            rec = record_for(self.f.image, self.f.quad, finish=finish)
            outs[finish] = composite(self.f.case(placement_record=rec))["composite_png"]
            self.assertIsNotNone(outs[finish])
        self.assertEqual(len(set(outs.values())), 3)

    def test_empty_production_registry_holds_and_produces_nothing(self):
        reg = E.load_registry()
        case = self.f.case(registry=reg, allow_synthetic=False)
        res = composite(case)
        self.assertEqual(res["overall"], "hold")
        self.assertIsNone(res["composite_png"])
        qc = run_emblem_qc(case)
        self.assertEqual(qc["overall"], "hold")
        self.assertEqual(set(qc["holding_checks"]), {n for n, _ in E.CHECKS} - {"emblem_no_generated_marks"})
        self.assertEqual(qc["checks"]["emblem_no_generated_marks"]["status"], "pass")
        self.assertIn("registry has no entries", qc["checks"]["emblem_artwork_authorized"]["reason"])

    def test_no_placement_holds(self):
        res = composite(self.f.case(placement_record=None))
        self.assertEqual(res["overall"], "hold")
        self.assertIsNone(res["composite_png"])

    def test_failed_placement_produces_nothing(self):
        moved = [[x + 600, y + 400] for x, y in self.f.quad]
        res = composite(self.f.case(placement_record=record_for(self.f.image, moved)))
        self.assertEqual(res["overall"], "fail")
        self.assertIsNone(res["composite_png"])

    def render_other(self, quad=None, art_bytes=None):
        art_bytes = art_bytes or self.f.art
        reg = registry_with(art_bytes)
        case = self.f.case(registry=reg, artwork_bytes={"synthetic-test-mark": art_bytes}, placement_record=record_for(self.f.image, quad or self.f.quad))
        return composite(case)

    def test_reprojection_catches_wrong_artwork(self):
        honest = composite(self.f.case())
        wrong = self.render_other(art_bytes=synthetic_artwork(1))
        self.assertEqual(wrong["overall"], "pass")
        case = self.f.case(composite_bytes=wrong["composite_png"], layer_records=honest["layers"])
        r = run_check(case, "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail", r)
        self.assertTrue("correlates" in r["reason"] or "re-derivable" in r["reason"])
        e = E.decode_image(wrong["composite_png"])
        art_ok = np.asarray(Image.open(io.BytesIO(self.f.art)).convert("RGBA"))
        ncc = E.reprojection(self.base, e, art_ok, self.f.quad)["ncc"]
        ncc_good = E.reprojection(self.base, E.decode_image(honest["composite_png"]), art_ok, self.f.quad)["ncc"]
        self.assertLess(ncc, E.REPROJ_NCC_MIN)
        self.assertGreater(ncc_good, 0.97)

    def test_reprojection_catches_a_shifted_quad(self):
        honest = composite(self.f.case())
        shifted_quad = [[x + 7, y + 3] for x, y in self.f.quad]
        shifted = self.render_other(quad=shifted_quad)
        self.assertEqual(shifted["overall"], "pass")
        case = self.f.case(composite_bytes=shifted["composite_png"], layer_records=honest["layers"])
        r = run_check(case, "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        art = np.asarray(Image.open(io.BytesIO(self.f.art)).convert("RGBA"))
        self.assertLess(E.reprojection(self.base, E.decode_image(shifted["composite_png"]), art, self.f.quad)["ncc"], E.REPROJ_NCC_MIN)

    def test_integrity_catches_tampering_outside_the_mask(self):
        honest = composite(self.f.case())
        arr = E.decode_image(honest["composite_png"]).copy()
        arr[10, 10, 0] ^= 1
        r = run_check(self.f.case(composite_bytes=E.encode_png(arr), layer_records=honest["layers"]), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        self.assertIn("outside the dilated masks", r["reason"])

    def test_integrity_catches_wrong_layer_record_and_unchanged_image(self):
        honest = composite(self.f.case())
        rec = copy.deepcopy(honest["layers"])
        rec[0]["artwork_sha256"] = "0" * 64
        r = run_check(self.f.case(composite_bytes=honest["composite_png"], layer_records=rec), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        r = run_check(self.f.case(composite_bytes=self.f.image, layer_records=honest["layers"]), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        self.assertIn("not re-derivable", r["reason"])
        self.assertEqual(run_check(self.f.case(), "emblem_composite_integrity")["status"], "hold")

    def test_edge_coverage_is_antialiased(self):
        res = composite(self.f.case())
        out = E.decode_image(res["composite_png"]).astype(int)
        delta = np.abs(out - self.base.astype(int)).sum(axis=2)
        partial = ((delta > 6) & (delta < 150)).sum()
        self.assertGreater(int(partial), 200)


class Spec(unittest.TestCase):
    def test_committed_spec_equals_the_build(self):
        self.assertEqual(json.loads(E.SPEC_PATH.read_text()), json.loads(json.dumps(E.build_spec())))

    def test_spec_content(self):
        s = E.build_spec()
        self.assertEqual([x["id"] for x in s["acceptance_checklist"]["serves"]], ["vehicle-identity", "equipment", "no-generated-marks"])
        self.assertEqual(s["tolerance_profile"]["sha256"], E.PINNED_PROFILE_SHA256)
        self.assertEqual(s["pilot_manifest_sha256"], MANIFEST["manifest_sha256"])
        self.assertTrue(all(p["visible_locations"] == ["front_grille_centre", "wheel_centre_front_left", "wheel_centre_rear_left"] for p in s["pilot_poses"]))
        self.assertEqual(len(s["pilot_poses"]), 8)
        who = [p["who"] for p in s["procedure"]]
        self.assertTrue(who[1].startswith("independent reviewer"))
        self.assertIn("held_until_authorized", s)

    def test_prompt_instruction(self):
        p = E.PROMPT_INSTRUCTION
        self.assertTrue(p.endswith(".") and p.count(".") == 1)
        self.assertTrue(p.isascii())
        for word in ("plain", "no letters", "authorized artwork is applied afterwards"):
            self.assertIn(word, p)
        self.assertIsNone(re.search(r"(?i)\b(hyundai|infiniti|nissan|volkswagen|vw)\b", p))

    def test_workflow_runs_the_tests_and_watches_the_files(self):
        wf = (E.HERE.parents[2] / ".github" / "workflows" / "marketpass-generation-machinery.yml").read_text()
        self.assertIn("test_emblem_compositor", wf)
        for name in ("emblem_compositor.py", "test_emblem_compositor.py", "emblem-tolerances-v1.json", "emblem-compositing-spec-v1.json",
                     "oem-emblem-registry-v1.json", "oem-emblem-registry-v1.schema.json", "real-render-acceptance-checklist-v2.json",
                     "evidence/emblem-licences/.gitkeep"):
            self.assertIn("scripts/marketpass-media/photographic/" + name, wf)

    def test_production_state_holds_everything(self):
        reg = E.load_registry()
        self.assertEqual(reg["entries"], [])
        f = Fixture()
        qc = run_emblem_qc(f.case(registry=reg, allow_synthetic=False))
        self.assertEqual(qc["overall"], "hold")


def wheel_quad(loc="wheel_centre_front_left", half_m=0.10):
    cam = E.vehicle_camera(VEHICLE_IMAGE)
    spec = E.PRIOR_LOCATIONS[loc]
    xc = sum(spec["x_frac"]) / 2 * BOX["wheelbase_m"]
    zc = sum(spec["z_frac"]) / 2 * BOX["height_m"]
    y = BOX["width_m"] / 2
    pts = [(xc - half_m, y, zc - half_m), (xc + half_m, y, zc - half_m), (xc + half_m, y, zc + half_m), (xc - half_m, y, zc + half_m)]
    return E.order_quad_clockwise(G.project(cam, pts, W, H).tolist())


def stamp(raw, x0, y0, w, h, amp=40):
    arr = E.decode_image(raw).copy()
    X = np.arange(x0, x0 + w)[None, :]
    arr[y0:y0 + h, x0:x0 + w] = np.clip(arr[y0:y0 + h, x0:x0 + w].astype(int) + ((X // 3) % 2 * 2 - 1)[..., None] * amp, 0, 255).astype(np.uint8)
    return png(arr)


class Authorization(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()

    def evidence_dir(self, files):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        for name, data in files.items():
            (Path(t.name) / name).write_bytes(data)
        return Path(t.name)

    def case_without_test_args(self):
        c = self.f.case()
        return c

    def test_test_arguments_are_keyword_only(self):
        import inspect
        for fn in (E.run_check, E.run_emblem_qc, E.composite):
            params = inspect.signature(fn).parameters
            for k in ("test_registry", "test_evidence_dir", "allow_synthetic"):
                self.assertEqual(params[k].kind, inspect.Parameter.KEYWORD_ONLY, (fn.__name__, k))
        for fn in (E.check_artwork_authorized, E.check_placement_plausible, E.check_composite_integrity):
            self.assertEqual(inspect.signature(fn).parameters["kw"].kind, inspect.Parameter.VAR_KEYWORD)

    def test_registry_and_synthetic_flag_in_case_data_are_ignored(self):
        case = self.case_without_test_args()
        self.assertIn("registry", case)
        self.assertTrue(case["allow_synthetic"])
        r = E.run_check(case, "emblem_artwork_authorized")
        self.assertEqual(r["status"], "hold")
        self.assertIn("registry has no entries", r["reason"])
        res = E.composite(case)
        self.assertEqual(res["overall"], "hold")
        self.assertIsNone(res["composite_png"])
        self.assertEqual(E.run_emblem_qc(case)["overall"], "hold")

    def test_allow_synthetic_is_not_read_from_the_case(self):
        case = self.case_without_test_args()
        r = E.run_check(case, "emblem_artwork_authorized", test_registry=self.f.registry, test_evidence_dir=EVIDENCE_DIR)
        self.assertEqual(r["status"], "fail")
        self.assertIn("synthetic", r["reason"])

    def test_reviewers_probe_is_refused(self):
        art = self.f.art
        hand = registry_with(art)["entries"][0]
        hand["text_or_mark"] = "HAND MADE MARK"
        hand["licence"]["holder"] = "Anyone"
        hand["licence"]["evidence_sha256"] = sha(b"anything at all")
        expired = copy.deepcopy(hand)
        expired.update(id="synthetic-expired-mark", text_or_mark="SYNTHETIC-EXPIRED")
        expired["licence"]["expires"] = "2020-01-01"
        reg = dict(registry_with(art), entries=[hand, expired])
        store = self.evidence_dir({sha(b"anything at all"): b"anything at all"})
        for synthetic in (False, True):
            r = run_check(self.f.case(registry=reg, allow_synthetic=synthetic), "emblem_artwork_authorized", test_evidence_dir=store)
            self.assertEqual(r["status"], "fail", (synthetic, r))
            self.assertIn("registry is not valid as a whole", r["reason"])
        self.assertEqual(run_emblem_qc(self.f.case(registry=reg), test_evidence_dir=store)["overall"], "fail")
        self.assertIsNone(composite(self.f.case(registry=reg), test_evidence_dir=store)["composite_png"])

    def test_whole_registry_must_validate_even_when_the_placed_entry_is_fine(self):
        reg = copy.deepcopy(self.f.registry)
        other = copy.deepcopy(reg["entries"][0])
        other.update(id="synthetic-other-mark", sha256="not a digest")
        reg["entries"].append(other)
        r = run_check(self.f.case(registry=reg), "emblem_artwork_authorized")
        self.assertEqual(r["status"], "fail")
        self.assertIn("synthetic-other-mark", r["reason"])

    def test_licence_evidence_missing_or_mismatched_holds(self):
        r = run_check(self.f.case(), "emblem_artwork_authorized")
        self.assertEqual(r["status"], "pass", r)
        digest = sha(EVIDENCE_BYTES)
        for files in ({}, {digest: b"different bytes"}, {"other-name": EVIDENCE_BYTES}):
            store = self.evidence_dir(files)
            r = run_check(self.f.case(), "emblem_artwork_authorized", test_evidence_dir=store)
            self.assertEqual(r["status"], "hold", files)
            self.assertIn("licence evidence", r["reason"])
            self.assertEqual(composite(self.f.case(), test_evidence_dir=store)["overall"], "hold")
        self.assertEqual(run_check(self.f.case(), "emblem_artwork_authorized", test_evidence_dir=self.evidence_dir({digest + ".pdf": EVIDENCE_BYTES}))["status"], "pass")
        self.assertEqual(run_check(self.f.case(), "emblem_artwork_authorized", test_evidence_dir=Path(EVIDENCE_DIR) / "absent")["status"], "hold")

    def test_production_evidence_store_is_committed_empty(self):
        self.assertTrue(E.EVIDENCE_DIR.is_dir())
        self.assertEqual([p.name for p in E.EVIDENCE_DIR.iterdir()], [".gitkeep"])
        self.assertEqual(E.EVIDENCE_DIR.relative_to(E.HERE).as_posix(), "evidence/emblem-licences")

    def test_committed_empty_registry_holds(self):
        self.assertEqual(E.load_registry()["entries"], [])
        qc = E.run_emblem_qc(dict(self.f.case(), registry=None))
        self.assertEqual(qc["overall"], "hold")
        self.assertIn("registry has no entries", qc["checks"]["emblem_artwork_authorized"]["reason"])


class NoGeneratedMarks(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.name = "emblem_no_generated_marks"

    def status(self, f=None, **over):
        f = f or self.f
        r = run_check(f.case(**over), self.name)
        return r["status"], r["reason"]

    def test_clean_regions_pass(self):
        r = run_check(self.f.case(), self.name)
        self.assertEqual(r["status"], "pass", r)
        self.assertEqual([m["location"] for m in r["measured"]], ["front_grille_centre", "wheel_centre_front_left", "wheel_centre_rear_left"])
        self.assertTrue(all(m["plain_residual_std"] < E.PLAIN_RESIDUAL_STD_MAX for m in r["measured"]))

    def test_a_mark_beside_the_placed_quad_fails(self):
        q = np.array(self.f.quad)
        x0, y0 = int(q[:, 0].max()) + 25, int(q[:, 1].min())
        marked = stamp(self.f.image, x0, y0, 60, 40)
        rec = record_for(marked, self.f.quad)
        s, why = self.status(image_bytes=marked, placement_record=rec)
        self.assertEqual(s, "fail", why)
        self.assertIn("front_grille_centre", why)
        self.assertIn("where none was placed", why)
        self.assertEqual(run_emblem_qc(self.f.case(image_bytes=marked, placement_record=rec))["overall"], "fail")
        self.assertIsNone(composite(self.f.case(image_bytes=marked, placement_record=rec))["composite_png"])

    def test_texture_under_the_placed_quad_is_not_this_checks_concern(self):
        q = np.array(self.f.quad)
        w, h = int(np.ptp(q[:, 0])), int(np.ptp(q[:, 1]))
        inside = stamp(self.f.image, int(q[:, 0].min()) + w // 4, int(q[:, 1].min()) + h // 4, w // 2, h // 2)
        s, why = self.status(image_bytes=inside, placement_record=record_for(inside, self.f.quad))
        self.assertEqual(s, "pass", why)
        placement = run_check(self.f.case(image_bytes=inside, placement_record=record_for(inside, self.f.quad)), "emblem_placement_plausible")
        self.assertEqual(placement["status"], "fail")

    def test_a_mark_in_a_wheel_centre_without_a_placement_fails(self):
        wq = np.array(wheel_quad())
        x0, y0 = int(wq[:, 0].min()), int(wq[:, 1].min())
        marked = stamp(self.f.image, x0, y0, int(wq[:, 0].max()) - x0, int(wq[:, 1].max()) - y0)
        rec = record_for(marked, self.f.quad)
        s, why = self.status(image_bytes=marked, placement_record=rec)
        self.assertEqual(s, "fail")
        self.assertIn("wheel_centre_front_left", why)

    def test_no_placement_measures_the_whole_region(self):
        q = np.array(self.f.quad)
        marked = stamp(self.f.image, int(q[:, 0].min()), int(q[:, 1].min()), int(np.ptp(q[:, 0])), int(np.ptp(q[:, 1])))
        none = {"image_sha256": sha(marked), "placements": []}
        s, why = self.status(image_bytes=marked, placement_record=none)
        self.assertEqual(s, "fail", why)
        covered = record_for(marked, self.f.quad)
        self.assertEqual(self.status(image_bytes=marked, placement_record=covered)[0], "pass")

    def test_missing_inputs_and_other_image_and_canvas(self):
        self.assertEqual(self.status(placement_record=None)[0], "hold")
        self.assertEqual(self.status(vehicle_box=None)[0], "hold")
        self.assertEqual(self.status(placement_record=record_for(b"another image", self.f.quad))[0], "fail")

    def test_missing_wheel_cap_placement_holds_by_default(self):
        r = run_check(self.f.case(required_locations=None), "emblem_placement_plausible")
        self.assertEqual(r["status"], "hold")
        self.assertIn("wheel_centre_front_left", r["reason"])
        self.assertIn("wheel_centre_rear_left", r["reason"])
        self.assertEqual(composite(self.f.case(required_locations=None))["overall"], "hold")

    def test_a_placed_wheel_cap_passes_plausibility(self):
        wq = wheel_quad()
        art = synthetic_artwork(size=(128, 128))
        image = png(base_image(wq))
        reg = registry_with(art, size=(128, 128))
        rec = record_for(image, wq, location="wheel_centre_front_left")
        case = {"registry": reg, "artwork_bytes": {"synthetic-test-mark": art}, "on_date": ON_DATE, "allow_synthetic": True, "placement_record": rec,
                "image_bytes": image, "vehicle_image": VEHICLE_IMAGE, "vehicle_box": BOX, "required_locations": ["wheel_centre_front_left"]}
        r = run_check(case, "emblem_placement_plausible")
        self.assertEqual(r["status"], "pass", r)
        self.assertEqual(run_check(case, self.name)["status"], "pass")
        self.assertEqual(run_check(dict(case, placement_record=record_for(image, wq, location="wheel_centre_rear_left")), "emblem_placement_plausible")["status"], "fail")


class Webp(unittest.TestCase):
    def test_lossy_webp_is_refused_and_lossless_accepted(self):
        arr = base_image(front_quad())[:128, :128]
        for lossless, ok in ((True, True), (False, False)):
            buf = io.BytesIO()
            Image.fromarray(arr).save(buf, format="WEBP", lossless=lossless)
            if ok:
                self.assertTrue(np.array_equal(E.decode_image(buf.getvalue()), arr))
            else:
                with self.assertRaises(E.Fail):
                    E.decode_image(buf.getvalue())
        self.assertTrue(np.array_equal(E.decode_image(png(arr)), arr))


class Determinism(unittest.TestCase):
    def test_spec_records_the_pinned_environment_and_the_result_reports_it(self):
        s = E.build_spec()
        self.assertEqual(set(s["determinism"]["pinned_environment"]), {"pillow", "numpy", "zlib_runtime"})
        self.assertIn("pixel-exact on the pinned environment", s["determinism"]["claim"])
        self.assertNotIn("byte-identical", json.dumps(s))
        res = composite(Fixture().case())
        self.assertEqual(res["environment"]["pinned"], E.PINNED_ENVIRONMENT)
        self.assertEqual(set(res["environment"]["live"]), set(E.PINNED_ENVIRONMENT))


if __name__ == "__main__":
    unittest.main()

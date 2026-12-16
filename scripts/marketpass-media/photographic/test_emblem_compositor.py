"""Emblem compositing: authorized artwork only, refusals, determinism, outside-mask invariance, reprojection.

All artwork here is generated geometry named SYNTHETIC-TEST-MARK; no real logo or model name glyph exists in the tests.
"""
import copy
import hashlib
import io
import json
import math
import re
import unittest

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
    light = np.clip(1 - (X - x0) / (x1 - x0), 0, 1) * 60
    inbox = (X >= x0 - 6) & (X <= x1 + 6) & (Y >= y0) & (Y <= y1)
    img += (light * inbox)[..., None]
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
             "placement_record": self.record, "image_bytes": self.image, "vehicle_image": VEHICLE_IMAGE, "vehicle_box": BOX}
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
        self.assertEqual(E.run_check(f.case(), "emblem_artwork_authorized")["status"], "pass")

        def status(**over):
            return E.run_check(f.case(**over), "emblem_artwork_authorized")["status"]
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
            self.assertEqual(E.run_check(f.case(), "emblem_artwork_authorized")["status"], "hold")
            self.assertEqual(E.run_emblem_qc(f.case())["overall"], "hold")
            self.assertIsNone(E.composite(f.case())["composite_png"])
        finally:
            E.PRIOR_MARGIN_FRAC = old


class Geometry(unittest.TestCase):
    def test_aspect_recovered_after_perspective(self):
        cam = E.vehicle_camera(VEHICLE_IMAGE)
        for aspect in (1.0, 2.0, 3.5):
            q = front_quad(aspect=aspect)
            self.assertAlmostEqual(E.quad_aspect(q, cam, W, H) / aspect, 1.0, places=3)

    def test_priors_follow_the_pose(self):
        self.assertEqual(E.visible_locations(VEHICLE_IMAGE, BOX), ["front_grille_centre"])
        rear = copy.deepcopy(VEHICLE_IMAGE)
        rear["spec"]["camera"]["yaw_deg_from_head_on"] = 150.0
        self.assertEqual(E.visible_locations(rear, BOX), ["liftgate_centre", "liftgate_model_lettering"])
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
        r = E.run_check(f.case(placement_record=rec, **over), "emblem_placement_plausible")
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
        r = E.run_check(self.f.case(placement_record=rec, image_bytes=tall.image), "emblem_placement_plausible")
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
        self.assertEqual(E.run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "fail")
        small = png(np.zeros((100, 100, 3), np.uint8))
        rec = record_for(small, self.f.quad)
        r = E.run_check(self.f.case(placement_record=rec, image_bytes=small), "emblem_placement_plausible")
        self.assertEqual(r["status"], "fail")

    def test_drawn_marks_in_the_area_are_refused(self):
        t = Fixture(texture=True)
        s, why = self.status(f=t)
        self.assertEqual((s, "not plain" in why), ("fail", True))

    def test_normal_hint(self):
        f = self.f
        good = record_for(f.image, f.quad, normal_hint=[1.0, 0.1, 0.0])
        self.assertEqual(E.run_check(f.case(placement_record=good), "emblem_placement_plausible")["status"], "pass")
        bad = record_for(f.image, f.quad, normal_hint=[0.0, 1.0, 0.0])
        self.assertEqual(E.run_check(f.case(placement_record=bad), "emblem_placement_plausible")["status"], "fail")

    def test_missing_required_location_and_missing_inputs_hold(self):
        r = E.run_check(self.f.case(required_locations=["front_grille_centre", "liftgate_centre"]), "emblem_placement_plausible")
        self.assertEqual(r["status"], "hold")
        rec = dict(self.f.record, placements=[])
        self.assertEqual(E.run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "hold")
        self.assertEqual(E.run_check(self.f.case(placement_record=None), "emblem_placement_plausible")["status"], "hold")
        self.assertEqual(E.run_check(self.f.case(vehicle_box=None), "emblem_placement_plausible")["status"], "hold")
        incomplete = copy.deepcopy(self.f.record)
        del incomplete["placements"][0]["annotated_by"]
        self.assertEqual(E.run_check(self.f.case(placement_record=incomplete), "emblem_placement_plausible")["status"], "hold")

    def test_two_placements_cannot_overlap(self):
        rec = copy.deepcopy(self.f.record)
        second = copy.deepcopy(rec["placements"][0])
        second["location"] = "front_grille_centre"
        rec["placements"].append(second)
        self.assertEqual(E.run_check(self.f.case(placement_record=rec), "emblem_placement_plausible")["status"], "fail")


class Compositing(unittest.TestCase):
    def setUp(self):
        self.f = Fixture()
        self.base = E.decode_image(self.f.image)

    def test_all_checks_pass_and_output_is_deterministic(self):
        a = E.composite(self.f.case())
        self.assertEqual(a["overall"], "pass", json.dumps(a["checks"], indent=1))
        b = E.composite(self.f.case())
        self.assertEqual(a["composite_png"], b["composite_png"])
        self.assertEqual(a["composite_sha256"], sha(a["composite_png"]))
        self.assertEqual(a["layers"], b["layers"])
        rec = a["layers"][0]
        self.assertEqual(rec["artwork_sha256"], sha(self.f.art))
        self.assertEqual(rec["before_pixels_sha256"], hashlib.sha256(self.base.tobytes()).hexdigest())
        self.assertNotEqual(rec["after_pixels_sha256"], rec["before_pixels_sha256"])
        qc = E.run_emblem_qc(self.f.case(composite_bytes=a["composite_png"], layer_records=a["layers"]))
        self.assertEqual(qc["overall"], "pass", json.dumps(qc, indent=1))
        self.assertEqual(qc["tolerance_profile"]["sha256"], E.PINNED_PROFILE_SHA256)

    def test_pixels_outside_the_dilated_mask_are_unchanged(self):
        out = E.decode_image(E.composite(self.f.case())["composite_png"])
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
        out = E.decode_image(E.composite(self.f.case())["composite_png"]).astype(float)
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
            outs[finish] = E.composite(self.f.case(placement_record=rec))["composite_png"]
            self.assertIsNotNone(outs[finish])
        self.assertEqual(len(set(outs.values())), 3)

    def test_empty_production_registry_holds_and_produces_nothing(self):
        reg = E.load_registry()
        case = self.f.case(registry=reg, allow_synthetic=False)
        res = E.composite(case)
        self.assertEqual(res["overall"], "hold")
        self.assertIsNone(res["composite_png"])
        qc = E.run_emblem_qc(case)
        self.assertEqual(qc["overall"], "hold")
        self.assertEqual(set(qc["holding_checks"]), {n for n, _ in E.CHECKS})
        self.assertIn("registry has no entries", qc["checks"]["emblem_artwork_authorized"]["reason"])

    def test_no_placement_holds(self):
        res = E.composite(self.f.case(placement_record=None))
        self.assertEqual(res["overall"], "hold")
        self.assertIsNone(res["composite_png"])

    def test_failed_placement_produces_nothing(self):
        moved = [[x + 600, y + 400] for x, y in self.f.quad]
        res = E.composite(self.f.case(placement_record=record_for(self.f.image, moved)))
        self.assertEqual(res["overall"], "fail")
        self.assertIsNone(res["composite_png"])

    def render_other(self, quad=None, art_bytes=None):
        art_bytes = art_bytes or self.f.art
        reg = registry_with(art_bytes)
        case = self.f.case(registry=reg, artwork_bytes={"synthetic-test-mark": art_bytes}, placement_record=record_for(self.f.image, quad or self.f.quad))
        return E.composite(case)

    def test_reprojection_catches_wrong_artwork(self):
        honest = E.composite(self.f.case())
        wrong = self.render_other(art_bytes=synthetic_artwork(1))
        self.assertEqual(wrong["overall"], "pass")
        case = self.f.case(composite_bytes=wrong["composite_png"], layer_records=honest["layers"])
        r = E.run_check(case, "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail", r)
        self.assertTrue("correlates" in r["reason"] or "re-derivable" in r["reason"])
        e = E.decode_image(wrong["composite_png"])
        art_ok = np.asarray(Image.open(io.BytesIO(self.f.art)).convert("RGBA"))
        ncc = E.reprojection(self.base, e, art_ok, self.f.quad)["ncc"]
        ncc_good = E.reprojection(self.base, E.decode_image(honest["composite_png"]), art_ok, self.f.quad)["ncc"]
        self.assertLess(ncc, E.REPROJ_NCC_MIN)
        self.assertGreater(ncc_good, 0.97)

    def test_reprojection_catches_a_shifted_quad(self):
        honest = E.composite(self.f.case())
        shifted_quad = [[x + 7, y + 3] for x, y in self.f.quad]
        shifted = self.render_other(quad=shifted_quad)
        self.assertEqual(shifted["overall"], "pass")
        case = self.f.case(composite_bytes=shifted["composite_png"], layer_records=honest["layers"])
        r = E.run_check(case, "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        art = np.asarray(Image.open(io.BytesIO(self.f.art)).convert("RGBA"))
        self.assertLess(E.reprojection(self.base, E.decode_image(shifted["composite_png"]), art, self.f.quad)["ncc"], E.REPROJ_NCC_MIN)

    def test_integrity_catches_tampering_outside_the_mask(self):
        honest = E.composite(self.f.case())
        arr = E.decode_image(honest["composite_png"]).copy()
        arr[10, 10, 0] ^= 1
        r = E.run_check(self.f.case(composite_bytes=E.encode_png(arr), layer_records=honest["layers"]), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        self.assertIn("outside the dilated masks", r["reason"])

    def test_integrity_catches_wrong_layer_record_and_unchanged_image(self):
        honest = E.composite(self.f.case())
        rec = copy.deepcopy(honest["layers"])
        rec[0]["artwork_sha256"] = "0" * 64
        r = E.run_check(self.f.case(composite_bytes=honest["composite_png"], layer_records=rec), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        r = E.run_check(self.f.case(composite_bytes=self.f.image, layer_records=honest["layers"]), "emblem_composite_integrity")
        self.assertEqual(r["status"], "fail")
        self.assertIn("not re-derivable", r["reason"])
        self.assertEqual(E.run_check(self.f.case(), "emblem_composite_integrity")["status"], "hold")

    def test_edge_coverage_is_antialiased(self):
        res = E.composite(self.f.case())
        out = E.decode_image(res["composite_png"]).astype(int)
        delta = np.abs(out - self.base.astype(int)).sum(axis=2)
        partial = ((delta > 6) & (delta < 150)).sum()
        self.assertGreater(int(partial), 200)


class Spec(unittest.TestCase):
    def test_committed_spec_equals_the_build(self):
        self.assertEqual(json.loads(E.SPEC_PATH.read_text()), json.loads(json.dumps(E.build_spec())))

    def test_spec_content(self):
        s = E.build_spec()
        self.assertEqual([x["id"] for x in s["acceptance_checklist"]["serves"]], ["vehicle-identity", "equipment"])
        self.assertEqual(s["tolerance_profile"]["sha256"], E.PINNED_PROFILE_SHA256)
        self.assertEqual(s["pilot_manifest_sha256"], MANIFEST["manifest_sha256"])
        self.assertTrue(all(p["visible_locations"] == ["front_grille_centre"] for p in s["pilot_poses"]))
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
                     "oem-emblem-registry-v1.json", "oem-emblem-registry-v1.schema.json"):
            self.assertIn("scripts/marketpass-media/photographic/" + name, wf)

    def test_production_state_holds_everything(self):
        reg = E.load_registry()
        self.assertEqual(reg["entries"], [])
        f = Fixture()
        qc = E.run_emblem_qc(f.case(registry=reg, allow_synthetic=False))
        self.assertEqual(qc["overall"], "hold")


if __name__ == "__main__":
    unittest.main()

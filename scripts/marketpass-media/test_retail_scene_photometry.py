"""Synthetic photometry checks; no real reflections or OEM assets certified."""
import copy
import unittest
from retail_master_registry import review_digest, PROGRAMS
from retail_scene_photometry import (
    REVISION, CHECKS, verify_calibrated_candidate, exposed_shadow_measure,
)
from test_retail_master_registry import fixture, TODAY
from test_retail_locked_compositor import shadow, digest
from retail_locked_compositor import render_candidate
from retail_master_registry import plate_pin


def calibrated_fixture(oem="hyundai", mode="direct"):
    registry, req, inputs, review = fixture(oem)
    plate = registry["plates"][0]
    scene = registry["scenes"][0]
    # A measurable directional shadow, rather than the shorter original
    # ground-contact fixture, exercises the direction threshold itself.
    inputs["shadow_layer"] = shadow((250, 1000, 1650, 1160))
    inputs["composite"] = render_candidate(oem, plate_pin(plate), inputs["plate"],
                                            inputs["vehicle_layer"], inputs["shadow_layer"])
    scene["asset_digests"] = {k: digest(v) for k, v in inputs.items()}
    review["locked_review"]["shadow_sha256"] = scene["asset_digests"]["shadow_layer"]
    review["locked_review"]["scene_review"]["scene_digests"] = {
        k: v for k, v in scene["asset_digests"].items() if k != "shadow_layer"}
    points = [[450, 1048], [1470, 1048]]
    measured = exposed_shadow_measure(inputs["vehicle_layer"], inputs["shadow_layer"], points)
    profile = {"revision": REVISION, "plate_id": plate["id"],
               "plate_sha256": plate["plate_sha256"],
               "reference_patches": {
                   "sky": {"box_px": [10, 10, 30, 30], "median_rgb": [255, 255, 255]},
                   "facade": {"box_px": [40, 200, 60, 220], "median_rgb": [255, 255, 255]},
                   "neutral-reference": {"box_px": [90, 400, 110, 420], "median_rgb": [255, 255, 255]},
                   "pavement": {"box_px": [10, 1150, 30, 1170], "median_rgb": [255, 255, 255]},
               },
               "lighting_mode": mode,
               "cast_shadow_direction_deg": measured["measured_direction_deg"] if mode == "direct" else None,
               "shadow_tolerance_deg": 10 if mode == "direct" else None,
               "calibration_source_sha256": "b"*64, "reviewer": "synthetic-calibration"}
    light_hash = review_digest(profile)
    plate["lighting_reference_sha256"] = light_hash
    scene["lighting_reference_sha256"] = light_hash
    review["lighting_reference_sha256"] = light_hash
    photo = {"revision": REVISION, "scene_id": scene["id"],
             "identity": dict(req["identity"]), "asset_digests": dict(scene["asset_digests"]),
             "lighting_reference_sha256": light_hash, "reviewer": "synthetic-review",
             "checks": {k: True for k in CHECKS}, "contact_points_px": points}
    review["photometry_evidence_sha256"] = review_digest(photo)
    scene["review_evidence_sha256"] = review_digest(review)
    return registry, req, inputs, review, profile, photo


def reseal(registry, review, profile, photo):
    # Synthetic trusted-catalog reseal, not something a runtime client may do.
    h = review_digest(profile)
    registry["plates"][0]["lighting_reference_sha256"] = h
    registry["scenes"][0]["lighting_reference_sha256"] = h
    review["lighting_reference_sha256"] = h
    photo["lighting_reference_sha256"] = h
    review["photometry_evidence_sha256"] = review_digest(photo)
    registry["scenes"][0]["review_evidence_sha256"] = review_digest(review)


def run(args):
    r, q, i, v, p, e = args
    return verify_calibrated_candidate(r, q, TODAY, i, v, p, e)


class PhotometryTests(unittest.TestCase):
    def assert_safe(self, result):
        self.assertFalse(result["delivery_authorized"])
        self.assertFalse(result["production_eligible"])

    def test_four_oems_calibrated_evidence(self):
        for oem in PROGRAMS:
            with self.subTest(oem=oem):
                result = run(calibrated_fixture(oem, "diffuse"))
                self.assertTrue(result["match"])
                self.assertTrue(result["lighting_profile_verified"])
                self.assertTrue(result["photometry_evidence_matched"])
                self.assertEqual(result["photometry_holds"], [])
                self.assertFalse(result["physical_reflections_verified_by_system"])
                self.assert_safe(result)

    def test_direct_shadow_direction(self):
        args = calibrated_fixture()
        result = run(args)
        self.assertTrue(result["photometry_evidence_matched"])
        self.assertEqual(result["photometry_holds"], [])
        self.assert_safe(result)

    def test_wrong_direction_holds_even_with_valid_evidence_hashes(self):
        args = calibrated_fixture()
        r, q, i, v, p, e = args
        p["cast_shadow_direction_deg"] = (p["cast_shadow_direction_deg"]+180)%360
        reseal(r, v, p, e)
        result = run(args)
        self.assertIn("directional-shadow-mismatch", result["photometry_holds"])
        self.assert_safe(result)

    def test_substituted_plate_profile(self):
        args = calibrated_fixture()
        args[4]["plate_sha256"] = "0"*64
        result = run(args)
        self.assertFalse(result["match"])
        self.assert_safe(result)

    def test_wrong_reference_rgb_with_valid_hash(self):
        args = calibrated_fixture()
        r, q, i, v, p, e = args
        p["reference_patches"]["sky"]["median_rgb"] = [0, 0, 0]
        reseal(r, v, p, e)
        self.assertFalse(run(args)["match"])

    def test_bad_patch_coordinates(self):
        for box in ([10, 1000, 30, 1020], [-1, 10, 30, 30], [10, 10, 400, 400], [40, 200, 60, 220]):
            args = calibrated_fixture()
            r, q, i, v, p, e = args
            p["reference_patches"]["sky"]["box_px"] = box
            reseal(r, v, p, e)
            self.assertFalse(run(args)["match"])

    def test_reflection_reviewer_hold(self):
        args = calibrated_fixture()
        r, q, i, v, p, e = args
        e["checks"]["glass-reflections"] = False
        reseal(r, v, p, e)
        result = run(args)
        self.assertIn("glass-reflections", result["photometry_holds"])
        self.assert_safe(result)

    def test_unsealed_review_substitution(self):
        args = calibrated_fixture()
        args[5]["identity"]["wheel_code"] = "unverified"
        self.assertFalse(run(args)["match"])

    def test_missing_profile_and_review(self):
        r, q, i, v, p, e = calibrated_fixture()
        result = verify_calibrated_candidate(r, q, TODAY, i, v)
        self.assertIn("missing-lighting-profile", result["photometry_holds"])
        self.assert_safe(result)
        result = verify_calibrated_candidate(r, q, TODAY, i, v, p)
        self.assertTrue(result["lighting_profile_verified"])
        self.assertIn("missing-photometry-evidence", result["photometry_holds"])
        self.assert_safe(result)

    def test_invalid_contact_points(self):
        for points in ([[0, 0], [1470, 1048]], [[450, 1048], [451, 1048]], [[450, 510], [1470, 1048]]):
            args = calibrated_fixture()
            r, q, i, v, p, e = args
            e["contact_points_px"] = points
            reseal(r, v, p, e)
            self.assertFalse(run(args)["match"])

    def test_diffuse_rejects_invented_direction(self):
        args = calibrated_fixture(mode="diffuse")
        r, q, i, v, p, e = args
        p["cast_shadow_direction_deg"] = 90
        reseal(r, v, p, e)
        self.assertFalse(run(args)["match"])

    def test_missing_material_check(self):
        args = calibrated_fixture()
        r, q, i, v, p, e = args
        del e["checks"]["paint-code-fidelity"]
        reseal(r, v, p, e)
        self.assertFalse(run(args)["match"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""Synthetic framing and pose tests; no real vehicle is certified."""
import hashlib
import io
import unittest

from PIL import Image, ImageDraw
from retail_scene_gate import evaluate, CHECKS, REVISION, TARGET


def png(mode, size, color, box=None):
    im = Image.new(mode, size, color)
    if box is not None:
        ImageDraw.Draw(im).rectangle(box, fill=(100, 110, 120, 255))
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def fixture(box=(280, 510, 1639, 1049)):
    inputs = {
        "source": png("RGB", (640, 480), "gray"),
        "plate": png("RGB", TARGET, "white"),
        "vehicle_layer": png("RGBA", TARGET, (0, 0, 0, 0), box),
        "composite": png("RGB", TARGET, "silver"),
    }
    digests = {k: hashlib.sha256(v).hexdigest() for k, v in inputs.items()}
    ident = {"oem": "infiniti", "model_year": 2027, "model": "fixture",
             "trim": "fixture", "drivetrain": "fixture", "paint_code": "test",
             "roof_paint_code": None}
    review = {"reviewer": "synthetic-review", "scene_digests": dict(digests),
              "identity": dict(ident), "revision": REVISION,
              "checks": {k: True for k in CHECKS},
              "pose": {"building_yaw_deg": 0, "vehicle_yaw_deg_from_head_on": 30,
                       "camera_height_m": 1.25, "lens_equivalent_mm": 70,
                       "wheel_steering_deg": 0, "shadow_azimuth_delta_deg": 0,
                       "view_orientation": "driver-side-front-three-quarter-nose-left"}}
    return ident, inputs, digests, review


class RetailGateTests(unittest.TestCase):
    def test_all_four_brands_no_delivery(self):
        for brand in ("infiniti", "nissan", "hyundai", "volkswagen"):
            ident, inputs, digests, review = fixture()
            ident["oem"] = brand
            review["identity"] = dict(ident)
            result = evaluate(ident, inputs, digests, review)
            self.assertTrue(result["technical_bytes_verified"])
            self.assertEqual(result["pose_holds"], [])
            self.assertEqual(result["review_holds"], [])
            self.assertFalse(result["production_eligible"])
            self.assertFalse(result["delivery_authorized"])

    def test_wrong_placement_size_ground_and_clipping(self):
        for box in ((0, 510, 1359, 1049), (40, 510, 1399, 1049),
                    (600, 510, 1319, 1049), (280, 400, 1639, 800)):
            ident, inputs, digests, _ = fixture(box)
            with self.assertRaises(ValueError):
                evaluate(ident, inputs, digests)

    def test_pose_holds(self):
        for key, val in (("vehicle_yaw_deg_from_head_on", 45),
                         ("wheel_steering_deg", 8), ("building_yaw_deg", 15),
                         ("camera_height_m", 1.6), ("lens_equivalent_mm", 35),
                         ("shadow_azimuth_delta_deg", 20),
                         ("view_orientation", "nose-right")):
            ident, inputs, digests, review = fixture()
            review["pose"][key] = val
            result = evaluate(ident, inputs, digests, review)
            self.assertIn(key, result["pose_holds"])

    def test_missing_visual_review_never_passes(self):
        ident, inputs, digests, _ = fixture()
        result = evaluate(ident, inputs, digests)
        self.assertEqual(set(result["review_holds"]), CHECKS)
        self.assertTrue(result["pose_holds"])

    def test_stale_review_and_digest(self):
        ident, inputs, digests, review = fixture()
        review["revision"] = "obsolete"
        with self.assertRaises(ValueError):
            evaluate(ident, inputs, digests, review)
        digests["plate"] = "0" * 64
        with self.assertRaises(ValueError):
            evaluate(ident, inputs, digests)

    def test_reflection_rejection(self):
        ident, inputs, digests, review = fixture()
        review["checks"]["reflection-coherence"] = False
        result = evaluate(ident, inputs, digests, review)
        self.assertIn("reflection-coherence", result["review_holds"])

    def test_wrong_canvas(self):
        ident, inputs, digests, _ = fixture()
        inputs["plate"] = png("RGB", (1920, 1080), "white")
        digests["plate"] = hashlib.sha256(inputs["plate"]).hexdigest()
        with self.assertRaises(ValueError):
            evaluate(ident, inputs, digests)


if __name__ == "__main__":
    unittest.main()

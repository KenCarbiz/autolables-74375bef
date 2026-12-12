"""Synthetic reference drift tests and pinned physical-evidence arithmetic."""
import io
import json
import unittest
from pathlib import Path
from PIL import Image
from retail_reference_drift import compare_reference_pair

def png(size=(16, 16), change=None, color=(70, 80, 90)):
    im = Image.new("RGB", size, color)
    if change is not None:
        im.putpixel(change, (71, 100, 90))
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()

class ReferenceDriftTests(unittest.TestCase):
    def test_exact_unchanged(self):
        data = png()
        r = compare_reference_pair(data, data, {"facade": [0, 0, 16, 8]})
        self.assertTrue(r["sampled_regions_unchanged"])
        self.assertEqual(r["regions"]["facade"]["changed_pixels"], 0)
        self.assertFalse(r["approved"])
        self.assertFalse(r["production_eligible"])
        self.assertFalse(r["delivery_authorized"])

    def test_one_pixel_drift(self):
        r = compare_reference_pair(png(), png(change=(1, 1)),
                                   {"facade": [0, 0, 4, 4], "sky": [8, 8, 12, 12]})
        self.assertFalse(r["sampled_regions_unchanged"])
        self.assertEqual(r["regions"]["facade"]["changed_pixels"], 1)
        self.assertEqual(r["regions"]["facade"]["changed_percent"], 6.25)
        self.assertEqual(r["regions"]["facade"]["mean_absolute_channel_delta"], 0.4375)
        self.assertEqual(r["regions"]["facade"]["pixels_any_channel_delta_gt_10_percent"], 6.25)
        self.assertEqual(r["regions"]["sky"]["changed_pixels"], 0)

    def test_geometry_and_invalid_regions_rejected(self):
        with self.assertRaises(ValueError):
            compare_reference_pair(png(), png((32, 16)), {"facade": [0, 0, 4, 4]})
        for box in ([0, 0, 17, 16], [-1, 0, 4, 4], [0, 0, 0, 4], [0., 0, 4, 4]):
            with self.assertRaises(ValueError):
                compare_reference_pair(png(), png(), {"facade": box})

    def test_corrupt_rejected(self):
        with self.assertRaises(ValueError):
            compare_reference_pair(b"not a png", png(), {"facade": [0, 0, 4, 4]})

    def test_physical_evidence_arithmetic_and_hold(self):
        # This tests committed evidence consistency, NOT physical files in CI.
        data = json.loads(Path(__file__).with_name("hyundai-physical-certification-01.json").read_text())
        for r in data["background_comparison"]["regions"].values():
            l, t, rr, b = r["box_px"]
            self.assertEqual(r["pixel_count"], (rr-l)*(b-t))
            self.assertEqual(r["changed_percent"], round(100*r["changed_pixels"]/r["pixel_count"], 4))
        self.assertEqual(data["background_comparison"]["regions"]["upper_facade"]["changed_pixels"], 162238)
        self.assertFalse(data["background_comparison"]["sampled_regions_unchanged"])
        self.assertFalse(data["architecture_reference"]["exact_factory_dimensions_verified"])
        self.assertFalse(data["vehicle_pilot_target"]["exact_identity_verified"])
        self.assertFalse(data["original_bytes_committed"])
        self.assertFalse(data["remote_bytes_verified"])
        self.assertFalse(data["approved"])
        self.assertFalse(data["production_eligible"])

if __name__ == "__main__":
    unittest.main(verbosity=2)

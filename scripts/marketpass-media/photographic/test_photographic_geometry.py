import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
import compositions as C  # noqa: E402
import validate_originals as V  # noqa: E402


class Geometry(unittest.TestCase):
    def test_roofline_angle_independent_of_point_order(self):
        a, b = (100, 400), (900, 200)
        self.assertAlmostEqual(G.image_line_angle(a, b), G.image_line_angle(b, a))
        self.assertGreater(G.image_line_angle(a, b), 0)
        self.assertLess(G.image_line_angle((100, 200), (900, 400)), 0)

    def test_ackermann_inner_steeper_and_straight_zero(self):
        self.assertEqual(C.ackermann(0, 2.9, 1.7), (0.0, 0.0))
        for st in C.STEERING_CANDIDATES:
            o, i = C.ackermann(st, 2.9, 1.7)
            self.assertEqual(o, st)
            self.assertGreater(i, o)
            # both front wheels point at one turn centre on the rear-axle line
            r_outer = 2.9 / math.tan(math.radians(o)); r_inner = 2.9 / math.tan(math.radians(i))
            self.assertAlmostEqual(r_outer - r_inner, 1.7, places=6)

    def test_vertical_framing_is_a_pure_translation(self):
        cam = {"azimuth_deg": 27.0, "camera_height_m": 1.1, "distance_m": 18.0, "focal_mm": 70.0, "pitch_deg": 0.0, "shift_x": 0.0, "shift_y": 0.1}
        pts = [[0, 0, 0], [2, 1, 0.5], [-3, -1, 1.8], [-10, -20, 6]]
        a = G.project(cam, pts, 1920, 1080)
        b = G.project(dict(cam, shift_y=0.25), pts, 1920, 1080)
        d = b - a
        self.assertTrue(np.allclose(d[:, 0], 0)); self.assertTrue(np.allclose(d[:, 1], d[0, 1]))


class OriginalValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v = V.validate()

    def test_uses_pinned_originals(self):
        refs = G.load_refs()
        items = refs["original_photographic_references"]["items"]
        self.assertEqual(refs["original_photographic_references"]["commit"], "48be5ade1ee711666b77e89a953b2ec308f1454a")
        self.assertTrue(all(len(i["sha256"]) == 64 for i in items))
        self.assertEqual(len(self.v["marketpass"]), 3)
        self.assertEqual(len(self.v["customer_room"]), 2)

    def test_provisional_marketpass_result_is_reported_not_hidden(self):
        s = self.v["summary"]
        # 27 deg / 1.10 m does not reproduce the original QX65 Signature masters
        self.assertTrue(all(x > V.PROPOSED_RMS_FRACTION for x in s["provisional_rms_fraction"]))
        self.assertTrue(all(p > q for p, q in zip(s["provisional_rms_fraction"], s["previous_38deg_rms_fraction"])))

    def test_customer_room_is_independent(self):
        for r in self.v["customer_room"]:
            self.assertNotEqual(r["independent_free_fit"]["azimuth_deg"], 27.0)
            self.assertGreater(r["building"]["projected_roofline_deg"], 0)


class Compositions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        cls.specs, cls.proofs = C.build(cls.dir)

    def test_ten_compositions_and_sheets(self):
        self.assertEqual([s["composition_id"] for s in self.specs], ["MP-01", "MP-02", "MP-03", "MP-04", "CR-01", "CR-02", "RI-01", "RI-02", "RI-03", "RI-04"])
        for f in ("ten-composition-sheet.png", "sport-steering-comparison-sheet.png"):
            self.assertIn(f, self.proofs)

    def test_six_evidence_classes_and_nothing_promoted(self):
        for s in self.specs:
            ev = s["evidence"]
            for k in ("1_original_approved_visual_reference", "2_image_space_measurement", "3_proposed_design_specification", "4_reproduced_virtual_scene_parameter",
                      "5_verified_physical_measurement", "6_independently_approved_photographic_composition"):
                self.assertIn(k, ev)
            self.assertIsNone(ev["5_verified_physical_measurement"]); self.assertIsNone(ev["6_independently_approved_photographic_composition"])
            self.assertFalse(s["production_eligible"]); self.assertEqual(s["approval_status"], "not-approved")

    def test_marketpass_dusk_and_daylight_share_architecture(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"] for s in self.specs}
        for a, b in (("MP-01", "MP-03"), ("MP-02", "MP-04")):
            self.assertEqual(by[a]["camera"], by[b]["camera"])
            self.assertEqual(by[a]["measured_on_proof"]["building_bbox_norm"], by[b]["measured_on_proof"]["building_bbox_norm"])

    def test_marketpass_building_rear_right_roofline_rises_right(self):
        for s in self.specs[:4]:
            m = s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
            self.assertGreater(m["projected_roofline_deg"], 10)
            self.assertGreater(m["building_anchor_norm"][0], m["vehicle_centre_norm"][0] - 0.2)

    def test_right_placement_keeps_perspective(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"] for s in self.specs}
        for a, b in (("MP-03", "MP-04"), ("MP-01", "MP-02")):
            ca, cb = by[a]["camera"], by[b]["camera"]
            for k in ("azimuth_deg", "camera_height_m", "distance_m", "focal_mm", "pitch_deg"):
                self.assertEqual(ca[k], cb[k])
            self.assertAlmostEqual(by[a]["measured_on_proof"]["vehicle_width_norm"], by[b]["measured_on_proof"]["vehicle_width_norm"], places=3)
            self.assertAlmostEqual(by[a]["measured_on_proof"]["projected_roofline_deg"], by[b]["measured_on_proof"]["projected_roofline_deg"], places=2)

    def test_sport_wheels_steer_and_straight_do_not(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]["steering_deg"] for s in self.specs}
        for i in ("RI-01", "RI-03"):
            self.assertEqual(by[i], {"outer": 0.0, "inner": 0.0})
        for i in ("RI-02", "RI-04"):
            self.assertEqual(by[i]["outer"], 15.0)
        st = json.loads((Path(self.dir) / "steering-candidates.json").read_text())
        self.assertEqual(sorted({c["steering_deg"]["outer"] for c in st["candidates"]}), [12.0, 15.0, 20.0, 22.0])

    def test_sky_failures_are_reported_not_fixed_by_moving_the_building(self):
        for s in self.specs:
            e = s["evidence"]["4_reproduced_virtual_scene_parameter"]
            if not e["framing"]["sky_and_controls_compatible"]:
                self.assertFalse(e["measured_on_proof"]["checks"]["sky_at_least_18_percent"])

    def test_customer_room_held(self):
        for s in self.specs:
            if s["destination"] == "customer-room":
                self.assertIn("customer-room-held", s["holds"])


if __name__ == "__main__":
    unittest.main()

"""MarketPASS virtual scene regressions: virtual geometry only, no artwork."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

import marketpass_virtual_scene as m

C = m.load_contract()
V = json.loads(m.PILOT.read_text())["vehicle"]
T = C["cameras"]["marketpass-signature"]["design_targets"]


class Scenes(unittest.TestCase):
    def test_contract_pins_the_governing_commit_and_targets(self):
        self.assertEqual(C["governing_contract"]["commit"], "9fa920f588501a066151f4467d9970898c1a6c1a")
        self.assertEqual((T["yaw_deg_from_head_on"], T["camera_height_m"], T["lens_equivalent_mm"], T["roll_deg"], T["wheel_steering_deg"]), (38, 0.65, 70, 0, 0))

    def test_tampered_contract_is_refused(self):
        for mutate in (lambda c: c["governing_contract"].update(commit="0" * 40),
                       lambda c: c["cameras"]["marketpass-signature"]["design_targets"].update(roll_deg=2),
                       lambda c: c["cameras"]["retail-signature"].update(design_targets=dict(T)),
                       lambda c: c["cameras"]["customer-room"].update(design_targets=dict(T)),
                       lambda c: c.update(approved=True)):
            bad = copy.deepcopy(C); mutate(bad)
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump(bad, f)
            with self.assertRaises(ValueError):
                m.load_contract(f.name)

    def test_every_marketpass_scene_uses_the_design_targets_exactly(self):
        d = m.solve_distance(T, V, 0.56)
        for pid, prof in C["native_profiles"].items():
            if not isinstance(prof, dict):
                continue
            for pl in prof["anchors"]:
                r, cam, _ = m.scene_record(C, "marketpass-angled-dusk", pid, pl, V, d)
                p = r["camera_pose"]
                self.assertEqual((p["azimuth_deg"], p["camera_height_m"], p["focal_mm"], p["pitch_deg"]), (38.0, 0.65, 70.0, 0.0))
                self.assertEqual((r["width"], r["height"]), (prof["width"], prof["height"]))

    def test_placement_is_a_pure_translation_on_every_profile(self):
        d = m.solve_distance(T, V, 0.56)
        for pid, prof in C["native_profiles"].items():
            if isinstance(prof, dict) and "right" in prof["anchors"]:
                dev, shift = m.translation_only(C, "marketpass-angled-daylight", pid, V, d)
                self.assertLess(dev, 1e-6, pid)
                self.assertGreater(shift[0], 0, pid)

    def test_distance_gives_the_same_width_fraction_on_every_canvas(self):
        d = m.solve_distance(T, V, 0.56)
        fr = {pid: m.scene_record(C, "marketpass-angled-dusk", pid, "centered", V, d)[0]["vehicle_width_fraction"]
              for pid, p in C["native_profiles"].items() if isinstance(p, dict)}
        self.assertTrue(all(abs(v - 0.56) < 0.002 for v in fr.values()), fr)

    def test_dusk_has_no_cast_shadow_and_daylight_does(self):
        self.assertIsNone(m.cast_shadow(V, C["backgrounds"]["marketpass-angled-dusk"]["lighting"]))
        sh = m.cast_shadow(V, C["backgrounds"]["marketpass-angled-daylight"]["lighting"])
        self.assertTrue(sh and all(abs(p[2]) < 1e-9 for p in sh))

    def test_shadow_falls_away_from_the_camera(self):
        import numpy as np
        sh = np.array(m.cast_shadow(V, C["backgrounds"]["marketpass-angled-daylight"]["lighting"]))
        self.assertLess(sh[:, 1].min(), -V["track_m"] / 2)

    def test_inventory_scenes_are_labelled_previews(self):
        C2 = copy.deepcopy(C)
        C2["native_profiles"]["inventory-3x2"] = {"width": 1920, "height": 1280, "anchors": {"centered": {"vehicle_x": 0.5, "ground_y": 0.82}}}
        rp = C["cameras"]["retail-signature"]["preview_only"]
        r, _, _ = m.scene_record(C2, "inventory-angled-daylight", "inventory-3x2", "centered", V, m.solve_distance(rp, V, 0.72, 1920, 1280))
        self.assertTrue(r["preview_only"]); self.assertEqual(r["database_profile"], "ri-signature-straight")

    def test_build_is_deterministic_and_reports_failures(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            x, y = m.build(a), m.build(b)
            self.assertEqual(x["proofs"], y["proofs"])
            self.assertIsNone(x["reference_comparison"])
            ultra = [r for r in x["records"] if r["profile"] == "mp-ref02-ultrawide"]
            self.assertTrue(ultra and all("sky_visible" in r["checks"] for r in ultra))
            ev = (Path(a) / "EVIDENCE.md").read_text()
            # every failing check of every record is reported (the 0.61 m design pairing changed which ones fail)
            for r in x["records"]:
                for k, v in r["checks"].items():
                    if not v:
                        self.assertIn(f"FAIL {k}", ev)
            self.assertIn("Independent review packet", (Path(a) / "INDEPENDENT-REVIEW.md").read_text())


    def test_ultrawide_extension_keeps_perspective_and_sky(self):
        with tempfile.TemporaryDirectory() as d:
            u = m.ultrawide_study(d)
            self.assertTrue(u["checks_pass"])
            self.assertLess(u["vehicle_width_fraction"], 0.56)
            self.assertTrue(all(r["sky_fraction_above_facade"] >= 0.18 for r in u["records"]))
            desk, _, _ = m.scene_record(C, "marketpass-angled-dusk", "mp-ref02-desktop", "centered", V, m.solve_distance(T, V, 0.56))
            for r in u["records"]:
                p = r["camera_pose"]
                self.assertEqual((p["azimuth_deg"], p["camera_height_m"], p["distance_m"], p["pitch_deg"]),
                                 (desk["camera_pose"]["azimuth_deg"], desk["camera_pose"]["camera_height_m"], desk["camera_pose"]["distance_m"], 0.0))
                self.assertEqual(r["building"], C["backgrounds"][r["family"]]["building"])

    def test_height_study_needs_the_pinned_reference(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x.png"
            p.write_bytes(b"not the reference")
            with self.assertRaises(ValueError):
                m.height_study(p, d)


if __name__ == "__main__":
    unittest.main()

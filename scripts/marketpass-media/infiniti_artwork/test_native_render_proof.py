"""The native-size proof holds, and each of its checks fails on a planted defect."""
import copy
import unittest
from unittest import mock

import native_render_proof as N
from common import load
from PIL import Image


class Proof(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = load(N.B.SPEC_OUT)

    def test_every_check_passes(self):
        r = N.run(self.spec)
        self.assertEqual([k for k, v in r["checks"].items() if not v], [])
        self.assertTrue(r["passed"])

    def test_a_smaller_canvas_fails_the_size_check(self):
        self.assertFalse(N.run(self.spec, size=(1920, 1088))["checks"]["exact_native_size"])

    def test_a_resize_inside_the_renderer_is_refused(self):
        real = N.draw

        def resampling(g, key, variant, size=N.SIZE):
            pic, mask = real(g, key, variant, (2560, 1440))
            return pic.resize(size), mask
        with mock.patch.object(N, "draw", resampling), self.assertRaisesRegex(AssertionError, "Image.resize"):
            N.run(self.spec)
        self.assertEqual(Image.new("L", (2, 2)).resize((1, 1)).size, (1, 1))

    def test_a_dusk_geometry_change_is_seen(self):
        real = N.draw

        def moved(g, key, variant, size=N.SIZE):
            pic, mask = real(g, key, variant, size)
            if variant == "dusk":
                mask.putpixel((5, 5), 200)
            return pic, mask
        with mock.patch.object(N, "draw", moved):
            self.assertFalse(N.run(self.spec)["checks"]["daylight_and_dusk_geometry_identical"])

    def test_a_moved_right_camera_or_horizon_is_seen(self):
        spec = copy.deepcopy(self.spec)
        spec["master"]["geometry"]["camera_solutions"]["right"]["distance_m"] += 1
        self.assertFalse(N.run(spec)["checks"]["right_is_center_moved_sideways_only"])
        spec = copy.deepcopy(self.spec)
        spec["master"]["geometry"]["framing"]["horizon_y_norm"] = 0.5
        self.assertFalse(N.run(spec)["checks"]["horizon_matches_record"])

    def test_output_that_changes_between_runs_is_seen(self):
        seen = []
        real = N._png
        with mock.patch.object(N, "_png", lambda im: real(im) + bytes([len(seen.append(1) or seen) % 251])):
            self.assertFalse(N.run(self.spec)["checks"]["same_bytes_on_repeat"])


if __name__ == "__main__":
    unittest.main()

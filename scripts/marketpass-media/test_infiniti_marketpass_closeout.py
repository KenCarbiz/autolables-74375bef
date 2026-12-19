"""Regression tests for the read-only closeout projection."""
import copy
import json
import unittest
from pathlib import Path

import infiniti_marketpass_closeout as C

HERE = Path(__file__).resolve().parent


class CloseoutTests(unittest.TestCase):
    def setUp(self):
        self.ledger = json.loads((HERE / "photographic/out/six-layout-authority-v1.json").read_text())
        self.canvas = json.loads((HERE / "out/calibration-canvas-authority-v1.json").read_text())

    def test_scope_and_output(self):
        result = C.project(self.ledger, self.canvas)
        self.assertEqual(result["desktop_output"], [1920, 1080])
        self.assertEqual([v["layout"] for v in result["layouts"]], ["MP-G01", "MP-G02"])
        self.assertEqual([c["id"] for v in result["layouts"] for c in v["compositions"]],
                         ["MP-01", "MP-02", "MP-03", "MP-04"])
        self.assertFalse(result["private_calibration"]["deliverable"])
        self.assertFalse(result["private_calibration"]["counts_toward_coverage"])
        self.assertFalse(result["generation_authorized"])
        self.assertFalse(result["production_activation_authorized"])

    def test_changes_refused(self):
        mutations = [
            lambda l, c: l["marketpass_camera"]["design_target"]["current"]["values"].update(camera_height_m=0.61),
            lambda l, c: l["marketpass_camera"]["design_target"].update(superseded=[]),
            lambda l, c: c["authorities"]["approved_destination_canvases"]["marketpass_desktop"].update(canvas=[2560, 1440]),
            lambda l, c: c["authorities"]["virtual_calibration_canvas"].update(active=True),
            lambda l, c: c["authorities"]["transformation_policy"].update(permitted=["resample"]),
            lambda l, c: c.update(real_dispatch=True),
            lambda l, c: l.update(generation_authorized=True),
            lambda l, c: next(r for r in l["layouts"] if r["id"] == "MP-G01")["compositions"]["MP-01"].update(placement="right"),
        ]
        for i, mutate in enumerate(mutations):
            with self.subTest(i=i):
                l, c = copy.deepcopy(self.ledger), copy.deepcopy(self.canvas)
                mutate(l, c)
                with self.assertRaises(ValueError):
                    C.project(l, c)

    def test_fresh_source_projection(self):
        result = C.build()
        self.assertEqual(result, C.project(self.ledger, self.canvas))


if __name__ == "__main__":
    unittest.main()

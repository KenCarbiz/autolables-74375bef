import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import customer_room_design_targets as DT  # noqa: E402
import marketpass_camera_standard as MC  # noqa: E402
import six_layout_authority as S  # noqa: E402
import visual_authority as VA  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
MP = DT.marketpass_camera(SPECS["MP-01"])
CONTRACT = REG["governing_contract"]["sha256"]


class Targets(unittest.TestCase):
    def test_the_owner_values_are_recorded_as_design_targets_not_measurements(self):
        self.assertEqual(DT.CLASS, "visual-design-target")
        a, b = DT.TARGETS["CR-G01"], DT.TARGETS["CR-G02"]
        self.assertEqual((a["camera_height_m"], a["focal_mm"], a["vehicle_yaw_deg"], a["pitch_deg"], a["roll_deg"], a["vehicle_frame_width_pct"], a["vehicle_frame_width_tolerance_pct"]),
                         (1.25, 55.0, 30.0, 0.6, 0.0, 72.0, 5.0))
        self.assertEqual((b["camera_height_m"], b["focal_mm"], b["vehicle_yaw_deg"], b["pitch_deg"], b["roll_deg"], b["vehicle_frame_width_pct"], b["vehicle_frame_width_tolerance_pct"]),
                         (1.15, 50.0, 24.0, 0.4, 0.0, 70.0, 5.0))
        self.assertIn("owner direction 2026-12-17 20:01", DT.SOURCE)
        self.assertEqual(json.loads((HERE / "customer-room-design-targets-v1.json").read_text()), json.loads(json.dumps(DT.record())))
        self.assertIn("not measurements", DT.record()["standing"])

    def test_the_two_layouts_differ_and_neither_is_the_marketpass_camera(self):
        self.assertEqual(DT.problems(DT.TARGETS, MP), [])
        self.assertNotEqual(DT.TARGETS["CR-G01"]["camera_height_m"], DT.TARGETS["CR-G02"]["camera_height_m"])

    def test_the_marketpass_camera_is_unchanged_across_dusk_and_daylight(self):
        cam = MC.check(SPECS)
        self.assertTrue(cam["uniform"] if "uniform" in cam else not cam["divergences"])
        self.assertEqual((MP["camera_height_m"], MP["focal_mm"], MP["vehicle_yaw_deg"]), (0.65, 70, 38))

    def test_a_customer_room_camera_equal_or_close_to_marketpass_is_refused(self):
        for over in ({}, {"camera_height_m": 0.62}, {"vehicle_yaw_deg": 37.0, "camera_height_m": 0.63, "focal_mm": 71.0}):
            t = copy.deepcopy(DT.TARGETS)
            t["CR-G01"].update({"camera_height_m": MP["camera_height_m"], "focal_mm": MP["focal_mm"], "vehicle_yaw_deg": MP["vehicle_yaw_deg"], "pitch_deg": MP["pitch_deg"] or 0.0})
            t["CR-G01"].update(over)
            self.assertTrue(any("marketpass" in p for p in DT.problems(t, MP)), over)

    def test_identical_customer_room_targets_are_refused(self):
        t = copy.deepcopy(DT.TARGETS)
        t["CR-G02"].update({k: t["CR-G01"][k] for k in DT.CAMERA_KEYS})
        self.assertIn("CR-G01-and-CR-G02-targets-are-the-same-camera", DT.problems(t, MP))

    def test_an_inherited_target_holds_the_layout_at_g6_in_the_ledger(self):
        saved = copy.deepcopy(DT.TARGETS)
        try:
            DT.TARGETS["CR-G01"].update({"camera_height_m": MP["camera_height_m"], "focal_mm": MP["focal_mm"], "vehicle_yaw_deg": MP["vehicle_yaw_deg"], "pitch_deg": MP["pitch_deg"] or 0.0})
            specs, reg, ev = A.full(SPECS, REG)
            lg = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}
            self.assertIn("G6-destination-isolation", lg["CR-G01"]["unmet"]["generation_eligible"])
            self.assertEqual(lg["CR-G01"]["status"], "held")
        finally:
            DT.TARGETS.clear()
            DT.TARGETS.update(saved)

    def test_the_ledger_carries_the_targets_labelled_as_design_targets(self):
        specs, reg, ev = A.full(SPECS, REG)
        lg = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}
        for lid in ("CR-G01", "CR-G02"):
            self.assertEqual(lg[lid]["design_target"]["class"], "visual-design-target")
            self.assertIn("not a measurement", lg[lid]["design_target"]["standing"])
        self.assertNotIn("design_target", lg["MP-G01"])


class Rebinding(unittest.TestCase):
    ANN, REGISTRY, AUTH, FPS = VA.load()

    def test_cr_g01_is_bound_to_the_grid_a_tile_and_calibration_3_is_superseded(self):
        v = VA.evaluate(self.ANN, self.REGISTRY, self.AUTH, self.FPS)
        p = v["CR-G01"]["primary"]
        self.assertEqual((p["image"], p["tile"], p["lighting"]), ("ref-grid-a", "CR-G01", "dusk"))
        self.assertTrue(v["CR-G01"]["bound"])
        self.assertEqual([x["image"] for x in v["CR-G01"]["superseded"]], ["ref-cr-calibration-3"])
        self.assertNotIn("ref-cr-calibration-3", [c["image"] for c in v["CR-G01"]["corroborating"]])
        self.assertTrue(v["_customer_room_identity"]["distinct"], v["_customer_room_identity"])

    def test_the_two_customer_room_tiles_are_pinned_parent_crops_and_distinct_by_every_check(self):
        for lid, t in (("CR-G01", "CR-G01"), ("CR-G02", "CR-G02")):
            meta = self.ANN["images"]["ref-grid-a"]["tiles"][t]
            self.assertEqual(len(meta["bbox_px"]), 4)
        a, b = self.FPS["images"]["ref-grid-a#CR-G01"], self.FPS["images"]["ref-grid-a#CR-G02"]
        self.assertEqual(VA.FP.same_image(a, b), [])
        self.assertNotEqual(a["canonical_pixel_sha256"], b["canonical_pixel_sha256"])

    def test_a_binding_to_a_tile_with_the_wrong_lighting_or_a_mismatched_file_digest_is_refused(self):
        ann = copy.deepcopy(self.ANN)
        ann["visual_authority"]["layouts"]["CR-G01"]["primary"] = {"image": "ref-grid-a", "tile": "CR-G02"}
        v = VA.evaluate(ann, self.REGISTRY, self.AUTH, self.FPS)
        self.assertFalse(v["CR-G01"]["bound"])
        self.assertTrue(any(x.startswith("lighting-") for x in v["CR-G01"]["problems"]))
        fps = copy.deepcopy(self.FPS)
        fps["images"]["ref-grid-a"]["file_sha256"] = "0" * 64
        v = VA.evaluate(self.ANN, self.REGISTRY, self.AUTH, fps)
        self.assertIn("image-fingerprint-file-sha256-differs-from-registry", v["CR-G01"]["problems"])
        self.assertFalse(v["CR-G01"]["bound"])


if __name__ == "__main__":
    unittest.main()

import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import marketpass_camera_standard as MC  # noqa: E402
import six_layout_authority as S  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]
MP = ["MP-01", "MP-02", "MP-03", "MP-04"]


def mut(cid, fn):
    s = copy.deepcopy(SPECS)
    fn(s[cid])
    return s


class StandardCameraTests(unittest.TestCase):
    def test_daylight_and_dusk_bind_to_one_camera_record(self):
        c = MC.check(SPECS)
        self.assertTrue(c["uniform"])
        self.assertEqual(c["bound"], MP)
        self.assertEqual(c["lighting_profiles"], ["daylight", "dusk"])
        digests = {MC.camera_record(SPECS[m])["digest"] for m in MP}
        ids = {MC.camera_record(SPECS[m])["id"] for m in MP}
        self.assertEqual((len(digests), ids), (1, {"mp-locked-straight"}))
        self.assertEqual(c["standard"]["digest"], digests.pop())

    def test_lighting_is_the_only_difference_between_the_variants(self):
        self.assertEqual({SPECS[m]["lighting_profile"] for m in ("MP-01", "MP-02")}, {"dusk"})
        self.assertEqual({SPECS[m]["lighting_profile"] for m in ("MP-03", "MP-04")}, {"daylight"})

    def test_placement_framing_is_identical_across_lighting(self):
        for a, b in (("MP-01", "MP-03"), ("MP-02", "MP-04")):
            ca = SPECS[a]["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"]
            cb = SPECS[b]["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"]
            self.assertEqual(ca, cb)

    def test_any_camera_value_divergence_between_daylight_and_dusk_is_rejected(self):
        for key, val in (("camera_height_m", 0.7), ("vehicle_yaw_deg", 30.0), ("lens_equivalent_mm", 50), ("pitch_deg", 2), ("roll_deg", 1)):
            for cid in ("MP-01", "MP-03"):
                c = MC.check(mut(cid, lambda s: s["evidence"]["3_proposed_design_specification"].__setitem__(key, val)))
                self.assertFalse(c["uniform"], (key, cid))
                self.assertTrue(any(d["kind"] == "camera-record-differs" for d in c["divergences"]))
        for key in ("distance_m", "azimuth_deg", "focal_mm"):
            c = MC.check(mut("MP-04", lambda s: s["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"].__setitem__(key, 1.0)))
            self.assertFalse(c["uniform"], key)

    def test_a_different_camera_id_or_revision_for_one_time_of_day_is_rejected(self):
        self.assertFalse(MC.check(mut("MP-03", lambda s: s.__setitem__("camera_profile_id", "mp-daylight-camera")))["uniform"])
        self.assertFalse(MC.check(mut("MP-01", lambda s: s.__setitem__("camera_revision", "dusk-r2")))["uniform"])

    def test_season_or_time_of_day_camera_override_keys_are_rejected(self):
        for key in ("camera_by_season", "dusk_camera", "seasonal_camera_height", "camera_daylight"):
            c = MC.check(mut("MP-02", lambda s: s.__setitem__(key, {"camera_height_m": 0.5})))
            self.assertTrue(any(d["kind"] == "time-of-day-or-season-camera-override" for d in c["divergences"]), key)
            c = MC.check(mut("MP-02", lambda s: s["evidence"].__setitem__(key, 1)))
            self.assertFalse(c["uniform"], key)

    def test_placement_framing_may_not_differ_between_daylight_and_dusk(self):
        c = MC.check(mut("MP-04", lambda s: s["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"].__setitem__("shift_y", 0.3)))
        self.assertTrue(any(d["kind"] == "placement-framing-differs-across-lighting" for d in c["divergences"]))

    def test_the_ledger_reports_and_holds_on_divergence(self):
        lg = S.build(mut("MP-03", lambda s: s["evidence"]["3_proposed_design_specification"].__setitem__("camera_height_m", 0.9)), REG, NATIVE, CONTRACT)
        self.assertTrue(any(f["kind"] == "marketpass-camera-divergence" and f["layout"] == "MP-G02" for f in lg["findings"]))
        by = {L["id"]: L for L in lg["layouts"]}
        self.assertIn("G8-single-standardized-marketpass-camera", by["MP-G02"]["unmet"]["generation_eligible"])
        self.assertEqual(by["MP-G02"]["status"], "held")
        self.assertFalse(lg["marketpass_camera"]["uniform"])

    def test_committed_ledger_records_the_standard_camera_and_its_digest(self):
        lg = json.loads((HERE / "out" / "six-layout-authority-v1.json").read_text())
        self.assertTrue(lg["marketpass_camera"]["uniform"])
        self.assertEqual(lg["marketpass_camera"]["standard"]["digest"], MC.check(SPECS)["standard"]["digest"])

    def test_customer_room_and_inventory_cameras_are_not_the_marketpass_camera(self):
        mp = MC.camera_record(SPECS["MP-01"])["digest"]
        for cid in ("CR-01", "CR-02", "RI-01", "RI-03"):
            self.assertNotEqual(MC.camera_record(SPECS[cid])["digest"], mp, cid)

    def test_camera_values_are_untouched(self):
        s = SPECS["MP-01"]["evidence"]["3_proposed_design_specification"]
        self.assertEqual((s["camera_height_m"], s["vehicle_yaw_deg"], s["lens_equivalent_mm"]), (0.65, 38.0, 70))


if __name__ == "__main__":
    unittest.main()

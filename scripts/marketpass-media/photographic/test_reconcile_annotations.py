import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import reconcile_annotations as RA  # noqa: E402

DOC, REG, SPECS = RA.load()
OUT = HERE.parent / "out" / "annotation-reconciliation-v1.json"


class Transcription(unittest.TestCase):
    def test_every_row_names_a_registry_image_and_a_known_tile(self):
        ids = {r["id"] for r in REG["references"]}
        for r in DOC["illustrated_values"]:
            self.assertIn(r["image"], ids)
            self.assertIn(r["tile"], DOC["images"][r["image"]]["tiles"])
            self.assertTrue(r["printed"])

    def test_transcription_equals_the_numbers_the_registry_already_records(self):
        self.assertEqual(RA.registry_consistency(DOC, REG), [])

    def test_a_wrong_transcription_is_caught(self):
        d = copy.deepcopy(DOC)
        next(r for r in d["illustrated_values"] if r["image"] == "ref-mp-dusk" and r["parameter"] == "roofline_deg")["value"] = 9.9
        self.assertTrue(RA.registry_consistency(d, REG))

    def test_images_are_labelled_illustrations_with_the_sheet_disclaimers(self):
        self.assertIn("Not certified measurements", " ".join(DOC["images"]["ref-grid-a"]["disclaimers"]))
        self.assertIn("proposal", DOC["standing"] + DOC["visual_authority"]["rule"])


class Reconciliation(unittest.TestCase):
    def setUp(self):
        self.r = RA.reconcile(DOC, REG, SPECS)

    def test_committed_output_is_the_generated_output(self):
        self.assertEqual(json.loads(OUT.read_text()), json.loads(json.dumps(RA.build())))

    def test_hyundai_rows_are_listed_but_never_used(self):
        for p, e in self.r["inventory"].items():
            self.assertEqual((e["status"], e["proposed"]), ("excluded", None))
        for scope in ("marketpass", "customer-room"):
            for e in self.r[scope].values():
                for row in e["rows"]:
                    if (row["image"], row["tile"]) in (("ref-grid-a", "MP-G02"), ("ref-grid-b", "CR-G02")):
                        self.assertFalse(row["used"])

    def test_conflicts_beyond_tolerance_stay_unresolved_without_an_invented_value(self):
        mp = self.r["marketpass"]
        for p in ("roofline_deg", "facade_yaw_deg", "horizon_y_norm", "vehicle_width_pct"):
            self.assertEqual((mp[p]["status"], mp[p]["proposed"]), ("unresolved", None), p)
        self.assertIn(16, mp["facade_yaw_deg"]["conflicting_values"])
        self.assertIn(38.0, mp["facade_yaw_deg"]["conflicting_values"])

    def test_owner_camera_direction_now_agrees_with_the_sheets(self):
        h = self.r["marketpass"]["camera_height_m"]
        self.assertEqual((h["status"], h["proposed"]), ("agreed-within-tolerance", 0.65))
        owner = [r for r in h["rows"] if r["kind"] == "owner-direction-spec"]
        self.assertEqual([r["value"] for r in owner], [0.65])
        self.assertIn("supersedes 0.61 m", owner[0]["printed"])

    def test_agreement_within_tolerance_gives_a_proposal_not_a_measurement(self):
        e = self.r["marketpass"]["focal_mm"]
        self.assertEqual((e["status"], e["proposed"]), ("agreed-within-tolerance", 70))
        self.assertIn("not measured", e["reason"])

    def test_drawn_horizon_conflicts_with_the_printed_horizon(self):
        vals = {r["kind"]: r["value"] for r in self.r["marketpass"]["horizon_y_norm"]["rows"] if r["image"] == "ref-mp-dusk"}
        self.assertLess(abs(vals["drawn-estimate"] - 0.503), 1e-9)
        self.assertGreater(vals["printed"] - vals["drawn-estimate"], 0.04)

    def test_tolerance_changes_the_outcome(self):
        d = copy.deepcopy(DOC)
        for r in d["illustrated_values"]:
            if r["parameter"] == "roofline_deg" and r["layout"].startswith("MP"):
                r["value"] = 7.8
        self.assertEqual(RA.reconcile(d, REG, SPECS)["marketpass"]["roofline_deg"]["status"], "agreed-within-tolerance")


class SameCamera(unittest.TestCase):
    def test_dusk_and_daylight_describe_one_camera(self):
        c = RA.same_camera(DOC, REG, SPECS)
        self.assertEqual(c["conflicts"], [])
        self.assertTrue(c["compared"])
        self.assertTrue(c["specification_camera_uniform"])

    def test_a_dusk_sheet_with_another_camera_height_is_a_conflict(self):
        d = copy.deepcopy(DOC)
        next(r for r in d["illustrated_values"] if r["image"] == "ref-grid-b" and r["tile"] == "MP-G01" and r["parameter"] == "camera_height_m")["value"] = 1.2
        self.assertTrue(RA.same_camera(d, REG, SPECS)["conflicts"])


if __name__ == "__main__":
    unittest.main()

import copy
import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import infiniti_inventory_calibration as F  # noqa: E402

FILE = HERE / "infiniti-inventory-calibration-framework-v1.json"
HY = F.hyundai_pilot_values()
MEASURER, REVIEWER = __import__("authority_fixtures").account("fw-measurer"), __import__("authority_fixtures").account("fw-reviewer")
ACCTS = frozenset({MEASURER, REVIEWER})
PIN = frozenset({__import__("hashlib").sha256(s_["id"].encode()).hexdigest() for s_ in F.build()["slots"]} | {"c" * 64})


def good(sl, name, status="independently_reviewed", value=None, **pv):
    steer = sl["wheel_steering"]
    v = value if value is not None else (0 if name == "front_wheel_steer_deg" and steer == "straight" else (17.5 if name == "front_wheel_steer_deg" else 1.234))
    prov = {"oem": "infiniti", "slot": sl["id"], "original_reference_filename": "originals/inventory-signature/infiniti/x.webp",
            "original_reference_sha256": __import__("hashlib").sha256(sl["id"].encode()).hexdigest(), "measurer": "alice", "independent_reviewer": "bob", "date": "2026-12-20", "measurer_id": MEASURER, "independent_reviewer_id": REVIEWER,
            "rationale": "r", "source": "s"}
    prov.update(pv)
    return {"status": status, "value": v, "provenance": prov}


def filled(fw, layouts=("RI-G01", "RI-G02")):
    fw = copy.deepcopy(fw)
    for s in fw["slots"]:
        if s["layout"] in layouts:
            for n in F.PARAMETERS:
                s["parameters"][n] = good(s, n)
    return fw


class FrameworkShapeTests(unittest.TestCase):
    def test_committed_file_is_the_generated_framework(self):
        self.assertEqual(json.loads(FILE.read_text()), json.loads(json.dumps(F.build())))

    def test_two_backgrounds_times_two_profiles_four_separate_slots(self):
        fw = F.build()
        self.assertEqual(len(fw["slots"]), 4)
        self.assertEqual({(s["background"], s["vehicle_profile"]) for s in fw["slots"]},
                         {(b, p) for b in ("frontal", "off-angle") for p in ("signature-straight", "sport-turned")})
        self.assertEqual({s["wheel_steering"] for s in fw["slots"] if s["vehicle_profile"] == "signature-straight"}, {"straight"})
        self.assertEqual({s["wheel_steering"] for s in fw["slots"] if s["vehicle_profile"] == "sport-turned"}, {"turned"})
        self.assertEqual({s["native_family"] for s in fw["slots"]}, {"classic"})
        self.assertEqual(fw["independence"]["borrowed_from"], None)

    def test_every_value_is_missing_and_nothing_is_certified(self):
        for s in F.build()["slots"]:
            for p in s["parameters"].values():
                self.assertEqual((p["status"], p["value"], p["provenance"]), ("missing", None, None))
        per_layout, slots = F.evaluate(F.build())
        self.assertFalse(any(v["independently_reviewed"] for v in per_layout.values()))
        self.assertFalse(any(v["complete"] for v in slots.values()))

    def test_committed_file_carries_no_hyundai_value_or_source(self):
        text = FILE.read_text().lower()
        framework = json.loads(text)
        blob = json.dumps({k: v for k, v in framework.items() if k not in ("independence", "measurement_procedure", "reference_survey")})
        for t in F.FORBIDDEN_TERMS:
            self.assertNotIn(t, blob)

    def test_procedure_names_inputs_measurer_reviewer_and_reference(self):
        p = F.build()["measurement_procedure"]
        self.assertTrue(p["inputs"] and p["method_requirements"] and p["never"])
        self.assertEqual(set(p["who"]), {"measurer", "independent_reviewer"})
        self.assertIn("original", p["from_which_reference"])

    def test_no_invented_numbers_anywhere(self):
        self.assertFalse(re.search(r'"value": [0-9-]', FILE.read_text()))


class HyundaiRefusalTests(unittest.TestCase):
    def setUp(self):
        self.fw = F.build()
        self.slot = self.fw["slots"][0]

    def refused(self, name, entry):
        return F.refuse(self.slot, name, entry, HY, frozenset(), ACCTS, PIN)

    def test_hyundai_provenance_is_rejected_in_every_field(self):
        for field, val in (("source", "Hyundai Tucson pilot"), ("rationale", "copied from the TUCSON frontal tile"),
                           ("original_reference_filename", "Dealership_Camera_Geometry_Spec_Sheet-1.png"), ("vehicle", "2026 Hyundai Tucson SEL"),
                           ("method", "fit from GDSI evidence"), ("note", "5NMJECDE8TH818500")):
            for status in ("proposed", "measured", "independently_reviewed"):
                e = good(self.slot, "camera_height_m", status, **{field: val})
                self.assertIn("hyundai-provenance", self.refused("camera_height_m", e), (field, status))

    def test_provenance_oem_other_than_infiniti_is_rejected(self):
        self.assertIn("provenance-oem-is-not-infiniti", self.refused("camera_height_m", good(self.slot, "camera_height_m", oem="hyundai")))

    def test_value_equal_to_a_hyundai_pilot_number_is_refused_and_no_attestation_lifts_it(self):
        h = sorted(HY["camera_height_m"])[0]
        e = good(self.slot, "camera_height_m", "measured", value=h)
        self.assertIn("equals-hyundai-pilot-value", self.refused("camera_height_m", e))
        e["provenance"]["attests_not_derived_from_hyundai"] = True
        self.assertIn("equals-hyundai-pilot-value", self.refused("camera_height_m", e))

    def test_hyundai_values_exist_to_compare_against(self):
        self.assertTrue({"camera_height_m", "vehicle_yaw_deg", "lens_equivalent_mm"} <= set(HY))

    def test_a_layout_filled_from_hyundai_never_counts_as_reviewed(self):
        fw = filled(F.build())
        for s in fw["slots"]:
            s["parameters"]["camera_height_m"]["provenance"]["source"] = "Hyundai Tucson pilot measurement"
        per_layout, slots = F.evaluate(fw, HY, frozenset(), ACCTS, PIN)
        self.assertFalse(per_layout["RI-G01"]["independently_reviewed"] or per_layout["RI-G02"]["independently_reviewed"])
        self.assertIn("camera_height_m", next(iter(slots.values()))["refused"])


class SlotRuleTests(unittest.TestCase):
    def setUp(self):
        self.fw = F.build()
        self.straight = next(s for s in self.fw["slots"] if s["vehicle_profile"] == "signature-straight")
        self.turned = next(s for s in self.fw["slots"] if s["vehicle_profile"] == "sport-turned")

    def test_straight_slot_cannot_carry_steering_and_turned_slot_cannot_be_zero(self):
        self.assertIn("steering-on-straight-wheel-slot", F.refuse(self.straight, "front_wheel_steer_deg", good(self.straight, "front_wheel_steer_deg", value=14.0), HY, frozenset(), ACCTS, PIN))
        self.assertIn("zero-steering-on-turned-wheel-slot", F.refuse(self.turned, "front_wheel_steer_deg", good(self.turned, "front_wheel_steer_deg", value=0), HY, frozenset(), ACCTS, PIN))

    def test_a_value_copied_from_another_slot_is_rejected(self):
        e = good(self.turned, "camera_height_m", slot=self.straight["id"])
        self.assertIn("provenance-slot-missing-or-another-slot", F.refuse(self.turned, "camera_height_m", e, HY, frozenset(), ACCTS, PIN))

    def test_status_requirements(self):
        s = self.straight
        self.assertIn("proposed-needs-rationale-and-source", F.refuse(s, "camera_height_m", good(s, "camera_height_m", "proposed", rationale="", source=""), HY, frozenset(), ACCTS, PIN))
        self.assertIn("original-reference-filename-and-sha256-required", F.refuse(s, "camera_height_m", good(s, "camera_height_m", "measured", original_reference_sha256="zz"), HY, frozenset(), ACCTS, PIN))
        self.assertIn("measurer-required", F.refuse(s, "camera_height_m", good(s, "camera_height_m", "measured", measurer=""), HY, frozenset(), ACCTS, PIN))
        self.assertIn("reviewer-is-the-measurer", F.refuse(s, "camera_height_m", good(s, "camera_height_m", independent_reviewer="alice"), HY, frozenset(), ACCTS, PIN))
        self.assertIn("independent-reviewer-required", F.refuse(s, "camera_height_m", good(s, "camera_height_m", independent_reviewer=""), HY, frozenset(), ACCTS, PIN))
        self.assertIn("missing-entry-carries-a-value", F.refuse(s, "camera_height_m", {"status": "missing", "value": 1.0}, HY, frozenset(), ACCTS, PIN))
        self.assertIn("provenance-missing", F.refuse(s, "camera_height_m", {"status": "measured", "value": 1.0}, HY, frozenset(), ACCTS, PIN))

    def test_proposed_never_counts_as_reviewed(self):
        fw = F.build()
        for s in fw["slots"]:
            for n in F.PARAMETERS:
                s["parameters"][n] = good(s, n, "proposed")
        per_layout, _ = F.evaluate(fw, HY, frozenset(), ACCTS, PIN)
        self.assertFalse(any(v["independently_reviewed"] for v in per_layout.values()))

    def test_frontal_slots_do_not_satisfy_the_off_angle_layout(self):
        per_layout, _ = F.evaluate(filled(F.build(), ("RI-G01",)), HY, frozenset(), ACCTS, PIN)
        self.assertTrue(per_layout["RI-G01"]["independently_reviewed"])
        self.assertFalse(per_layout["RI-G02"]["independently_reviewed"])

    def test_one_missing_slot_holds_its_layout(self):
        fw = filled(F.build())
        fw["slots"][0]["parameters"]["horizon_y_norm"] = {"status": "missing", "value": None, "provenance": None}
        per_layout, _ = F.evaluate(fw, HY, frozenset(), ACCTS, PIN)
        self.assertFalse(per_layout["RI-G01"]["independently_reviewed"])
        self.assertTrue(per_layout["RI-G02"]["independently_reviewed"])


class SurveyTests(unittest.TestCase):
    def test_survey_records_that_no_infiniti_inventory_reference_exists_and_slots_stay_missing(self):
        fw = json.loads(FILE.read_text())
        self.assertEqual((fw["reference_survey"]["images_reviewed"], fw["reference_survey"]["infiniti_inventory_references"]), (7, 0))
        self.assertIn("all four slots stay missing", fw["reference_survey"]["blocker"])
        self.assertTrue(all(p["status"] == "missing" for s in fw["slots"] for p in s["parameters"].values()))


class ReviewFixTests(unittest.TestCase):
    def setUp(self):
        self.fw = F.build()
        self.s0 = self.fw["slots"][0]

    def test_deleting_sport_slots_cannot_pass(self):
        fw = filled(F.build())
        fw["slots"] = [s for s in fw["slots"] if s["vehicle_profile"] != "sport-turned"]
        per_layout, _ = F.evaluate(fw, HY, frozenset(), ACCTS, PIN)
        self.assertFalse(any(v["independently_reviewed"] for v in per_layout.values()))
        self.assertTrue(F.slot_set_problems(fw))

    def test_missing_provenance_slot_is_refused(self):
        e = good(self.s0, "camera_height_m")
        del e["provenance"]["slot"]
        self.assertIn("provenance-slot-missing-or-another-slot", F.refuse(self.s0, "camera_height_m", e, HY, frozenset(), ACCTS, PIN))

    def test_blocked_reference_digest_is_refused(self):
        e = good(self.s0, "camera_height_m")
        d = e["provenance"]["original_reference_sha256"]
        self.assertIn("reference-is-an-illustration-historical-or-hyundai-digest", F.refuse(self.s0, "camera_height_m", e, HY, frozenset({d}), ACCTS, PIN))

    def test_reference_digest_reused_across_slots_refused(self):
        fw = filled(F.build())
        for s in fw["slots"]:
            for p in s["parameters"].values():
                p["provenance"]["original_reference_sha256"] = "c" * 64
        per_layout, _ = F.evaluate(fw, HY, frozenset(), ACCTS, PIN)
        self.assertFalse(any(v["independently_reviewed"] for v in per_layout.values()))

    def test_every_parameter_is_checked_against_hyundai_within_tolerance(self):
        for name, vals in HY.items():
            v = sorted(vals)[0]
            e = good(self.s0, name, value=v + 0.0004)
            if name == "front_wheel_steer_deg":
                continue
            self.assertIn("equals-hyundai-pilot-value", F.refuse(self.s0, name, e, HY, frozenset(), ACCTS, PIN), name)

    def test_reviewer_comparison_is_case_and_space_insensitive(self):
        e = good(self.s0, "camera_height_m", independent_reviewer=" ALICE ")
        self.assertIn("reviewer-is-the-measurer", F.refuse(self.s0, "camera_height_m", e, HY, frozenset(), ACCTS, PIN))


if __name__ == "__main__":
    unittest.main()

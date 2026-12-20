import copy
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import authority_fixtures as A  # noqa: E402
import six_layout_authority as S  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]


def kinds(lg, layout):
    return {f["kind"] for f in lg["findings"] if f.get("layout") == layout}


class CurrentStateTests(unittest.TestCase):
    def test_cr_g02_shares_cr_g01_reference_and_is_not_independent(self):
        lg = S.build(SPECS, REG, NATIVE, CONTRACT)
        r1 = SPECS["CR-01"]["evidence"]["1_original_approved_visual_reference"]
        r2 = SPECS["CR-02"]["evidence"]["1_original_approved_visual_reference"]
        self.assertEqual((r1["reference"], r1["sha256"], r1["measurement_id"]), (r2["reference"], r2["sha256"], r2["measurement_id"]))
        for lid in ("CR-G01", "CR-G02"):
            f = next(x for x in lg["findings"] if x.get("layout") == lid and x["kind"] == "customer-room-reference-not-distinct")
            self.assertEqual(f["detail"], ["filename", "sha256", "registry-id", "measurement-record"])
        by = {L["id"]: L for L in lg["layouts"]}
        self.assertIn("G8-distinct-original-reference-evidence", by["CR-G02"]["unmet"]["generation_eligible"])
        self.assertIn("A4-own-reference-and-measurement-not-shared", by["CR-G02"]["unmet"]["independently_approved"])


class IndependenceTests(unittest.TestCase):
    def test_cr_g02_is_not_independently_approved_while_it_shares_the_reference(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"] = copy.deepcopy(specs["CR-01"]["evidence"]["1_original_approved_visual_reference"])
        lg = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}
        self.assertEqual(lg["CR-G02"]["status"], "held")
        self.assertFalse(lg["CR-G02"]["readiness"]["independently_approved"]["achieved"])
        self.assertFalse(lg["CR-G02"]["readiness"]["independently_approved"]["requirements_met"])
        self.assertTrue(lg["MP-G01"]["readiness"]["independently_approved"]["achieved"])

    def test_each_shared_element_alone_is_refused(self):
        for shared in ("reference", "sha256", "measurement_id"):
            specs, reg, ev = A.full(SPECS, REG)
            r1 = specs["CR-01"]["evidence"]["1_original_approved_visual_reference"]
            specs["CR-02"]["evidence"]["1_original_approved_visual_reference"][shared] = r1[shared]
            if shared == "measurement_id":
                pass
            lg = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}
            self.assertEqual(lg["CR-G02"]["status"], "held", shared)

    def test_identical_measurement_content_under_a_new_id_is_refused(self):
        specs, reg, ev = A.full(SPECS, REG)
        reg = copy.deepcopy(reg)
        m1 = next(m for m in reg["original_measurements"] if m["id"] == specs["CR-01"]["evidence"]["1_original_approved_visual_reference"]["measurement_id"])
        clone = dict(copy.deepcopy(m1), id="synthetic-clone")
        reg["original_measurements"].append(clone)
        r2 = specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]
        r2.update({"reference": "synthetic/other.webp", "sha256": "8" * 64, "measurement_id": "synthetic-clone"})
        lg = S.build(specs, reg, NATIVE, CONTRACT, ev)
        f = next(x for x in lg["findings"] if x.get("layout") == "CR-G02" and x["kind"] == "customer-room-reference-not-distinct")
        self.assertEqual(f["detail"], ["measurement-record"])

    def test_distinct_file_sha_and_measurement_satisfy_independence(self):
        specs, reg, ev = A.full(SPECS, REG)
        lg = S.build(specs, reg, NATIVE, CONTRACT, ev)
        self.assertFalse([f for f in lg["findings"] if f["kind"] in ("customer-room-reference-not-distinct", "customer-room-layouts-not-independent")])
        by = {L["id"]: L for L in lg["layouts"]}
        self.assertTrue(by["CR-G02"]["readiness"]["independently_approved"]["achieved"])

    def test_registry_already_pins_a_distinct_candidate_but_it_is_not_bound(self):
        items = {i["id"]: i for i in REG["original_photographic_references"]["items"]}
        self.assertNotEqual(items["orig-cr-qx60-white-dealership"]["sha256"], items["orig-cr-qx80-white-dealership"]["sha256"])
        self.assertEqual(SPECS["CR-02"]["evidence"]["1_original_approved_visual_reference"]["sha256"], items["orig-cr-qx60-white-dealership"]["sha256"])


if __name__ == "__main__":
    unittest.main()

import copy
import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import readiness_states as RS  # noqa: E402
import six_layout_authority as S  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]
OUT = HERE / "out" / "six-layout-authority-v1.json"


def led(specs=None, reg=None, ev=None):
    return S.build(specs or SPECS, reg or REG, NATIVE, CONTRACT, ev)


def by(lg):
    return {L["id"]: L for L in lg["layouts"]}


class ChainTests(unittest.TestCase):
    def test_a_state_needs_its_own_requirements_and_the_previous_state(self):
        ok, no = [RS.req("x", True)], [RS.req("y", False)]
        c = RS.chain({"planned": ok, "generation_eligible": no, "independently_approved": ok, "deliverable": ok})
        self.assertTrue(c["planned"]["achieved"])
        self.assertFalse(c["generation_eligible"]["achieved"])
        self.assertTrue(c["independently_approved"]["requirements_met"])
        self.assertFalse(c["independently_approved"]["achieved"])
        self.assertIn("prerequisite:generation_eligible", c["independently_approved"]["unmet"])
        self.assertFalse(c["deliverable"]["achieved"])
        self.assertIn("prerequisite:independently_approved", c["deliverable"]["unmet"])

    def test_empty_requirement_list_is_never_achieved(self):
        self.assertFalse(RS.chain({s: [] for s in RS.STATES})["planned"]["achieved"])

    def test_parameter_states_are_separate(self):
        self.assertEqual({k: v for k, v in RS.parameter_state("missing").items() if k != "deliverable_note"},
                         {"planned": False, "generation_eligible": False, "independently_approved": False, "deliverable": False})
        p = RS.parameter_state("pinned-reviewed")
        self.assertTrue(p["planned"] and p["generation_eligible"] and not p["independently_approved"])
        self.assertFalse(RS.parameter_state("proposed-design")["generation_eligible"])
        self.assertFalse(RS.parameter_state("verified-physical")["independently_approved"])
        self.assertTrue(RS.parameter_state("independently-certified")["independently_approved"])


class CurrentStateTests(unittest.TestCase):
    def test_all_six_layouts_are_held_with_precise_unmet_requirements(self):
        lg = by(led())
        for lid in A.ALL:
            L = lg[lid]
            self.assertEqual(L["status"], "held")
            self.assertTrue(L["readiness"]["planned"]["achieved"], lid)
            self.assertEqual(L["held_at"], "generation_eligible", lid)
            for s in ("generation_eligible", "independently_approved", "deliverable"):
                self.assertFalse(L["readiness"][s]["achieved"], (lid, s))
            self.assertIn("G1-every-photographic-parameter-at-production-authority", L["unmet"]["generation_eligible"])
            self.assertIn("G5-shadow-reflection-ground-plane-certified", L["unmet"]["generation_eligible"])
            self.assertIn("A1-recorded-approval-with-digest-and-reviewer-per-composition", L["unmet"]["independently_approved"])
            self.assertIn("D1-reviewed-generated-output-exists", L["unmet"]["deliverable"])

    def test_requirements_specific_to_each_destination(self):
        lg = by(led())
        for lid in ("RI-G01", "RI-G02"):
            u = lg[lid]["unmet"]["generation_eligible"]
            self.assertTrue({"G3-geometry-measured-for-this-oem", "G4-steering-measured-on-matching-profile", "G8-infiniti-inventory-calibration-slots-reviewed"} <= set(u))
        for lid in ("CR-G01", "CR-G02"):
            self.assertIn("G8-distinct-original-reference-evidence", lg[lid]["unmet"]["generation_eligible"])
            self.assertIn("G2-native-dimensions-pinned", lg[lid]["unmet"]["generation_eligible"])
        for lid in ("MP-G01", "MP-G02"):
            self.assertNotIn("G8-single-standardized-marketpass-camera", lg[lid]["unmet"]["generation_eligible"])
            self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", lg[lid]["unmet"]["generation_eligible"])

    def test_every_parameter_has_its_own_state_record(self):
        for L in led()["layouts"]:
            self.assertEqual(set(L["parameter_readiness"]), set(S.PARAMETERS))
            self.assertTrue(all(not p["independently_approved"] and not p["deliverable"] for p in L["parameter_readiness"].values()))

    def test_committed_ledger_has_no_ready_wording_and_defines_the_four_states(self):
        text = OUT.read_text()
        self.assertFalse(re.search(r"\bready\b", text, re.I))
        self.assertEqual(json.loads(text)["terminology"]["states"], RS.STATES)
        for f in ("six_layout_authority.py", "readiness_states.py", "surface_acceptance.py", "infiniti_inventory_calibration.py"):
            self.assertFalse(re.search(r"\bready\b", (HERE / f).read_text(), re.I), f)


class ForgeryTests(unittest.TestCase):
    def test_forged_independent_approval_without_generation_eligibility_is_not_deliverable(self):
        specs = copy.deepcopy(SPECS)
        for n, (cid, sp) in enumerate(sorted(specs.items())):
            A.certify(sp, f"{n:02x}a")
        delivery = {"approved_outputs": {lid: 5 for lid in A.ALL}, "activation": {"marketpass": True, "inventory": True, "customer-room": True}}
        lg = by(led(specs, None, {"delivery": delivery, "accounts": A.accounts_for(specs), "roles": {"generator_id": A.GENERATOR, "owner_approval_id": A.OWNER}}))
        for lid in A.ALL:
            L = lg[lid]
            self.assertEqual(L["status"], "held", lid)
            self.assertFalse(L["readiness"]["generation_eligible"]["achieved"], lid)
            self.assertFalse(L["readiness"]["independently_approved"]["achieved"], lid)
            self.assertFalse(L["readiness"]["deliverable"]["achieved"], lid)
            self.assertTrue(L["readiness"]["independently_approved"]["requirements_met"] or lid.startswith("CR"), lid)
            self.assertIn("prerequisite:generation_eligible", L["unmet"]["independently_approved"])
            self.assertIn("prerequisite:independently_approved", L["unmet"]["deliverable"])

    def test_forged_delivery_evidence_alone_does_not_deliver(self):
        delivery = {"approved_outputs": {lid: 9 for lid in A.ALL}, "activation": {"marketpass": True, "inventory": True, "customer-room": True}}
        for L in led(ev={"delivery": delivery})["layouts"]:
            self.assertFalse(L["readiness"]["deliverable"]["achieved"])
            self.assertEqual(L["status"], "held")

    def test_forged_surface_certification_without_the_rest_is_still_held(self):
        ev = {"surface": {lid: {"certified": True, "unmet": []} for lid in A.ALL}}
        for L in led(ev=ev)["layouts"]:
            self.assertEqual(L["status"], "held")
            self.assertNotIn("G5-shadow-reflection-ground-plane-certified", L["unmet"]["generation_eligible"])
            self.assertIn("G1-every-photographic-parameter-at-production-authority", L["unmet"]["generation_eligible"])

    def test_approval_evidence_reused_across_layouts_is_refused(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["MP-01"]["evidence"]["6_independently_approved_photographic_composition"] = copy.deepcopy(
            specs["RI-01"]["evidence"]["6_independently_approved_photographic_composition"])
        lg = by(S.build(specs, reg, NATIVE, CONTRACT, ev))
        self.assertIn("A3-approval-evidence-not-shared-with-another-layout", lg["MP-G01"]["unmet"]["independently_approved"])
        self.assertEqual(lg["MP-G01"]["status"], "held")

    def test_approver_equal_to_reviewer_of_the_measurement_is_refused(self):
        specs, reg, ev = A.full(SPECS, REG)
        e = specs["MP-03"]["evidence"]
        e["6_independently_approved_photographic_composition"]["reviewed_by_id"] = e["5_verified_physical_measurement"]["reviewed_by_id"]
        lg = by(S.build(specs, reg, NATIVE, CONTRACT, ev))
        self.assertIn("A2-approver-separate-from-measurer", lg["MP-G02"]["unmet"]["independently_approved"])
        self.assertEqual(lg["MP-G02"]["status"], "held")


class PositiveControlTests(unittest.TestCase):
    def test_a_complete_synthetic_record_reaches_deliverable_in_order(self):
        specs, reg, ev = A.full(SPECS, REG)
        lg = S.build(specs, reg, NATIVE, CONTRACT, ev)
        for L in lg["layouts"]:
            self.assertEqual(L["status"], "certified", (L["id"], L["unmet"]))
            self.assertTrue(all(L["readiness"][s]["achieved"] for s in RS.STATES))
        self.assertTrue(lg["production_authority"])

    def test_removing_any_one_requirement_holds_that_layout_only(self):
        specs, reg, ev = A.full(SPECS, REG)
        ev["surface"]["RI-G02"] = {"certified": False, "unmet": ["x"]}
        lg = by(S.build(specs, reg, NATIVE, CONTRACT, ev))
        self.assertEqual(lg["RI-G02"]["status"], "held")
        self.assertEqual(lg["RI-G02"]["held_at"], "generation_eligible")
        self.assertEqual(lg["RI-G01"]["status"], "certified")


if __name__ == "__main__":
    unittest.main()

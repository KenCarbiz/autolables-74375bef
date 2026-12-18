import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import infiniti_inventory_calibration as F  # noqa: E402
import six_layout_authority as S  # noqa: E402
import surface_acceptance as SA  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]
ILLUS = sorted(S.registry_digests(REG)[0])


def ledger(specs, reg, ev):
    return {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}


def unmet(L, state):
    return L["unmet"].get(state, [])


class PositiveControl(unittest.TestCase):
    def test_synthetic_non_illustration_non_hyundai_authority_reaches_deliverable(self):
        lg = ledger(*A.full(SPECS, REG))
        self.assertEqual({k: v["status"] for k, v in lg.items()}, {k: "certified" for k in A.ALL})


class G7ByDigest(unittest.TestCase):
    def test_relabelling_an_illustration_does_not_pass_g7(self):
        specs, reg, ev = A.full(SPECS, REG)
        for lid, cid in (("MP-G01", "MP-01"), ("RI-G01", "RI-01")):
            ref = specs[cid]["evidence"]["1_original_approved_visual_reference"]
            ref["sha256"], ref["kind"] = ILLUS[0], "original photograph"
            lg = ledger(specs, reg, ev)[lid]
            self.assertIn("G7-approved-original-reference-not-illustration", unmet(lg, "generation_eligible"))
            self.assertEqual(lg["status"], "held")

    def test_uppercase_digest_of_an_illustration_is_still_an_illustration(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["MP-03"]["evidence"]["1_original_approved_visual_reference"]["sha256"] = " " + ILLUS[0].upper() + " "
        self.assertIn("G7-approved-original-reference-not-illustration", unmet(ledger(specs, reg, ev)["MP-G02"], "generation_eligible"))

    def test_current_repository_references_are_held_at_g7(self):
        lg = ledger(SPECS, REG, None)
        for lid in ("MP-G01", "MP-G02", "RI-G01", "RI-G02"):
            self.assertIn("G7-approved-original-reference-not-illustration", unmet(lg[lid], "generation_eligible"), lid)


class G3ByValue(unittest.TestCase):
    def test_hyundai_values_under_an_infiniti_label_fail_g3(self):
        specs, reg, ev = A.full(SPECS, REG)
        pilot = F.hyundai_pilot_values()
        specs["RI-01"]["evidence"]["3_proposed_design_specification"]["camera_height_m"] = sorted(pilot["camera_height_m"])[0]
        lg = ledger(specs, reg, ev)["RI-G01"]
        self.assertIn("G3-geometry-measured-for-this-oem", unmet(lg, "generation_eligible"))

    def test_values_not_equal_to_the_reviewed_framework_slot_fail_g3(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["RI-03"]["evidence"]["3_proposed_design_specification"]["vehicle_yaw_deg"] = 41.0
        self.assertIn("G3-geometry-measured-for-this-oem", unmet(ledger(specs, reg, ev)["RI-G02"], "generation_eligible"))

    def test_unreviewed_framework_fails_g3_even_with_new_values(self):
        specs, reg, ev = A.full(SPECS, REG)
        ev["framework"]["RI-G01"] = {"independently_reviewed": False, "unreviewed": ["x"], "values": {}}
        self.assertIn("G3-geometry-measured-for-this-oem", unmet(ledger(specs, reg, ev)["RI-G01"], "generation_eligible"))


class BorrowedHyundaiGeometryRemoved(unittest.TestCase):
    def test_the_ledger_carries_no_hyundai_derived_value_for_inventory(self):
        lg = S.build(SPECS, REG, NATIVE, CONTRACT)
        for L in lg["layouts"]:
            if L["destination"] != "inventory":
                continue
            for c in L["compositions"].values():
                for k in S.BORROWABLE:
                    p = c["parameters"][k]
                    self.assertEqual((p["class"], p.get("value"), p["note"]), ("missing", None, "Hyundai pilot; not reused"), k)

    def test_an_infiniti_label_over_hyundai_numbers_is_nulled_too(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["RI-01"]["evidence"]["3_proposed_design_specification"]["camera_height_m"] = sorted(F.hyundai_pilot_values()["camera_height_m"])[0]
        p = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}["RI-G01"]["compositions"]["RI-01"]["parameters"]
        self.assertEqual(p["camera_height_position"]["class"], "missing")

    def test_synthetic_infiniti_values_are_kept(self):
        specs, reg, ev = A.full(SPECS, REG)
        p = {L["id"]: L for L in S.build(specs, reg, NATIVE, CONTRACT, ev)["layouts"]}["RI-G01"]["compositions"]["RI-01"]["parameters"]
        self.assertEqual(p["camera_height_position"]["value"], 2.11)


class ImmutableRequirementSets(unittest.TestCase):
    PINNED = "eac6bd635b933c59ae7700e1f8e9d2e621e530caff9ec27601d9575101e4cc99"

    def test_requirement_set_digest_is_pinned_so_a_change_is_a_conscious_edit(self):
        lg = S.build(SPECS, REG, NATIVE, CONTRACT)
        self.assertEqual(lg["requirement_set"]["digest"], self.PINNED)

    def test_every_layout_has_all_four_states_and_a_ledger_dropping_a_requirement_is_refused(self):
        import infiniti_regeneration_manifest as R
        fresh = S.derive_ledger()
        for L in fresh["layouts"]:
            self.assertEqual(sorted(L["readiness"]), sorted(["planned", "generation_eligible", "independently_approved", "deliverable"]))
        forged = copy.deepcopy(fresh)
        L = forged["layouts"][0]
        L["readiness"]["generation_eligible"]["requirements"] = [r for r in L["readiness"]["generation_eligible"]["requirements"] if not r["id"].startswith("G1-")]
        forged["ledger_sha256"] = R.canonical_digest({k: v for k, v in forged.items() if k != "ledger_sha256"})
        ok, why, _ = R.verify_ledger(forged, fresh)
        self.assertFalse(ok)
        self.assertTrue(any(w.startswith("ledger-differs-from-fresh-derivation") for w in why))


class LoadEvidenceIsValidated(unittest.TestCase):
    def test_load_evidence_refuses_an_edited_framework_or_surface_document(self):
        import shutil
        import tempfile
        orig = S.HERE
        with tempfile.TemporaryDirectory() as d:
            for n in ("shadow-reflection-ground-acceptance-v1.json", "infiniti-inventory-calibration-framework-v1.json"):
                shutil.copy(HERE / n, d)
            fw = json.loads((Path(d) / "infiniti-inventory-calibration-framework-v1.json").read_text())
            fw["slots"] = [s for s in fw["slots"] if s["vehicle_profile"] != "sport-turned"]
            (Path(d) / "infiniti-inventory-calibration-framework-v1.json").write_text(json.dumps(fw))
            S.HERE = Path(d)
            try:
                with self.assertRaises(ValueError):
                    S.load_evidence(REG)
            finally:
                S.HERE = orig

    def test_committed_documents_load(self):
        ev = S.load_evidence(REG)
        self.assertEqual(sorted(ev["surface"]), sorted(A.ALL))
        self.assertEqual(sorted(ev["framework"]), ["RI-G01", "RI-G02"])


class CustomerRoomIndependenceByRegistry(unittest.TestCase):
    def test_renamed_path_and_reencoded_digest_unpinned_is_refused(self):
        specs, reg, ev = A.full(SPECS, REG)
        r = specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]
        r.update({"reference": "renamed/copy.webp", "sha256": "9" * 64})
        kinds = {f["kind"] for f in S.build(specs, reg, NATIVE, CONTRACT, ev)["findings"] if f.get("layout") == "CR-G02"}
        self.assertIn("customer-room-reference-not-registry-pinned", kinds)
        self.assertEqual(ledger(specs, reg, ev)["CR-G02"]["status"], "held")

    def test_measurement_with_an_extra_key_but_same_points_is_the_same_measurement(self):
        specs, reg, ev = A.full(SPECS, REG)
        reg = copy.deepcopy(reg)
        m1 = next(m for m in reg["original_measurements"] if m["id"] == "m-orig-cr-qx60-white-dealership")
        reg["original_measurements"].append(dict(copy.deepcopy(m1), id="clone", note="extra"))
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]["measurement_id"] = "clone"
        f = next(x for x in S.build(specs, reg, NATIVE, CONTRACT, ev)["findings"] if x.get("layout") == "CR-G02" and x["kind"] == "customer-room-reference-not-distinct")
        self.assertEqual(f["detail"], ["measurement-record"])

    def test_two_distinct_registry_originals_pass(self):
        specs, reg, ev = A.full(SPECS, REG)
        self.assertFalse([f for f in S.build(specs, reg, NATIVE, CONTRACT, ev)["findings"] if f["kind"].startswith("customer-room")])


class ReviewerIdentityByAccountId(unittest.TestCase):
    def a2(self, mutate):
        specs, reg, ev = A.full(SPECS, REG)
        mutate(specs["MP-01"]["evidence"], ev)
        return unmet(ledger(specs, reg, ev)["MP-G01"], "independently_approved")

    def test_display_names_are_ignored_the_same_account_id_is_refused(self):
        def m(e, ev):
            e["5_verified_physical_measurement"]["reviewed_by"] = "Pat Lee"
            e["6_independently_approved_photographic_composition"]["reviewed_by"] = "Someone Else"
            e["6_independently_approved_photographic_composition"]["reviewed_by_id"] = e["5_verified_physical_measurement"]["reviewed_by_id"]
        self.assertIn("A2-approver-separate-from-measurer", self.a2(m))

    def test_different_account_ids_pass_even_with_the_same_display_name(self):
        def m(e, ev):
            e["5_verified_physical_measurement"]["reviewed_by"] = "Pat Lee"
            e["6_independently_approved_photographic_composition"]["reviewed_by"] = "pat lee"
        self.assertEqual(self.a2(m), [])

    def test_measurer_equal_to_approver_by_id_is_refused(self):
        def m(e, ev):
            e["6_independently_approved_photographic_composition"]["reviewed_by_id"] = e["5_verified_physical_measurement"]["measured_by_id"]
        self.assertIn("A2-approver-separate-from-measurer", self.a2(m))

    def test_unregistered_or_display_name_ids_are_refused(self):
        def m(e, ev):
            e["6_independently_approved_photographic_composition"]["reviewed_by_id"] = "Pat Lee"
        self.assertTrue(self.a2(m))
        def m2(e, ev):
            ev["accounts"] = []
        self.assertIn("A1-recorded-approval-with-digest-and-reviewer-per-composition", self.a2(m2))

    def test_a_certification_label_without_an_account_id_never_raises_the_class(self):
        specs = copy.deepcopy(SPECS)
        specs["MP-03"]["evidence"]["6_independently_approved_photographic_composition"] = {"evidence_sha256": "a" * 64, "reviewed_by": "independent"}
        p = ledger(specs, REG, None)["MP-G02"]["compositions"]["MP-03"]["parameters"]
        self.assertNotEqual(p["camera_height_position"]["class"], "independently-certified")


class SurfaceRequiredFromCode(unittest.TestCase):
    def test_edited_required_set_cannot_certify(self):
        doc = json.loads((HERE / "shadow-reflection-ground-acceptance-v1.json").read_text())
        body = doc["layouts"]["CR-G01"]
        body["required_parameters"] = body["required_parameters"][:1]
        body["certified_measurement"] = [{"id": body["required_parameters"][0], "value": "v", "original_reference_filename": "f", "original_reference_sha256": "d" * 64,
                                          "measurer": "a", "independent_reviewer": "b", "date": "2026-12-20"}]
        self.assertFalse(SA.evaluate(doc)["CR-G01"]["certified"])


if __name__ == "__main__":
    unittest.main()

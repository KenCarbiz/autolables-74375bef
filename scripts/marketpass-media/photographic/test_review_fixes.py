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
            self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", unmet(lg, "generation_eligible"))
            self.assertEqual(lg["status"], "held")

    def test_uppercase_digest_of_an_illustration_is_still_an_illustration(self):
        specs, reg, ev = A.full(SPECS, REG)
        specs["MP-03"]["evidence"]["1_original_approved_visual_reference"]["sha256"] = " " + ILLUS[0].upper() + " "
        self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", unmet(ledger(specs, reg, ev)["MP-G02"], "generation_eligible"))

    def test_current_repository_references_are_held_at_g7(self):
        lg = ledger(SPECS, REG, None)
        for lid in ("MP-G01", "MP-G02", "RI-G01", "RI-G02"):
            self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", unmet(lg[lid], "generation_eligible"), lid)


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
                    self.assertEqual((p["class"], p.get("value")), ("missing", None), k)

    def test_no_infiniti_scoped_inventory_specification_carries_a_hyundai_number(self):
        pilot = F.hyundai_pilot_values()
        self.assertTrue(pilot and all(pilot.values()))
        for cid in ("RI-01", "RI-02", "RI-03", "RI-04"):
            spec = SPECS[cid]
            self.assertEqual(spec["oem"], "infiniti")
            for name, v in S.spec_geometry(spec).items():
                self.assertEqual([x for x in F._flat(v) if x != 0 and any(abs(x - h) <= F.HYUNDAI_TOLERANCE for h in pilot.get(name, ()))], [], (cid, name))
            blob = json.dumps(spec["evidence"]).lower()
            self.assertNotIn("hyundai", spec["building_profile_id"])
            for h in pilot.get("camera_height_m", ()):
                self.assertNotIn(str(h), blob.replace('"camera_height_m": null', ""))

    def test_the_hyundai_pilot_keeps_its_own_labelled_files(self):
        for cid in ("RI-01", "RI-02", "RI-03", "RI-04"):
            f = HERE / "out" / "hyundai-pilot" / f"{cid}.hyundai-pilot.spec.json"
            d = json.loads(f.read_text())
            self.assertEqual((d["oem"], d["scope"]), ("hyundai", "hyundai-pilot-only"))
            self.assertEqual(d["evidence"]["3_proposed_design_specification"]["camera_height_m"], 1.24)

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
    PINNED = "2e49865d56d2d511027e0f31bb1eb3cb41b51a853fd5de5914f21977869f0135"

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
        m1 = next(m for m in reg["original_measurements"] if m["id"] == "synthetic-CR-01")
        reg["original_measurements"].append(dict(copy.deepcopy(m1), id="clone", note="extra"))
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]["measurement_id"] = "clone"
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]["reference"] = specs["CR-01"]["evidence"]["1_original_approved_visual_reference"]["reference"]
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"]["sha256"] = specs["CR-01"]["evidence"]["1_original_approved_visual_reference"]["sha256"]
        f = next(x for x in S.build(specs, reg, NATIVE, CONTRACT, ev)["findings"] if x.get("layout") == "CR-G02" and x["kind"] == "customer-room-reference-not-distinct")
        self.assertIn("measurement-record", f["detail"])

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


HISTORICAL_DIGEST = sorted(__import__("historical_set").load_full_historical())[0]


class SelfAssertedEvidenceCannotMakeAGenerationEligibleLayout(unittest.TestCase):
    """The exact setup the second review demonstrated, with the real evidence loader."""

    def setUp(self):
        self.specs, self.reg = copy.deepcopy(SPECS), copy.deepcopy(REG)
        self.ev = S.load_evidence(self.reg)
        self.ev.pop("_documents")
        stranger = A.account("stranger")
        for cid in ("MP-03", "MP-04"):
            e = self.specs[cid]["evidence"]
            e["1_original_approved_visual_reference"]["sha256"] = HISTORICAL_DIGEST
            e["5_verified_physical_measurement"] = {"evidence_sha256": "a" * 64, "reviewed_by": "me too", "measured_by": "me",
                                                    "reviewed_by_id": stranger, "measured_by_id": A.account("stranger-2")}
            e["6_independently_approved_photographic_composition"] = {"evidence_sha256": "b" * 64, "reviewed_by": "me too", "reviewed_by_id": stranger}
        doc = json.loads((HERE / "shadow-reflection-ground-acceptance-v1.json").read_text())
        ids = doc["layouts"]["MP-G02"]["required_parameters"]
        doc["layouts"]["MP-G02"]["certified_measurement"] = [
            {"id": i, "value": "v", "original_reference_filename": "f", "original_reference_sha256": HISTORICAL_DIGEST, "measurer": "me", "independent_reviewer": "me too",
             "date": "2026-12-21", "measurer_id": "me", "independent_reviewer_id": "me too"} for i in ids]
        illus, pinned = S.registry_digests(self.reg)
        self.ev["surface"] = SA.evaluate(doc, frozenset(illus), frozenset(self.ev["accounts"]), frozenset(pinned))

    def test_surface_entries_by_display_name_with_a_historical_digest_do_not_certify(self):
        self.assertFalse(self.ev["surface"]["MP-G02"]["certified"])

    def test_the_layout_is_held_below_generation_eligible_and_classes_are_capped(self):
        L = ledger(self.specs, self.reg, self.ev)["MP-G02"]
        self.assertFalse(L["readiness"]["generation_eligible"]["achieved"])
        self.assertFalse(L["readiness"]["independently_approved"]["achieved"])
        self.assertEqual(L["status"], "held")
        self.assertNotIn("G7-primary-reference-is-a-pinned-non-historical-original", [r["id"] for r in L["readiness"]["generation_eligible"]["requirements"] if r["met"]])
        for c in L["compositions"].values():
            for k, p in c["parameters"].items():
                if k != "native_canvas_safe_areas":
                    self.assertNotIn(p["class"], S.PRODUCTION, k)

    def test_registered_ids_alone_do_not_help_when_the_reference_is_historical(self):
        for cid in ("MP-03", "MP-04"):
            e = self.specs[cid]["evidence"]
            for n in ("5_verified_physical_measurement", "6_independently_approved_photographic_composition"):
                e[n]["reviewed_by_id"] = A.account("registered-reviewer")
            e["5_verified_physical_measurement"]["measured_by_id"] = A.account("registered-measurer")
        self.ev["accounts"] = sorted(set(self.ev["accounts"]) | {A.account("registered-reviewer"), A.account("registered-measurer")})
        L = ledger(self.specs, self.reg, self.ev)["MP-G02"]
        self.assertFalse(L["readiness"]["generation_eligible"]["achieved"])
        self.assertTrue(any(f["kind"] == "reference-is-historical-artwork" and f["layout"] == "MP-G02" for f in S.build(self.specs, self.reg, NATIVE, CONTRACT, self.ev)["findings"]))
        for c in L["compositions"].values():
            self.assertEqual(c["parameters"]["camera_height_position"]["class"], "image-space-estimate")
            self.assertEqual(c["parameters"]["camera_height_position"].get("capped_by"), "historical-artwork-is-secondary-measurement-evidence")


class HistoricalCapAndCalibrationRecord(unittest.TestCase):
    def hist_cr(self, calibration):
        specs, reg, ev = A.full(SPECS, REG)
        it = REG["original_photographic_references"]["items"][0]
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"].update({"reference": it["repo_path"], "sha256": it["sha256"]})
        if calibration is not None:
            specs["CR-02"]["evidence"]["authoritative_calibration"] = calibration
        return ledger(specs, reg, ev)["CR-G02"]

    def test_certification_recorded_on_a_historical_reference_is_capped_after_promotion(self):
        L = self.hist_cr(None)
        p = L["compositions"]["CR-02"]["parameters"]
        self.assertEqual(p["camera_height_position"]["class"], "image-space-estimate")
        self.assertEqual(L["status"], "held")
        self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", L["unmet"]["generation_eligible"])

    def test_an_unvalidated_calibration_record_does_not_lift_the_cap(self):
        for rec in ({"evidence_sha256": "x"}, {"evidence_sha256": "c" * 64}, {"evidence_sha256": "c" * 64, "calibrated_by_id": A.account("nobody")},
                    {"evidence_sha256": HISTORICAL_DIGEST, "calibrated_by_id": A.GENERATOR}):
            L = self.hist_cr(rec)
            self.assertEqual(L["compositions"]["CR-02"]["parameters"]["camera_height_position"]["class"], "image-space-estimate", rec)

    def test_a_pinned_registered_calibration_lifts_the_cap_but_never_makes_the_historical_reference_primary(self):
        specs, reg, ev = A.full(SPECS, REG)
        reg["references"].append({"id": "cal", "file": "cal.json", "role": "calibration record", "sha256": "c" * 64})
        it = REG["original_photographic_references"]["items"][0]
        specs["CR-02"]["evidence"]["1_original_approved_visual_reference"].update({"reference": it["repo_path"], "sha256": it["sha256"]})
        specs["CR-02"]["evidence"]["authoritative_calibration"] = {"evidence_sha256": "c" * 64, "calibrated_by_id": A.OWNER}
        L = ledger(specs, reg, ev)["CR-G02"]
        self.assertEqual(L["compositions"]["CR-02"]["parameters"]["camera_height_position"]["class"], "independently-certified")
        self.assertEqual(L["status"], "held")
        self.assertIn("G7-primary-reference-is-a-pinned-non-historical-original", L["unmet"]["generation_eligible"])


class SeparationOfGeneratorReviewerOwner(unittest.TestCase):
    def test_approval_states_need_distinct_registered_generator_reviewer_and_owner(self):
        for roles in ({}, {"generator_id": A.GENERATOR}, {"generator_id": A.GENERATOR, "owner_approval_id": A.GENERATOR},
                      {"generator_id": A.GENERATOR, "owner_approval_id": A.account("unregistered")}):
            specs, reg, ev = A.full(SPECS, REG)
            ev["roles"] = roles
            L = ledger(specs, reg, ev)["MP-G01"]
            self.assertIn("A5-generator-reviewer-owner-three-distinct-registered-accounts", L["unmet"]["independently_approved"], roles)

    def test_the_reviewer_cannot_also_be_the_owner(self):
        specs, reg, ev = A.full(SPECS, REG)
        rid = specs["MP-01"]["evidence"]["6_independently_approved_photographic_composition"]["reviewed_by_id"]
        ev["roles"] = {"generator_id": A.GENERATOR, "owner_approval_id": rid}
        self.assertIn("A5-generator-reviewer-owner-three-distinct-registered-accounts", ledger(specs, reg, ev)["MP-G01"]["unmet"]["independently_approved"])

    def test_d1_is_derived_from_accepted_outputs_not_a_bare_integer(self):
        for bad in (5, True, [{}], [{"sha256": "a" * 64, "review": {"status": "independently_approved", "reviewer_id": A.GENERATOR},
                                    "generated_by_id": A.GENERATOR, "owner_approval_id": A.OWNER}]):
            specs, reg, ev = A.full(SPECS, REG)
            ev["delivery"]["approved_outputs"]["MP-G01"] = bad
            L = ledger(specs, reg, ev)["MP-G01"]
            self.assertIn("D1-reviewed-generated-output-exists", L["unmet"]["deliverable"], bad)

    def test_a_revoked_account_is_not_a_registered_account(self):
        import identity as ID
        import tempfile
        d = {"accounts": [{"account_id": A.GENERATOR, "status": "active"}, {"account_id": A.OWNER, "status": "revoked"}, {"account_id": A.REVIEWER}]}
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(d, f)
        self.assertEqual(ID.load_accounts(f.name), frozenset({A.GENERATOR}))

class WorkflowWiring(unittest.TestCase):
    WF = (Path(__file__).resolve().parents[3] / ".github" / "workflows" / "marketpass-generation-machinery.yml").read_text()

    def test_every_input_of_the_certified_chain_is_watched_and_every_new_test_is_run(self):
        for needle in ("supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql", "supabase/tests/marketpass_generation_policy/**",
                       "scripts/test-marketpass-generation-policy.sh", "supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql",
                       "supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql", "supabase/migrations/20261211105450_marketpass_historical_artwork.sql",
                       "supabase/proposed/20261215_marketpass_staging/**", "scripts/marketpass-media/artwork-repository-pin.json",
                       "scripts/marketpass-media/out/infiniti-regeneration-requirement-v1.json", "services/marketpass-media-storage/destination-delivery.mjs"):
            self.assertIn("      - " + needle, self.WF, needle)
        for run in ("test_customer_room_design_targets", "scripts/test-marketpass-generation-policy.sh", "test-destination-delivery.mjs", "test-generation-worker-retention.mjs"):
            self.assertIn(run, self.WF, run)

    def test_every_photographic_test_module_is_in_the_workflow_command(self):
        here = Path(__file__).resolve().parent
        line = next(l for l in self.WF.splitlines() if "python -m unittest test_photographic_geometry" in l)
        excluded = {"test_review_fixes"} - {"test_review_fixes"}
        for f in sorted(here.glob("test_*.py")):
            if f.stem in excluded:
                continue
            self.assertIn(f.stem, line, f.stem)

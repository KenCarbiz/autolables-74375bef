import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import six_layout_authority as S  # noqa: E402
import surface_acceptance as SA  # noqa: E402

FILE = HERE / "shadow-reflection-ground-acceptance-v1.json"
SPECS, REG, NATIVE = S.load(None)
ILLUS = frozenset(r["sha256"] for r in REG["references"] if r["file"].lower().endswith(".png"))
DOC = json.loads(FILE.read_text())
MEASURER, REVIEWER = A.account("surface-measurer"), A.account("surface-reviewer")
ACCTS = frozenset({MEASURER, REVIEWER})
PINNED = frozenset({"c" * 64, "d" * 64})


def cert(pid, **over):
    e = {"id": pid, "value": "measured value", "original_reference_filename": "originals/x.webp", "original_reference_sha256": "c" * 64,
         "measurer": "alice", "independent_reviewer": "bob", "date": "2026-12-21",
         "measurer_id": MEASURER, "independent_reviewer_id": REVIEWER}
    e.update(over)
    return e


def certified_doc():
    d = copy.deepcopy(DOC)
    for body in d["layouts"].values():
        body["certified_measurement"] = [cert(p) for p in body["required_parameters"]]
    return d


class SpecTests(unittest.TestCase):
    def test_committed_file_is_the_generated_specification_and_valid(self):
        self.assertEqual(DOC, json.loads(json.dumps(SA.build(S.LAYOUTS, SPECS))))
        self.assertEqual(SA.validate_spec(DOC), [])
        self.assertEqual(sorted(DOC["layouts"]), sorted(A.ALL))

    def test_every_layout_requires_shadow_reflection_and_ground_plane_parameters(self):
        for lid, body in DOC["layouts"].items():
            self.assertEqual({e["aspect"] for e in body["proposed"]}, set(SA.ASPECTS), lid)
        inv = DOC["layouts"]["RI-G01"]["required_parameters"]
        self.assertTrue({"tyre_contact_points_aligned_to_ground_plane:signature-straight", "tyre_contact_points_aligned_to_ground_plane:sport-turned"} <= set(inv))
        self.assertIn("tyre_contact_points_aligned_to_ground_plane:single", DOC["layouts"]["CR-G01"]["required_parameters"])

    def test_nothing_is_certified_today(self):
        self.assertTrue(all(b["certified_measurement"] == [] for b in DOC["layouts"].values()))
        res = SA.evaluate(DOC, ILLUS)
        self.assertFalse(any(r["certified"] for r in res.values()))
        self.assertTrue(all(r["proposed_entries_counted"] == 0 and r["certified_entries"] == 0 for r in res.values()))

    def test_numeric_proposals_come_from_existing_specifications_only(self):
        for lid, body in DOC["layouts"].items():
            for e in body["proposed"]:
                if e.get("proposed_value") is not None:
                    self.assertIn("spec.json", e["proposed_value_source"], (lid, e["id"]))

    def test_inventory_horizon_is_not_copied_from_the_hyundai_pilot(self):
        for lid in ("RI-G01", "RI-G02"):
            e = next(x for x in DOC["layouts"][lid]["proposed"] if x["id"] == "horizon_at_camera_eye_level")
            self.assertIsNone(e["proposed_value"])
            self.assertEqual(e["proposed_value_source"], "Hyundai pilot; not reused")

    def test_a_document_that_drops_required_parameters_cannot_certify(self):
        d = certified_doc()
        d["layouts"]["MP-G01"]["required_parameters"] = d["layouts"]["MP-G01"]["required_parameters"][:1]
        d["layouts"]["MP-G01"]["certified_measurement"] = d["layouts"]["MP-G01"]["certified_measurement"][:1]
        self.assertFalse(SA.evaluate(d, ILLUS)["MP-G01"]["certified"])
        self.assertTrue(SA.validate_spec(d))

    def test_a_document_missing_a_layout_cannot_certify_it(self):
        d = certified_doc()
        del d["layouts"]["CR-G02"]
        self.assertFalse(SA.evaluate(d, ILLUS)["CR-G02"]["certified"])

    def test_reviewer_equal_to_measurer_ignoring_case_and_space_is_refused(self):
        why = SA.validate_certified(cert("x", measurer="Alice", independent_reviewer="  alice "), {"x"}, ILLUS)
        self.assertIn("reviewer-is-the-measurer", why)

    def test_proposed_entries_carry_no_certification_fields(self):
        d = copy.deepcopy(DOC)
        d["layouts"]["MP-G01"]["proposed"][0]["measurer"] = "x"
        self.assertTrue(any("certification-field-on-proposed-entry" in p for p in SA.validate_spec(d)))


class CertifiedEntryTests(unittest.TestCase):
    ids = set(DOC["layouts"]["MP-G01"]["required_parameters"])
    pid = sorted(ids)[0]

    def why(self, **over):
        return SA.validate_certified(cert(self.pid, **over), self.ids, ILLUS, ACCTS, PINNED)

    def test_complete_entry_is_accepted(self):
        self.assertEqual(self.why(), [])

    def test_missing_reviewer_digest_measurer_filename_date_value_are_each_refused(self):
        self.assertIn("independent-reviewer-missing", self.why(independent_reviewer=""))
        self.assertIn("original-reference-sha256-missing-or-malformed", self.why(original_reference_sha256=""))
        self.assertIn("original-reference-sha256-missing-or-malformed", self.why(original_reference_sha256="abc"))
        self.assertIn("measurer-missing", self.why(measurer=""))
        self.assertIn("original-reference-filename-missing", self.why(original_reference_filename=""))
        self.assertIn("date-missing-or-not-iso", self.why(date="yesterday"))
        self.assertIn("value-missing", self.why(value=None))

    def test_unregistered_revoked_or_self_asserted_identities_are_refused(self):
        self.assertIn("measurer-account-id-missing-or-unregistered", self.why(measurer_id=A.account("stranger")))
        self.assertIn("reviewer-account-id-missing-or-unregistered", self.why(independent_reviewer_id=A.account("stranger")))
        self.assertIn("reviewer-account-id-missing-or-unregistered", self.why(independent_reviewer_id="me too"))
        self.assertIn("reviewer-is-the-measurer", self.why(independent_reviewer_id=MEASURER))
        self.assertIn("measurer-account-id-missing-or-unregistered", SA.validate_certified(cert(self.pid), self.ids, ILLUS, frozenset({REVIEWER}), PINNED))

    def test_a_digest_that_is_not_a_pinned_original_is_refused(self):
        self.assertIn("reference-digest-not-a-pinned-original", self.why(original_reference_sha256="9" * 64))

    def test_reviewer_must_differ_from_measurer(self):
        self.assertIn("reviewer-is-the-measurer", self.why(independent_reviewer="alice"))

    def test_illustration_digest_is_not_an_original(self):
        self.assertIn("reference-is-an-annotated-illustration-not-an-original", self.why(original_reference_sha256=sorted(ILLUS)[0]))

    def test_unknown_parameter_and_proposed_value_are_refused(self):
        self.assertIn("id-not-a-required-parameter", SA.validate_certified(cert("invented"), self.ids, ILLUS, ACCTS, PINNED))
        self.assertIn("proposed-value-in-certified-entry", self.why(proposed_value=1))

    def test_certified_entry_missing_reviewer_or_digest_does_not_certify_the_layout(self):
        d = certified_doc()
        d["layouts"]["MP-G01"]["certified_measurement"][0]["independent_reviewer"] = ""
        d["layouts"]["MP-G02"]["certified_measurement"][0].pop("original_reference_sha256")
        res = SA.evaluate(d, ILLUS, ACCTS, PINNED)
        self.assertFalse(res["MP-G01"]["certified"])
        self.assertFalse(res["MP-G02"]["certified"])
        self.assertTrue(res["RI-G01"]["certified"])
        self.assertTrue(res["MP-G01"]["refused"])

    def test_proposed_values_never_count_toward_approval(self):
        d = copy.deepcopy(DOC)
        for body in d["layouts"].values():
            body["certified_measurement"] = [dict(e, **{k: "x" for k in ("measurer", "independent_reviewer")}, proposed_value=e.get("proposed_value", 1),
                                                  original_reference_filename="f", original_reference_sha256="d" * 64, value="v", date="2026-12-21")
                                             for e in body["proposed"]]
        res = SA.evaluate(d, ILLUS, ACCTS, PINNED)
        self.assertFalse(any(r["certified"] for r in res.values()))


class LedgerIntegrationTests(unittest.TestCase):
    def test_certified_surface_raises_the_ledger_class_and_proposed_does_not(self):
        base = S.build(SPECS, REG, NATIVE, REG["governing_contract"]["sha256"], {"surface": SA.evaluate(DOC, ILLUS)})
        p = base["layouts"][0]["compositions"]["MP-01"]["parameters"]
        self.assertEqual((p["shadows_reflections"]["class"], p["ground_plane_geometry"]["class"]), ("missing", "proposed-design"))
        cert_ev = {"surface": SA.evaluate(certified_doc(), ILLUS, ACCTS, PINNED)}
        lg = S.build(SPECS, REG, NATIVE, REG["governing_contract"]["sha256"], cert_ev)
        p = lg["layouts"][0]["compositions"]["MP-01"]["parameters"]
        self.assertEqual(p["shadows_reflections"]["class"], "verified-physical")
        self.assertNotIn("G5-shadow-reflection-ground-plane-certified", lg["layouts"][0]["unmet"]["generation_eligible"])
        self.assertEqual(lg["layouts"][0]["status"], "held")

    def test_ledger_loads_the_committed_specification(self):
        ev = S.load_evidence(REG)
        self.assertFalse(any(v["certified"] for v in ev["surface"].values()))


if __name__ == "__main__":
    unittest.main()

"""The QX60 dimension draft and the 2027 configuration candidates stay drafts: they change no scene, gate or calculator."""
import copy
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "photographic"))
import web_evidence_candidates as W  # noqa: E402

DRAFT = json.loads(W.DIMENSION_DRAFT.read_text())
CAND = json.loads(W.CONFIGURATION_CANDIDATES.read_text())


class DimensionDraft(unittest.TestCase):
    def test_committed_draft_is_well_formed_and_cannot_satisfy_v5(self):
        self.assertEqual(W.check_dimension_draft(DRAFT), [])
        self.assertIs(DRAFT["can_satisfy_v5"], False)
        self.assertTrue(DRAFT["v5_blockers"])
        self.assertEqual(len(DRAFT["documents_ken_must_download"]), 3)

    def test_values_keep_the_model_year_their_source_states(self):
        for f in DRAFT["facts"]["oem_model_year_2026"]:
            self.assertEqual(f["model_year_stated"], 2026)
        moved = copy.deepcopy(DRAFT)
        moved["facts"]["secondary_model_year_2027"].append(dict(DRAFT["facts"]["oem_model_year_2026"][3]))
        self.assertTrue(any("keep their stated year" in w for w in W.check_dimension_draft(moved)))

    def test_a_draft_claiming_v5_or_a_verified_value_is_refused(self):
        self.assertTrue(W.check_dimension_draft(dict(DRAFT, can_satisfy_v5=True)))
        v = copy.deepcopy(DRAFT)
        v["facts"]["oem_model_year_2026"][0]["verified"] = True
        self.assertTrue(any("never verified" in w for w in W.check_dimension_draft(v)))
        self.assertTrue(W.check_dimension_draft(dict(DRAFT, v5_blockers=[])))

    def test_the_gate_and_the_scene_never_read_the_draft(self):
        import virtual_layout_calibration as VC
        self.assertNotEqual(W.DIR.resolve(), VC.OEM_DIM_DIR.resolve())
        self.assertFalse(W.DIMENSION_DRAFT.name.endswith(".intake.json"))
        dims, why = VC.load_oem_dimension_intake(W.DIR)
        self.assertIsNone(dims)
        d = tempfile.mkdtemp()
        (Path(d) / "x.intake.json").write_text(W.DIMENSION_DRAFT.read_text())
        dims, why = VC.load_oem_dimension_intake(d, require_review=False)
        self.assertIsNone(dims, "even read as an intake the draft has no document bytes or metre values")
        self.assertTrue(any("intake schema" in w for w in why))
        cal = json.loads((HERE / "out" / "virtual-layout-calibration-v1.json").read_text())
        for lid, L in cal["layouts"].items():
            self.assertIn("V5-oem-dimensions-from-pinned-evidence", L["calibration_render_eligible"]["unmet"], lid)


class ConfigurationCandidates(unittest.TestCase):
    def test_committed_candidates_are_unverified_and_name_what_the_owner_supplies(self):
        self.assertEqual(W.check_configuration_candidates(CAND), [])
        self.assertEqual((CAND["verified"], CAND["catalog_entries"]), (False, 0))
        self.assertEqual({(m["model"], m["production_revision"]) for m in CAND["models"]},
                         {("QX60", "2027"), ("QX65", "2027"), ("QX80", "2027"), ("QX80", "2027.5")})
        self.assertTrue(any("order guide" in x for x in CAND["owner_must_supply"]))

    def test_qx80_2027_5_is_flagged_unconfirmed_not_assumed(self):
        m = next(m for m in CAND["models"] if m["production_revision"] == "2027.5")
        self.assertEqual((m["existence"], m["facts"]), ("NOT CONFIRMED", []))
        bad = copy.deepcopy(CAND)
        next(x for x in bad["models"] if x["production_revision"] == "2027.5")["facts"] = [dict(CAND["models"][2]["facts"][0])]
        self.assertTrue(any("unconfirmed production revision carries no facts" in w for w in W.check_configuration_candidates(bad)))

    def test_verified_candidates_codes_or_moved_model_years_are_refused(self):
        self.assertTrue(W.check_configuration_candidates(dict(CAND, verified=True)))
        self.assertTrue(W.check_configuration_candidates(dict(CAND, catalog_entries=1)))
        c = copy.deepcopy(CAND)
        c["models"][0]["facts"][0]["codes"] = ["DAT"]
        self.assertTrue(any("order guide" in w for w in W.check_configuration_candidates(c)))
        c = copy.deepcopy(CAND)
        c["models"][0]["facts"][-1]["note"] = "2026"
        self.assertTrue(any("reference only" in w for w in W.check_configuration_candidates(c)))

    def test_the_calculator_keeps_zero_verified_configurations(self):
        r = json.loads((HERE / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
        self.assertEqual(r["calculator"]["scope"]["totals"]["verified_configurations"], 0)
        self.assertEqual(r["calculator"]["scope"]["totals"]["catalogs_pinned"], 0)
        scope = json.loads((HERE / "oem-configuration-scope-v1.json").read_text())
        self.assertTrue(all(m["catalog_sha256"] is None for m in scope["models"] if m["oem"] == "infiniti"))


class ProviderEvidence(unittest.TestCase):
    def test_second_retrieval_is_recorded_without_authorizing_spend(self):
        p = json.loads((HERE / "provider-price-evidence-v1.json").read_text())
        self.assertEqual((p["status"], p["authorizes_spend"]), ("web-retrieved, owner confirmation required", False))
        second = [r for r in p["retrievals"] if r.get("retrieval") == 2]
        self.assertTrue(second and all(W.REVIEW in r["status"] for r in second))
        self.assertIn("no dated snapshot", p["second_retrieval"]["pinning_risk"])
        snap = next(r for r in second if r["url"].endswith("gpt-image-2.6-sunburst"))
        self.assertIsNone(snap["facts"]["dated_snapshot"])


if __name__ == "__main__":
    unittest.main()

"""MP-G01 frozen prompt draft: built from the locked camera, the daylight master and the approved framing; unaccepted; no lettering."""
import copy
import json
import unittest
from unittest import mock

import building_direction as B
import calibration_prompt as CP
import commissioning_dry_run as D
from common import digest, load


class PromptDraft(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = B.build()[0]
        cls.d = CP.build(cls.spec)

    def test_committed_draft_is_a_fresh_derivation(self):
        self.assertEqual(load(CP.PROMPT_OUT), json.loads(json.dumps(self.d)))

    def test_draft_is_unaccepted_and_calibration_only(self):
        m = self.d["mp_g01"]
        self.assertEqual((m["status"], m["accepted"], m["accepted_by"]), ("draft-unaccepted", False, None))
        self.assertEqual((m["item"]["layout"], m["item"]["placement"], m["item"]["canvas"], m["item"]["output_class"]), ("MP-G01", "primary", [2560, 1440], "calibration-only"))
        self.assertFalse(m["item"]["deliverable"])
        self.assertEqual(m["prompt_sha256"], digest(m["prompt"]))
        self.assertEqual(m["references"], [])

    def test_prompt_carries_the_locked_camera_and_framing(self):
        t = self.d["mp_g01"]["prompt"]
        for s in ("2560x1440 pixels", "70 mm", "0.65 metres", "38 degrees off the head-on axis", "pitch 0 degrees", "roll 0 degrees", "55.8 percent",
                  "56 metres long and 7.6 metres tall", "receding at 38 degrees", "no vehicles"):
            self.assertIn(s, t)
        self.assertIn("cinematic dusk", t)

    def test_no_brand_lettering_or_codes(self):
        self.assertEqual(self.d["mp_g01"]["problems"], [])
        self.assertEqual(self.d["mp_g02_next_step"]["problems"], [])
        for bad in ("INFINITI emblem", "a QX60", "Retailer", "paint KH3", "MarketPASS"):
            self.assertTrue(CP.problems(self.d["mp_g01"]["prompt"] + " " + bad), bad)
        self.assertIn("left completely plain: no letters, no logo, no emblem", self.d["mp_g01"]["prompt"])

    def test_architecture_identical_between_dusk_and_daylight(self):
        self.assertTrue(self.d["mp_g02_next_step"]["architecture_identical_to_mp_g01"])
        a = CP.architecture(self.spec["dusk"]["geometry"])
        self.assertIn(a, self.d["mp_g01"]["prompt"])
        self.assertIn(a, self.d["mp_g02_next_step"]["prompt_draft_on_2560x1440"])
        self.assertNotEqual(CP.lighting(self.spec["dusk"]), CP.lighting(self.spec["master"]))

    def test_owner_decisions_are_cited_and_the_dusk_apron_is_dry_concrete(self):
        resolved = {x["id"]: x["resolved_by"]["comment_id"] for x in self.d["provenance"]["resolved_owner_items"]}
        self.assertEqual(resolved, {"ground-surface": 7858510008, "sign-zone-visibility": 7858521325, "emblem-and-lettering-rights": 7865331244})
        self.assertIn("official-logo-asset", {x["id"] for x in self.d["provenance"]["open_items"]})
        self.assertNotIn("emblem-and-lettering-rights", {x["id"] for x in self.d["provenance"]["open_items"]})
        lc = self.d["provenance"]["logo_constraints"]
        self.assertEqual((lc["decision"]["comment_id"], lc["scope"], lc["colours"], lc["retailer_lettering"]), (7865331244, "Harte INFINITI", ["white", "black"], False))
        self.assertEqual(CP.problems(self.d["mp_g01"]["prompt"]), [])
        self.assertIn("left completely plain: no letters, no logo, no emblem", self.d["mp_g01"]["prompt"])
        self.assertNotIn("ground-surface", {x["id"] for x in self.d["provenance"]["open_items"]})
        self.assertIn("official-logo-asset", {x["id"] for x in self.d["provenance"]["open_items"]})
        t = self.d["mp_g01"]["prompt"]
        self.assertIn("dry light-grey concrete", t)
        self.assertIn("no wet look", t)
        self.assertNotIn("asphalt", t.lower())

    def test_a_divergent_dusk_is_refused(self):
        bad = copy.deepcopy(self.spec)
        bad["dusk"]["geometry"]["massing"]["facade_height_m"] = 8.0
        with self.assertRaises(ValueError):
            CP.build(bad)

    def test_a_hand_edited_master_or_divergent_records_are_refused(self):
        bad = copy.deepcopy(self.spec)
        for v in ("master", "dusk"):
            bad[v]["geometry"]["massing"]["setback_m"] = 90.0
            bad[v]["geometry_sha256"] = digest(bad[v]["geometry"])
        bad["dusk"]["derived_from"] = digest(bad["master"])
        self.assertEqual(B.check_pair(bad["master"], bad["dusk"]), [])
        with self.assertRaises(ValueError):
            CP.build(bad)
        with mock.patch.object(B, "records_check", return_value=[{"placement": "right", "identical": False, "differences": ["camera_solution"]}]):
            with self.assertRaises(ValueError):
                CP.build(self.spec)

    def test_materials_prohibitions_and_process_rules_must_be_the_approved_ones(self):
        for v, k, value in (("master", "prohibitions", []), ("dusk", "prohibitions", []), ("master", "materials", {}),
                            ("dusk", "process_rules", ["anything"])):
            bad = copy.deepcopy(self.spec)
            for name in ("master", "dusk"):
                bad[name][k] = copy.deepcopy(value) if name == v or k != "materials" else bad[name][k]
            if k == "materials":
                bad["dusk"][k] = copy.deepcopy(value)
            bad["dusk"]["derived_from"] = digest(bad["master"])
            with self.assertRaises(ValueError, msg=(v, k)):
                CP.build(bad)
        bad = copy.deepcopy(self.spec)
        bad["master"]["prohibitions"] = bad["dusk"]["prohibitions"] = []
        bad["dusk"]["derived_from"] = digest(bad["master"])
        self.assertEqual(B.check_pair(bad["master"], bad["dusk"]), [], "the pair alone does not catch an emptied list")
        with self.assertRaises(ValueError):
            CP.build(bad)

    def test_runner_scope_is_a_plan_and_the_dry_run_still_refuses(self):
        rs = self.d["runner_scope"]
        self.assertEqual(rs["status"], "plan only; not implemented")
        self.assertEqual(rs["after_acceptance"]["transformation"], "none")
        self.assertTrue(any("real calibration-original exclusion at registration" in c for c in rs["changes_needed"]))
        self.assertLessEqual(rs["after_acceptance"]["worst_case_cents"], rs["after_acceptance"]["spend_ceiling_cents"])
        ids = {g["id"] for g in rs["gates_still_required"]}
        self.assertTrue({"mp-g01-prompt-accepted", "runner-scope", "calibration-V5-oem-dimensions-from-pinned-evidence", "owner-authorization"} <= ids)
        st = D.load_state()
        self.assertFalse(st["mp_g01_prompt_accepted"])
        self.assertFalse(st["calibration_runner_scope"])
        self.assertEqual(D.evaluate(st)["steps"][0]["ready"], False)

    def test_mp_g02_next_step_is_blocked_on_its_own_canvas(self):
        n = self.d["mp_g02_next_step"]
        self.assertEqual((n["status"], n["accepted"]), ("draft-unaccepted", False))
        self.assertIn("mp-g02-calibration-canvas", {b["id"] for b in n["blockers"]})
        self.assertIn("1080 is not a multiple of 16", json.dumps(n["blockers"]))


if __name__ == "__main__":
    unittest.main()

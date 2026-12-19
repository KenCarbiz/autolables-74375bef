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

    def test_runner_scope_is_mock_only_and_the_dry_run_still_refuses(self):
        rs = self.d["runner_scope"]
        self.assertEqual(rs["status"], "implemented mock-only in calibration_runner.py; every non-mock run is locked")
        self.assertEqual(rs["after_acceptance"]["transformation"], "none")
        self.assertTrue(any("real calibration-original exclusion at registration" in c for c in rs["done_mock_only"]))
        self.assertTrue(any("pilot batch controller" in c for c in rs["changes_needed"]))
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
        self.assertEqual((n["canvas"], n["canvas_status"], n["output_class"], n["private"]),
                         ([2560, 1440], "proposed pending owner canvas adoption", "calibration-only", True))
        self.assertIn("mp-g02-calibration-canvas", {b["id"] for b in n["blockers"]})
        self.assertIn("1080 is not a multiple of 16", json.dumps(n["blockers"]))


class MatchedPair(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = B.build()[0]
        cls.d, cls.pair = CP.build_all(cls.spec)
        cls.dusk = CP.sections(cls.spec["dusk"], [2560, 1440])
        cls.day = CP.sections(cls.spec["master"], [2560, 1440])

    def test_committed_pair_manifest_is_a_fresh_derivation(self):
        self.assertEqual(load(CP.PAIR_OUT), json.loads(json.dumps(self.pair)))
        self.assertEqual(self.d["matched_pair"]["pair_sha256"], self.pair["pair_sha256"])

    def test_only_the_lighting_section_differs(self):
        p = self.pair
        self.assertEqual(p["pair_problems"], [])
        self.assertEqual([r["section"] for r in p["sections"]], list(CP.SECTIONS))
        self.assertEqual([r["section"] for r in p["sections"] if not r["identical"]], ["lighting"])
        self.assertEqual(p["dusk"]["prompt_sha256"], self.d["mp_g01"]["prompt_sha256"])
        self.assertEqual(p["daylight"]["prompt_sha256"], self.d["mp_g02_next_step"]["prompt_sha256"])
        self.assertEqual(p["daylight"]["canvas_status"], "proposed pending owner canvas adoption")
        self.assertEqual(p["dusk"]["prompt_sha256"][:12], "d2fa82abfd1c")
        self.assertEqual(p["canvas"], [2560, 1440])

    def test_any_non_lighting_divergence_is_refused(self):
        for k in CP.SECTIONS:
            if k == "lighting":
                continue
            bad = [(n, t + " Extra." if n == k else t) for n, t in self.day]
            self.assertIn(f"non-lighting divergence in the {k} section", CP.pair_problems(self.dusk, bad), k)
        bad = [(n, t.replace("2560x1440", "1920x1080")) for n, t in self.day]
        self.assertTrue(CP.pair_problems(self.dusk, bad))

    def test_identical_lighting_reordered_sections_or_extra_text_are_refused(self):
        same = [(n, dict(self.dusk)["lighting"] if n == "lighting" else t) for n, t in self.day]
        self.assertIn("the lighting sections are identical: not a dusk/daylight pair", CP.pair_problems(self.dusk, same))
        self.assertTrue(CP.pair_problems(self.dusk, list(reversed(self.day))))
        text = " ".join(t for _, t in self.day)
        self.assertEqual(CP.pair_problems(self.dusk, self.day, " ".join(t for _, t in self.dusk), text), [])
        self.assertIn("the daylight prompt text is not exactly the join of its sections", CP.pair_problems(self.dusk, self.day, None, text + " sneaked"))

    def test_lighting_holds_the_apron_and_only_lighting_vocabulary(self):
        for name, secs in (("dusk", self.dusk), ("daylight", self.day)):
            self.assertIn(CP.APRON_STATEMENT[name], dict(secs)["lighting"])
        self.assertIn("dry light-grey concrete", dict(self.dusk)["lighting"])
        self.assertIn("dry light-grey concrete apron", self.pair["rule"])
        for extra, why in ((" Two-storey tower 30 metres tall.", "outside the lighting vocabulary"), (" Polished marble forecourt.", "outside the lighting vocabulary"),
                           (" Lexus glow.", "names a brand or model")):
            bad = [(n, t + extra if n == "lighting" else t) for n, t in self.day]
            self.assertTrue(any(why in w for w in CP.pair_problems(self.dusk, bad)), extra)
        bad = [(n, t.replace(CP.APRON_STATEMENT["daylight"], "the forecourt is open") if n == "lighting" else t) for n, t in self.day]
        self.assertIn("the daylight lighting section does not state the dry light-grey concrete apron", CP.pair_problems(self.dusk, bad))
        bad = [(n, t.replace("dry light-grey concrete", "wet asphalt") if n == "lighting" else t) for n, t in self.dusk]
        problems = CP.pair_problems(bad, self.day)
        self.assertIn("the dusk lighting section does not state the dry light-grey concrete apron", problems)
        self.assertTrue(any("asphalt" in w for w in problems))

    def test_wet_and_puddles_only_negated_and_numbers_only_in_their_slots(self):
        self.assertIn("no wet look and no puddles", dict(self.dusk)["lighting"])
        self.assertEqual(self.pair["spec_sha256"], self.spec["spec_sha256"])

        def dusk_with(f):
            return [(n, f(t) if n == "lighting" else t) for n, t in self.dusk]
        flipped = CP.pair_problems(dusk_with(lambda t: t.replace("no wet look and no puddles", "a wet look and puddles")), self.day)
        self.assertIn("the dusk lighting section does not say 'no wet look and no puddles'", flipped)
        self.assertTrue(any("without a preceding 'no'" in w for w in flipped))
        appended = CP.pair_problems(dusk_with(lambda t: t + " The forecourt is wet with puddles."), self.day)
        self.assertEqual([w for w in appended if "without a preceding 'no'" in w], ["the dusk lighting section uses puddles, wet without a preceding 'no'"])
        self.assertTrue(any("without a preceding 'no'" in w for w in CP.pair_problems(self.dusk, [(n, t + " Wet sky." if n == "lighting" else t) for n, t in self.day])))
        for extra in (" 3 warm glow.", " Warm glow 2.", " Sun 4.5 above."):
            problems = CP.pair_problems(dusk_with(lambda t: t + extra), self.day)
            self.assertIn("the dusk lighting section has a number outside the sun, colour-temperature and degree slots", problems, extra)
        self.assertEqual(CP.pair_problems(dusk_with(lambda t: t + " Soft glow 2 degrees above the horizon, 4000 K."), self.day), [])

    def test_build_refuses_a_lighting_section_not_derived_from_its_block_or_a_broken_pair(self):
        real = CP.sections

        def doctored(spec, canvas):
            return [(n, t + " Soft warm glow." if n == "lighting" else t) for n, t in real(spec, canvas)]
        self.assertEqual(CP.pair_problems(doctored(self.spec["dusk"], [2560, 1440]), doctored(self.spec["master"], [2560, 1440])), [])
        with mock.patch.object(CP, "sections", doctored):
            with self.assertRaises(ValueError):
                CP.build_all(self.spec)
        with mock.patch.object(CP, "pair_problems", return_value=["non-lighting divergence in the framing section"]):
            with self.assertRaises(ValueError):
                CP.build_all(self.spec)


if __name__ == "__main__":
    unittest.main()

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
        self.assertEqual((m["status"], m["accepted"], m["accepted_by"]), ("accepted in principle; final owner approval pending", False, None))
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

    def test_runner_scope_is_computed_and_the_dry_run_still_refuses(self):
        rs = self.d["runner_scope"]
        self.assertTrue(rs["status"].startswith("runner scope implemented"))
        self.assertEqual(rs["after_acceptance"]["transformation"], "none")
        self.assertTrue(any("real calibration-original exclusion at registration" in c for c in rs["done_mock_only"]))
        self.assertEqual(rs["changes_needed"], [])
        self.assertTrue(any("pilot batch controller" in c for c in rs["done"]))
        self.assertLessEqual(rs["after_acceptance"]["worst_case_cents"], rs["after_acceptance"]["spend_ceiling_cents"])
        ids = {g["id"] for g in rs["gates_still_required"]}
        self.assertTrue({"mp-g01-prompt-accepted", "calibration-V5-oem-dimensions-from-pinned-evidence", "owner-authorization"} <= ids)
        self.assertNotIn("runner-scope", ids)
        st = D.load_state()
        self.assertFalse(st["mp_g01_prompt_accepted"])
        self.assertTrue(st["calibration_runner_scope"])
        r = D.evaluate(st)
        self.assertEqual((r["steps"][0]["ready"], r["refused"], r["dispatched"]), (False, True, False))

    def test_mp_g02_next_step_is_blocked_on_its_own_canvas(self):
        n = self.d["mp_g02_next_step"]
        self.assertEqual((n["status"], n["accepted"]), ("accepted in principle; final owner approval pending", False))
        self.assertEqual((n["canvas"], n["canvas_status"], n["output_class"], n["private"]),
                         ([2560, 1440], "owner-selected private calibration canvas (#239 comment 7871614153)", "calibration-only", True))
        self.assertIn("mp-g02-calibration-canvas", {b["id"] for b in n["resolved"]})
        self.assertNotIn("mp-g02-calibration-canvas", {b["id"] for b in n["blockers"]})
        self.assertEqual(n["resolved"][0]["resolved_by"]["comment_id"], 7871614153)
        self.assertIn("1080 is not a multiple of 16", json.dumps(n["resolved"]))


class MatchedPair(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = B.build()[0]
        cls.d, cls.pair, cls.freeze = CP.build_all(cls.spec)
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
        self.assertEqual(p["daylight"]["canvas_status"], "owner-selected private calibration canvas (#239 comment 7871614153)")
        self.assertNotEqual(p["dusk"]["prompt_sha256"][:12], "d2fa82abfd1c")
        self.assertNotEqual(p["daylight"]["prompt_sha256"][:12], "fecfab4eecd9")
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
        self.assertEqual(self.pair["architecture_sha256"], self.spec["architecture_sha256"])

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



class FreezeCandidate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = B.build()[0]
        cls.d, cls.pair, cls.freeze = CP.build_all(cls.spec)
        cls.geom = cls.spec["master"]["geometry"]

    def test_committed_freeze_candidate_is_fresh_and_pins_both_prompts_and_the_shared_spec(self):
        f = self.freeze
        self.assertEqual(load(CP.FREEZE_OUT), json.loads(json.dumps(f)))
        self.assertEqual(f["status"], "accepted in principle; final owner approval pending")
        self.assertNotIn(f["status"], ("frozen", "accepted"))
        self.assertEqual((f["decision"]["comment_id"], f["canvas_decision"]["comment_id"]), (7871693720, 7871614153))
        self.assertEqual(f["prompts"]["MP-G01"]["prompt_sha256"], self.d["mp_g01"]["prompt_sha256"])
        self.assertEqual(f["prompts"]["MP-G02"]["prompt_sha256"], self.d["mp_g02_next_step"]["prompt_sha256"])
        self.assertEqual(f["prompts"]["MP-G01"]["prompt_sha256"], digest(f["prompts"]["MP-G01"]["prompt"]))
        self.assertEqual(set(f["shared_specification"]), {"architecture", "framing", "prohibitions", "architecture_sha256"})
        self.assertEqual(f["shared_specification"]["architecture_sha256"], self.spec["architecture_sha256"])
        self.assertEqual(f["shared_specification_sha256"], digest(f["shared_specification"]))
        for lid, old in (("MP-G01", "d2fa82abfd1cac3ccc8e03d84e25fb65bd17eea19207e1c658dc9482adeb898b"),
                         ("MP-G02", "fecfab4eecd97208e3e4e78a8ab13f444e12415888fc1d1b1520f3ff372c0159")):
            ch = next(c for c in f["digest_changes"] if c["layout"] == lid)
            self.assertEqual((ch["from"], ch["to"]), (old, f["prompts"][lid]["prompt_sha256"]))
            self.assertIn("lens shift", ch["reason"])
        self.assertTrue({"paid generation", "provider dispatch", "prompt freeze", "V7", "record adoption"} <= set(f["not_authorized"]))
        self.assertEqual(f["freeze_candidate_sha256"], digest({k: v for k, v in f.items() if k != "freeze_candidate_sha256"}))

    def test_the_camera_sentence_reconciles_pitch_zero_with_the_horizon_by_lens_shift(self):
        a = CP.lens_shift_authority(self.geom)
        self.assertEqual((a["shift_y"], a["horizon_y_norm"], a["pitch_deg"], a["roll_deg"]), (0.058, 0.558, 0.0, 0.0))
        self.assertIn("pitch 0 so vertical architecture stays vertical", a["sources"]["pitch_rule"]["text"])
        for t in (self.d["mp_g01"]["prompt"], self.d["mp_g02_next_step"]["prompt_draft_on_2560x1440"]):
            for phrase in ("held level and untilted, pitch 0 degrees and roll 0 degrees", "vertical perspective-control lens shift moves the principal point "
                           "5.8 percent of the image height below the frame centre", "places the level horizon at 55.8 percent of the image height from the top",
                           "vertical lines stay vertical", "70 mm", "0.65 metres", "16.2 metres away", "38 degrees off the head-on axis"):
                self.assertIn(phrase, t)
            self.assertNotIn("pitch 0 degrees, roll 0 degrees, level horizon", t)
        self.assertEqual(self.pair["pair_problems"], [])

    def test_the_lens_shift_authority_refuses_any_inconsistency(self):
        for change, msg in ((lambda g: g["camera_solutions"]["right"].update(shift_y=0.06), "disagree"),
                            (lambda g: g["camera_solutions"]["primary"].update(pitch_deg=1.0), "not level"),
                            (lambda g: g["framing"].update(horizon_y_norm=0.56), "principal-point row")):
            g = copy.deepcopy(self.geom)
            change(g)
            with self.assertRaises(ValueError) as cm:
                CP.lens_shift_authority(g)
            self.assertIn(msg, str(cm.exception))

    def test_a_shared_specification_mismatch_is_refused(self):
        dusk = CP.sections(self.spec["dusk"], [2560, 1440])
        day = [(n, t + " Extra." if n == "architecture" else t) for n, t in CP.sections(self.spec["master"], [2560, 1440])]
        with self.assertRaises(ValueError):
            CP.freeze_candidate(dusk, day, "a", "b", self.spec["architecture_sha256"], self.pair, {})


if __name__ == "__main__":
    unittest.main()


class FinalApprovalAndRecordCrossCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.freeze = load(CP.FREEZE_OUT)
        cls.records = load(B.CALIBRATION)
        cls.own = cls.freeze["freeze_candidate_sha256"]
        cls.ok = {"issue": 239, "comment_id": 1, "quote": f"Approved: freeze candidate sha256 {cls.own}."}

    def test_committed_freeze_records_no_final_approval(self):
        self.assertEqual(self.freeze["status"], CP.FREEZE_STATUS)
        self.assertNotIn("final_approval", self.freeze)

    def test_the_generator_path_records_a_distinct_owner_approval(self):
        import calibration_runner as R
        import pilot_batch_controller as PBC
        final = CP.record_final_approval(self.freeze, self.ok, self.own)
        self.assertEqual((final["status"], final["final_approval"]), (CP.FINAL_STATUS, self.ok))
        self.assertEqual(CP.FINAL_STATUS, PBC.PROMPT_FINAL_STATUS)
        self.assertEqual(final["freeze_candidate_sha256"], digest({k: v for k, v in final.items() if k != "freeze_candidate_sha256"}))
        self.assertEqual(final["prompts"], self.freeze["prompts"])
        self.assertNotIn("prompt freeze", final["not_authorized"])
        self.assertTrue(PBC.prompt_final_approval(final))
        pair, spec = load(CP.PAIR_OUT), load(B.SPEC_OUT)
        self.assertEqual(R.freeze_problems(final, pair, spec["architecture_sha256"]), [])
        self.assertEqual(R.freeze_problems(self.freeze, pair, spec["architecture_sha256"]), [])
        for bad in (dict(final, final_approval={"issue": 239, "comment_id": 7871693720, "quote": "x"}), dict(final, final_approval=None)):
            bad = dict(bad)
            bad.pop("freeze_candidate_sha256")
            bad["freeze_candidate_sha256"] = digest(bad)
            self.assertTrue(R.freeze_problems(bad, pair, spec["architecture_sha256"]))
        smuggled = dict(self.freeze, final_approval=self.ok)
        smuggled.pop("freeze_candidate_sha256")
        smuggled["freeze_candidate_sha256"] = digest(smuggled)
        self.assertTrue(R.freeze_problems(smuggled, pair, spec["architecture_sha256"]), "an in-principle freeze never carries an approval")

    def test_the_in_principle_comment_and_bad_citations_are_refused(self):
        for bad in ({**self.ok, "comment_id": 7871693720}, {**self.ok, "comment_id": 7871614153}, {**self.ok, "comment_id": True},
                    {**self.ok, "comment_id": 0}, {**self.ok, "issue": 240}, {**self.ok, "quote": " "}, {"issue": 239, "comment_id": 1},
                    {**self.ok, "extra": 1}, None):
            with self.assertRaises(ValueError, msg=str(bad)):
                CP.record_final_approval(self.freeze, bad, self.own)
        with self.assertRaises(ValueError):
            CP.record_final_approval(dict(self.freeze, canvas=[1920, 1440]), self.ok, self.own)
        with self.assertRaises(ValueError):
            final = CP.record_final_approval(self.freeze, self.ok, self.own)
            CP.record_final_approval(final, {**self.ok, "comment_id": 2}, final["freeze_candidate_sha256"])

    def test_the_approved_freeze_digest_must_be_this_candidates(self):
        old = "4ead022b5dbb95e60e0609df881222f532d456ea5039f51fd7fbb5aed415ef07"
        self.assertNotEqual(old, self.own, "the candidate was regenerated since 4ead022b")
        with self.assertRaisesRegex(ValueError, "approved freeze digest"):
            CP.record_final_approval(self.freeze, self.ok, old)
        with self.assertRaisesRegex(ValueError, "approved freeze digest"):
            CP.record_final_approval(self.freeze, self.ok, None)
        with self.assertRaisesRegex(ValueError, "must name this candidate's freeze digest"):
            CP.record_final_approval(self.freeze, {**self.ok, "quote": f"Approved: freeze candidate sha256 {old}."}, self.own)
        with self.assertRaisesRegex(ValueError, "must name this candidate's freeze digest"):
            CP.record_final_approval(self.freeze, {**self.ok, "quote": "Approved."}, self.own)
        with self.assertRaisesRegex(ValueError, "does not carry"):
            CP.record_final_approval(self.freeze, {**self.ok, "quote": self.ok["quote"] + " Also " + "a" * 64}, self.own)
        p = self.freeze["prompts"]
        full = (f"MP-G01 {p['MP-G01']['prompt_sha256']} MP-G02 {p['MP-G02']['prompt_sha256']} shared {self.freeze['shared_specification_sha256']} "
                f"freeze candidate sha256 {self.own}")
        self.assertEqual(CP.record_final_approval(self.freeze, {**self.ok, "quote": full}, self.own)["status"], CP.FINAL_STATUS)

    def test_the_freeze_survives_record_adoption(self):
        import copy
        import hidpi_pair_records as HP
        from pathlib import Path
        cal = load(B.CALIBRATION)
        adopted = copy.deepcopy(cal)
        new = HP.mp_g01_rederived()
        adopted["layouts"]["MP-G01"]["records"] = [new[r["placement"]] for r in cal["layouts"]["MP-G01"]["records"]]
        self.assertEqual({r["placement"]: r["record_sha256"][:8] for r in adopted["layouts"]["MP-G01"]["records"]},
                         {"primary": "81b0ec7b", "right": "d6778bdf"})
        real = load
        fake = lambda p: adopted if Path(p) == Path(B.CALIBRATION) else real(p)  # noqa: E731
        with mock.patch.object(B, "load", fake), mock.patch.object(CP, "load", fake):
            after = CP.build_all()
            spec_after = B.build()[0]
        self.assertEqual(after[2]["freeze_candidate_sha256"], self.own, "adoption does not change the freeze")
        self.assertEqual(after[2], self.freeze)
        self.assertNotEqual(spec_after["spec_sha256"], load(B.SPEC_OUT)["spec_sha256"], "control: the spec's record checks do change")
        self.assertEqual(spec_after["architecture_sha256"], load(B.SPEC_OUT)["architecture_sha256"])

    def test_main_records_approval_only_when_given_and_writes_through_the_path(self):
        written = {}
        with mock.patch.object(CP, "write", lambda p, v: written.__setitem__(p, v)):
            q = f"Final approval: freeze candidate sha256 {self.own}"
            CP.main(["--final-approval-comment", "123", "--final-approval-quote", q, "--approved-freeze-sha256", self.own])
            self.assertEqual(written[CP.FREEZE_OUT]["final_approval"], {"issue": 239, "comment_id": 123, "quote": q})
            with self.assertRaises(ValueError):
                CP.main(["--final-approval-comment", "7871693720", "--final-approval-quote", q, "--approved-freeze-sha256", self.own])
            with self.assertRaises(ValueError):
                CP.main(["--final-approval-comment", "123", "--final-approval-quote", q])
            written.clear()
            CP.main([])
            self.assertEqual(written[CP.FREEZE_OUT]["status"], CP.FREEZE_STATUS)

    def test_mp_g01_records_carry_the_master_camera_solutions(self):
        cross = CP.calibration_records_cross_check()
        self.assertEqual({p: v[:8] for p, v in cross["MP-G02"].items()}, {"primary": "92ce4eb5", "right": "d1963439"})
        self.assertNotIn("MP-G01", cross, "no MP-G01 record digest is cited, so adoption cannot change the freeze")
        g = load(B.CALIBRATION)["layouts"]["MP-G01"]["records"]
        self.assertEqual(cross["camera_solution_sha256"], {r["placement"]: digest(r["proposed_virtual_design"]["camera_solution"]) for r in g})
        self.assertEqual(self.freeze["lens_shift_authority"]["sources"]["camera_solutions_identical"]["records"], cross)
        bad = copy.deepcopy(self.records)
        next(r for r in bad["layouts"]["MP-G01"]["records"] if r["placement"] == "right")["proposed_virtual_design"]["camera_solution"]["shift_x"] += 0.001
        with self.assertRaisesRegex(ValueError, "differ from the MP-G02"):
            CP.calibration_records_cross_check(bad)
        geom = B.build()[0]["master"]["geometry"]
        with self.assertRaisesRegex(ValueError, "differ from the MP-G02"):
            CP.lens_shift_authority(geom, bad)
        bent = copy.deepcopy(geom)
        bent["camera_solutions"]["right"]["shift_x"] += 0.001
        with self.assertRaisesRegex(ValueError, "not the active MP-G02 records"):
            CP.lens_shift_authority(bent)
        other = copy.deepcopy(self.records)
        next(r for r in other["layouts"]["MP-G02"]["records"] if r["placement"] == "primary")["record_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "not the active MP-G02 records"):
            CP.lens_shift_authority(geom, other)

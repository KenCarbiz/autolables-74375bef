"""Every output and evidence file of the lane is free of verified, certified, approved or similar standing claims."""
import json
import unittest
from unittest import mock

from common import EVIDENCE, OUT, claims, load


class NoStandingClaims(unittest.TestCase):
    def test_no_file_claims_a_forbidden_standing(self):
        files = sorted(OUT.rglob("*.json")) + sorted(EVIDENCE.rglob("*.json"))
        self.assertGreaterEqual(len(files), 15)
        for p in files:
            self.assertEqual(claims(json.loads(p.read_text())), [], p.name)

    def test_the_check_catches_a_nested_claim(self):
        self.assertEqual(claims({"a": [{"b": {"certified": True}}]}), [".a[0].b.certified"])
        self.assertEqual(claims({"a": {"certified": False, "approved": None}}), [])


def by_id_why(b, i):
    return next(a["why_it_blocks"] for a in b["approvals_required"] if a["id"] == i)


class AcceptancePacket(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import first_candidate_packet as FP
        cls.FP = FP
        cls.b = FP.build()

    def test_committed_packet_and_markdown_are_fresh(self):
        self.assertEqual(load(self.FP.PACKET_OUT), json.loads(json.dumps(self.b)))
        self.assertEqual(self.FP.PACKET_MD.read_text(), self.FP.markdown(self.b))

    def test_packet_lists_the_pair_canvas_camera_run_qc_closure_and_cost(self):
        b = self.b
        pair = load(OUT / "mp-g01-g02-matched-pair-v1.json")
        self.assertEqual(b["prompt_pair"]["pair_sha256"], pair["pair_sha256"])
        self.assertEqual(b["prompt_pair"]["only_differing_section"], "lighting")
        self.assertEqual((b["canvas"]["canvas"], b["canvas"]["transformation"], b["canvas"]["mp_g02"]), ([2560, 1440], "none", "owner-selected private calibration canvas (#239 comment 7871614153)"))
        t = b["camera"]["targets"]
        self.assertEqual((t["camera_height_m"], t["lens_equivalent_mm"], t["yaw_deg_from_head_on"], t["wheel_steering_deg"]), (0.65, 70.0, 38.0, 0.0))
        self.assertEqual(set(b["background_pair"]), {"daylight", "dusk", "spec_sha256"})
        self.assertEqual(b["qc"]["automated"], "pass")
        self.assertTrue(all(b["qc"]["bad_fixtures_rejected"].values()))
        self.assertEqual([r["vin"] for r in b["evidence_closure"]], ["5N1AL1HZ6VC346379", "5N1AL1F83VC332112"])
        self.assertIn("provider-unconfirmed", b["cost_estimate"]["price_status"])
        self.assertEqual(b["cost_estimate"]["real_spend_cents"], 0)

    def test_approvals_derive_from_the_runbook_and_the_standing_is_mock_only(self):
        b = self.b
        runbook = load(self.FP.CP.RUNBOOK)["blockers"]["first_image"]
        ids = [a["id"] for a in b["approvals_required"]]
        self.assertEqual(ids, [x["id"] for x in runbook] + ["official-logo-file"])
        self.assertEqual([r["id"] for r in b["resolved_owner_decisions"]], ["mp-g02-canvas", "prompt-pair-in-principle"])
        self.assertIn("final owner approval", by_id_why(b, "mp-g01-prompt-accepted"))
        self.assertEqual(b["prompt_pair"]["freeze_candidate"]["status"], "accepted in principle; final owner approval pending")
        for x in ("calibration-canvas-records-active", "provider-project", "staging", "owner-authorization", "calibration-V5-oem-dimensions-from-pinned-evidence"):
            self.assertIn(x, ids)
        self.assertNotIn("runner-scope", ids, "runner scope is computed met, so it is not an approval")
        by = {a["id"]: a for a in b["approvals_required"]}
        self.assertTrue(all(a["owner"] == x["owner"] for a, x in zip(b["approvals_required"], runbook)))
        self.assertIn("non-mock runs stay locked", by["calibration-V7-owner-authorization-for-a-private-calibration-candidate"]["why_it_blocks"])
        self.assertIn("non-OEM", by["calibration-V5-oem-dimensions-from-pinned-evidence"]["why_it_blocks"])
        self.assertTrue(all(a["why_it_blocks"] and a["status"] == "required" for a in b["approvals_required"]))
        self.assertNotIn("evidence_gates", b)
        self.assertEqual((b["satisfies_real_gates"], b["mock_only"]), (False, True))
        self.assertIn("not certified", b["standing"])
        self.assertEqual(claims(b), [])

    def test_the_secondary_vin_says_it_has_no_main_transcription(self):
        rows = {r["vin"]: r for r in self.b["evidence_closure"]}
        self.assertTrue(rows["5N1AL1F83VC332112"]["c_codes"]["transcription_basis"].startswith("no main transcription: a separate owner upload (document 2b49ec40"))
        self.assertIn("not committed) with a machine transcription", rows["5N1AL1F83VC332112"]["c_codes"]["transcription_basis"])
        self.assertTrue(rows["5N1AL1HZ6VC346379"]["c_codes"]["transcription_basis"].startswith("main transcription"))
        self.assertEqual((rows["5N1AL1F83VC332112"]["c_codes"]["paint_code"]["value"], rows["5N1AL1HZ6VC346379"]["c_codes"]["paint_code"]["value"]), ("QBE", "XKJ"))
        self.assertIn("no main transcription", self.FP.PACKET_MD.read_text())

if __name__ == "__main__":
    unittest.main()


class FirstImageChecklist(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import first_image_checklist as FC
        cls.FC = FC
        cls.b = FC.build()
        cls.runbook = load(FC.RUNBOOK)

    def test_committed_checklist_and_markdown_are_fresh(self):
        self.assertEqual(load(self.FC.JSON_OUT), json.loads(json.dumps(self.b)))
        self.assertEqual(self.FC.MD_OUT.read_text(), self.FC.markdown(self.b))

    def test_three_sections_derive_from_the_runbook_and_keep_every_blocker(self):
        s = self.b["sections"]
        self.assertEqual([r["id"] for r in s["a_first_private_calibration_image"]], [x["id"] for x in self.runbook["blockers"]["first_image"]])
        self.assertEqual([r["id"] for r in s["b_full_catalog"]], [x["id"] for x in self.runbook["blockers"]["full_catalog_additional"]])
        self.assertEqual([r["id"] for r in s["c_production_launch"]], ["production-deployment", "destination-activation", "official-logo-file",
                                                                        "production-records-adoption"])
        ids = [r["id"] for v in s.values() for r in v]
        self.assertEqual(len(ids), len(set(ids)))
        for rows in s.values():
            for r in rows:
                self.assertIn(r["owner"], ("claude", "chatgpt", "external-evidence", "ken"), r["id"])
                self.assertTrue(r["what_clears_it"] and r["status"] == self.FC.STATUS_OVERRIDE.get(r["id"], "open"), r["id"])
        self.assertNotIn("runner-scope", ids)
        self.assertIn("runner-scope", self.b["first_image_met_in_this_build"])
        self.assertEqual(self.b["counts"], {k: len(v) for k, v in s.items()})

    def test_a_dropped_or_reopened_blocker_is_caught(self):
        rb = json.loads(json.dumps(self.runbook))
        rb["blockers"]["first_image"] = rb["blockers"]["first_image"][1:]
        self.assertNotEqual([r["id"] for r in self.FC.sections(rb, None)["a_first_private_calibration_image"]],
                            [x["id"] for x in self.runbook["blockers"]["first_image"]])

    def test_procedure_is_ordered_and_names_who_and_how_to_verify(self):
        p = self.b["first_image_procedure"]
        self.assertEqual([x["order"] for x in p], list(range(1, 18)))
        self.assertTrue(all(x["who"] and x["action"] and x["verification"] for x in p))
        build = next(x for x in p if "--build-calibration" in x.get("command", ""))
        self.assertIn(self.b["calibration_plan"]["plan_sha256"][:12], build["verification"])
        self.assertEqual([x["order"] for x in p if "--type authorize" in x.get("command", "")], [13])
        self.assertTrue(p[0]["action"].startswith("post the record adoption statement"))
        self.assertIn("re-point the active MP-G01", p[1]["action"])
        self.assertTrue(p[2]["action"].startswith("record final approval"))
        self.assertIn("--approved-freeze-sha256", p[3]["command"])
        self.assertEqual(self.b["posting_order"][0], "Ken posts record adoption")
        self.assertTrue(self.b["posting_order"][5].startswith("Ken authorizes the rebuilt plan last"))
        self.assertLess(next(x["order"] for x in p if "send --oem" in x.get("command", "")), next(x["order"] for x in p if "--type certified" in x.get("command", "")))

    def test_plan_refused_on_all_six_and_v5_gap_reported(self):
        c = self.b["calibration_plan"]
        self.assertEqual((c["item"], c["attempts_allowed"], c["worst_case_cents"], c["dispatch_authorized"]), ("calibration-infiniti-mp-g01", 3, 675, False))
        self.assertEqual([w.split(":")[0] for w in c["real_provider_refusals_today"]], c["real_provider_conditions"])
        t = self.b["qx60_v5_gate_trial"]["trial_from_brochure_pin"]
        self.assertFalse(t["passes"])
        self.assertEqual(len(t["reasons"]), 4)
        self.assertIn("587fc9b9", self.b["historical_provenance"]["what_clears_it"])
        self.assertIn("PR #1", self.b["historical_provenance"]["what_clears_it"])
        self.assertIn("only where the private manifest is mounted", self.b["historical_provenance"]["byte_proof"])
        self.assertEqual((self.b["dispatched"], self.b["authorized"]), (False, False))

    def test_procedure_commands_match_the_runner_and_the_gates(self):
        p = {x["order"]: x for x in self.b["first_image_procedure"]}
        freeze = load(self.FC.CP.FREEZE_OUT)
        for lid in ("MP-G01", "MP-G02"):
            self.assertIn(freeze["prompts"][lid]["prompt_sha256"][:12], p[3]["action"])
        self.assertIn("4ecefbafd22d", p[3]["action"])
        self.assertIn(freeze["freeze_candidate_sha256"][:12], p[3]["verification"])
        self.assertIn("--final-approval-comment", p[4]["command"])
        self.assertIn("--approved-freeze-sha256", p[4]["command"])
        self.assertIn("7871693720) does not count", p[3]["action"])
        for k in ("--valid-from", "--valid-until", "--actor <owner account id>"):
            self.assertIn(k, p[13]["command"])
        self.assertIn("--log", p[13]["verification"])
        for k in ("ALX_SHARP_MODULE=", "OPENAI_API_KEY=", "OPENAI_PROJECT_ID=", "--historical-manifest", "MARKETPASS_ORIGINALS_MANIFEST"):
            self.assertIn(k, p[14]["command"])
        self.assertNotIn("--references", p[14]["command"])
        self.assertNotRegex(p[14]["command"], r"sk-[A-Za-z0-9]")
        self.assertIn("calibration-original-exclusions.json", p[14]["verification"])
        self.assertIn("provider-price-evidence-v1.json", p[9]["verification"])
        self.assertIn("S5-provider-price-confirmed", p[9]["verification"])
        self.assertIn("mp_generation_authorize", self.b["owner_authorization_mirror"])
        self.assertIn("both agree", self.b["owner_authorization_mirror"])
        self.assertIn("agree", p[10]["verification"])

    def test_tier_c_is_labelled_policy_and_c12_sits_in_tier_b(self):
        for r in self.b["sections"]["c_production_launch"]:
            self.assertIn("owner policy list", r["source"])
        self.assertEqual(self.b["historical_provenance"]["tier"], "b_full_catalog")
        c12 = next(r for r in self.b["sections"]["b_full_catalog"] if r["id"] == "C12-historical-bytes-on-a-pinned-ref")
        self.assertEqual(c12["owner"], "ken")
        self.assertIn("587fc9b9", c12["what_clears_it"])

    def test_owner_references_cite_the_provider_checklist_and_the_account_procedure(self):
        o = self.b["owner_references"]
        self.assertEqual((o["openai_dashboard_checklist"]["file"], o["openai_dashboard_checklist"]["key"]),
                         ("scripts/marketpass-media/provider-confirmation-v1.json", "owner_dashboard_checklist"))
        self.assertEqual(o["account_procedure"]["file"], "scripts/marketpass-media/account_registration_plan.py")
        rows = {r["id"]: r for r in self.b["sections"]["a_first_private_calibration_image"]}
        self.assertIn("account_registration_plan.py", rows["accounts"]["what_clears_it"])
        self.assertIn("owner_dashboard_checklist", rows["provider-project"]["what_clears_it"])
        dash = load(self.FC.PROVIDER)["owner_dashboard_checklist"]
        self.assertFalse(any(item in json.dumps(self.b) for item in dash), "the checklist cites the dashboard items, never copies them")
        self.assertEqual(claims(self.b), [])


class HidpiPairRecords(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import hidpi_pair_records as HP
        cls.HP = HP
        cls.b, cls.svgs = HP.build()

    def test_committed_records_and_schematics_are_fresh(self):
        self.assertEqual(load(self.HP.JSON_OUT), json.loads(json.dumps(self.b)))
        for k, v in self.svgs.items():
            self.assertEqual((self.HP.SVG_DIR / k).read_text(), v, k)
        self.assertEqual(sorted(p.name for p in self.HP.SVG_DIR.iterdir()), sorted(self.svgs))

    def test_standing_stays_proposed_and_inactive(self):
        self.assertEqual((self.b["status"], self.b["active"], self.b["adopted"]), ("proposed; inactive; not adopted", False, False))
        self.assertEqual(claims(self.b), [])
        self.assertTrue(self.b["canvas"]["registry_unchanged_since_canvas_authority"])
        self.assertFalse(self.b["canvas"]["destination_canvases_changed"])

    def test_mp_g02_records_are_recomputed_and_equivalent(self):
        fresh = self.HP.mp_g02_hidpi()
        self.assertEqual({pl: r["record_sha256"] for pl, r in fresh.items()}, self.b["proposed_records"]["MP-G02"])
        self.assertEqual(self.b["proposed_records"]["MP-G02"], {"primary": "e59be9863cb21e9513d4f298ef876196d9eb1a536b24e8664e15feca2431308f",
                                                                 "right": "34b63fd1f4e1056ee80d2c3a1995f0df799a975b3517238ab7ed8323664b00df"})
        self.assertTrue(all(e["equivalent"] for e in self.b["equivalence_to_active_desktop"]))
        for p in self.b["hidpi_pair_identity"]:
            self.assertTrue(p["camera_solution_identical"] and p["building_identical"] and p["normalized_equivalent"] and p["only_lighting_and_surface_differ"])
        for rows in self.b["owner_target_checks"].values():
            self.assertTrue(all(r["pass"] for r in rows))
            self.assertEqual({r["id"]: r["derived"] for r in rows if r["id"] in ("shift_y", "horizon_y_norm", "frame_width_pct")},
                             {"shift_y": 0.058, "horizon_y_norm": 0.558, "frame_width_pct": 56.0})
        e = self.b["engineering"]
        self.assertTrue(e["complete"])
        self.assertEqual(e["gate_engineering_unmet"], [])
        self.assertEqual((e["mp_g02_canvas_selection"]["source_comment"], e["mp_g02_canvas_selection"]["valid"]), (7871614153, True))

    def test_mp_g01_is_rederived_on_concrete_and_the_active_records_are_untouched(self):
        t = {(r["canvas"], r["placement"]): r for r in self.b["mp_g01_ground_transition"]["records"]}
        self.assertEqual({k: (v["previous"][:8], v["rederived"][:8]) for k, v in t.items()},
                         {("desktop", "primary"): ("f8a86c99", "81b0ec7b"), ("desktop", "right"): ("a9e07045", "d6778bdf"),
                          ("hidpi", "primary"): ("6ebbad61", "bf22f404"), ("hidpi", "right"): ("9ffaefb9", "5f48dc38")})
        for v in t.values():
            self.assertTrue(v["unchanged"] and v["geometry_camera_reprojection_identical"] and v["sheen_and_shadows_identical"])
            self.assertEqual((v["surface_before"], v["surface_after"]), ("wet-look dark asphalt", "dry concrete forecourt"))
            self.assertEqual(v["ground_decision"], {"issue": 239, "comment_id": 7858510008})
        cal = load(self.HP.B.CALIBRATION)["layouts"]["MP-G01"]["records"]
        self.assertEqual({r["placement"]: r["record_sha256"] for r in cal}, self.HP.PREVIOUS_MP_G01["desktop"], "the active records are not re-pointed")
        self.assertEqual(self.b["active_records"]["MP-G01"], self.HP.PREVIOUS_MP_G01["desktop"])
        for r in self.b["mp_g01_rederived_desktop_records"] + list(self.HP.mp_g01_hidpi().values()):
            self.assertEqual(r["proposed_virtual_design"]["surface"]["reflection"]["surface"], "dry concrete forecourt")
        for p in self.b["hidpi_pair_identity"] + self.b["desktop_pair_identity"]:
            self.assertTrue(p["ground_surface_equal"] and p["only_lighting_and_surface_differ"])
        self.assertTrue(self.b["engineering"]["mp_g01_rederived_desktop_gate_engineering_met"])

    def test_geometry_unchanged_catches_any_other_difference(self):
        import copy
        old, new = self.HP.mp_g01_rederived(ground=False)["primary"], self.HP.mp_g01_rederived()["primary"]
        self.assertTrue(self.HP.geometry_unchanged(old, new)["unchanged"])
        moved = copy.deepcopy(new)
        moved["derived_virtual_geometry"]["horizon_y_norm"] += 0.001
        self.assertFalse(self.HP.geometry_unchanged(old, moved)["geometry_camera_reprojection_identical"])
        for path in (("reflection", "ground_reflectance"), ("reflection", "mirror_plane"), ("shadow", "penumbra")):
            other = copy.deepcopy(new)
            other["proposed_virtual_design"]["surface"][path[0]][path[1]] = "changed"
            self.assertFalse(self.HP.geometry_unchanged(old, other)["sheen_and_shadows_identical"], path)

    def test_build_refuses_a_stale_previous_derivation_or_unrederived_authority_records(self):
        with mock.patch.dict(self.HP.PREVIOUS_MP_G01, {"desktop": {"primary": "0" * 64, "right": "1" * 64}}):
            with self.assertRaisesRegex(ValueError, "no longer recomputes"):
                self.HP.build()
        with mock.patch.object(self.HP, "mp_g01_hidpi", lambda: self.HP.mp_g01_rederived(hidpi=True, ground=False)):
            with self.assertRaisesRegex(ValueError, "not the re-derived ones"):
                self.HP.build()

    def test_v1_refuses_a_layout_that_mixes_ground_decisions(self):
        _, VL = self.HP.CA._scene()
        new, old = self.HP.mp_g01_rederived(), self.HP.mp_g01_rederived(ground=False)
        g = VL.calibration_render_eligible("MP-G01", [new["primary"], old["right"]], isolation=[])
        r = next(x for x in g["requirements"] if x["id"] == "V1-deterministic-scene-recomputes-to-its-digests")
        self.assertFalse(r["met"])
        self.assertEqual(r["detail"], "the layout's records mix ground decisions")
        for recs in ([new["primary"], new["right"]], [old["primary"], old["right"]]):
            g = VL.calibration_render_eligible("MP-G01", recs, isolation=[])
            self.assertTrue({x["id"]: x["met"] for x in g["requirements"]}["V1-deterministic-scene-recomputes-to-its-digests"])

    def test_pair_identity_needs_the_same_ground_material(self):
        g01 = self.HP.mp_g01_rederived(hidpi=True, ground=False)
        p = self.HP.pair_identity(g01["primary"], self.HP.mp_g02_hidpi()["primary"])
        self.assertFalse(p["ground_surface_equal"] or p["only_lighting_and_surface_differ"])

    def test_the_ground_decision_is_scoped_and_recomputed_by_v1(self):
        _, VL = self.HP.CA._scene()
        for lid, gd in (("MP-G02", 7858510008), ("MP-G01", 1), ("CR-G01", 7858510008)):
            with self.assertRaises(ValueError):
                VL.surface(lid, gd)
        recs = list(self.HP.mp_g01_rederived().values())
        g = VL.calibration_render_eligible("MP-G01", recs, isolation=[])
        self.assertTrue({r["id"]: r["met"] for r in g["requirements"]}["V1-deterministic-scene-recomputes-to-its-digests"])
        import copy
        forged = copy.deepcopy(recs)
        for r in forged:
            r["proposed_virtual_design"]["surface"].pop("ground_decision")
        g = VL.calibration_render_eligible("MP-G01", forged, isolation=[])
        self.assertFalse({r["id"]: r["met"] for r in g["requirements"]}["V1-deterministic-scene-recomputes-to-its-digests"],
                         "a record cannot claim the concrete surface without the recorded decision")

    def test_checks_refuse_a_changed_camera_or_building(self):
        import copy
        g01, g02 = self.HP.mp_g01_hidpi(), self.HP.mp_g02_hidpi()
        bad = copy.deepcopy(g02["primary"])
        bad["proposed_virtual_design"]["camera_solution"]["camera_height_m"] = 0.7
        self.assertFalse(self.HP.pair_identity(g01["primary"], bad)["camera_solution_identical"])
        bad = copy.deepcopy(g02["primary"])
        bad["proposed_virtual_design"]["building"]["setback_m"] += 1
        p = self.HP.pair_identity(g01["primary"], bad)
        self.assertFalse(p["building_identical"] or p["only_lighting_and_surface_differ"])
        bad = copy.deepcopy(g02["primary"])
        bad["derived_virtual_geometry"]["horizon_y_norm"] = 0.57
        self.assertFalse(next(r for r in self.HP.owner_target_checks(bad) if r["id"] == "horizon_y_norm")["pass"])
        bad["proposed_virtual_design"]["camera_solution"]["shift_y"] = 0.06
        self.assertFalse(next(r for r in self.HP.owner_target_checks(bad) if r["id"] == "shift_y")["pass"])

    def test_schematics_are_bound_to_the_record_digests(self):
        import hashlib
        for name, meta in self.b["schematics"]["files"].items():
            text = self.svgs[name]
            self.assertEqual(hashlib.sha256(text.encode()).hexdigest(), meta["sha256"])
            self.assertEqual(len(meta["records"]), 2)
            for d in meta["records"]:
                self.assertIn(d, text)
            self.assertIn("NOT ARTWORK", text)
        self.assertEqual(sorted(self.b["schematics"]["files"]), ["mp-g01-desktop-vs-hidpi-primary.svg", "mp-g01-desktop-vs-hidpi-right.svg",
                                                                 "mp-g01-vs-mp-g02-hidpi-primary.svg", "mp-g01-vs-mp-g02-hidpi-right.svg",
                                                                 "mp-g02-desktop-vs-hidpi-primary.svg", "mp-g02-desktop-vs-hidpi-right.svg"])

    def test_roofline_is_reconciled_by_definition_without_changing_targets(self):
        r = self.b["roofline_reconciliation"]
        rec = desk = load(self.HP.B.CALIBRATION)["layouts"]["MP-G02"]["records"][0]
        self.assertEqual(r["computed"]["value_deg"], desk["derived_virtual_geometry"]["roofline_deg"])
        self.assertEqual(next(c for c in rec["reprojection_checks"] if c["id"] == "roofline-vs-primary-reference")["target"], 10.2)
        self.assertFalse(r["targets_changed"])
        self.assertTrue(r["same_sign_convention"])
        self.assertEqual(r["definitions_within_half_degree_of_10_2"], ["illustration.half_roof_to_base_convergence_deg"])
        self.assertAlmostEqual(r["illustration_definitions_deg"]["front_roof_edge_chord_deg"], 15.0512, places=3)
        self.assertGreater(r["illustration_definitions_deg"]["meeting_point_above_drawn_horizon_px"], 0)
        self.assertLess(r["what_10_2_would_need"]["sky_pct_at_that_setback"], r["what_10_2_would_need"]["printed_sky_pct"])


class FinalPromptPacket(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import prompt_acceptance_packet as PA
        cls.PA = PA
        cls.b = PA.build()

    def test_committed_packet_is_fresh_and_pending(self):
        self.assertEqual(load(self.PA.JSON_OUT), json.loads(json.dumps(self.b)))
        self.assertEqual(self.PA.MD_OUT.read_text(), self.PA.markdown(self.b))
        self.assertEqual((self.b["accepted"], self.b["adopted"], self.b["v7"]), (False, False, None))
        self.assertTrue(self.b["status"].startswith("pending"))
        self.assertEqual(claims(self.b), [])

    def test_full_prompts_and_digests(self):
        from common import digest
        p = self.b["prompts"]
        self.assertEqual(p["MP-G01"]["prompt_sha256"], "f2ec6f4154509c7449ea88b5b2237b32343897a48a5c2876c1a1b8db5a57f8a7")
        self.assertEqual(p["MP-G02"]["prompt_sha256"], "4ecefbafd22d3e3334949f476ed5a2cf0d5447d8c9bb5d0daf558934724a4452")
        for v in p.values():
            self.assertEqual(digest(v["prompt"]), v["prompt_sha256"])

    def test_only_lighting_differs_and_the_split_refuses_otherwise(self):
        import copy
        s = self.b["architecture_identical_proof"]["string_split"]
        self.assertNotEqual(s["lighting_sha256"]["MP-G01"], s["lighting_sha256"]["MP-G02"])
        freeze, spec = load(self.PA.CP.FREEZE_OUT), load(self.PA.B.SPEC_OUT)
        bad = copy.deepcopy(freeze)
        bad["prompts"]["MP-G02"]["prompt"] = bad["prompts"]["MP-G02"]["prompt"].replace("Do not show:", "Do not show at all:")
        with self.assertRaises(ValueError):
            self.PA.split_on_lighting(bad, spec)
        bad = copy.deepcopy(freeze)
        bad["prompts"]["MP-G01"]["prompt"] = bad["prompts"]["MP-G01"]["prompt"].replace("38 degrees", "39 degrees", 1)
        with self.assertRaises(ValueError):
            self.PA.split_on_lighting(bad, spec)
        real = self.PA.CP.sections

        def drifted(sp, canvas):
            secs = real(sp, canvas)
            return [(n, t + " Drift." if n == "header" and sp is spec["master"] else t) for n, t in secs]
        bad = copy.deepcopy(freeze)
        bad["prompts"]["MP-G02"]["prompt"] = " ".join(t for _, t in drifted(spec["master"], freeze["canvas"]))
        with mock.patch.object(self.PA.CP, "sections", drifted):
            with self.assertRaisesRegex(ValueError, "before or after the lighting section differs"):
                self.PA.split_on_lighting(bad, spec)

    def test_approval_language_names_every_digest(self):
        a = self.b["approval_language"]
        for d in (self.b["prompts"]["MP-G01"]["prompt_sha256"], self.b["prompts"]["MP-G02"]["prompt_sha256"], self.b["freeze_candidate"]["freeze_candidate_sha256"]):
            self.assertIn(d, a["final_prompt_approval"])
        for by in self.b["proposed_calibration_records"]["proposed"].values():
            for d in by.values():
                self.assertIn(d, a["record_adoption"])
        for d in self.b["proposed_calibration_records"]["proposed"]["MP-G01"].values():
            self.assertIn(d, a["v7"])
        import hidpi_pair_records as HP
        g01 = HP.mp_g01_hidpi()
        for pl in ("primary", "right"):
            self.assertIn(f"{pl} {g01[pl]['scene_sha256']} (record {g01[pl]['record_sha256']})", a["v7"], pl)
        self.assertEqual(len([k for by in self.b["proposed_calibration_records"]["proposed"].values() for k in by]), 6)
        self.assertNotIn("f8a86c99654e373e", a["record_adoption"])
        self.assertIn("SHA-256 of each prompt encoded as a JSON string", a["final_prompt_approval"])
        self.assertIn("ensure_ascii=True", self.b["independent_review_requirements"][0])
        for k in ("final_prompt_approval", "record_adoption", "v7"):
            self.assertIn("not", a[k])
        self.assertIn("7871693720 never counts", " ".join(a["how_to_post"]))
        how = " ".join(a["how_to_post"])
        self.assertLess(how.index("(1) record adoption"), how.index("(3) final prompt approval naming the current freeze digest"))
        self.assertIn("--approved-freeze-sha256", how)
        self.assertIn(self.b["freeze_candidate"]["freeze_candidate_sha256"], a["final_prompt_approval"])


class CommissioningPackageAndPilot(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import commissioning_package as CK
        cls.CK = CK
        cls.pkg, cls.pilot = CK.build()
        cls.checklist = load(CK.FC.JSON_OUT)

    def test_committed_outputs_are_fresh(self):
        CK = self.CK
        self.assertEqual(load(CK.PKG_JSON), json.loads(json.dumps(self.pkg)))
        self.assertEqual(load(CK.PILOT_JSON), json.loads(json.dumps(self.pilot)))
        self.assertEqual(CK.PKG_MD.read_text(), CK.package_md(self.pkg))
        self.assertEqual(CK.PILOT_MD.read_text(), CK.pilot_md(self.pilot))
        self.assertEqual(claims(self.pkg) + claims(self.pilot), [])

    def test_the_package_is_the_smallest_complete_one(self):
        i = self.pkg["item"]
        plan = self.CK.PBC.calibration_plan("infiniti", *self.CK.PBC.committed_calibration_inputs())
        self.assertEqual((i["id"], i["attempts_allowed"], i["worst_case_cents"], i["worst_case_usd"], i["canvas"], i["plan_sha256"]),
                         ("calibration-infiniti-mp-g01", 3, 675, "$6.75", [2560, 1440], plan["plan_sha256"]))
        self.assertIn("never a QX60 deliverable", i["kind"])
        self.assertEqual(self.pkg["authorization"]["max_days"], 7)
        self.assertIn("--type emergency-stop", self.pkg["emergency_stop"]["command"])
        self.assertIn("does not revoke", self.pkg["emergency_stop"]["revocation"])
        self.assertEqual([r["order"] for r in self.pkg["rollback"]], [1, 2, 3, 4, 5, 6])
        self.assertIn("REAL_DISPATCH_ENABLED is false", self.pkg["rollback"][1]["action"])
        self.assertIn("calibration_dir_problems", self.pkg["rollback"][4]["verify"])
        self.assertEqual(len(self.pkg["first_image_requirements"]), 11)

    def test_pilot_classifies_every_full_catalog_gate_once(self):
        b = [r["id"] for r in self.checklist["sections"]["b_full_catalog"]]
        need = [r["id"] for r in self.pilot["pilot_prerequisites"] if r["id"] in b]
        nob = [r["id"] for r in self.pilot["not_blocking_the_pilot"]]
        self.assertEqual(sorted(need + nob), sorted(b))
        self.assertFalse(set(need) & set(nob))
        self.assertEqual([r["id"] for r in self.pilot["first_image_requirements"]],
                         [r["id"] for r in self.checklist["sections"]["a_first_private_calibration_image"]])
        for r in self.pilot["not_blocking_the_pilot"]:
            if r["id"].startswith(("RI-", "CR-")) or "customer" in r["id"]:
                self.assertRegex(r["why"], "locked")
        self.assertIn("Inventory and Customer Room stay locked and are never activated by this pilot", self.pilot["unchanged"])
        self.assertIn("not a QX60 deliverable", self.pilot["scope"]["first_calibration"])
        import copy
        bad = copy.deepcopy(self.checklist)
        bad["sections"]["b_full_catalog"].append({"id": "new-gate", "owner": "ken"})
        with self.assertRaisesRegex(ValueError, "unclassified"):
            self.CK.pilot_proposal(bad, load(self.CK.READINESS))
        with mock.patch.dict(self.CK.PILOT_NEEDS, {"C12-historical-bytes-on-a-pinned-ref": "x"}):
            with self.assertRaisesRegex(ValueError, "classified twice"):
                self.CK.pilot_proposal(self.checklist, load(self.CK.READINESS))
        dup = copy.deepcopy(self.checklist)
        dup["sections"]["b_full_catalog"].append(dict(dup["sections"]["b_full_catalog"][0]))
        with self.assertRaisesRegex(ValueError, "classified twice"):
            self.CK.pilot_proposal(dup, load(self.CK.READINESS))
        rules = " ".join(self.pkg["never_delivered"]["exclusion_rules"])
        for k in ("before any calibration image byte", "every image file", "not a JSON object", "always read", "its own --out only"):
            self.assertIn(k, rules)

    def test_owner_inputs_are_facts_that_match_the_evidence(self):
        st = load(self.CK.MEDIA / "evidence" / "infiniti-2027" / "sticker-evidence-v1.json")
        held = next(r for r in st["owner_held"] if r["vin"] == "5N1AL1HZ6VC346379")
        self.assertEqual(self.CK.OWNER_INPUTS["window_sticker_346379"]["sha256"], held["document_sha256"])
        import hashlib
        for c in (self.pkg["cited_methodology"], self.pilot["cited_methodology"]):
            self.assertEqual(sorted(c), ["official_logo_receipt", "physical_measurement_protocol", "production_output_methodology",
                                         "qx60_346379_evidence_package", "v5_methodology"])
            for v in c.values():
                self.assertEqual(hashlib.sha256((self.CK.MEDIA.parents[1] / v["file"]).read_bytes()).hexdigest(), v["sha256"])
        lg = self.CK.OWNER_INPUTS["official_logo_files"]
        self.assertEqual([f["sha256"][:8] for f in lg["files"]], ["9f4b7fb0", "58dd3757", "a93b77cc"])
        row = next(r for r in self.CK.FC.build()["sections"]["c_production_launch"] if r["id"] == "official-logo-file")
        self.assertEqual(row["status"], "received (raster); a white version with transparency or vector is preferred")

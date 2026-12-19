"""Every output and evidence file of the lane is free of verified, certified, approved or similar standing claims."""
import json
import unittest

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
                self.assertTrue(r["what_clears_it"] and r["status"] == "open", r["id"])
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
        self.assertEqual([x["order"] for x in p], list(range(1, 16)))
        self.assertTrue(all(x["who"] and x["action"] and x["verification"] for x in p))
        build = next(x for x in p if "--build-calibration" in x.get("command", ""))
        self.assertIn(self.b["calibration_plan"]["plan_sha256"][:12], build["verification"])
        self.assertEqual([x["order"] for x in p if "--type authorize" in x.get("command", "")], [11])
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
            self.assertIn(freeze["prompts"][lid]["prompt_sha256"][:12], p[1]["action"])
        self.assertIn("4ecefbafd22d", p[1]["action"])
        self.assertIn("--final-approval-comment", p[1]["command"])
        self.assertIn("7871693720) does not count", p[1]["action"])
        for k in ("--valid-from", "--valid-until", "--actor <owner account id>"):
            self.assertIn(k, p[11]["command"])
        self.assertIn("--log", p[11]["verification"])
        for k in ("ALX_SHARP_MODULE=", "OPENAI_API_KEY=", "OPENAI_PROJECT_ID=", "--historical-manifest", "MARKETPASS_ORIGINALS_MANIFEST"):
            self.assertIn(k, p[12]["command"])
        self.assertNotIn("--references", p[12]["command"])
        self.assertNotRegex(p[12]["command"], r"sk-[A-Za-z0-9]")
        self.assertIn("calibration-original-exclusions.json", p[12]["verification"])
        self.assertIn("provider-price-evidence-v1.json", p[7]["verification"])
        self.assertIn("S5-provider-price-confirmed", p[7]["verification"])
        self.assertIn("mp_generation_authorize", self.b["owner_authorization_mirror"])
        self.assertIn("both agree", self.b["owner_authorization_mirror"])
        self.assertIn("agree", p[8]["verification"])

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

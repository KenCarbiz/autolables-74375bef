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
        self.assertEqual((b["canvas"]["canvas"], b["canvas"]["transformation"], b["canvas"]["mp_g02"]), ([2560, 1440], "none", "proposed pending owner canvas adoption"))
        t = b["camera"]["targets"]
        self.assertEqual((t["camera_height_m"], t["lens_equivalent_mm"], t["yaw_deg_from_head_on"], t["wheel_steering_deg"]), (0.65, 70.0, 38.0, 0.0))
        self.assertEqual(set(b["background_pair"]), {"daylight", "dusk", "spec_sha256"})
        self.assertEqual(b["qc"]["automated"], "pass")
        self.assertTrue(all(b["qc"]["bad_fixtures_rejected"].values()))
        self.assertEqual([r["vin"] for r in b["evidence_closure"]], ["5N1AL1HZ6VC346379", "5N1AL1F83VC332112"])
        self.assertIn("provider-unconfirmed", b["cost_estimate"]["price_status"])
        self.assertEqual(b["cost_estimate"]["real_spend_cents"], 0)

    def test_exact_approvals_each_say_why_and_the_standing_is_mock_only(self):
        b = self.b
        self.assertEqual([a["id"] for a in b["approvals_required"]],
                         ["prompt-acceptance", "mp-g02-canvas", "reviewer-and-accounts", "v7", "spend", "live-switch", "official-logo-file"])
        self.assertTrue(all(a["why_it_blocks"] and a["status"] == "required" for a in b["approvals_required"]))
        self.assertEqual((b["satisfies_real_gates"], b["mock_only"]), (False, True))
        self.assertIn("not certified", b["standing"])
        self.assertEqual(claims(b), [])
        self.assertIn("non-OEM", next(g for g in b["evidence_gates"] if g["id"] == "V5")["why_it_blocks"])


if __name__ == "__main__":
    unittest.main()

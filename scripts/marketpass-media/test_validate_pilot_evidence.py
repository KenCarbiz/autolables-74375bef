"""The pilot evidence re-check: offline checks pass, tampering is caught, and
nothing unverified is promoted."""
import copy
import json
import unittest

import validate_pilot_evidence as v


class EvidenceValidation(unittest.TestCase):
    def setUp(self):
        self.r = v.offline()

    def test_offline_checks_pass_and_match_the_committed_report(self):
        self.assertEqual(v.failures(self.r), [])
        committed = json.loads(v.OUT.read_text())
        self.assertEqual(committed["offline"]["offline_sha256"], self.r["offline_sha256"])

    def test_committed_document_recheck_found_both_originals_intact(self):
        d = json.loads(v.OUT.read_text())["document_recheck"]
        self.assertEqual(set(d), {"qx60", "tucson"})
        for r in d.values():
            self.assertTrue(r["digest_matches_intake"] and r["bytes_match_intake"])
        self.assertEqual(d["tucson"]["fresh_parse_problems"], [])
        self.assertTrue(all(d["tucson"]["fresh_parse_agrees"].values()))

    def test_tampered_price_or_option_string_fails(self):
        qx = json.loads(v.INTAKES["qx60"].read_text())
        bad = copy.deepcopy(qx)
        bad["transcription"]["total_usd"] = 62335.0
        self.assertFalse(v.check_qx60(bad)["price_arithmetic"]["adds_up"])
        bad = copy.deepcopy(qx)
        bad["transcription"]["opt"] = "B-C03M92B10E10L11S55"
        self.assertFalse(v.check_qx60(bad)["structural_reading"]["option_tokens"])
        tu = json.loads(v.INTAKES["tucson"].read_text())
        bad = copy.deepcopy(tu)
        bad["transcription"]["vin"] = "5NMJECDE9TH818500"
        self.assertFalse(v.check_tucson(bad)["vin"]["check_digit"])

    def test_tucson_paint_stays_unverified_and_open_items_are_listed(self):
        p = self.r["vehicles"]["tucson"]["paint"]
        self.assertIsNone(p["printed_code"])
        self.assertTrue(p["standing"].startswith("unverified"))
        self.assertFalse(p["third_party"]["name_matches_print"])
        for key in ("qx60", "tucson"):
            self.assertTrue(self.r["external_evidence_still_needed"][key])
        self.assertTrue(any("door-jamb" in x for x in self.r["external_evidence_still_needed"]["tucson"]))


if __name__ == "__main__":
    unittest.main()

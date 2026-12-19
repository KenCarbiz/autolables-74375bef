"""Native 1920x1080 alternatives: document only, the destination is unchanged, the provider rule is computed, nothing is implemented."""
import json
import unittest

import native_output_alternatives as NA
from common import load


class Alternatives(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = NA.build()

    def test_committed_document_is_a_fresh_derivation(self):
        self.assertEqual(load(NA.ALT_OUT), json.loads(json.dumps(self.b)))

    def test_destination_unchanged_and_refused_natively_today(self):
        self.assertEqual((self.b["destination"], self.b["destination_unchanged"]), ([1920, 1080], True))
        self.assertFalse(self.b["provider_rule"]["destination_native_with_candidates"])
        self.assertTrue(all(m["violations"] == ["edge-not-multiple-of-16"] for m in self.b["provider_rule"]["by_canvas"]["destination"]["models"].values()))

    def test_the_native_flag_is_computed_from_the_provider_rule(self):
        def accepting(q):
            return [{"ok": True, "reason": None, "limits": dict(multiple=8, maxEdge=3840, maxRatio=3, minPixels=1, maxPixels=10 ** 9, productionMaxPixels=10 ** 9)} for _ in q]
        self.assertTrue(NA.build(accepting)["provider_rule"]["destination_native_with_candidates"])

    def test_nothing_is_implemented_and_transformations_are_marked(self):
        alts = {a["id"]: a for a in self.b["alternatives"]}
        self.assertTrue(all(a["implemented"] is False for a in alts.values()))
        self.assertFalse(self.b["implemented"])
        self.assertIn("not authorized", alts["N5-calibration-option-b"]["status"])
        self.assertEqual({a["transformation"] for k, a in alts.items() if k in ("N1-native-provider", "N2-deterministic-render")}, {"none"})
        self.assertTrue(all(alts[k]["transformation"] != "none" for k in ("N3-generate-1920x1088-crop-8", "N4-generate-3840x2160-half", "N5-calibration-option-b")))
        self.assertNotIn("N6-change-destination", self.b["owner_decision_requested"]["choose_one_of"])
        self.assertEqual(self.b["owner_decision_requested"]["owner"], "ken")
        self.assertGreaterEqual(len(self.b["quality_proof_protocol"]), 6)


if __name__ == "__main__":
    unittest.main()

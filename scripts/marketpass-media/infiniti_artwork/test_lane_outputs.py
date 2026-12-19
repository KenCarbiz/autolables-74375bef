"""Every output and evidence file of the lane is free of verified, certified, approved or similar standing claims."""
import json
import unittest

from common import EVIDENCE, OUT, claims


class NoStandingClaims(unittest.TestCase):
    def test_no_file_claims_a_forbidden_standing(self):
        files = sorted(OUT.rglob("*.json")) + sorted(EVIDENCE.rglob("*.json"))
        self.assertGreaterEqual(len(files), 15)
        for p in files:
            self.assertEqual(claims(json.loads(p.read_text())), [], p.name)

    def test_the_check_catches_a_nested_claim(self):
        self.assertEqual(claims({"a": [{"b": {"certified": True}}]}), [".a[0].b.certified"])
        self.assertEqual(claims({"a": {"certified": False, "approved": None}}), [])


if __name__ == "__main__":
    unittest.main()

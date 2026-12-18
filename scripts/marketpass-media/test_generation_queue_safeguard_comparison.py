import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generation_queue_safeguard_comparison as C  # noqa: E402

OUT = HERE / "out" / "generation-queue-safeguard-comparison-v1.json"


class Comparison(unittest.TestCase):
    def test_committed_file_is_the_generated_comparison(self):
        self.assertEqual(json.loads(OUT.read_text()), json.loads(json.dumps(C.build())))

    def test_every_claimed_equivalent_points_at_a_line_that_matches_its_token(self):
        for r in json.loads(OUT.read_text())["rows"]:
            if r["status"] == "missing":
                self.assertIsNone(r["p197"], r["id"])
                continue
            tok = next(x[4] for x in C.ROWS if x[0] == r["id"])
            line = (C.ROOT / r["p197"]["file"]).read_text().splitlines()[r["p197"]["line"] - 1]
            self.assertTrue(re.search(tok, line), r["id"])

    def test_a_row_whose_token_is_absent_is_refused(self):
        saved = C.ROWS[0]
        C.ROWS[0] = saved[:4] + ("zzz-not-in-the-migration",) + saved[5:]
        try:
            with self.assertRaises(SystemExit):
                C.build()
        finally:
            C.ROWS[0] = saved

    def test_gaps_are_reported_not_hidden_and_nothing_is_closed(self):
        d = json.loads(OUT.read_text())
        self.assertIn("used-cpo-source-policy", d["needs_owner_decision"])
        self.assertIn("authorization-window", d["needs_owner_decision"])
        self.assertFalse(d["verdict"]["every_unique_safeguard_preserved_or_stronger"])
        self.assertFalse(d["verdict"]["closed_by_this_script"])
        self.assertIn("without merging", d["verdict"]["recommendation"])

    def test_the_196_identity_matches_the_queue_authority_record(self):
        auth = json.loads((HERE / "out" / "generation-queue-authority-v1.json").read_text())["determination"]["unmerged_duplicate"]
        self.assertEqual((auth["pull_request"], auth["head_sha"], auth["file"]), (C.P196["pull_request"], C.P196["head_sha"], C.P196["file"]))


if __name__ == "__main__":
    unittest.main()

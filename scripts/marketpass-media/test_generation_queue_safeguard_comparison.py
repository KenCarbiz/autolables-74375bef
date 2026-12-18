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

    def test_the_two_ported_safeguards_point_at_proposed_sql_only_and_nothing_is_closed(self):
        d = json.loads(OUT.read_text())
        rows = {r["id"]: r for r in d["rows"]}
        for rid in ("authorization-window", "lease-expiry-at-completion"):
            self.assertEqual(rows[rid]["status"], "preserved", rid)
            self.assertTrue(rows[rid]["p197"]["file"].startswith("supabase/proposed/"), rid)
        for rid in ("used-cpo-source-policy", "actual-cost-above-reservation", "emergency-stop-engage"):
            self.assertEqual(rows[rid]["status"], "different-design", rid)
        self.assertTrue(rows["emergency-stop-engage"]["p197"]["file"].startswith("supabase/proposed/"))
        self.assertEqual(d["needs_owner_decision"], [])
        self.assertEqual(d["counts"].get("missing", 0) + d["counts"].get("looser", 0), 0)
        self.assertTrue(d["verdict"]["every_unique_safeguard_preserved_or_stronger"])
        self.assertFalse(d["verdict"]["closed_by_this_script"])
        self.assertIn("without merging", d["verdict"]["recommendation"])

    def test_review_corrected_rows_exist_and_cite_logic_not_grants(self):
        rows = {r["id"]: r for r in json.loads(OUT.read_text())["rows"]}
        self.assertGreaterEqual(len(rows), 29)
        for rid in ("lease-expiry-at-completion", "actual-cost-above-reservation", "output-lineage-matches-job", "authorization-bound-to-owner", "claim-parameter-bounds"):
            self.assertIn(rid, rows)
        for rid, lines in (("independent-review", "299-309"), ("slot-supersession", "311-322"), ("cancel-semantics", "290-297")):
            self.assertEqual(rows[rid]["p196"]["lines"], lines)

    def test_the_migrations_are_unchanged_by_the_port(self):
        f2 = (C.ROOT / C.F2).read_text()
        self.assertIn("interval '30 days'", f2)

    def test_a_missing_or_looser_row_would_still_refuse_the_verdict(self):
        saved = C.ROWS[0]
        C.ROWS[0] = saved[:5] + ("looser", "synthetic")
        try:
            self.assertFalse(C.build()["verdict"]["every_unique_safeguard_preserved_or_stronger"])
        finally:
            C.ROWS[0] = saved

    def test_the_196_identity_matches_the_queue_authority_record(self):
        auth = json.loads((HERE / "out" / "generation-queue-authority-v1.json").read_text())["determination"]["unmerged_duplicate"]
        self.assertEqual((auth["pull_request"], auth["head_sha"], auth["file"]), (C.P196["pull_request"], C.P196["head_sha"], C.P196["file"]))


if __name__ == "__main__":
    unittest.main()

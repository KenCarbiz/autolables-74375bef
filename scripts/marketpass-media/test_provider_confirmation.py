"""Provider confirmation evidence: agrees with the provider profile, claims no authority, holds no secret."""
import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import provider_confirmation as PC  # noqa: E402

DOC = json.loads(PC.EVIDENCE.read_text())


class Confirmation(unittest.TestCase):
    def test_the_committed_evidence_passes(self):
        self.assertEqual(PC.check(), [])

    def test_2560x1440_passes_and_1920x1080_fails_on_both_models(self):
        by = {c["size"]: c for c in DOC["size_rules"]["checks"]}
        for m in ("gpt-image-2.5-sunburst-2026-09-08", "gpt-image-2.6-sunburst"):
            self.assertIs(by["2560x1440"][m], True)
            self.assertIs(by["1920x1080"][m], False)
        self.assertIn("1080", by["1920x1080"]["why"])

    def test_status_and_authority_are_exact(self):
        self.assertEqual(DOC["status"], PC.STATUS)
        self.assertIs(DOC["authorizes_spend"], False)
        for k, v in (("status", "web-verified"), ("authorizes_spend", True), ("authorizes_dispatch", True)):
            d = copy.deepcopy(DOC)
            d[k] = v
            self.assertTrue(PC.check(d), k)

    def test_a_wrong_size_claim_is_caught(self):
        d = copy.deepcopy(DOC)
        d["size_rules"]["checks"][1]["gpt-image-2.6-sunburst"] = True
        self.assertTrue(any("1920x1080" in p for p in PC.check(d)))

    def test_a_drifted_estimate_or_rate_is_caught(self):
        d = copy.deepcopy(DOC)
        d["cost_comparison"]["repository_estimate_cents_per_2560x1440_attempt"]["value"] = 90
        self.assertTrue(any("estimate" in p for p in PC.check(d)))
        d = copy.deepcopy(DOC)
        d["pricing_usd_per_million_tokens"]["standard"]["image_output"] = 40
        self.assertTrue(PC.check(d))

    def test_cached_rate_drift_against_the_price_evidence_is_caught(self):
        for k in ("image_cached_input", "text_cached_input"):
            d = copy.deepcopy(DOC)
            d["pricing_usd_per_million_tokens"]["standard"][k] += 1
            self.assertTrue(any("provider-price-evidence" in p for p in PC.check(d)), k)

    def test_secret_shapes_and_unofficial_sources_are_refused(self):
        for bad in ("sk-proj-abcdefghijklmnop1234", "Bearer abcdefghijklmnopqrstuvwxyz", "org-abcdefghijklmnop1234", "proj_abcdefghijklmnop1234",
                    "OPENAI_API_KEY=abc"):
            d = copy.deepcopy(DOC)
            d["rule"] += " " + bad
            self.assertTrue(any("secret" in p for p in PC.check(d)), bad)
        d = copy.deepcopy(DOC)
        d["sources"][0]["url"] = "https://example.com/openai"
        self.assertTrue(any("official" in p for p in PC.check(d)))

    def test_the_committed_file_carries_no_secret_shape(self):
        self.assertIsNone(PC.SECRET.search(PC.EVIDENCE.read_text()))

    def test_only_the_2_5_snapshot_is_dated(self):
        self.assertTrue(DOC["models"]["gpt-image-2.5-sunburst-2026-09-08"]["pinnable_by_date"])
        self.assertFalse(DOC["models"]["gpt-image-2.6-sunburst"]["pinnable_by_date"])

    def test_the_checklist_never_asks_for_a_key_in_chat(self):
        text = " ".join(DOC["owner_dashboard_checklist"])
        self.assertIn("never paste", text)


if __name__ == "__main__":
    unittest.main()

"""Regression checks for the new-only retail policy; no artwork is produced."""
import copy
import unittest
from unittest.mock import patch
from retail_artwork_retirement import (
    legacy_digests, assert_new_render_digest, assert_new_scene_assets,
)
from retail_master_registry import resolve_candidate
from test_retail_master_registry import fixture, TODAY

DESIGN_REFERENCE = "7f7cfc33d461f435d760b79881b2498c6fcd421e9307eb3b0ddca7ec27e8f87c"


class RetirementTests(unittest.TestCase):
    def test_all_pinned_legacy_and_reference_bytes_are_excluded_from_renders(self):
        generated, references = legacy_digests()
        self.assertEqual(len(generated), 715)
        self.assertEqual(len(references), 14)
        for digest in generated | references:
            with self.assertRaises(ValueError):
                assert_new_render_digest(digest)

    def test_legacy_source_and_design_reference_are_blocked(self):
        registry, _, _, _ = fixture()
        assets = registry["scenes"][0]["asset_digests"]
        generated, references = legacy_digests()
        for digest in generated | {DESIGN_REFERENCE}:
            with self.assertRaises(ValueError):
                assert_new_scene_assets({**assets, "source": digest})
        for digest in references - {DESIGN_REFERENCE}:
            assert_new_scene_assets({**assets, "source": digest})

    def test_registry_rejects_legacy_in_each_asset_role(self):
        registry, req, _, _ = fixture()
        self.assertTrue(resolve_candidate(registry, req, TODAY)["match"])
        old = next(iter(legacy_digests()[0]))
        for role in registry["scenes"][0]["asset_digests"]:
            changed = copy.deepcopy(registry)
            changed["scenes"][0]["asset_digests"][role] = old
            if role == "plate":
                changed["plates"][0]["plate_sha256"] = old
                changed["scenes"][0]["plate_sha256"] = old
            with self.subTest(role=role):
                result = resolve_candidate(changed, req, TODAY)
                self.assertFalse(result["match"])
                self.assertFalse(result["delivery_authorized"])

    def test_policy_unavailable_fails_closed(self):
        registry, req, _, _ = fixture()
        with patch("retail_master_registry.legacy_digests", side_effect=OSError("missing")):
            result = resolve_candidate(registry, req, TODAY)
            self.assertFalse(result["match"])
            self.assertFalse(result["production_eligible"])


if __name__ == "__main__":
    unittest.main(verbosity=2)

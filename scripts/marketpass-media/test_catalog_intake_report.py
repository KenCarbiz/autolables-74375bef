import copy
import json
import unittest

from catalog_intake_report import load_intake, report
from oem_configuration_evidence import load_scope


class Intake(unittest.TestCase):
    def test_every_qx_model_reports_missing_authoritative_evidence(self):
        r = report(load_intake(), load_scope())
        self.assertEqual([m["model"] for m in r["models"]], ["QX60", "QX65", "QX80"])
        for m in r["models"]:
            self.assertEqual(m["scope_status"], "awaiting-authoritative-catalog")
            self.assertTrue(any("order guide" in n for n in m["missing_evidence"]))
            self.assertTrue(any("window stickers" in n for n in m["missing_evidence"]))
        self.assertIn("oem-order-guide", r["sources_needed"])
        self.assertFalse(r["generation_authorized"])

    def test_hints_never_become_catalog_codes(self):
        d = load_intake()
        self.assertTrue(all(m["catalog_sha256"] is None for m in d["models"]))
        bad = copy.deepcopy(d); bad["models"][0]["code_hints"]["status"] = "verified"
        path = "/tmp/_intake_bad.json"
        json.dump(bad, open(path, "w"))
        with self.assertRaises(ValueError):
            load_intake(path)
        bad = copy.deepcopy(d); bad["models"][1]["catalog_sha256"] = "a" * 64
        json.dump(bad, open(path, "w"))
        with self.assertRaises(ValueError):
            load_intake(path)

    def test_conflicting_public_evidence_is_surfaced(self):
        r = {m["model"]: m for m in report(load_intake(), load_scope())["models"]}
        self.assertTrue(any("KBY" in c for c in r["QX65"]["conflicts"]))
        self.assertTrue(any("PURE" in c for c in r["QX60"]["conflicts"]))

    def test_qx80_has_no_oem_source_yet(self):
        r = {m["model"]: m for m in report(load_intake(), load_scope())["models"]}
        self.assertEqual(r["QX80"]["public_oem_sources"], [])


if __name__ == "__main__":
    unittest.main()

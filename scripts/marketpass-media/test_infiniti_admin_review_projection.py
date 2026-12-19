import copy
import unittest

import infiniti_admin_review_projection as A


class AdminReviewTests(unittest.TestCase):
    def setUp(self):
        self.master = A.C.build()
        self.manifest = A._read("infiniti-regeneration-requirement-v1.json")
        self.readiness = A._read("generation-readiness-report-v1.json")

    def test_scope(self):
        result = A.project(self.master, self.manifest, self.readiness)
        self.assertEqual([r["id"] for r in result["layouts"]], ["MP-G01", "MP-G02"])
        self.assertEqual(result["historical_audit"]["records"], 716)
        self.assertFalse(result["historical_audit"]["eligible_for_coverage"])
        self.assertIsNone(result["marketpass_live_coverage"])
        self.assertFalse(result["runtime_authority_connected"])
        self.assertFalse(result["generation_authorized"])
        for row in result["layouts"]:
            self.assertIsNone(row["production_output_count"])
            self.assertIsNone(row["production_background_ready"])
            self.assertTrue(row["blocked_requirements"])

    def test_refuse_misleading_authority(self):
        mutations = [
            lambda m, f, r: m["private_calibration"].update(counts_toward_coverage=True),
            lambda m, f, r: f.update(paid_dispatch=True),
            lambda m, f, r: f.update(historical_artwork_eligible=True),
            lambda m, f, r: f["historical_assets"].update(production_eligible=1),
            lambda m, f, r: r["historical_fingerprint_coverage"].update(computed=0),
            lambda m, f, r: r["layouts"]["MP-G01"].update(virtual_calibration_counts_toward_generation=True),
            lambda m, f, r: r["layouts"]["MP-G01"]["first_background_generation"].update(permitted=True),
            lambda m, f, r: r["layouts"]["MP-G01"]["first_background_generation"].update(blocked_by=[]),
            lambda m, f, r: f["completed_coverage"].update(ledger_verified=False),
        ]
        for i, mutate in enumerate(mutations):
            with self.subTest(i=i):
                m, f, r = map(copy.deepcopy, (self.master, self.manifest, self.readiness))
                mutate(m, f, r)
                with self.assertRaises(ValueError):
                    A.project(m, f, r)

    def test_rederived_documents(self):
        self.assertEqual(A.build(), A.project(self.master, self.manifest, self.readiness))


if __name__ == "__main__":
    unittest.main()

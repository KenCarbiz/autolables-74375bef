"""Mock-only MP-G01 proofs through the existing machinery; synthetic fixtures never satisfy a real gate."""
import json
import unittest
from unittest import mock

import calibration_mock_proofs as MP
from common import load

import calibration_canvas_authority as CA


class MockProofs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = MP.build()

    def test_committed_proofs_are_a_fresh_derivation(self):
        self.assertEqual(load(MP.PROOFS_OUT), json.loads(json.dumps(self.b)))

    def test_every_proof_holds_and_none_satisfies_a_real_gate(self):
        self.assertTrue(self.b["all_hold"])
        self.assertFalse(self.b["satisfies_real_gates"])
        r = self.b["private_registration"]
        self.assertTrue(r["stored_privately"])
        self.assertFalse(r["log_progress"]["synthetic_owner_event_logged"])
        self.assertIn("LOCAL STUB", self.b["original_digest_exclusion"]["calibration_original_exclusions"]["implementation"])
        self.assertTrue(r["tampered_log"].startswith("refused"))
        self.assertEqual((r["classification"]["class"], r["classification"]["deliverable"]), ("calibration-only", False))
        self.assertFalse(r["transformation_request"]["admitted"])
        self.assertEqual(self.b["photorealism_qc"]["automated"]["byte_identical"], "fail")
        self.assertTrue(all(i["status"] == "pending-independent-reviewer" for i in self.b["photorealism_qc"]["human_photorealism_items"]))
        e = self.b["original_digest_exclusion"]
        self.assertEqual((e["historical_set_size"], e["candidate_in_historical_set"], e["lineage_clean"]), (716, False, None))
        self.assertTrue(e["lineage_from_historical"].startswith("lineage-reaches-historical-artwork"))
        self.assertEqual(self.b["cost_reconciliation"]["results"]["one_attempt_within_estimate"]["status"], "reconciled")

    def test_a_deliverable_calibration_output_breaks_the_registration_proof(self):
        with mock.patch.object(CA, "classify", return_value={"class": "calibration-only", "deliverable": True, "counts_toward_coverage": False, "destination_asset": False}):
            self.assertFalse(MP.build()["private_registration"]["holds"])

    def test_a_resizing_canvas_admission_breaks_the_registration_proof(self):
        with mock.patch.object(CA, "admit_provider_canvas", return_value={"admitted": True, "action": "store-original", "resized": True, "reason": None}):
            self.assertFalse(MP.build()["private_registration"]["holds"])


if __name__ == "__main__":
    unittest.main()

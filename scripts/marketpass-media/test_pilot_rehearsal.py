"""Whole-lifecycle rehearsal: every stage present, final counts, the defective image excluded,
no network, and a deterministic transcript."""
import json
import socket
import time
import unittest
from unittest import mock

import pilot_rehearsal as R

STAGES = ["oem-evidence", "manifest-batch-plan", "owner-authorization", "mock-generation", "settlement",
          "quality-inspection", "independent-review", "storage", "destination-eligibility"]


def no_network(*a, **k):
    raise AssertionError("network use during the rehearsal")


class Rehearsal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with mock.patch.object(socket, "socket", no_network), mock.patch.object(socket, "create_connection", no_network):
            t = time.time()
            cls.first = R.run()
            cls.seconds = time.time() - t
            cls.second = R.run()
        cls.by = {s["step"]: s for s in cls.first["steps"]}

    def test_every_stage_present_and_ok_in_order(self):
        self.assertEqual([s["step"] for s in self.first["steps"]], STAGES)
        for s in self.first["steps"]:
            self.assertEqual(s["status"], "ok", s["step"])
            self.assertTrue(s["digests"])
            for d in s["digests"].values():
                self.assertRegex(d, "^[0-9a-f]{64}$")

    def test_deterministic_and_fast_and_json(self):
        self.assertEqual(self.first, self.second)
        self.assertEqual(self.first["transcript_sha256"], self.second["transcript_sha256"])
        json.dumps(self.first)
        self.assertLess(self.seconds, 40)

    def test_oem_pin_verifies_and_unpinned_holds(self):
        d = self.by["oem-evidence"]["detail"]
        self.assertTrue(d["pinned"]["verified"])
        self.assertEqual(d["unpinned"], {"verified": False, "reason": "model-catalog-missing"})
        self.assertIn("SYN-", json.dumps(R.bundle()))

    def test_plan_and_authorization_never_authorize_dispatch(self):
        d = self.by["manifest-batch-plan"]["detail"]
        self.assertEqual((d["plates"], d["vehicles"], d["attempts"]), (4, 8, {"plate": 12, "vehicle": 24}))
        self.assertFalse(d["dispatch_authorized"])
        a = self.by["owner-authorization"]
        self.assertTrue(a["detail"]["references_only_plan_digest"])
        self.assertFalse(a["detail"]["plan_dispatch_authorized"])
        self.assertEqual(a["digests"]["plan_sha256"], self.by["manifest-batch-plan"]["digests"]["plan_sha256"])
        self.assertEqual(set(a["detail"]["rejected"]), {"self-review", "other-plan"})

    def test_generation_retry_and_duplicate_response(self):
        d = self.by["mock-generation"]["detail"]
        self.assertEqual(d["completed_items"], 12)
        self.assertEqual(d["dispatches"], 13)
        self.assertEqual(d["transient_failures_retried"], [{"item": "veh-2", "failed_attempt": 1, "retried_as": 2}])
        self.assertEqual(d["duplicate_responses_ignored"], 1)
        self.assertEqual(d["unique_charge_keys"], 13)
        self.assertEqual(d["charged_cents"], 4 * 6 + 8 * 9)

    def test_settlement_reconciles_and_injected_duplicate_is_found(self):
        d = self.by["settlement"]["detail"]
        self.assertEqual(d["status"], "reconciled")
        self.assertEqual(d["actual_cents"], d["expected_cents"])
        self.assertEqual(d["injected_duplicate"]["status"], "findings")
        self.assertIn("settled-twice", d["injected_duplicate"]["findings"])

    def test_quality_inspection_excludes_the_defective_image(self):
        d = self.by["quality-inspection"]["detail"]
        self.assertEqual(d["passed"], ["veh-%d" % i for i in range(8)])
        self.assertEqual(d["failed_excluded"][0]["id"], "veh-defect-control")
        self.assertEqual(d["failed_excluded"][0]["failing_checks"], ["paint"])
        self.assertEqual(d["tolerance_profile"]["sha256"], R.Q.PINNED_PROFILE_SHA256)

    def test_roles_cannot_produce_each_others_records(self):
        r = self.by["independent-review"]["detail"]
        self.assertEqual(set(r["rejected"]), {"owner-certifies", "generator-certifies", "owner-approval-as-certification",
                                              "reviewer-approves-artwork", "certification-as-approval"})
        cert = {"schema": R.CERT_SCHEMA, "reviewer_id": R.OWNER, "owner_id": R.OWNER, "generator_id": R.GENERATOR,
                "qc_report_sha256": "0" * 64, "decision": "certified"}
        with self.assertRaises(R.Invalid):
            R.validate_certification(cert, "0" * 64)
        self.assertEqual(self.by["independent-review"]["digests"].keys(), {"certification_sha256", "approval_sha256"})

    def test_storage_verified(self):
        d = self.by["storage"]["detail"]
        self.assertTrue(d["all_digests_reverified"])
        self.assertEqual(d["lineage_composites"], 8)
        self.assertGreaterEqual(d["objects"], 8 * 2)

    def test_destinations(self):
        d = self.by["destination-eligibility"]["detail"]
        self.assertEqual((d["inventory_eligible"], d["marketpass_eligible"], d["customer_room_eligible"]), (8, 0, 0))
        self.assertEqual(d["marketpass_reasons"], ["destination-locked", "historical-not-new-asset", "qc-failed"])
        self.assertEqual(d["historical"], "historical-not-new-asset")
        self.assertEqual(d["defective"], "qc-failed")

    def test_summary_counts(self):
        s = self.first["summary"]
        self.assertEqual((s["vehicles_generated"], s["vehicles_passed_qc"], s["defective_excluded"], s["approved"]), (8, 8, 1, 8))
        self.assertFalse(s["dispatch_authorized"])
        self.assertEqual(s["real_spend_cents"], 0)


class Gate(unittest.TestCase):
    def test_unlocked_destinations_and_new_assets_only(self):
        a = {"origin": "new", "state": "approved"}
        self.assertTrue(R.destination_decision(a, "inventory")["eligible"])
        for dest in ("marketpass", "customer-room"):
            self.assertEqual(R.destination_decision(a, dest), {"eligible": False, "reason": "destination-locked"})
        self.assertEqual(R.destination_decision(a, "elsewhere")["reason"], "destination-unknown")
        self.assertEqual(R.destination_decision({"origin": "historical", "state": "approved"}, "inventory")["reason"], "historical-not-new-asset")
        self.assertEqual(R.destination_decision({"origin": "new", "state": "qc-failed"}, "inventory")["reason"], "qc-failed")


if __name__ == "__main__":
    unittest.main()

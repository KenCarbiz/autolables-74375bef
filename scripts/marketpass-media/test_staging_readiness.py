"""Offline staging readiness: the batch controller obeys every stop condition
for both OEM batches, and the report is committed and reproducible."""
import json
import unittest

import staging_readiness as sr
from pilot_batch_controller import next_step


class Readiness(unittest.TestCase):
    def setUp(self):
        self.r = sr.build()

    def test_every_drill_passes_for_both_batches_and_is_committed(self):
        for oem, d in self.r["drills"].items():
            self.assertTrue(all(c["pass"] for c in d["cases"].values()), oem)
            self.assertIn("what-if", d["plan_label"])
        self.assertEqual(json.loads(sr.OUT.read_text())["readiness_sha256"], self.r["readiness_sha256"])
        self.assertEqual(set(self.r["suites"]), {"storage", "billing_reconciliation", "emergency_stop", "recovery"})

    def test_reasons(self):
        c = self.r["drills"]["infiniti"]["cases"]
        self.assertIn("Ken has not authorized", c["not-authorized"]["step"]["reason"])
        self.assertTrue(c["canary-first"]["step"]["canary"])
        self.assertEqual(c["canary-first"]["step"]["item"], "plate-infiniti-straight-on")
        self.assertIn("above half", c["canary-over-half-price"]["step"]["reason"])
        self.assertIn("daily cost reconciliation", c["canary-uncertain-waits"]["step"]["reason"])
        self.assertIn("resume needs clean reconciliation", c["resume-needs-clean-days"]["step"]["reason"])
        self.assertNotIn("emergency", c["resume-after-clean-days"]["step"]["reason"])
        self.assertIn("daily-mismatch", c["reconciliation-finding-stops"]["step"]["reason"])
        self.assertEqual(c["happy-path"]["step"]["failed_items"], [])

    def test_share_and_attempt_limits(self):
        p = sr.what_if_plan("hyundai")
        c = "plate-hyundai-straight-on"
        ev = [{"type": "authorize"}] + [sr._attempt(c, "refused", 10)] * 0
        self.assertEqual(next_step(p, ev, "hyundai")["item"], c)
        over = ev + [sr._attempt(c, "accepted", 99999)]
        self.assertEqual(next_step(p, over, "hyundai")["action"], "stop")
        lost = ev + [sr._attempt(c, "uncertain", None)] * 3 + [{"type": "reconciled", "day": "2027-01-05", "findings": []}]
        self.assertIn("exhausted", next_step(p, lost, "hyundai")["reason"])

    def test_other_batch_events_do_not_unlock_this_batch(self):
        p = sr.what_if_plan("infiniti")
        ev = [{"type": "authorize"}, sr._attempt("plate-hyundai-straight-on", "accepted", 30),
              {"type": "approved", "item": "plate-hyundai-straight-on"}]
        s = next_step(p, ev, "infiniti")
        self.assertEqual(s["action"], "stop")
        self.assertIn("outside this batch", s["reason"])
        self.assertEqual(next_step(p, ev[:1], "infiniti")["item"], "plate-infiniti-straight-on")


if __name__ == "__main__":
    unittest.main()

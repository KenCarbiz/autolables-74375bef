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

    def test_every_case_checks_its_reason(self):
        for oem, d in self.r["drills"].items():
            for name, c in d["cases"].items():
                if c["expected"] in ("stop", "wait"):
                    self.assertTrue(c["reason_contains"], f"{oem}:{name} must pin its reason")
        c = self.r["drills"]["infiniti"]["cases"]
        self.assertTrue(c["canary-first"]["step"]["canary"])
        self.assertEqual(c["canary-first"]["step"]["item"], "plate-infiniti-straight-on")
        self.assertEqual(c["happy-path"]["step"]["failed_items"], [])
        self.assertEqual(c["resume-after-clean-days"]["got"], "send")

    def auth(self, p):
        return {"type": "authorize", "actor": "ken", "plan_sha256": p["plan_sha256"]}

    def test_share_and_attempt_limits(self):
        p = sr.what_if_plan("hyundai")
        c = "plate-hyundai-straight-on"
        ev = [self.auth(p)]
        self.assertEqual(next_step(p, ev, "hyundai")["item"], c)
        self.assertEqual(next_step(p, ev + [sr._attempt(c, "accepted", 99999)], "hyundai")["action"], "stop")
        lost = ev + [sr._attempt(c, "uncertain", None)] * 3 + [sr._clean(settled_uncertain_cents=0)]
        self.assertIn("exhausted", next_step(p, lost, "hyundai")["reason"])

    def test_canary_send_checks_headroom(self):
        p = sr.what_if_plan("infiniti")
        c = "plate-infiniti-straight-on"
        ev = [self.auth(p), sr._attempt(c, "uncertain", None), sr._clean(settled_uncertain_cents=950)]
        s = next_step(p, ev, "infiniti")
        self.assertEqual(s["action"], "stop")
        self.assertIn("would exceed", s["reason"])

    def test_latest_decision_wins_and_rejected_retries(self):
        p = sr.what_if_plan("infiniti")
        c, a = "plate-infiniti-straight-on", "plate-infiniti-angled"
        ev = [self.auth(p), sr._attempt(c, "accepted", 30, image=sr.IMG[1]), sr._clean()] + sr._decide(c, sr.IMG[1])
        ev += [sr._attempt(a, "accepted", 30, "2027-01-06", sr.IMG[2]), sr._clean("2027-01-06")] + sr._decide(a, sr.IMG[2])
        ev += [{"type": "rejected", "item": a, "image": sr.IMG[2], "actor": "ken"}]
        s = next_step(p, ev, "infiniti")
        self.assertEqual((s["action"], s["item"], s["attempt"]), ("send", a, 2))

    def test_other_batch_events_do_not_unlock_this_batch(self):
        p = sr.what_if_plan("infiniti")
        ev = [self.auth(p), sr._attempt("plate-hyundai-straight-on", "accepted", 30)]
        s = next_step(p, ev, "infiniti")
        self.assertEqual(s["action"], "stop")
        self.assertIn("outside this batch", s["reason"])
        self.assertEqual(next_step(p, ev[:1], "infiniti")["item"], "plate-infiniti-straight-on")


if __name__ == "__main__":
    unittest.main()

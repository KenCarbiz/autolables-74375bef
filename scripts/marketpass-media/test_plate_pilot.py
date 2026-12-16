"""Background plates run first and alone: no vehicle or other-OEM evidence holds
a plate, the plates-only plan verifies, and the controller completes it."""
import json
import unittest

import plate_pilot as pp
import staging_readiness as sr
import verify_pilot_inputs as v
from pilot_batch_controller import next_step
from pilot_generation_manifest import OUT as MANIFEST
from pilot_prompts import OUT as PROMPTS
from pilot_test_state import synthetic_inputs


class PlatePilot(unittest.TestCase):
    def setUp(self):
        self.r = pp.build()

    def test_committed(self):
        self.assertEqual(json.loads(pp.OUT.read_text())["plate_pilot_sha256"], self.r["plate_pilot_sha256"])

    def test_only_plate_prerequisites_hold_plates(self):
        for oem, rep in self.r["oems"].items():
            holds = [p["hold"] for p in rep["prerequisites"]]
            for h in holds:
                self.assertFalse(h.startswith(pp.VEHICLE_OR_CROSS_OEM), h)
                self.assertIn(h, pp.PREREQUISITES)
            other = "hyundai" if oem == "infiniti" else "infiniti"
            text = json.dumps(rep["prerequisites"]).lower()
            self.assertNotIn(other, text.replace("infiniti) or gdsi 2.0 (hyundai", ""))
            self.assertIn("architecture-reference-missing", holds)

    def test_nothing_admitted_now_and_both_plates_once_clear(self):
        for oem, rep in self.r["oems"].items():
            self.assertEqual(rep["plan_now"]["items"], 0)
            self.assertFalse(rep["plan_now"]["dispatch_authorized"])
            self.assertEqual(sorted(rep["plan_when_prerequisites_clear"]["items"]), sorted(rep["plates"]))
            self.assertLessEqual(rep["plan_when_prerequisites_clear"]["worst_case_cents"], 1000)

    def test_partial_clearance_admits_nothing(self):
        holds = {p["hold"] for p in self.r["oems"]["infiniti"]["prerequisites"]} - set(pp_runtime())
        plates = [i for i in self.r["oems"]["infiniti"]["plates"]]
        for h in holds:
            m, _ = synthetic_inputs(items=plates, holds=holds - {h})
            self.assertEqual(pp.plate_plan("infiniti", m)["items"], [], h)
        self.assertEqual(pp.plate_plan("infiniti")["items"], [])

    def test_plates_only_plan_verifies_and_runs_to_done(self):
        plates = self.r["oems"]["infiniti"]["plates"]
        m, pr = synthetic_inputs(items=plates)
        p = pp.plate_plan("infiniti", m)
        self.assertEqual(sorted(i["id"] for i in p["items"]), sorted(plates))
        self.assertIsNone(v.verify(m, pr, p, "infiniti"))
        self.assertIn("still has open holds", v.verify(m, pr, sr.what_if_plan("infiniti"), "infiniti"))
        c, a = "plate-infiniti-straight-on", "plate-infiniti-angled"
        ev = [{"type": "authorize", "actor": "ken", "plan_sha256": p["plan_sha256"]}, sr._attempt(c, "accepted", 30, image=sr.IMG[1]), sr._clean()]
        ev += sr._decide(c, sr.IMG[1])
        self.assertEqual(next_step(p, ev, "infiniti")["item"], a)
        ev += [sr._attempt(a, "accepted", 30, "2027-01-06", sr.IMG[2]), sr._clean("2027-01-06")] + sr._decide(a, sr.IMG[2])
        self.assertEqual(next_step(p, ev, "infiniti"), {"action": "done", "billed_cents": 60, "failed_items": []})


def pp_runtime():
    from pilot_generation_manifest import RUNTIME_HOLDS
    return RUNTIME_HOLDS


if __name__ == "__main__":
    unittest.main()

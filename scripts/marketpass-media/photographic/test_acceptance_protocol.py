"""The real-image acceptance protocol covers every checklist item, cites only
pinned tolerances the checks really read, and keeps the reviewer before the owner."""
import json
import unittest

import build_acceptance_protocol as bp
import image_qc


class Protocol(unittest.TestCase):
    def setUp(self):
        self.p = bp.build()

    def test_committed_and_pinned(self):
        self.assertEqual(json.loads(bp.OUT.read_text()), json.loads(json.dumps(self.p)))
        self.assertEqual(self.p["tolerance_profile_sha256"], image_qc.PINNED_PROFILE_SHA256)
        self.assertEqual(self.p["checklist_version"], 2)

    def test_every_item_check_and_tolerance_is_covered(self):
        checklist = json.loads(bp.CHECKLIST.read_text())
        self.assertEqual([i["id"] for i in self.p["items"]], [i["id"] for i in checklist["items"]])
        self.assertEqual(self.p["automated_checks_without_checklist_item"], [])
        self.assertEqual(self.p["tolerances_not_cited"], [])
        for i in self.p["items"]:
            self.assertTrue(i["reviewer_method"])
            if not i["automated_checks"]:
                self.assertIn(i["id"], {"equipment", "reflections", "no-generated-marks"})

    def test_emblem_items_need_the_emblem_checks(self):
        import emblem_compositor
        for i in self.p["items"]:
            self.assertEqual(bool(i["emblem_checks"]), i["id"] in ("vehicle-identity", "equipment", "no-generated-marks"), i["id"])
        self.assertEqual(self.p["emblem_tolerance_profile_sha256"], emblem_compositor.PINNED_PROFILE_SHA256)
        self.assertEqual(bp.EMBLEM_CHECKS, [n for n, _ in emblem_compositor.CHECKS])

    def test_no_generated_marks_item_uses_the_marks_check(self):
        item = next(i for i in self.p["items"] if i["id"] == "no-generated-marks")
        self.assertEqual(item["automated_checks"], [])
        self.assertEqual(item["tolerances"], [])
        self.assertIn("emblem_no_generated_marks", item["emblem_checks"])
        self.assertIn("full-resolution inspection", item["reviewer_method"])

    def test_v2_keeps_every_v1_item_unchanged(self):
        v1_path = bp.HERE / "real-render-acceptance-checklist-v1.json"
        v1, v2 = json.loads(v1_path.read_text()), json.loads(bp.CHECKLIST.read_text())
        self.assertEqual(bp.CHECKLIST.name, "real-render-acceptance-checklist-v2.json")
        self.assertEqual(v2["items"][:len(v1["items"])], v1["items"])
        self.assertEqual([i["id"] for i in v2["items"][len(v1["items"]):]], ["no-generated-marks"])
        v2_lines = bp.CHECKLIST.read_text().splitlines()
        for line in v1_path.read_text().splitlines():
            if line.startswith('  {"id"'):
                self.assertIn(line.rstrip(",") if line.endswith(",") else line, [x.rstrip(",") for x in v2_lines] + v2_lines)
        new = v2["items"][-1]
        self.assertEqual(new["area"], "vehicle identity")
        self.assertEqual(new["evidence"], "emblem_no_generated_marks result, emblem layer records, full-resolution inspection")

    def test_reviewer_before_owner_and_holds_never_pass(self):
        who = [s["who"] for s in self.p["process"]]
        self.assertLess(next(n for n, w in enumerate(who) if w.startswith("independent reviewer")),
                        next(n for n, w in enumerate(who) if w.startswith("Ken")))
        self.assertIn("a hold is never treated as a pass", self.p["process"][1]["stop_if"])
        self.assertIn("lower a tolerance or skip a checklist item", self.p["rejection"]["never"])


if __name__ == "__main__":
    unittest.main()

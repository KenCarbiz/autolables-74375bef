"""The QX60 MarketPASS pilot batch and approval package are fresh, internally consistent and claim nothing unproven."""
import contextlib
import copy
import io
import json
import unittest
from unittest import mock

import qx60_pilot_package as Q
from common import claims, digest, load


class Committed(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = Q.build()
        cls.files = Q.render()

    def test_committed_outputs_are_fresh_and_check_passes(self):
        self.assertEqual(Q.stale(self.files), [])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(Q.main(["--check"]), 0)

    def test_check_fails_on_a_changed_output(self):
        for path in self.files:
            planted = dict(self.files, **{})
            planted[path] = planted[path].replace("2560", "2561", 1)
            self.assertNotEqual(planted[path], self.files[path], path.name)
            with mock.patch.object(Q, "render", return_value=planted), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(Q.main(["--check"]), 1, path.name)

    def test_manifest_digest_and_no_standing_claims(self):
        b = load(Q.JSON_OUT)
        self.assertEqual(b["manifest_sha256"], digest({k: v for k, v in b.items() if k != "manifest_sha256"}))
        self.assertEqual(claims(b), [])

    def test_smallest_batch_shape(self):
        b = self.b
        self.assertEqual(len(b["configurations"]), 1)
        cal = [o for o in b["outputs"] if o["class"] == "private-calibration"]
        native = [o for o in b["outputs"] if o["class"] == "native-marketpass"]
        self.assertEqual((len(cal), len(native)), (2, 8))
        self.assertTrue(all(o["canvas"] == [2560, 1440] and o["customer_facing"] is False for o in cal))
        self.assertTrue(all(o["canvas"] == [1920, 1080] for o in native))
        self.assertEqual({(o["composition"], o["lighting"], o["placement"]) for o in native if o["id"].startswith("hero-")},
                         {("MP-01", "dusk", "center"), ("MP-02", "dusk", "right"), ("MP-03", "daylight", "center"), ("MP-04", "daylight", "right")})
        r = b["render_counts"]
        self.assertEqual((r["paid_renders_permitted_now"], r["max_paid_renders_today_path"],
                          r["max_paid_renders_if_every_output_used_a_paid_provider"]), (0, 6, 30))

    def test_calibration_then_daylight_then_dusk(self):
        lighting = {o["id"]: o["lighting"] for o in self.b["outputs"]}
        steps = [s["outputs"] for s in self.b["order_of_operations"] if s["outputs"]]
        self.assertTrue(all(i.startswith("cal-") for i in steps[0]))
        self.assertEqual([lighting[i] for s in steps[1:] for i in s], ["daylight"] * 4 + ["dusk"] * 4)

    def test_what_the_repository_cannot_show_stays_unverified(self):
        c = self.b["configurations"][0]
        for k in ("roof", "wheel_code", "stock_at_pilot_rooftop", "condition_new", "configuration_registration"):
            self.assertEqual(c[k]["status"], "unverified", k)
            self.assertTrue(c[k]["value"].startswith("unverified: needs "), k)

    def test_no_full_vin_is_copied(self):
        vins = [r["vin"] for r in load(Q.SRC["stickers"])["owner_held"]]
        self.assertGreaterEqual(len(vins), 2)
        for path, text in self.files.items():
            self.assertEqual([v[-6:] for v in vins if v in text], [], path.name)

    def test_no_table_cell_dumps_a_raw_structure(self):
        for path in (Q.MD_OUT, Q.PACKAGE_OUT):
            rows = [line for line in self.files[path].splitlines() if line.startswith("|")]
            self.assertGreater(len(rows), 5, path.name)
            self.assertEqual([r[:80] for r in rows if "{'" in r or "['" in r], [], path.name)

    def test_package_quotes_both_frozen_prompts_and_every_approval(self):
        text = self.files[Q.PACKAGE_OUT]
        for p in load(Q.FREEZE)["prompts"].values():
            self.assertIn(p["prompt"], text)
            self.assertIn(p["prompt_sha256"], text)
        for i, name, _ in Q.APPROVALS:
            self.assertIn(f"- [ ] **{i} {name}.**", text)


class Refusals(unittest.TestCase):
    def patched(self, source, change):
        real = Q.load

        def fake(p):
            v = copy.deepcopy(real(p))
            if p == Q.SRC[source]:
                change(v)
            return v
        return mock.patch.object(Q, "load", fake)

    def test_a_changed_prompt_is_refused(self):
        with self.patched("freeze", lambda v: v["prompts"]["MP-G01"].update(prompt=v["prompts"]["MP-G01"]["prompt"] + " x")):
            with self.assertRaisesRegex(ValueError, "does not match its digest"):
                Q.build()

    def test_a_changed_freeze_file_is_refused(self):
        with mock.patch.object(Q, "FREEZE_FILE_SHA256", "0" * 64), self.assertRaisesRegex(ValueError, "freeze candidate changed"):
            Q.build()

    def test_an_ineligible_configuration_is_refused(self):
        def hold(v):
            for r in v["rows"]:
                r["eligible"] = False
        with self.patched("configuration_batch", hold), self.assertRaisesRegex(ValueError, "no longer an eligible"):
            Q.build()

    def test_a_cited_line_that_is_gone_is_refused(self):
        with self.assertRaisesRegex(ValueError, "cited text not found"):
            Q.at("services/marketpass-media-storage/CAMERA-AUTHORITY.md", "no such text here")

    def test_the_photo_intake_may_not_become_a_reference(self):
        with self.patched("photo_intake", lambda v: v["use"].update(reference_image=True)):
            with self.assertRaisesRegex(ValueError, "photo intake use rule"):
                Q.build()


if __name__ == "__main__":
    unittest.main()

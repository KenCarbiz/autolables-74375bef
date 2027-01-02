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

    def test_no_configuration_is_chosen_for_the_owner(self):
        self.assertEqual([c["id"] for c in self.b["configurations"]], ["A", "B"])
        self.assertEqual(self.b["pilot"]["configuration"], "owner decision D1")
        for o in self.b["outputs"]:
            if o["id"].startswith("hero-"):
                self.assertEqual(sorted(o["prompt_sha256"]), ["A", "B"])

    def test_calibration_then_daylight_then_dusk(self):
        lighting = {o["id"]: o["lighting"] for o in self.b["outputs"]}
        steps = [s["outputs"] for s in self.b["order_of_operations"] if s["outputs"]]
        self.assertTrue(all(i.startswith("cal-") for i in steps[0]))
        self.assertEqual([lighting[i] for s in steps[1:] for i in s], ["daylight"] * 4 + ["dusk"] * 4)

    def test_costs_are_recorded_figures_or_say_so(self):
        c = self.b["costs"]
        self.assertEqual((c["recorded_ceiling_subtotal_cents"], c["recorded_estimate_subtotal_cents"], c["unpriced_items"]), (1350, 522, 8))
        for row in c["rows"]:
            priced = row["output"].startswith("cal-")
            for k, v in row.items():
                if k.endswith(("_attempt", "_cents")):
                    self.assertEqual(isinstance(v, int), priced, (row["output"], k))
                    if not priced:
                        self.assertEqual(v, "price not recorded")
        self.assertTrue(all(g["where"] and g["opened_by"] for g in self.b["spend_gates"]))

    def test_what_the_repository_cannot_show_stays_unverified(self):
        for c in self.b["configurations"]:
            for k in ("roof", "wheel_code", "wheel_design", "stock_at_pilot_rooftop", "condition_new", "configuration_registration"):
                self.assertEqual(c[k]["status"], "unverified", k)
                self.assertTrue(c[k]["value"].startswith("unverified: needs "), k)
        self.assertEqual(self.b["configurations"][1]["paint_name"]["status"], "unverified")
        for e in self.b["evidence"] + self.b["dimensions"]:
            self.assertTrue(e["supply"] and e["review"] and e["date"], e["fact"])
        self.assertEqual({e["fact"] for e in self.b["dimensions"]}, {"V5 " + f for f in (
            "wheelbase_m", "length_m", "width_m", "height_m", "track_m", "front_overhang_m", "tyre_radius_m")})

    def test_no_2560x1440_destination_and_retirement_is_only_proposed(self):
        self.assertNotIn("mp-ref02-desktop-hidpi", self.b["destinations"])
        self.assertIn("nothing deleted", self.b["proposed_retirement"]["state"])
        with mock.patch.object(Q, "destinations", return_value=["mp-ref02-desktop-hidpi"]):
            with self.assertRaisesRegex(ValueError, "deliverable destination"):
                Q.build()

    def test_owner_page_ends_with_only_the_decisions(self):
        page = self.files[Q.PACKAGE_OUT]
        tail = page.split("\n## Decisions\n", 1)[1]
        lines = [x for x in tail.splitlines() if x]
        self.assertTrue(all(x.startswith("- [ ] **") or x in ("Now:", "Later, each when reached:") for x in lines), lines)
        for i, q, a in Q.DECISIONS + Q.LATER:
            self.assertIn(f"- [ ] **{i}** {q}: {a}.", tail)
        self.assertLess(len(page.splitlines()), 75)

    def test_no_full_vin_is_copied(self):
        vins = [r["vin"] for r in load(Q.SRC["stickers"])["owner_held"]]
        self.assertGreaterEqual(len(vins), 2)
        for path, text in self.files.items():
            self.assertEqual([v[-6:] for v in vins if v in text], [], path.name)

    def test_the_render_record_is_checked_before_it_is_cited(self):
        o = self.b["o2b"]
        self.assertEqual((len(o["frames"]), len(o["calibration_frames"]), o["repeated_frames"]), (8, 4, 5))
        self.assertIn("5 frames rendered again here gave the same bytes", self.files[Q.PACKAGE_OUT])

        def refused(change, message):
            real = Q.load

            def fake(p):
                v = copy.deepcopy(real(p))
                if p == Q.SRC["o2b_manifest"]:
                    change(v)
                    v["manifest_sha256"] = digest({k: x for k, x in v.items() if k != "manifest_sha256"})
                return v
            with mock.patch.object(Q, "load", fake), self.assertRaisesRegex(ValueError, message):
                Q.build()
        refused(lambda m: m["frames"]["dusk-right-empty"].update(size=[1920, 1088]), "not usable")
        refused(lambda m: m["repeat_run"]["dusk-right-empty"].update(image_identical=False), "no repeat run")
        refused(lambda m: m.pop("repeat_run"), "no repeat run")
        with mock.patch.object(Q.O2B, "transform_problems", return_value=["line 1: calls resize"]), self.assertRaisesRegex(ValueError, "calls resize"):
            Q.build()

    def test_vehicle_methods_name_what_can_start_without_spend(self):
        methods = {v["id"]: v for v in self.b["vehicle_methods"]}
        self.assertEqual(sorted(methods), ["V1", "V2", "V3", "V4"])
        self.assertTrue(methods[self.b["vehicle_recommendation"]["method"]]["no_spend_start"].startswith("yes"))
        self.assertEqual([k for k, v in methods.items() if v["no_spend_start"].startswith("yes")], ["V3"])
        for v in methods.values():
            self.assertTrue(all(v[k] for k in ("inputs", "who_authorizes", "guarantees", "cannot", "cost_class", "verify")), v["id"])

    def test_a_refused_web_source_is_never_read_as_evidence(self):
        self.assertEqual(len(self.b["web_sources"]), 4)
        for w in self.b["web_sources"]:
            self.assertIsNone(w["bytes_sha256"])
            self.assertTrue(w["result"].startswith("refused"), w["url"])
        for e in self.b["evidence"]:
            if e["candidate_not_evidence"] != "none":
                self.assertEqual(e["held"], "not held", e["fact"])

    def test_no_table_cell_dumps_a_raw_structure(self):
        for path in (Q.MD_OUT, Q.APPENDIX_OUT):
            rows = [line for line in self.files[path].splitlines() if line.startswith("|")]
            self.assertGreater(len(rows), 5, path.name)
            self.assertEqual([r[:80] for r in rows if "{'" in r or "['" in r], [], path.name)

    def test_appendix_quotes_every_prompt_and_statement(self):
        text = self.files[Q.APPENDIX_OUT]
        prompts = list(load(Q.FREEZE)["prompts"].values()) + load(Q.SRC["candidate_prompts"])["items"]
        self.assertEqual(len(prompts), 14)
        for p in prompts:
            self.assertIn(p["prompt"], text)
            self.assertIn(p["prompt_sha256"], text)
        say = load(Q.SRC["prompt_packet"])["approval_language"]
        for k in ("record_adoption", "final_prompt_approval", "v7"):
            self.assertIn(say[k], text)

    def test_every_conflict_says_what_it_was_and_what_is_left(self):
        ids = [x["id"] for x in self.b["conflict_resolutions"]]
        self.assertEqual(ids, ["camera-height", "ground-surface", "model-order", "pilot-vehicle", "lighting-order", "per-attempt-price", "private-calibration"])
        for x in self.b["conflict_resolutions"]:
            self.assertTrue(x["before"] and x["changed"] and x["left_for_owner"] and x["now"], x["id"])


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

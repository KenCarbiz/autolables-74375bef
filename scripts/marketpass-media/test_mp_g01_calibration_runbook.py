"""E4 MP-G01 calibration runbook and provider canvas compatibility: built from the approved design, refused today."""
import contextlib
import io
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import mp_g01_calibration_runbook as RB  # noqa: E402
import provider_canvas_compatibility as PC  # noqa: E402


class CanvasCompatibility(unittest.TestCase):
    def test_committed_report_is_a_fresh_derivation_from_the_provider_rule(self):
        self.assertEqual(json.loads(PC.OUT.read_text()), json.loads(json.dumps(PC.build())))

    def test_the_rule_is_the_provider_profile_rule(self):
        self.assertEqual(PC.violations(1536, 382, dict(multiple=16, maxEdge=3840, maxRatio=3, minPixels=655360, maxPixels=8294400, productionMaxPixels=8294400)),
                         ["edge-not-multiple-of-16", "aspect-beyond-3-to-1", "pixel-count-out-of-range"])
        got = PC.node_check([["gpt-image-2.6-sunburst", 1920, 1080], ["gpt-image-2.6-sunburst", 2560, 1440], ["gpt-image-2.6-sunburst", 1536, 382],
                             ["gpt-image-2.5-sunburst-2026-09-08", 3440, 1440], ["gpt-image-2.6-sunburst", 780, 576]])
        self.assertEqual([g["reason"] for g in got], ["edge-not-multiple-of-16", None, "edge-not-multiple-of-16", "experimental-size-for-model", "edge-not-multiple-of-16"])
        self.assertTrue(all(g["limits"]["multiple"] == 16 for g in got))

    def test_incompatible_canvases_are_reported_never_rewritten(self):
        d = json.loads(PC.OUT.read_text())
        self.assertIn("MP-G01:mp-ref02-desktop", d["incompatible"])
        self.assertTrue(all(f"CR-G0{i}:{p}" in d["incompatible"] for i in (1, 2) for p in ("cr-desktop", "cr-desktop-wide", "cr-mobile", "cr-tablet")))
        self.assertEqual(d["by_layout"]["RI-G01"]["incompatible_profiles"], [])
        cell = {(c["layout"], c["profile"]): c for c in d["cells"]}
        self.assertEqual(cell[("CR-G01", "cr-desktop")]["models"]["gpt-image-2.6-sunburst"]["violations"],
                         ["edge-not-multiple-of-16", "aspect-beyond-3-to-1", "pixel-count-out-of-range"], "every broken rule is reported")
        self.assertEqual(cell[("CR-G01", "cr-mobile")]["models"]["gpt-image-2.6-sunburst"]["violations"], ["edge-not-multiple-of-16", "pixel-count-out-of-range"])
        ultra = cell[("MP-G01", "mp-ref02-ultrawide")]["models"]
        self.assertEqual((ultra["gpt-image-2.5-sunburst-2026-09-08"]["violations"], ultra["gpt-image-2.6-sunburst"]["ok"]), (["experimental-size-for-model"], True))
        by = d["by_layout"]["MP-G01"]["compatible_profiles_by_model"]
        self.assertNotIn("mp-ref02-ultrawide", by["gpt-image-2.5-sunburst-2026-09-08"])
        self.assertIn("mp-ref02-ultrawide", by["gpt-image-2.6-sunburst"])
        req = json.loads((HERE / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
        canv = {(L["layout"], c["profile"]): c["canvas"] for L in req["calculator"]["primary_background_masters"]["layouts"] for c in L["native_background_compositions"]}
        self.assertEqual({(c["layout"], c["profile"]): c["canvas"] for c in d["cells"]}, canv, "the canvases are the calculator's, unchanged")


class Runbook(unittest.TestCase):
    def test_committed_runbook_is_a_fresh_derivation(self):
        self.assertEqual(json.loads(RB.OUT.read_text()), json.loads(json.dumps(RB.build())))

    def test_plan_is_calibration_only_from_the_approved_design(self):
        p = RB.load_plan()
        self.assertEqual((p["layout"], p["output_class"], p["items"], p["max_attempts"], p["private"]), ("MP-G01", "calibration-only", 1, 3, True))
        self.assertTrue(p["design"]["spec_changes"].startswith("none"))
        ledger = json.loads((HERE / "photographic" / "out" / "six-layout-authority-v1.json").read_text())
        mp = next(L for L in ledger["layouts"] if L["id"] == "MP-G01")["compositions"]["MP-01"]["parameters"]
        self.assertEqual(p["design"]["camera"], {k: mp[k]["value"] for k in p["design"]["camera"]})
        self.assertEqual(p["design"]["camera"]["camera_height_position"], 0.65)
        cal = json.loads((HERE / "out" / "virtual-layout-calibration-v1.json").read_text())["layouts"]["MP-G01"]
        self.assertEqual([r["record_sha256"] for r in p["design"]["virtual_records"]], [r["record_sha256"] for r in cal["records"]])
        self.assertLessEqual(p["worst_case_cents"], p["spend_ceiling_cents"])
        self.assertIn("completed-coverage", p["never_satisfies"])
        self.assertIn("no dated snapshot", p["model"]["pinning_risk"])
        self.assertEqual(p["canvas"]["selected_model"], "gpt-image-2.5-sunburst-2026-09-08")
        self.assertEqual(p["canvas"]["compatible_native_profiles"], p["canvas"]["compatible_native_profiles_by_model"][p["canvas"]["selected_model"]])
        self.assertNotIn("mp-ref02-ultrawide", p["canvas"]["compatible_native_profiles"])

    def test_refused_today_with_first_image_blockers_and_owners(self):
        b = json.loads(RB.OUT.read_text())
        self.assertFalse(b["ready"])
        self.assertTrue(b["refused"])
        self.assertFalse(b["dispatched"])
        ids = {x["id"] for x in b["blockers"]["first_image"]}
        self.assertTrue({"calibration-canvas-records-active", "accounts", "owner-authorization", "calibration-V5-oem-dimensions-from-pinned-evidence"} <= ids)
        self.assertTrue(b["commands"] and b["expected_checks"] and b["stop_conditions"])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(RB.main(["--out", "/dev/null"]), RB.REFUSED)
        self.assertIn("REFUSED", buf.getvalue())


if __name__ == "__main__":
    unittest.main()

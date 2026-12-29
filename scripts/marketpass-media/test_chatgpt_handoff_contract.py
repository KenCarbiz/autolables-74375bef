"""The ChatGPT handoff contract is derived from the repository and refused when stale."""
import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "photographic"))
import chatgpt_handoff_contract as H  # noqa: E402
import customer_room_design_targets as DT  # noqa: E402
import generation_readiness_report as GR  # noqa: E402


class HandoffContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.committed = json.loads(H.OUT_JSON.read_text())

    def test_committed_contract_is_a_fresh_derivation(self):
        if H.base_available():
            fresh = H.build()
            self.assertEqual(self.committed, json.loads(json.dumps(fresh)))
            self.assertEqual(H.OUT_MD.read_text(), H.markdown(fresh))
        else:
            # A shallow checkout has no base commit to diff against; every other section is still re-derived.
            for k, fn in (("oem_steering_calibration_authority", H.steering_contract), ("customer_room_camera_profiles", H.customer_room_contract),
                          ("suite_95_thirty_day_intervals", H.suite95_contract)):
                self.assertEqual(self.committed[k], json.loads(json.dumps(fn())), k)
            self.assertEqual(self.committed["backend_interfaces"]["files"], json.loads(json.dumps(H.interfaces())))
        for r in self.committed["base_runner_edits"]:
            self.assertEqual(r["head_file_sha256"], H.sha256_file(H.REPO / r["file"]), r["file"])
        body = {k: v for k, v in self.committed.items() if k != "contract_sha256"}
        self.assertEqual(self.committed["contract_sha256"], H.canonical_digest(body))

    def test_steering_reference_is_chatgpt_owned_and_never_counts_as_adopted(self):
        s = self.committed["oem_steering_calibration_authority"]
        self.assertEqual(s["status"], "reference for ChatGPT adoption; ChatGPT owns")
        sql = H.STEERING_REF.read_text()
        self.assertIn(GR.REFERENCE_MARKER, sql.lower())
        self.assertEqual(H.STEERING_REF.parent.name, "chatgpt-reference")
        self.assertEqual(set(s["scope_columns"]), set(GR.STEERING_SCOPE))
        self.assertTrue(s["global_list_unchanged"])
        self.assertFalse(GR.sql_steering_scoped())
        self.assertNotRegex(H.PHOTO_SQL.read_text(), r"NOT IN \([^)]*18")
        self.assertTrue(GR.steering_tables(sql))

    def test_customer_room_profiles_are_the_owner_targets_and_never_the_marketpass_camera(self):
        cr = self.committed["customer_room_camera_profiles"]
        self.assertEqual(sorted(cr["profiles"]), ["cr-g01-dusk", "cr-g02-daylight"])
        for pid, p in cr["profiles"].items():
            t = DT.TARGETS[p["layout"]]
            for k, v in p["design_targets"].items():
                self.assertEqual(v, t[k], (pid, k))
            self.assertNotEqual((t["camera_height_m"], t["focal_mm"], t["vehicle_yaw_deg"]), (0.65, 70.0, 38.0))
        self.assertEqual(cr["camera_dependency"]["CR-01"], "cr-g01-dusk")
        self.assertEqual(cr["camera_dependency"]["CR-02"], "cr-g02-daylight")
        sql = H.PHOTO_SQL.read_text().splitlines()
        for n in cr["current_sql"]["lines_requiring_cr_independent"]:
            self.assertIn("cr-independent", sql[n - 1])

    def test_customer_room_reference_sql_carries_the_owner_targets_and_is_not_adopted(self):
        cr = self.committed["customer_room_camera_profiles"]
        self.assertEqual(cr["status"], "reference for ChatGPT adoption; ChatGPT owns")
        sql = H.CR_REF.read_text()
        self.assertIn(GR.REFERENCE_MARKER, sql.lower())
        self.assertEqual(H.CR_REF.parent.name, "chatgpt-reference")
        self.assertEqual(cr["reference_sql"]["sha256"], H.sha256_file(H.CR_REF))
        rows = re.findall(r"\('(cr-g0[12]-[a-z]+)','(CR-G0[12])','(CR-0[12])','([a-z]+)',([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),([0-9.]+),'cr-mobile'", sql)
        self.assertEqual(len(rows), 2)
        for pid, lid, cid, light, h, f, yaw, pitch, roll, w, tol in rows:
            t = DT.TARGETS[lid]
            self.assertEqual((pid, cid, light), ({"CR-G01": "cr-g01-dusk", "CR-G02": "cr-g02-daylight"}[lid], cr["profiles"][pid]["composition"], t["lighting"]))
            self.assertEqual(tuple(map(float, (h, f, yaw, pitch, roll, w, tol))),
                             (t["camera_height_m"], t["focal_mm"], t["vehicle_yaw_deg"], t["pitch_deg"], t["roll_deg"],
                              t["vehicle_frame_width_pct"], t["vehicle_frame_width_tolerance_pct"]))
        self.assertFalse(GR.sql_has_cr_profiles(), "C9 stays open until ChatGPT adopts the profiles in its own migration")
        self.assertNotIn("cr-g01-dusk", H.PHOTO_SQL.read_text())

    def test_pr234_reconciliation_pins_its_source_and_every_difference(self):
        r = self.committed["pr234_reconciliation"]
        parsed, why = H.pr234_file()
        if parsed is not None:
            self.assertEqual(parsed, H.PR234_SNAPSHOT)
        else:
            self.assertIn(why, ("commit not reachable in this checkout",))
        sem = r["summary"]["semantic"]
        self.assertEqual(sem["different"], ["camera_targets.mp-standard.supersession_source"])
        self.assertEqual(sem["absent"], ["camera_targets.cr-day.mobile_vehicle_width_pct", "camera_targets.cr-dusk.mobile_vehicle_width_pct"])
        self.assertIn("layouts[RI-G01].lighting", sem["naming"])
        self.assertIn("camera_targets.ri-infiniti.sport_steering_definition", sem["equivalent"])
        rows = {x["pr234_field"]: x for x in r["rows"]}
        snap = H.PR234_SNAPSHOT
        self.assertEqual(rows["layouts[MP-G01].camera"]["pr234_value"], "mp-standard", "the #234 value is recorded literally")
        self.assertEqual(rows["layouts[MP-G01].camera"]["status"], "mismatch")
        self.assertEqual(rows["camera_targets.ri-infiniti.sport_steering_definition"]["pr234_value"], snap["camera_targets"]["ri-infiniti"]["sport_steering_definition"])
        self.assertEqual(rows["layouts[CR-G01].tile"]["pr234_value"], "middle-left")
        for x in r["rows"]:
            self.assertEqual(x["status"] == "equal", x["semantic"] == "equal", x["pr234_field"])
        for f, x in rows.items():
            if f.startswith("camera_targets.") and f.split(".")[-1] in ("height_m", "lens_mm", "yaw_deg", "pitch_up_deg", "roll_deg", "steering_deg", "superseded_height_m",
                                                                         "signature_steering_deg", "sport_steering_deg"):
                self.assertEqual(x["status"], "equal", f)
        self.assertEqual(rows["camera_targets.mp-standard.height_m"]["ours"], 0.65)
        for lid in ("MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"):
            self.assertEqual(rows[f"layouts[{lid}].camera"]["semantic"], "naming", lid)
            self.assertEqual(rows[f"layouts[{lid}].reference"]["status"], "equal", lid)
        rules = " ".join(self.committed["oem_steering_calibration_authority"]["rules"])
        self.assertIn("Ackermann-derived inner angle", rules)
        self.assertIn("calibrated independently", rules)

    def test_suite_95_windows_fit_the_seven_day_policy(self):
        q = self.committed["suite_95_thirty_day_intervals"]
        text = H.SUITE95.read_text()
        self.assertEqual(q["status"], "resolved")
        self.assertEqual(q["thirty_day_interval_lines"], [])
        found = [int(d) for d in re.findall(r"interval '+(\d+) days'+", text)]
        self.assertTrue(found)
        self.assertTrue(all(d <= 7 for d in found), found)
        self.assertEqual(q["authorization_windows_days"], sorted(set(found)))

    def test_interfaces_name_real_files_with_their_current_digests(self):
        for f in self.committed["backend_interfaces"]["files"]:
            p = H.REPO / f["file"]
            self.assertEqual(f["file_sha256"], H.sha256_file(p), f["file"])
            doc = json.loads(p.read_text())
            if f["digest_field"]:
                self.assertEqual(f["embedded_digest"], doc[f["digest_field"]], f["file"])
        self.assertFalse(self.committed["generation_authorized"])


if __name__ == "__main__":
    unittest.main()

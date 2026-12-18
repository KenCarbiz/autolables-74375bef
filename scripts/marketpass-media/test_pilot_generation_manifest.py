"""The 12-image pilot manifest: scope, holds, ceilings and determinism."""
import json
import unittest

from pilot_generation_manifest import AUTHORIZATIONS, COMMON_HOLDS, OUT, build


class Manifest(unittest.TestCase):
    def setUp(self):
        self.m = build()

    def test_scope_is_four_plates_and_eight_vehicle_images_and_nothing_is_admitted(self):
        self.assertEqual(len(self.m["plates"]), 4)
        self.assertEqual(len(self.m["vehicle_images"]), 8)
        self.assertEqual(self.m["plan"]["items"], [])
        self.assertFalse(self.m["plan"]["dispatch_authorized"])
        self.assertTrue(all(i["holds"] for i in self.m["plates"] + self.m["vehicle_images"]))

    def test_worst_case_fits_the_owner_ceilings(self):
        w = self.m["what_if_all_ready"]
        self.assertEqual(w["items"], 12)
        self.assertLessEqual(w["totals"]["plate"]["worst_case_cents"], 2000)
        self.assertLessEqual(w["totals"]["vehicle"]["worst_case_cents"], 4000)
        self.assertLessEqual(w["worst_case_cents"], 6000)

    def test_pilot_vehicles_and_unverified_tucson_paint(self):
        v = {x["key"]: x for x in self.m["vehicles"]}
        self.assertEqual(v["tucson"]["vin"], "5NMJECDE8TH818500")
        self.assertEqual(v["qx60"]["vin"], "5N1AL1F83VC332112")
        self.assertIsNone(v["tucson"]["printed"]["paint_code"])
        self.assertEqual(v["tucson"]["paint_verification"]["status"], "unverified")
        self.assertTrue(v["tucson"]["paint_verification"]["discrepancies"])
        sport = [i for i in self.m["vehicle_images"] if i["spec"]["pose"] == "sport"]
        self.assertTrue(all(i["spec"]["steering"]["outer_deg"] == 15.0 and i["spec"]["steering"]["inner_deg"] > 15.0 for i in sport))

    def test_vehicle_images_are_held_until_the_inventory_record_shows_new(self):
        import copy
        from pilot_generation_manifest import CONDITION_HOLD
        from pilot_test_state import synthetic_state
        for i in self.m["vehicle_images"]:
            self.assertIsNone(i["vehicle_condition"]["value"])
            self.assertIn(CONDITION_HOLD, {h.split(":", 1)[0] for h in i["open_holds"]})
        st = synthetic_state()
        m = build(st, allow_synthetic=True)
        self.assertTrue(all(i["vehicle_condition"]["value"] == "new" for i in m["vehicle_images"]))
        held = synthetic_state(holds=[h.split(":", 1)[0] for h in self.m["vehicle_images"][0]["holds"] if not h.startswith(CONDITION_HOLD)])
        m = build(held, allow_synthetic=True)
        self.assertTrue(all(CONDITION_HOLD in {h.split(":", 1)[0] for h in i["open_holds"]} and i["vehicle_condition"]["value"] is None
                            for i in m["vehicle_images"]))
        for note in ("condition: used", "condition: cpo", "test fixture", ""):
            bad = copy.deepcopy(st)
            for c in bad["cleared"]:
                if c["hold"] == CONDITION_HOLD:
                    c["note"] = note
            with self.assertRaisesRegex(ValueError, "vehicle condition"):
                build(bad, allow_synthetic=True)

    def test_plate_3x2_variants_are_crops_of_the_4x3_masters(self):
        for p in self.m["plates"]:
            self.assertEqual(p["canvas"], [1920, 1440])
            d = p["derived_without_generation"]
            self.assertEqual((d["canvas"], d["crop_top_px"]), ([1920, 1280], 80))
            self.assertLess(d["horizon_residual_px"], 1.5)

    def test_oem_batches_are_independent_and_partition_the_approvals(self):
        b = self.m["batches"]
        self.assertEqual(set(b), {"infiniti", "hyundai"})
        ids = {i["id"]: i for i in self.m["plates"] + self.m["vehicle_images"]}
        self.assertEqual(sorted(b["infiniti"]["items"] + b["hyundai"]["items"]), sorted(ids))
        for oem, batch in b.items():
            self.assertTrue(all(ids[i]["oem"] == oem for i in batch["items"]))
            self.assertEqual(len(batch["items"]), 6)
            self.assertEqual(batch["plan"]["items"], [])
            self.assertFalse(batch["plan"]["dispatch_authorized"])
            for kind, share in batch["what_if_all_ready"]["totals"].items():
                self.assertLessEqual(share["worst_case_cents"], share["max_total_cents"])
            for img in (ids[i] for i in batch["items"] if i.startswith("vehicle-")):
                self.assertEqual(ids[img["plate_reference"]]["oem"], oem)
        for a in AUTHORIZATIONS:
            parts = [x for batch in b.values() for x in batch["authorizations"] if x["kind"] == a["kind"]]
            for k in ("max_total_cents", "max_attempts_total", "max_items"):
                self.assertEqual(sum(x[k] for x in parts), a[k])
            for k in ("max_per_attempt_cents", "max_attempts_per_item"):
                self.assertTrue(all(x[k] == a[k] for x in parts))
        self.assertLessEqual(sum(batch["what_if_all_ready"]["worst_case_cents"] for batch in b.values()), 6000)

    def test_hyundai_evidence_never_holds_the_infiniti_batch(self):
        inf, hy = self.m["batches"]["infiniti"], self.m["batches"]["hyundai"]
        for h in inf["batch_holds"]:
            self.assertNotRegex(h, r"(?i)paint-code-unverified|tucson|hyundai|GDSI")
        self.assertTrue(any(h.startswith("paint-code-unverified") for h in hy["oem_specific_holds"]))
        self.assertFalse(any(h.startswith("paint-code-unverified") for h in inf["batch_holds"]))
        self.assertEqual(set(inf["batch_holds"]) - set(inf["oem_specific_holds"]), set(COMMON_HOLDS))

    def test_stages_start_with_a_single_canary_and_model_candidates_are_held(self):
        for batch in self.m["batches"].values():
            self.assertEqual([s["stage"] for s in batch["stages"]], ["canary", "plates", "vehicles"])
        cands = self.m["price_estimate"]["candidates"]
        self.assertEqual(cands[0]["role"], "primary")
        self.assertRegex(cands[0]["model"], r"-\d{4}-\d{2}-\d{2}$")
        self.assertTrue(all(c["readiness_blockers"] for c in cands))
        self.assertEqual(self.m["price_estimate"]["model"], cands[0]["model"])

    def test_build_is_deterministic_and_matches_the_committed_output(self):
        self.assertEqual(build()["manifest_sha256"], self.m["manifest_sha256"])
        self.assertEqual(json.loads(OUT.read_text())["manifest_sha256"], self.m["manifest_sha256"])


if __name__ == "__main__":
    unittest.main()

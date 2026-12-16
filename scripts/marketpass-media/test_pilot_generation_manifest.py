"""The 12-image pilot manifest: scope, holds, ceilings and determinism."""
import json
import unittest

from pilot_generation_manifest import OUT, build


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

    def test_plate_3x2_variants_are_crops_of_the_4x3_masters(self):
        for p in self.m["plates"]:
            self.assertEqual(p["canvas"], [1920, 1440])
            d = p["derived_without_generation"]
            self.assertEqual((d["canvas"], d["crop_top_px"]), ([1920, 1280], 80))
            self.assertLess(d["horizon_residual_px"], 1.5)

    def test_build_is_deterministic_and_matches_the_committed_output(self):
        self.assertEqual(build()["manifest_sha256"], self.m["manifest_sha256"])
        self.assertEqual(json.loads(OUT.read_text())["manifest_sha256"], self.m["manifest_sha256"])


if __name__ == "__main__":
    unittest.main()

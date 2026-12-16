"""Frozen pilot prompts: one per manifest item, no codes, no lettering, deterministic."""
import json
import unittest

import pilot_prompts as pp


class Prompts(unittest.TestCase):
    def setUp(self):
        self.p = pp.build()

    def test_one_prompt_per_manifest_item_and_committed(self):
        ids = sorted(i["id"] for i in self.p["items"])
        self.assertEqual(len(ids), 12)
        m = pp.build_manifest()
        self.assertEqual(ids, sorted([x["id"] for x in m["plates"] + m["vehicle_images"]]))
        self.assertEqual(self.p["manifest_sha256"], m["manifest_sha256"])
        self.assertEqual(json.loads(pp.OUT.read_text())["prompts_sha256"], self.p["prompts_sha256"])

    def test_no_codes_dealers_or_lettering_requests(self):
        for it in self.p["items"]:
            t = it["prompt"]
            self.assertEqual(pp.code_like(t), [], it["id"])
            self.assertEqual({h.lower() for h in pp.OTHER_BRANDS.findall(t)} - {it["oem"]}, set(), it["id"])
            self.assertNotRegex(t, r"(?i)harte|old saybrook|hartford")
            self.assertIn("no text, letters, numbers, logos", t)
            self.assertLessEqual(it["prompt_chars"], 32000)
            self.assertEqual(it["quality"], "high")

    def test_vehicle_prompts_carry_only_printed_claims_and_their_plate(self):
        m = {v["vin"]: v for v in pp.build_manifest()["vehicles"]}
        for it in (x for x in self.p["items"] if x["kind"] == "vehicle"):
            v = m["5N1AL1F83VC332112" if "qx60" in it["id"] else "5NMJECDE8TH818500"]
            self.assertIn(v["printed"]["exterior"].title(), it["prompt"])
            self.assertIn(v["printed"]["wheels"], it["prompt"])
            self.assertEqual(it["references"][0]["role"], "approved-plate")
            self.assertIn("plate-" + it["oem"] + "-straight-on", it["references"][0]["what"])
            self.assertTrue(it["references"][1].get("optional"))
            if "sport" in it["id"]:
                self.assertIn("15.0 degrees", it["prompt"])
            else:
                self.assertIn("straight ahead", it["prompt"])

    def test_vehicle_prompts_leave_emblems_plain_for_authorized_artwork(self):
        import sys
        sys.path.insert(0, str(pp.HERE / "photographic"))
        import emblem_compositor
        self.assertEqual(pp.EMBLEM_INSTRUCTION, emblem_compositor.PROMPT_INSTRUCTION)
        for it in self.p["items"]:
            self.assertEqual(pp.EMBLEM_INSTRUCTION in it["prompt"], it["kind"] == "vehicle", it["id"])
        m = pp.build_manifest()
        for img in m["vehicle_images"]:
            self.assertTrue(any(h.startswith("emblem-artwork-missing") for h in img["holds"]), img["id"])
        for plate in m["plates"]:
            self.assertFalse(any(h.startswith("emblem-artwork-missing") for h in plate["holds"]), plate["id"])

    def test_plate_prompts_forbid_vehicles_and_signage(self):
        for it in (x for x in self.p["items"] if x["kind"] == "plate"):
            self.assertIn("no vehicles anywhere", it["prompt"])
            self.assertIn("flat blank fascia panel", it["prompt"])
            self.assertIn("IREDI" if it["oem"] == "infiniti" else "GDSI", it["prompt"])

    def test_code_check_catches_codes_and_code_shapes(self):
        for bad in ("paint S3B", "option E09", "model 84217", "code QBE", "TC7AAL9AWDAS", "9417", "PH3", "QAB", "W6H", "NH731P"):
            self.assertTrue(pp.code_like(bad), bad)
        self.assertEqual(pp.code_like("2027 INFINITI QX60 LUXE AWD at 1920x1440"), [])

    def test_negatives_never_name_another_brand(self):
        import json
        masters = {m["id"]: m for m in json.loads(pp.PREP.read_text())["5_master_specs"]}
        for m in masters.values():
            for r in pp._negatives(m):
                for hit in pp.OTHER_BRANDS.findall(r):
                    self.assertEqual(hit.lower(), m["oem"], r)


if __name__ == "__main__":
    unittest.main()

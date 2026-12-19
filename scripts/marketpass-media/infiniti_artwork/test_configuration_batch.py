"""Smallest in-stock configuration batch: VIN-level evidence plus trim paint and wheel mapping; no enumeration; cabin options add no hero."""
import copy
import json
import unittest

import configuration_batch as CB
import evidence_intake as EI
from common import load


class Batch(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = CB.build()
        cls.docs = EI.load_all()
        cls.trims = cls.docs["trims"]["trims"]
        cls.rec = next(r for r in cls.docs["stickers"]["owner_held"] if r["vin"] == "5N1AL1F83VC332112")
        cls.listed = {"5N1AL1F83VC332112": {"kind": "test"}}

    def test_committed_batch_is_a_fresh_derivation(self):
        self.assertEqual(load(CB.BATCH_OUT), json.loads(json.dumps(self.b)))

    def test_batch_is_the_two_qx60_in_stock_candidates(self):
        self.assertEqual(sorted(v for x in self.b["batch"] for v in x["vins"]), ["5N1AL1F83VC332112", "5N1AL1HZ6VC346379"])
        self.assertEqual(self.b["counts"]["verified_configurations"], 0)
        self.assertEqual(self.b["enumerated_combinations"], 0)
        self.assertEqual(self.b["batch_hero_compositions"], 4 * len(self.b["batch"]))
        self.assertEqual(self.b["batch"][0]["marketpass_compositions"], ["MP-01", "MP-02", "MP-03", "MP-04"])
        self.assertTrue(all(r["status"] == "candidate" for r in self.b["rows"]))
        for r in self.b["rows"]:
            if r["in_stock_evidence"]:
                self.assertIn("no rooftop", r["in_stock_evidence"]["kind"])
                self.assertNotIn("active listing", r["in_stock_evidence"]["kind"])
                self.assertEqual(r["in_stock_evidence"]["model_counts"]["active_listings"], 41)
        self.assertNotIn("active listing of the Hartford rooftop", CB.__doc__)
        listed = {r["vin"]: r.get("third_party_listing") for r in self.b["rows"] if r["eligible"]}
        self.assertIn("Kelly INFINITI", listed["5N1AL1F83VC332112"]["reading"])
        self.assertIn("George Harte INFINITI", listed["5N1AL1HZ6VC346379"]["reading"])
        self.assertTrue(all("no Monroney was read" in x["caveat"] for x in listed.values()))
        self.assertIn("Kelly INFINITI", self.b["stock_caveat"])
        self.assertEqual([r["appearance_key"]["model"] for r in self.b["rows"]][:2], ["QX60", "QX60"])

    def test_each_missing_evidence_excludes(self):
        self.assertTrue(CB.evaluate(self.rec, self.trims, self.listed)["eligible"])
        self.assertIn("no in-stock evidence", CB.evaluate(self.rec, self.trims, {})["missing"][0])
        bad = copy.deepcopy(self.rec)
        bad["structural_reading"]["paint_code"] = "XLF"
        self.assertFalse(CB.evaluate(bad, self.trims, self.listed)["eligible"])
        bad = copy.deepcopy(self.rec)
        bad["printed"]["title_year"] = "2026"
        self.assertFalse(CB.evaluate(bad, self.trims, self.listed)["eligible"])
        self.assertFalse(CB.evaluate(self.rec, [t for t in self.trims if t["trim"] != "LUXE"], self.listed)["eligible"])
        decoded = {x["vin"] for x in self.b["provider_decoded_only"]}
        self.assertIn("5N1AL1F96VC330170", decoded)
        self.assertNotIn("5N1AL1F96VC330170", {v for x in self.b["batch"] for v in x["vins"]})

    def test_cabin_only_options_add_no_hero_but_appearance_options_do(self):
        base = CB.evaluate(self.rec, self.trims, self.listed)
        cabin = copy.deepcopy(self.rec)
        cabin["options_classified"].append({"name": "KICK PLATES", "class": "cabin-or-not-visible", "tag": None})
        self.assertEqual(CB.evaluate(cabin, self.trims, self.listed)["appearance_key_sha256"], base["appearance_key_sha256"])
        visible = copy.deepcopy(self.rec)
        visible["options_classified"].append({"name": "BLACK ROOF RAIL CROSSBARS", "class": "appearance-affecting", "tag": "roof-crossbars-black"})
        self.assertNotEqual(CB.evaluate(visible, self.trims, self.listed)["appearance_key_sha256"], base["appearance_key_sha256"])
        self.assertIn("splash-guards", base["appearance_key"]["appearance_options"])
        self.assertIn("CARGO PACKAGE", base["cabin_only_options_no_extra_hero"])


if __name__ == "__main__":
    unittest.main()

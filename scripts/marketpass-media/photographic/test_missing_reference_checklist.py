import json
import re
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import missing_reference_checklist as C
import visual_authority as VA  # noqa: E402
import six_layout_authority as S  # noqa: E402

SPECS, REG, _ = S.load(None)
DOC = json.loads((HERE.parent / "out" / "missing-reference-checklist-v1.json").read_text())
SHA = re.compile(r"[0-9a-f]{64}")


def repo_digests():
    out = {r["sha256"] for r in REG["references"]} | {i["sha256"] for i in REG["original_photographic_references"]["items"]}
    return out


class ChecklistTests(unittest.TestCase):
    def test_committed_files_equal_a_fresh_derivation(self):
        self.assertEqual(DOC, json.loads(json.dumps(C.build(SPECS, REG, VA.evaluate(*VA.load())))))
        self.assertEqual((HERE / "out" / "missing-reference-checklist.md").read_text(), C.markdown(DOC))

    def test_every_layout_is_covered_and_names_what_it_governs_and_unblocks(self):
        self.assertEqual({i["layout"] for i in DOC["items"]}, {L["id"] for L in S.LAYOUTS})
        for i in DOC["items"]:
            self.assertTrue(i["governs"] and i["unblocks"] and i["required_original_filename"].endswith(".webp"), i["id"])

    def test_no_digest_is_ever_invented(self):
        for i in DOC["items"]:
            d = i["expected_sha256"]
            self.assertTrue(d == C.NOT_SUPPLIED or (SHA.fullmatch(d) and d in repo_digests()), i["id"])
        self.assertEqual(sum(1 for i in DOC["items"] if i["expected_sha256"] == C.NOT_SUPPLIED), DOC["missing_count"])

    def test_filenames_are_unique_and_follow_the_registry_convention(self):
        names = [i["required_original_filename"] for i in DOC["items"]]
        self.assertEqual(len(names), len(set(names)))
        for n in names:
            self.assertRegex(n, r"^originals/(marketpass-signature|customer-room-signature|inventory-signature)/infiniti/")

    def test_inventory_has_one_reference_per_background_and_wheel_profile(self):
        inv = {i["reference_kind"] for i in DOC["items"] if i["layout"] == "RI-G01"}
        self.assertEqual(inv, {"geometry-original:signature-straight", "geometry-original:sport-turned", "shadow-reflection-ground-original"})

    def test_cr_g02_does_not_inherit_cr_g01_reference(self):
        cr = {i["layout"]: i for i in DOC["items"] if i["reference_kind"] == "geometry-original" and i["layout"].startswith("CR")}
        self.assertNotEqual(cr["CR-G01"]["required_original_filename"], cr["CR-G02"]["required_original_filename"])
        self.assertEqual(cr["CR-G02"]["expected_sha256"], C.NOT_SUPPLIED)
        self.assertNotEqual(cr["CR-G02"]["candidate_distinct_reference"]["sha256"], cr["CR-G01"]["expected_sha256"])

    def test_pinned_illustrations_are_not_offered_as_the_original(self):
        for i in DOC["items"]:
            for b in i.get("currently_bound_reference", []):
                if b["file"].lower().endswith(".png"):
                    self.assertEqual(b["status"], "pinned-illustration-not-an-original")
            self.assertFalse(i["required_original_filename"].lower().endswith(".png"))


class SuppliedIllustrationWording(unittest.TestCase):
    def test_every_item_says_what_evidence_is_still_needed_and_that_the_pngs_are_illustrations(self):
        for i in DOC["items"]:
            self.assertIn("original photograph", i["evidence_still_needed"])
            self.assertIn("design illustrations", i["supplied_png_status"])
            self.assertIn("cannot satisfy G7", i["supplied_png_status"])

    def test_supplied_illustrations_are_listed_per_layout_with_the_inventory_blocker(self):
        by = {x["layout"]: x for x in DOC["supplied_design_illustrations"]}
        self.assertEqual(sorted(by), ["CR-G01", "CR-G02", "MP-G01", "MP-G02", "RI-G01", "RI-G02"])
        self.assertTrue(by["MP-G01"]["bound"] and by["MP-G01"]["authenticated"])
        self.assertFalse(by["RI-G01"]["bound"] or by["RI-G02"]["bound"])
        self.assertIn("INFINITI vehicle", DOC["inventory_blocker"])


if __name__ == "__main__":
    unittest.main()

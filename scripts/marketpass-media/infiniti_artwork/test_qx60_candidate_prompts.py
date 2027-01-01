"""QX60 candidate prompts: fresh, unfrozen, placeholders for every unverified fact, matched geometry between dusk and daylight."""
import contextlib
import copy
import io
import unittest

import qx60_candidate_prompts as QP
from common import digest, load


class Candidates(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = QP.build()
        cls.by = {i["id"]: i for i in cls.b["items"]}

    def test_committed_file_is_fresh_and_check_passes(self):
        self.assertEqual(load(QP.JSON_OUT), self.b)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(QP.main(["--check"]), 0)

    def test_set_status_and_digests(self):
        expected = {f"{k}-{lighting}-{p}" for lighting in ("daylight", "dusk") for p in ("center", "right") for k in ("background", "vehicle-a", "vehicle-b")}
        self.assertEqual(set(self.by), expected)
        for i in self.b["items"]:
            self.assertEqual((i["status"], i["canvas"]), ("candidate: not frozen, not approved", [1920, 1080]))
            self.assertEqual(i["prompt_sha256"], digest(i["prompt"]))
            self.assertEqual(QP.problems(i["prompt"]), [], i["id"])
            for need in ("0.65 metres", "70 mm", "38 degrees", "dry light-grey concrete" if i["lighting"] == "dusk" else "dry and light grey"):
                self.assertIn(need, i["prompt"], i["id"])
            if i["kind"] == "vehicle":
                self.assertIn("pointed straight ahead", i["prompt"])
                self.assertIn("never an earlier generated vehicle image", i["references"])

    def test_dusk_and_daylight_differ_only_in_lighting(self):
        spec = load(QP.B.SPEC_OUT)
        for i in self.b["items"]:
            if i["lighting"] == "dusk":
                twin = self.by[i["id"].replace("dusk", "daylight")]
                self.assertEqual(i["prompt"].replace(QP.CP.lighting(spec["dusk"]), QP.CP.lighting(spec["master"])), twin["prompt"], i["id"])

    def test_unverified_facts_are_placeholders_that_block_freezing(self):
        for i in self.b["items"]:
            if i["kind"] == "vehicle":
                for p in ("ROOF_COLOUR_AND_FINISH", "WHEEL_DESIGN_AND_FINISH", "OEM_EXTERIOR_REFERENCE"):
                    self.assertIn("{{" + p + "}}", i["prompt"], i["id"])
                    self.assertIn("placeholder not filled: " + p, i["freeze_refusals"])
                self.assertEqual("{{BODY_PAINT_NAME}}" in i["prompt"], i["configuration"] == "B")
        self.assertIn("Radiant White", self.by["vehicle-a-dusk-center"]["prompt"])
        self.assertNotIn("Radiant", self.by["vehicle-b-dusk-center"]["prompt"])
        clean = {"prompt": "a complete prompt", "transcription_review": "complete"}
        self.assertEqual(QP.freeze_refusals(clean), [])
        self.assertEqual(len(QP.freeze_refusals(dict(clean, prompt="{{WHEEL_DESIGN_AND_FINISH}}"))), 1)
        self.assertEqual(len(QP.freeze_refusals(dict(clean, transcription_review="required"))), 1)

    def test_planted_defects_are_refused(self):
        good = self.by["background-dusk-right"]["prompt"]
        for bad in (good + " Hyundai design.", good + " dry dark asphalt", good + " paint QBE", good + " {{GUESS}}",
                    good + " like the previously generated image", good + " wet look floor"):
            self.assertNotEqual(QP.problems(bad), [], bad[-40:])
        stickers = copy.deepcopy(load(QP.STICKERS))
        stickers["owner_held"] = [r for r in stickers["owner_held"] if r["structural_reading"]["serial"] != "346379"]
        with self.assertRaisesRegex(ValueError, "serial 346379"):
            QP.build(stickers=stickers)


if __name__ == "__main__":
    unittest.main()

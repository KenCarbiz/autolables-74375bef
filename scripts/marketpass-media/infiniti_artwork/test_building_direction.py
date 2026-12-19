"""Building direction B: daylight is the architectural master; dusk takes its geometry and changes only the lighting."""
import copy
import json
import re
import unittest
from pathlib import Path

import building_direction as B
from common import HERE, digest, load


def mutated(spec, path, value):
    s = copy.deepcopy(spec)
    cur = s
    for k in path[:-1]:
        cur = cur[k]
    cur[path[-1]] = value
    return s


class Contract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.body, cls.files = B.build()
        cls.master, cls.dusk = cls.body["master"], cls.body["dusk"]

    def test_committed_spec_and_schematics_are_a_fresh_derivation(self):
        self.assertEqual(load(B.SPEC_OUT), json.loads(json.dumps(self.body)))
        for n, t in self.files.items():
            self.assertEqual((B.SCHEMATICS / n).read_text(), t, n)
        self.assertEqual(sorted(p.name for p in B.SCHEMATICS.glob("*.svg")), sorted(self.files))

    def test_pair_holds_and_dusk_geometry_is_the_master_geometry(self):
        self.assertEqual(self.body["pair_check"], [])
        self.assertEqual(self.dusk["geometry"], self.master["geometry"])
        self.assertEqual(self.dusk["geometry_sha256"], digest(self.master["geometry"]))
        self.assertEqual((self.master["variant"], self.master["layout"], self.dusk["variant"], self.dusk["layout"]), ("daylight", "MP-G02", "dusk", "MP-G01"))
        self.assertNotEqual(self.dusk["lighting"], self.master["lighting"])

    def test_any_geometry_divergence_is_refused(self):
        for path, value in ((("geometry", "massing", "facade_height_m"), 8.0), (("geometry", "elements", "canopy", "projection_m"), 4.0),
                            (("geometry", "camera_targets", "camera_height_m"), 0.61), (("geometry", "camera_solutions", "right", "shift_x"), 0.2)):
            d = mutated(self.dusk, path, value)
            self.assertIn("dusk geometry diverges from the daylight master geometry", B.check_pair(self.master, d), path)
        d = mutated(self.dusk, ("geometry", "massing", "facade_height_m"), 8.0)
        d["geometry_sha256"] = digest(d["geometry"])
        self.assertTrue(any("diverges" in w or "digests" in w for w in B.check_pair(self.master, d)))

    def test_only_lighting_may_differ(self):
        self.assertTrue(any("materials" in w for w in B.check_pair(self.master, mutated(self.dusk, ("materials", "apron"), "wet-look dark asphalt"))))
        self.assertTrue(any("outside lighting: prohibitions" in w for w in B.check_pair(self.master, mutated(self.dusk, ("prohibitions",), []))))
        self.assertTrue(any("carries geometry" in w for w in B.check_pair(self.master, mutated(self.dusk, ("lighting", "setback_m"), 90.0))))
        self.assertTrue(any("not derived" in w for w in B.check_pair(self.master, mutated(self.dusk, ("derived_from",), "0" * 64))))
        self.assertTrue(any("master is the daylight" in w for w in B.check_pair(mutated(self.master, ("variant",), "dusk"), self.dusk)))

    def test_dusk_follows_a_changed_master(self):
        m2 = mutated(self.master, ("geometry", "elements", "canopy", "projection_m"), 3.5)
        m2["geometry_sha256"] = digest(m2["geometry"])
        d2 = B.derive_dusk(m2)
        self.assertEqual(d2["geometry"]["elements"]["canopy"]["projection_m"], 3.5)
        self.assertEqual(B.check_pair(m2, d2), [])
        self.assertTrue(B.check_pair(self.master, d2))

    def test_active_records_share_geometry_and_divergence_is_reported(self):
        self.assertTrue(all(r["identical"] for r in self.body["records_check"]))
        cal = load(B.CALIBRATION)
        bad = copy.deepcopy(cal)
        bad["layouts"]["MP-G01"]["records"][0]["proposed_virtual_design"]["building"]["setback_m"] += 1.0
        self.assertFalse(all(r["identical"] for r in B.records_check(bad)))

    def test_master_comes_from_the_daylight_records(self):
        g = self.master["geometry"]
        cal = load(B.CALIBRATION)
        rec = {r["placement"]: r for r in cal["layouts"]["MP-G02"]["records"]}
        self.assertEqual(g["source"]["layout"], "MP-G02")
        self.assertEqual({k: v["record_sha256"] for k, v in g["source"]["records"].items()}, {k: r["record_sha256"] for k, r in rec.items()})
        self.assertEqual(g["camera_targets"]["yaw_deg_from_head_on"], 38)
        self.assertEqual((g["camera_targets"]["camera_height_m"], g["camera_targets"]["lens_equivalent_mm"], g["camera_targets"]["wheel_steering_deg"]), (0.65, 70, 0))
        self.assertEqual({p: v["canvas"] for p, v in g["canvases"].items()}, {"mp-ref02-desktop": [1920, 1080], "mp-ref02-desktop-hidpi": [2560, 1440]})
        self.assertIn("never a destination", g["canvases"]["mp-ref02-desktop-hidpi"]["role"])

    def test_elements_stay_inside_the_massing(self):
        self.assertEqual(self.body["element_problems"], [])
        g = mutated(self.master["geometry"], ("elements", "emblem_zone", "s"), [40.0, 44.0])
        self.assertIn("the emblem zone must sit on the solid right wing", B.element_problems(g))
        g = mutated(self.master["geometry"], ("elements", "glazing", "z"), [0.0, 9.0])
        self.assertTrue(any("outside the approved massing" in w for w in B.element_problems(g)))

    def test_hero_foreground_is_clear_and_signs_are_visible(self):
        c = self.body["clearance"]
        self.assertTrue(c["all_elements_beyond_zone"])
        self.assertGreater(c["min_distance_m"], 50)
        v = self.body["sign_visibility"]
        self.assertTrue(v["meets_minimum"])
        self.assertTrue(all(x == 1.0 for k, x in v["visible_share"].items() if k.startswith("emblem_zone")))
        g = mutated(self.master["geometry"], ("elements", "emblem_zone", "s"), [30.0, 33.6])
        self.assertFalse(B.sign_visibility(g)["meets_minimum"])

    def test_schematics_share_linework_and_are_labelled(self):
        for profile, canvas in B.CANVASES.items():
            for pl in ("primary", "right"):
                self.assertEqual(B.primitives(self.master["geometry"], pl, canvas), B.primitives(self.dusk["geometry"], pl, canvas))
        strip = lambda t: re.sub(r'(fill|stroke)="#[0-9a-f]{6}"|<text.*?</text>', "", t)  # noqa: E731
        for n, t in self.files.items():
            self.assertIn(B.SCHEMATIC_LABEL, t)
            if "-daylight-" in n:
                other = n.replace("-daylight-mp-g02-", "-dusk-mp-g01-")
                self.assertEqual(strip(t), strip(self.files[other]))

    def test_reference_is_not_held_and_option_b_resample_is_not_this(self):
        self.assertEqual((self.body["reference"]["held"], self.body["reference"]["status"]), (False, "referenced-not-held"))
        self.assertEqual(self.body["is_not"], "calibration-option-b-resample")
        self.assertNotIn("retailer", json.dumps(self.master["materials"]).lower())
        src = "".join(p.read_text() for p in Path(HERE).glob("*.py") if not p.name.startswith("test_"))
        for banned in (".resize(", ".thumbnail(", "LANCZOS", "BICUBIC", ".crop("):
            self.assertNotIn(banned, src, banned)


if __name__ == "__main__":
    unittest.main()

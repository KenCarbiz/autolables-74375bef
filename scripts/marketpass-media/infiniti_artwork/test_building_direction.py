"""Building direction B: daylight is the architectural master; dusk takes its geometry and changes only the lighting."""
import copy
import json
import re
import unittest
from pathlib import Path
from unittest import mock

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
        self.assertTrue(any("not an allowed lighting key" in w for w in B.check_pair(self.master, mutated(self.dusk, ("lighting", "setback_m"), 90.0))))
        self.assertTrue(any("not derived" in w for w in B.check_pair(self.master, mutated(self.dusk, ("derived_from",), "0" * 64))))
        self.assertTrue(any("master is the daylight" in w for w in B.check_pair(mutated(self.master, ("variant",), "dusk"), self.dusk)))

    def test_lighting_is_an_allowlist(self):
        self.assertEqual(B.lighting_problems(self.dusk["lighting"]), [])
        self.assertEqual(B.lighting_problems(self.master["lighting"]), [])
        for path, value, words in ((("lighting", "surface"), "polished marble", "not an allowed lighting key"),
                                   (("lighting", "facade_finish"), "gold anodised panels", "not an allowed lighting key"),
                                   (("lighting", "height"), 12, "not an allowed lighting key"),
                                   (("lighting", "key"), "gold anodised panels lit from below", "names a material or finish"),
                                   (("lighting", "fill"), "sky dome over polished marble", "names a material or finish"),
                                   (("lighting", "colour_temperature_k", "roof"), 4000, "colour_temperature_k"),
                                   (("lighting", "apron_sheen_reflectance"), "wet", "must be a finite number")):
            self.assertTrue(any(words in w for w in B.check_pair(self.master, mutated(self.dusk, path, value))), path)
            self.assertTrue(any(words in w for w in B.check_pair(mutated(self.master, path, value), B.derive_dusk(mutated(self.master, path, value)))), path)

    def test_lighting_text_numbers_and_kind_are_hardened(self):
        def refused(path, value, words, spec="dusk"):
            d = mutated(self.dusk if spec == "dusk" else self.master, path, value)
            pair = (self.master, d) if spec == "dusk" else (d, self.dusk)
            got = B.check_pair(*pair)
            self.assertTrue(any(words in w for w in got), (path, value, got))
        key = self.dusk["lighting"]["key"]
        for text in ("oak-lit canopy", "terrazzo glow", "Concretes under the canopy"):
            refused(("lighting", "key"), text, "names a material")
        for text in ("\uff41sphalt glow", "\u0430sphalt glow", "asph\u200balt glow"):
            refused(("lighting", "key"), text, "hidden or non-ASCII")
        refused(("lighting", "fill"), "sky dome and a soft bounce", "not in the lighting vocabulary")
        refused(("lighting", "key"), key + " ", "not in the lighting vocabulary")
        refused(("lighting", "kind"), "daylight", "variant's kind")
        refused(("lighting", "kind"), "dusk", "variant's kind", spec="master")
        refused(("lighting", "sun_elevation_deg"), 42.0, "does not fit dusk")
        refused(("lighting", "apron_sheen_reflectance"), 0.9, "within 0.0..0.3")
        refused(("lighting", "apron_sheen_reflectance"), float("nan"), "finite number")
        refused(("lighting", "contact_shadow_falloff_m"), 25.0, "within")
        refused(("lighting", "sun_azimuth_deg_vehicle_frame"), float("inf"), "finite number", spec="master")
        refused(("lighting", "sun_elevation_deg"), 120.0, "within", spec="master")
        refused(("lighting", "colour_temperature_k", "sky"), float("nan"), "colour_temperature_k")
        self.assertTrue(B.MATERIAL_WORDS.search("Concretes") and B.MATERIAL_WORDS.search("oak") and B.MATERIAL_WORDS.search("terrazzo"))

    def test_dusk_carries_no_material_of_its_own(self):
        text = json.dumps(self.dusk["lighting"]).lower()
        for word in ("asphalt", "concrete", "surface_response", "marble"):
            self.assertNotIn(word, text)
        self.assertEqual(self.dusk["materials"]["apron"], self.master["materials"]["apron"])
        self.assertEqual((self.master["lighting"]["apron_sheen_reflectance"], self.dusk["lighting"]["apron_sheen_reflectance"]), (0.06, 0.18))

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

    def test_envelope_is_split_agnostic_over_every_model(self):
        env = self.master["geometry"]["vehicle_envelope"]
        self.assertEqual(set(env["models"]), {"QX60", "QX65", "QX80"})
        for m in env["models"].values():
            self.assertAlmostEqual(m["reach_m"], (m["length_in"] - m["wheelbase_in"] / 2) * 0.0254, places=4)
        self.assertEqual(env["reach_m"], max(m["reach_m"] for m in env["models"].values()))
        self.assertEqual(env["height_m"], max(m["height_m"] for m in env["models"].values()))
        z = self.master["geometry"]["hero_clear_zone"]
        self.assertAlmostEqual(z["x_m"][1], env["reach_m"] + B.CLEAR_MARGIN_M, places=4)
        self.assertNotIn("scale_vehicle", self.master["geometry"])

    def test_platform_twin_evidence_never_feeds_the_envelope(self):
        env = self.master["geometry"]["vehicle_envelope"]
        self.assertEqual(B.envelope_problems(env), [])
        bad = copy.deepcopy(env)
        bad["models"]["QX60"]["claims"] = bad["models"]["QX60"]["claims"] + ["P4-G1-01"]
        self.assertTrue(B.envelope_problems(bad))
        bad = copy.deepcopy(env)
        bad["models"]["QX60"]["note"] = "front overhang from the Pathfinder test"
        self.assertTrue(B.envelope_problems(bad))
        self.assertNotIn("infiniti-digital-program-imagery-standard", {x["id"] for x in self.body["open_evidence"]})
        self.assertEqual({x["id"]: x["resolved_by"]["comment_id"] for x in self.body["resolved_owner_items"]}["infiniti-digital-program-imagery-standard"], 7859667817)
        tainted = copy.deepcopy(B.ENVELOPE_MODELS)
        tainted["QX60"]["claims"] = tainted["QX60"]["claims"] + ["P4-G1-01"]
        with mock.patch.object(B, "ENVELOPE_MODELS", tainted):
            with self.assertRaises(B.Refused):
                B.build()

    def test_qx65_length_is_the_owner_decision(self):
        q = B.ENVELOPE_MODELS["QX65"]
        self.assertEqual((q["length_in"], q["owner_decision"]["comment_id"]), (198.5, 7859676133))
        env = self.master["geometry"]["vehicle_envelope"]
        self.assertAlmostEqual(env["models"]["QX65"]["reach_m"], (198.5 - 114.17 / 2) * 0.0254, places=4)
        self.assertEqual(env["reach_m"], env["models"]["QX80"]["reach_m"])

    def test_per_model_qx60_envelope_uses_the_owner_adopted_split_only_for_analysis(self):
        a = self.body["sign_visibility"]["per_model_analysis"]
        q = a["envelopes"]["QX60"]
        self.assertEqual((q["front_reach_m"], q["rear_reach_m"]), (2.43234, 2.59686))
        self.assertEqual(q["owner_adoption"]["comment_id"], 7859667817)
        self.assertTrue(a["shares"]["QX60"]["emblem_zone"]["fully_clear"])
        self.assertFalse(a["shares"]["QX80"]["emblem_zone"]["fully_clear"])
        self.assertEqual(a["envelopes"]["QX80"]["rear_reach_m"], a["envelopes"]["QX80"]["front_reach_m"])
        env = self.master["geometry"]["vehicle_envelope"]
        self.assertEqual(env["reach_m"], 3.82651)
        self.assertEqual(self.master["geometry"]["hero_clear_zone"]["x_m"], [-5.82651, 5.82651])
        unadopted = copy.deepcopy(a["envelopes"])
        unadopted["QX60"].pop("owner_adoption")
        self.assertTrue(B.envelope_problems(env, per_model=unadopted), "unadopted platform-twin evidence is still refused")
        borrowed = copy.deepcopy(a["envelopes"])
        borrowed["QX65"]["claims"] = ["P4-G1-01"]
        borrowed["QX65"]["owner_adoption"] = q["owner_adoption"]
        self.assertTrue(B.envelope_problems(env, per_model=borrowed), "the adoption covers the QX60 only")
        self.assertEqual(B.envelope_problems(env, per_model=a["envelopes"]), [])
        forged = copy.deepcopy(B.PER_MODEL_OVERHANG)
        forged["QX60"]["owner_adoption"] = dict(forged["QX60"]["owner_adoption"], comment_id=1)
        with mock.patch.object(B, "PER_MODEL_OVERHANG", forged):
            with self.assertRaises(B.Refused):
                B.build()

    def test_logo_application_follows_the_d8_decision(self):
        logo = self.body["logo_application"]
        self.assertEqual((logo["decision"]["comment_id"], logo["scope"]), (7865331244, "Harte INFINITI"))
        self.assertEqual(self.body["owner_decisions"]["logo_use"]["comment_id"], 7865331244)
        self.assertEqual(B.logo_problems(logo), [])
        opened = {x["id"]: x for x in self.body["open_evidence"]}
        self.assertEqual(opened["official-logo-asset"]["status"], "open")
        self.assertIn("not implemented", opened["post-generation-logo-placement"]["need"])
        self.assertIsNone(logo["asset"]["sha256"])
        for path, value, words in ((("scope",), "All INFINITI dealers", "Harte INFINITI only"), (("colours",), ["white", "gold"], "white or black"),
                                   (("retailer_lettering",), True, "Retailer"), (("branding_instances_in_frame",), 2, "branding once"),
                                   (("generation",), "generated with the brand", "never generated"), (("asset", "status"), "pinned", "pinned by sha256"),
                                   (("followup", "status"), "implemented", "before it is implemented"), (("decision", "comment_id"), 1, "D8 decision")):
            bad = mutated(logo, path, value)
            self.assertTrue(any(words in w for w in B.logo_problems(bad)), path)
        with mock.patch.dict(B.LOGO_APPLICATION, {"scope": "All INFINITI dealers"}):
            with self.assertRaises(B.Refused):
                B.build()
        for name in self.files:
            self.assertNotIn("INFINITI", self.files[name].split("<text")[0])

    def test_hero_foreground_is_clear(self):
        c = self.body["clearance"]
        self.assertTrue(c["all_elements_beyond_zone"])
        self.assertGreater(c["min_distance_m"], 50)

    def test_sign_zones_are_never_cut_by_the_frame(self):
        v = self.body["sign_visibility"]
        self.assertEqual(v["framing_problems"], [])
        g = mutated(self.master["geometry"], ("elements", "wordmark_zone", "s"), [48.5, 54.5])
        self.assertTrue(any("wordmark_zone is cut" in w for w in B.sign_visibility(g)["framing_problems"]))
        with mock.patch.dict(B.ELEMENTS, {"wordmark_zone": dict(B.ELEMENTS["wordmark_zone"], s=[48.5, 54.5])}):
            with self.assertRaises(B.Refused):
                B.build()

    def test_sign_zones_cut_by_a_ui_area_are_refused(self):
        g = mutated(self.master["geometry"], ("elements", "emblem_zone", "s"), [1.0, 4.0])
        self.assertTrue(any("emblem_zone is cut" in w and "primary" in w for w in B.sign_visibility(g)["framing_problems"]))
        with mock.patch.dict(B.ELEMENTS, {"emblem_zone": dict(B.ELEMENTS["emblem_zone"], s=[1.0, 4.0])}, clear=False):
            with self.assertRaises(B.Refused):
                B.build()

    def test_vehicle_occlusion_is_accepted_by_the_owner(self):
        v = self.body["sign_visibility"]
        self.assertIsNone(v["occlusion_requirement"])
        self.assertEqual((v["owner_acceptance"]["comment_id"], v["owner_acceptance"]["option_selected"]), (7858521325, 1))
        self.assertIn("7858521325", v["status"])
        self.assertTrue(any(x < 1.0 for x in v["unoccluded_share_analysis"].values()), "occluded zones are reported, not refused")
        self.assertEqual(v["framing_problems"], [])
        self.assertEqual(v["clear_facade_window_s_m_at_4m"]["right/mp-ref02-desktop"], [53.0, 53.5])
        resolved = {x["id"]: x["resolved_by"]["comment_id"] for x in self.body["resolved_owner_items"]}
        self.assertEqual(resolved, {"sign-zone-visibility": 7858521325, "ground-surface": 7858510008, "infiniti-digital-program-imagery-standard": 7859667817,
                                    "emblem-and-wordmark-rights": 7865331244})
        self.assertNotIn("sign-zone-visibility", {x["id"] for x in self.body["open_evidence"]})
        self.assertIn("official-logo-asset", {x["id"] for x in self.body["open_evidence"]})
        self.assertEqual(self.body["owner_decisions"]["sign_zone_visibility"]["quote"], "it's ok if logo is not visible")
        fake = copy.deepcopy(self.master["geometry"])
        fake["vehicle_envelope"] = dict(fake["vehicle_envelope"], reach_m=0.5, half_width_m=0.3, height_m=0.4)
        self.assertNotEqual(B.sign_visibility(fake)["unoccluded_share_analysis"], v["unoccluded_share_analysis"])

    def test_occlusion_analysis_and_options(self):
        v = self.body["sign_visibility"]
        a = v["rear_reach_analysis"]
        self.assertTrue(2.9 <= a["emblem_fully_clear_when_rear_reach_at_most_m"] <= 3.1)
        self.assertIn("unverified", a["note"])
        self.assertIn("analysis only", a["standing"])
        opts = v["owner_acceptance"]["options"]
        self.assertIn("placement-specific zone or a relaxed frame rule", opts[1])
        self.assertIn("tighten the envelope per model", opts[4])
        self.assertEqual(v["owner_acceptance"]["option_selected"], 1)
        self.assertIn("92.5 in", self.master["geometry"]["hero_clear_zone"]["basis"])
        self.assertIn("body width", self.master["geometry"]["hero_clear_zone"]["basis"])

    def test_ground_surface_is_one_dry_concrete_apron(self):
        self.assertIn("dry light-grey concrete", self.master["materials"]["apron"])
        self.assertEqual(self.dusk["materials"]["apron"], self.master["materials"]["apron"])
        g = self.body["provenance_findings"]["ground_surface"]
        self.assertEqual(g["superseded_design_input"]["surface"], "wet-look dark asphalt")
        self.assertEqual(g["superseded_design_input"]["superseded_by"]["comment_id"], 7858510008)
        self.assertIn("stay untouched", g["records"])
        self.assertEqual(self.body["owner_decisions"]["ground_surface"]["comment_id"], 7858510008)
        self.assertNotIn("ground-surface", {x["id"] for x in self.body["open_evidence"]})

    def test_build_refuses_divergent_active_records(self):
        cal = load(B.CALIBRATION)
        bad = copy.deepcopy(cal)
        bad["layouts"]["MP-G01"]["records"][1]["proposed_virtual_design"]["camera_solution"]["shift_x"] += 0.01
        with self.assertRaises(B.Refused):
            B.build(bad)

    def test_provenance_records_the_printed_distances(self):
        d = self.body["provenance_findings"]["camera_distance"]
        printed = {x["image"]: x["value"] for x in d["printed_by_sheet"]}
        self.assertEqual((printed["ref-mp-daylight"], printed["ref-mp-dusk"]), (16.176, 16.18))
        self.assertAlmostEqual(d["daylight_sheet_difference_m"], 0.0107, places=4)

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

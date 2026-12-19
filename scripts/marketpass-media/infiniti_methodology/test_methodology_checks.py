"""INFINITI QX60 evidence package, V5 methodology proposal, logo receipt and output methodology: the protections hold."""
import copy
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import methodology_checks as M  # noqa: E402

LOAD = lambda p: json.loads(p.read_text())
PKG, PROP, LOGO, OUT, TPL = (LOAD(p) for p in (M.PACKAGE, M.PROPOSAL, M.LOGO, M.OUTPUT, M.TEMPLATE))
SUB = {"oem": "INFINITI", "model": "QX60", "model_year": 2027}


def printed(**kw):
    r = {"evidence_class": "printed", "subject": dict(SUB), "document_id": "d", "page": "p73", "location": "p73 side view", "printed_text": '114.2"',
         "unit": "in", "measurement_definition": "x", "read_method": "visual"}
    r.update(kw)
    return r


class Committed(unittest.TestCase):
    def test_every_committed_artefact_passes(self):
        self.assertEqual(M.check_all(), {k: [] for k in ("package", "proposal", "logo", "output", "template")})

    def test_no_private_bytes_in_the_directory_or_the_media_tree(self):
        self.assertEqual(M.tree_has_bytes(HERE), [])
        for p in M.MEDIA.rglob("*"):
            if p.is_file() and p.suffix.lower() in (".pdf", ".png", ".jpg", ".jpeg") and p.stat().st_size < 60_000_000:
                self.assertNotIn(hashlib.sha256(p.read_bytes()).hexdigest(), M.PRIVATE_DIGESTS, str(p))

    def test_documents_are_not_embedded_as_text(self):
        for p in HERE.glob("*.json"):
            self.assertNotIn("base64", p.read_text().lower(), p.name)


class Twin(unittest.TestCase):
    def test_a_clean_printed_record_has_no_violations(self):
        self.assertEqual(M.source_violations("wheelbase_m", printed()), [])

    def test_pathfinder_and_proxy_sources_cannot_satisfy_oem_evidence(self):
        for extra in ({"document_id": "2022 Nissan Pathfinder NHTSA report"}, {"note": "platform twin"}, {"note": "platform-twin proxy"}, {"printed_text": "owner-adopted proxy"}):
            self.assertTrue(any("platform-twin or proxy" in v for v in M.source_violations("front_overhang_m", printed(**extra))), extra)

    def test_another_model_or_model_year_cannot_satisfy_it(self):
        for k, v in (("model", "Pathfinder"), ("model", "QX65"), ("model_year", 2026), ("model_year", None)):
            r = printed()
            r["subject"][k] = v
            self.assertTrue(M.source_violations("length_m", r), (k, v))

    def test_a_printed_record_needs_its_page_and_definition(self):
        for k in ("document_id", "page", "location", "printed_text", "unit", "measurement_definition", "read_method"):
            self.assertTrue(M.source_violations("length_m", printed(**{k: ""})), k)

    def test_a_derived_value_is_never_printed_and_needs_its_formula(self):
        d = {"evidence_class": "derived", "subject": dict(SUB), "formula": "f", "derived_from": "255/50R20", "standard": "s"}
        self.assertEqual(M.source_violations("tyre_radius_m", d), [])
        self.assertTrue(M.source_violations("tyre_radius_m", {**d, "counts_as_oem_printed": True}))
        self.assertTrue(M.source_violations("tyre_radius_m", {k: v for k, v in d.items() if k != "formula"}))
        self.assertTrue(M.source_violations("tyre_radius_m", {**printed(), "formula": "x"}))

    def test_a_measured_value_needs_three_repeats_and_a_reviewer(self):
        m = {"evidence_class": "measured", "subject": dict(SUB), "vin": "5N1AL1HZ6VC346379", "protocol": "p", "uncertainty_mm": 3, "repeats": [1, 2, 3], "reviewer_id": "r"}
        self.assertEqual(M.source_violations("front_overhang_m", m), [])
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "repeats": [1, 2]}))
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "reviewer_id": None}))
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "counts_as_oem_printed": True}))

    def test_the_committed_pathfinder_proxy_record_is_refused(self):
        intake = LOAD(M.MEDIA / "evidence" / "infiniti-2027" / "qx60-dimension-intake-draft-v2.json")
        self.assertIs(intake["can_satisfy_v5"], False)
        proxy = {"evidence_class": "printed", "subject": {**SUB, "model": "Pathfinder", "model_year": 2022}, "note": intake["platform_twin_proxies"][0]["applies_to"]}
        self.assertTrue(M.source_violations("front_overhang_m", proxy))


class Tyre(unittest.TestCase):
    def test_nominal_radius_is_arithmetic_and_labelled_derived(self):
        self.assertEqual(M.nominal_radius_m("255/50R20"), 0.3815)
        self.assertEqual(M.nominal_radius_m("P255/50HR20"), 0.3815)
        self.assertEqual(M.nominal_radius_m("255/60R18"), round((255 * .6 + 18 * 25.4 / 2) / 1000, 5))
        t = PKG["sections"]["dimensions"]["tyre_radius_m"]
        self.assertEqual(t["evidence_class"], "derived")
        self.assertEqual(t["value_m"], M.nominal_radius_m(t["derived_from"]))
        self.assertIs(t["counts_as_oem_printed"], False)

    def test_labelling_the_radius_printed_is_caught(self):
        p = copy.deepcopy(PKG)
        p["sections"]["dimensions"]["tyre_radius_m"]["evidence_class"] = "printed"
        self.assertTrue(any("derivation" in x for x in M.check_package(p)))

    def test_the_proposal_forbids_a_printed_radius_and_says_derivation(self):
        pr = copy.deepcopy(PROP)
        pr["field_definitions"]["tyre_radius_m"]["evidence_class_allowed"].append("printed")
        self.assertTrue(M.check_proposal(pr))
        pr = copy.deepcopy(PROP)
        pr["tyre_designation_policy"]["plain_statement"] = "the radius is fine"
        self.assertTrue(any("derivation" in x for x in M.check_proposal(pr)))


class Package(unittest.TestCase):
    def test_vin_check_digit(self):
        self.assertTrue(M.vin_check_digit_ok("5N1AL1HZ6VC346379"))
        self.assertFalse(M.vin_check_digit_ok("5N1AL1HZ7VC346379"))
        self.assertFalse(M.vin_check_digit_ok("5N1AL1HZ6VC34637"))

    def test_exactly_four_sections(self):
        for mutate in (lambda p: p["sections"].pop("codes"), lambda p: p["sections"].update(extra={})):
            p = copy.deepcopy(PKG)
            mutate(p)
            self.assertTrue(any("exactly the sections" in x for x in M.check_package(p)))

    def test_exact_stock_stays_false_without_the_owner(self):
        self.assertIs(PKG["sections"]["stock_and_rooftop"]["exact_stock_confirmed"], False)
        p = copy.deepcopy(PKG)
        p["sections"]["stock_and_rooftop"]["exact_stock_confirmed"] = True
        self.assertTrue(M.check_package(p))
        p["sections"]["stock_and_rooftop"]["owner_confirmation"] = {"comment": "x"}
        self.assertEqual(M.check_package(p), [])

    def test_the_listing_is_third_party_and_bytes_are_not_committed(self):
        p = copy.deepcopy(PKG)
        p["sections"]["stock_and_rooftop"]["listing_evidence_class"] = "oem"
        self.assertTrue(M.check_package(p))
        p = copy.deepcopy(PKG)
        p["sections"]["identity"]["document_bytes_committed"] = True
        self.assertTrue(M.check_package(p))

    def test_every_code_entry_has_a_location_and_read_method(self):
        p = copy.deepcopy(PKG)
        del p["sections"]["codes"]["options"][0]["page_location"]
        self.assertTrue(M.check_package(p))
        p = copy.deepcopy(PKG)
        del p["sections"]["codes"]["model_line"]["read_method"]
        self.assertTrue(M.check_package(p))

    def test_the_named_gaps_and_a_closing_path_are_required(self):
        for g in ("front_overhang_m", "tyre_radius_m", "tracked_document", "registered_reviewer"):
            p = copy.deepcopy(PKG)
            p["sections"]["dimensions"]["v5_gaps"] = [x for x in p["sections"]["dimensions"]["v5_gaps"] if x["id"] != g]
            self.assertTrue(M.check_package(p), g)
        p = copy.deepcopy(PKG)
        p["sections"]["dimensions"]["v5_gaps"][0]["closes_with"] = ""
        self.assertTrue(M.check_package(p))

    def test_it_never_claims_v5_and_overhang_is_not_the_sole_gap(self):
        d = PKG["sections"]["dimensions"]
        self.assertIs(d["can_satisfy_v5"], False)
        self.assertIn("not the only gap", d["overhang_not_sole_gap"])
        self.assertGreaterEqual(len(d["v5_gaps"]), 5)
        p = copy.deepcopy(PKG)
        p["sections"]["dimensions"]["can_satisfy_v5"] = True
        self.assertTrue(M.check_package(p))

    def test_prices_add_up(self):
        a = PKG["sections"]["codes"]["pricing_arithmetic"]
        total = a["base_msrp"] + sum(o["price_usd"] for o in PKG["sections"]["codes"]["options"]) + a["destination"]
        self.assertEqual(total, a["printed_total"])


class Proposal(unittest.TestCase):
    def test_the_gate_is_unchanged_and_the_proposal_implements_nothing(self):
        for k in ("changes_v5_gate", "implemented"):
            p = copy.deepcopy(PROP)
            p[k] = True
            self.assertTrue(M.check_proposal(p), k)

    def test_the_twin_rule_must_name_the_pathfinder(self):
        p = copy.deepcopy(PROP)
        p["platform_twin_rule"] = ["a proxy may corroborate"]
        self.assertTrue(M.check_proposal(p))

    def test_every_field_has_a_definition_and_the_measured_path_an_uncertainty_budget(self):
        p = copy.deepcopy(PROP)
        del p["field_definitions"]["front_overhang_m"]
        self.assertTrue(M.check_proposal(p))
        p = copy.deepcopy(PROP)
        p["measured_same_vin_path"]["uncertainty_budget_required"] = False
        self.assertTrue(M.check_proposal(p))


class Logo(unittest.TestCase):
    def test_metadata_only(self):
        for k, v in (("metadata_only", False), ("bytes_committed", True)):
            r = copy.deepcopy(LOGO)
            r[k] = v
            self.assertTrue(M.check_logo(r), k)

    def test_the_three_digests_are_exact_and_the_file_data_is_consistent(self):
        self.assertEqual({f["sha256"] for f in LOGO["files"]}, {k for k, v in M.PRIVATE_DIGESTS.items() if "sticker" not in v})
        f = {x["id"]: x for x in LOGO["files"]}
        self.assertEqual(f["primary-black-png"]["pixels"], [936, 364])
        self.assertIs(f["primary-black-png"]["real_alpha"], True)
        self.assertEqual(f["horizontal-white-on-black-jpg"]["pixels"], [1600, 1131])
        self.assertIs(f["horizontal-white-on-black-jpg"]["real_alpha"], False)

    def test_the_white_recolouring_is_an_owner_decision_and_placement_is_not_implemented(self):
        r = copy.deepcopy(LOGO)
        r["white_variant"]["owner_decision"] = "go ahead"
        r["white_variant"]["recolouring_the_black_png_to_white"] = "fine"
        self.assertTrue(M.check_logo(r))
        r = copy.deepcopy(LOGO)
        r["placement"]["implemented"] = True
        self.assertTrue(M.check_logo(r))

    def test_a_stray_image_in_the_directory_is_caught(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "logo.png").write_bytes(b"x")
            self.assertTrue(M.check_logo(LOGO, root=d))

    def test_the_zone_pixel_sizes_follow_the_boxes_and_the_logo_fits(self):
        z = LOGO["resolution"]["sign_zones_2560x1440"]
        for name in ("emblem_zone", "wordmark_zone"):
            x0, y0, x1, y1 = z[name]["bbox_px"]
            self.assertEqual(z[name]["size_px"], [x1 - x0, y1 - y0])
        fit = LOGO["resolution"]["fit_of_primary_black_png"]
        self.assertEqual(round(z["emblem_zone"]["size_px"][0] / fit["emblem"]["source_px"][0], 3), fit["emblem"]["scale"])
        self.assertLess(fit["emblem"]["scale"], 1)
        self.assertLess(fit["wordmark"]["scale"], 1)

    def test_private_copy_verification(self):
        with tempfile.NamedTemporaryFile() as f:
            f.write(b"abc")
            f.flush()
            self.assertTrue(M.verify_private_copy(f.name, hashlib.sha256(b"abc").hexdigest()))
            self.assertFalse(M.verify_private_copy(f.name, "0" * 64))


class Output(unittest.TestCase):
    def test_it_extends_real_alternatives_without_editing_them(self):
        alt = LOAD(M.NATIVE_ALTERNATIVES)
        self.assertTrue(set(OUT["extends"]) <= {a["id"] for a in alt["alternatives"]})
        r = copy.deepcopy(OUT)
        r["extends"].append("N9-invented")
        self.assertTrue(M.check_output(r))

    def test_nothing_is_implemented_or_spent_and_option_b_stays_held(self):
        for k, v in (("implemented", True), ("spend_cents", 1), ("provider_requests", 1)):
            r = copy.deepcopy(OUT)
            r[k] = v
            self.assertTrue(M.check_output(r), k)
        r = copy.deepcopy(OUT)
        r["option_b_resample_075"]["status"] = "approved"
        self.assertTrue(M.check_output(r))
        r = copy.deepcopy(OUT)
        r["destination"] = [1920, 1088]
        self.assertTrue(M.check_output(r))

    def test_every_option_evaluates_all_seven_criteria(self):
        r = copy.deepcopy(OUT)
        del r["options"][0]["evaluation"]["rollback"]
        self.assertTrue(M.check_output(r))

    def test_every_provider_source_is_dated_and_no_claim_lacks_evidence(self):
        r = copy.deepcopy(OUT)
        r["provider_survey"][0]["page_copy_retrieved_at"] = ""
        self.assertTrue(M.check_output(r))
        r = copy.deepcopy(OUT)
        r["provider_survey"][0]["exact_1920x1080_documented"] = True
        self.assertTrue(M.check_output(r))
        for p in OUT["provider_survey"]:
            self.assertIs(p["exact_1920x1080_documented"], False)

    def test_a_recommendation_is_present(self):
        r = copy.deepcopy(OUT)
        r["recommendation"]["choice"] = ""
        self.assertTrue(M.check_output(r))


class Template(unittest.TestCase):
    def test_blank_with_three_empty_repeats_and_no_invented_uncertainty(self):
        t = copy.deepcopy(TPL)
        t["measurements"]["wheelbase"]["repeats"][0]["value_mm"] = 2900
        self.assertTrue(M.check_template(t))
        t = copy.deepcopy(TPL)
        t["measurements"]["wheelbase"]["uncertainty_mm"] = 2
        self.assertTrue(M.check_template(t))
        t = copy.deepcopy(TPL)
        t["measurements"]["wheelbase"]["repeats"].pop()
        self.assertTrue(M.check_template(t))
        t = copy.deepcopy(TPL)
        t["vin"] = "5N1AL1HZ6VC000000"
        self.assertTrue(M.check_template(t))


if __name__ == "__main__":
    unittest.main()

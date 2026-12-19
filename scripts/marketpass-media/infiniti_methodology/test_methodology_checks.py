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
    r = {"evidence_class": "printed", "subject": dict(SUB), "document_id": "qx60-2027-oem-brochure", "document_sha256": M.PINNED_DOCUMENTS["qx60-2027-oem-brochure"]["sha256"], "page": "p73", "location": "p73 side view", "printed_text": '114.2"',
         "unit": "in", "measurement_definition": "x", "read_method": "visual"}
    r.update(kw)
    return r


def MEASURED(**kw):
    m = {"evidence_class": "measured", "subject": dict(SUB), "vin": "5N1AL1HZ6VC346379", "protocol": "p", "uncertainty_mm": 3, "repeats": [1, 2, 3], "reviewer_id": "r"}
    m.update(kw)
    return m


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
        m = MEASURED()
        self.assertEqual(M.source_violations("front_overhang_m", m), [])
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "repeats": [1, 2]}))
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "reviewer_id": None}))
        self.assertTrue(M.source_violations("front_overhang_m", {**m, "counts_as_oem_printed": True}))

    def test_the_committed_pathfinder_proxy_record_is_refused(self):
        intake = LOAD(M.MEDIA / "evidence" / "infiniti-2027" / "qx60-dimension-intake-draft-v2.json")
        self.assertIs(intake["can_satisfy_v5"], False)
        proxy = {"evidence_class": "printed", "subject": {**SUB, "model": "Pathfinder", "model_year": 2022}, "note": intake["platform_twin_proxies"][0]["applies_to"]}
        self.assertTrue(M.source_violations("front_overhang_m", proxy))


class MeasuredGuards(unittest.TestCase):
    def test_the_clean_measured_record_passes(self):
        self.assertEqual(M.source_violations("front_overhang_m", MEASURED()), [])

    def test_repeats_must_be_a_list_of_three_finite_numbers(self):
        for bad in (3, [None, None, None], [1, 2, "3"], [1, 2, float("nan")], [1, 2, float("inf")], [True, True, True], "abc", [1, 2]):
            self.assertTrue(any("repeats" in v for v in M.source_violations("front_overhang_m", MEASURED(repeats=bad))), bad)
        self.assertEqual(M.source_violations("front_overhang_m", MEASURED(repeats=[1.5, 1.6, 1.7, 1.8])), [])

    def test_uncertainty_must_be_a_finite_number_above_zero(self):
        for bad in (0, -1, None, "3", float("nan"), True):
            self.assertTrue(any("uncertainty_mm" in v for v in M.source_violations("front_overhang_m", MEASURED(uncertainty_mm=bad))), bad)

    def test_the_vin_must_be_the_package_vin(self):
        for bad in ("5N1AL1HZ6VC000000", "", None):
            self.assertTrue(any("VIN" in v for v in M.source_violations("front_overhang_m", MEASURED(vin=bad))), bad)

    def test_the_reviewer_id_must_be_a_non_empty_string(self):
        for bad in (False, 0, "", "  ", None, 7):
            self.assertTrue(any("reviewer_id" in v for v in M.source_violations("front_overhang_m", MEASURED(reviewer_id=bad))), bad)

    def test_a_measurement_needs_a_protocol(self):
        for bad in ("", None, 5):
            self.assertTrue(any("protocol" in v for v in M.source_violations("front_overhang_m", MEASURED(protocol=bad))), bad)


class PrintedGuards(unittest.TestCase):
    def test_a_radius_or_overhang_can_never_be_printed(self):
        for field in ("tyre_radius_m", "front_overhang_m"):
            v = M.source_violations(field, printed())
            self.assertTrue(any("does not print this field" in x for x in v), (field, v))

    def test_the_class_must_be_allowed_for_the_field(self):
        self.assertTrue(any("not allowed" in x for x in M.source_violations("front_overhang_m", {**printed(), "evidence_class": "derived", "formula": "f", "derived_from": "d", "standard": "s"})))
        self.assertTrue(any("not a V5 field" in x for x in M.source_violations("roof_colour", printed())))

    def test_a_printed_record_cannot_carry_a_derivation(self):
        for key in ("computed_from", "derivation", "Formula", "nominal_value", "estimated_by"):
            self.assertTrue(any("derivation-like" in v for v in M.source_violations("wheelbase_m", printed(**{key: "255/50R20"}))), key)

    def test_a_printed_record_must_cite_a_pinned_document_that_prints_the_field(self):
        self.assertTrue(any("pinned document" in v for v in M.source_violations("wheelbase_m", printed(document_id="made-up-brochure"))))
        self.assertTrue(any("does not print" in v for v in M.source_violations("wheelbase_m", printed(document_id="qx60-346379-window-sticker"))))

    def test_a_wrong_document_digest_is_caught(self):
        self.assertEqual(M.source_violations("wheelbase_m", printed(document_sha256=M.PINNED_DOCUMENTS["qx60-2027-oem-brochure"]["sha256"])), [])
        self.assertTrue(any("sha256" in v for v in M.source_violations("wheelbase_m", printed(document_sha256="0" * 64))))

    def test_the_package_tyre_record_goes_through_the_source_guards(self):
        for mutate in (lambda t: t.__setitem__("counts_as_oem_printed", True), lambda t: t.pop("formula"),
                       lambda t: t["subject"].__setitem__("model", "Pathfinder")):
            p = copy.deepcopy(PKG)
            mutate(p["sections"]["dimensions"]["tyre_radius_m"])
            self.assertTrue(M.check_package(p))

    def test_the_committed_package_still_passes_the_guards(self):
        self.assertEqual(M.check_package(PKG), [])


class TwinHardening(unittest.TestCase):
    def hit(self, **kw):
        return any("platform-twin" in v for v in M.source_violations("wheelbase_m", printed(**kw)))

    def test_zero_width_and_compatibility_forms_do_not_hide_a_twin(self):
        for text in ("path\u200bfinder", "P\uff41thfinder", "\uff30athfinder", "plat\u00adform twin", "pro\u2060xy", "ROGUE"):
            self.assertTrue(self.hit(note=text), text)

    def test_the_vehicle_names_and_sister_vehicle_are_caught(self):
        for text in ("Nissan Rogue", "R53 platform", "a sister vehicle", "sister-vehicles", "platform_twin", "platform-twin", "platformtwin"):
            self.assertTrue(self.hit(note=text), text)

    def test_a_key_name_is_also_checked(self):
        self.assertTrue(self.hit(**{"pathfinder_value": "x"}))
        self.assertTrue(any("platform-twin" in v for v in M.source_violations("wheelbase_m", {**printed(), "proxy": "x"})))

    def test_no_false_positive_on_ordinary_words(self):
        for text in ("proxy-free", "approximately", "control", "trogue", "r530", "twinkle"):
            self.assertFalse(self.hit(note=text), text)


class FollowUpScreening(unittest.TestCase):
    def hit(self, text):
        return bool(M.twin_hits({"note": text}))

    def test_confusable_letters_do_not_hide_a_twin(self):
        for text in ("P\u0430thfinder", "\u0440athfinder", "\u0420athfinder", "pathf\u0456nder", "\u03a1athfinder", "\u03c1athfinder",
                     "r\u043egue", "pr\u043exy", "\u03c4win", "\u0455ister vehicle"):
            self.assertTrue(self.hit(text), text)
        self.assertEqual(len(M.CONFUSABLES), 33)

    def test_joined_words_are_caught_and_two_compounds_are_exempt(self):
        for text in ("Pathfinder-derived", "nissan-pathfinder", "non-oem-proxy", "Pathfinder2022", "pathfinder_2022", "xx-twin", "R53-based"):
            self.assertTrue(self.hit(text), text)
        for text in ("proxy-free", "twin-turbo", "a proxy-free path", "twin-turbo V6"):
            self.assertFalse(self.hit(text), text)
        self.assertTrue(self.hit("proxy-free but also a proxy"))


class FollowUpRecords(unittest.TestCase):
    def test_a_lone_zero_width_reviewer_id_fails(self):
        for bad in ("\u200b", " \u200b ", "\ufeff", "\u2060\u200d"):
            self.assertTrue(any("reviewer_id" in v for v in M.source_violations("front_overhang_m", MEASURED(reviewer_id=bad))), repr(bad))

    def test_a_printed_record_needs_the_pinned_digest(self):
        r = printed()
        del r["document_sha256"]
        self.assertTrue(any("document_sha256" in v for v in M.source_violations("wheelbase_m", r)))
        self.assertTrue(any("document_sha256" in v for v in M.source_violations("wheelbase_m", printed(document_sha256=None))))

    def test_derivation_words_in_values_are_caught(self):
        for text in ("computed from 255/50R20", "Derived value", "estimated", "calculated by hand", "FORMULA 2*r", "comp\u200buted from"):
            self.assertTrue(any("derivation in its text" in v for v in M.source_violations("wheelbase_m", printed(printed_text=text))), text)
        self.assertEqual(M.source_violations("wheelbase_m", printed()), [])

    def test_every_committed_printed_record_carries_the_digest(self):
        for v in PKG["sections"]["dimensions"]["brochure_printed"].values():
            self.assertEqual(v["document_sha256"], M.PINNED_DOCUMENTS[v["document_id"]]["sha256"])


class FollowUpOutput(unittest.TestCase):
    def runway(self, r):
        return [p for p in r["provider_survey"] if p["provider"].startswith("Runway")][0]

    def test_the_runway_quote_and_flags_are_recorded(self):
        rw = self.runway(OUT)
        self.assertEqual(rw["ratio_docstring_quote"], "The resolution of the output image.")
        self.assertIs(rw["delivered_pixel_size_verified"], False)
        self.assertEqual(rw["survey_status"], "documented-as-output-resolution-unverified")
        self.assertIs(OUT["survey_headline_flags"]["runway_is_not_a_plain_no"], True)

    def test_runway_cannot_be_rendered_as_a_plain_no(self):
        for mutate in (lambda r: r.__setitem__("survey_status", "not-documented"), lambda r: r.__setitem__("delivered_pixel_size_verified", True),
                       lambda r: r.pop("ratio_docstring_quote"), lambda r: r.pop("ratio_docstring_source"),
                       lambda r: (r.__setitem__("ratio_value_1920x1080_listed", False), r.__setitem__("documented_output_resolution_1920x1080", False))):
            r = copy.deepcopy(OUT)
            mutate(self.runway(r))
            self.assertTrue(M.check_output(r))
        r = copy.deepcopy(OUT)
        r["survey_headline_flags"]["runway_is_not_a_plain_no"] = False
        self.assertTrue(M.check_output(r))
        r = copy.deepcopy(OUT)
        r["survey_result"] = "none of the eleven providers checked document exact 1920x1080"
        self.assertTrue(M.check_output(r))

    def test_the_other_runway_limits_stay_stated(self):
        rw = self.runway(OUT)
        self.assertIn("1000", rw["fit_against_frozen_prompts"]["prompt_limit"])
        self.assertIn("no camera", rw["geometry_control"])
        self.assertIn("no dated", rw["model_pin"])
        self.assertIn("random", rw["geometry_control"])
        for needle in ("prompt cap of about 1,000", "no camera, lens or pitch control", "no dated model snapshot", "random seed"):
            self.assertIn(needle, OUT["survey_result"])

    def test_o1_states_the_runway_price_and_not_none_accepts(self):
        o1 = [o for o in OUT["options"] if o["id"].startswith("O1-")][0]
        self.assertIn("8 credits", o1["evaluation"]["cost"])
        self.assertNotIn("none accepts", json.dumps(o1))
        r = copy.deepcopy(OUT)
        [o for o in r["options"] if o["id"].startswith("O1-")][0]["evaluation"]["cost"] = "none accepts it"
        self.assertTrue(M.check_output(r))

    def test_no_placeholder_midnight_timestamps(self):
        for p in OUT["provider_survey"]:
            self.assertFalse(str(p["page_copy_retrieved_at"]).endswith("T00:00Z"), p["provider"])
        r = copy.deepcopy(OUT)
        r["provider_survey"][0]["page_copy_retrieved_at"] = "2026-12-18T00:00Z"
        self.assertTrue(M.check_output(r))

    def test_ideogram_cites_the_api_reference_and_the_web_app_page(self):
        ide = [p for p in OUT["provider_survey"] if p["provider"].startswith("Ideogram")][0]
        self.assertIn("developer.ideogram.ai/api-reference", ide["source_url"])
        self.assertIn("https://docs.ideogram.ai/", ide["also_read"])


class FollowUpTemplate(unittest.TestCase):
    def test_free_text_cannot_hide_in_the_fixed_subtrees(self):
        edits = {
            "datum_text": lambda t: t["datums"].__setitem__("D1", t["datums"]["D1"] + " note"),
            "new_datum": lambda t: t["datums"].__setitem__("D6", "extra"),
            "definition": lambda t: t["measurements"]["front_track"].__setitem__("definition", "changed"),
            "unit": lambda t: t["measurements"]["front_track"].__setitem__("unit", "m"),
            "role": lambda t: t["instruments"][0].__setitem__("role", "anything"),
            "standing": lambda t: t.__setitem__("standing", t["standing"] + "!"),
            "photo_item": lambda t: t["private_photographs_to_keep"].append("x"),
            "component": lambda t: t["uncertainty_budget"]["components"].append("x"),
            "note": lambda t: t["squareness_check"].__setitem__("note_fixed", "x"),
            "floor": lambda t: t["conditions"].__setitem__("floor", "x"),
            "location": lambda t: t.__setitem__("location", "x"),
        }
        for name, e in edits.items():
            t = copy.deepcopy(TPL)
            e(t)
            self.assertTrue(M.check_template(t), name)

    def test_run_numbers_must_be_integers(self):
        for bad in (1.0, True, "1"):
            t = copy.deepcopy(TPL)
            t["measurements"]["front_track"]["repeats"][0]["run"] = bad
            self.assertTrue(M.check_template(t), repr(bad))
            old = M.FIXED_DIGEST
            M.FIXED_DIGEST = M.fixed_digest(t)
            try:
                self.assertTrue(any("integer runs" in v for v in M.check_template(t)), repr(bad))
            finally:
                M.FIXED_DIGEST = old

    def test_the_pinned_digest_matches_the_committed_template(self):
        self.assertEqual(M.fixed_digest(TPL), M.FIXED_DIGEST)


class SubjectChecks(unittest.TestCase):
    def test_the_oem_must_be_infiniti(self):
        for oem in ("NISSAN", "infiniti", None, ""):
            r = printed()
            r["subject"]["oem"] = oem
            self.assertTrue(any("oem" in v for v in M.source_violations("wheelbase_m", r)), oem)

    def test_the_model_year_must_be_the_integer_2027(self):
        for my in (True, "2027", 2027.0, 2026, None):
            r = printed()
            r["subject"]["model_year"] = my
            self.assertTrue(any("model_year" in v for v in M.source_violations("wheelbase_m", r)), my)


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
        r["white_variant"]["decision_status"] = "approved"
        self.assertTrue(M.check_logo(r))
        r = copy.deepcopy(LOGO)
        del r["white_variant"]["decision_status"]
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
        for mutate in (lambda p: p.__setitem__("accessed_on", "unknown"), lambda p: p.__setitem__("accessed_on", ""),
                       lambda p: p.__setitem__("page_copy_retrieved_at", "unknown (stored copy)"),
                       lambda p: p.__setitem__("page_copy_retrieved_at", ""),
                       lambda p: (p.__setitem__("page_copy_retrieved_at", None), p.pop("page_date_note", None)),
                       lambda p: p.__setitem__("source_url", "http://x")):
            r = copy.deepcopy(OUT)
            mutate(r["provider_survey"][0])
            self.assertTrue(M.check_output(r))
        r = copy.deepcopy(OUT)
        r["provider_survey"][0]["exact_1920x1080_pixels_documented"] = True
        self.assertTrue(M.check_output(r))
        for p in OUT["provider_survey"]:
            self.assertIs(p["exact_1920x1080_pixels_documented"], False)
            self.assertNotIn("unknown", str(p["page_copy_retrieved_at"]).lower())

    def test_runway_is_surveyed_and_its_ratio_value_is_not_a_pixel_guarantee(self):
        rw = [p for p in OUT["provider_survey"] if p["provider"].startswith("Runway")]
        self.assertEqual(len(rw), 1)
        self.assertIs(rw[0]["ratio_value_1920x1080_listed"], True)
        self.assertIs(rw[0]["exact_1920x1080_pixels_documented"], False)
        r = copy.deepcopy(OUT)
        [p for p in r["provider_survey"] if p["provider"].startswith("Runway")][0].pop("verification_needed")
        self.assertTrue(M.check_output(r))

    def test_the_survey_covers_the_named_providers_and_does_not_claim_none_exist(self):
        names = " ".join(p["provider"] for p in OUT["provider_survey"])
        for n in ("Runway", "Ideogram", "Recraft", "Leonardo", "Gemini", "Imagen"):
            self.assertIn(n, names)
        self.assertNotIn("None documents", OUT["survey_result"])
        self.assertTrue(OUT["survey_result"].startswith("none of the other ten document exact 1920x1080; Runway's SDK documents 1920:1080 as the output resolution, delivered pixel size unverified without a test generation"))
        imagen = [p for p in OUT["provider_survey"] if "Imagen" in p["provider"]][0]
        self.assertIn("1408x768", imagen["size_rule"])
        self.assertIn("2816x1536", imagen["size_rule"])
        self.assertIn("4-0-generate", imagen["source_url"])

    def test_a_recommendation_is_present(self):
        r = copy.deepcopy(OUT)
        r["recommendation"]["choice"] = ""
        self.assertTrue(M.check_output(r))


class Template(unittest.TestCase):
    def test_the_committed_template_is_blank(self):
        self.assertEqual(M.check_template(TPL), [])

    def test_every_section_must_stay_blank(self):
        fills = {
            "people": lambda t: t["people"].__setitem__("measurer", "A. Person"),
            "reviewer": lambda t: t["people"].__setitem__("independent_reviewer_id", "r1"),
            "budget": lambda t: t["uncertainty_budget"].__setitem__("expanded_uncertainty_mm", 1.2),
            "exact_stock": lambda t: t.__setitem__("exact_stock_confirmed_by_owner", True),
            "instrument": lambda t: t["instruments"][0].__setitem__("id", "tape-1"),
            "instrument_cert": lambda t: t["instruments"][1].__setitem__("expanded_uncertainty_mm", 0.5),
            "pressure": lambda t: t["conditions"]["tyre_pressures_psi"].__setitem__("fl", 36),
            "fuel": lambda t: t["conditions"]["fuel_level_and_load"].__setitem__("fuel_level", "half"),
            "mean": lambda t: t["measurements"]["wheelbase_left"].__setitem__("mean_mm", 2900),
            "tyre": lambda t: t["tyre_identification"].__setitem__("designation", "255/50R20"),
            "accessory": lambda t: t["conditions"]["accessories_fitted"].__setitem__("splash_guards", True),
            "photo": lambda t: t["artefacts"]["photograph_digests"].append("0" * 64),
            "squareness": lambda t: t["squareness_check"].__setitem__("wheelbase_left_minus_right_mm", 0.4),
            "repeat_value": lambda t: t["measurements"]["rear_track"]["repeats"][2].__setitem__("value_mm", 1700),
            "unit_note": lambda t: t["measurements"]["rear_track"]["repeats"][2].__setitem__("setup_note", "ok"),
            "new_key": lambda t: t.__setitem__("measured_overhang_mm", 900),
        }
        for name, fill in fills.items():
            t = copy.deepcopy(TPL)
            fill(t)
            self.assertTrue(M.check_template(t), name)

    def test_the_repeats_uncertainty_and_vin_are_still_enforced(self):
        t = copy.deepcopy(TPL)
        t["measurements"]["wheelbase_left"]["repeats"].pop()
        self.assertTrue(M.check_template(t))
        t = copy.deepcopy(TPL)
        t["vin"] = "5N1AL1HZ6VC000000"
        self.assertTrue(M.check_template(t))
        t = copy.deepcopy(TPL)
        del t["measurements"]["wheelbase_right"]
        self.assertTrue(M.check_template(t))

    def test_the_protocol_additions_are_present(self):
        self.assertEqual({"wheelbase_left", "wheelbase_right"} & set(TPL["measurements"]), {"wheelbase_left", "wheelbase_right"})
        self.assertIn("fuel_level_and_load", TPL["conditions"])
        self.assertIn("plumb line or an edge square", TPL["datums"]["D3"])
        self.assertIn("plumb line or an edge square", TPL["datums"]["D4"])
        self.assertIn("4.30", TPL["uncertainty_budget"]["t_factor_note"])
        self.assertIn("4.30", (HERE / "physical-measurement-protocol-v1.md").read_text())


if __name__ == "__main__":
    unittest.main()

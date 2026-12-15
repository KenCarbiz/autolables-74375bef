"""Window sticker identity decoding and candidate reconciliation. Label rows are
the printed values of the two pilot stickers (Hyundai text layer rows and the
INFINITI DBS transcription); every other code is a synthetic SYN-/fixture value."""
import copy
import json
import tempfile
import unittest
from pathlib import Path

from oem_configuration_evidence import BUNDLE_SCHEMA, CATALOG_SCHEMA, canonical_digest, load_scope, resolve_identity
from oem_sticker_decoder import (
    lines_from_words, load_candidates, paint_eligibility, parse_hyundai, parse_infiniti, printed_claims, reconcile,
)
from retail_master_registry import SURFACE

TODAY = "2026-12-15"
REGISTRY = Path(__file__).with_name("oem-model-code-candidates-v1.json")


def read_json(path):
    with open(path) as f:
        return json.load(f)

TUCSON = "\n".join([
    "VIN:\t5NMJECDE8TH818500\tAffix FULL Label to driver side Left-Rear.\tVIN:\t5NMJECDE8TH818500",
    "HYUNDAI\t2026 TUCSON LIMITED AWD\tProudly Supporting Hyundai Hope On Wheels and",
    "VIN:\t5NMJECDE8TH818500\tFrontal\tDriver",
    "MODEL:\tTC7AAL9AWDAS\tCrash\tPassenger",
    "PORT OF ENTRY:\tMA",
    "EXTERIOR COLOR:\tPHANTOM BLACK\tSide\tFront seat",
    "INTERIOR/SEAT COLOR:\tBLACK/BLACK",
    "Parking Collision-Avoidance Assist - Reverse\tManufacturer's Suggested Retail Price:\t$41,175.00",
    "*Limited warranties, see dealer for details",
    "*Extended warranty offer\t$1,000.00",
    "\tADDED FEATURES:",
    "\t*Carpeted Floor Mats\t$240.00\tThis label has been affixed to this vehicle by Hyundai Motor America",
    "\t*Mud Guards\t$140.00",
    "\t*Cargo Tray\t$130.00",
    "\t*First Aid Kit\t$45.00",
    "\t*Cargo Blocks\t$30.00",
    "Surround View Monitor\tInland Freight & Handling :\t$1,650.00",
    "Rain-Sensing Front Windshield Wipers\tTotal Price :\t$43,410.00",
])

QX60 = "\n".join([
    "2027 INFINITI QX60 LUXE AWD",
    "VIN: 5N1AL1F83VC332112",
    "MDL: 84217-332112 QBE-G",
    "OPT: B-C03M92B10E09L11S55",
    "EXT: RADIANT WHITE",
    "INT: GRAPHITE",
    "EMS: 50 STATE EMISSIONS",
])


class RowRebuild(unittest.TestCase):
    def test_label_and_offset_value_share_a_row_and_columns_stay_separate(self):
        # Boxes as printed on the Tucson label: the value sits 0.7 pt lower than its label.
        words = [(30.1, 187.27, 69.6, 196.52, "MODEL:"), (166.15, 187.988, 238.861, 196.313, "TC7AAL9AWDAS"),
                 (310.0, 187.5, 340.0, 196.0, "Crash"), (30.1, 223.87, 81.3, 233.12, "EXTERIOR"),
                 (84.0, 223.87, 120.0, 233.12, "COLOR:"), (166.15, 224.588, 211.213, 232.913, "PHANTOM"),
                 (214.0, 224.588, 245.0, 232.913, "BLACK")]
        self.assertEqual(lines_from_words(words), "MODEL:\tTC7AAL9AWDAS\tCrash\nEXTERIOR COLOR:\tPHANTOM BLACK")


class Hyundai(unittest.TestCase):
    def test_tucson_label_identity_and_pricing(self):
        d = parse_hyundai(TUCSON)
        self.assertEqual(d["problems"], [])
        self.assertEqual(d["model_code"], "TC7AAL9AWDAS")
        self.assertEqual(d["title"], {"model_year": "2026", "name": "TUCSON LIMITED", "drivetrain": "AWD"})
        self.assertEqual((d["exterior_name"], d["interior_name"], d["port_of_entry"]), ("PHANTOM BLACK", "BLACK/BLACK", "MA"))
        self.assertEqual(d["pricing"], {"base_msrp": "41175.00", "freight": "1650.00", "total": "43410.00"})
        self.assertEqual([a["name"] for a in d["added_features"]],
                         ["Carpeted Floor Mats", "Mud Guards", "Cargo Tray", "First Aid Kit", "Cargo Blocks"])
        r = reconcile(d, load_candidates())
        self.assertEqual(r["status"], "consistent-unverified")
        self.assertEqual(r["model_code"], "oem-evidence-received")

    def test_full_model_field_is_kept_and_never_truncated_or_matched_to_a_short_id(self):
        d = parse_hyundai(TUCSON.replace("TC7AAL9AWDAS", "J1482A65"))
        self.assertEqual(d["model_code"], "J1482A65")
        self.assertEqual(reconcile(d, load_candidates())["model_code"], "no-candidate")
        d = parse_hyundai(TUCSON.replace("TC7AAL9AWDAS", "TC7AAL9AWDASX"))
        self.assertEqual(reconcile(d, load_candidates())["model_code"], "no-candidate")

    def test_label_problems_are_reported_not_repaired(self):
        cases = {"pricing-does-not-add-up": TUCSON.replace("$43,410.00", "$43,409.00"),
                 "model-field-missing": TUCSON.replace("MODEL:\tTC7AAL9AWDAS", "MODEL:"),
                 "vin-conflict": TUCSON.replace("VIN:\t5NMJECDE8TH818500\tFrontal", "VIN:\t5NMJECDE8TH818501\tFrontal"),
                 "vin-year-mismatch": TUCSON.replace("2026 TUCSON", "2027 TUCSON"),
                 "pricing-incomplete": TUCSON.replace("Total Price :\t$43,410.00", "Total Price :"),
                 "conflicting-total": TUCSON + "\nTotal Price :\t$43410.00",
                 "conflicting-title": TUCSON + "\n2026 TUCSON SE AWD",
                 "vin-year-code": TUCSON.replace("5NMJECDE8TH818500", "5NMJECDE8UH818500"),
                 "added-features-heading-missing": TUCSON.replace("\tADDED FEATURES:", "")}
        for problem, text in cases.items():
            with self.subTest(problem=problem):
                d = parse_hyundai(text)
                self.assertIn(problem, d["problems"])
                self.assertEqual(reconcile(d, load_candidates())["status"], "evidence-problem")
                with self.assertRaises(ValueError):
                    printed_claims(d, "sticker")

    def test_title_disagreeing_with_the_candidate_holds(self):
        for title in ("TUCSON SEL AWD", "TUCSON LIMITED HYBRID AWD", "TUCSON LIMITEDX AWD"):
            with self.subTest(title=title):
                r = reconcile(parse_hyundai(TUCSON.replace("TUCSON LIMITED AWD", title)), load_candidates())
                self.assertEqual((r["fields"]["title"], r["status"]), ("conflict", "conflict-hold"))

    def test_malformed_money_and_borrowed_cells_are_not_read(self):
        d = parse_hyundai(TUCSON.replace("$41,175.00", "$4,1,175.00"))
        self.assertIn("pricing-incomplete", d["problems"])
        d = parse_hyundai(TUCSON.replace("MODEL:\tTC7AAL9AWDAS", "MODEL:\tTRANSMISSION"))
        self.assertIn("model-field-missing", d["problems"])
        d = parse_hyundai(TUCSON.replace("EXTERIOR COLOR:\tPHANTOM BLACK\tSide", "EXTERIOR COLOR:\tSide"))
        self.assertIsNone(d["exterior_name"])
        self.assertEqual(len(parse_hyundai(TUCSON)["added_features"]), 5)

    def test_hyundai_claims_carry_no_paint_trim_or_model_the_label_does_not_print(self):
        claims = {c["field"]: c["value"] for c in printed_claims(parse_hyundai(TUCSON), "sticker")}
        self.assertEqual(claims, {"oem": "hyundai", "model_year": 2026, "drivetrain": "AWD", "oem_configuration_code": "TC7AAL9AWDAS"})


class Infiniti(unittest.TestCase):
    def test_qx60_dbs_print_decodes_and_agrees_with_candidates(self):
        d = parse_infiniti(QX60)
        self.assertEqual(d["problems"], [])
        self.assertEqual((d["model_code"], d["serial"], d["paint_code"], d["interior_code"]), ("84217", "332112", "QBE", "G"))
        self.assertEqual(d["option_tokens"], ["C03", "M92", "B10", "E09", "L11", "S55"])
        r = reconcile(d, load_candidates())
        self.assertEqual(r["status"], "consistent-unverified")
        self.assertEqual(r["fields"], {"model": "agrees", "trim": "agrees", "drivetrain": "agrees"})
        self.assertEqual(r["paint"], "agrees")
        unknown = [o["code"] for o in r["options"] if o["candidate_description"] is None]
        self.assertEqual(unknown, ["L11", "S55"])

    def test_serial_option_string_and_vin_problems(self):
        cases = {"mdl-serial-not-vin": QX60.replace("84217-332112", "84217-332113"),
                 "option-string-unparsed": QX60.replace("S55", "S5"),
                 "vin-check-digit": QX60.replace("5N1AL1F83VC332112", "5N1AL1F84VC332112"),
                 "title-missing": QX60.replace("2027 INFINITI QX60 LUXE AWD", ""),
                 "mdl-missing": QX60.replace("MDL: 84217-332112 QBE-G", ""),
                 "vin-year-code": QX60.replace("5N1AL1F83VC332112", "5N1AL1F83UC332112"),
                 "conflicting-title": QX60 + "\n2027 INFINITI QX60 SPORT AWD"}
        for problem, text in cases.items():
            with self.subTest(problem=problem):
                self.assertIn(problem, parse_infiniti(text)["problems"])

    def test_code_title_and_paint_conflicts_hold(self):
        cands = load_candidates()
        r = reconcile(parse_infiniti(QX60.replace("QX60 LUXE AWD", "QX60 SPORT AWD")), cands)
        self.assertEqual((r["fields"]["trim"], r["status"]), ("conflict", "conflict-hold"))
        r = reconcile(parse_infiniti(QX60.replace("EXT: RADIANT WHITE", "EXT: MINERAL BLACK")), cands)
        self.assertEqual((r["paint"], r["status"]), ("conflict", "conflict-hold"))
        r = reconcile(parse_infiniti(QX60.replace("84217-", "84999-")), cands)
        self.assertEqual(r["model_code"], "no-candidate")

    def test_a_midyear_marker_is_reported_but_never_claimed_as_a_revision(self):
        d = parse_infiniti(QX60 + "\nMID-YEAR CHANGE")
        self.assertTrue(d["midyear_marker"])
        self.assertNotIn("production_revision", {c["field"] for c in printed_claims(d, "sticker")})

    def test_a_half_year_title_is_claimed_as_its_revision(self):
        d = parse_infiniti(QX60.replace("2027 INFINITI", "2027.5 INFINITI"))
        claims = {c["field"]: c["value"] for c in printed_claims(d, "sticker")}
        self.assertEqual((claims["model_year"], claims["production_revision"]), (2027, "2027.5"))

    def test_a_value_is_never_taken_from_another_cell(self):
        d = parse_infiniti(QX60.replace("EXT: RADIANT WHITE", "EXT:\tSTATE EMISSIONS"))
        self.assertIsNone(d["exterior_name"])

    def test_label_claims_alone_never_verify_an_identity(self):
        d = parse_infiniti(QX60)
        trim = {"drivetrains": ["AWD"], "paint_codes": ["QBE"], "roof_paint_codes": [None], "body_styles": ["SYN-SUV"],
                "powertrain_codes": ["SYN-E1"], "appearance_package_codes": ["SYN-BASE"], "wheel_codes": ["SYN-W20"],
                "oem_configuration_codes": ["84217"], "exterior_visible_equipment": [], "non_exterior_equipment": []}
        cat = {"schema": CATALOG_SCHEMA, "oem": "infiniti", "model_year": 2027, "model": "QX60", "production_revision": "2027",
               "wmi": ["5N1"], "source": {"kind": "oem-order-guide", "document_sha256": "1" * 64, "reviewer": "synthetic-reviewer",
                                          "reviewed_on": "2026-12-01", "valid_through": "2027-12-31"}, "trims": {"LUXE": trim}}
        scope = load_scope()
        scope[("infiniti", 2027, "QX60", "2027")] = {**scope[("infiniti", 2027, "QX60", "2027")],
                                                     "catalog_sha256": canonical_digest(cat), "status": "reviewed-catalog"}
        src = {"id": "sticker", "kind": "oem-window-sticker", "document_sha256": "2b49ec40a0b5079de9dced846f3e5cf1b64b9f2bb4b290653cc3e03ceb2d7a6b",
               "vin": d["vin"], "retrieved_on": TODAY, "reviewer": "synthetic-reviewer", "valid_through": "2027-06-30"}
        bundle = {"schema": BUNDLE_SCHEMA, "vin": d["vin"], "rooftop_id": "dealer-1", "inventory_stay_id": "stay-1",
                  "condition": "new", "surface": SURFACE, "sources": [src], "claims": printed_claims(d, "sticker"),
                  "visible_equipment": []}
        r = resolve_identity(bundle, TODAY, [cat], scope)
        self.assertFalse(r["verified"])
        self.assertEqual((r["reason"], r["detail"]), ("unsupported-field", "appearance_package_code"))


class CandidateRegistry(unittest.TestCase):
    def test_registry_is_research_only_and_counts_match_the_handoffs(self):
        raw = read_json(REGISTRY)
        self.assertIs(raw["certified"], False)
        self.assertIs(raw["production_eligible"], False)
        c = load_candidates()
        inf, hy = c["infiniti"]["model_codes"], c["hyundai"]["model_codes"]
        self.assertEqual(len(inf), 21)
        self.assertEqual(len([e for e in hy if e["legal_model_year"] == 2027]), 66)  # 65 researched + Venue SEL two-tone
        for e in inf + hy:
            self.assertIn(e["status"], ("researched-candidate", "oem-evidence-received"), e["code"])
            if e["status"] == "oem-evidence-received":
                self.assertTrue(e["evidence"] and all(x["document_sha256"] for x in e["evidence"] if x.get("note") is None))
        self.assertEqual(len({(e["code"]) for e in inf}), 21)
        self.assertEqual(len({e["code"] for e in hy}), len(hy))

    def test_qx80_revisions_stay_separate_records(self):
        inf = {e["code"]: e for e in load_candidates()["infiniti"]["model_codes"]}
        a, b = inf["83417"], inf["86417"]
        self.assertEqual((a["model"], a["trim"], a["drivetrain"]), (b["model"], b["trim"], b["drivetrain"]))
        self.assertEqual((a["production_revision"], b["production_revision"]), ("2027", "2027.5"))

    def test_paints_are_not_bound_to_models_and_aliases_stay_unresolved(self):
        c = load_candidates()
        for p in c["infiniti"]["paints"]:
            self.assertTrue(p["eligibility"].startswith("unscoped"))
        self.assertNotIn("model_codes", c["hyundai"]["paints"][0])
        ids = {x["id"] for x in c["hyundai"]["conflicts"]} | {x["id"] for x in c["infiniti"]["conflicts"]}
        self.assertTrue({"hyundai-black-aliases", "infiniti-e09-description", "infiniti-kby-name", "infiniti-qx60-pure"} <= ids)

    def test_no_entry_can_claim_more_than_research_standing(self):
        raw = read_json(REGISTRY)
        hy = lambda d: [o for o in d["oems"] if o["oem"] == "hyundai"][0]
        mutations = [lambda d: hy(d)["paints"][0].update(us_production_authorized=True),
                     lambda d: hy(d)["paints"][0].update(market_scope="us-production"),
                     lambda d: hy(d)["paints"][0].update(trim_eligibility="all"),
                     lambda d: hy(d)["paints"].append(dict(hy(d)["paints"][0])),
                     lambda d: hy(d)["model_codes"][0].update(status="independently-certified"),
                     lambda d: hy(d)["paints"][-1].update(roof_treatment=None)]
        for m in mutations:
            bad = copy.deepcopy(raw)
            m(bad)
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "bad.json"
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    load_candidates(path)

    def test_a_certified_or_eligible_registry_is_rejected(self):
        raw = read_json(REGISTRY)
        for key in ("certified", "production_eligible"):
            bad = copy.deepcopy(raw)
            bad[key] = True
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / "bad.json"
                path.write_text(json.dumps(bad))
                with self.assertRaises(ValueError):
                    load_candidates(path)


class HyundaiPaint(unittest.TestCase):
    def setUp(self):
        self.reg = load_candidates()["hyundai"]
        self.paint = {p["code"]: p for p in self.reg["paints"]}

    def test_all_48_owner_codes_are_research_only(self):
        self.assertEqual(len(self.paint), 48)
        for p in self.paint.values():
            self.assertIs(p["us_production_authorized"], False)
            self.assertEqual((p["status"], p["trim_eligibility"]), ("researched-candidate", "unestablished"))
        self.assertEqual({c for c, p in self.paint.items() if p["market_scope"] == "international-only"},
                         {"T9M", "Y2G", "Y2T", "XFB", "WFB", "NH5", "W3T"})

    def test_two_tone_combinations_stay_separate_from_body_colors(self):
        for code, body in (("SA0", "Lunar White"), ("PE0", "Ecotronic Gray"), ("RR0", "Mirage Green")):
            p = self.paint[code]
            self.assertEqual(p["paint_kind"], "two-tone-combination")
            self.assertEqual(p["roof_treatment"], {"body": body, "roof": "Black Roof", "roof_paint_code": None})
        self.assertEqual(self.paint["SAW"]["paint_kind"], "single-color")
        venue = [e for e in self.reg["model_codes"] if e["code"] in ("VNBAFD56W5A5", "VNCAFD56W5A5")]
        self.assertEqual(sorted((e["code"], e.get("roof")) for e in venue), [("VNBAFD56W5A5", None), ("VNCAFD56W5A5", "two-tone")])

    def test_multi_name_codes_have_no_universal_description_and_finishes_stay_distinct(self):
        for code in ("A2B", "SAW", "CBP", "T2G"):
            self.assertFalse(self.paint[code]["universal_description"], code)
        self.assertEqual(self.paint["NET"]["finish"], "matte")
        self.assertEqual(self.paint["PE2"]["finish"], "unspecified")
        self.assertEqual(self.paint["A2B"]["finish"], "stated-by-some:pearl")
        self.assertEqual(self.paint["K2P"]["finish"], "pearl")
        self.assertEqual(self.paint["KKP"]["finish"], "matte")

    def test_phantom_black_is_scoped_to_three_families(self):
        self.assertEqual(self.paint["S3B"]["model_family_candidates"], ["Santa Cruz", "Santa Fe", "Santa Fe Hybrid"])
        self.assertEqual(paint_eligibility({"hyundai": self.reg}, "hyundai", "Santa Fe Hybrid", "Limited", "S3B")["status"],
                         "research-candidate-for-family")
        self.assertEqual(paint_eligibility({"hyundai": self.reg}, "hyundai", "Tucson", "Limited", "S3B")["status"],
                         "not-listed-for-family")

    def test_eligibility_never_admits_generation(self):
        cases = {("IONIQ 5", "XRT", "W3T"): "international-only", ("IONIQ 5", "XRT", "XB9"): "unverified-code",
                 ("Kona", "SE", "ZZZ"): "unknown-code", ("Kona", "SE", "A2B"): "research-candidate-for-family"}
        for (fam, trim, code), status in cases.items():
            r = paint_eligibility({"hyundai": self.reg}, "hyundai", fam, trim, code)
            self.assertEqual((r["status"], r["eligible_for_generation"]), (status, False), code)


if __name__ == "__main__":
    unittest.main()

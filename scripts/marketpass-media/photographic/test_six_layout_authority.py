import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import six_layout_authority as S  # noqa: E402
import infiniti_regeneration_manifest as R  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]


def ledger(specs=None, reg=None, native=None):
    return S.build(specs or SPECS, reg or REG, native or NATIVE, CONTRACT)


def kinds(lg, layout=None):
    return {f["kind"] for f in lg["findings"] if layout is None or f.get("layout") == layout}


class SixLayoutLedgerTests(unittest.TestCase):
    def test_exactly_six_layouts_two_per_destination_all_held(self):
        lg = ledger()
        self.assertEqual([L["id"] for L in lg["layouts"]], ["MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"])
        self.assertEqual(sorted(L["destination"] for L in lg["layouts"]).count("customer-room"), 2)
        self.assertTrue(all(L["status"] == "held" for L in lg["layouts"]))
        self.assertFalse(lg["production_authority"])
        self.assertFalse(lg["generation_authorized"])

    def test_every_parameter_classified_and_nothing_certified(self):
        for L in ledger()["layouts"]:
            self.assertEqual(set(L["weakest_class_by_parameter"]), set(S.PARAMETERS))
            for c in L["compositions"].values():
                for p in c["parameters"].values():
                    self.assertIn(p["class"], S.CLASSES)
                    self.assertNotIn(p["class"], S.PRODUCTION)

    def test_vehicle_profiles_per_destination(self):
        by = {L["id"]: L for L in ledger()["layouts"]}
        for g in ("MP-G01", "MP-G02"):
            self.assertEqual(by[g]["vehicle_profiles"], {"signature-straight": ["centered", "right"]})
        for g in ("RI-G01", "RI-G02"):
            self.assertEqual(set(by[g]["vehicle_profiles"]), {"signature-straight", "sport-turned"})
            self.assertEqual({c["steering_profile"] for c in by[g]["compositions"].values()}, {"signature-straight", "sport-turned"})

    def test_illustrated_values_are_flagged_never_measurements(self):
        mp = ledger()["layouts"][0]["compositions"]["MP-01"]["parameters"]["vehicle_yaw_pitch_orientation"]
        self.assertEqual(mp["class"], "proposed-design")
        self.assertTrue(mp.get("matches_illustrated_value"))

    def test_current_defects_are_reported(self):
        lg = ledger()
        self.assertIn("customer-room-layouts-not-independent", kinds(lg))
        self.assertIn("incorrect-native-dimensions", kinds(lg, "CR-G01"))
        self.assertNotIn("not-infiniti-geometry", kinds(lg, "RI-G01"))
        self.assertIn("inventory-geometry-not-from-reviewed-framework", kinds(lg, "RI-G01"))
        self.assertIn("historical-artwork-as-measurement-reference", kinds(lg))
        shared = [f for f in lg["findings"] if f["kind"] == "geometry-shared-with-other-layout" and f["layout"] == "MP-G01"]
        self.assertTrue(shared and shared[0]["owner_direction"])
        self.assertFalse([f for f in lg["findings"] if f["kind"] == "geometry-shared-with-other-layout" and f["layout"].startswith("RI")])

    def test_forged_certification_without_digest_or_reviewer_stays_held(self):
        specs = copy.deepcopy(SPECS)
        for s in specs.values():
            s["evidence"]["5_verified_physical_measurement"] = {"claimed": True}
            s["evidence"]["6_independently_approved_photographic_composition"] = {"evidence_sha256": "x" * 64}
        lg = ledger(specs)
        self.assertTrue(all(L["status"] == "held" for L in lg["layouts"]))
        for L in lg["layouts"]:
            for c in L["compositions"].values():
                self.assertFalse({p["class"] for p in c["parameters"].values()} & S.PRODUCTION)

    def test_recorded_certification_raises_class_but_missing_parameters_still_hold(self):
        specs = copy.deepcopy(SPECS)
        specs["MP-03"]["evidence"]["6_independently_approved_photographic_composition"] = {"evidence_sha256": "a" * 64, "reviewed_by": "independent", "reviewed_by_id": "00000000-0000-4000-8000-0000000000a1"}
        lg = S.build(specs, REG, NATIVE, CONTRACT, {"accounts": ["00000000-0000-4000-8000-0000000000a1"]})
        p = next(L for L in lg["layouts"] if L["id"] == "MP-G02")["compositions"]["MP-03"]["parameters"]
        self.assertEqual(p["camera_height_position"]["class"], "independently-certified")
        unregistered = next(L for L in ledger(specs)["layouts"] if L["id"] == "MP-G02")["compositions"]["MP-03"]["parameters"]
        self.assertEqual(unregistered["camera_height_position"]["class"], "proposed-design")
        self.assertEqual(p["shadows_reflections"]["class"], "missing")
        self.assertEqual(next(L for L in lg["layouts"] if L["id"] == "MP-G02")["status"], "held")

    def _mut(self, cid, fn):
        specs = copy.deepcopy(SPECS)
        fn(specs[cid])
        return ledger(specs)

    def test_wrong_background_family(self):
        lg = self._mut("MP-01", lambda s: s.__setitem__("lighting_profile", "daylight"))
        self.assertIn("wrong-background-family", kinds(lg, "MP-G01"))

    def test_cross_destination_substitution(self):
        lg = self._mut("CR-01", lambda s: s.__setitem__("destination", "marketpass"))
        self.assertIn("cross-destination-specification", kinds(lg, "CR-G01"))

    def test_incorrect_camera_authority_customer_room_inherits_marketpass(self):
        lg = self._mut("CR-02", lambda s: s.__setitem__("camera_profile_id", "mp-locked-straight"))
        self.assertIn("inherited-marketpass-geometry", kinds(lg, "CR-G02"))

    def test_incorrect_wheel_steering_both_directions(self):
        lg = self._mut("RI-02", lambda s: s["evidence"]["3_proposed_design_specification"].__setitem__("steering_candidate_deg", 0))
        self.assertIn("incorrect-wheel-steering", kinds(lg, "RI-G01"))
        lg = self._mut("MP-01", lambda s: s["evidence"]["3_proposed_design_specification"].__setitem__("steering_candidate_deg", 15))
        self.assertIn("incorrect-wheel-steering", kinds(lg, "MP-G01"))

    def test_incorrect_native_dimensions(self):
        lg = self._mut("MP-04", lambda s: s.__setitem__("canvas", [1920, 1200]))
        self.assertIn("incorrect-native-dimensions", kinds(lg, "MP-G02"))
        lg = self._mut("RI-03", lambda s: s.__setitem__("native_screen_profile", "mp-ref02-desktop"))
        self.assertEqual(next(L for L in lg["layouts"] if L["id"] == "RI-G02")["compositions"]["RI-03"]["parameters"]["native_canvas_safe_areas"]["class"],
                         "missing")

    def test_unauthorized_placement(self):
        self.assertIn("unauthorized-placement", kinds(self._mut("MP-02", lambda s: s.__setitem__("vehicle_placement", "left")), "MP-G01"))
        self.assertIn("unauthorized-placement", kinds(self._mut("RI-01", lambda s: s.__setitem__("vehicle_placement", "right")), "RI-G01"))

    def test_missing_specification(self):
        specs = copy.deepcopy(SPECS)
        del specs["CR-02"]
        self.assertIn("missing-specification", kinds(ledger(specs), "CR-G02"))

    def test_deterministic_digest(self):
        self.assertEqual(ledger()["ledger_sha256"], ledger()["ledger_sha256"])


class RegenerationRequirementTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = R.load()

    def build(self, **over):
        bg, intakes, lg, price, demand, scope = copy.deepcopy(self.inputs)
        return R.build(over.get("bg", bg), over.get("intakes", intakes), over.get("ledger", lg), price, over.get("demand", demand), scope)

    def test_nothing_verified_nothing_counted_as_completed(self):
        m = self.build()
        self.assertEqual(m["completed_coverage"]["count"], 0)
        self.assertEqual(m["verified_configurations"], [])
        self.assertEqual(m["estimate_for_verified"]["vehicle_masters"], 0)
        self.assertFalse(m["generation_authorized"] or m["paid_dispatch"] or m["historical_artwork_eligible"])

    def test_pending_intake_with_holds_is_not_a_configuration(self):
        m = self.build()
        self.assertEqual([p["vin"] for p in m["pending_configurations"]], ["5N1AL1F83VC332112"])
        self.assertIn("per-vin-registration", {x["kind"] for x in m["missing_evidence"]})

    def test_registration_flag_with_open_holds_still_does_not_count(self):
        intakes = copy.deepcopy(self.inputs[1])
        intakes[0]["status"]["configuration_registered"] = True
        self.assertEqual(self.build(intakes=intakes)["verified_configurations"], [])

    def test_registered_configuration_adds_three_masters_and_layers(self):
        intakes = copy.deepcopy(self.inputs[1])
        intakes[0]["status"] = {"configuration_registered": True, "holds": []}
        m = self.build(intakes=intakes)
        self.assertEqual(len(m["verified_configurations"]), 1)
        self.assertEqual(m["estimate_for_verified"]["vehicle_masters"], 3)
        self.assertEqual(len(m["per_verified_configuration"]["transparent_layers"]), 3)
        self.assertEqual(m["per_verified_configuration"]["compositions"], {"marketpass": 4, "inventory": 4})

    def test_customer_room_held_out_of_counts_and_cost(self):
        m = self.build()
        self.assertNotIn("customer-room-independent", m["per_verified_configuration"]["vehicle_masters"])
        self.assertEqual(m["estimate_for_verified"]["background_masters"],
                         sum(1 for b in m["background_masters"] if b["destination"] != "customer-room"))
        self.assertTrue(all("customer-room-design-pending" in b["held"] for b in m["background_masters"] if b["destination"] == "customer-room"))

    def test_calculator_breakdown_from_evidence(self):
        c = self.build()["calculator"]
        self.assertEqual(c["primary_background_masters"]["count"], 6)
        self.assertEqual(sorted(L["layout"] for L in c["primary_background_masters"]["layouts"]), sorted(R.FAMILY_OF))
        self.assertEqual(c["primary_background_masters"]["native_background_compositions"], 22)
        self.assertEqual([r["model"] + " " + r["production_revision"] for r in c["scope"]["by_production_revision"]],
                         ["QX60 2027", "QX65 2027", "QX80 2027", "QX80 2027.5"])
        for r in c["scope"]["by_production_revision"]:
            self.assertEqual(r["verified"]["configurations"], 0)
            self.assertFalse(r["verified"]["catalog_pinned"])
            self.assertEqual((r["verified"]["trims"], r["verified"]["paints"], r["verified"]["wheels"], r["verified"]["exterior_packages"]), (0, 0, 0, 0))
            self.assertIsNone(r["combinations"]["count"])
            self.assertTrue(r["missing_evidence"])
        self.assertEqual(c["scope"]["totals"]["verified_configurations"], 0)
        self.assertGreater(c["scope"]["totals"]["unverifiable_model_code_candidates"], 0)
        cr = [m for m in R.VEHICLE_MASTERS if m["destination"] == "customer-room"]
        self.assertEqual(sorted(m["camera"] for m in cr), ["cr-g01-dusk", "cr-g02-daylight"])
        self.assertTrue(all(m.get("held") for m in cr))
        self.assertEqual(c["seasonal_and_placement_variations"]["approved"], 0)
        cost = c["generation_attempts_and_projected_cost"]
        self.assertEqual(cost["verified_catalog_today"]["configurations"], 0)
        self.assertEqual(cost["verified_catalog_today"]["cents"], cost["backgrounds"]["cents"])
        self.assertEqual(cost["backgrounds"]["attempts"], {"min": 22, "max": 22 * R.MAX_ATTEMPTS})
        self.assertIn("not authorized spend", cost["standing"])
        self.assertEqual(cost["price"]["evidence"]["status"], "web-retrieved, owner confirmation required")
        self.assertEqual(cost["price"]["basis"], "estimate-unconfirmed")
        self.assertIn("not dispatch authorization", c["pilot_ceiling"]["standing"])
        self.assertEqual(c["retry_assumptions"]["max_attempts_per_item"], R.MAX_ATTEMPTS)
        self.assertFalse(c["generation_authorized"] or c["paid_dispatch"])
        h = c["historical_assets"]
        self.assertEqual((h["records"], h["bytes_available"], h["bytes_never_received"]), (716, 506, 210))
        self.assertTrue(h["fail_closed"])
        self.assertFalse(h["eligible_as_input_or_coverage"])
        ev = json.loads(R.PRICE_EVIDENCE.read_text())
        self.assertFalse(ev["authorizes_spend"])
        self.assertTrue(all(r["url"].startswith("https://developers.openai.com/") and r["retrieved"] for r in ev["retrievals"]))

    def test_calculator_counts_a_registered_configuration_and_fails_closed_on_historical_split(self):
        intakes = copy.deepcopy(self.inputs[1])
        intakes[0]["status"] = {"configuration_registered": True, "holds": []}
        c = self.build(intakes=intakes)["calculator"]
        cost = c["generation_attempts_and_projected_cost"]
        self.assertEqual(cost["verified_catalog_today"]["configurations"], 1)
        self.assertEqual(cost["verified_catalog_today"]["cents"]["min"], cost["backgrounds"]["cents"]["min"] + cost["per_verified_configuration"]["cents"]["min"])
        self.assertEqual(cost["per_verified_configuration"]["attempts"]["min"], c["per_verified_configuration"]["vehicle_masters"]["min"])
        pin = json.loads((R.HERE / "artwork-repository-pin.json").read_text())
        price = self.inputs[3]
        ok = R.calculator([], [], {}, [], [], [], price, pin, 716, 716, [])["historical_assets"]
        self.assertFalse(ok["fail_closed"])
        bad = R.calculator([], [], {}, [], [], [], price, dict(pin, held_bytes_not_received=209), 716, 716, [])["historical_assets"]
        self.assertTrue(bad["fail_closed"])
        partial = R.calculator([], [], {}, [], [], [], price, pin, 715, 716, [])["historical_assets"]
        self.assertTrue(partial["fail_closed"])
        scope = [dict(m, catalog_sha256="a" * 64) if m["model"] == "QX65" else m for m in self.inputs[5]]
        rows = {r["model"] + r["production_revision"]: r for r in R.calculator([], [], {}, [], [], scope, price, pin, 0, 716, [])["scope"]["by_production_revision"]}
        self.assertTrue(rows["QX652027"]["verified"]["catalog_pinned"])
        self.assertIsNone(rows["QX652027"]["verified"]["trims"], "a pinned catalog's counts come from the catalog, never from candidates")

    def test_demand_ceiling_is_labelled_and_exceeds_pilot(self):
        m = self.build()
        self.assertIn("never configurations", m["demand_ceiling"]["basis"])
        self.assertTrue(m["demand_ceiling"]["exceeds_pilot_ceiling"])

    def test_false_coverage_from_forged_ledger_does_not_drop_missing_evidence(self):
        lg = copy.deepcopy(self.inputs[2])
        for L in lg["layouts"]:
            L["status"] = "certified"
        m = self.build(ledger=lg)
        self.assertIn("oem-order-guide-or-dealer-data-feed", {x["kind"] for x in m["missing_evidence"]})
        self.assertEqual(m["completed_coverage"]["count"], 0)

    def test_every_infiniti_scope_model_needs_its_catalog(self):
        models = sorted((x["model"], x["production_revision"]) for x in self.build()["missing_evidence"] if x["kind"] == "oem-order-guide-or-dealer-data-feed")
        self.assertEqual(models, [("2027 QX60", "2027"), ("2027 QX65", "2027"), ("2027 QX80", "2027"), ("2027 QX80", "2027.5")])


if __name__ == "__main__":
    unittest.main()

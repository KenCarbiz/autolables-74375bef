"""Synthetic registry regressions; no real OEM artwork certified."""
import copy
import unittest
from retail_master_registry import (
    SCHEMA, REVISION, SURFACE, PROGRAMS, TARGET, FALLBACK,
    resolve_candidate, verify_candidate, review_digest, validate_registry,
)
from retail_locked_compositor import REVISION as LOCKED_REVISION
from test_retail_locked_compositor import setup

TODAY = "2026-12-10"
EXPIRY = "2027-12-31"


def fixture(oem="hyundai"):
    core, pin, inputs, digests, locked_review = setup(oem)
    identity = {**core, "body_style": "fixture-suv",
                "powertrain_code": "fixture-engine", "appearance_package_code": "fixture-base",
                "wheel_code": "fixture-wheel", "oem_configuration_code": "fixture-config",
                "production_revision": "fixture-revision"}
    lighting = "a" * 64
    review = {"registry_revision": REVISION, "scene_id": "scene-1",
              "identity": dict(identity), "lighting_reference_sha256": lighting,
              "locked_review": locked_review}
    plate = {"id": "plate-1", "surface": SURFACE, "oem": oem,
             "architecture_program": PROGRAMS[oem],
             "scope": {"kind": "rooftop", "rooftop_id": "dealer-1"},
             "climate_profile": "northeast", "revision": LOCKED_REVISION,
             "width": TARGET[0], "height": TARGET[1],
             "plate_sha256": pin["plate_sha256"], "pavement_start_y": pin["pavement_start_y"],
             "lighting_reference_sha256": lighting, "dimension_evidence_sha256": "b"*64,
             "rights_evidence_sha256": "c"*64, "review_evidence_sha256": "d"*64,
             "state": "reviewed-candidate", "valid_through": EXPIRY}
    scene = {"id": "scene-1", "surface": SURFACE, "plate_id": plate["id"],
             "identity": dict(identity), "plate_sha256": plate["plate_sha256"],
             "lighting_reference_sha256": lighting, "asset_digests": dict(digests),
             "source_rights_evidence_sha256": "e"*64,
             "review_evidence_sha256": review_digest(review),
             "state": "reviewed-candidate", "valid_through": EXPIRY}
    registry = {"schema": SCHEMA, "revision": REVISION, "plates": [plate], "scenes": [scene]}
    request = {"rooftop_id": "dealer-1", "inventory_stay_id": "stay-1", "condition": "new",
               "identity_verified": True, "surface": SURFACE, "selected_plate_id": plate["id"],
               "climate_profile": "northeast", "identity": dict(identity)}
    return registry, request, inputs, review


class RegistryTests(unittest.TestCase):
    def assert_hold(self, result, reason=None):
        self.assertFalse(result["match"])
        self.assertEqual(result["fallback"], FALLBACK)
        self.assertFalse(result["approved"])
        self.assertFalse(result["production_eligible"])
        self.assertFalse(result["delivery_authorized"])
        if reason is not None:
            self.assertEqual(result["reason"], reason)

    def test_all_oems_exact_scene_and_locked_bytes(self):
        for oem in PROGRAMS:
            with self.subTest(oem=oem):
                registry, req, inputs, review = fixture(oem)
                result = verify_candidate(registry, req, TODAY, inputs, review)
                self.assertTrue(result["match"])
                self.assertTrue(result["review_evidence_digest_matched"])
                self.assertTrue(result["technical_report"]["deterministic_composite_verified"])
                self.assertEqual(result["technical_report"]["review_holds"], [])
                self.assertFalse(result["delivery_authorized"])

    def test_each_identity_dimension_must_match(self):
        registry, req, _, _ = fixture()
        for key, value in (("model_year", 2026), ("model", "other-model"),
                ("trim", "other-trim"), ("drivetrain", "other-drivetrain"),
                ("paint_code", "other-paint"), ("roof_paint_code", "black-roof"),
                ("body_style", "other-body"), ("powertrain_code", "hybrid"),
                ("appearance_package_code", "sport-package"),
                ("wheel_code", "other-wheel"), ("oem_configuration_code", "other-config")):
            changed = copy.deepcopy(req)
            changed["identity"][key] = value
            with self.subTest(key=key):
                self.assert_hold(resolve_candidate(registry, changed, TODAY), "no-current-exact-scene")

    def test_wrong_oem_and_facade(self):
        registry, req, _, _ = fixture()
        req["identity"]["oem"] = "nissan"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "master-oem-or-climate-mismatch")
        registry["plates"][0]["architecture_program"] = "legacy-blue"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")

    def test_missing_or_unknown_identity(self):
        registry, req, _, _ = fixture()
        for value in (None, "", "unknown", "tbd", " n/a "):
            changed = copy.deepcopy(req)
            changed["identity"]["wheel_code"] = value
            self.assert_hold(resolve_candidate(registry, changed, TODAY), "vehicle-identity-incomplete")
        del req["identity"]["roof_paint_code"]
        self.assert_hold(resolve_candidate(registry, req, TODAY), "vehicle-identity-incomplete")

    def test_rooftop_scope_and_shared_illustrative(self):
        registry, req, _, _ = fixture()
        req["rooftop_id"] = "another-dealer"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "wrong-rooftop-master")
        registry["plates"][0]["scope"] = {"kind": "shared-illustrative", "rooftop_id": None}
        result = resolve_candidate(registry, req, TODAY)
        self.assertTrue(result["match"])
        self.assertTrue(result["illustrative"])
        self.assertFalse(result["delivery_authorized"])

    def test_infiniti_refreshed_and_existing_facility_programs(self):
        registry, req, _, _ = fixture("infiniti")
        plate = registry["plates"][0]
        self.assertTrue(resolve_candidate(registry, req, TODAY)["match"])
        plate["scope"] = {"kind": "shared-illustrative", "rooftop_id": None}
        self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")
        plate["architecture_program"] = "INFINITI-global-retail-2023"
        result = resolve_candidate(registry, req, TODAY)
        self.assertTrue(result["match"])
        self.assertTrue(result["illustrative"])
        self.assertFalse(result["delivery_authorized"])
        plate["architecture_program"] = "GDSI-2.0-bronze-shaped-sky"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")

    def test_refreshed_infiniti_program_not_reused_by_other_oems(self):
        for oem in ("hyundai", "nissan", "volkswagen"):
            registry, req, _, _ = fixture(oem)
            registry["plates"][0]["architecture_program"] = "INFINITI-global-retail-2023"
            self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")

    def test_climate_and_surface(self):
        registry, req, _, _ = fixture()
        req["climate_profile"] = "florida"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "master-oem-or-climate-mismatch")
        req["surface"] = "marketpass"
        self.assert_hold(resolve_candidate(registry, req, TODAY), "not-authoritative-new-retail-inventory")

    def test_used_cpo_and_unverified_inventory(self):
        registry, req, _, _ = fixture()
        for condition in ("used", "cpo", "unknown"):
            self.assert_hold(resolve_candidate(registry, {**req, "condition": condition}, TODAY))
        self.assert_hold(resolve_candidate(registry, {**req, "identity_verified": False}, TODAY))
        self.assert_hold(resolve_candidate(registry, {**req, "inventory_stay_id": ""}, TODAY))

    def test_revocation_expiry_and_bad_date(self):
        registry, req, inputs, review = fixture()
        for role in ("plates", "scenes"):
            for change in ({"state": "revoked"}, {"valid_through": "2026-12-09"}):
                changed = copy.deepcopy(registry)
                changed[role][0].update(change)
                self.assert_hold(verify_candidate(changed, req, TODAY, inputs, review))
        self.assert_hold(resolve_candidate(registry, req, "2026-02-30"), "registry-or-date-invalid")

    def test_duplicate_exact_scene(self):
        registry, req, _, _ = fixture()
        registry["scenes"].append({**registry["scenes"][0], "id": "scene-2"})
        self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")
        registry["scenes"][1]["state"] = "revoked"
        self.assertTrue(resolve_candidate(registry, req, TODAY)["match"])

    def test_missing_dimensions_rights_or_lighting(self):
        registry, req, _, _ = fixture()
        for key in ("dimension_evidence_sha256", "rights_evidence_sha256",
                    "review_evidence_sha256", "lighting_reference_sha256"):
            changed = copy.deepcopy(registry)
            changed["plates"][0][key] = None
            self.assert_hold(resolve_candidate(changed, req, TODAY), "registry-or-date-invalid")
        registry["scenes"][0]["lighting_reference_sha256"] = "f"*64
        self.assert_hold(resolve_candidate(registry, req, TODAY), "registry-or-date-invalid")

    def test_review_bound_to_full_identity_and_lighting(self):
        registry, req, inputs, review = fixture()
        for key, value in (("scene_id", "other-scene"), ("lighting_reference_sha256", "f"*64),
                           ("registry_revision", "old-revision")):
            changed = copy.deepcopy(review)
            changed[key] = value
            self.assert_hold(verify_candidate(registry, req, TODAY, inputs, changed))
        changed = copy.deepcopy(review)
        changed["identity"]["wheel_code"] = "other-wheel"
        self.assert_hold(verify_candidate(registry, req, TODAY, inputs, changed))
        changed = copy.deepcopy(review)
        changed["locked_review"]["scene_review"]["checks"]["reflection-coherence"] = False
        self.assert_hold(verify_candidate(registry, req, TODAY, inputs, changed))

    def test_substituted_composite_and_missing_review(self):
        registry, req, inputs, review = fixture()
        altered = {**inputs, "composite": inputs["plate"]}
        self.assert_hold(verify_candidate(registry, req, TODAY, altered, review))
        result = verify_candidate(registry, req, TODAY, inputs)
        self.assertTrue(result["match"])
        self.assertFalse(result["review_evidence_digest_matched"])
        self.assertTrue(result["technical_report"]["review_holds"])
        self.assertFalse(result["delivery_authorized"])

    def test_empty_registry_cannot_claim_master(self):
        _, req, _, _ = fixture()
        empty = {"schema": SCHEMA, "revision": REVISION, "plates": [], "scenes": []}
        self.assertEqual(validate_registry(empty), ({}, {}))
        self.assert_hold(resolve_candidate(empty, req, TODAY), "no-selected-master")


if __name__ == "__main__":
    unittest.main(verbosity=2)

"""Synthetic import regressions. Every code is an obviously synthetic
placeholder (SYN-*); no manufacturer mapping is asserted."""
import copy
import json
import unittest
from datetime import date
from pathlib import Path

from import_oem_evidence import (
    OEMS, check_catalog, configuration_digest, import_bundles, primary_document, requirements,
)
from oem_configuration_evidence import canonical_digest, load_scope, resolve_identity
from test_oem_configuration_evidence import TODAY, bundle, catalog, scope_with, set_claim, vin

DAY = date.fromisoformat(TODAY)


class Catalog(unittest.TestCase):
    def test_valid_catalog_reports_exact_pin(self):
        cat = catalog()
        out = check_catalog(cat, DAY)
        self.assertEqual(out["catalog_sha256"], canonical_digest(cat))
        self.assertEqual(out["pin_call"][0], "mp_generation_pin_catalog")
        self.assertEqual(out["pin_call"][4], canonical_digest(cat))
        self.assertEqual(out["source_kind"], "oem-order-guide")

    def test_third_party_or_stale_or_unknown_oem_catalog_refused(self):
        for mutate in (lambda c: c["source"].update(kind="third-party-listing"),
                       lambda c: c["source"].update(valid_through="2026-01-01"),
                       lambda c: c.update(oem="toyota"),
                       lambda c: c.update(wmi=[]),
                       lambda c: c["trims"]["SYN-TRIM"].update(paint_codes=["unknown"])):
            cat = catalog(); mutate(cat)
            with self.assertRaises(ValueError):
                check_catalog(cat, DAY)

    def test_editing_a_catalog_changes_its_pin(self):
        a, b = catalog(), catalog()
        b["trims"]["SYN-TRIM"]["paint_codes"].append("SYN-P3")
        self.assertNotEqual(check_catalog(a, DAY)["catalog_sha256"], check_catalog(b, DAY)["catalog_sha256"])


class Bundles(unittest.TestCase):
    def setUp(self):
        self.cat = catalog(); self.scope = scope_with(self.cat)

    def test_verified_vehicle_becomes_one_registration_from_the_sticker(self):
        out = import_bundles([("a.json", bundle())], [self.cat], TODAY, self.scope)
        self.assertEqual(out["holds"], [])
        (row,) = out["registrations"]
        self.assertEqual(row["source_kind"], "oem-window-sticker")
        self.assertEqual(row["source_document_sha256"], "2" * 64)
        self.assertEqual(row["catalog_sha256"], canonical_digest(self.cat))
        self.assertEqual(row["register_call"][:3], ["mp_generation_register_configuration", row["configuration_sha256"], "infiniti"])
        self.assertFalse(out["approved"]); self.assertFalse(out["production_eligible"])

    def test_same_configuration_on_two_vins_registers_once(self):
        b2 = bundle(vin=vin("000002"))
        for s in b2["sources"]: s["vin"] = b2["vin"]
        out = import_bundles([("a.json", bundle()), ("b.json", b2)], [self.cat], TODAY, self.scope)
        self.assertEqual(len(out["registrations"]), 1)
        self.assertEqual(sorted(out["registrations"][0]["vins"]), sorted([bundle()["vin"], b2["vin"]]))

    def test_paint_or_visible_equipment_changes_the_configuration(self):
        base = resolve_identity(bundle(), TODAY, [self.cat], self.scope)
        painted = bundle(); set_claim(painted, "paint_code", "SYN-P2"); set_claim(painted, "paint_code", "SYN-P2", "dealer")
        other = resolve_identity(painted, TODAY, [self.cat], self.scope)
        self.assertTrue(other["verified"], other)
        self.assertNotEqual(configuration_digest(base), configuration_digest(other))
        bare = bundle(visible_equipment=[])
        self.assertNotEqual(configuration_digest(base), configuration_digest(resolve_identity(bare, TODAY, [self.cat], self.scope)))

    def test_every_unverified_vehicle_holds_with_its_reason(self):
        no_sticker = bundle()
        no_sticker["sources"] = [s for s in no_sticker["sources"] if s["kind"] != "oem-window-sticker"]
        no_sticker["claims"] = [c for c in no_sticker["claims"] if c["source"] != "sticker"]
        bad_code = bundle(); set_claim(bad_code, "wheel_code", "SYN-W99")
        out = import_bundles([("n.json", no_sticker), ("w.json", bad_code)], [self.cat], TODAY, self.scope)
        self.assertEqual(out["registrations"], [])
        self.assertEqual({h["reason"] for h in out["holds"]}, {"no-authoritative-source", "code-not-in-catalog"})

    def test_without_a_pinned_catalog_every_vehicle_holds(self):
        out = import_bundles([("a.json", bundle())], [self.cat], TODAY, load_scope())
        self.assertEqual(out["registrations"], [])
        self.assertEqual(out["holds"][0]["reason"], "model-catalog-missing")

    def test_excluded_document_or_configuration_digest_holds(self):
        out = import_bundles([("a.json", bundle())], [self.cat], TODAY, self.scope, excluded=frozenset({"2" * 64}))
        self.assertEqual(out["holds"][0]["reason"], "excluded-digest")
        cfg = import_bundles([("a.json", bundle())], [self.cat], TODAY, self.scope)["registrations"][0]["configuration_sha256"]
        out = import_bundles([("a.json", bundle())], [self.cat], TODAY, self.scope, excluded=frozenset({cfg}))
        self.assertEqual(out["holds"][0]["reason"], "excluded-digest")

    def test_build_record_is_used_when_no_sticker(self):
        b = bundle()
        for s in b["sources"]:
            if s["kind"] == "oem-window-sticker": s["kind"] = "oem-build-record"
        self.assertEqual(primary_document(b)["kind"], "oem-build-record")

    def test_configuration_digest_refuses_a_hold(self):
        with self.assertRaises(ValueError):
            configuration_digest({"verified": False})


class Required(unittest.TestCase):
    def test_every_program_oem_is_reported_and_nothing_is_pinned(self):
        out = requirements()
        self.assertEqual({r["oem"] for r in out}, set(OEMS))
        self.assertTrue(all(r["status"] == "awaiting-authoritative-catalog" for r in out))
        self.assertTrue(all(any("order guide" in n for n in r["needs"]) for r in out))
        self.assertTrue(all(any("window stickers" in n for n in r["needs"]) for r in out))

    def test_scope_carries_no_codes(self):
        raw = json.loads((Path(__file__).with_name("oem-configuration-scope-v1.json")).read_text())
        self.assertTrue(all(m["catalog_sha256"] is None for m in raw["models"]))
        self.assertEqual(set(raw["models"][0]), {"oem", "model_year", "model", "production_revision", "catalog_sha256", "status"})


if __name__ == "__main__":
    unittest.main()

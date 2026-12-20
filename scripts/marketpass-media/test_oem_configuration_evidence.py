"""Synthetic OEM configuration evidence regressions. Every code here is an
obviously synthetic placeholder (SYN-*); no manufacturer mapping is asserted."""
import copy
import json
import unittest
from pathlib import Path

from oem_configuration_evidence import (
    BUNDLE_SCHEMA, CATALOG_SCHEMA, canonical_digest, load_scope, resolve_identity,
    registry_request, vin_check_digit, vin_model_year,
)
from retail_master_registry import exact_identity, resolve_candidate, SURFACE
from test_retail_master_registry import fixture as registry_fixture

TODAY = "2026-12-13"


def vin(serial="000001", year="V", body="1ZZAAAB"):
    stem = body + "1" + "0" + year + "S" + serial  # position 9 placeholder
    return stem[:8] + vin_check_digit(stem) + stem[9:]


def catalog(model="QX60"):
    trim = {"drivetrains": ["SYN-AWD"], "paint_codes": ["SYN-P1", "SYN-P2"], "roof_paint_codes": [None, "SYN-R1"],
            "body_styles": ["SYN-SUV"], "powertrain_codes": ["SYN-E1"], "appearance_package_codes": ["SYN-BASE", "SYN-SPORT"],
            "wheel_codes": ["SYN-W20"], "oem_configuration_codes": ["SYN-C1"],
            "exterior_visible_equipment": ["SYN-ROOFRAIL"], "non_exterior_equipment": ["SYN-HEATSEAT"]}
    return {"schema": CATALOG_SCHEMA, "oem": "infiniti", "model_year": 2027, "model": model,
            "production_revision": "2027", "wmi": ["1ZZ"],
            "source": {"kind": "oem-order-guide", "document_sha256": "1" * 64, "reviewer": "synthetic-reviewer",
                       "reviewed_on": "2026-12-01", "valid_through": "2027-12-31"},
            "trims": {"SYN-TRIM": trim}}


def scope_with(*cats):
    scope = load_scope()
    for cat in cats:
        key = (cat["oem"], cat["model_year"], cat["model"], cat["production_revision"])
        scope[key] = {**scope[key], "catalog_sha256": canonical_digest(cat), "status": "reviewed-catalog"}
    return scope


def midyear(cat, code="SYN-C2"):
    """The 2027.5 revision of a catalog, with its own factory model code."""
    out = copy.deepcopy(cat)
    out["production_revision"] = "2027.5"
    out["trims"]["SYN-TRIM"]["oem_configuration_codes"] = [code]
    return out


def bundle(model="QX60", **override):
    v = vin()
    src = lambda i, kind: {"id": i, "kind": kind, "document_sha256": ("2" if i == "sticker" else "3") * 64, "vin": v,
                           "retrieved_on": "2026-12-10", "reviewer": "synthetic-reviewer", "valid_through": "2027-06-30"}
    identity = {"oem": "infiniti", "model_year": 2027, "model": model, "trim": "SYN-TRIM", "drivetrain": "SYN-AWD",
                "paint_code": "SYN-P1", "roof_paint_code": None, "body_style": "SYN-SUV", "powertrain_code": "SYN-E1",
                "appearance_package_code": "SYN-BASE", "wheel_code": "SYN-W20", "oem_configuration_code": "SYN-C1"}
    claims = [{"field": k, "value": val, "source": "sticker", "locator": "synthetic:" + k} for k, val in identity.items()]
    claims += [{"field": "model_year", "value": 2027, "source": "decode", "locator": "position-10"},
               {"field": "paint_code", "value": "SYN-P1", "source": "dealer", "locator": "dms"}]
    b = {"schema": BUNDLE_SCHEMA, "vin": v, "rooftop_id": "dealer-1", "inventory_stay_id": "stay-1", "condition": "new",
         "surface": SURFACE, "sources": [src("sticker", "oem-window-sticker"), src("decode", "vin-decode"), src("dealer", "dealer-entry")],
         "claims": claims, "visible_equipment": [{"code": "SYN-ROOFRAIL", "state": "confirmed", "source": "sticker"},
                                                 {"code": "SYN-HEATSEAT", "state": "unverified", "source": "dealer"}]}
    b.update(override)
    return b


def set_claim(b, field, value, source="sticker"):
    for c in b["claims"]:
        if c["field"] == field and c["source"] == source:
            c["value"] = value
    return b


class EvidenceTests(unittest.TestCase):
    def held(self, result, reason, detail=None):
        self.assertFalse(result["verified"], result)
        self.assertEqual(result["reason"], reason, result)
        self.assertIsNone(result["identity"])
        self.assertFalse(result["approved"])
        if detail is not None:
            self.assertEqual(result.get("detail"), detail)

    def test_vin_rules_are_the_standard_not_a_manufacturer_table(self):
        self.assertEqual(vin_check_digit("1HGCM82633A004352"), "3")
        self.assertEqual(vin_model_year("1HGCM82633A004352"), 2003)
        self.assertEqual(vin_model_year(vin()), 2027)
        self.assertEqual(vin_model_year(vin(year="T")), 2026)

    def test_shipped_scope_holds_every_2027_qx60_qx65_qx80_until_a_reviewed_catalog_is_pinned(self):
        scope = load_scope()
        self.assertEqual(sorted(k[2:] for k in scope if k[0] == "infiniti"),
                         [("QX60", "2027"), ("QX65", "2027"), ("QX80", "2027"), ("QX80", "2027.5")])
        for model in ("QX60", "QX65", "QX80"):
            self.assertIsNone(scope[("infiniti", 2027, model, "2027")]["catalog_sha256"])
            self.held(resolve_identity(bundle(model), TODAY, [catalog(model)]), "model-catalog-missing", model + " 2027")

    def test_authoritative_evidence_with_reviewed_catalog_resolves_exact_identity_for_each_model(self):
        for model in ("QX60", "QX65", "QX80"):
            with self.subTest(model=model):
                cats = [catalog(model)] + ([midyear(catalog(model))] if model == "QX80" else [])
                r = resolve_identity(bundle(model), TODAY, cats, scope_with(*cats))
                self.assertTrue(r["verified"], r)
                self.assertEqual(r["identity"]["production_revision"], "2027")
                self.assertEqual(r["identity"]["model"], model)
                self.assertIsNone(r["identity"]["roof_paint_code"])
                self.assertEqual(r["visible_equipment"], ["SYN-ROOFRAIL"])
                self.assertEqual(r["unverified_non_exterior_equipment"], ["SYN-HEATSEAT"])
                self.assertEqual(r["provenance"]["paint_code"], ["sticker"])
                self.assertEqual(r["provenance"]["model_year"], ["decode", "sticker"])
                self.assertFalse(r["approved"])

    def test_verified_identity_drives_the_exact_registry_match_and_one_code_change_holds(self):
        cat = catalog()
        r = resolve_identity(bundle(), TODAY, [cat], scope_with(cat))
        registry, req, _, _ = registry_fixture("infiniti")
        registry["scenes"][0]["identity"] = dict(r["identity"])
        request = registry_request(bundle(), r, req["selected_plate_id"], req["climate_profile"])
        self.assertTrue(resolve_candidate(registry, request, TODAY)["match"])
        other = resolve_identity(set_claim(bundle(), "paint_code", "SYN-P2"), TODAY, [cat], scope_with(cat))
        self.held(other, "conflicting-evidence", "paint_code")  # dealer entry still says SYN-P1
        b = set_claim(set_claim(bundle(), "paint_code", "SYN-P2"), "paint_code", "SYN-P2", "dealer")
        r2 = resolve_identity(b, TODAY, [cat], scope_with(cat))
        self.assertTrue(r2["verified"])
        self.assertFalse(resolve_candidate(registry, registry_request(b, r2, req["selected_plate_id"], req["climate_profile"]), TODAY)["match"])
        with self.assertRaises(ValueError):
            registry_request(b, other, "plate-1", "northeast")

    def test_missing_unresolved_or_non_authoritative_evidence_fails_closed(self):
        cat = catalog()
        sc = scope_with(cat)
        for field in ("paint_code", "roof_paint_code", "wheel_code", "trim", "appearance_package_code"):
            b = bundle()
            b["claims"] = [c for c in b["claims"] if not (c["field"] == field and c["source"] == "sticker")]
            # For paint_code a dealer entry remains, and it cannot establish the value.
            self.held(resolve_identity(b, TODAY, [cat], sc), "unsupported-field", field)
        for bad in ("Unknown", "TBD", "", " SYN-P1"):
            self.held(resolve_identity(set_claim(set_claim(bundle(), "paint_code", bad), "paint_code", bad, "dealer"), TODAY, [cat], sc),
                      "field-unresolved", "paint_code")
        b = bundle()
        b["sources"][0]["kind"] = "photo-review"
        self.held(resolve_identity(b, TODAY, [cat], sc), "no-authoritative-source")

    def test_unverified_visible_equipment_and_unknown_visibility_fail_closed(self):
        cat = catalog()
        sc = scope_with(cat)
        b = bundle()
        b["visible_equipment"][0]["state"] = "unverified"
        self.held(resolve_identity(b, TODAY, [cat], sc), "unverified-visible-equipment", "SYN-ROOFRAIL")
        b = bundle()
        b["visible_equipment"][0]["source"] = "dealer"
        self.held(resolve_identity(b, TODAY, [cat], sc), "unverified-visible-equipment", "SYN-ROOFRAIL")
        b = bundle()
        b["visible_equipment"].append({"code": "SYN-MYSTERY", "state": "confirmed", "source": "sticker"})
        self.held(resolve_identity(b, TODAY, [cat], sc), "equipment-visibility-unknown", "SYN-MYSTERY")

    def test_codes_outside_the_reviewed_catalog_or_a_tampered_or_stale_catalog_hold(self):
        cat = catalog()
        sc = scope_with(cat)
        for field, value in (("wheel_code", "SYN-W22"), ("roof_paint_code", "SYN-R9"), ("drivetrain", "SYN-FWD")):
            b = set_claim(bundle(), field, value)
            self.held(resolve_identity(b, TODAY, [cat], sc), "code-not-in-catalog", field)
        self.held(resolve_identity(set_claim(bundle(), "trim", "SYN-OTHER"), TODAY, [cat], sc), "trim-not-in-catalog")
        tampered = copy.deepcopy(cat)
        tampered["trims"]["SYN-TRIM"]["wheel_codes"].append("SYN-W22")
        self.held(resolve_identity(bundle(), TODAY, [tampered], sc), "model-catalog-missing", "QX60 2027")
        stale = copy.deepcopy(cat)
        stale["source"]["valid_through"] = "2026-12-01"
        self.held(resolve_identity(bundle(), TODAY, [stale], scope_with(stale)), "model-catalog-invalid")
        unofficial = copy.deepcopy(cat)
        unofficial["source"]["kind"] = "forum-post"
        self.held(resolve_identity(bundle(), TODAY, [unofficial], scope_with(unofficial)), "model-catalog-invalid")

    def test_vin_year_source_scope_and_staleness_are_enforced(self):
        cat = catalog()
        sc = scope_with(cat)
        b = bundle()
        b["vin"] = b["vin"][:8] + ("0" if b["vin"][8] != "0" else "1") + b["vin"][9:]
        self.held(resolve_identity(b, TODAY, [cat], sc), "vin-invalid")
        b = bundle()
        newvin = vin(year="T")
        b["vin"] = newvin
        for s in b["sources"]:
            s["vin"] = newvin
        self.held(resolve_identity(b, TODAY, [cat], sc), "vin-year-mismatch")
        b = bundle()
        b["sources"][0]["vin"] = vin(serial="000002")
        self.held(resolve_identity(b, TODAY, [cat], sc), "source-for-another-vin", "sticker")
        b = bundle()
        b["sources"][0]["valid_through"] = "2026-12-12"
        self.held(resolve_identity(b, TODAY, [cat], sc), "source-stale", "sticker")
        b = bundle()
        b["sources"][0]["retrieved_on"] = "2026-12-14"
        self.held(resolve_identity(b, TODAY, [cat], sc), "source-stale", "sticker")
        self.held(resolve_identity(bundle(condition="used"), TODAY, [cat], sc), "not-new-retail-inventory")
        self.held(resolve_identity(set_claim(bundle(), "model", "QX50"), TODAY, [cat], sc), "model-out-of-scope")
        b = bundle()
        b["claims"].append({"field": "oem", "value": "nissan", "source": "decode", "locator": "wmi"})
        self.held(resolve_identity(b, TODAY, [cat], sc), "conflicting-evidence", "oem")

    def test_evidence_digest_changes_with_any_claim(self):
        cat = catalog()
        sc = scope_with(cat)
        a = resolve_identity(bundle(), TODAY, [cat], sc)
        b = bundle()
        b["claims"][0]["locator"] = "synthetic:other"
        self.assertNotEqual(a["evidence_sha256"], resolve_identity(b, TODAY, [cat], sc)["evidence_sha256"])
        self.assertEqual(json.loads(json.dumps(a))["catalog_sha256"], canonical_digest(cat))



class ProductionRevisionTests(unittest.TestCase):
    held = EvidenceTests.held

    def test_qx80_holds_while_the_midyear_revision_catalog_is_missing(self):
        cat = catalog("QX80")
        self.held(resolve_identity(bundle("QX80"), TODAY, [cat], scope_with(cat)), "model-catalog-missing", "QX80 2027.5")

    def test_the_factory_model_code_selects_the_midyear_revision(self):
        a, b = catalog("QX80"), midyear(catalog("QX80"))
        r = resolve_identity(set_claim(bundle("QX80"), "oem_configuration_code", "SYN-C2"), TODAY, [a, b], scope_with(a, b))
        self.assertTrue(r["verified"], r)
        self.assertEqual(r["identity"]["production_revision"], "2027.5")
        self.assertEqual(r["catalog_sha256"], canonical_digest(b))
        r0 = resolve_identity(bundle("QX80"), TODAY, [a, b], scope_with(a, b))
        self.assertNotEqual(exact_identity(r["identity"]), exact_identity(r0["identity"]))

    def test_a_shared_model_code_across_revisions_needs_the_sticker_to_state_the_revision(self):
        a, b = catalog("QX65"), midyear(catalog("QX65"), code="SYN-C1")
        sc = scope_with(a)
        sc[("infiniti", 2027, "QX65", "2027.5")] = {**sc[("infiniti", 2027, "QX65", "2027")], "production_revision": "2027.5",
                                                    "catalog_sha256": canonical_digest(b)}
        self.held(resolve_identity(bundle("QX65"), TODAY, [a, b], sc), "production-revision-ambiguous")
        stated = bundle("QX65")
        stated["claims"].append({"field": "production_revision", "value": "2027.5", "source": "sticker", "locator": "MID-YEAR CHANGE"})
        r = resolve_identity(stated, TODAY, [a, b], sc)
        self.assertTrue(r["verified"], r)
        self.assertEqual((r["identity"]["production_revision"], r["provenance"]["production_revision"]), ("2027.5", ["sticker"]))
        dealer = bundle("QX65")
        dealer["claims"].append({"field": "production_revision", "value": "2027.5", "source": "dealer", "locator": "dms"})
        self.held(resolve_identity(dealer, TODAY, [a, b], sc), "unsupported-field", "production_revision")
        both = copy.deepcopy(stated)
        both["claims"].append({"field": "production_revision", "value": "2027", "source": "decode", "locator": "x"})
        self.held(resolve_identity(both, TODAY, [a, b], sc), "conflicting-evidence", "production_revision")

    def test_a_stated_revision_outside_scope_or_a_mislabelled_catalog_holds(self):
        cat = catalog("QX60")
        b = bundle("QX60")
        b["claims"].append({"field": "production_revision", "value": "2027.5", "source": "sticker", "locator": "x"})
        self.held(resolve_identity(b, TODAY, [cat], scope_with(cat)), "production-revision-out-of-scope", "2027.5")
        wrong = dict(cat, production_revision="2027.5")
        sc = scope_with(cat)
        sc[("infiniti", 2027, "QX60", "2027")]["catalog_sha256"] = canonical_digest(wrong)
        self.held(resolve_identity(bundle("QX60"), TODAY, [wrong], sc), "model-catalog-invalid")

    def test_a_code_in_no_revision_holds(self):
        a, b = catalog("QX80"), midyear(catalog("QX80"))
        self.held(resolve_identity(set_claim(bundle("QX80"), "oem_configuration_code", "SYN-C9"), TODAY, [a, b], scope_with(a, b)),
                  "code-not-in-catalog", "oem_configuration_code")

    def test_scope_rejects_duplicate_or_missing_revisions(self):
        raw = json.loads(Path(__file__).with_name("oem-configuration-scope-v1.json").read_text())
        self.assertEqual(sorted(m["production_revision"] for m in raw["models"] if m["model"] == "QX80"), ["2027", "2027.5"])
        for bad in (raw["models"] + [raw["models"][0]], [{k: v for k, v in raw["models"][0].items() if k != "production_revision"}]):
            path = "/tmp/_scope_bad.json"
            json.dump(dict(raw, models=bad), open(path, "w"))
            with self.assertRaises(ValueError):
                load_scope(path)


class ManufacturerScopeTests(unittest.TestCase):
    def test_all_four_oems_are_in_scope_and_every_model_holds_without_a_catalog(self):
        scope = load_scope()
        self.assertEqual({k[0] for k in scope}, {"infiniti", "nissan", "hyundai", "volkswagen"})
        for key, entry in scope.items():
            self.assertIsNone(entry["catalog_sha256"], key)
            self.assertEqual(entry["status"], "awaiting-authoritative-catalog", key)

    def test_vin_from_a_maker_outside_the_catalog_holds_even_with_matching_codes(self):
        cat = catalog("QX60")
        other = dict(cat, wmi=["5ZZ"])
        r = resolve_identity(bundle("QX60"), TODAY, [other], scope_with(other))
        self.assertFalse(r["verified"])
        self.assertEqual((r["reason"], r.get("detail")), ("vin-manufacturer-not-in-catalog", "1ZZ"))
        self.assertTrue(resolve_identity(bundle("QX60"), TODAY, [cat], scope_with(cat))["verified"])

    def test_catalog_without_valid_manufacturer_identifiers_is_invalid(self):
        for bad in ([], ["1Z"], ["1ZO"], ["1ZZ", "1ZZ"], None):
            with self.subTest(wmi=bad):
                cat = dict(catalog("QX60"), wmi=bad)
                self.assertEqual(resolve_identity(bundle("QX60"), TODAY, [cat], scope_with(cat))["reason"], "model-catalog-invalid")
        cat = catalog("QX60")
        del cat["wmi"]
        self.assertEqual(resolve_identity(bundle("QX60"), TODAY, [cat], scope_with(cat))["reason"], "model-catalog-invalid")

    def test_other_oem_models_resolve_only_with_their_own_reviewed_catalog(self):
        for oem, year, model in (("nissan", 2026, "Rogue"), ("hyundai", 2026, "Tucson"), ("volkswagen", 2026, "Tiguan")):
            with self.subTest(oem=oem):
                cat = dict(catalog(model), oem=oem, model_year=year, production_revision=str(year))
                b = bundle(model, vin=vin(year="T"))
                for c in b["claims"]:
                    if c["field"] == "oem":
                        c["value"] = oem
                    if c["field"] == "model_year":
                        c["value"] = year
                for src in b["sources"]:
                    src["vin"] = b["vin"]
                r = resolve_identity(b, TODAY, [cat])
                self.assertEqual((r["reason"], r.get("detail")), ("model-catalog-missing", model + " " + str(year)))
                r = resolve_identity(b, TODAY, [cat], scope_with(cat))
                self.assertTrue(r["verified"], r)
                self.assertEqual(r["identity"]["oem"], oem)
                wrong = dict(cat, oem="infiniti")
                self.assertFalse(resolve_identity(b, TODAY, [wrong], scope_with(cat))["verified"])

if __name__ == "__main__":
    unittest.main()

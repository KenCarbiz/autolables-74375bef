import copy
import hashlib
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import infiniti_regeneration_manifest as R  # noqa: E402
import six_layout_authority as S  # noqa: E402

SPECS, REG, NATIVE = S.load(None)
CONTRACT = REG["governing_contract"]["sha256"]
VIN = "5N1AL1F83VC332112"
BG, INTAKES, REAL_LEDGER, PRICE, DEMAND, SCOPE = R.load()
PROVIDER_VINS, HISTORICAL = R.load_guards()
REAL_FRESH = R.rederive_ledger()


def good_ledger():
    specs, reg, ev = A.full(SPECS, REG)
    lg = S.build(specs, reg, NATIVE, CONTRACT, ev)
    return lg


def registered(intakes):
    i = copy.deepcopy(intakes)
    i[0]["status"] = {"configuration_registered": True, "holds": []}
    return i


def scope_with_catalog():
    sc = copy.deepcopy(SCOPE)
    for m in sc:
        if m["oem"] == "infiniti" and m["model"] == "QX60":
            m["catalog_sha256"] = "a" * 64
    return sc


def out(layout, vin=VIN, **over):
    o = {"vin": vin, "layout": layout, "kind": "generated", "sha256": hashlib.sha256((vin + layout).encode()).hexdigest(),
         "generated_by": "generator-worker", "review": {"status": "independently_approved", "reviewer": "independent"}}
    o.update(over)
    return o


def calc(ledger=None, intakes=None, scope=None, outputs=None, **kw):
    return R.build(copy.deepcopy(BG), intakes if intakes is not None else copy.deepcopy(INTAKES), ledger or copy.deepcopy(REAL_LEDGER),
                   PRICE, DEMAND, scope if scope is not None else copy.deepcopy(SCOPE), outputs=outputs, provider_only_vins=kw.get("pv", PROVIDER_VINS),
                   historical_digests=kw.get("hist", HISTORICAL), fresh_ledger=kw.get("fresh", REAL_FRESH))["completed_coverage"]


ALL_OUT = [out(l) for l in A.ALL]


class PositiveControlTests(unittest.TestCase):
    def test_a_consistent_synthetic_record_does_count_so_the_counter_is_not_a_constant(self):
        c = calc(good_ledger(), registered(INTAKES), scope_with_catalog(), ALL_OUT, fresh=good_ledger())
        self.assertEqual((c["count"], c["configurations"], c["refused_claims"]), (1, [VIN], []))

    def test_real_repository_state_counts_zero(self):
        c = calc()
        self.assertEqual((c["count"], c["ledger_verified"]), (0, True))


class RefusalTests(unittest.TestCase):
    def count(self, outputs, **kw):
        base = dict(ledger=good_ledger(), intakes=registered(INTAKES), scope=scope_with_catalog())
        base.update(kw)
        base.setdefault("fresh", base["ledger"])
        return calc(outputs=outputs, **base)

    def reasons(self, c):
        return {r for x in c["refused_claims"] for r in x["reasons"]}

    def test_provider_decoded_vin_without_oem_document_never_counts(self):
        i = registered(INTAKES)
        i[0]["document"] = {"sha256": None, "classification": "provider-decode"}
        c = self.count(ALL_OUT, intakes=i)
        self.assertEqual(c["count"], 0)
        self.assertIn("configuration-not-verified", self.reasons(c))

    def test_a_vin_known_only_from_the_provider_decode_never_counts(self):
        c = self.count([out(l, vin="5N1AL1F96VC330170") for l in A.ALL])
        self.assertEqual(c["count"], 0)
        self.assertTrue({"configuration-not-verified", "provider-decoded-vin-is-not-oem-evidence"} <= self.reasons(c))

    def test_historical_assets_never_count(self):
        h = sorted(HISTORICAL)[0]
        for bad in (out("MP-G01", sha256=h), out("MP-G01", kind="historical"), out("MP-G01", origin="historical"), out("MP-G01", kind="derivative")):
            c = self.count([bad] + [out(l) for l in A.ALL if l != "MP-G01"])
            self.assertEqual(c["count"], 0)
            self.assertIn("historical-or-non-generated-asset", self.reasons(c))

    def test_unapproved_or_unreviewed_outputs_never_count(self):
        for rv in ({}, {"status": "pending", "reviewer": "x"}, {"status": "independently_approved"}, {"status": "approved", "reviewer": "x"}):
            c = self.count([out("MP-G01", review=rv)] + [out(l) for l in A.ALL if l != "MP-G01"])
            self.assertEqual(c["count"], 0)
            self.assertIn("output-not-independently-approved", self.reasons(c))

    def test_unapproved_configuration_never_counts(self):
        c = self.count(ALL_OUT, intakes=copy.deepcopy(INTAKES))
        self.assertEqual((c["count"], "configuration-not-verified" in self.reasons(c)), (0, True))

    def test_registration_flag_with_open_holds_never_counts(self):
        i = copy.deepcopy(INTAKES)
        i[0]["status"]["configuration_registered"] = True
        c = self.count(ALL_OUT, intakes=i)
        self.assertEqual(c["count"], 0)

    def test_registered_configuration_with_a_pinned_catalog_missing_never_counts(self):
        c = self.count(ALL_OUT, scope=copy.deepcopy(SCOPE))
        self.assertEqual(c["count"], 0)
        self.assertIn("model-catalog-not-pinned", self.reasons(c))

    def test_forged_layout_status_without_a_matching_digest_is_ignored(self):
        lg = copy.deepcopy(REAL_LEDGER)
        for L in lg["layouts"]:
            L["status"] = "certified"
        c = calc(lg, registered(INTAKES), scope_with_catalog(), ALL_OUT)
        self.assertEqual((c["count"], c["ledger_verified"]), (0, False))
        self.assertIn("ledger-digest-mismatch", c["ledger_refusals"])

    def test_forged_certified_ledger_with_a_recomputed_digest_is_still_refused(self):
        lg = copy.deepcopy(REAL_LEDGER)
        for L in lg["layouts"]:
            L["status"] = "certified"
        lg["ledger_sha256"] = R.canonical_digest({k: v for k, v in lg.items() if k != "ledger_sha256"})
        c = calc(lg, registered(INTAKES), scope_with_catalog(), ALL_OUT)
        self.assertEqual(c["count"], 0)
        self.assertTrue(any("certified-but-a-state-is-unmet" in r for r in c["ledger_refusals"]))

    def test_forged_state_flags_are_caught_against_their_requirements(self):
        lg = copy.deepcopy(REAL_LEDGER)
        for L in lg["layouts"]:
            for s in L["readiness"].values():
                s["achieved"] = True
            L["status"] = "certified"
        lg["ledger_sha256"] = R.canonical_digest({k: v for k, v in lg.items() if k != "ledger_sha256"})
        c = calc(lg, registered(INTAKES), scope_with_catalog(), ALL_OUT)
        self.assertEqual(c["count"], 0)
        self.assertTrue(any("achieved-flag-disagrees-with-requirements" in r for r in c["ledger_refusals"]))

    def test_one_layout_not_deliverable_blocks_completion(self):
        specs, reg, ev = A.full(SPECS, REG)
        ev["surface"]["CR-G02"] = {"certified": False, "unmet": ["x"]}
        c = self.count(ALL_OUT, ledger=S.build(specs, reg, NATIVE, CONTRACT, ev))
        self.assertEqual(c["count"], 0)
        self.assertIn("layout-not-deliverable", self.reasons(c))
        self.assertEqual(c["accepted_outputs_by_vin"][VIN], sorted(set(A.ALL) - {"CR-G02"}))

    def test_missing_layout_output_or_duplicate_claims_do_not_complete(self):
        self.assertEqual(self.count(ALL_OUT[:-1])["count"], 0)
        c = self.count(ALL_OUT + [ALL_OUT[0]])
        self.assertIn("duplicate-claim", self.reasons(c))

    def test_layout_state_in_the_manifest_comes_from_verification_not_from_the_file(self):
        lg = copy.deepcopy(REAL_LEDGER)
        for L in lg["layouts"]:
            L["status"] = "certified"
        m = R.build(copy.deepcopy(BG), copy.deepcopy(INTAKES), lg, PRICE, DEMAND, copy.deepcopy(SCOPE))
        self.assertEqual(set(m["six_layouts"].values()), {"held"})


class ReviewFixTests(RefusalTests):
    __test__ = True
    def test_all_green_forged_ledger_with_consistent_flags_is_refused_without_a_matching_fresh_derivation(self):
        lg = copy.deepcopy(REAL_LEDGER)
        for L in lg["layouts"]:
            for st in L["readiness"].values():
                for r in st["requirements"]:
                    r["met"] = True
                st["achieved"], st["requirements_met"] = True, True
            L["status"] = "certified"
        lg["ledger_sha256"] = R.canonical_digest({k: v for k, v in lg.items() if k != "ledger_sha256"})
        ok, why, deliverable = R.verify_ledger(lg)
        self.assertFalse(ok)
        c = calc(lg, registered(INTAKES), scope_with_catalog(), ALL_OUT)
        self.assertEqual(c["count"], 0)
        self.assertTrue(any(r.startswith("ledger-differs-from-fresh-derivation") for r in c["ledger_refusals"]))
        ok, why, _ = R.verify_ledger(lg, REAL_FRESH)
        self.assertFalse(ok)

    def test_without_a_fresh_derivation_nothing_counts(self):
        c = self.count(ALL_OUT, fresh=None)
        self.assertEqual(c["count"], 0)
        self.assertIn("ledger-not-rederived", c["ledger_refusals"])

    def test_digest_forms_are_normalised_or_refused(self):
        h = sorted(HISTORICAL)[0]
        others = [out(l) for l in A.ALL if l != "MP-G01"]
        for bad in (h.upper(), " " + h + " "):
            c = self.count([out("MP-G01", sha256=bad)] + others)
            self.assertEqual(c["count"], 0)
            self.assertIn("historical-or-non-generated-asset", self.reasons(c))
            self.assertIn("output-sha256-missing-or-not-lowercase-64-hex", self.reasons(c))
        c = self.count([{k: v for k, v in out("MP-G01").items() if k != "sha256"}] + others)
        self.assertEqual(c["count"], 0)
        self.assertIn("output-sha256-missing-or-not-lowercase-64-hex", self.reasons(c))

    def test_one_digest_claimed_for_every_layout_never_counts(self):
        c = self.count([out(l, sha256="b" * 64) for l in A.ALL])
        self.assertEqual(c["count"], 0)
        self.assertIn("output-sha256-reused-across-claims", self.reasons(c))

    def test_reviewer_must_differ_from_the_generator(self):
        others = [out(l) for l in A.ALL if l != "MP-G01"]
        for gen in ("independent", " INDEPENDENT ", None, ""):
            o = out("MP-G01")
            o["generated_by"] = gen
            c = self.count([o] + others)
            self.assertEqual(c["count"], 0, gen)
            self.assertTrue(self.reasons(c) & {"reviewer-is-the-generator", "generator-not-recorded"})


class FailClosedTests(unittest.TestCase):
    def test_committed_ledger_matches_a_fresh_derivation(self):
        self.assertEqual(R.rebuild_ledger_digest(), REAL_LEDGER["ledger_sha256"])
        self.assertEqual(R.verify_ledger(REAL_LEDGER, REAL_FRESH)[0], True)

    def test_committed_outputs_report_zero_coverage_and_no_authorization(self):
        m = json.loads((HERE.parent / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
        self.assertEqual(m["completed_coverage"]["count"], 0)
        self.assertFalse(m["generation_authorized"] or m["paid_dispatch"] or m["historical_artwork_eligible"])
        self.assertTrue(m["completed_coverage"]["ledger_verified"])

    def test_configuration_readiness_states_are_separate(self):
        p = R.build(copy.deepcopy(BG), copy.deepcopy(INTAKES), copy.deepcopy(REAL_LEDGER), PRICE, DEMAND, copy.deepcopy(SCOPE))["pending_configurations"][0]
        self.assertTrue(p["readiness"]["planned"]["achieved"])
        self.assertFalse(p["readiness"]["generation_eligible"]["achieved"])
        self.assertFalse(p["readiness"]["deliverable"]["achieved"])
        self.assertTrue(p["holds"])


if __name__ == "__main__":
    unittest.main()

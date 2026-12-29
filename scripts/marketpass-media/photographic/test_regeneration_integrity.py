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


REF = "9" * 64
GEN, REV, OWN = A.account("generator"), A.account("reviewer"), A.account("owner")
ACCOUNTS = frozenset({GEN, REV, OWN})


def out(layout, vin=VIN, **over):
    sha = hashlib.sha256((vin + layout).encode()).hexdigest()
    o = {"vin": vin, "layout": layout, "kind": "generated", "sha256": sha,
         "fingerprint": {"file_sha256": sha, "canonical_pixel_sha256": hashlib.sha256(("px" + vin + layout).encode()).hexdigest(),
                         "dhash64": hashlib.sha256(("dh" + vin + layout).encode()).hexdigest()[:16]},
         "generated_by_id": GEN, "owner_approval_id": OWN, "review": {"status": "independently_approved", "reviewer_id": REV}}
    o.update(over)
    return o


def graph_for(outputs):
    g = {REF: {"origin": "owner-supplied-reference", "registry_id": "ref-test", "registry_sha256": REF}}
    for o in outputs or []:
        if isinstance(o.get("sha256"), str):
            g[o["sha256"].strip().lower()] = {"origin": "original-provider-generation", "derived_from": [REF], "provider_receipt_sha256": "6" * 64}
    return g


def stored_for(outputs):
    """The server's own record of each output; in production these come from stored bytes and mp_generation_outputs rows."""
    return {o["sha256"]: {"fingerprint": o.get("fingerprint"), "kind": o.get("kind"), "origin": o.get("origin"), "provider_receipt_sha256": "6" * 64,
                         "calibration_only": False}
            for o in outputs or [] if isinstance(o.get("sha256"), str)}


def full_historical_fingerprints():
    """Synthetic: one fingerprint per pinned historical digest, so the positive control has complete coverage."""
    import historical_set as HS
    return {h: {"file_sha256": h, "canonical_pixel_sha256": hashlib.sha256(("hpx" + h).encode()).hexdigest(),
                "dhash64": hashlib.sha256(("hdh" + h).encode()).hexdigest()[:16]} for h in HS.load_full_historical()}


FULL_HIST_FPS = full_historical_fingerprints()


def calc(ledger=None, intakes=None, scope=None, outputs=None, **kw):
    return R.build(copy.deepcopy(BG), intakes if intakes is not None else copy.deepcopy(INTAKES), ledger or copy.deepcopy(REAL_LEDGER),
                   PRICE, DEMAND, scope if scope is not None else copy.deepcopy(SCOPE), outputs=outputs, provider_only_vins=kw.get("pv", PROVIDER_VINS),
                   historical_digests=kw.get("hist", HISTORICAL), fresh_ledger=kw.get("fresh", REAL_FRESH), accounts=kw.get("accounts", ACCOUNTS),
                   lineage_graph=kw.get("graph", graph_for(outputs)), historical_fingerprints=kw.get("hist_fps", FULL_HIST_FPS),
                   stored=kw.get("stored", stored_for(outputs)), registry_digests=kw.get("registry", {REF}))["completed_coverage"]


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
        base.setdefault("graph", graph_for(outputs))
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
        for rv in ({}, {"status": "pending", "reviewer": "x"}, {"status": "independently_approved"}, {"status": "approved", "reviewer_id": REV}):
            c = self.count([out("MP-G01", review=rv)] + [out(l) for l in A.ALL if l != "MP-G01"])
            self.assertEqual(c["count"], 0)
            self.assertTrue(self.reasons(c) & {"output-not-independently-approved", "generator-reviewer-owner-account-ids-missing-or-unregistered"})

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

    def test_generator_reviewer_and_owner_must_be_three_registered_distinct_account_ids(self):
        others = [out(l) for l in A.ALL if l != "MP-G01"]
        cases = {"same-reviewer-as-generator": dict(review={"status": "independently_approved", "reviewer_id": GEN}),
                 "owner-is-reviewer": dict(owner_approval_id=REV),
                 "display-name-only": dict(generated_by_id="generator-worker"),
                 "unregistered": dict(generated_by_id=A.account("stranger")),
                 "missing-owner": dict(owner_approval_id=None)}
        for name, over in cases.items():
            c = self.count([out("MP-G01", **over)] + others)
            self.assertEqual(c["count"], 0, name)
            self.assertTrue(self.reasons(c) & {"generator-reviewer-owner-not-three-distinct-accounts", "generator-reviewer-owner-account-ids-missing-or-unregistered"}, name)

    def test_reencoded_or_resized_duplicate_of_another_output_is_refused(self):
        others = [out(l) for l in A.ALL if l != "MP-G01"]
        dup = out("MP-G01")
        dup["fingerprint"] = dict(others[0]["fingerprint"], file_sha256=dup["sha256"])
        for key in ("canonical_pixel_sha256", "dhash64"):
            d = out("MP-G01")
            d["fingerprint"] = dict(d["fingerprint"], **{key: others[0]["fingerprint"][key]})
            c = self.count([d] + others)
            self.assertEqual(c["count"], 0, key)
            self.assertIn("output-duplicates-another-claim", self.reasons(c))
        near = out("MP-G01")
        flipped = format(int(others[0]["fingerprint"]["dhash64"], 16) ^ 0b11, "016x")
        near["fingerprint"] = dict(near["fingerprint"], dhash64=flipped)
        self.assertIn("output-duplicates-another-claim", self.reasons(self.count([near] + others)))

    def test_duplicate_of_a_historical_fingerprint_is_refused(self):
        o = out("MP-G01")
        h = [dict(o["fingerprint"], file_sha256="8" * 64)]
        c = self.count(ALL_OUT, hist_fps=h)
        self.assertEqual(c["count"], 0)
        self.assertIn("output-duplicates-historical-artwork", self.reasons(c))

    def test_missing_or_inconsistent_fingerprint_is_refused(self):
        for bad in (None, {}, {"file_sha256": "0" * 64, "canonical_pixel_sha256": "a" * 64, "dhash64": "0" * 16}):
            o = out("MP-G01")
            o["fingerprint"] = bad
            self.assertIn("output-fingerprint-missing-or-inconsistent", self.reasons(self.count([o] + [out(l) for l in A.ALL if l != "MP-G01"])))

    def test_lineage_reaching_historical_artwork_at_any_depth_is_refused(self):
        h = sorted(HISTORICAL)[0]
        g = graph_for(ALL_OUT)
        g["7" * 64] = {"origin": "original-provider-generation", "derived_from": [h]}
        g[h] = {"origin": "historical"}
        g[ALL_OUT[0]["sha256"]] = {"origin": "original-provider-generation", "derived_from": ["7" * 64]}
        c = self.count(ALL_OUT, graph=g)
        self.assertEqual(c["count"], 0)
        self.assertIn("lineage-reaches-historical-artwork", self.reasons(c))

    def test_missing_lineage_is_refused_not_assumed_clean(self):
        c = self.count(ALL_OUT, graph=None)
        self.assertEqual(c["count"], 0)
        self.assertIn("lineage-not-supplied", self.reasons(c))
        g = graph_for(ALL_OUT)
        del g[ALL_OUT[0]["sha256"]]
        self.assertIn("lineage-record-missing", self.reasons(self.count(ALL_OUT, graph=g)))


class ManifestSixLayouts(unittest.TestCase):
    M = json.loads((HERE.parent / "out" / "infiniti-regeneration-requirement-v1.json").read_text())

    def test_six_layouts_two_per_destination_each_mapped_to_a_background_family(self):
        ls = self.M["layouts"]
        self.assertEqual([l["id"] for l in ls], A.ALL)
        self.assertEqual({d: sum(1 for l in ls if l["destination"] == d) for d in ("marketpass", "inventory", "customer-room")}, {"marketpass": 2, "inventory": 2, "customer-room": 2})
        self.assertEqual(len({l["background_family"] for l in ls}), 6)
        self.assertTrue(all(l["native_cells"] for l in ls))
        self.assertEqual({l["state"] for l in ls}, {"held"})

    def test_permanent_requirements_and_the_716_historical_assets_are_recorded(self):
        pr = self.M["permanent_requirements"]
        self.assertEqual((pr["background_layouts"], pr["historical_artwork_reuse"], pr["historical_assets_preserved"]),
                         ({"marketpass": 2, "inventory": 2, "customer-room": 2}, 0, 716))
        h = self.M["historical_assets"]
        self.assertEqual((h["records"], h["uploaded_remote_verified"], h["held_bytes_not_received"], h["eligible_for_coverage"]), (716, 506, 210, False))
        self.assertEqual(h["uploaded_remote_verified"] + h["held_bytes_not_received"], h["records"])

    def test_blockers_name_the_missing_inventory_reference_and_original_photographs(self):
        kinds = {(x["kind"], x.get("layout")) for x in self.M["missing_evidence"]}
        self.assertIn(("infiniti-visual-reference", "RI-G01"), kinds)
        self.assertIn(("infiniti-visual-reference", "RI-G02"), kinds)
        self.assertIn("original-photograph-or-measured-scene", {x["kind"] for x in self.M["missing_evidence"]})

    def test_visual_authority_never_counts_toward_coverage(self):
        self.assertEqual(self.M["completed_coverage"]["count"], 0)
        self.assertFalse(self.M["historical_artwork_eligible"])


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


class FullHistoricalSetAndServerRecords(RefusalTests):
    """Second review HIGH-C and MEDIUM-1: all 716 identities guard coverage, and only server records describe an output."""

    def only_new(self, over=None, **kw):
        outs = [out(l) for l in A.ALL]
        return self.count(outs, **kw)

    def test_the_guard_set_is_the_full_pinned_716_not_the_five_registry_originals(self):
        import historical_set as HS
        full = HS.load_full_historical()
        self.assertEqual(len(full), 716)
        self.assertEqual(len(HISTORICAL), 716)
        reg_only = {i["sha256"] for i in REG["original_photographic_references"]["items"]}
        self.assertLess(len(reg_only), 716)
        self.assertTrue(full >= reg_only)

    def test_a_716_digest_that_is_not_in_the_registry_is_refused_as_historical(self):
        import historical_set as HS
        reg_only = {i["sha256"].lower() for i in REG["original_photographic_references"]["items"]}
        digest = sorted(HS.load_full_historical() - reg_only)[0]
        outs = [out(l) for l in A.ALL]
        outs[0] = out("MP-G01", sha256=digest)
        outs[0]["fingerprint"]["file_sha256"] = digest
        g = graph_for(outs)
        g[digest] = {"origin": "original-provider-generation", "derived_from": [REF], "provider_receipt_sha256": "6" * 64}
        c = self.count(outs, graph=g)
        self.assertEqual(c["count"], 0)
        self.assertIn("historical-or-non-generated-asset", self.reasons(c))

    def test_a_short_or_altered_historical_set_fails_closed(self):
        import historical_set as HS
        import tempfile
        text = HS.HISTORICAL_SQL.read_text()
        with tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False) as f:
            f.write(text.replace(sorted(HS.load_full_historical())[0], "0" * 64, 1))
        with self.assertRaises(ValueError):
            HS.load_full_historical(f.name)
        with tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False) as f:
            f.write("\n".join(text.splitlines()[:300]))
        with self.assertRaises(ValueError):
            HS.load_full_historical(f.name)

    def test_coverage_is_refused_when_the_supplied_historical_set_is_incomplete(self):
        c = self.count([out(l) for l in A.ALL], hist=set(sorted(HISTORICAL)[:5]))
        self.assertEqual(c["count"], 0)
        self.assertIn("historical-digest-set-incomplete", self.reasons(c))

    def test_an_output_with_no_server_record_is_refused(self):
        outs = [out(l) for l in A.ALL]
        c = self.count(outs, stored={})
        self.assertEqual(c["count"], 0)
        self.assertIn("no-server-record-for-output", self.reasons(c))
        self.assertEqual(self.count(outs, stored=None)["count"], 0)

    def test_claimant_supplied_fingerprint_kind_and_origin_are_not_trusted(self):
        outs = [out(l) for l in A.ALL]
        st = stored_for(outs)
        st[outs[0]["sha256"]] = dict(st[outs[0]["sha256"]], kind="cutout")
        c = self.count(outs, stored=st)
        self.assertEqual(c["count"], 0)
        self.assertTrue({"claim-disagrees-with-server-record", "historical-or-non-generated-asset"} <= self.reasons(c))
        st = stored_for(outs)
        st[outs[1]["sha256"]]["fingerprint"] = dict(st[outs[1]["sha256"]]["fingerprint"], dhash64="f" * 16)
        self.assertIn("claim-disagrees-with-server-record", self.reasons(self.count(outs, stored=st)))

    def test_a_duplicate_is_found_from_the_stored_fingerprints_even_when_the_claims_look_distinct(self):
        outs = [out(l) for l in A.ALL]
        st = stored_for(outs)
        st[outs[1]["sha256"]]["fingerprint"] = dict(st[outs[0]["sha256"]]["fingerprint"], file_sha256=outs[1]["sha256"])
        c = self.count([dict(o) for o in outs], stored=st)
        self.assertIn("output-duplicates-another-claim", self.reasons(c))

    def test_a_bare_lineage_label_does_not_make_an_output_clean(self):
        outs = [out(l) for l in A.ALL]
        g = graph_for(outs)
        for o in outs:
            g[o["sha256"]] = {"origin": "original-provider-generation", "derived_from": [REF]}
        g[REF] = {"origin": "synthetic-test"}
        self.assertEqual(self.count(outs, graph=g)["count"], 0)
        g2 = graph_for(outs)
        g2[REF] = {"origin": "synthetic-test"}
        c = self.count(outs, graph=g2)
        self.assertEqual(c["count"], 0)
        self.assertIn("lineage-not-recorded", self.reasons(c))


if __name__ == "__main__":
    unittest.main()

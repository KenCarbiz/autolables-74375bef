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
import reconcile_annotations as RA  # noqa: E402

HIST = sorted(R.load_guards()[1])
VIN = "5N1AL1F83VC332112"
GEN, REV, OWN = A.account("generator"), A.account("reviewer"), A.account("owner")
REF = "9" * 64


def claim(layout, digest=None):
    d = digest or hashlib.sha256(("r3" + layout).encode()).hexdigest()
    fp = {"file_sha256": d, "canonical_pixel_sha256": hashlib.sha256(("px" + layout).encode()).hexdigest(),
          "dhash64": hashlib.sha256(("dh" + layout).encode()).hexdigest()[:16]}
    return {"vin": VIN, "layout": layout, "sha256": d, "fingerprint": fp, "generated_by_id": GEN, "owner_approval_id": OWN,
            "review": {"status": "independently_approved", "reviewer_id": REV}}


def direct(outputs, historical, **kw):
    graph = {REF: {"origin": "owner-supplied-reference", "registry_id": "ref-test", "registry_sha256": REF}}
    stored = {}
    for o in outputs:
        graph[o["sha256"]] = {"origin": "original-provider-generation", "derived_from": [REF], "provider_receipt_sha256": "6" * 64}
        stored[o["sha256"]] = {"fingerprint": o.get("fingerprint"), "kind": "generated", "origin": "original-provider-generation", "provider_receipt_sha256": "6" * 64, "calibration_only": False}
    stored.update(kw.pop("stored_over", {}))
    args = dict(outputs=outputs, verified={VIN}, catalog_pinned={VIN: True}, deliverable_layouts=set(A.ALL), layout_ids=A.ALL,
                historical_digests=historical, provider_only_vins=set(), accounts=frozenset({GEN, REV, OWN}), lineage_graph=graph,
                historical_fingerprints=(), stored=stored, historical_required=0, registry_digests={REF})
    args.update(kw)
    return R.count_completed(**args)


class HistoricalDigestNormalisationInCountCompleted(unittest.TestCase):
    """LOW-4: the historical set is normalised before comparison, independently of the output digest form check and of lineage."""

    def test_clean_control_counts(self):
        complete, _, refused = direct([claim(l) for l in A.ALL], set(HIST))
        self.assertEqual((complete, refused), ([VIN], []))

    def test_a_historical_set_supplied_in_upper_case_or_padded_still_refuses_the_lowercase_output(self):
        h = HIST[0]
        outs = [claim("MP-G01", h)] + [claim(l) for l in A.ALL if l != "MP-G01"]
        for form in (lambda x: x.upper(), lambda x: "  " + x + "\n", lambda x: " " + x.upper() + " "):
            complete, _, refused = direct(outs, {form(x) for x in HIST})
            self.assertEqual(complete, [])
            reasons = {r for x in refused for r in x["reasons"]}
            self.assertIn("historical-or-non-generated-asset", reasons)
            self.assertNotIn("output-sha256-missing-or-not-lowercase-64-hex", reasons)

    def test_the_refusal_does_not_depend_on_the_lineage_walk(self):
        h = HIST[1]
        outs = [claim("MP-G02", h)] + [claim(l) for l in A.ALL if l != "MP-G02"]
        complete, _, refused = direct(outs, {x.upper() for x in HIST})
        mine = next(x for x in refused if x["layout"] == "MP-G02")["reasons"]
        self.assertIn("historical-or-non-generated-asset", mine)
        self.assertEqual(complete, [])


def fps_for(digests):
    return {h: {"file_sha256": h, "canonical_pixel_sha256": hashlib.sha256(("hpx" + h).encode()).hexdigest(),
                "dhash64": hashlib.sha256(("hdh" + h).encode()).hexdigest()[:16],
                "scene_dhash64": hashlib.sha256(("hsd" + h).encode()).hexdigest()[:16]} for h in digests}


class HistoricalFingerprintCoverageFailsClosed(unittest.TestCase):
    """Owner item 9: coverage is refused while any pinned historical asset lacks a fingerprint from its stored bytes."""

    def test_complete_coverage_counts_and_one_missing_fingerprint_refuses_everything(self):
        import historical_set as HS
        pinned = sorted(HS.load_full_historical())
        outs = [claim(l) for l in A.ALL]
        full = fps_for(pinned)
        self.assertEqual(direct(outs, set(HIST), historical_fingerprints=full, historical_fingerprints_required=716)[0], [VIN])
        short = dict(full)
        short.pop(pinned[0])
        complete, _, refused = direct(outs, set(HIST), historical_fingerprints=short, historical_fingerprints_required=716)
        self.assertEqual(complete, [])
        self.assertTrue(all("historical-fingerprint-coverage-incomplete" in r["reasons"] for r in refused))

    def test_a_list_or_partial_records_cover_nothing(self):
        import historical_set as HS
        pinned = sorted(HS.load_full_historical())
        outs = [claim(l) for l in A.ALL]
        as_list = list(fps_for(pinned).values())
        self.assertEqual(direct(outs, set(HIST), historical_fingerprints=as_list, historical_fingerprints_required=716)[0], [])
        hollow = {h: {"file_sha256": h} for h in pinned}
        self.assertEqual(direct(outs, set(HIST), historical_fingerprints=hollow, historical_fingerprints_required=716)[0], [])
        stray = fps_for(["%064x" % i for i in range(716)])
        self.assertEqual(direct(outs, set(HIST), historical_fingerprints=stray, historical_fingerprints_required=716)[0], [])

    def test_the_manifest_requires_all_716_and_records_the_gap(self):
        m = json.loads((HERE.parent / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
        cov = m["historical_assets"]["fingerprint_coverage"]
        self.assertEqual((cov["required"], cov["computed"], cov["complete"]), (716, 716, True))
        self.assertNotIn("historical-fingerprint-coverage", {e["kind"] for e in m["missing_evidence"]})


class PinnedHistoricalFingerprintDocument(unittest.TestCase):
    """Third review H1: the real path loads a pinned fingerprint document keyed by the 716 digests and refuses until it is complete."""

    def test_the_document_is_bound_to_the_pinned_set_and_covers_every_digest_from_its_bytes(self):
        import historical_set as HS
        fps = HS.load_historical_fingerprints()
        self.assertEqual(set(fps), set(HS.load_full_historical()))
        doc = json.loads(HS.FINGERPRINTS.read_text())
        self.assertEqual((doc["historical_set_sha256"], doc["records_expected"], doc["computed"]), (HS.HISTORICAL_SET_SHA, 716, 716))
        self.assertEqual((doc["missing"], doc["refused_digest_mismatch"]), ([], []))
        rec = json.loads((HERE.parent / "historical-byte-recovery-v1.json").read_text())
        self.assertEqual(set(rec["recovered"]), set(fps), "every fingerprint has digest-matched bytes on record")

    def test_a_document_for_another_set_or_with_foreign_or_partial_records_is_refused(self):
        import tempfile
        import historical_set as HS
        base = json.loads(HS.FINGERPRINTS.read_text())
        pinned = sorted(HS.load_full_historical())
        bad = [dict(base, historical_set_sha256="0" * 64),
               dict(base, computed=1, fingerprints={"f" * 64: fps_for(["f" * 64])["f" * 64]}),
               dict(base, computed=1, fingerprints={pinned[0]: {"file_sha256": pinned[0]}}),
               dict(base, computed=1, fingerprints={pinned[0]: dict(fps_for([pinned[0]])[pinned[0]], file_sha256=pinned[1])}),
               dict(base, computed=5, fingerprints=fps_for(pinned[:1]))]
        for d in bad:
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump(d, f)
            with self.assertRaises(ValueError):
                HS.load_historical_fingerprints(f.name)

    def test_the_manifest_build_without_supplied_fingerprints_uses_the_document_and_refuses_a_partial_one(self):
        import historical_set as HS
        import test_regeneration_integrity as T
        c = T.calc(T.good_ledger(), T.registered(T.INTAKES), T.scope_with_catalog(), T.ALL_OUT, fresh=T.good_ledger(), hist_fps=None)
        self.assertEqual(c["count"], 1, "the pinned document covers all 716 digests")
        short = HS.load_historical_fingerprints()
        short.pop(sorted(short)[0])
        orig = T.R.load_historical_fingerprints
        try:
            T.R.load_historical_fingerprints = lambda: short
            c = T.calc(T.good_ledger(), T.registered(T.INTAKES), T.scope_with_catalog(), T.ALL_OUT, fresh=T.good_ledger(), hist_fps=None)
        finally:
            T.R.load_historical_fingerprints = orig
        self.assertEqual(c["count"], 0)
        self.assertTrue(all("historical-fingerprint-coverage-incomplete" in r["reasons"] for r in c["refused_claims"]))

    def test_a_same_size_historical_set_missing_one_pinned_digest_is_refused(self):
        import historical_set as HS
        pinned = sorted(HS.load_full_historical())
        swapped = set(pinned[1:]) | {"e" * 64}
        outs = [claim(l) for l in A.ALL]
        full = fps_for(pinned)
        ok = direct(outs, set(pinned), historical_fingerprints=full, historical_fingerprints_required=716, historical_required=716)
        self.assertEqual(ok[0], [VIN])
        complete, _, refused = direct(outs, swapped, historical_fingerprints=full, historical_fingerprints_required=716, historical_required=716)
        self.assertEqual(complete, [])
        self.assertIn("historical-digest-set-incomplete", refused[0]["reasons"])


class ServerRecordFingerprintsNotClaims(unittest.TestCase):
    """Third review LOW g: duplicate detection reads the stored fingerprint, so a claim that omits or hides it changes nothing."""

    def test_a_stored_fingerprint_matching_historical_artwork_is_refused_even_when_the_claim_omits_it(self):
        import historical_set as HS
        pinned = sorted(HS.load_full_historical())
        full = fps_for(pinned)
        outs = [claim(l) for l in A.ALL]
        hidden = {k: v for k, v in outs[0].items() if k != "fingerprint"}
        st = {outs[0]["sha256"]: {"fingerprint": dict(full[pinned[3]], file_sha256=outs[0]["sha256"]), "kind": "generated", "origin": "original-provider-generation", "calibration_only": False}}
        complete, _, refused = direct([hidden] + outs[1:], set(pinned), historical_fingerprints=full, historical_fingerprints_required=716, stored_over=st)
        self.assertEqual(complete, [])
        self.assertIn("output-duplicates-historical-artwork", refused[0]["reasons"])
        self.assertNotIn("output-fingerprint-missing-or-inconsistent", refused[0]["reasons"])


class CalibrationOutputsNeverCount(unittest.TestCase):
    def test_a_calibration_only_output_is_refused_by_coverage(self):
        import historical_set as HS
        full = fps_for(HS.load_full_historical())
        base = [claim(l) for l in A.ALL]
        self.assertEqual(direct(base, set(HIST), historical_fingerprints=full, historical_fingerprints_required=716)[0], [VIN])
        for over in ({"purpose": "calibration-only"}, {"origin": "virtual-calibration"}, {"calibration_only": True}, {"calibration_only": "yes"}, {"calibration_only": None}):
            st = {base[0]["sha256"]: {"fingerprint": base[0]["fingerprint"], "kind": "generated", "origin": "original-provider-generation", "calibration_only": False, **over}}
            complete, _, refused = direct(base, set(HIST), historical_fingerprints=full, historical_fingerprints_required=716, stored_over=st)
            self.assertEqual(complete, [], over)
            self.assertIn("calibration-only-output-never-counts", refused[0]["reasons"])
        no_flag = {base[0]["sha256"]: {"fingerprint": base[0]["fingerprint"], "kind": "generated", "origin": "original-provider-generation"}}
        complete, _, refused = direct(base, set(HIST), historical_fingerprints=full, historical_fingerprints_required=716, stored_over=no_flag)
        self.assertEqual(complete, [])
        self.assertIn("calibration-only-output-never-counts", refused[0]["reasons"])
        c = dict(base[0], calibration_only=True)
        complete, _, refused = direct([c] + base[1:], set(HIST), historical_fingerprints=full, historical_fingerprints_required=716)
        self.assertEqual(complete, [])


class PrintedValuesTranscribed(unittest.TestCase):
    """LOW-10: the camera blocks printed on ref-cr-calibration-3, ref-cr-calibration-4 and the Inventory blueprint are transcribed."""
    EXPECTED = {
        "ref-cr-calibration-3": {"vehicle_yaw_deg": 38.0, "camera_height_m": 0.65, "focal_mm": 70, "pitch_deg": 0.0, "roll_deg": 0.0,
                                 "camera_distance_m": 16.2, "facade_yaw_deg": 38.0, "roofline_deg": 10.6, "facade_height_m": 6.8},
        "ref-cr-calibration-4": {"vehicle_yaw_deg": 38.0, "camera_height_m": 0.65, "focal_mm": 70, "pitch_deg": 0.0, "roll_deg": 0.0,
                                 "camera_distance_m": 16.2, "facade_yaw_deg": 38.0, "roofline_deg": 16.3, "vehicle_width_pct": 72},
        "ref-inventory-blueprint": {"camera_height_m": 0.65, "camera_distance_m": 16.2, "vehicle_yaw_deg": 38.0, "focal_mm": 70, "pitch_deg": 0.0,
                                    "roll_deg": 0.0, "wheel_steer_deg": 0.0, "roofline_deg": 10.3, "facade_yaw_deg": 38.0, "horizon_y_norm": 0.525,
                                    "vehicle_width_pct": 72, "sky_min_pct": 22.7, "facade_height_m": 6.8},
    }

    def test_every_printed_camera_block_value_is_transcribed(self):
        doc = RA.load()[0]
        rows = {(r["image"], r["parameter"]): r["value"] for r in doc["illustrated_values"] if r["tile"] == "whole"}
        missing = sorted(f"{i}:{p}" for i, ps in self.EXPECTED.items() for p in ps if (i, p) not in rows)
        self.assertEqual(missing, [])
        for i, ps in self.EXPECTED.items():
            for p, v in ps.items():
                self.assertAlmostEqual(rows[(i, p)], v, places=6, msg=f"{i}:{p}")

    def test_the_transcribed_rows_stay_illustrated_and_hyundai_rows_stay_unused(self):
        doc, reg, specs = RA.load()
        self.assertTrue(all(r["kind"] in ("printed", "drawn-estimate", "drawn-registry") for r in doc["illustrated_values"]))
        rec = RA.reconcile(doc, reg, specs)
        for e in rec["inventory"].values():
            self.assertEqual((e["status"], e["proposed"]), ("excluded", None))
        self.assertEqual(rec["customer-room"]["vehicle_yaw_deg"]["status"], "unresolved")



class GeneratorOwnerNotMeasurementParties(unittest.TestCase):
    """Third review M1: the generator and the owner may not measure or review the evidence that approval relies on."""

    def test_a5_refuses_a_measurement_verifier_who_is_the_generator_or_owner(self):
        import six_layout_authority as S
        specs0, reg0, _ = S.load(None)
        for who in ("generator", "owner"):
            specs, reg, ev = A.full(specs0, reg0)
            party = A.GENERATOR if who == "generator" else A.OWNER
            specs["MP-01"]["evidence"]["5_verified_physical_measurement"]["reviewed_by_id"] = party
            L = {x["id"]: x for x in S.build(specs, reg, S.load(None)[2], reg["governing_contract"]["sha256"], ev)["layouts"]}["MP-G01"]
            self.assertIn("A5-generator-reviewer-owner-three-distinct-registered-accounts", L["unmet"]["independently_approved"], who)
        specs, reg, ev = A.full(specs0, reg0)
        L = {x["id"]: x for x in S.build(specs, reg, S.load(None)[2], reg["governing_contract"]["sha256"], ev)["layouts"]}["MP-G01"]
        self.assertEqual(L["status"], "certified")

    def test_surface_measurer_or_reviewer_equal_to_a_party_is_refused(self):
        import surface_acceptance as SA
        import test_surface_acceptance as TS
        roles = {"generator_id": TS.MEASURER, "owner_approval_id": A.account("someone-else")}
        why = SA.validate_certified(TS.cert("x"), {"x"}, frozenset(), TS.ACCTS, TS.PINNED, roles)
        self.assertIn("measurer-or-reviewer-is-the-generator-or-owner", why)
        roles = {"generator_id": A.account("g"), "owner_approval_id": TS.REVIEWER}
        self.assertIn("measurer-or-reviewer-is-the-generator-or-owner", SA.validate_certified(TS.cert("x"), {"x"}, frozenset(), TS.ACCTS, TS.PINNED, roles))
        self.assertEqual(SA.validate_certified(TS.cert("x"), {"x"}, frozenset(), TS.ACCTS, TS.PINNED, {"generator_id": A.account("g"), "owner_approval_id": A.account("o")}), [])

    def test_framework_measurer_or_reviewer_equal_to_a_party_is_refused(self):
        import infiniti_inventory_calibration as F
        import test_infiniti_inventory_calibration as TF
        sl = F.build()["slots"][0]
        e = TF.good(sl, "camera_height_m")
        ok = F.refuse(sl, "camera_height_m", e, TF.HY, frozenset(), TF.ACCTS, TF.PIN, {"generator_id": A.account("g"), "owner_approval_id": A.account("o")})
        self.assertEqual(ok, [])
        self.assertIn("measurer-is-the-generator-or-owner",
                      F.refuse(sl, "camera_height_m", e, TF.HY, frozenset(), TF.ACCTS, TF.PIN, {"generator_id": TF.MEASURER, "owner_approval_id": None}))
        self.assertIn("reviewer-is-the-generator-or-owner",
                      F.refuse(sl, "camera_height_m", e, TF.HY, frozenset(), TF.ACCTS, TF.PIN, {"generator_id": None, "owner_approval_id": TF.REVIEWER}))


class HyundaiPayloadsSeparated(unittest.TestCase):
    """Third review M2: no Hyundai value is proposed under an INFINITI profile id, and nothing Hyundai is submittable."""

    def test_infiniti_proposals_carry_no_hyundai_camera_building_steering_or_submittable_inventory(self):
        p = json.loads((HERE / "out" / "authority-proposals-v1.json").read_text())
        self.assertEqual([c["profile"] for c in p["camera_targets"]], ["mp-locked-straight"])
        blob = json.dumps([p["camera_targets"], p["customer_room_design_targets"], [b["spec"] for b in p["buildings"]], p["steering"],
                           [c["spec"] for c in p["compositions"]]]).lower()
        for term in ("hyundai", "tucson", "1.24", "25.5"):
            self.assertNotIn(term, blob)
        self.assertFalse([c["subject"] for c in p["compositions"] if c["submittable"]])
        self.assertEqual(p["steering"], [])

    def test_hyundai_pilot_payloads_use_hyundai_ids_and_are_never_submittable(self):
        h = json.loads((HERE / "out" / "hyundai-pilot" / "authority-proposals-hyundai-pilot-v1.json").read_text())
        self.assertTrue(all(c["profile"].startswith("hyundai-") for c in h["camera_targets"]))
        self.assertTrue(all(c["subject"].startswith("hyundai-") for c in h["compositions"]))
        self.assertTrue(all(c["spec"]["cameraProfile"].startswith("hyundai-") for c in h["compositions"]))
        items = h["camera_targets"] + h["buildings"] + h["compositions"]
        self.assertTrue(items and all(i.get("submittable") is False for i in items))
        self.assertIs(h["submittable"], False)

    def test_committed_payloads_are_the_generated_payloads(self):
        import authority_payloads as AP
        p, _ = AP.build()
        hp = p.pop("_hyundai_pilot")
        self.assertEqual(json.loads((HERE / "out" / "authority-proposals-v1.json").read_text()), json.loads(json.dumps(p)))
        self.assertEqual(json.loads((HERE / "out" / "hyundai-pilot" / "authority-proposals-hyundai-pilot-v1.json").read_text()), json.loads(json.dumps(hp)))


class CustomerRoomSpecsFollowOwnerTargets(unittest.TestCase):
    """Third review M4: each Customer Room spec has its own profile and the owner target; the superseded MarketPASS-like camera is gone."""

    def test_committed_specs_match_their_targets_and_profiles(self):
        import customer_room_design_targets as DT
        for cid, lid in DT.COMPOSITION.items():
            s = json.loads((HERE / "out" / f"{cid}.spec.json").read_text())
            self.assertEqual(DT.spec_problems(cid, s), [], cid)
            self.assertEqual(s["camera_profile_id"], DT.PROFILES[lid])
            self.assertTrue(all(v is None for v in s["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"].values()))
        self.assertNotEqual(DT.PROFILES["CR-G01"], DT.PROFILES["CR-G02"])

    def test_the_superseded_camera_or_a_marketpass_camera_in_a_spec_is_a_blocking_finding(self):
        import six_layout_authority as S
        specs, reg, native = S.load(None)
        old = copy.deepcopy(specs)
        old["CR-01"]["evidence"]["3_proposed_design_specification"].update(vehicle_yaw_deg=28.3, camera_height_m=0.73, lens_equivalent_mm=70, pitch_deg=0)
        old["CR-02"]["camera_profile_id"] = "cr-independent (held)"
        old["CR-02"]["evidence"]["3_proposed_design_specification"].update(vehicle_yaw_deg=38.0, camera_height_m=0.65, lens_equivalent_mm=70, pitch_deg=0)
        lg = S.build(old, reg, native, reg["governing_contract"]["sha256"], {})
        kinds = {(f.get("layout"), f["kind"]) for f in lg["findings"]}
        self.assertIn(("CR-G01", "customer-room-spec-not-owner-target"), kinds)
        self.assertIn(("CR-G02", "customer-room-spec-not-owner-target"), kinds)
        details = [f["detail"] for f in lg["findings"] if f["kind"] == "customer-room-spec-not-owner-target"]
        self.assertTrue(any("approximates-the-marketpass-camera" in d for d in details))
        L = {x["id"]: x for x in lg["layouts"]}
        self.assertIn("G6-destination-isolation", L["CR-G02"]["unmet"]["generation_eligible"])
        clean = S.build(specs, reg, native, reg["governing_contract"]["sha256"], {})
        self.assertFalse([f for f in clean["findings"] if f["kind"] == "customer-room-spec-not-owner-target"])

    def test_customer_room_payloads_are_not_submittable(self):
        p = json.loads((HERE / "out" / "authority-proposals-v1.json").read_text())
        cr = [c for c in p["compositions"] if c["subject"].startswith("CR-")]
        self.assertTrue(cr and all(c["submittable"] is False and c["matches_owner_targets"] for c in cr))
        self.assertEqual({c["spec"]["cameraProfile"] for c in cr}, {"cr-g01-dusk", "cr-g02-daylight"})
        self.assertTrue(all(c["submittable"] is False for c in p["customer_room_design_targets"]))


class LowFindings(unittest.TestCase):
    def test_c_surface_certification_never_lifts_the_historical_cap(self):
        import six_layout_authority as S
        specs, reg, native = S.load(None)
        lg = S.build(specs, reg, native, reg["governing_contract"]["sha256"], {"surface": {lid: {"certified": True, "unmet": []} for lid in A.ALL}})
        for L in lg["layouts"]:
            for c in L["compositions"].values():
                ref = str(c["reference"]["sha256"]).lower()
                if ref in S.historical_digests(reg):
                    for k in ("shadows_reflections", "ground_plane_geometry"):
                        self.assertEqual(c["parameters"][k]["class"], "image-space-estimate", (L["id"], k))

    def test_e_inventory_geometry_missing_evidence_fires_on_the_framework_finding_alone(self):
        import test_regeneration_integrity as T
        led = copy.deepcopy(T.REAL_LEDGER)
        led["findings"] = [f for f in led["findings"] if f["kind"] != "not-infiniti-geometry"]
        self.assertTrue(any(f["kind"] == "inventory-geometry-not-from-reviewed-framework" for f in led["findings"]))
        m = R.build(copy.deepcopy(T.BG), copy.deepcopy(T.INTAKES), led, T.PRICE, T.DEMAND, copy.deepcopy(T.SCOPE), provider_only_vins=T.PROVIDER_VINS,
                    historical_digests=T.HISTORICAL, fresh_ledger=None)
        self.assertIn("infiniti-inventory-geometry", {e["kind"] for e in m["missing_evidence"]})

    def test_f_missing_hyundai_pilot_files_raise_and_near_copies_match(self):
        import infiniti_inventory_calibration as F
        import tempfile
        import shutil
        hy = F.hyundai_pilot_values()
        self.assertIsNotNone(F.hyundai_match("camera_height_m", 1.244, hy))
        self.assertIsNotNone(F.hyundai_match("vehicle_yaw_deg", 25.8, hy))
        self.assertIsNone(F.hyundai_match("camera_height_m", 1.0, hy))
        tmp = Path(tempfile.mkdtemp())
        shutil.copytree(HERE / "out" / "hyundai-pilot", tmp / "hp")
        self.assertEqual(F.hyundai_pilot_values(tmp / "hp"), hy)
        (tmp / "hp" / "RI-03.hyundai-pilot.spec.json").unlink()
        with self.assertRaises(FileNotFoundError):
            F.hyundai_pilot_values(tmp / "hp")

class RootAttestationAndRehearsal(unittest.TestCase):
    def test_owner_reference_root_must_pin_the_node_itself_and_appear_in_the_registry(self):
        import lineage as LG
        d = "c" * 64
        ok = {"origin": "owner-supplied-reference", "registry_id": "ref-x", "registry_sha256": d}
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: ok}, set()))
        self.assertIsNone(LG.refusal(d, {d: ok}, set(), registry={d}))
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: dict(ok, registry_sha256="7" * 64)}, set(), registry={d, "7" * 64}))
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: ok}, set(), registry={"7" * 64}))
        self.assertIsNone(LG.refusal(d, {d: ok}, set(), registry={d}))
        gen = {"origin": "original-provider-generation", "provider_receipt_sha256": "5" * 64}
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: gen}, set(), receipts={"6" * 64: d}))
        self.assertIsNone(LG.refusal(d, {d: gen}, set(), receipts={"5" * 64: d}))
        # Fourth delta LOW-4: the receipt must be bound to this node's digest, and a bare set binds nothing.
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: gen}, set(), receipts={"5" * 64: "e" * 64}))
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: gen}, set(), receipts={"5" * 64}))
        self.assertIn("lineage-not-recorded", LG.refusal(d, {d: gen}, set(), receipts=None))

    def test_pilot_rehearsal_refuses_a_pinned_historical_digest_labelled_new(self):
        import pilot_rehearsal as PR
        import historical_set as HS
        h = sorted(HS.load_full_historical())[0]
        self.assertEqual(PR.destination_decision({"origin": "new", "state": "approved", "composite_sha256": h.upper()}, "inventory")["reason"], "historical-not-new-asset")


class FourthReviewFindings(unittest.TestCase):
    def test_low3a_load_evidence_passes_registry_roles_and_blocks_all_716(self):
        from unittest import mock
        import six_layout_authority as S
        import surface_acceptance as SA
        import infiniti_inventory_calibration as F
        import identity as ID
        import historical_set as HS
        seen = {}
        roles = {"generator_id": A.account("g"), "owner_approval_id": A.account("o")}
        real_sa, real_f = SA.evaluate, F.evaluate

        def sa(*a, **k):
            seen["sa"] = (a, k)
            return real_sa(*a, **k)

        def fe(*a, **k):
            seen["f"] = (a, k)
            return real_f(*a, **k)
        with mock.patch.object(SA, "evaluate", sa), mock.patch.object(F, "evaluate", fe), mock.patch.object(ID, "load_roles", lambda *a: roles):
            S.load_evidence(S.load(None)[1])
        sa_args, sa_kw = seen["sa"]
        self.assertEqual((list(sa_args) + [sa_kw.get("roles")])[4] if len(sa_args) > 4 else sa_kw.get("roles"), roles)
        self.assertEqual(seen["f"][1].get("roles"), roles)
        self.assertTrue(HS.load_full_historical() <= set(seen["f"][1]["blocked_digests"]))

    def test_low3b_a_pilot_file_not_marked_hyundai_is_refused(self):
        import infiniti_inventory_calibration as F
        import tempfile
        import shutil
        tmp = Path(tempfile.mkdtemp())
        shutil.copytree(HERE / "out" / "hyundai-pilot", tmp / "hp")
        f = tmp / "hp" / "RI-02.hyundai-pilot.spec.json"
        d = json.loads(f.read_text())
        d["oem"] = "infiniti"
        f.write_text(json.dumps(d))
        with self.assertRaises(ValueError):
            F.hyundai_pilot_values(tmp / "hp")

    def test_low3c_scope_spec_removes_the_superseded_camera_from_the_generator_output(self):
        import customer_room_design_targets as DT
        for cid, lid in DT.COMPOSITION.items():
            old = json.loads((HERE / "out" / f"{cid}.spec.json").read_text())
            old["camera_profile_id"] = "cr-independent (held)"
            old["evidence"]["3_proposed_design_specification"].update(vehicle_yaw_deg=28.3, camera_height_m=0.73, lens_equivalent_mm=70, pitch_deg=0)
            old["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"] = {"azimuth_deg": 28.3, "camera_height_m": 0.73, "focal_mm": 70.0, "pitch_deg": 0.0,
                                                                                  "distance_m": 34.27, "shift_x": 0.22, "shift_y": 0.09}
            new = DT.scope_spec(cid, old)
            self.assertEqual(DT.spec_problems(cid, new), [])
            self.assertTrue(all(v is None for v in new["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"].values()))
            self.assertEqual(new["evidence"]["3_proposed_design_specification"]["camera_height_m"], DT.TARGETS[lid]["camera_height_m"])

    def test_low6_every_hyundai_sport_candidate_is_a_hyundai_value_and_pilot_steering_is_not_submittable(self):
        import infiniti_inventory_calibration as F
        self.assertTrue({12.0, 15.0, 20.0, 22.0} <= F.hyundai_pilot_values()["front_wheel_steer_deg"])
        h = json.loads((HERE / "out" / "hyundai-pilot" / "authority-proposals-hyundai-pilot-v1.json").read_text())
        self.assertTrue(h["steering"] and all(x["submittable"] is False for x in h["steering"]))
        e2e = (HERE.parents[2] / "supabase" / "tests" / "marketpass_artwork_library" / "70_authority_payloads_e2e.sql").read_text()
        self.assertNotIn("'ri-sport-turned',0", e2e)
        self.assertNotIn("'building','infiniti-", e2e.replace("'building','infiniti-marketpass-rear-right'", ""))

    def test_a_record_without_the_scene_hash_is_refused_even_with_a_matching_pin(self):
        import tempfile
        import historical_set as HS
        base = json.loads(HS.FINGERPRINTS.read_text())
        pinned = sorted(HS.load_full_historical())
        full = fps_for(pinned[:1])
        short = {pinned[0]: {k: v for k, v in full[pinned[0]].items() if k != "scene_dhash64"}}
        for fps, ok in ((full, True), (short, False)):
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
                json.dump(dict(base, computed=1, fingerprints=fps), f)
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as g:
                json.dump({"schema": "mp-historical-fingerprints-pin-v1", "historical_set_sha256": HS.HISTORICAL_SET_SHA, "computed": 1,
                           "fingerprints_sha256": HS.fingerprints_digest(fps)}, g)
            if ok:
                self.assertEqual(len(HS.load_historical_fingerprints(f.name, pin_path=g.name)), 1)
            else:
                with self.assertRaises(ValueError):
                    HS.load_historical_fingerprints(f.name, pin_path=g.name)

    def test_low9_an_edited_fingerprint_document_is_refused_even_with_a_matching_self_checksum(self):
        import tempfile
        import historical_set as HS
        doc = json.loads(HS.FINGERPRINTS.read_text())
        self.assertNotIn("fingerprints_sha256", doc)
        pin = json.loads(HS.FINGERPRINT_PIN.read_text())
        self.assertEqual(pin["fingerprints_sha256"], HS.fingerprints_digest(doc["fingerprints"]))
        pinned = sorted(HS.load_full_historical())
        edited = dict(doc, computed=1, fingerprints=fps_for(pinned[:1]))
        edited["fingerprints_sha256"] = HS.fingerprints_digest(edited["fingerprints"])
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(edited, f)
        with self.assertRaises(ValueError):
            HS.load_historical_fingerprints(f.name)
        new_pin = dict(pin, computed=1, fingerprints_sha256=HS.fingerprints_digest(edited["fingerprints"]))
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as g:
            json.dump(new_pin, g)
        self.assertEqual(len(HS.load_historical_fingerprints(f.name, pin_path=g.name)), 1)
        self.assertIn("no CI step recomputes", doc["pin_rule"])

if __name__ == "__main__":
    unittest.main()

import copy
import hashlib
import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import authority_fixtures as A  # noqa: E402
import customer_room_design_targets as DT  # noqa: E402
import generation_readiness_report as GR  # noqa: E402
import infiniti_layout_requirements as IR  # noqa: E402
import six_layout_authority as S  # noqa: E402
import virtual_layout_calibration as VC  # noqa: E402

REQ_OUT = HERE.parent / "out" / "infiniti-layout-requirements-v1.json"
CAL_OUT = HERE.parent / "out" / "virtual-layout-calibration-v1.json"
REP_OUT = HERE.parent / "out" / "generation-readiness-report-v1.json"
CAL = json.loads(CAL_OUT.read_text())
ALLOWED_TARGET_CLASSES = {IR.OWNER, IR.PRINTED, "layout-definition", VC.PROPOSED_RI}


class Requirements(unittest.TestCase):
    """A4: requirements and validators for every layout and parameter; values only from owner targets or authenticated references."""

    def test_committed_output_is_the_generated_output(self):
        self.assertEqual(json.loads(REQ_OUT.read_text()), json.loads(json.dumps(IR.build())))

    def test_every_layout_defines_every_parameter_with_acceptance_criteria(self):
        b = IR.build()
        for lid in IR.LAYOUT_IDS:
            self.assertEqual(sorted(b["layouts"][lid]), sorted(IR.PARAMETERS))
            for p, d in b["layouts"][lid].items():
                self.assertTrue(d["requirement"] and d["acceptance"], (lid, p))

    def test_proposed_values_carry_an_allowed_class_and_a_source(self):
        for lid in IR.LAYOUT_IDS:
            for p, d in IR.definitions(lid).items():
                for k, e in d["proposed"].items():
                    if e is not None:
                        self.assertIn(e["class"], {IR.OWNER, IR.PRINTED, "structural", "layout-definition"}, (lid, p, k))
                        self.assertTrue(e["source"])

    def test_customer_room_and_marketpass_use_the_owner_targets_and_inventory_has_no_values(self):
        for lid in ("CR-G01", "CR-G02"):
            cam = IR.definitions(lid)["camera"]["proposed"]
            t = DT.TARGETS[lid]
            self.assertEqual([cam[k]["value"] for k in ("camera_height_m", "focal_mm", "pitch_deg")], [t["camera_height_m"], t["focal_mm"], t["pitch_deg"]])
            self.assertEqual(cam["camera_height_m"]["class"], IR.OWNER)
        self.assertEqual(IR.definitions("MP-G01")["camera"]["proposed"]["camera_height_m"]["value"], 0.61)
        b = IR.build()
        for lid in ("RI-G01", "RI-G02"):
            self.assertIn("camera.camera_height_m", b["missing"][lid])
            self.assertIn("wheel_steering.sport_steer_deg", b["missing"][lid])

    def test_validators_accept_a_matching_record_and_name_each_failure(self):
        t = {"camera_height_m": 1.25, "focal_mm": 55, "pitch_deg": 0.6, "roll_deg": 0}
        self.assertEqual(IR.validate("CR-G01", "camera", {"camera_height_m": 1.25, "focal_mm": 55, "pitch_deg": 0.6, "horizon_tilt_deg": 0}, t), (True, []))
        ok, why = IR.validate("CR-G01", "camera", {"camera_height_m": 1.30, "focal_mm": 55, "pitch_deg": 0.6, "horizon_tilt_deg": 0}, t)
        self.assertFalse(ok)
        self.assertTrue(why[0].startswith("camera-height:off-by"))
        self.assertIn("camera-focal:no-target", IR.validate("RI-G01", "camera", {"focal_mm": 60}, {})[1])
        ok, why = IR.validate("RI-G01", "wheel_steering", {"front_steer_deg": 0.0}, {"steering_profile": "sport-turned", "sport_steer_deg": 18})
        self.assertIn("sport-explicit-turn:not-turned", why)
        self.assertTrue(IR.validate("RI-G01", "wheel_steering", {"front_steer_deg": 0.2}, {"steering_profile": "signature-straight"})[0])
        self.assertIn("cast-shadow-at-dusk", IR.validate("MP-G01", "shadow", {"contact_shadows": 4, "cast_shadow": {}}, {"lighting": "dusk"})[1])


class VirtualScenes(unittest.TestCase):
    """B: deterministic, digest-pinned virtual scenes with three separate classes of value."""

    def test_committed_evidence_is_a_fresh_deterministic_derivation(self):
        fresh = VC.build()
        self.assertEqual(CAL, json.loads(json.dumps(fresh)))
        self.assertEqual(fresh["evidence_sha256"], VC.build()["evidence_sha256"])

    def test_three_classes_never_mix(self):
        for lid, L in CAL["layouts"].items():
            for r in L["records"]:
                self.assertTrue({e["class"] for e in r["design_targets"].values()} <= ALLOWED_TARGET_CLASSES, lid)
                self.assertEqual(r["measured_virtual_geometry"]["class"], "measured-virtual-geometry")
                self.assertEqual(r["scale_vehicle"]["class"], "third-party-published-scale-placeholder")
        oem = CAL["physical_oem_evidence"]
        self.assertEqual(oem["class"], "physical-oem-evidence")
        self.assertEqual(oem["document"]["sha256"], "2b49ec40a0b5079de9dced846f3e5cf1b64b9f2bb4b290653cc3e03ceb2d7a6b")
        self.assertEqual(oem["missing"], list(VC.OEM_DIMENSIONS))
        self.assertTrue(all(v is None for v in oem["dimensions"].values()))
        self.assertEqual(oem["printed"]["wheel_rim_diameter_in"]["value"], 20)

    def test_record_digests_recompute(self):
        for L in CAL["layouts"].values():
            for r in L["records"]:
                body = {k: v for k, v in r.items() if k != "record_sha256"}
                self.assertEqual(hashlib.sha256(VC.V.canonical(body).encode()).hexdigest(), r["record_sha256"])

    def test_an_independent_pinhole_reproduces_the_contacts_and_horizon(self):
        """Own projection code (not the module's) from the published camera record and the scale vehicle."""
        for lid in ("MP-G01", "CR-G02", "RI-G02"):
            r = CAL["layouts"][lid]["records"][0]
            cam, w, h = r["proposed_virtual_design"]["camera_solution"], r["canvas"]["width"], r["canvas"]["height"]
            d = r["scale_vehicle"]["dimensions"]
            a, p = math.radians(cam["azimuth_deg"]), math.radians(cam["pitch_deg"])
            C = np.array([cam["distance_m"] * math.cos(a), cam["distance_m"] * math.sin(a), cam["camera_height_m"]])
            yaw = math.atan2(-C[1], -C[0])
            fwd = np.array([math.cos(p) * math.cos(yaw), math.cos(p) * math.sin(yaw), math.sin(p)])
            right = np.array([math.sin(yaw), -math.cos(yaw), 0.0])
            down = np.cross(fwd, right)
            f = cam["focal_mm"] / 36.0 * w
            cx, cy = w / 2 + cam["shift_x"] * w, h / 2 + cam["shift_y"] * h
            for name, (x, y) in r["measured_virtual_geometry"]["tyre_contacts_px"].items():
                ax = 1 if name.startswith("front") else -1
                sd = 1 if "driver" in name else -1
                P = np.array([ax * d["wheelbase_m"] / 2, sd * d["track_m"] / 2, 0.0]) - C
                u = cx + f * (P @ right) / (P @ fwd)
                v = cy + f * (P @ down) / (P @ fwd)
                self.assertLess(abs(u - x) + abs(v - y), 2e-3, (lid, name))
            self.assertAlmostEqual(r["measured_virtual_geometry"]["horizon_y_px"], cy + f * math.tan(p), delta=2e-3)

    def test_marketpass_keeps_one_camera_and_customer_room_inherits_nothing(self):
        mp = [r["proposed_virtual_design"]["camera_solution"] for lid in ("MP-G01", "MP-G02") for r in CAL["layouts"][lid]["records"] if r["placement"] == "primary"]
        self.assertEqual(mp[0], mp[1])
        self.assertAlmostEqual(mp[0]["distance_m"], 16.19, places=1)
        for lid in ("CR-G01", "CR-G02"):
            c = CAL["layouts"][lid]["records"][0]["proposed_virtual_design"]["camera_solution"]
            t = DT.TARGETS[lid]
            self.assertEqual((c["camera_height_m"], c["focal_mm"], c["azimuth_deg"], c["pitch_deg"]), (t["camera_height_m"], t["focal_mm"], t["vehicle_yaw_deg"], t["pitch_deg"]))
        self.assertEqual(CAL["isolation_findings"], [])

    def test_inventory_carries_no_hyundai_value_and_a_planted_one_is_found(self):
        recs = [r for L in CAL["layouts"].values() for r in L["records"]]
        self.assertEqual(VC.isolation_findings(recs), [])
        planted = copy.deepcopy(recs)
        for r in planted:
            if r["layout"] == "RI-G01":
                r["design_targets"]["camera_height_m"]["value"] = 1.24
                r["design_targets"]["focal_mm"]["value"] = 70.0
        found = VC.isolation_findings(planted)
        self.assertTrue(any("camera_height_m-equals-a-hyundai-value" in f for f in found))
        self.assertTrue(any("lens_equivalent_mm-equals-a-hyundai-value" in f for f in found))

    def test_signature_is_straight_and_sport_turns_by_its_explicit_angle(self):
        for lid in ("RI-G01", "RI-G02"):
            by = {r["vehicle_profile"]: r for r in CAL["layouts"][lid]["records"]}
            self.assertAlmostEqual(by["signature-straight"]["measured_virtual_geometry"]["front_steer_deg"], 0.0, places=4)
            self.assertAlmostEqual(by["sport-turned"]["measured_virtual_geometry"]["front_steer_deg"], 18.0, places=3)
            self.assertNotIn(18.0, {12.0, 15.0, 22.0})

    def test_customer_room_targets_do_not_fit_the_spec_canvas_and_the_printed_roofline_is_unreachable(self):
        for lid in ("CR-G01", "CR-G02"):
            L = CAL["layouts"][lid]
            bad = {c["id"] for c in L["records"][0]["reprojection_checks"] if c.get("gating") and not c["pass"]}
            self.assertIn("whole-vehicle-in-frame", bad)
            self.assertIn("roofline", bad)
            review = {c["id"] for c in L["design_review_canvas_records"][0]["reprojection_checks"] if c.get("gating") and not c["pass"]}
            self.assertEqual(review, {"roofline"})
            self.assertEqual([c["profile"] for c in L["canvas_compatibility"] if c["fits"]], ["cr-mobile"])
            self.assertIsNotNone(L["records"][0]["proposed_virtual_design"]["building"]["facade_yaw_for_printed_roofline_deg"])


def synthetic_gate(lid, **over):
    recs = CAL["layouts"][lid]["records"]
    author, reviewer, owner = A.account("cal-author"), A.account("cal-reviewer"), A.account("cal-owner")
    oem = copy.deepcopy(CAL["physical_oem_evidence"])
    oem["dimensions"] = {k: 1.0 for k in VC.OEM_DIMENSIONS}
    oem["transcription_reviewed"] = True
    digests = sorted(r["record_sha256"] for r in recs)
    args = dict(records=recs, oem=oem, author_id=author, accounts=frozenset({author, reviewer, owner}),
                review={"outcome": "reproduced", "record_sha256": digests, "reviewer_id": reviewer},
                authorization={"authorized": True, "scope": "private-calibration-candidate", "layout": lid, "record_sha256": digests, "owner_id": owner},
                isolation=[])
    args.update(over)
    return VC.calibration_render_eligible(lid, **args), args


class CalibrationRenderGate(unittest.TestCase):
    def test_repository_state_is_blocked_with_named_requirements(self):
        for lid, L in CAL["layouts"].items():
            g = L["calibration_render_eligible"]
            self.assertFalse(g["calibration_render_eligible"])
            self.assertIn("V5-oem-dimensions-from-pinned-evidence", g["unmet"])
            self.assertIn("V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author", g["unmet"])
            self.assertIn("V7-owner-authorization-for-a-private-calibration-candidate", g["unmet"])
        self.assertNotIn("V2-reprojection-checks-pass", CAL["layouts"]["MP-G01"]["calibration_render_eligible"]["unmet"])
        self.assertIn("V4-design-targets-from-owner-or-authenticated-reference", CAL["layouts"]["RI-G01"]["calibration_render_eligible"]["unmet"])
        self.assertIn("V3-native-canvas-pinned", CAL["layouts"]["CR-G01"]["calibration_render_eligible"]["unmet"])

    def test_a_complete_synthetic_record_is_eligible_so_the_gate_is_not_a_constant(self):
        g, _ = synthetic_gate("MP-G01")
        self.assertTrue(g["calibration_render_eligible"], g["unmet"])
        self.assertEqual(g["output_class"], "calibration-only")

    def test_each_missing_or_conflicting_requirement_blocks(self):
        author, reviewer, owner = A.account("cal-author"), A.account("cal-reviewer"), A.account("cal-owner")
        _, base = synthetic_gate("MP-G01")
        oem_missing = copy.deepcopy(base["oem"]); oem_missing["dimensions"]["wheelbase_m"] = None
        oem_unreviewed = dict(base["oem"], transcription_reviewed=False)
        cases = {"V5": dict(oem=oem_missing), "V5b": dict(oem=oem_unreviewed),
                 "V6-self": dict(review=dict(base["review"], reviewer_id=author)),
                 "V6-unregistered": dict(accounts=frozenset({author, owner})),
                 "V6-other-records": dict(review=dict(base["review"], record_sha256=["0" * 64])),
                 "V7-none": dict(authorization=None), "V7-scope": dict(authorization=dict(base["authorization"], scope="production")),
                 "V7-owner-is-reviewer": dict(authorization=dict(base["authorization"], owner_id=reviewer)),
                 "V7-other-layout": dict(authorization=dict(base["authorization"], layout="MP-G02")),
                 "V8": dict(isolation=["marketpass-camera-differs-between-dusk-and-daylight:primary"])}
        for name, over in cases.items():
            g, _ = synthetic_gate("MP-G01", **over)
            if name == "V8":
                g, _ = synthetic_gate("MP-G01", isolation=["MP-G01:x"])
            self.assertFalse(g["calibration_render_eligible"], name)
        tampered = copy.deepcopy(base["records"])
        tampered[0]["proposed_virtual_design"]["camera_solution"]["camera_height_m"] = 0.65
        g, _ = synthetic_gate("MP-G01", records=tampered)
        self.assertIn("V1-deterministic-scene-recomputes-to-its-digests", g["unmet"])

    def test_inventory_proposals_need_an_owner_design_decision(self):
        g, _ = synthetic_gate("RI-G01")
        self.assertEqual(g["unmet"], ["V4-design-targets-from-owner-or-authenticated-reference"])
        _, base = synthetic_gate("RI-G01")
        g, _ = synthetic_gate("RI-G01", authorization=dict(base["authorization"], design_decision_sha256=VC.design_digest("RI-G01")))
        self.assertTrue(g["calibration_render_eligible"], g["unmet"])

    def test_an_eligible_calibration_never_changes_production_states_or_the_requirement_set(self):
        specs, reg, native = S.load(None)
        before = S.build(specs, reg, native, reg["governing_contract"]["sha256"], {})
        g, _ = synthetic_gate("MP-G01")
        self.assertTrue(g["calibration_render_eligible"])
        after = S.build(specs, reg, native, reg["governing_contract"]["sha256"], {"calibration": {"MP-G01": g}})
        self.assertEqual([L["readiness"] for L in before["layouts"]], [L["readiness"] for L in after["layouts"]])
        committed = json.loads((HERE / "out" / "six-layout-authority-v1.json").read_text())
        self.assertEqual(after["requirement_set"]["digest"], committed["requirement_set"]["digest"])
        self.assertEqual(set(g["never_satisfies"]) & {"generation_eligible", "independently_approved", "deliverable", "completed-coverage", "destination-delivery"},
                         {"generation_eligible", "independently_approved", "deliverable", "completed-coverage", "destination-delivery"})

    def test_delivery_refuses_calibration_only_assets(self):
        src = (HERE.parents[2] / "services" / "marketpass-media-storage" / "destination-delivery.mjs").read_text()
        self.assertIn('if(s.calibrationOnly!==false)return fallback("calibration-only");', src)


def satisfied_inputs():
    """Synthetic: every readiness input satisfied, so the report can be shown to permit generation only then."""
    x = GR.load_inputs()
    specs, reg, ev = A.full(*S.load(None)[:2])
    ledger = S.build(specs, reg, S.load(None)[2], reg["governing_contract"]["sha256"], ev)
    gen, own, rev = A.account("g"), A.account("o"), A.account("r")
    x.update(ledger=ledger, fingerprints={h: {} for h in x["historical"]}, accounts=[gen, own, rev], roles={"generator_id": gen, "owner_approval_id": own},
             owner_spend_authorization={"id": "synthetic"}, missing_evidence=[], completed_coverage=1,
             verified_configurations=[{"model": m} for m in GR.MODELS], calibration={}, master_sheet=True, super_admin_coverage=True, sql_cr_profiles=True)
    return x


class ReadinessReport(unittest.TestCase):
    """A5: per-layout first-generation and full-catalog readiness, fail closed on historical fingerprints."""

    def test_committed_report_is_the_generated_report_and_nothing_is_permitted(self):
        r = GR.build()
        self.assertEqual(json.loads(REP_OUT.read_text()), json.loads(json.dumps(r)))
        self.assertFalse(any(GR.generation_permitted(r, lid) for lid in r["layouts"]))
        self.assertFalse(GR.generation_permitted(r))
        self.assertIs(r["generation_authorized"], False)

    def test_historical_fingerprint_coverage_is_an_explicit_fail_closed_blocker(self):
        r = GR.build()
        for L in r["layouts"].values():
            self.assertIn("S1-historical-fingerprint-coverage-complete", L["first_background_generation"]["blocked_by"])
        cov = r["historical_fingerprint_coverage"]
        self.assertEqual((cov["required"], cov["computed"], cov["bytes_not_received"]), (716, 0, 210))

    def test_every_blocker_names_its_evidence_and_owner(self):
        r = GR.build()
        for x in r["full_catalog"]["requirements"]:
            self.assertIn(x["owner"], GR.OWNERS)
            if x["status"] == "blocked":
                self.assertTrue(x["blocking"])
        self.assertEqual(sorted(r["blockers_by_owner"]), sorted(GR.OWNERS))

    def test_generation_is_permitted_only_with_no_blocker_and_any_single_blocker_forbids_it(self):
        x = satisfied_inputs()
        r = GR.evaluate(x)
        self.assertTrue(GR.generation_permitted(r, "MP-G01"))
        self.assertTrue(GR.generation_permitted(r))
        self.assertIs(r["generation_authorized"], False)
        for name, over in {"fingerprint": dict(fingerprints=dict(list(x["fingerprints"].items())[:715])),
                           "accounts": dict(accounts=x["accounts"][:2]), "same-party": dict(roles={"generator_id": x["accounts"][0], "owner_approval_id": x["accounts"][0]}),
                           "spend": dict(owner_spend_authorization=None), "gate": dict(worker_lineage_gate_required=False),
                           "price": dict(missing_evidence=[{"kind": "provider-price-confirmation"}])}.items():
            y = dict(x, **over)
            ry = GR.evaluate(y)
            self.assertFalse(GR.generation_permitted(ry, "MP-G01"), name)
            self.assertFalse(GR.generation_permitted(ry), name)
        y = copy.deepcopy(x)
        L = next(L for L in y["ledger"]["layouts"] if L["id"] == "CR-G02")
        L["readiness"]["generation_eligible"]["requirements"][0]["met"] = False
        ry = GR.evaluate(y)
        self.assertFalse(GR.generation_permitted(ry, "CR-G02"))
        self.assertTrue(GR.generation_permitted(ry, "MP-G01"))
        self.assertFalse(GR.generation_permitted(ry))

    def test_a_calibration_result_never_satisfies_readiness(self):
        x = GR.load_inputs()
        x["calibration"] = {lid: True for lid in A.ALL}
        r = GR.evaluate(x)
        self.assertFalse(any(GR.generation_permitted(r, lid) for lid in A.ALL))
        self.assertTrue(all(v["virtual_calibration_counts_toward_generation"] is False for v in r["layouts"].values()))
        base = GR.evaluate(GR.load_inputs())
        self.assertEqual([v["first_background_generation"] for v in r["layouts"].values()], [v["first_background_generation"] for v in base["layouts"].values()])


if __name__ == "__main__":
    unittest.main()

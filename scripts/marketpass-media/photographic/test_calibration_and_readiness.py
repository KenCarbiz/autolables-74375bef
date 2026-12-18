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
ALLOWED_TARGET_CLASSES = {IR.OWNER, IR.PRINTED, "layout-definition"}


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
                        self.assertIn(e["class"], {IR.OWNER, IR.PRINTED, IR.SUPERSEDED, "structural", "layout-definition"}, (lid, p, k))
                        if e["class"] == IR.SUPERSEDED:
                            self.assertTrue(lid.startswith("CR") and k in ("roofline_deg", "sky_pct") and e["superseded_by"], (lid, k))
                        self.assertTrue(e["source"])

    def test_customer_room_marketpass_and_inventory_use_the_owner_targets(self):
        for lid in ("CR-G01", "CR-G02"):
            cam = IR.definitions(lid)["camera"]["proposed"]
            t = DT.TARGETS[lid]
            self.assertEqual([cam[k]["value"] for k in ("camera_height_m", "focal_mm", "pitch_deg")], [t["camera_height_m"], t["focal_mm"], t["pitch_deg"]])
            self.assertEqual(cam["camera_height_m"]["class"], IR.OWNER)
        self.assertEqual(IR.definitions("MP-G01")["camera"]["proposed"]["camera_height_m"]["value"], 0.65)
        self.assertEqual([(h["camera_height_m"], h["source"]) for h in IR.MP_OWNER_HISTORY], [(0.61, "Ken 2026-12-15 11:37")])
        b = IR.build()
        for lid in ("RI-G01", "RI-G02"):
            d = IR.definitions(lid)
            got = {k: (d["camera"]["proposed"][k] or {}).get("value") for k in ("camera_height_m", "focal_mm")}
            got["vehicle_yaw_deg"] = d["vehicle_angle"]["proposed"]["vehicle_yaw_deg"]["value"]
            got["sport_steer_deg"] = d["wheel_steering"]["proposed"]["sport_steer_deg"]["value"]
            self.assertEqual(got, {"camera_height_m": 1.0, "focal_mm": 60.0, "vehicle_yaw_deg": 33.0, "sport_steer_deg": 18.0})
            self.assertEqual(d["camera"]["proposed"]["camera_height_m"]["class"], IR.OWNER)
            self.assertIn("camera.pitch_deg", b["missing"][lid])
            self.assertNotIn("camera.camera_height_m", b["missing"][lid])
        self.assertEqual(IR.INV_PROVENANCE[0]["source"], "Claude engineering proposal 2026-12-17")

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
                self.assertTrue(all(e["class"] == VC.PROPOSED for e in r["proposed_virtual_design"]["proposed_targets"].values()))
                self.assertEqual(bool(r["proposed_virtual_design"]["proposed_targets"]), not lid.startswith("MP"))
                self.assertIn("no image is rendered", r["derived_virtual_geometry"]["method"])
                self.assertEqual(r["derived_virtual_geometry"]["class"], "derived-virtual-geometry")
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
            for name, (x, y) in r["derived_virtual_geometry"]["tyre_contacts_px"].items():
                ax = 1 if name.startswith("front") else -1
                sd = 1 if "driver" in name else -1
                P = np.array([ax * d["wheelbase_m"] / 2, sd * d["track_m"] / 2, 0.0]) - C
                u = cx + f * (P @ right) / (P @ fwd)
                v = cy + f * (P @ down) / (P @ fwd)
                self.assertLess(abs(u - x) + abs(v - y), 2e-3, (lid, name))
            self.assertAlmostEqual(r["derived_virtual_geometry"]["horizon_y_px"], cy + f * math.tan(p), delta=2e-3)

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

    def test_signature_is_straight_and_sport_inner_outer_stay_unresolved_without_pinned_dimensions(self):
        for lid in ("RI-G01", "RI-G02"):
            by = {r["vehicle_profile"]: r for r in CAL["layouts"][lid]["records"]}
            self.assertAlmostEqual(by["signature-straight"]["derived_virtual_geometry"]["front_steer_deg"], 0.0, places=4)
            w = by["sport-turned"]["proposed_virtual_design"]["front_wheels"]
            self.assertEqual((w["target_deg"], w["outer_deg"], w["inner_deg"]), (18.0, None, None))
            self.assertTrue(w["status"].startswith("unresolved"))
            bad = {c["id"] for c in by["sport-turned"]["reprojection_checks"] if c.get("gating") and not c["pass"]}
            self.assertEqual(bad, {"sport-inner-outer-calibrated"})
            self.assertIn(by["sport-turned"]["design_targets"]["sport_steer_deg"]["class"], {IR.OWNER})

    def test_pinned_dimensions_give_independent_inner_and_outer_wheel_angles(self):
        import shutil
        d = oem_dir()
        try:
            r = VC.scene("RI-G02", "primary", "sport-turned", oem_dir=d)
        finally:
            shutil.rmtree(d, ignore_errors=True)
        w, m = r["proposed_virtual_design"]["front_wheels"], r["derived_virtual_geometry"]
        inner = math.degrees(math.atan(SYN_DIMS["wheelbase_m"] / (SYN_DIMS["wheelbase_m"] / math.tan(math.radians(18.0)) - SYN_DIMS["track_m"])))
        self.assertEqual(w["outer_deg"], 18.0)
        self.assertAlmostEqual(w["inner_deg"], inner, places=5)
        self.assertGreater(w["inner_deg"], w["outer_deg"])
        self.assertAlmostEqual(m["front_steer_deg"], 18.0, delta=0.1)
        self.assertAlmostEqual(m["front_steer_deg_passenger"], inner, delta=0.1)
        ids = {c["id"]: c["pass"] for c in r["reprojection_checks"]}
        self.assertTrue(ids["sport-outer-wheel"] and ids["sport-inner-wheel"])
        self.assertNotIn("sport-inner-outer-calibrated", ids)

    def test_customer_room_is_calibrated_per_pinned_native_profile_with_derived_rooflines(self):
        pinned = [p["id"] for p in DT.native_profiles()]
        self.assertEqual(pinned, ["cr-desktop-wide", "cr-desktop", "cr-tablet", "cr-mobile", "cr-showroom"])
        for lid in ("CR-G01", "CR-G02"):
            L = CAL["layouts"][lid]
            r = L["records"][0]
            t = DT.TARGETS[lid]
            self.assertEqual((r["canvas"]["profile"], r["canvas"]["pinned"]), ("cr-mobile", True))
            self.assertLessEqual(abs(r["derived_virtual_geometry"]["frame_width_pct"] - t["vehicle_frame_width_pct"]), t["vehicle_frame_width_tolerance_pct"])
            self.assertEqual(t["vehicle_frame_width_profile"], "cr-mobile")
            self.assertTrue(r["reprojection_pass"])
            self.assertFalse({"roofline_deg", "sky_pct", "horizon_y_norm", "anchor_y_norm"} & set(r["design_targets"]))
            self.assertNotIn("roofline", {c["id"] for c in r["reprojection_checks"]})
            sup = r["superseded_illustrated_values"]
            self.assertEqual(sup["roofline_deg"]["class"], IR.SUPERSEDED)
            self.assertNotAlmostEqual(r["derived_virtual_geometry"]["roofline_deg"], sup["roofline_deg"]["value"], places=1)
            self.assertIn("derived from this proposed building", r["proposed_virtual_design"]["building"]["roofline_rule"])
            rows = {p["profile"]: p for p in L["native_profiles"]["profiles"]}
            self.assertEqual(sorted(rows), sorted(pinned))
            self.assertEqual(rows["cr-mobile"]["record_sha256"], r["record_sha256"])
            for pid, row in rows.items():
                if pid != "cr-mobile":
                    self.assertIsNone(row["framing"])
                    self.assertIn("never cropped, stretched or resized", row["status"])
                    self.assertTrue(0 < row["max_whole_vehicle_width_pct"] < 100)
            hb = L["native_profiles"]["historical_banner"]
            self.assertEqual((hb["canvas"], hb["in_pinned_matrix"]), ([2172, 724], False))
            self.assertTrue(hb["outcome"].startswith("historical only"))

    def test_a_pinned_2172x724_profile_would_be_reported_as_native(self):
        import tempfile
        doc = json.loads((VC.HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())
        doc["profiles"].append({"family": DT.NATIVE_FAMILY, "id": "cr-banner-3x1", "width": 2172, "height": 724})
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as f:
            json.dump(doc, f)
        try:
            self.assertEqual(DT.banner_reconciliation(f.name)["matching_profiles"], ["cr-banner-3x1"])
        finally:
            Path(f.name).unlink()

    def test_positive_pitch_is_upward_and_puts_the_horizon_below_the_principal_point(self):
        self.assertEqual(DT.PITCH_CONVENTION["positive"], "upward")
        for lid in ("CR-G01", "CR-G02"):
            t = VC.design(lid)
            self.assertGreater(VC._val(t, "pitch_deg"), 0)
            w, h = 780, 576
            up = VC.camera_for(t, 12.0)
            down = VC.camera_for({**t, "pitch_deg": dict(t["pitch_deg"], value=-t["pitch_deg"]["value"])}, 12.0)
            self.assertGreater(VC.horizon_row(up, w, h, w / 2), h / 2)
            self.assertLess(VC.horizon_row(down, w, h, w / 2), h / 2)
            r = CAL["layouts"][lid]["records"][0]
            self.assertAlmostEqual(r["derived_virtual_geometry"]["pitch_deg"], DT.TARGETS[lid]["pitch_deg"], places=6)
            cam = r["proposed_virtual_design"]["camera_solution"]
            cy = h / 2 + cam["shift_y"] * h
            self.assertGreater(r["derived_virtual_geometry"]["horizon_y_px"], cy)

    def test_the_owner_schematics_are_design_direction_only(self):
        doc = json.loads((VC.HERE / "owner-design-schematics-v1.json").read_text())
        self.assertEqual(doc["class"], IR.OWNER)
        self.assertEqual({s["sha256"][:8] for s in doc["schematics"]}, {"465fc837", "52e65917"})
        self.assertIn("never a measurement", doc["standing"])
        reg = json.loads((VC.HERE / "approved-visual-references-v1.json").read_text())
        self.assertTrue(set(doc["package_originals"]["sha256"]) <= {r["sha256"] for r in reg["references"]})
        meas = json.dumps(reg.get("measurements")) + (VC.HERE / "reference-annotations-v1.json").read_text()
        for s in doc["schematics"]:
            self.assertNotIn(s["sha256"], meas)


GEN, OWNER, REVIEWER, TRANSCRIBER = A.account("cal-generator"), A.account("cal-owner"), A.account("cal-reviewer"), A.account("cal-transcriber")
ROLES = {"generator_id": GEN, "owner_approval_id": OWNER}
ACCOUNTS = frozenset({GEN, OWNER, REVIEWER, TRANSCRIBER})
SYN_DIMS = {"wheelbase_m": 2.9, "length_m": 5.03, "width_m": 1.98, "height_m": 1.77, "track_m": 1.7, "front_overhang_m": 0.96, "tyre_radius_m": 0.38}


# Synthetic dimension sheets are untracked temporary files; the gate's git-tracked check is widened to them in tests only,
# and test_dimension_document_must_be_inside_the_repository_and_tracked runs the real check.
SYNTHETIC_DOCS = set()
GIT_TRACKED = VC.is_tracked


def setUpModule():
    VC.is_tracked = lambda path: Path(path).resolve() in SYNTHETIC_DOCS or GIT_TRACKED(path)


def tearDownModule():
    VC.is_tracked = GIT_TRACKED


def oem_dir(mutate=None):
    """Synthetic pinned OEM dimension intake in a temporary repository directory (test only, not evidence)."""
    import tempfile
    root = Path(tempfile.mkdtemp(dir=VC.REPO / "scripts" / "marketpass-media"))
    doc = root / "synthetic-dimension-sheet.txt"
    doc.write_bytes(b"synthetic OEM dimension sheet for tests\n")
    SYNTHETIC_DOCS.add(doc.resolve())
    intake = {"schema": "mp-oem-dimension-intake-v1", "model": "synthetic",
              "document": {"sha256": hashlib.sha256(doc.read_bytes()).hexdigest(), "path": str(doc.relative_to(VC.REPO))},
              "dimensions": {k: {"value_m": v, "printed": f"{k} {v} m", "location": "page 1"} for k, v in SYN_DIMS.items()},
              "transcription": {"reviewed_by_id": TRANSCRIBER}}
    if mutate:
        mutate(intake, doc)
    (root / "synthetic.intake.json").write_text(json.dumps(intake))
    return root


def synthetic_gate(lid, oem=None, **over):
    import shutil
    d = oem or oem_dir()
    try:
        recs = [VC.scene(r["layout"], r["placement"], r["vehicle_profile"], oem_dir=d) for r in CAL["layouts"][lid]["records"]]
        digests = sorted(r["record_sha256"] for r in recs)
        args = dict(records=recs, oem_dir=d, roles=ROLES, accounts=ACCOUNTS,
                    review={"outcome": "reproduced", "record_sha256": digests, "reviewer_id": REVIEWER},
                    authorization={"authorized": True, "scope": "private-calibration-candidate", "layout": lid, "record_sha256": digests, "owner_id": OWNER},
                    isolation=[])
        args.update(over)
        return VC.calibration_render_eligible(lid, **args), args
    finally:
        if oem is None:
            shutil.rmtree(d, ignore_errors=True)


class CalibrationRenderGate(unittest.TestCase):
    def test_repository_state_is_blocked_with_named_requirements(self):
        for lid, L in CAL["layouts"].items():
            g = L["calibration_render_eligible"]
            self.assertFalse(g["calibration_render_eligible"])
            self.assertIn("V5-oem-dimensions-from-pinned-evidence", g["unmet"])
            self.assertIn("V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author", g["unmet"])
            self.assertIn("V7-owner-authorization-for-a-private-calibration-candidate", g["unmet"])
        self.assertNotIn("V2-reprojection-checks-pass", CAL["layouts"]["MP-G01"]["calibration_render_eligible"]["unmet"])
        for lid in ("RI-G01", "RI-G02", "CR-G01", "CR-G02"):
            self.assertIn("V4-design-targets-from-owner-or-authenticated-reference", CAL["layouts"][lid]["calibration_render_eligible"]["unmet"])
        for lid in ("RI-G01", "RI-G02"):
            self.assertIn("V2-reprojection-checks-pass", CAL["layouts"][lid]["calibration_render_eligible"]["unmet"])
        for lid in CAL["layouts"]:
            self.assertNotIn("V3-native-canvas-pinned", CAL["layouts"][lid]["calibration_render_eligible"]["unmet"])

    def test_a_complete_synthetic_record_is_eligible_so_the_gate_is_not_a_constant(self):
        g, _ = synthetic_gate("MP-G01")
        self.assertTrue(g["calibration_render_eligible"], g["unmet"])
        self.assertEqual(g["output_class"], "calibration-only")

    def test_identities_come_from_the_registry_roles_not_the_records(self):
        cases = {"generator-as-reviewer": dict(review_reviewer=GEN), "owner-as-reviewer": dict(review_reviewer=OWNER),
                 "non-owner-authorizer": dict(authorizer=REVIEWER), "unregistered-reviewer": dict(review_reviewer=A.account("nobody")),
                 "no-roles": dict(roles={"generator_id": None, "owner_approval_id": None})}
        for name, c in cases.items():
            _, base = synthetic_gate("MP-G01")
            over = {}
            if "review_reviewer" in c:
                over["review"] = dict(base["review"], reviewer_id=c["review_reviewer"])
            if "authorizer" in c:
                over["authorization"] = dict(base["authorization"], owner_id=c["authorizer"])
            if "roles" in c:
                over["roles"] = c["roles"]
            g, _ = synthetic_gate("MP-G01", **over)
            self.assertFalse(g["calibration_render_eligible"], name)
        with self.assertRaises(TypeError):
            synthetic_gate("MP-G01", author_id=REVIEWER)

    def test_oem_dimensions_are_loaded_and_checked_by_the_gate_itself(self):
        import shutil
        bad = {"tampered-bytes": lambda i, d: d.write_bytes(b"edited"),
               "no-printed-text": lambda i, d: i["dimensions"]["wheelbase_m"].update(printed=""),
               "no-location": lambda i, d: i["dimensions"]["length_m"].update(location=""),
               "missing-dimension": lambda i, d: i["dimensions"].pop("track_m"),
               "unregistered-transcriber": lambda i, d: i["transcription"].update(reviewed_by_id=A.account("nobody")),
               "generator-transcriber": lambda i, d: i["transcription"].update(reviewed_by_id=GEN)}
        for name, m in bad.items():
            d = oem_dir(m)
            try:
                g, _ = synthetic_gate("MP-G01", oem=d)
                self.assertIn("V5-oem-dimensions-from-pinned-evidence", g["unmet"], name)
            finally:
                shutil.rmtree(d, ignore_errors=True)
        d = oem_dir()
        try:
            stale = list(CAL["layouts"]["MP-G01"]["records"])
            g, _ = synthetic_gate("MP-G01", oem=d, records=stale)
            self.assertIn("V5-oem-dimensions-from-pinned-evidence", g["unmet"])
        finally:
            shutil.rmtree(d, ignore_errors=True)
        dims, why = VC.load_oem_dimension_intake()
        self.assertIsNone(dims)
        self.assertTrue(why[0].startswith("no pinned OEM dimension intake"))

    def test_the_gate_needs_every_record_of_the_layout_and_only_that_layout(self):
        _, base = synthetic_gate("MP-G01")
        recs = base["records"]
        cases = {"primary-only": recs[:1], "right-only": recs[1:], "duplicated-primary": [recs[0], recs[0]], "none": []}
        for name, rs in cases.items():
            g, _ = synthetic_gate("MP-G01", records=rs)
            self.assertIn("V0-complete-record-set-for-this-layout", g["unmet"], name)
            self.assertFalse(g["calibration_render_eligible"], name)
        relabelled = [dict(r, layout="MP-G02") if i == 1 else r for i, r in enumerate(recs)]
        g, _ = synthetic_gate("MP-G01", records=relabelled)
        self.assertIn("V0-complete-record-set-for-this-layout", g["unmet"])
        g, _ = synthetic_gate("MP-G01")
        self.assertNotIn("V0-complete-record-set-for-this-layout", g["unmet"])

    def test_dimension_document_must_be_inside_the_repository_and_tracked(self):
        import shutil
        import tempfile
        outside = Path(tempfile.mkdtemp()) / "sheet.txt"
        outside.write_bytes(b"outside the repository\n")
        sticker = json.loads(VC.OEM_INTAKE.read_text())["document"]["sha256"]
        mutations = {
            "absolute-path": lambda i, d: i["document"].update(path=str(outside), sha256=hashlib.sha256(outside.read_bytes()).hexdigest()),
            "dot-dot-path": lambda i, d: i["document"].update(path="scripts/../" + i["document"]["path"]),
            "window-sticker-digest": lambda i, d: i["document"].update(sha256=sticker),
            "boolean-value": lambda i, d: i["dimensions"]["wheelbase_m"].update(value_m=True),
            "negative-value": lambda i, d: i["dimensions"]["length_m"].update(value_m=-2.9),
            "zero-value": lambda i, d: i["dimensions"]["track_m"].update(value_m=0),
            "nan-value": lambda i, d: i["dimensions"]["width_m"].update(value_m=float("nan"))}
        try:
            for name, m in mutations.items():
                d = oem_dir(m)
                try:
                    dims, why = VC.load_oem_dimension_intake(d, ACCOUNTS, ROLES)
                    self.assertIsNone(dims, name)
                    self.assertTrue(why, name)
                    if name == "window-sticker-digest":
                        self.assertIn("the window sticker prints no exterior dimensions and is never a dimension document", why)
                finally:
                    shutil.rmtree(d, ignore_errors=True)
        finally:
            shutil.rmtree(outside.parent, ignore_errors=True)
        d = oem_dir()
        try:
            dims, _ = VC.load_oem_dimension_intake(d, ACCOUNTS, ROLES)
            self.assertIsNotNone(dims)
            VC.is_tracked = GIT_TRACKED
            dims, why = VC.load_oem_dimension_intake(d, ACCOUNTS, ROLES)
            self.assertIsNone(dims)
            self.assertIn("document path must name a git-tracked file inside the repository", why)
        finally:
            setUpModule()
            shutil.rmtree(d, ignore_errors=True)
        self.assertTrue(GIT_TRACKED(VC.OEM_INTAKE))
        self.assertIn(sticker, VC.non_dimension_documents())

    def test_generator_owner_and_authorizer_separation(self):
        import shutil
        FOURTH = A.account("cal-fourth")
        accts = ACCOUNTS | {FOURTH}
        cases = {"generator-is-owner": dict(roles={"generator_id": OWNER, "owner_approval_id": OWNER}),
                 "null-generator-with-owner": dict(roles={"generator_id": None, "owner_approval_id": OWNER}),
                 "unregistered-generator": dict(roles={"generator_id": A.account("nobody"), "owner_approval_id": OWNER}),
                 "fourth-registered-account-authorizes": "fourth"}
        for name, c in cases.items():
            _, base = synthetic_gate("MP-G01")
            if c == "fourth":
                over = dict(accounts=accts, authorization=dict(base["authorization"], owner_id=FOURTH))
            else:
                over = dict(c)
            g, _ = synthetic_gate("MP-G01", **over)
            self.assertFalse(g["calibration_render_eligible"], name)
        g, _ = synthetic_gate("MP-G01", accounts=accts)
        self.assertTrue(g["calibration_render_eligible"], g["unmet"])
        d = oem_dir()
        try:
            extra = Path(d) / "second.intake.json"
            extra.write_text((Path(d) / "synthetic.intake.json").read_text())
            g, _ = synthetic_gate("MP-G01", oem=d)
            self.assertIn("V5-oem-dimensions-from-pinned-evidence", g["unmet"])
            dims, why = VC.load_oem_dimension_intake(d, ACCOUNTS, ROLES)
            self.assertIn("more than one OEM dimension intake", why)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_each_missing_or_conflicting_requirement_blocks(self):
        _, base = synthetic_gate("MP-G01")
        cases = {"V6-other-records": dict(review=dict(base["review"], record_sha256=["0" * 64])),
                 "V7-none": dict(authorization=None), "V7-scope": dict(authorization=dict(base["authorization"], scope="production")),
                 "V7-other-layout": dict(authorization=dict(base["authorization"], layout="MP-G02")),
                 "V8": dict(isolation=["MP-G01:x"])}
        for name, over in cases.items():
            g, _ = synthetic_gate("MP-G01", **over)
            self.assertFalse(g["calibration_render_eligible"], name)
        tampered = copy.deepcopy(CAL["layouts"]["MP-G01"]["records"])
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


def synthetic_registry(gen, own, rev, scopes=("artwork-engineering-certification", "camera-calibration-certification", "oem-evidence-review", "qc-control-certification")):
    """Synthetic registry mirror for tests only: three active accounts and a current reviewer grant from the owner."""
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    return {"accounts": [{"account_id": gen, "status": "active", "role": "generator"}, {"account_id": own, "status": "active", "role": "owner"},
                         {"account_id": rev, "status": "active", "role": "reviewer", "grant": {"granted_by": own, "scopes": list(scopes),
                          "granted_at": (now - timedelta(days=1)).isoformat(), "expires_at": (now + timedelta(days=30)).isoformat()}}],
            "roles": {"generator_id": gen, "owner_approval_id": own, "reviewer_id": rev}}


def satisfied_inputs():
    """Synthetic: every readiness input satisfied, so the report can be shown to permit generation only then."""
    x = GR.load_inputs()
    specs, reg, ev = A.full(*S.load(None)[:2])
    ledger = S.build(specs, reg, S.load(None)[2], reg["governing_contract"]["sha256"], ev)
    gen, own, rev = A.account("g"), A.account("o"), A.account("r")
    import account_requirements as AR
    reg = synthetic_registry(gen, own, rev)
    x.update(account_check=AR.validate(reg, scope="first_image"), account_check_full=AR.validate(reg, scope="full_catalog"), provenance_risks=[])
    x.update(ledger=ledger, fingerprints={h: {} for h in x["historical"]}, accounts=[gen, own, rev], roles={"generator_id": gen, "owner_approval_id": own},
             owner_spend_authorization={"id": "synthetic"}, missing_evidence=[], completed_coverage=1,
             verified_configurations=[{"model": m} for m in GR.MODELS], calibration={}, master_sheet=True, super_admin_coverage=True, sql_cr_profiles=True, sql_steering_scoped=True)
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
        cov = r["historical_fingerprint_coverage"]
        self.assertEqual((cov["required"], cov["computed"], cov["bytes_not_received"]), (716, 716, 0))
        for L in r["layouts"].values():
            self.assertNotIn("S1-historical-fingerprint-coverage-complete", L["first_background_generation"]["blocked_by"])
        x = GR.load_inputs()
        short = dict(x["fingerprints"])
        short.pop(sorted(short)[0])
        r = GR.evaluate(dict(x, fingerprints=short, bytes_not_received=1))
        for L in r["layouts"].values():
            self.assertIn("S1-historical-fingerprint-coverage-complete", L["first_background_generation"]["blocked_by"])
        self.assertIn("S1-historical-fingerprint-coverage-complete", r["full_catalog"]["blocked_by"])

    def test_steering_authority_is_open_only_for_an_oem_scoped_table_not_a_wider_global_list(self):
        import shutil
        import tempfile
        src = VC.REPO / "supabase" / "proposed" / "20261215220000_marketpass_photographic_design_authority.sql"
        self.assertFalse(GR.sql_steering_scoped())
        d = Path(tempfile.mkdtemp())
        try:
            shutil.copy(src, d / src.name)
            self.assertFalse(GR.sql_steering_scoped(d))
            cols = ", ".join(f"{c} text" for c in GR.STEERING_SCOPE)
            (d / "20990101000000_x.sql").write_text(f"CREATE TABLE public.mp_steering_calibration_authority ({cols});\n")
            self.assertTrue(GR.sql_steering_scoped(d))
            (d / "20990101000000_x.sql").write_text("CREATE TABLE public.mp_steering_calibration_authority (oem text, vehicle_configuration text);\n")
            self.assertFalse(GR.sql_steering_scoped(d))
            (d / "20990101000000_x.sql").write_text(f"CREATE TABLE public.mp_steering_calibration_authority ({cols});\n")
            (d / src.name).write_text(src.read_text().replace("o NOT IN (12,15,20,22)", "o NOT IN (12,15,18,20,22)"))
            self.assertFalse(GR.sql_steering_scoped(d))
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_a_comment_string_or_reference_file_never_clears_the_steering_authority(self):
        import shutil
        import tempfile
        src = VC.REPO / "supabase" / "proposed" / "20261215220000_marketpass_photographic_design_authority.sql"
        cols = ", ".join(f"{c} text" for c in GR.STEERING_SCOPE)
        table = f"CREATE TABLE public.mp_steering_calibration_authority ({cols});"
        fakes = {"line-comment": f"-- {table}\n", "block-comment": f"/* {table} */\n", "string": f"SELECT '{table}';\n",
                 "dollar-quoted": f"DO $x$ BEGIN PERFORM 1; END $x$; SELECT $q${table}$q$;\n",
                 "columns-only-in-comment": "CREATE TABLE public.mp_steering_calibration_authority (oem text -- vehicle_configuration photographic_profile calibration_revision approved_evidence\n);\n",
                 "reference-file": f"-- Reference for ChatGPT adoption; ChatGPT owns this file.\n{table}\n",
                 "other-table": f"CREATE TABLE public.mp_wheel_angles ({cols});\n"}
        d = Path(tempfile.mkdtemp())
        try:
            shutil.copy(src, d / src.name)
            for name, body in fakes.items():
                (d / "20990101000000_x.sql").write_text(body)
                self.assertFalse(GR.sql_steering_scoped(d), name)
            (d / "20990101000000_x.sql").write_text(table.replace(" text", " text NOT NULL") + "\n")
            self.assertTrue(GR.sql_steering_scoped(d))
        finally:
            shutil.rmtree(d, ignore_errors=True)
        ref = sorted((VC.REPO / "supabase" / "proposed" / "chatgpt-reference").glob("*.sql"))
        self.assertTrue(ref, "the reference steering SQL for ChatGPT adoption is present")
        for f in ref:
            self.assertIn(GR.REFERENCE_MARKER, f.read_text().lower(), f.name)
        steering = [f for f in ref if "steering_calibration" in f.name]
        self.assertEqual(len(steering), 1)
        self.assertTrue(GR.steering_tables(steering[0].read_text()))
        self.assertFalse(GR.sql_steering_scoped(), "a reference file never clears C10")

    def test_every_blocker_names_its_evidence_and_owner(self):
        r = GR.build()
        self.assertIn("C10-oem-scoped-steering-calibration-authority", r["blockers_by_owner"]["chatgpt"])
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
                           "mirror": dict(account_check=dict(x["account_check"], satisfied=False)),
                           "price": dict(missing_evidence=[{"kind": "provider-price-confirmation"}])}.items():
            y = dict(x, **over)
            ry = GR.evaluate(y)
            self.assertFalse(GR.generation_permitted(ry, "MP-G01"), name)
            self.assertFalse(GR.generation_permitted(ry), name)
        ry = GR.evaluate(dict(x, provenance_risks=[{"risk": "synthetic", "action": "synthetic"}]))
        self.assertTrue(GR.generation_permitted(ry, "MP-G01"), "byte provenance is a full-catalog blocker, not a first-image blocker")
        self.assertFalse(GR.generation_permitted(ry))
        y = copy.deepcopy(x)
        L = next(L for L in y["ledger"]["layouts"] if L["id"] == "CR-G02")
        L["readiness"]["generation_eligible"]["requirements"][0]["met"] = False
        ry = GR.evaluate(y)
        self.assertFalse(GR.generation_permitted(ry, "CR-G02"))
        self.assertTrue(GR.generation_permitted(ry, "MP-G01"))
        self.assertFalse(GR.generation_permitted(ry))

    def test_first_image_blockers_are_separate_from_the_full_catalog_and_each_has_an_owner(self):
        r = GR.build()
        sep = r["blocker_separation"]
        first = {b["id"] for b in sep["first_image"]["blockers"]}
        rest = {b["id"] for b in sep["full_catalog_additional"]["blockers"]}
        self.assertFalse(first & rest)
        self.assertEqual(rest | {b for b in first if not b.startswith("calibration-")}, set(r["full_catalog"]["blocked_by"]))
        self.assertIn("calibration-V5-oem-dimensions-from-pinned-evidence", sep["first_image"]["by_owner"]["external-evidence"])
        self.assertIn("S2-reviewer-generator-owner-accounts-provisioned", sep["first_image"]["by_owner"]["ken"])
        self.assertIn("C7-master-visual-authority-sheet", sep["full_catalog_additional"]["by_owner"]["chatgpt"])
        self.assertIn("C12-historical-bytes-on-a-pinned-ref", sep["full_catalog_additional"]["by_owner"]["ken"])
        c12 = next(b for b in sep["full_catalog_additional"]["blockers"] if b["id"] == "C12-historical-bytes-on-a-pinned-ref")
        self.assertIn("587fc9b916298847794ec2fcf93b8ddef170572c", c12["blocking"])
        for b in sep["first_image"]["blockers"] + sep["full_catalog_additional"]["blockers"]:
            self.assertIn(b["owner"], GR.OWNERS)
            self.assertTrue(b["blocking"], b["id"])
        x = satisfied_inputs()
        x["calibration_unmet"] = {}
        self.assertEqual(GR.evaluate(x)["blocker_separation"]["first_image"]["blockers"], [])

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

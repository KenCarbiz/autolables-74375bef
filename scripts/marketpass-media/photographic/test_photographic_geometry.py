import json
import math
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent


def spec_path(cid):
    """Inventory values are Hyundai pilot values and live in their own labelled files; every other composition is read from out/."""
    if cid.startswith("RI-"):
        return HERE / "out" / "hyundai-pilot" / f"{cid}.hyundai-pilot.spec.json"
    return HERE / "out" / f"{cid}.spec.json"
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
import compositions as C  # noqa: E402
import validate_originals as V  # noqa: E402
import original_calibration as OC  # noqa: E402


class Geometry(unittest.TestCase):
    def test_roofline_angle_independent_of_point_order(self):
        a, b = (100, 400), (900, 200)
        self.assertAlmostEqual(G.image_line_angle(a, b), G.image_line_angle(b, a))
        self.assertGreater(G.image_line_angle(a, b), 0)
        self.assertLess(G.image_line_angle((100, 200), (900, 400)), 0)

    def test_ackermann_inner_steeper_and_straight_zero(self):
        self.assertEqual(C.ackermann(0, 2.9, 1.7), (0.0, 0.0))
        for st in C.STEERING_CANDIDATES:
            o, i = C.ackermann(st, 2.9, 1.7)
            self.assertEqual(o, st)
            self.assertGreater(i, o)
            # both front wheels point at one turn centre on the rear-axle line
            r_outer = 2.9 / math.tan(math.radians(o)); r_inner = 2.9 / math.tan(math.radians(i))
            self.assertAlmostEqual(r_outer - r_inner, 1.7, places=6)

    def test_vertical_framing_is_a_pure_translation(self):
        cam = {"azimuth_deg": 27.0, "camera_height_m": 1.1, "distance_m": 18.0, "focal_mm": 70.0, "pitch_deg": 0.0, "shift_x": 0.0, "shift_y": 0.1}
        pts = [[0, 0, 0], [2, 1, 0.5], [-3, -1, 1.8], [-10, -20, 6]]
        a = G.project(cam, pts, 1920, 1080)
        b = G.project(dict(cam, shift_y=0.25), pts, 1920, 1080)
        d = b - a
        self.assertTrue(np.allclose(d[:, 0], 0)); self.assertTrue(np.allclose(d[:, 1], d[0, 1]))


class OriginalValidation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v = V.validate()

    def test_uses_pinned_originals(self):
        refs = G.load_refs()
        items = refs["original_photographic_references"]["items"]
        self.assertEqual(refs["original_photographic_references"]["commit"], "48be5ade1ee711666b77e89a953b2ec308f1454a")
        self.assertTrue(all(len(i["sha256"]) == 64 for i in items))
        self.assertEqual(len(self.v["marketpass"]), 3)
        self.assertEqual(len(self.v["customer_room"]), 2)

    def test_provisional_marketpass_result_is_reported_not_hidden(self):
        s = self.v["summary"]
        # 27 deg / 1.10 m does not reproduce the original QX65 Signature masters
        self.assertTrue(all(x > V.PROPOSED_RMS_FRACTION for x in s["provisional_rms_fraction"]))
        self.assertTrue(all(p > q for p, q in zip(s["provisional_rms_fraction"], s["previous_38deg_rms_fraction"])))

    def test_customer_room_is_independent(self):
        for r in self.v["customer_room"]:
            self.assertNotEqual(r["independent_free_fit"]["azimuth_deg"], 27.0)
            self.assertGreater(r["building"]["projected_roofline_deg"], 0)


class OriginalCalibration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.d = json.loads((HERE / "out" / "original-calibration-v1.json").read_text())

    def test_committed_family_fit_reproduces(self):
        refs = G.load_refs()
        for fam in ("marketpass", "customer-room"):
            usable = [o for o in OC.OBS if o["family"] == fam and o.get("building") != "corner-two-facades"]
            f = OC.fit_family(usable, refs, 70.0)
            c = self.d["families"][fam]["common_at_70mm"]
            self.assertAlmostEqual(f["yaw_deg"], c["yaw_deg"], delta=0.05)
            self.assertAlmostEqual(f["height_m"], c["height_m"], delta=0.005)

    def test_provisional_rejected_and_yaw_robust(self):
        mp = self.d["families"]["marketpass"]
        self.assertGreater(mp["at_provisional_27deg_1_10m_70mm"]["rms_fraction_of_width"], 0.05)
        self.assertTrue(all(34 <= s["yaw_deg"] <= 44 for s in mp["focal_sweep"]))
        heights = [s["height_m"] for s in mp["focal_sweep"]]
        self.assertEqual(heights, sorted(heights))  # height rises with focal: not separable

    def test_normalized_errors_reported(self):
        for fam in self.d["families"].values():
            for r in fam["common_at_70mm"]["per_reference"]:
                self.assertIn("rms_fraction_of_width", r); self.assertIn("rms_fraction_of_vehicle_bbox_diagonal", r)

    def test_incompatible_references_flagged(self):
        cr = {c["ref"]: c for c in self.d["families"]["customer-room"]["compatibility_at_70mm"]}
        self.assertFalse(cr["orig-cr-qx65-white-dealership"]["compatible"])
        self.assertTrue(cr["orig-cr-qx60-white-dealership"]["compatible"])
        self.assertTrue(26 <= self.d["families"]["customer-room"]["common_at_70mm"]["yaw_deg"] <= 31)

    def test_nothing_verified(self):
        for fam in self.d["families"].values():
            self.assertIn("not verified", fam["proposed_camera_profile"]["standing"])
        self.assertIn("explained by the camera yaw", self.d["qx65_error_explanation"]["conclusion"])


class HorizonAndAuthority(unittest.TestCase):
    def test_horizon_reproduces_from_stored_segments(self):
        import horizon_vp as HV
        d = json.loads((HERE / "out" / "customer-room-horizon-v1.json").read_text())
        for ref, r in d["references"].items():
            vp, inl = HV.vanishing_point_concurrent(r["facade_segments"])
            self.assertAlmostEqual(vp[1], r["horizon_row_px"], delta=0.2)
            self.assertGreaterEqual(len(inl), 10)
            self.assertLess(r["bootstrap"]["row_sd_px"], 25)
        e = d["camera_height_effect_70mm"]
        self.assertTrue(e["p95"]["height_m"] < e["estimate"]["height_m"] < e["p05"]["height_m"])

    def test_payloads_and_register(self):
        import authority_payloads as AP
        p, r = AP.build()
        self.assertFalse(p["submitted"])
        t = p["camera_targets"][0]["targets"]
        self.assertEqual((t["yawDegFromHeadOn"], t["cameraHeightM"], t["lensEquivalentMm"], t["rollDeg"], t["wheelSteeringDeg"]), (38, 0.65, 70, 0, 0))
        mpb = next(b for b in p["buildings"] if b["spec"]["family"] == "marketpass-rear-right")
        self.assertTrue(mpb["submittable"])  # constrained reconstruction is within every comparison range
        self.assertTrue(5 <= mpb["spec"]["heightM"] <= 9)
        self.assertGreater(mpb["spec"]["projectedRooflineDeg"], 0)
        pilot_steering = p["_hyundai_pilot"]["steering"]
        for s_ in pilot_steering:
            self.assertEqual(s_["spec"]["rearDeg"], 0)
            self.assertAlmostEqual(s_["spec"]["innerDeg"], AP.ackermann_inner(s_["spec"]["outerDeg"], s_["spec"]["wheelbaseM"], s_["spec"]["trackM"]), places=3)
        self.assertEqual([s_["spec"]["outerDeg"] for s_ in pilot_steering if s_["lead"]], [15])
        for c in p["compositions"]:
            if c["subject"].startswith("CR-"):
                self.assertFalse(c["certifiable"])
        ex = {e["ref"] for e in r["reference_exceptions"]}
        self.assertTrue({"orig-qx65-luxe-radiant-white", "orig-qx80-pure-radiant-white", "orig-cr-qx65-white-dealership"} <= ex)
        self.assertIsNone(None if r["evidence_classes"]["5_verified_physical_measurement"] == "none exist" else 1)


class FinalDirective(unittest.TestCase):
    def test_marketpass_architecture_is_physically_constrained(self):
        a = json.loads((HERE / "out" / "marketpass-architecture-v1.json").read_text())
        self.assertTrue(5 <= a["selected_height_m"] <= 9 and a["selected_plausible"])
        for r in a["comparison"]:
            self.assertAlmostEqual(r["projected_roofline_deg"], a["targets"]["roofline_deg"], delta=0.05)
            self.assertIn(r["showroom_height_m"], (5.0, 6.0, 7.0, 8.0, 9.0))
        sel = next(r for r in a["comparison"] if r["showroom_height_m"] == a["selected_height_m"])
        self.assertTrue(2.2 <= sel["entrance_height_m"] <= 3.5)
        self.assertIn("cannot be reproduced", a["inconsistency"])
        b = a["baseline"]
        self.assertEqual((b["showroom_height_m"], b["facade_width_m"]), (8.0, 60.0))
        self.assertTrue(b["plausible"] and b["facade_width_fixed"])
        self.assertAlmostEqual(b["projected_roofline_deg"], a["targets"]["roofline_deg"], delta=0.05)
        self.assertGreater(b["far_roof_x_norm"], a["targets"]["far_roof_x"])
        for cid in ("MP-01", "MP-02", "MP-03", "MP-04"):
            b = json.loads((HERE / "out" / f"{cid}.spec.json").read_text())["evidence"]["4_reproduced_virtual_scene_parameter"]["building_fit"]
            self.assertLessEqual(b["building_height_m"], 9.0)
            self.assertGreater(b["projected_roofline_deg"], 10)

    def test_sky_reported_unrounded_with_predicate(self):
        for cid in ("MP-01", "MP-03", "CR-01", "RI-01"):
            m = json.loads(spec_path(cid).read_text())["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
            t = m["sky_test"]
            self.assertEqual(t["passes"], t["value"] >= t["threshold"])
            self.assertEqual(m["checks"]["sky_at_least_18_percent"], t["passes"])

    def test_framing_distinguishes_canvas_and_viewports(self):
        f = json.loads((HERE / "out" / "marketpass-framing-v1.json").read_text())
        self.assertIn("centered", f["anchors"]); self.assertIn("right", f["anchors"])
        for cid, rows in f["compositions"].items():
            self.assertIn("canvas", rows)
            for k in ("overview", "advisor", "scenic", "intelligence", "ref02-full-bleed (proposed)"):
                self.assertIn("vehicle_width_fraction_of_viewport", rows[k])
        self.assertIn("left_info", f["compositions"]["MP-03"]["ref02-full-bleed (proposed)"]["conflicts"])
        self.assertAlmostEqual(f["compositions"]["MP-03"]["canvas"]["vehicle_centre_norm"][0], 0.5, places=3)
        self.assertAlmostEqual(f["compositions"]["MP-04"]["canvas"]["vehicle_centre_norm"][0], 0.66, places=3)

    def test_customer_room_height_comparison(self):
        c = json.loads((HERE / "out" / "customer-room-height-comparison-v1.json").read_text())
        self.assertTrue(c["coordinates"]["same_native_resolution"])
        lo, hi = c["horizon_overlap"]["overlap_rows"]
        self.assertTrue(lo <= 420 <= hi)
        scores = {(k, mode): v[mode]["combined_score"] for k, v in c["candidates"].items() for mode in v}
        best = min(scores, key=scores.get)
        self.assertEqual((f"{c['closest_reproduction']['camera_height_m']:.2f}", c["closest_reproduction"]["horizon_mode"]), best)
        self.assertIn("conflicting_evidence", c["closest_reproduction"])
        hs = [r["best_height_m"] for r in c["height_horizon_coupling"]]
        self.assertEqual(hs, sorted(hs, reverse=True))  # lower horizon row -> lower camera
        self.assertIn("not a verified measurement", c["closest_reproduction"]["standing"])
        cr = json.loads((HERE / "out" / "CR-01.spec.json").read_text())
        # Third review M4: the comparison on the originals is history; the specification follows the owner design target.
        self.assertEqual(cr["evidence"]["3_proposed_design_specification"]["camera_height_m"], 1.25)
        self.assertNotEqual(cr["evidence"]["3_proposed_design_specification"]["camera_height_m"], c["closest_reproduction"]["camera_height_m"])
        self.assertLess(cr["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]["vehicle_width_norm"], 0.3)


class E2E(unittest.TestCase):
    def test_generated_e2e_sql_matches_payloads(self):
        import authority_e2e_sql as E
        self.assertEqual(E.OUT.read_text(), E.build())


class InventoryReadiness(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.r = json.loads((HERE / "out" / "inventory-readiness-v1.json").read_text())

    def test_camera_is_inventory_only_and_from_references(self):
        cam = self.r["camera"]
        self.assertEqual((cam["signature"]["yaw_deg_from_head_on"], cam["signature"]["camera_height_m"], cam["signature"]["lens_equivalent_mm"]), (C.INV_YAW, C.INV_HEIGHT, 70))
        self.assertEqual(cam["sport"]["wheel_steering_deg"], 15); self.assertEqual(cam["sport"]["alternative_steering_deg"], 20)
        f70 = next(s for s in cam["focal_sweep"] if s["focal_mm"] == 70.0)
        self.assertAlmostEqual(f70["yaw_deg"], C.INV_YAW, delta=0.1); self.assertAlmostEqual(f70["height_m"], C.INV_HEIGHT, delta=0.01)
        for cid in ("RI-01", "RI-02", "RI-03", "RI-04"):
            cam_spec = json.loads(spec_path(cid).read_text())["evidence"]["4_reproduced_virtual_scene_parameter"]["camera"]
            self.assertEqual((cam_spec["azimuth_deg"], cam_spec["camera_height_m"]), (C.INV_YAW, C.INV_HEIGHT))

    def test_native_3x2_and_4x3(self):
        keys = set(self.r["native_profiles"])
        for cid in ("RI-01", "RI-02", "RI-03", "RI-04"):
            for prof in ("inventory-oem-signature-3x2", "inventory-oem-signature-4x3"):
                self.assertIn(f"{cid}@{prof}", keys)
                self.assertTrue(self.r["native_profiles"][f"{cid}@{prof}"]["passes"])

    def test_blockers_and_pilot(self):
        ids = {b["id"] for b in self.r["blockers"]}
        for must in ("oem-catalogs", "vin-configuration", "master-plates", "provider", "destination-activation", "inventory-camera-calibration"):
            self.assertIn(must, ids)
        p = self.r["pilot"]
        self.assertEqual(p["count"], 8)
        self.assertEqual({i["oem"] for i in p["images"]}, {"infiniti", "hyundai"})
        self.assertEqual(p["cost"]["hard_ceiling_vehicle_images_cents"], 8 * p["cost"]["hard_ceiling_per_image_cents"])
        self.assertIn("never exceed", p["cost"]["provider_price"])

    def test_reference_validation_reports_building_limits(self):
        v = self.r["reference_validation"]
        self.assertFalse(v["RI-01"]["building_testable"])
        self.assertIn("not a test", v["RI-01"]["note"])
        self.assertGreater(v["RI-03"]["building_rms_px"], 0)


class InventoryPilotPrep(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import inventory_pilot_prep as P
        cls.P = P
        cls.d = json.loads((HERE / "out" / "inventory-pilot-prep-v1.json").read_text())

    def test_rebuild_matches_committed(self):
        import tempfile
        with tempfile.TemporaryDirectory() as t:
            fresh = self.P.build(Path(t) / "p.json", None)
        for cam in ("ri-signature-straight", "ri-sport-turned"):
            old, new = self.d["3_camera_calibration"]["packages"][cam], fresh["3_camera_calibration"]["packages"][cam]
            self.assertEqual(self.P.evidence_digest(old["captures"]), old["evidence_sha256"])
            for prof, cap in old["captures"].items():
                a, b = cap["values"], new["captures"][prof]["values"]
                for k, v in a.items():
                    if isinstance(v, dict):
                        for kk in v:
                            self.assertAlmostEqual(v[kk], b[k][kk], delta=0.05 if "px" in kk else 1e-3)
                    elif isinstance(v, list):
                        np.testing.assert_allclose(v, b[k], rtol=1e-3, atol=1e-6)
                    else:
                        self.assertAlmostEqual(v, b[k], delta=1e-3, msg=f"{cam} {prof} {k}")

    def test_camera_packages_reproduce_and_stay_estimated(self):
        c = self.d["3_camera_calibration"]
        self.assertEqual(c["tool_evaluation"]["errors"], [])
        for cam, pkg in c["packages"].items():
            self.assertTrue(pkg["all_reproduce"])
            self.assertEqual(set(pkg["captures"]), set(self.P.NATIVE))
            v = pkg["captures"]["inventory-oem-signature-3x2"]["values"]
            self.assertEqual((v["camera_yaw_deg"], v["camera_height_m"], v["focal_length_mm"]), (C.INV_YAW, C.INV_HEIGHT, 70.0))
            self.assertEqual(v["steering_deg"], 15.0 if cam == "ri-sport-turned" else 0.0)
        self.assertTrue(all(m["status"] == "estimated" and m["method_kind"] == "virtual-reference-capture" and "reviewed_by" not in m for m in c["measurements"]))
        self.assertTrue(all(not x["complete"] for x in c["tool_evaluation"]["cameras"]))

    def test_verification_by_another_reviewer_would_register(self):
        import subprocess
        ms = [dict(m, status="verified", evidence_sha256=self.d["3_camera_calibration"]["packages"][m["camera"]]["evidence_sha256"], reviewed_by="independent-reviewer", reviewed_on="2026-12-15")
              for m in self.d["3_camera_calibration"]["measurements"]]
        tool = self.P.evaluate_with_tool(ms)
        self.assertEqual(tool["errors"], [])
        self.assertTrue(all(x["complete"] for x in tool["cameras"]))
        same = [dict(m, reviewed_by=m["measured_by"]) for m in ms]
        self.assertTrue(self.P.evaluate_with_tool(same)["errors"])

    def test_sport_inner_wheel_is_ackermann(self):
        sp = self.d["specification"]["sport"]["per_vehicle"]
        for k in ("qx60", "tucson"):
            wb, tr = sp[k]["wheelbase_m"], sp[k]["track_m"]
            expect = math.degrees(math.atan(wb / (wb / math.tan(math.radians(15)) - tr)))
            self.assertAlmostEqual(sp[k]["inner_deg"], expect, places=3)
            self.assertGreater(sp[k]["inner_deg"], 15)

    def test_architecture_signage_check_is_computed(self):
        a = self.d["4_architecture_validation"]["signage_scale_check"]
        self.assertTrue(a["ri-offangle"]["proposed_building_within_5_percent"])
        self.assertFalse(a["ri-frontal"]["proposed_building_within_5_percent"])
        self.assertEqual(self.d["4_architecture_validation"]["validated_scale_m"]["hyundai_facade_height"], a["ri-offangle"]["height_implied_by_emblem_m"])

    def test_master_specs_cover_oems_versions_profiles_and_stay_independent(self):
        ms = self.d["5_master_specs"]
        self.assertEqual({(m["oem"], m["background_version"], m["device_profile"]) for m in ms},
                         {(o, v, p) for o in ("infiniti", "hyundai") for v in ("straight-on", "angled") for p in ("inventory-oem-signature-3x2", "inventory-oem-signature-4x3")})
        for m in ms:
            self.assertEqual((m["camera"]["yaw_deg_from_head_on"], m["camera"]["camera_height_m"], m["camera"]["lens_equivalent_mm"]), (C.INV_YAW, C.INV_HEIGHT, 70))
            self.assertIn("never the MarketPASS", m["architecture"]["independence"])
            self.assertIn("no plate exists", m["status"])
        self.assertTrue(all(m["building"]["facade_height_m"]["target"] is None for m in ms if m["oem"] == "infiniti"))

    def test_catalog_request_and_evidence_inventory(self):
        cr = self.d["1_catalog_request"]
        for k in ("infiniti-2027-QX60", "hyundai-2026-Tucson"):
            self.assertEqual(len(cr["models"][k]["fields"]), len(self.P.CATALOG_FIELDS))
        self.assertEqual(self.d["2_supplied_evidence"]["repository"]["oem_window_stickers_or_build_records_for_pilot_models"], [])
        self.assertEqual(self.d["2_supplied_evidence"]["hosted_records"]["by_model"]["infiniti-2027-QX60"]["oem_sticker_objects_in_storage"], 0)

    def test_providers_fit_ceiling_and_nothing_purchased(self):
        pv = self.d["8_providers"]
        self.assertEqual(pv["ceiling"], {"total_usd": 60, "per_image_usd": 5, "max_images": 12, "standing": "proposed by the owner, pending explicit authorization"})
        self.assertTrue(all(p["fits_ceiling"] for p in pv["providers"]))
        self.assertIn("nothing was purchased", pv["prices_are"])
        self.assertIn("owner selects", pv["recommendation"]["standing"])

    def test_checklist_marks_only_the_owner_specification_met(self):
        cl = self.d["10_activation_checklist"]
        self.assertEqual([c["step"] for c in cl if c["met"]], ["01"])


class Steering(unittest.TestCase):
    def test_front_geometry_and_rear_alignment(self):
        veh = G.load_refs()["vehicles"]["tucson"]
        cam = {"azimuth_deg": 25.0, "camera_height_m": 1.05, "distance_m": 16.0, "focal_mm": 70.0, "pitch_deg": 0.0, "shift_x": 0.1, "shift_y": 0.02}
        for st in C.STEERING_CANDIDATES:
            v = C.validate_steering(veh, st, cam)
            self.assertTrue(v["front_axes_meet_on_rear_axle_line"])
            self.assertTrue(v["rear_render_angles_equal_straight"])
            self.assertEqual(v["rendered_wheel_angles_deg"]["rear_driver"], 0.0)
            self.assertTrue(all(m > 5 for m in v["front_outline_max_change_px"]))
            self.assertTrue(all(c < 1e-6 for c in v["front_contact_shift_px"]))


class Compositions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dir = tempfile.mkdtemp()
        cls.specs, cls.proofs = C.build(cls.dir)

    def test_ten_compositions_and_sheets(self):
        self.assertEqual([s["composition_id"] for s in self.specs], ["MP-01", "MP-02", "MP-03", "MP-04", "CR-01", "CR-02", "RI-01", "RI-02", "RI-03", "RI-04"])
        for f in ("ten-composition-sheet.png", "sport-steering-comparison-sheet.png"):
            self.assertIn(f, self.proofs)

    def test_six_evidence_classes_and_nothing_promoted(self):
        for s in self.specs:
            ev = s["evidence"]
            for k in ("1_original_approved_visual_reference", "2_image_space_measurement", "3_proposed_design_specification", "4_reproduced_virtual_scene_parameter",
                      "5_verified_physical_measurement", "6_independently_approved_photographic_composition"):
                self.assertIn(k, ev)
            self.assertIsNone(ev["5_verified_physical_measurement"]); self.assertIsNone(ev["6_independently_approved_photographic_composition"])
            self.assertFalse(s["production_eligible"]); self.assertEqual(s["approval_status"], "not-approved")

    def test_marketpass_dusk_and_daylight_share_architecture(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"] for s in self.specs}
        for a, b in (("MP-01", "MP-03"), ("MP-02", "MP-04")):
            self.assertEqual(by[a]["camera"], by[b]["camera"])
            self.assertEqual(by[a]["measured_on_proof"]["building_bbox_norm"], by[b]["measured_on_proof"]["building_bbox_norm"])

    def test_marketpass_building_rear_right_roofline_rises_right(self):
        for s in self.specs[:4]:
            m = s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
            self.assertGreater(m["projected_roofline_deg"], 10)
            self.assertGreater(m["building_anchor_norm"][0], m["vehicle_centre_norm"][0] - 0.2)

    def test_right_placement_keeps_perspective(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"] for s in self.specs}
        for a, b in (("MP-03", "MP-04"), ("MP-01", "MP-02")):
            ca, cb = by[a]["camera"], by[b]["camera"]
            for k in ("azimuth_deg", "camera_height_m", "distance_m", "focal_mm", "pitch_deg"):
                self.assertEqual(ca[k], cb[k])
            self.assertAlmostEqual(by[a]["measured_on_proof"]["vehicle_width_norm"], by[b]["measured_on_proof"]["vehicle_width_norm"], places=3)
            self.assertAlmostEqual(by[a]["measured_on_proof"]["projected_roofline_deg"], by[b]["measured_on_proof"]["projected_roofline_deg"], places=2)

    def test_sport_wheels_steer_and_straight_do_not(self):
        by = {s["composition_id"]: s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]["steering_deg"] for s in self.specs}
        for i in ("RI-01", "RI-03"):
            self.assertEqual(by[i], {"outer": 0.0, "inner": 0.0})
        for i in ("RI-02", "RI-04"):
            self.assertEqual(by[i]["outer"], 15.0)
        st = json.loads((Path(self.dir) / "steering-candidates.json").read_text())
        self.assertEqual(sorted({c["steering_deg"]["outer"] for c in st["candidates"]}), [12.0, 15.0, 20.0, 22.0])

    def test_rendered_rear_wheels_identical_and_front_wheels_change(self):
        from PIL import Image
        by = {s["composition_id"]: s for s in self.specs}
        a = np.asarray(Image.open(Path(self.dir) / "RI-01.png").convert("RGB")).astype(int)
        b = np.asarray(Image.open(Path(self.dir) / "RI-02.png").convert("RGB")).astype(int)
        H = by["RI-01"]["canvas"][1]
        head = a.shape[0] - H
        ma = by["RI-01"]["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
        mb = by["RI-02"]["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
        self.assertEqual(ma["wheel_centres_px"], mb["wheel_centres_px"])
        def crop(img, m, n):
            (cx, cy), (tx, ty) = m["wheel_centres_px"][n], m["tyre_contacts_px"][n]
            r = int(abs(ty - cy) * 1.25) + 6
            return img[head + int(cy) - r: head + int(cy) + r, int(cx) - r // 2 - 6: int(cx) + r // 2 + 6]
        self.assertTrue(np.array_equal(crop(a, ma, "rear_driver"), crop(b, mb, "rear_driver")), "rear wheel pixels must not change when the front wheels steer")
        self.assertFalse(np.array_equal(crop(a, ma, "front_driver"), crop(b, mb, "front_driver")), "front wheel pixels must change")

    def test_sky_failures_are_reported_not_fixed_by_moving_the_building(self):
        for s in self.specs:
            e = s["evidence"]["4_reproduced_virtual_scene_parameter"]
            if not e["framing"]["sky_and_controls_compatible"]:
                self.assertFalse(e["measured_on_proof"]["checks"]["sky_at_least_18_percent"])

    def test_customer_room_held(self):
        for s in self.specs:
            if s["destination"] == "customer-room":
                self.assertIn("customer-room-held", s["holds"])


PINNED_RENDERER = {"PIL": "11.3.0", "numpy": "2.2.6"}


class ProofDigestReproduction(unittest.TestCase):
    """Every proof digest, and every specification that carries one, recomputes from a fresh build under the pinned renderer."""

    def test_rendering_inputs_are_platform_stable(self):
        import compositions as CO
        import geometry as G
        self.assertEqual(CO._q(0.1234567), round(0.1234567 * CO.Q) / CO.Q)
        self.assertEqual(CO._plain_text("roofline -0.0 deg, +0.00, -0.5, 10-0"), "roofline 0.0 deg, 0.00, -0.5, 10-0")
        self.assertEqual(CO._plain({"a": -0.0, "b": [-0.0, "x"]}), {"a": 0.0, "b": [0.0, "x"]})
        self.assertEqual(str(CO._plain(-0.0)), "0.0")
        from PIL import Image
        d = Path(tempfile.mkdtemp())
        try:
            im = Image.new("RGBA", (8, 4), (10, 20, 30, 255))
            im.save(d / "a.png", compress_level=1)
            im.save(d / "b.png", compress_level=9)
            self.assertNotEqual((d / "a.png").read_bytes(), (d / "b.png").read_bytes())
            self.assertEqual(CO.proof_digest(d / "a.png"), CO.proof_digest(d / "b.png"), "the proof digest is over pixels, not encoder bytes")
            im.putpixel((0, 0), (10, 20, 31, 255))
            im.save(d / "c.png")
            self.assertNotEqual(CO.proof_digest(d / "a.png"), CO.proof_digest(d / "c.png"), "one changed pixel changes the digest")
        finally:
            import shutil
            shutil.rmtree(d, ignore_errors=True)
        sc = CO.scene_for(next(c for c in CO.COMPOSITIONS if c["id"] == "MP-03"), G.load_refs())
        for k, v in sc["camera"].items():
            if isinstance(v, float):
                self.assertEqual(v, round(v, 5), k)
        near = [(0.0, 0.0), (10.0, 1e-9), (20.0, 0.0), (10.0, 5.0)]
        self.assertEqual(CO._hull([tuple(p) for p in CO._q(near)]), CO._hull([tuple(p) for p in CO._q([(x, -y) if y < 1e-6 else (x, y) for x, y in near])]))

    def test_committed_proof_digests_and_specs_recompute(self):
        import shutil
        import PIL
        have = {"PIL": PIL.__version__, "numpy": np.__version__}
        if have != PINNED_RENDERER:
            self.skipTest(f"proof PNG bytes are pinned to {PINNED_RENDERER} (CI installs exactly these); found {have}")
        import compositions as CO
        self.assertNotIn("/usr/share/fonts", (HERE / "compositions.py").read_text(), "proofs never read system fonts")
        d = Path(tempfile.mkdtemp())
        try:
            _, proofs = CO.build(d)
            self.maxDiff = None
            self.assertEqual(json.loads((HERE / "out" / "proof-digests.json").read_text()), proofs)
            for f in sorted(d.glob("*.spec.json")) + sorted((d / "hyundai-pilot").glob("*.json")):
                rel = f.relative_to(d)
                self.assertEqual(json.loads((HERE / "out" / rel).read_text()), json.loads(f.read_text()), str(rel))
            self.assertEqual(json.loads((HERE / "out" / "steering-candidates.json").read_text()), json.loads((d / "steering-candidates.json").read_text()))
            found = []

            def walk(o):
                if isinstance(o, dict):
                    for k, v in o.items():
                        if k == "proofSha256":
                            found.append(v)
                        walk(v)
                elif isinstance(o, list):
                    for v in o:
                        walk(v)
            for f in ("authority-proposals-v1.json", "hyundai-pilot/authority-proposals-hyundai-pilot-v1.json"):
                walk(json.loads((HERE / "out" / f).read_text()))
            self.assertTrue(found)
            self.assertLessEqual(set(found), set(proofs.values()))
        finally:
            shutil.rmtree(d, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()

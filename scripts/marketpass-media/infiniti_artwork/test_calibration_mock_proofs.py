"""Mock-only MP-G01 proofs through the existing machinery; synthetic fixtures never satisfy a real gate."""
import json
import unittest
from unittest import mock

import copy
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

import calibration_mock_proofs as MP
import calibration_runner as R
import first_candidate_qc as FQ
from common import digest, load
from historical_set import load_full_historical

import calibration_canvas_authority as CA


class MockProofs(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = MP.build()

    def test_committed_proofs_are_a_fresh_derivation(self):
        self.assertEqual(load(MP.PROOFS_OUT), json.loads(json.dumps(self.b)))

    def test_every_proof_holds_and_none_satisfies_a_real_gate(self):
        self.assertTrue(self.b["all_hold"])
        self.assertFalse(self.b["satisfies_real_gates"])
        r = self.b["private_registration"]
        self.assertTrue(r["stored_privately"])
        self.assertFalse(r["log_progress"]["synthetic_owner_event_logged"])
        self.assertIn("calibration_runner.registration_refusal", self.b["original_digest_exclusion"]["calibration_original_exclusions"]["implementation"])
        self.assertNotIn("STUB", json.dumps(self.b))
        self.assertEqual(self.b["original_digest_exclusion"]["destination_registration_of_calibration_original"], "refused")
        self.assertTrue(self.b["original_digest_exclusion"]["descendant_of_calibration_original"]["refusal"].startswith("calibration-original-lineage"))
        self.assertTrue(r["tampered_log"].startswith("refused"))
        self.assertEqual((r["classification"]["class"], r["classification"]["deliverable"]), ("calibration-only", False))
        self.assertFalse(r["transformation_request"]["admitted"])
        self.assertEqual(self.b["photorealism_qc"]["automated"]["byte_identical"], "fail")
        self.assertTrue(all(i["status"] == "pending-independent-reviewer" for i in self.b["photorealism_qc"]["human_photorealism_items"]))
        e = self.b["original_digest_exclusion"]
        self.assertEqual((e["historical_set_size"], e["candidate_in_historical_set"], e["lineage_clean"]), (716, False, None))
        self.assertTrue(e["lineage_from_historical"].startswith("lineage-reaches-historical-artwork"))
        self.assertEqual(self.b["cost_reconciliation"]["results"]["one_attempt_within_estimate"]["status"], "reconciled")

    def test_a_deliverable_calibration_output_breaks_the_registration_proof(self):
        with mock.patch.object(CA, "classify", return_value={"class": "calibration-only", "deliverable": True, "counts_toward_coverage": False, "destination_asset": False}):
            self.assertFalse(MP.build()["private_registration"]["holds"])

    def test_the_exclusion_proof_depends_on_the_real_registration_gate(self):
        e = self.b["original_digest_exclusion"]
        child = digest({"synthetic-resample-0.75-of": e["calibration_original_exclusions"]["calibration_only_originals"][0]})
        real = R.registration_refusal
        with mock.patch.object(R, "registration_refusal", lambda d, *a, **k: None if d == child else real(d, *a, **k)):
            self.assertFalse(MP.build()["original_digest_exclusion"]["holds"])

    def test_a_resizing_canvas_admission_breaks_the_registration_proof(self):
        with mock.patch.object(CA, "admit_provider_canvas", return_value={"admitted": True, "action": "store-original", "resized": True, "reason": None}):
            self.assertFalse(MP.build()["private_registration"]["holds"])


class MockRunner(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frozen = R.frozen_inputs()
        cls.tmp = tempfile.TemporaryDirectory()
        cls.rec, cls.images, cls.files = R.run(copy.deepcopy(cls.frozen), R.mock_adapter(), Path(cls.tmp.name) / "a")
        cls.hist = load_full_historical()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def refused(self, *args, **kw):
        with self.assertRaises(R.Refused) as cm:
            R.run(*args, **kw)
        return str(cm.exception)

    def test_the_mock_run_is_deterministic_private_and_calibration_only(self):
        again, _, _ = R.run(copy.deepcopy(self.frozen), R.mock_adapter(), Path(self.tmp.name) / "b")
        self.assertEqual(again["run_sha256"], self.rec["run_sha256"])
        self.assertEqual(load(FQ.RUN_OUT)["run"], json.loads(json.dumps(self.rec)))
        self.assertEqual([(o["layout"], o["variant"], o["size"]) for o in self.rec["outputs"]], [("MP-G01", "dusk", [2560, 1440]), ("MP-G02", "daylight", [2560, 1440])])
        for o in self.rec["outputs"]:
            self.assertEqual((o["classification"]["class"], o["classification"]["deliverable"], o["classification"]["destination_asset"]), ("calibration-only", False, False))
            self.assertTrue(o["readback_pixels_equal"])
            self.assertFalse(o["file_digests_in_historical_set"])
            self.assertFalse(o["pixels_in_historical_fingerprints"])
            self.assertEqual(o["real_cents"], 0)
        self.assertEqual(self.rec["outputs"][1]["canvas_status"], "owner-selected private calibration canvas (#239 comment 7871614153)")
        self.assertNotIn("canvas_status", self.rec["outputs"][0])
        self.assertEqual(len(list((Path(self.tmp.name) / "a").iterdir())), 4)
        self.assertFalse(self.rec["satisfies_real_gates"])

    def test_cost_runs_through_the_planner_and_reconciler_unconfirmed(self):
        c = self.rec["cost"]
        self.assertEqual((c["items"], c["attempts_planned"], c["planning_cents_per_attempt"], c["worst_case_cents"]), (2, 6, 225, 1350))
        self.assertTrue(c["within_spend_ceiling"])
        self.assertEqual(c["reconciliation"]["status"], "reconciled")
        self.assertIn("provider-unconfirmed", c["price_status"])
        self.assertEqual((c["real_spend_cents"], c["dispatch_authorized"], c["spend_authorization"]), (0, False, None))

    def test_only_an_adapter_made_by_mock_adapter_is_accepted(self):
        forged = R.MockAdapter()
        self.assertIn("non-mock adapter refused", self.refused(copy.deepcopy(self.frozen), forged, self.tmp.name))

        class Live:
            kind, live = "mock", False

            def generate(self, request):
                raise AssertionError("never called")
        self.assertIn("non-mock adapter refused", self.refused(copy.deepcopy(self.frozen), Live(), self.tmp.name))
        live = R.mock_adapter()
        live.live = True
        self.assertIn("live provider switch is refused", self.refused(copy.deepcopy(self.frozen), live, self.tmp.name))

    def test_non_mock_modes_and_spend_authorizations_are_refused(self):
        why = self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name, mode="calibration")
        for t in ("not accepted", "V7", "locked in this build"):
            self.assertIn(t, why)
        why = self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name, mode="calibration", prompt_accepted=True, v7_granted=True)
        self.assertNotIn("V7", why)
        self.assertIn("locked in this build", why)
        self.assertIn("unknown mode", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name, mode="live"))
        self.assertIn("spend authorization is never used", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name,
                                                                        spend_authorization={"id": "anything"}))

    def test_every_frozen_input_is_enforced(self):
        for k, change in (("prompt_pair", lambda i: i["prompt_pair"].update(dusk_prompt_sha256=digest("other"))),
                          ("canvas", lambda i: i.update(canvas=[1920, 1080])),
                          ("camera_solution", lambda i: i["camera_solution"].update(focal_mm=50.0)),
                          ("background_pair", lambda i: i["background_pair"]["dusk"].update(geometry_sha256=digest("other"))),
                          ("placement", lambda i: i.update(placement="right"))):
            bad = copy.deepcopy(self.frozen)
            change(bad)
            self.assertIn(f"{k} differs from the frozen input", self.refused(bad, R.mock_adapter(), self.tmp.name), k)
        missing = copy.deepcopy(self.frozen)
        del missing["prompt_pair"]
        self.assertIn("prompt digest missing", self.refused(missing, R.mock_adapter(), self.tmp.name))
        extra = dict(copy.deepcopy(self.frozen), seed=1)
        self.assertIn("unexpected inputs", self.refused(extra, R.mock_adapter(), self.tmp.name))

    def test_a_forged_spec_or_an_unlocked_camera_is_refused(self):
        forged = copy.deepcopy(load(FQ.B.SPEC_OUT))
        for v in ("master", "dusk"):
            forged[v]["geometry"]["camera_solutions"]["primary"].update(focal_mm=35.0, camera_height_m=1.6)
        forged["spec_sha256"] = digest({k: v for k, v in forged.items() if k != "spec_sha256"})
        with self.assertRaises(R.Refused) as cm:
            R.frozen_inputs(forged)
        self.assertIn("differs from the committed building direction spec", str(cm.exception))
        self.assertIn("differs from the committed building direction spec", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name, spec=forged))
        inputs = copy.deepcopy(self.frozen)
        inputs["camera_solution"].update(focal_mm=35.0)
        self.assertIn("camera focal_mm 35.0 differs from the locked 70.0", self.refused(inputs, R.mock_adapter(), self.tmp.name))
        self.assertEqual(R.camera_problems(self.frozen["camera_solution"]), [])
        self.assertTrue(R.camera_problems(dict(self.frozen["camera_solution"], azimuth_deg=30.0)))
        committed = load(FQ.B.SPEC_OUT)
        bent = copy.deepcopy(committed)
        bent["master"]["geometry"]["camera_solutions"]["primary"]["camera_height_m"] = 1.6
        real_load = R.load
        with mock.patch.object(R, "load", lambda p: bent if p == FQ.B.SPEC_OUT else real_load(p)):
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs()
        msg = str(cm.exception)
        self.assertIn("does not hash to its spec_sha256", msg)
        self.assertIn("camera camera_height_m 1.6 differs from the locked 0.65", msg)
        bent["spec_sha256"] = digest({k: v for k, v in bent.items() if k != "spec_sha256"})
        with mock.patch.object(R, "load", lambda p: bent if p == FQ.B.SPEC_OUT else real_load(p)):
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs()
        self.assertIn("not derived from the committed spec", str(cm.exception))

    def test_a_consistent_double_tamper_on_disk_is_refused(self):
        import calibration_prompt as CP
        committed, draft, pair = load(FQ.B.SPEC_OUT), load(CP.PROMPT_OUT), load(CP.PAIR_OUT)
        bent = copy.deepcopy(committed)
        for v in ("master", "dusk"):
            bent[v]["geometry"]["massing"]["facade_height_m"] = 9.5
        bent["architecture_sha256"] = FQ.B.architecture_digest(bent)
        bent["spec_sha256"] = digest({k: v for k, v in bent.items() if k != "spec_sha256"})
        bent_draft = copy.deepcopy(draft)
        bent_draft["provenance"]["derived_from"]["building_spec"].update(spec_sha256=bent["spec_sha256"], architecture_sha256=bent["architecture_sha256"])
        bent_pair = dict(pair, architecture_sha256=bent["architecture_sha256"])
        real_load = R.load
        files = {FQ.B.SPEC_OUT: bent, CP.PROMPT_OUT: bent_draft, CP.PAIR_OUT: bent_pair}
        with mock.patch.object(R, "load", lambda p: files.get(p) or real_load(p)):
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs()
        msg = str(cm.exception)
        self.assertIn("not the master geometry derived from the active records", msg)
        self.assertNotIn("spec_sha256", msg)
        self.assertNotIn("does not hash to its architecture_sha256", msg)
        with self.assertRaises(R.Refused) as cm:
            R.frozen_inputs(pair=dict(pair, architecture_sha256=digest("other")))
        self.assertIn("do not name the same architecture_sha256", str(cm.exception))
        arch_only = copy.deepcopy(committed)
        arch_only["architecture_sha256"] = digest("other")
        arch_only["spec_sha256"] = digest({k: v for k, v in arch_only.items() if k != "spec_sha256"})
        with mock.patch.object(R, "load", lambda p: arch_only if p == FQ.B.SPEC_OUT else real_load(p)):
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs()
        self.assertIn("does not hash to its architecture_sha256", str(cm.exception))
        dusk_only = copy.deepcopy(committed)
        dusk_only["dusk"]["geometry"]["massing"]["facade_height_m"] = 9.5
        dusk_only["architecture_sha256"] = FQ.B.architecture_digest(dusk_only)
        dusk_only["spec_sha256"] = digest({k: v for k, v in dusk_only.items() if k != "spec_sha256"})
        files = {FQ.B.SPEC_OUT: dusk_only, CP.PROMPT_OUT: dict(draft, provenance={"derived_from": {"building_spec": {
                     "spec_sha256": dusk_only["spec_sha256"], "architecture_sha256": dusk_only["architecture_sha256"]}}}),
                 CP.PAIR_OUT: dict(pair, architecture_sha256=dusk_only["architecture_sha256"])}
        with mock.patch.object(R, "load", lambda p: files.get(p) or real_load(p)):
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs()
        self.assertIn("not the master geometry derived from the active records", str(cm.exception))

    def test_an_output_matching_historical_pixels_is_refused(self):
        px = self.rec["outputs"][0]["canonical_pixel_sha256"]
        with mock.patch.object(R, "historical_pixel_digests", return_value=frozenset({px})):
            self.assertIn("matches pinned historical artwork", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), Path(self.tmp.name) / "h"))

    def test_only_prompts_pinned_in_the_freeze_candidate_run(self):
        import calibration_prompt as CP
        freeze, pair = load(CP.FREEZE_OUT), load(CP.PAIR_OUT)
        self.assertEqual(R.freeze_problems(freeze, pair, freeze["shared_specification"]["architecture_sha256"]), [])

        def resealed(f):
            f["freeze_candidate_sha256"] = digest({k: v for k, v in f.items() if k != "freeze_candidate_sha256"})
            return f
        bad = copy.deepcopy(freeze)
        bad["prompts"]["MP-G01"]["prompt_sha256"] = digest("another prompt")
        with self.assertRaises(R.Refused) as cm:
            R.frozen_inputs(freeze=resealed(bad))
        self.assertIn("dusk prompt digest is not pinned", str(cm.exception))
        bad = copy.deepcopy(freeze)
        bad["prompts"]["MP-G02"]["prompt_sha256"] = digest("another prompt")
        with self.assertRaises(R.Refused) as cm:
            R.frozen_inputs(freeze=resealed(bad))
        self.assertIn("daylight prompt digest is not pinned", str(cm.exception))
        for k, v, msg in (("status", "frozen", "status is not"), ("pair_sha256", digest("x"), "does not name this spec")):
            bad = copy.deepcopy(freeze)
            bad[k] = v
            with self.assertRaises(R.Refused) as cm:
                R.frozen_inputs(freeze=resealed(bad))
            self.assertIn(msg, str(cm.exception))
        bad = copy.deepcopy(freeze)
        bad["status"] = "frozen"
        with self.assertRaises(R.Refused) as cm:
            R.frozen_inputs(freeze=bad)
        self.assertIn("does not hash", str(cm.exception))
        real = R.load
        with mock.patch.object(R, "load", lambda p: resealed(dict(copy.deepcopy(freeze), prompts={})) if p == CP.FREEZE_OUT else real(p)):
            self.assertIn("not pinned in the freeze candidate", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name))

    def test_frozen_inputs_refuse_a_draft_and_manifest_that_disagree_or_a_broken_pair(self):
        import calibration_prompt as CP
        draft, pair = load(CP.PROMPT_OUT), load(CP.PAIR_OUT)
        bad = copy.deepcopy(pair)
        bad["daylight"]["prompt_sha256"] = digest("other")
        with self.assertRaises(R.Refused):
            R.frozen_inputs(draft=draft, pair=bad)
        bad = copy.deepcopy(pair)
        bad["pair_problems"] = ["non-lighting divergence in the framing section"]
        with self.assertRaises(R.Refused):
            R.frozen_inputs(draft=draft, pair=bad)

    def test_a_returned_canvas_other_than_the_requested_one_is_refused(self):
        real = R.render
        with mock.patch.object(R, "render", lambda g, c, k, canvas: real(g, c, k, [1920, 1088])):
            self.assertIn("differs from the requested native canvas", self.refused(copy.deepcopy(self.frozen), R.mock_adapter(), self.tmp.name))

    def test_registration_refuses_calibration_originals_historical_digests_and_their_lineage(self):
        ex = self.rec["calibration_original_exclusions"]["canonical_pixel_sha256"] + self.files
        for d in ex:
            self.assertTrue(R.registration_refusal(d, ex, historical=self.hist).startswith("calibration-original"))
        h = sorted(self.hist)[0]
        self.assertTrue(R.registration_refusal(h, [], historical=self.hist).startswith("historical-digest"))
        child = digest("child")
        self.assertTrue(R.registration_refusal(child, [], {child: {"derived_from": [h]}}, historical=self.hist).startswith("lineage-reaches-historical-artwork"))
        px = sorted(R.historical_pixel_digests(self.hist))[0]
        self.assertTrue(R.registration_refusal(px, [], historical=self.hist).startswith("historical-pixels"))
        root = self.rec["calibration_original_exclusions"]["canonical_pixel_sha256"][0]
        rr = digest("root-receipt")
        child, grandchild = digest("child-of-calibration"), digest("grandchild-of-calibration")
        g = {root: {"origin": "original-provider-generation", "provider_receipt_sha256": rr},
             child: {"derived_from": [root], "transformation": "resample-0.75"}, grandchild: {"source": child}}
        for d in (child, grandchild):
            self.assertTrue(R.registration_refusal(d, ex, g, {rr: root}, self.hist).startswith("calibration-original-lineage"), d)
        self.assertIsNone(R.registration_refusal(child, [], g, {rr: root}, self.hist))
        clean, receipt = digest("clean"), digest("receipt")
        g = {clean: {"origin": "original-provider-generation", "provider_receipt_sha256": receipt}}
        self.assertIsNone(R.registration_refusal(clean, ex, g, {receipt: clean}, self.hist))
        self.assertTrue(R.registration_refusal(clean, ex, g, None, self.hist).startswith("lineage-not-recorded"))


class FirstCandidateQC(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = FQ.build()
        cls.spec = load(FQ.B.SPEC_OUT)
        cls.geom = cls.spec["master"]["geometry"]
        cls.cam = cls.b["run"]["inputs"]["camera_solution"]
        cls.day = R.render(cls.geom, cls.cam, "daylight", R.CANVAS)
        cls.dims = FQ.qx60_proxy_dims()

    def test_committed_qc_is_a_fresh_derivation(self):
        self.assertEqual(load(FQ.RUN_OUT), json.loads(json.dumps(self.b)))

    def test_automated_qc_passes_and_photorealism_holds_for_the_reviewer(self):
        self.assertEqual(self.b["automated_qc"], "pass")
        self.assertTrue(self.b["overall"].startswith("hold"))
        self.assertFalse(self.b["satisfies_real_gates"])
        for kind in ("dusk", "daylight"):
            q = self.b["qc"][kind]
            self.assertEqual((q["registration"]["status"], q["sign_zones"]["status"], q["photorealism"]["status"]), ("pass", "pass", "hold"))
            self.assertEqual(q["photorealism"]["automated"]["compared_fingerprints"], 716)
            self.assertTrue(all(i["status"] == "pending-independent-reviewer" for i in q["photorealism"]["human_items"]))
        self.assertTrue(self.b["matched_pair_pixels"]["identical"])
        self.assertEqual(self.b["exclusion"]["status"], "pass")
        self.assertIn("non-OEM", self.b["placement_proof_vehicle"]["basis"])

    def test_every_bad_fixture_is_rejected(self):
        f = self.b["bad_fixtures"]
        self.assertEqual(set(f), {"wrong_horizon", "vehicle_width_out_of_tolerance", "historical_digest", "sign_zone_clipped_by_frame", "sign_zone_under_ui_area",
                                  "mark_in_sign_zone"})
        self.assertTrue(self.b["every_bad_fixture_rejected"])
        self.assertEqual(f["wrong_horizon"]["failing"], ["horizon_y_norm"])
        self.assertEqual(f["vehicle_width_out_of_tolerance"]["failing"], ["vehicle_frame_width_pct"])
        self.assertEqual(f["historical_digest"]["image_qc_duplicate_historical"], "fail")
        self.assertTrue(f["historical_digest"]["registration_of_historical_pixel_digest"].startswith("historical-pixels"))
        self.assertTrue(f["sign_zone_clipped_by_frame"]["zones"]["emblem_zone"]["touches_frame"])
        self.assertTrue(f["sign_zone_under_ui_area"]["zones"]["emblem_zone"]["in_ui_area"])
        self.assertFalse(f["mark_in_sign_zone"]["zones"]["emblem_zone"]["plain"])

    def test_each_registration_measurement_gates_on_its_own(self):
        placed = R.place_vehicle(self.day, self.cam, self.dims)
        self.assertEqual(FQ.registration(self.day, "daylight", placed, self.cam, self.geom)["status"], "pass")
        recs, tol = FQ.locked()
        good_plate, good_vehicle = FQ.measure_plate(self.day, "daylight"), FQ.measure_vehicle(placed)
        for key, t in (("horizon_y_norm", "horizon_y_norm"), ("roofline_deg", "facade_yaw_deg"), ("facade_left_x_norm", "anchor_norm"),
                       ("frame_width_pct", "frame_width_pct"), ("anchor_x_norm", "anchor_norm")):
            plate, veh = dict(good_plate), dict(good_vehicle)
            (plate if key in plate else veh)[key] += 2 * tol[t]
            with mock.patch.object(FQ, "measure_plate", return_value=plate), mock.patch.object(FQ, "measure_vehicle", return_value=veh):
                r = FQ.registration(self.day, "daylight", placed, self.cam, self.geom)
            self.assertEqual(r["status"], "fail", key)
        r = FQ.registration(self.day, "daylight", placed, dict(self.cam, focal_mm=50.0), self.geom)
        self.assertEqual([c["id"] for c in r["checks"] if c["status"] != "pass"], ["camera_solution_is_locked"])
        self.assertEqual(FQ.registration(self.day, "daylight", self.day, self.cam, self.geom)["status"], "fail")
        self.assertTrue(all("projection-derived placement proof" in c["basis"] for c in r["checks"] if c["id"].startswith("vehicle_")))
        dirty = np.array(self.day)
        dirty[1300:1310, 100:110] = R.VEHICLE_MARKER
        dirty = Image.fromarray(dirty)
        r = FQ.registration(dirty, "daylight", R.place_vehicle(dirty, self.cam, self.dims), self.cam, self.geom)
        self.assertEqual(r["status"], "fail")
        self.assertEqual(next(c for c in r["checks"] if c["id"] == "placement_marker_absent_from_plate")["status"], "fail")
        self.assertEqual(next(c for c in r["checks"] if c["id"] == "vehicle_frame_width_pct")["status"], "pass")

    def test_each_sign_zone_check_gates_on_its_own(self):
        self.assertEqual(FQ.sign_zones(self.day, "daylight", self.cam, self.geom)["status"], "pass")
        zc = R.colours("daylight")["emblem_zone"]
        wing = R.colours("daylight")["wing_right"]
        z = FQ.sign_zones(self.day, "daylight", self.cam, self.geom)["zones"]["emblem_zone"]
        x0, y0, x1, y1 = z["bbox_px"]
        g = dict(self.geom, camera_solutions={"_": self.cam})
        poly = next(p["poly"] for p in FQ.B.primitives(g, "_", R.CANVAS) if p["role"] == "emblem_zone")
        inner, band = FQ._zone_masks(poly, *R.CANVAS)
        p = np.pad(band, 1)
        touching = inner & np.logical_or.reduce([p[1 + dy:1441 + dy, 1 + dx:2561 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
        cases = {}
        a = np.array(self.day)
        a[700, 2559] = zc
        cases["touches_frame"] = a
        a = np.array(self.day)
        a[20, 1200] = zc
        cases["in_ui_area"] = a
        a = np.array(self.day)
        a[y0 + 20:y0 + 60, x0 - 30:x0 - 1] = zc
        cases["area_ratio_upper"] = a
        a = np.array(self.day)
        a[tuple(np.argwhere(touching)[0])] = (0, 0, 0)
        cases["plain"] = a
        a = np.array(self.day)
        a[tuple(np.argwhere(band)[len(np.argwhere(band)) // 2])] = (0, 0, 0)
        cases["edge_band_plain"] = a
        expect = {"touches_frame": False, "in_ui_area": False, "plain": True, "edge_band_plain": True}
        for k, arr in cases.items():
            r = FQ.sign_zones(Image.fromarray(arr), "daylight", self.cam, self.geom)
            self.assertEqual(r["status"], "fail", k)
            e = r["zones"]["emblem_zone"]
            for o, v in expect.items():
                if o != k:
                    self.assertEqual(e[o], v, (k, o))
            if k == "area_ratio_upper":
                self.assertGreater(e["area_ratio"], FQ.MAX_ZONE_AREA_RATIO)
            else:
                self.assertTrue(FQ.MIN_ZONE_AREA_RATIO <= e["area_ratio"] <= FQ.MAX_ZONE_AREA_RATIO, k)
        self.assertEqual(FQ.EDGE_MARGIN_PX, 1)
        real = FQ._zone_masks

        def partial(poly, w, h):
            i, b = real(poly, w, h)
            return i & (np.arange(w)[None, :] > x0 + 40), b & (np.arange(w)[None, :] > x0 + 40)
        a = np.array(self.day)
        a[y0:y1 + 1, x0:x0 + 40] = wing
        with mock.patch.object(FQ, "_zone_masks", partial):
            e = FQ.sign_zones(Image.fromarray(a), "daylight", self.cam, self.geom)["zones"]["emblem_zone"]
        self.assertEqual((e["plain"], e["edge_band_plain"], e["status"]), (True, True, "fail"))
        self.assertLess(e["area_ratio"], FQ.MIN_ZONE_AREA_RATIO)
        blank = np.array(self.day)
        blank[np.all(blank == np.array(zc, np.uint8), axis=2)] = R.colours("daylight")["wing_right"]
        r = FQ.sign_zones(Image.fromarray(blank), "daylight", self.cam, self.geom)
        self.assertEqual((r["zones"]["emblem_zone"]["present"], r["zones"]["emblem_zone"]["status"], r["status"]), (False, "fail", "fail"))

    def test_the_historical_fixture_needs_the_pixel_leg(self):
        px0 = sorted(R.historical_pixel_digests(load_full_historical()))[0]
        real = R.registration_refusal
        with mock.patch.object(R, "registration_refusal", lambda d, *a, **k: None if d == px0 else real(d, *a, **k)):
            b = FQ.build()
        self.assertIsNone(b["bad_fixtures"]["historical_digest"]["registration_of_historical_pixel_digest"])
        self.assertFalse(b["bad_fixtures"]["historical_digest"]["rejected"])

    def test_pair_geometry_agrees_on_the_mock_pair_and_rejects_each_bad_fixture(self):
        pg = self.b["pair_geometry"]
        self.assertEqual((pg["status"], pg["failing"], pg["independent_reviewer_must_confirm"]), ("pass", [], True))
        self.assertEqual({c["id"] for c in pg["checks"]}, {"horizon_row", "horizon_tilt", "roofline_row_at_centre", "roofline_angle", "facade_left", "facade_right",
                                                           "mullion_spacing", "mullion_count", "canopy_edge", "sign_zone_emblem", "sign_zone_wordmark"})
        f = pg["bad_fixtures"]
        self.assertEqual(set(f), {"shifted_roofline", "different_facade_length", "moved_sign_zone", "tilted_horizon"})
        self.assertTrue(all(v["rejected"] for v in f.values()))
        self.assertIn("roofline_row_at_centre", f["shifted_roofline"]["failing"])
        self.assertTrue({"facade_left", "facade_right"} & set(f["different_facade_length"]["failing"]))
        self.assertEqual(f["moved_sign_zone"]["failing"], ["sign_zone_emblem"])
        self.assertIn("horizon_tilt", f["tilted_horizon"]["failing"])
        self.assertTrue(self.b["every_bad_fixture_rejected"])
        dusk = FQ.pair_geometry(R.render(self.geom, self.cam, "dusk", R.CANVAS), "dusk")
        day = FQ.pair_geometry(self.day, "daylight")
        self.assertEqual(dusk["mullion_count"], 21)
        for key, delta in (("horizon_row", 3), ("horizon_tilt", 3), ("roofline_row_at_centre", 4), ("facade_left", 4), ("facade_right", 4), ("mullion_spacing", 3),
                           ("roofline_angle", 0.06), ("mullion_count", 1)):
            bad = dict(day, **{key: day[key] + delta})
            self.assertEqual(FQ.compare_pair(dusk, bad)["failing"], [key], key)
        for key in ("canopy_edge", "sign_zone_emblem", "sign_zone_wordmark"):
            bad = dict(day, **{key: [day[key][0] + 4] + day[key][1:]})
            self.assertEqual(FQ.compare_pair(dusk, bad)["failing"], [key], key)
            self.assertEqual(FQ.compare_pair(dusk, dict(day, **{key: None}))["failing"], [key], key)
        self.assertEqual(FQ.compare_pair(dusk, dict(day, mullion_count=0))["failing"], ["mullion_count"])
        self.assertEqual(FQ.compare_pair(dict(dusk, mullion_count=0), dict(day, mullion_count=0))["failing"], ["mullion_count"])

    def test_a_failed_pair_geometry_or_an_accepted_pair_fixture_fails_the_build(self):
        real = FQ.compare_pair
        with mock.patch.object(FQ, "compare_pair", lambda a, b: dict(real(a, b), status="fail", failing=["horizon_row"])):
            b = FQ.build()
            self.assertEqual((b["automated_qc"], b["overall"]), ("fail", "fail"))
        with mock.patch.object(FQ, "pair_geometry_fixtures", lambda *a: {"tilted_horizon": {"status": "pass", "failing": [], "rejected": False}}):
            self.assertFalse(FQ.build()["every_bad_fixture_rejected"])

    def test_a_pair_that_differs_in_geometry_or_a_failed_exclusion_fails_the_automated_qc(self):
        real = FQ.measure_plate

        def drift(im, kind):
            m = real(im, kind)
            return dict(m, horizon_y_norm=m["horizon_y_norm"] + 0.001) if kind == "dusk" else m
        with mock.patch.object(FQ, "measure_plate", drift):
            b = FQ.build()
        self.assertEqual(b["qc"]["dusk"]["registration"]["status"], "pass")
        self.assertFalse(b["matched_pair_pixels"]["identical"])
        self.assertEqual(b["automated_qc"], "fail")
        real_ex = FQ.exclusion
        with mock.patch.object(FQ, "exclusion", lambda *a: (dict(real_ex(*a)[0], status="fail"), None, None)):
            self.assertEqual(FQ.build()["automated_qc"], "fail")

    def test_photorealism_fails_on_a_historical_match_or_a_wrong_size(self):
        hist = load_full_historical()
        with tempfile.TemporaryDirectory() as tmp:
            png = Path(tmp) / "c.png"
            self.day.save(png)
            dusk = R.render(self.geom, self.cam, "dusk", R.CANVAS)
            import image_fingerprint as F
            own = {"file_sha256": FQ.Q.sha256_file(png), "canonical_pixel_sha256": F.canonical_pixel_sha256(self.day), "dhash64": F.dhash64(self.day),
                   "scene_dhash64": F.scene_dhash64(self.day)}
            self.assertEqual(FQ.photorealism(self.day, dusk, png, hist, {})["status"], "hold")
            self.assertEqual(FQ.photorealism(self.day, dusk, png, hist, {own["file_sha256"]: own})["status"], "fail")
            self.assertEqual(FQ.photorealism(self.day, dusk, png, hist | {own["file_sha256"]}, {})["status"], "fail")
            small = self.day.crop((0, 0, 1920, 1080))
            small.save(png)
            self.assertEqual(FQ.photorealism(small, dusk, png, hist, {})["status"], "fail")


if __name__ == "__main__":
    unittest.main()


class PersistentExclusionRecord(unittest.TestCase):
    def test_registration_reads_the_runner_exclusion_record(self):
        w, p = "a" * 64, "b" * 64
        with tempfile.TemporaryDirectory() as t:
            f = Path(t, "calibration-original-exclusions.json")
            f.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"item": "x", "webp_sha256": w, "provider_png_sha256": p}]}))
            for d in (w, p):
                self.assertTrue(R.registration_refusal(d, [], historical=set(), historical_pixels=set(), exclusion_record=str(f)).startswith("calibration-original"))
            self.assertNotEqual((R.registration_refusal("c" * 64, [], historical=set(), historical_pixels=set(), exclusion_record=str(f)) or "")[:20],
                                "calibration-original")
            with mock.patch.dict(R.os.environ, {R.EXCLUSION_RECORD_ENV: str(f)}):
                self.assertTrue(R.registration_refusal(w, [], historical=set(), historical_pixels=set()).startswith("calibration-original"))
            for bad in ("not json", json.dumps({"schema": "x", "entries": []}), json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": "z"}]})):
                f.write_text(bad)
                self.assertTrue(R.registration_refusal("c" * 64, [], historical=set(), historical_pixels=set(), exclusion_record=str(f))
                                .startswith("calibration-exclusion-record-unreadable"))
            self.assertTrue(R.registration_refusal("c" * 64, [], historical=set(), historical_pixels=set(), exclusion_record=str(Path(t, "missing.json")))
                            .startswith("calibration-exclusion-record-unreadable"))

    def test_the_record_is_mandatory_wherever_calibration_outputs_exist(self):
        w, p = "a" * 64, "b" * 64
        kw = dict(historical=set(), historical_pixels=set())
        with tempfile.TemporaryDirectory() as t:
            self.assertEqual(R.calibration_dir_problems(t), [])
            Path(t, "x.provenance.json").write_text(json.dumps({"kind": "calibration", "webp_sha256": w, "provider_png_sha256": p}))
            self.assertIn("missing or unreadable", R.calibration_dir_problems(t)[0])
            self.assertTrue(R.registration_refusal("c" * 64, [], calibration_dir=t, **kw).startswith("calibration-exclusion-record-incomplete"))
            with mock.patch.dict(R.os.environ, {R.CALIBRATION_DIR_ENV: t}):
                self.assertTrue(R.registration_refusal("c" * 64, [], **kw).startswith("calibration-exclusion-record-incomplete"))
            rec = Path(t, R.EXCLUSION_RECORD_FILE)
            rec.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": w, "provider_png_sha256": "d" * 64}]}))
            self.assertIn("not in the exclusion record", R.calibration_dir_problems(t)[0])
            rec.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": w, "provider_png_sha256": p}]}))
            self.assertEqual(R.calibration_dir_problems(t), [])
            self.assertTrue(R.registration_refusal(p, [], calibration_dir=t, **kw).startswith("calibration-original"), "the record beside the outputs is read")
            Path(t, "y.provenance.json").write_text(json.dumps({"kind": "plate", "webp_sha256": "e" * 64}))
            self.assertEqual(R.calibration_dir_problems(t), [], "non-calibration outputs need no entry")

    def test_a_second_record_never_replaces_the_one_beside_the_outputs(self):
        w, p = "a" * 64, "b" * 64
        kw = dict(historical=set(), historical_pixels=set())
        with tempfile.TemporaryDirectory() as t, tempfile.TemporaryDirectory() as other:
            Path(t, "x.provenance.json").write_text(json.dumps({"kind": "calibration", "webp_sha256": w, "provider_png_sha256": p}))
            Path(t, R.EXCLUSION_RECORD_FILE).write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": w, "provider_png_sha256": p}]}))
            empty = Path(other, "empty.json")
            empty.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": []}))
            with mock.patch.dict(R.os.environ, {R.CALIBRATION_DIR_ENV: t, R.EXCLUSION_RECORD_ENV: str(empty)}):
                self.assertTrue(R.registration_refusal(w, [], **kw).startswith("calibration-original"))
            self.assertTrue(R.registration_refusal(w, [], calibration_dir=t, exclusion_record=str(empty), **kw).startswith("calibration-original"))
            extra = Path(other, "extra.json")
            extra.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": "c" * 64, "provider_png_sha256": "d" * 64}]}))
            self.assertTrue(R.registration_refusal("c" * 64, [], calibration_dir=t, exclusion_record=str(extra), **kw).startswith("calibration-original"))

    def test_images_without_provenance_non_object_provenance_and_refused_entries(self):
        kw = dict(historical=set(), historical_pixels=set())
        with tempfile.TemporaryDirectory() as t:
            img = Path(t, "crash.png")
            img.write_bytes(b"\x89PNG\r\n\x1a\nbytes")
            sha = R.sha_file(img)
            self.assertIn("missing or unreadable", R.calibration_dir_problems(t)[0], "an image written before its provenance")
            self.assertTrue(R.registration_refusal("c" * 64, [], calibration_dir=t, **kw).startswith("calibration-exclusion-record-incomplete"))
            rec = Path(t, R.EXCLUSION_RECORD_FILE)
            rec.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": [{"webp_sha256": None, "provider_png_sha256": sha, "refused": True}]}))
            self.assertEqual(R.calibration_dir_problems(t), [])
            Path(t, "sub").mkdir()
            Path(t, "sub", "late.webp").write_bytes(b"RIFF....WEBP")
            self.assertIn("late.webp", R.calibration_dir_problems(t)[0], "nested files are scanned")
            Path(t, "sub", "late.webp").unlink()
            Path(t, "sub", "n.provenance.json").write_text(json.dumps({"kind": "calibration", "webp_sha256": "e" * 64, "provider_png_sha256": "f" * 64}))
            self.assertIn("not in the exclusion record", R.calibration_dir_problems(t)[0], "nested provenance is scanned")
            Path(t, "sub", "n.provenance.json").unlink()
            Path(t, "bad.provenance.json").write_text("[1, 2]")
            self.assertEqual(R.calibration_dir_problems(t), ["bad.provenance.json: provenance is not an object"])
            Path(t, "bad.provenance.json").unlink()
            for bad in ([{"webp_sha256": None, "provider_png_sha256": sha}], [{"webp_sha256": "a" * 64}], ["x"]):
                rec.write_text(json.dumps({"schema": R.EXCLUSION_RECORD_SCHEMA, "entries": bad}))
                self.assertIn("missing or unreadable", R.calibration_dir_problems(t)[0], bad)

    def test_symlinks_are_refused_in_a_calibration_directory(self):
        import os
        with tempfile.TemporaryDirectory() as t, tempfile.TemporaryDirectory() as elsewhere:
            target = Path(elsewhere, "real.png")
            target.write_bytes(b"\x89PNG\r\n\x1a\nbytes")
            os.symlink(target, Path(t, "link.png"))
            self.assertEqual(R.calibration_dir_problems(t), ["symlinks are not allowed in a calibration directory: link.png"])
            Path(t, "link.png").unlink()
            os.symlink(elsewhere, Path(t, "linkdir"))
            self.assertIn("linkdir", R.calibration_dir_problems(t)[0])
            self.assertTrue(R.registration_refusal("c" * 64, [], calibration_dir=t, historical=set(), historical_pixels=set())
                            .startswith("calibration-exclusion-record-incomplete"))

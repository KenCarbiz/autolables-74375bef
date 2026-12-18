"""Virtual calibration scene regressions: synthetic geometry only."""
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

import copy
import hashlib

from calibration_packet import build
from virtual_calibration_scene import camera_matrices, estimate_from_reference, horizon_y, project, render, solve, vehicle_points, virtual_capture

VEH = {"wheelbase_m": 2.9, "length_m": 5.0, "width_m": 1.98, "height_m": 1.77, "track_m": 1.7, "front_overhang_m": 0.95, "tyre_radius_m": 0.38}
CAM = {"azimuth_deg": 40.0, "camera_height_m": 0.9, "distance_m": 8.0, "focal_mm": 70.0, "target_x_m": 0.2, "target_y_m": 0.0, "target_z_m": 0.8}
PILOT = json.loads((Path(__file__).parent / "calibration-pilot-qx65-v1.json").read_text())


def marks(cam=CAM, w=1536, h=1024, noise=0.0, names=None):
    pts = vehicle_points(VEH)
    names = names or sorted(n for n in pts if n.endswith("_contact") or n.endswith("_wheel_centre"))
    uv = project(cam, [pts[n] for n in names], w, h)
    rng = np.random.default_rng(7)
    uv = uv + rng.normal(0, noise, uv.shape) if noise else uv
    return {"reference_sha256": "0" * 64, "width": w, "height": h, "points": {n: [float(a), float(b)] for n, (a, b) in zip(names, uv)}}


class Scene(unittest.TestCase):
    def test_horizon_row_equals_the_projection_of_a_distant_point_at_eye_height(self):
        w, h = 1536, 1024
        for cam in (CAM, dict(CAM, camera_height_m=0.4, target_z_m=1.2), dict(CAM, camera_height_m=2.5, target_z_m=0.2)):
            K, R, c = camera_matrices(cam, w, h)
            fwd = np.array([R[2][0], R[2][1], 0.0])
            fwd /= np.linalg.norm(fwd)
            far = c + 1e6 * fwd
            (_, y), = project(cam, [far], w, h)
            self.assertAlmostEqual(horizon_y(cam, w, h), float(y), delta=0.01)
        down = dict(CAM, camera_height_m=2.5, target_z_m=0.2)
        up = dict(CAM, camera_height_m=0.4, target_z_m=1.2)
        self.assertLess(horizon_y(down, w, h), h / 2)
        self.assertGreater(horizon_y(up, w, h), h / 2)

    def test_known_camera_is_recovered_when_focal_is_fixed(self):
        init = dict(CAM, azimuth_deg=50, camera_height_m=1.3, distance_m=6, target_x_m=0, target_z_m=0.6)
        r = estimate_from_reference(marks(), VEH, init, ("target_y_m", "focal_mm"))
        for k in ("azimuth_deg", "camera_height_m", "distance_m", "target_x_m", "target_z_m"):
            self.assertAlmostEqual(r["params"][k], CAM[k], places=3, msg=k)
        self.assertLess(r["rms_px"], 1e-3)

    def test_wrong_focal_leaves_a_residual(self):
        r = estimate_from_reference(marks(noise=0.5), VEH, dict(CAM, focal_mm=24), ("target_y_m", "focal_mm"))
        self.assertGreater(r["rms_px"], 2.0)

    def test_an_image_fit_is_always_an_estimate(self):
        r = estimate_from_reference(marks(), VEH, CAM, ("target_y_m", "focal_mm"))
        self.assertEqual((r["status"], r["method_kind"]), ("estimated", "image-estimate"))
        self.assertNotIn("verified", json.dumps(r).replace("never registrable as verified", ""))

    def test_free_focal_uncertainty_grows_with_marking_error(self):
        names = ["front_driver_contact", "rear_driver_contact", "front_passenger_contact", "front_driver_wheel_centre", "rear_driver_wheel_centre"]
        sd = [estimate_from_reference(marks(noise=n, names=names), VEH, dict(CAM, focal_mm=40), ("target_y_m",))["sigma"]["focal_mm"] for n in (0.5, 4.0)]
        self.assertGreater(sd[1], 4 * sd[0])

    def test_annotations_must_name_known_points_and_be_enough(self):
        a = marks(); a["points"]["roof_badge"] = [1, 1]
        with self.assertRaises(ValueError):
            estimate_from_reference(a, VEH, CAM)
        a = marks(names=["front_driver_contact", "rear_driver_contact", "front_passenger_contact"])
        with self.assertRaises(ValueError):
            estimate_from_reference(a, VEH, CAM)

    def test_virtual_capture_is_exact_and_reproducible(self):
        scene = {"profile": "mp-ref02-desktop", "width": 1920, "height": 1080, "vehicle": VEH, "camera": CAM}
        a, b = virtual_capture(scene), virtual_capture(json.loads(json.dumps(scene)))
        self.assertEqual(a["capture_sha256"], b["capture_sha256"])
        self.assertEqual(a["method_kind"], "virtual-reference-capture")
        uv = project(CAM, [vehicle_points(VEH)["front_driver_contact"]], 1920, 1080)[0]
        self.assertAlmostEqual(a["projected_points"]["front_driver_contact"][0], uv[0], places=2)
        c = virtual_capture(dict(scene, camera=dict(CAM, focal_mm=71)))
        self.assertNotEqual(a["scene_sha256"], c["scene_sha256"])
        with self.assertRaises(ValueError):
            virtual_capture(dict(scene, camera={k: v for k, v in CAM.items() if k != "focal_mm"}))

    def test_render_is_deterministic_and_never_scales_a_reference(self):
        scene = {"width": 640, "height": 400, "vehicle": VEH, "camera": CAM}
        with tempfile.TemporaryDirectory() as d:
            a, b = render(scene, f"{d}/a.png"), render(scene, f"{d}/b.png")
            self.assertEqual(a, b)
            Image.new("RGBA", (320, 200)).save(f"{d}/ref.png")
            with self.assertRaises(ValueError):
                render(scene, f"{d}/c.png", f"{d}/ref.png")

    def test_pilot_labels_every_unestablished_dimension(self):
        src = PILOT["vehicle_sources"]
        self.assertEqual(set(src), set(k for k in PILOT["vehicle"] if k != "model"))
        self.assertTrue(all(v["status"] in {"oem-cited", "third-party", "estimated"} for v in src.values()))
        self.assertTrue(all("source" in v for v in src.values() if v["status"] != "estimated"))
        self.assertEqual(PILOT["annotation"]["status"], "estimated")
        self.assertNotEqual(PILOT["camera"], "cr-premium-hero")


    def test_packet_builds_reproducibly_and_registers_nothing(self):
        with tempfile.TemporaryDirectory() as d:
            ref = Path(d) / "ref.png"
            Image.new("RGBA", (1536, 1024), (0, 0, 0, 0)).save(ref)
            pilot = copy.deepcopy(PILOT)
            pilot["reference"]["sha256"] = hashlib.sha256(ref.read_bytes()).hexdigest()
            pilot["annotation"]["points"] = marks()["points"]
            a, b = build(pilot, ref, Path(d) / "a"), build(pilot, ref, Path(d) / "b")
            self.assertEqual(a["proofs"], b["proofs"])
            meas = json.loads((Path(d) / "a" / "measurements.json").read_text())
            self.assertTrue(all(m["status"] == "estimated" for m in meas))
            self.assertTrue(all(m["method_kind"] != "virtual-reference-capture" or len(m["scene_sha256"]) == 64 for m in meas))
            self.assertIn("Independent review packet", (Path(d) / "a" / "INDEPENDENT-REVIEW.md").read_text())
            pilot["reference"]["sha256"] = "0" * 64
            with self.assertRaises(ValueError):
                build(pilot, ref, Path(d) / "c")


if __name__ == "__main__":
    unittest.main()

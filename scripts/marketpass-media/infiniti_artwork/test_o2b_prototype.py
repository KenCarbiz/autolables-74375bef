"""O2b prototype, the part the ordinary Python environment can run: a full-size geometry pass and the recorded render run.

The photographic render itself is a manual step (o2b_render.py, needs the bpy module) and is not run here.
"""
import copy
import importlib.util
import unittest
from unittest import mock

import numpy as np

import o2b_scene as S
from common import HERE, OUT, digest, load

MANIFEST = OUT / "o2b-proof-manifest-v1.json"
HAS_BPY = importlib.util.find_spec("bpy") is not None


class GeometryPass(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.spec = S.spec()
        cls.day = {p: S.geometry_pass("daylight", k, s=cls.spec) for p, k in S.PLACEMENTS}

    def test_exact_native_size_and_daylight_equals_dusk(self):
        for p, k in S.PLACEMENTS:
            dusk = S.geometry_pass("dusk", k, s=self.spec)
            for name in ("ids", "depth"):
                self.assertEqual(dusk[name].shape, (1080, 1920))
                self.assertEqual(dusk[name].tobytes(), self.day[p][name].tobytes(), (p, name))

    def test_a_dusk_only_geometry_change_is_seen(self):
        real = S.meshes

        def moved(s=None, vehicle=True):
            out = real(s, vehicle)
            if S._planted == "dusk":
                mesh = next(m for m in out if m["name"] == "roof")
                mesh["verts"] = [[x, y, z + 0.5] for x, y, z in mesh["verts"]]
            return out
        light = S.lighting

        def note(variant, s=None):
            S._planted = variant
            return light(variant, s)
        with mock.patch.object(S, "meshes", moved), mock.patch.object(S, "lighting", note), mock.patch.object(S, "_planted", None, create=True):
            self.assertNotEqual(S.geometry_pass("dusk", "primary", s=self.spec)["sha256"], self.day["center"]["sha256"])

    def test_a_smaller_pass_is_not_native(self):
        self.assertNotEqual(S.geometry_pass("daylight", "primary", size=(1920, 1088), s=self.spec)["ids"].shape, (1080, 1920))

    def test_right_placement_moves_the_proxy_sideways_only(self):
        box = {}
        for p, g in self.day.items():
            ys, xs = np.nonzero(g["ids"] == g["names"].index("vehicle_proxy_block") + 1)
            box[p] = (int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max()))
        shift = round((S.camera("right")["shift_x"] - S.camera("primary")["shift_x"]) * 1920)
        self.assertEqual(shift, 269)
        self.assertTrue(all(abs(box["right"][i] - box["center"][i] - shift) <= 1 for i in (0, 1)), box)
        self.assertEqual(box["right"][2:], box["center"][2:])

    def test_the_architecture_is_wholly_framed_in_every_placement_and_canvas(self):
        for size in S.CANVASES:
            extent = S.building_extent(size, self.spec)
            self.assertEqual(set(extent), {p for p, _ in S.PLACEMENTS})
            self.assertEqual(S.framing_problems(extent, size), [], extent)
        with mock.patch.dict(S.CHOICES, building_setback_m=101.995914, building_lateral_offset_m=-2.0):
            self.assertIn("right", " ".join(S.framing_problems(S.building_extent(s=self.spec))))

    def test_mesh_and_camera_are_the_same_for_both_lightings(self):
        for _, key in S.PLACEMENTS:
            day, dusk = (S.geometry_pass(v, key, size=(192, 108), s=self.spec) for v in S.VARIANTS)
            self.assertEqual(day["geometry_sha256"], dusk["geometry_sha256"])
            self.assertEqual(day["names"], dusk["names"])
        cam = S.camera("primary", self.spec)
        self.assertEqual([cam[k] for k in S.APPROVED], [0.65, 70.0, 38.0, 0.0, 0.0])
        self.assertNotEqual(S.lighting("daylight", self.spec), S.lighting("dusk", self.spec))

    def test_only_the_approved_camera_is_accepted(self):
        for key, value in (("camera_height_m", 1.1), ("focal_mm", 50.0), ("azimuth_deg", 30.0), ("pitch_deg", 1.0)):
            bad = copy.deepcopy(self.spec)
            bad["master"]["geometry"]["camera_solutions"]["primary"][key] = value
            with self.assertRaisesRegex(ValueError, "not the approved camera"):
                S.camera("primary", bad)
        self.assertEqual(S.SENSOR_WIDTH_MM, S.V.SENSOR_W_MM)

    def test_the_proxy_is_a_plain_block_of_the_recorded_size(self):
        mesh = next(m for m in S.meshes(self.spec) if m["name"] == "vehicle_proxy_block")
        d = S.proxy_dimensions()
        self.assertEqual((len(mesh["verts"]), len(mesh["faces"])), (8, 6))
        low, high = ([f(v[i] for v in mesh["verts"]) for i in range(3)] for f in (min, max))
        self.assertEqual([round(high[i] - low[i], 4) for i in range(2)], [round(d[k], 4) for k in ("length_m", "width_m")])
        # The block stands on four plain pads: its top is the recorded height and the gap under it is the recorded choice.
        self.assertEqual((round(low[2], 4), round(high[2], 4)), (S.CHOICES["proxy_clearance_m"], round(d["height_m"], 4)))
        pads = [m for m in S.meshes(self.spec) if m["name"].startswith("wheelbase_marker_")]
        self.assertEqual(len(pads), 4)
        for pad in pads:
            self.assertEqual({v[2] for v in pad["verts"]}, {0.0, S.CHOICES["proxy_clearance_m"]})


class RenderRecord(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = load(MANIFEST)
        cls.source = (HERE / "o2b_render.py").read_text()

    def test_the_recorded_run_still_describes_the_scene(self):
        self.assertEqual(S.manifest_problems(self.manifest), [])

    def test_planted_record_defects_are_seen(self):
        def planted(change):
            m = copy.deepcopy(self.manifest)
            change(m["frames"]["dusk-center-proxy"])
            m["manifest_sha256"] = digest({k: v for k, v in m.items() if k != "manifest_sha256"})
            return S.manifest_problems(m)
        for change in (lambda f: f.update(size=[1920, 1088]), lambda f: f.update(geometry_pass_sha256="0" * 64),
                       lambda f: f.update(geometry_sha256="0" * 64), lambda f: f.update(numpy_raster_agreement=0.5),
                       lambda f: f.update(scene_objects_sha256="0" * 64)):
            self.assertNotEqual(planted(change), [])
        for rgb in ([48, 64, 87], [150, 130, 110]):   # the earlier dark blue dusk apron, and a strong colour cast
            m = copy.deepcopy(self.manifest)
            m["frames"]["dusk-center-empty"]["apron_mean_rgb"] = rgb
            self.assertIn("light grey", " ".join(S.manifest_problems(m)))
        m = copy.deepcopy(self.manifest)
        m["calibration_frames"]["dusk-right-empty"]["size"] = [1920, 1080]
        self.assertIn("not 2560x1440", " ".join(S.manifest_problems(m)))
        edited = copy.deepcopy(self.manifest)
        edited["status"] = "approved"
        self.assertNotEqual(S.manifest_problems(edited), [])

    def test_the_render_path_has_no_image_transform(self):
        self.assertEqual(S.transform_problems(self.source), [])
        for bad in (self.source + "\nimg.resize((1920, 1080))\n", self.source + "\nimg.scale(1920, 1080)\n",
                    self.source.replace("size[0], size[1], 100", "size[0], size[1], 50"),
                    self.source.replace("if tuple(size) not in S.CANVASES:", "if False:")):
            self.assertNotEqual(S.transform_problems(bad), [])

    def test_only_text_chunks_are_removed_from_a_png(self):
        def chunk(t, body):
            return len(body).to_bytes(4, "big") + t + body + b"\0\0\0\0"
        head, pixels = b"\x89PNG\r\n\x1a\n", chunk(b"IHDR", b"x" * 13) + chunk(b"IDAT", b"pixels")
        clean = S.without_text_chunks(head + pixels + chunk(b"tEXt", b"time") + chunk(b"IEND", b""))
        self.assertEqual(clean, head + pixels + chunk(b"IEND", b""))
        with self.assertRaisesRegex(ValueError, "not a PNG"):
            S.without_text_chunks(b"GIF89a")


@unittest.skipUnless(HAS_BPY, "needs the bpy module (the renderer's own environment); CI does not install it")
class BlenderScene(unittest.TestCase):
    """The objects Blender itself holds: every mesh transform, vertex and polygon and the camera, under both lightings."""

    def test_daylight_and_dusk_hold_identical_objects_and_camera(self):
        import o2b_render as R
        for _, key in S.PLACEMENTS:
            for vehicle in (False, True):
                seen = {}
                for variant in S.VARIANTS:
                    R.build(variant, key, vehicle)
                    seen[variant] = R.scene_fingerprint()
                self.assertEqual(seen["daylight"], seen["dusk"], (key, vehicle))
        R.bpy.data.objects["roof"].location.z += 0.5
        self.assertNotEqual(R.scene_fingerprint(), seen["dusk"])
        R.bpy.data.objects["roof"].location.z -= 0.5
        R.bpy.data.objects["cam"].data.lens = 50.0
        self.assertNotEqual(R.scene_fingerprint(), seen["dusk"])


if __name__ == "__main__":
    unittest.main()

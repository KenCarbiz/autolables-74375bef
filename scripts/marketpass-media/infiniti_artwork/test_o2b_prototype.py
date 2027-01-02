"""O2b prototype, the part the ordinary Python environment can run: a full-size geometry pass and the recorded render run.

The photographic render itself is a manual step (o2b_render.py, needs the bpy module) and is not run here.
"""
import copy
import unittest
from unittest import mock

import numpy as np

import o2b_scene as S
from common import HERE, OUT, digest, load

MANIFEST = OUT / "o2b-proof-manifest-v1.json"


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
        spans = [round(max(v[i] for v in mesh["verts"]) - min(v[i] for v in mesh["verts"]), 4) for i in range(3)]
        self.assertEqual(spans, [round(d[k], 4) for k in ("length_m", "width_m", "height_m")])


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
                       lambda f: f.update(geometry_sha256="0" * 64), lambda f: f.update(numpy_raster_agreement=0.5)):
            self.assertNotEqual(planted(change), [])
        edited = copy.deepcopy(self.manifest)
        edited["status"] = "approved"
        self.assertNotEqual(S.manifest_problems(edited), [])

    def test_the_render_path_has_no_image_transform(self):
        self.assertEqual(S.transform_problems(self.source), [])
        for bad in (self.source + "\nimg.resize((1920, 1080))\n", self.source + "\nimg.scale(1920, 1080)\n",
                    self.source.replace("S.SIZE[0], S.SIZE[1], 100", "S.SIZE[0], S.SIZE[1], 50")):
            self.assertNotEqual(S.transform_problems(bad), [])

    def test_only_text_chunks_are_removed_from_a_png(self):
        def chunk(t, body):
            return len(body).to_bytes(4, "big") + t + body + b"\0\0\0\0"
        head, pixels = b"\x89PNG\r\n\x1a\n", chunk(b"IHDR", b"x" * 13) + chunk(b"IDAT", b"pixels")
        clean = S.without_text_chunks(head + pixels + chunk(b"tEXt", b"time") + chunk(b"IEND", b""))
        self.assertEqual(clean, head + pixels + chunk(b"IEND", b""))
        with self.assertRaisesRegex(ValueError, "not a PNG"):
            S.without_text_chunks(b"GIF89a")


if __name__ == "__main__":
    unittest.main()

"""Actual codec tests; no network or writes. Run directly with Python."""
import hashlib
import io
import unittest
from PIL import Image
from optimize_master import optimize_master


def fixture(mode="RGB", size=(1600, 900)):
    im = Image.new(mode, size, (80, 130, 180, 128) if mode == "RGBA" else (80, 130, 180))
    out = io.BytesIO()
    im.save(out, format="PNG")
    raw = out.getvalue()
    return raw, dict(sha256=hashlib.sha256(raw).hexdigest(), byte_count=len(raw),
                     width=size[0], height=size[1], format="PNG")


class WorkerTests(unittest.TestCase):
    def test_opaque(self):
        raw, expected = fixture()
        result = optimize_master(raw, expected, "wide-v1", "opaque-composition")
        self.assertEqual([m["width"] for m, b in result], [780, 1280, 1600])
        for meta, data in result:
            self.assertEqual(meta["sha256"], hashlib.sha256(data).hexdigest())
            self.assertEqual(meta["height"], round(900*meta["width"]/1600))
            self.assertEqual(meta["source_sha256"], expected["sha256"])
            self.assertFalse(meta["production_eligible"])
            self.assertEqual(meta["approval"], "pending")
        self.assertEqual(hashlib.sha256(raw).hexdigest(), expected["sha256"])

    def test_transparent(self):
        raw, expected = fixture("RGBA", (64, 32))
        result = optimize_master(raw, expected, "master-v1", "transparent-master")
        self.assertEqual(len(result), 1)
        meta, data = result[0]
        self.assertTrue(meta["lossless"])
        with Image.open(io.BytesIO(raw)) as a, Image.open(io.BytesIO(data)) as b:
            self.assertEqual(a.tobytes(), b.tobytes())

    def test_no_upscale(self):
        raw, expected = fixture(size=(200, 100))
        self.assertEqual([m["width"] for m,b in optimize_master(raw,expected,"p","opaque-composition")],[200])

    def test_bad_identity(self):
        raw, expected = fixture()
        for key, value in [("sha256","0"*64),("byte_count",1),("width",1),("height",1),("format","JPEG")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                optimize_master(raw,{**expected,key:value},"p","opaque-composition")

    def test_wrong_mode(self):
        raw, expected = fixture("RGBA")
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","opaque-composition")

    def test_metadata(self):
        from PIL.PngImagePlugin import PngInfo
        im=Image.new("RGB",(16,16))
        metadata=PngInfo()
        metadata.add_text("comment","fixture")
        out=io.BytesIO()
        im.save(out,format="PNG",pnginfo=metadata)
        raw=out.getvalue()
        expected=dict(sha256=hashlib.sha256(raw).hexdigest(),byte_count=len(raw),width=16,height=16,format="PNG")
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","opaque-composition")

    def test_bad_profile(self):
        raw, expected=fixture()
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"","opaque-composition")

    def test_bad_kind(self):
        raw, expected=fixture()
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","unknown")


if __name__ == "__main__":
    unittest.main(verbosity=2)

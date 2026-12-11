"""Actual codec tests; no network or writes. Run directly with Python."""
import hashlib
import io
import unittest
from PIL import Image
from optimize_master import optimize_master, plan_delivery_sizes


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
        result = optimize_master(raw, expected, "wide-v1", "opaque-composition", "wide-16x9")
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
        raw, expected = fixture(size=(200, 112))
        self.assertEqual([m["width"] for m,b in optimize_master(raw,expected,"p","opaque-composition", "wide-16x9")],[200])

    def test_bad_identity(self):
        raw, expected = fixture()
        for key, value in [("sha256","0"*64),("byte_count",1),("width",1),("height",1),("format","JPEG")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                optimize_master(raw,{**expected,key:value},"p","opaque-composition", "wide-16x9")

    def test_wrong_mode(self):
        raw, expected = fixture("RGBA")
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","opaque-composition", "wide-16x9")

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
            optimize_master(raw,expected,"p","opaque-composition", "wide-16x9")

    def test_jpeg_metadata_still_rejected(self):
        out=io.BytesIO()
        Image.new("RGB",(160,90)).save(out,format="JPEG")
        raw=out.getvalue()
        expected=dict(sha256=hashlib.sha256(raw).hexdigest(),byte_count=len(raw),width=160,height=90,format="JPEG")
        with self.assertRaisesRegex(ValueError,"source metadata or animation"):
            optimize_master(raw,expected,"p","opaque-composition","wide-16x9")

    def test_bad_profile(self):
        raw, expected=fixture()
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"","opaque-composition", "wide-16x9")

    def test_bad_kind(self):
        raw, expected=fixture()
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","unknown")


    def test_widescreen_plan(self):
        self.assertEqual(plan_delivery_sizes(2560,1440,"wide-16x9")[-1],(2560,1440))
        self.assertEqual(plan_delivery_sizes(1920,1080,"wide-16x9")[-1],(1920,1080))
        self.assertEqual(plan_delivery_sizes(1672,941,"wide-16x9")[-1],(1672,941))

    def test_ultrawide_plan(self):
        self.assertEqual(plan_delivery_sizes(3440,1440,"ultrawide-3440x1440"),
                         [(1280,536),(1920,804),(2560,1072),(3440,1440)])
        self.assertEqual(plan_delivery_sizes(1720,720,"ultrawide-3440x1440")[-1],(1720,720))

    def test_wrong_native_aspect(self):
        for w,h,p in [(1920,1080,"ultrawide-3440x1440"),(3440,1440,"wide-16x9"),(1600,900,"compact-4x3"),(200,100,"wide-16x9")]:
            with self.subTest(profile=p), self.assertRaises(ValueError):
                plan_delivery_sizes(w,h,p)

    def test_unknown_profile(self):
        with self.assertRaises(ValueError):
            plan_delivery_sizes(1920,1080,"unknown")

    def test_explicit_profile_required(self):
        raw, expected=fixture()
        with self.assertRaises(ValueError):
            optimize_master(raw,expected,"p","opaque-composition")

    def test_ultrawide_codec(self):
        raw, expected=fixture(size=(1720,720))
        result=optimize_master(raw,expected,"ultrawide-v1","opaque-composition","ultrawide-3440x1440")
        self.assertEqual([(m["width"],m["height"]) for m,b in result],[(1280,536),(1720,720)])
        self.assertTrue(all(m["composition_profile"]=="ultrawide-3440x1440" and not m["production_eligible"] for m,b in result))

if __name__ == "__main__":
    unittest.main(verbosity=2)

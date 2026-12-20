"""Offline synthetic ZIP and actual Pillow decoder regression tests."""
import hashlib
import io
import json
import stat
import unittest
import warnings
import zipfile
from PIL import Image
from PIL.PngImagePlugin import PngInfo
from audit_artwork_archive import audit_archive, inspect

def image(size=(160,90), mode="RGB", fmt="PNG", **opts):
    out=io.BytesIO()
    Image.new(mode,size).save(out,format=fmt,**opts)
    return out.getvalue()

def row(raw, path="art/one.png", kind="composite-hero", size=(160,90), **kw):
    return {"id":path,"path":path,"sha256":hashlib.sha256(raw).hexdigest(),"byte_count":len(raw),"width":size[0],"height":size[1],"kind":kind,**kw}

def archive(entries):
    out=io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore",UserWarning)
        with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_DEFLATED) as z:
            for path,raw in entries:
                z.writestr(path,raw)
    out.seek(0)
    return out

def audit(entries,records):
    return audit_archive(archive(entries),{"records":records})

class ArchiveTests(unittest.TestCase):
    def test_verified_and_duplicates(self):
        raw=image()
        a=row(raw,profile="wide-16x9")
        b=row(raw,path="art/two.png",kind="background-candidate")
        p=audit([(a["path"],raw),(b["path"],raw)],[a,b])
        self.assertEqual(p["counts"],{"byte-verified-review-required":2})
        self.assertEqual(len(p["verified_duplicate_groups"]),1)
        self.assertEqual(p["verified_duplicate_groups"][0]["ids"],[a["id"],b["id"]])
        self.assertEqual(p["production_eligible"],0)
        self.assertFalse(p["appearance_verified"])
        self.assertFalse(p["rights_verified"])
        self.assertFalse(p["archive_modified"])

    def test_missing_and_unlisted(self):
        raw=image()
        p=audit([("art/other.png",raw)],[row(raw)])
        self.assertEqual(p["counts"],{"missing":1})
        self.assertEqual(p["unlisted_image_paths"],["art/other.png"])

    def test_actual_digest_mismatch(self):
        raw=image()
        a=row(raw)
        p=audit([(a["path"],image(size=(80,45)))],[a])
        self.assertEqual(p["records"][0]["status"],"identity-mismatch")

    def test_dimensions_and_format(self):
        raw=image()
        self.assertEqual(inspect(raw,row(raw,size=(80,45)))[0],"dimension-mismatch")
        self.assertEqual(inspect(raw,row(raw,path="art/one.webp"))[0],"format-mismatch")

    def test_native_profiles(self):
        for size,profile,expected in [((344,144),"ultrawide-3440x1440","byte-verified-review-required"),((160,90),"ultrawide-3440x1440","native-profile-mismatch"),((160,90),"wide-16x9","byte-verified-review-required")]:
            raw=image(size)
            self.assertEqual(inspect(raw,row(raw,size=size,profile=profile))[0],expected)

    def test_transparency(self):
        raw=image(mode="RGBA")
        self.assertEqual(inspect(raw,row(raw,kind="transparent-master"))[0],"byte-verified-review-required")
        raw=image()
        self.assertEqual(inspect(raw,row(raw,kind="transparent-master"))[0],"transparency-hold")

    def test_metadata(self):
        meta=PngInfo()
        meta.add_text("comment","fixture")
        raw=image(pnginfo=meta)
        self.assertEqual(inspect(raw,row(raw))[0],"metadata-review")

    def test_jpeg_reference_metadata_review(self):
        raw=image(fmt="JPEG")
        a=row(raw,path="reference/REF-02.jpeg",kind="design-reference")
        p=audit([(a["path"],raw)],[a])
        self.assertEqual(p["counts"],{"metadata-review":1})
        self.assertEqual(p["records"][0]["actual_sha256"],a["sha256"])
        self.assertEqual(p["records"][0]["format"],"JPEG")
        self.assertFalse(p["records"][0]["production_eligible"])

    def test_corrupt(self):
        raw=b"not an image"
        self.assertEqual(inspect(raw,row(raw))[0],"decode-hold")

    def test_animated(self):
        out=io.BytesIO()
        a=Image.new("RGB",(160,90))
        b=Image.new("RGB",(160,90),"red")
        a.save(out,format="PNG",save_all=True,append_images=[b],duration=50,loop=0)
        raw=out.getvalue()
        self.assertEqual(inspect(raw,row(raw))[0],"animation-hold")

    def test_archive_path_rejection(self):
        raw=image()
        for p in ["../one.png","/absolute.png","art/../one.png","art\\one.png","art//one.png","C:/one.png"]:
            with self.subTest(path=p),self.assertRaises(ValueError):
                audit([(p,raw)],[row(raw)])

    def test_duplicate_names(self):
        raw=image()
        for paths in [("art/one.png","art/one.png"),("art/one.png","ART/ONE.PNG")]:
            with self.subTest(paths=paths),self.assertRaises(ValueError):
                audit([(p,raw) for p in paths],[row(raw)])

    def test_symlink_rejection(self):
        raw=image()
        item=zipfile.ZipInfo("art/link.png")
        item.create_system=3
        item.external_attr=(stat.S_IFLNK|0o777)<<16
        with self.assertRaises(ValueError):
            audit([(item,b"target")],[row(raw)])

    def test_duplicate_manifest_identity(self):
        raw=image()
        a=row(raw)
        with self.assertRaises(ValueError):
            audit([(a["path"],raw)],[a,a])

    def test_unknown_profile_and_kind(self):
        raw=image()
        for a in [row(raw,profile="anything"),row(raw,kind="unknown"),row(raw,kind="transparent-master",profile="wide-16x9")]:
            with self.subTest(row=a),self.assertRaises(ValueError):
                audit([(a["path"],raw)],[a])

    def test_archive_is_unchanged(self):
        raw=image()
        a=row(raw)
        z=archive([(a["path"],raw)])
        before=z.getvalue()
        audit_archive(z,{"records":[a]})
        self.assertEqual(z.getvalue(),before)

if __name__=="__main__":
    unittest.main(verbosity=2)

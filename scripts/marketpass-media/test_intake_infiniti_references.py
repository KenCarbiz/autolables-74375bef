"""Reference-only intake checks. Fixtures do not certify production artwork."""
import copy
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile
from PIL import Image
from intake_infiniti_references import (
    MANIFEST, validate_manifest, check_bytes, collect, stage, verify_directory,
    safe_parts,
)


class IntakeTests(unittest.TestCase):
    def test_manifest_matches_original_pinned_records(self):
        doc = json.loads(MANIFEST.read_text())
        rows = validate_manifest(doc)
        source = {}
        for name in ("marketpass", "showroom-backgrounds"):
            d = json.loads((MANIFEST.parent/"audit-manifests"/(name+".json")).read_text())
            for row in d["records"]:
                source[row["path"]] = row
        for row in rows:
            expected = source[row["source_path"]]
            self.assertEqual((row["sha256"],row["width"],row["height"]),
                             (expected["sha256"],expected["width"],expected["height"]))
            if "byte_count" in expected:
                self.assertEqual(row["byte_count"],expected["byte_count"])
        self.assertEqual(len(rows),17)

    def test_manifest_holds_and_native_metadata(self):
        doc = json.loads(MANIFEST.read_text())
        for key in ("approved","production_eligible","remote_bytes_verified","source_modified"):
            changed = copy.deepcopy(doc)
            changed[key] = True
            with self.assertRaises(ValueError):
                validate_manifest(changed)
        for key,value in (("source_path","../../other.png"),("pose","front"),
                          ("width",1921),("role","retail-approved"),
                          ("archive","../wrong.zip"),("approved",True)):
            changed = copy.deepcopy(doc)
            changed["records"][0][key] = value
            with self.assertRaises(ValueError):
                validate_manifest(changed)
        changed = copy.deepcopy(doc)
        changed["records"][1] = changed["records"][0]
        with self.assertRaises(ValueError):
            validate_manifest(changed)

    def fixture(self):
        out = io.BytesIO()
        Image.new("RGBA",(12,8),(20,40,60,255)).save(out,"PNG")
        raw = out.getvalue()
        return raw, {"source_path":"source/ref.png","archive":"source.zip",
                     "archive_member":"origin/ref.png","byte_count":len(raw),
                     "sha256":hashlib.sha256(raw).hexdigest(),
                     "width":12,"height":8,"mode":"RGBA"}

    def test_stage_preserves_exact_original_and_readback(self):
        raw,row = self.fixture()
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory)
            with ZipFile(base/"source.zip","w") as z:
                z.writestr(row["archive_member"],raw)
                z.writestr("../unlisted.txt","do not extract")
            target=base/"reference-only"
            self.assertEqual(stage([row],base,target),1)
            self.assertEqual((target/row["source_path"]).read_bytes(),raw)
            self.assertEqual(verify_directory([row],target),1)
            self.assertFalse((base.parent/"unlisted.txt").exists())
            with self.assertRaises(FileExistsError):
                stage([row],base,target)
            (target/"extra.txt").write_text("not in manifest")
            with self.assertRaises(ValueError):
                verify_directory([row],target)

    def test_mismatch_stops_before_writing(self):
        raw,row=self.fixture()
        with tempfile.TemporaryDirectory() as directory:
            base=Path(directory)
            with ZipFile(base/"source.zip","w") as z:
                z.writestr(row["archive_member"],raw[:-1]+bytes([raw[-1]^1]))
            target=base/"reference-only"
            with self.assertRaises(ValueError):
                stage([row],base,target)
            self.assertFalse(target.exists())

    def test_wrong_metadata_and_unsafe_paths(self):
        raw,row=self.fixture()
        for path in ("/a.png","../a.png","a//b.png","a/./b.png","a\\b.png","C:/a.png"):
            with self.assertRaises(ValueError):
                safe_parts(path)
        for changed in ({**row,"width":13},{**row,"mode":"RGB"},{**row,"byte_count":0}):
            with self.assertRaises(ValueError):
                check_bytes(raw,changed)


if __name__ == "__main__":
    unittest.main(verbosity=2)

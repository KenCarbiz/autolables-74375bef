"""Historical byte recovery and fingerprinting: bytes accepted only by digest, fingerprints only from matching bytes."""
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "photographic"))
import historical_byte_recovery as R  # noqa: E402
import fingerprint_historical as F  # noqa: E402
import historical_set as HS  # noqa: E402
import image_fingerprint as FP  # noqa: E402


def png(seed, size=(24, 16)):
    im = Image.new("RGB", size, (seed * 37 % 256, seed * 91 % 256, seed * 13 % 256))
    im.putpixel((seed % size[0], 0), (255, 255, 255))
    b = io.BytesIO()
    im.save(b, "PNG")
    return b.getvalue()


SYN = {f"synthetic/{i}.png": png(i) for i in range(1, 5)}
DIG = {p: hashlib.sha256(b).hexdigest() for p, b in SYN.items()}
SRC = {"repo": "synthetic/fixture", "dir": "/nonexistent", "commit": "a" * 40, "prefix": "synthetic/"}


def run(historical, files=SYN, dest=None):
    dest = dest or tempfile.mkdtemp()
    tree = lambda s: [(p, "blob-" + p) for p in files]  # noqa: E731
    blob = lambda s, b: files[b[5:]]  # noqa: E731
    return R.recover([SRC], dest, historical=historical, read_tree=tree, read_blob=blob), dest


class Recovery(unittest.TestCase):
    def test_only_bytes_whose_digest_is_pinned_are_accepted(self):
        pinned = {DIG["synthetic/1.png"], DIG["synthetic/2.png"], "f" * 64}
        ev, dest = run(pinned)
        self.assertEqual(set(ev["recovered"]), {DIG["synthetic/1.png"], DIG["synthetic/2.png"]})
        self.assertEqual(ev["missing"], ["f" * 64], "a pinned digest without matching bytes stays missing")
        self.assertEqual(ev["summary"]["non_historical_images_ignored"], 2)
        self.assertEqual(sorted(p.name for p in Path(dest).iterdir()), sorted(ev["recovered"]))
        for d in ev["recovered"]:
            self.assertEqual(hashlib.sha256((Path(dest) / d).read_bytes()).hexdigest(), d)
        self.assertFalse(ev["bytes_committed"])

    def test_a_renamed_or_altered_file_is_not_accepted_under_the_expected_digest(self):
        altered = {"synthetic/1.png": SYN["synthetic/1.png"] + b"\x00"}
        ev, _ = run({DIG["synthetic/1.png"]}, files=altered)
        self.assertEqual((ev["recovered"], ev["missing"]), ({}, [DIG["synthetic/1.png"]]))

    def test_bytes_are_never_written_inside_the_repository(self):
        with self.assertRaises(ValueError):
            run({DIG["synthetic/1.png"]}, dest=str(HERE / "out" / "never-here"))
        self.assertFalse((HERE / "out" / "never-here").exists())

    def test_a_source_must_name_an_exact_commit(self):
        with self.assertRaises(ValueError):
            R.parse_source("o/r=/tmp/x@main:originals/")
        self.assertEqual(R.parse_source("o/r=/tmp/x@" + "b" * 40 + ":originals/")["commit"], "b" * 40)


class Fingerprints(unittest.TestCase):
    def setUp(self):
        self.pinned = {DIG["synthetic/1.png"], DIG["synthetic/2.png"], DIG["synthetic/3.png"]}
        self.ev, self.dest = run(self.pinned | {"f" * 64})
        self.ev["historical_set_sha256"] = HS.HISTORICAL_SET_SHA

    def test_fingerprints_come_only_from_bytes_that_match_their_digest(self):
        bad = DIG["synthetic/3.png"]
        (Path(self.dest) / bad).write_bytes(SYN["synthetic/4.png"])
        doc, pin = F.build(self.dest, self.ev, pinned=self.pinned | {"f" * 64})
        self.assertEqual(set(doc["fingerprints"]), {DIG["synthetic/1.png"], DIG["synthetic/2.png"]})
        self.assertEqual(doc["refused_digest_mismatch"], [bad])
        self.assertEqual(doc["missing"], ["f" * 64])
        self.assertEqual((doc["computed"], pin["computed"]), (2, 2))
        self.assertEqual(pin["fingerprints_sha256"], HS.fingerprints_digest(doc["fingerprints"]))
        for d, f in doc["fingerprints"].items():
            self.assertEqual(f, {k: FP.fingerprint(Path(self.dest) / d)[k] for k in f})

    def test_the_file_digest_is_checked_before_fingerprinting_whatever_the_fingerprinter_reports(self):
        bad = DIG["synthetic/3.png"]
        (Path(self.dest) / bad).write_bytes(SYN["synthetic/4.png"])
        lying = lambda p, file_bytes=None: {"file_sha256": Path(p).name, "canonical_pixel_sha256": "0" * 64, "dhash64": "0" * 16, "scene_dhash64": "0" * 16}  # noqa: E731
        doc, _ = F.build(self.dest, self.ev, pinned=self.pinned, fingerprint=lying)
        self.assertNotIn(bad, doc["fingerprints"])
        self.assertEqual(doc["refused_digest_mismatch"], [bad])

    def test_a_digest_the_recovery_evidence_does_not_list_is_never_fingerprinted(self):
        ev = dict(self.ev, recovered={k: v for k, v in self.ev["recovered"].items() if k != DIG["synthetic/1.png"]})
        doc, _ = F.build(self.dest, ev, pinned=self.pinned)
        self.assertNotIn(DIG["synthetic/1.png"], doc["fingerprints"])
        self.assertIn(DIG["synthetic/1.png"], doc["missing"])

    def test_evidence_for_another_set_is_refused(self):
        with self.assertRaises(ValueError):
            F.build(self.dest, dict(self.ev, historical_set_sha256="0" * 64), pinned=self.pinned)


class Committed(unittest.TestCase):
    def test_the_committed_evidence_and_fingerprints_cover_the_pinned_set(self):
        ev = json.loads(R.OUT.read_text())
        pinned = HS.load_full_historical()
        self.assertEqual((ev["summary"]["pinned"], ev["summary"]["recovered"], ev["missing"]), (716, 716, []))
        self.assertEqual(set(ev["recovered"]), set(pinned))
        for d, locs in ev["recovered"].items():
            self.assertTrue(locs)
            for x in locs:
                self.assertRegex(x["commit"], r"^[0-9a-f]{40}$")
                self.assertTrue(x["path"])
        self.assertEqual(set(HS.load_historical_fingerprints()), set(pinned))

    def test_no_approved_reference_is_a_historical_picture(self):
        refs = json.loads((HERE / "photographic" / "reference-fingerprints-v1.json").read_text())["images"]
        hist = HS.load_historical_fingerprints()
        self.assertTrue(refs and hist)
        clash = [(r, h) for r, rf in refs.items() for h, hf in hist.items() if FP.same_image(rf, hf)]
        self.assertEqual(clash, [])


if __name__ == "__main__":
    unittest.main()

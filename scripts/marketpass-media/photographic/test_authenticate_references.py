import hashlib
import json
import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import authenticate_references as AR  # noqa: E402

EVIDENCE = HERE.parent / "out" / "reference-authentication-v1.json"
REG = json.loads((HERE / "approved-visual-references-v1.json").read_text())


def chunk(kind, body):
    return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)


def png(w, h, extra=b""):
    raw = b"".join(b"\x00" + b"\x00" * w for _ in range(h))
    return AR.SIGNATURE + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 0, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + extra + chunk(b"IEND", b"")


def registry_for(data, w, h, rid="ref-x"):
    return {"references": [{"id": rid, "file": "x.png", "sha256": hashlib.sha256(data).hexdigest(), "size": [w, h], "role": "r"}]}


class Synthetic(unittest.TestCase):
    def run_dir(self, files, registry):
        with tempfile.TemporaryDirectory() as d:
            for n, b in files.items():
                (Path(d) / n).write_bytes(b)
            return AR.authenticate(d, registry)

    def test_matching_file_authenticates_and_is_classified_as_an_illustration(self):
        b = png(8, 6)
        r = self.run_dir({"a.png": b}, registry_for(b, 8, 6))
        row = r["files"][0]
        self.assertTrue(row["authenticated"] and r["all_pinned_pngs_authenticated"])
        self.assertEqual((row["registry_id"], row["dimensions"]), ("ref-x", [8, 6]))
        self.assertIn("not a photograph", row["classification"])

    def test_wrong_dimensions_unknown_digest_and_corruption_are_refused(self):
        b = png(8, 6)
        self.assertIn("native-dimensions-differ-from-registry", self.run_dir({"a.png": b}, registry_for(b, 9, 6))["files"][0]["refusals"])
        self.assertIn("sha256-not-in-registry", self.run_dir({"a.png": b}, registry_for(png(9, 9), 9, 9))["files"][0]["refusals"])
        bad = bytearray(b)
        bad[40] ^= 0xFF
        r = self.run_dir({"a.png": bytes(bad)}, registry_for(bytes(bad), 8, 6))
        self.assertFalse(r["files"][0]["authenticated"])
        self.assertTrue(any(x.startswith("crc-mismatch") for x in r["files"][0]["refusals"]))

    def test_not_a_png_and_missing_file(self):
        r = self.run_dir({"a.png": b"GIF89a....."}, registry_for(b"GIF89a.....", 1, 1))
        self.assertIn("not-a-png-signature", r["files"][0]["refusals"])
        b = png(2, 2)
        self.assertFalse(self.run_dir({}, registry_for(b, 2, 2))["all_pinned_pngs_authenticated"])

    def test_renamed_file_still_authenticates_by_digest_and_duplicates_are_flagged(self):
        b = png(3, 3)
        r = self.run_dir({"renamed.png": b, "copy.png": b}, registry_for(b, 3, 3))
        self.assertTrue(any(x["refusals"] and x["refusals"][0].startswith("duplicate-of") for x in r["files"]))


class CommittedEvidence(unittest.TestCase):
    def test_all_seven_pinned_pngs_are_authenticated_with_registry_digest_and_size(self):
        ev = json.loads(EVIDENCE.read_text())
        self.assertEqual(len(ev["files"]), 7)
        self.assertTrue(ev["all_pinned_pngs_authenticated"])
        reg = {r["id"]: r for r in REG["references"]}
        for row in ev["files"]:
            self.assertTrue(row["authenticated"], row["supplied_filename"])
            self.assertEqual((row["sha256"], row["dimensions"]), (reg[row["registry_id"]]["sha256"], reg[row["registry_id"]]["size"]))
            self.assertIn("not a photograph", row["classification"])
        self.assertEqual(sorted(ev["authenticated_ids"]), sorted(r["id"] for r in REG["references"] if r["file"].endswith(".png")))

    def test_evidence_promotes_nothing(self):
        self.assertIn("no value is promoted", json.loads(EVIDENCE.read_text())["standing"])



class ContentCredentials(unittest.TestCase):
    def test_the_committed_evidence_records_the_c2pa_generator_of_all_seven(self):
        doc = json.loads((HERE.parent / "out" / "reference-authentication-v1.json").read_text())
        self.assertEqual(len(doc["files"]), 7)
        for f in doc["files"]:
            cc = f["content_credentials"]
            self.assertTrue(cc["present"], f["registry_id"])
            self.assertTrue({"OpenAI Media Service", "ChatGPT", "gpt-image", "trainedAlgorithmicMedia"} <= set(cc["terms"]), f["registry_id"])
            self.assertRegex(cc["manifest_sha256"], r"^[0-9a-f]{64}$")

    def test_a_png_with_a_caBX_chunk_is_reported_and_one_without_is_not(self):
        def chunk(k, b):
            return struct.pack(">I", len(b)) + k + b + struct.pack(">I", zlib.crc32(k + b) & 0xFFFFFFFF)
        base = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
        end = chunk(b"IEND", b"")
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / "a.png", Path(d) / "b.png"
            a.write_bytes(base + chunk(b"caBX", b"xx ChatGPT gpt-image trainedAlgorithmicMedia") + end)
            b.write_bytes(base + end)
            self.assertTrue(AR.content_credentials(a)["present"])
            self.assertIn("ChatGPT", AR.content_credentials(a)["terms"])
            self.assertFalse(AR.content_credentials(b)["present"])

if __name__ == "__main__":
    unittest.main()

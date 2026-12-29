"""Historical asset recovery manifest: all 716 records, the 506/210 split, and fail-closed recovery."""
import copy
import json
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "photographic"))
import historical_recovery_manifest as M  # noqa: E402
from historical_set import load_full_historical  # noqa: E402

COMMITTED = json.loads(M.OUT.read_text())


class Recovery(unittest.TestCase):
    def test_committed_manifest_is_a_fresh_derivation(self):
        self.assertEqual(COMMITTED, json.loads(json.dumps(M.build())))

    def test_all_716_records_once_with_the_pinned_set_digest_and_split(self):
        self.assertEqual(COMMITTED["historical_set_sha256"], "63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86")
        digests = [r["sha256"] for r in COMMITTED["records"]]
        self.assertEqual(len(digests), 716)
        self.assertEqual(set(digests), set(load_full_historical()))
        s = COMMITTED["summary"]
        self.assertEqual((s["records"], s["bytes_available"], s["bytes_never_received"], s["fingerprinted"]), (716, 506, 210, 0))
        self.assertTrue(s["identity_set_matches_pin"])
        for r in COMMITTED["records"]:
            self.assertIn(r["bytes_status"], ("available", "never-received"))
            if r["bytes_status"] == "available":
                self.assertEqual(r["bytes_location"]["repository"], "KenCarbiz/marketpass-artwork")
                self.assertNotIn("recovery", r)
            else:
                self.assertEqual(r["recovery"]["expected_sha256"], r["sha256"])
                self.assertTrue(r["recovery"]["source_path"])
                self.assertEqual(r["audit_manifest"]["file"], "scripts/marketpass-media/audit-manifests/customer-room.json")
            self.assertEqual(r["fingerprint_status"], "not-computed")
        self.assertFalse(COMMITTED["eligible_as_input_or_coverage"])

    def test_fails_closed_today_and_on_any_identity_or_split_defect(self):
        self.assertTrue(COMMITTED["fail_closed"])
        self.assertTrue(any("never been received" in x for x in COMMITTED["fail_closed_reasons"]))
        self.assertTrue(any("0 of 716 records fingerprinted" in x for x in COMMITTED["fail_closed_reasons"]))
        hist = load_full_historical()
        pin = json.loads(M.PIN.read_text())
        short = M.build(historical=set(sorted(hist)[1:]) | {"f" * 64})
        self.assertTrue(any("identity set differs" in x for x in short["fail_closed_reasons"]))
        split = M.build(pin=dict(pin, uploaded_remote_verified=507, held_bytes_not_received=209))
        self.assertTrue(any("differs from the repository pin" in x for x in split["fail_closed_reasons"]))
        full = {d: {"file_sha256": d, "canonical_pixel_sha256": "a" * 64, "dhash64": "0" * 16} for d in hist}
        fp = M.build(fingerprints=full)
        self.assertFalse(any("fingerprinted" in x for x in fp["fail_closed_reasons"]))
        self.assertTrue(fp["fail_closed"], "210 never-received records still fail closed")

    def test_an_edited_audit_manifest_is_refused(self):
        orig = M.AUDIT_PINS
        try:
            M.AUDIT_PINS = dict(orig, **{"customer-room.json": ("0" * 40,) + orig["customer-room.json"][1:]})
            with self.assertRaises(ValueError):
                M.build()
        finally:
            M.AUDIT_PINS = orig


if __name__ == "__main__":
    unittest.main()

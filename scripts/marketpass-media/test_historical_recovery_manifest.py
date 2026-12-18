"""Historical asset recovery manifest: all 716 records, where their bytes were recovered by digest, and fail-closed coverage."""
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

    def test_all_716_records_once_with_the_pinned_set_digest_and_recovered_bytes(self):
        self.assertEqual(COMMITTED["historical_set_sha256"], "63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86")
        digests = [r["sha256"] for r in COMMITTED["records"]]
        self.assertEqual(len(digests), 716)
        self.assertEqual(set(digests), set(load_full_historical()))
        s = COMMITTED["summary"]
        self.assertEqual((s["records"], s["bytes_recovered_digest_match"], s["bytes_never_received"], s["fingerprinted"]), (716, 716, 0, 716))
        self.assertEqual((s["read_at_pinned_artwork_commit"], s["read_only_from_unmerged_recovery_branch"]), (506, 210))
        self.assertTrue(s["identity_set_matches_pin"])
        rec = json.loads(M.RECOVERY.read_text())
        for r in COMMITTED["records"]:
            self.assertEqual(r["bytes_status"], "recovered-digest-match")
            self.assertEqual(r["bytes_read_from"], sorted({x["repository"] + "@" + x["commit"] for x in rec["recovered"][r["sha256"]]}))
            self.assertEqual(r["fingerprint_status"], "computed")
        cr = [r for r in COMMITTED["records"] if r["audit_manifest"]["file"].endswith("customer-room.json")]
        self.assertEqual(len(cr), 210)
        self.assertTrue(all(r["at_pinned_artwork_commit"] for r in cr))
        self.assertTrue(all("carbizken/autofilm-starter-4d8f66db@801c809736a8e835e806447353429418570de72e" in r["bytes_read_from"] for r in cr))
        late = [r for r in COMMITTED["records"] if not r["at_pinned_artwork_commit"]]
        self.assertEqual(sorted({r["delivered_in"]["archive"] for r in late}), ["MarketPASS_2027_v6_QX60.zip", "MarketPASS_Phase1_Reviewed_Originals.zip"])
        self.assertFalse(COMMITTED["eligible_as_input_or_coverage"])
        self.assertFalse(rec["bytes_committed"])

    def test_fails_closed_on_any_missing_bytes_fingerprint_identity_or_split_defect(self):
        self.assertFalse(COMMITTED["fail_closed"])
        hist = load_full_historical()
        pin = json.loads(M.PIN.read_text())
        rec = json.loads(M.RECOVERY.read_text())
        short = M.build(historical=set(sorted(hist)[1:]) | {"f" * 64})
        self.assertTrue(any("identity set differs" in x for x in short["fail_closed_reasons"]))
        split = M.build(pin=dict(pin, uploaded_remote_verified=507))
        self.assertTrue(any("read at the pinned artwork commit" in x for x in split["fail_closed_reasons"]))
        gone = sorted(hist)[0]
        partial = M.build(recovery=dict(rec, recovered={k: v for k, v in rec["recovered"].items() if k != gone}))
        self.assertTrue(partial["fail_closed"])
        self.assertTrue(any("1 records have no digest-matched bytes" in x for x in partial["fail_closed_reasons"]))
        row = next(r for r in partial["records"] if r["sha256"] == gone)
        self.assertEqual((row["bytes_status"], row["recovery"]["expected_sha256"]), ("never-received", gone))
        fps = {d: {"file_sha256": d, "canonical_pixel_sha256": "a" * 64, "dhash64": "0" * 16} for d in sorted(hist)[1:]}
        fp = M.build(fingerprints=fps)
        self.assertTrue(fp["fail_closed"])
        self.assertTrue(any("715 of 716 records fingerprinted" in x for x in fp["fail_closed_reasons"]))
        bad = M.build(recovery=dict(rec, recovered={gone: [{"repository": "x/y", "commit": "not-a-commit", "path": "p"}],
                                                    **{k: v for k, v in rec["recovered"].items() if k != gone}}))
        self.assertTrue(any("no digest-matched bytes" in x for x in bad["fail_closed_reasons"]), "a location without a commit is not evidence")
        with self.assertRaises(ValueError):
            M.build(recovery=dict(rec, historical_set_sha256="0" * 64))
        stale = M.build(pin={k: v for k, v in pin.items() if k != "superseded_by"})
        self.assertTrue(any("not marked as superseded" in x for x in stale["fail_closed_reasons"]))

    def test_the_pin_split_is_superseded_and_the_unmerged_branch_is_a_ken_action(self):
        pin = json.loads(M.PIN.read_text())
        self.assertEqual(pin["superseded_by"]["file"], "scripts/marketpass-media/out/historical-asset-recovery-manifest-v1.json")
        self.assertIn("QX60 archive (193)", pin["superseded_by"]["corrected_split"])
        self.assertEqual(COMMITTED["supersedes"]["artwork-repository-pin.json held_bytes_not_received"], 210)
        risks = COMMITTED["provenance_risks"]
        self.assertEqual(len(risks), 1)
        self.assertEqual(risks[0]["owner"], "ken")
        self.assertIn("587fc9b916298847794ec2fcf93b8ddef170572c", risks[0]["risk"])
        self.assertIn("210 records", risks[0]["risk"])
        rec = json.loads(M.RECOVERY.read_text())
        moved = {d: [dict(x, repository=pin["repository"], commit=pin["commit"]) for x in locs] for d, locs in rec["recovered"].items()}
        self.assertEqual(M.build(recovery=dict(rec, recovered=moved))["provenance_risks"], [], "no risk once every byte is at the pinned commit")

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

"""Synthetic regressions for the historical exclusion import builder."""
import hashlib
import json
import unittest

from historical_exclusion_manifest import SET_SHA, build


def manifest(n=3, dup=False, bad=False):
    digests = [hashlib.sha256(str(i).encode()).hexdigest() for i in range(n)]
    if dup: digests[-1] = digests[0]
    if bad: digests[0] = "not-a-digest"
    raw = json.dumps({"schema": "x", "record_count": n, "expected_records": n, "note": "", "records": [{"sha256": d} for d in digests]}).encode()
    pin = {"manifest_sha256": hashlib.sha256(raw).hexdigest(), "expected_records": n}
    return raw, pin, hashlib.sha256("\n".join(sorted(digests)).encode()).hexdigest()


class Build(unittest.TestCase):
    def test_exact_manifest_builds_sorted_import(self):
        raw, pin, s = manifest()
        out = build(raw, pin, s)
        self.assertEqual(out["records"], 3)
        self.assertEqual(out["import_call"][2], sorted(out["import_call"][2]))
        self.assertEqual(out["digest_set_sha256"], s)

    def test_altered_or_incomplete_manifest_refused(self):
        raw, pin, s = manifest()
        with self.assertRaises(ValueError): build(raw + b" ", pin, s)
        with self.assertRaises(ValueError): build(raw, {**pin, "expected_records": 4}, s)
        with self.assertRaises(ValueError): build(raw, pin, "0" * 64)
        for kw in ({"dup": True}, {"bad": True}):
            r2, p2, s2 = manifest(**kw)
            with self.assertRaises(ValueError): build(r2, p2, s2)

    def test_pin_matches_repository_pin_and_migration(self):
        pin = json.loads(open(__file__.replace("test_historical_exclusion_manifest.py", "artwork-repository-pin.json")).read())
        self.assertEqual(pin["manifest_sha256"], "d834862b5547f037cbfa046bd56b12c74397b93de985de7770dfe70f8b57cea0")
        self.assertEqual(pin["expected_records"], 716)
        mig = open(__file__.replace("scripts/marketpass-media/test_historical_exclusion_manifest.py",
                                    "supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql")).read()
        self.assertIn(pin["manifest_sha256"], mig); self.assertIn(SET_SHA, mig); self.assertIn("exclusion_record_count=716", mig)


if __name__ == "__main__":
    unittest.main()

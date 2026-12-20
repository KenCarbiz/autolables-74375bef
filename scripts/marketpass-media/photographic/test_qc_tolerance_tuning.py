import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import image_qc as Q  # noqa: E402
import qc_tolerance_tuning as T  # noqa: E402

CURRENT = json.loads(Q.PROFILE_PATH.read_text(encoding="utf-8"))
RECORD = {"reason": "tighten on certified renders", "evidence_sha256": "a" * 64, "proposed_by": "agent-1", "certified_by": "eng-1", "approved_by": "owner-1"}


def variant(name, value, version=2):
    p = copy.deepcopy(CURRENT)
    p["version"] = version
    for t in p["tolerances"]:
        if t["name"] == name:
            t["value"] = value
    return p


def direction(name):
    return next(t for t in CURRENT["tolerances"] if t["name"] == name)


class Profile(unittest.TestCase):
    def test_pinned_and_provenance(self):
        self.assertTrue(Q._PROFILE["ok"])
        self.assertEqual(Q.canonical_profile_sha256(CURRENT), Q.PINNED_PROFILE_SHA256)
        self.assertEqual(CURRENT["provenance"], "initial proposals, untuned; tightening only until certified renders")
        self.assertEqual(set(t["direction"] for t in CURRENT["tolerances"]), {"max", "min"})
        r = Q.run_qc({})
        self.assertEqual(r["tolerance_profile"], {"version": 1, "sha256": Q.PINNED_PROFILE_SHA256})

    def test_reassigned_constant_holds(self):
        self.assertTrue(Q._constants_intact())
        for name, value in (("PAINT_DE_MAX", 99.0), ("STEER_GRID_DEG", (-90.0, 90.0, 5.0))):
            with mock.patch.object(Q, name, value):
                self.assertEqual(Q.run_qc({})["overall"], "hold")
                self.assertEqual(Q.run_check({}, "paint")["status"], "hold")
        self.assertTrue(Q._constants_intact())

    def test_changed_bytes_hold(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "p.json"
            edited = copy.deepcopy(CURRENT)
            edited["tolerances"][0]["value"] += 1.0
            p.write_text(json.dumps(edited))
            state = Q._load_tolerances(p)
            self.assertFalse(state["ok"])
            with mock.patch.object(Q, "_PROFILE", state):
                r = Q.run_qc({})
                self.assertEqual((r["overall"], r["reason"]), ("hold", "tolerance-profile-not-pinned"))
                self.assertEqual(r["tolerance_profile"]["sha256"], state["sha256"])
                self.assertEqual(Q.run_check({}, "paint")["status"], "hold")
            p.write_text("not json")
            self.assertFalse(Q._load_tolerances(p)["ok"])
            self.assertFalse(Q._load_tolerances(Path(d) / "missing.json")["ok"])


class Propose(unittest.TestCase):
    def test_tighten_accepted_each_direction(self):
        for name, new in (("PAINT_DE_MAX", 2.5), ("TYRE_OPAQUE_MIN", 0.95)):
            entry = T.propose(CURRENT, variant(name, new), RECORD)
            self.assertEqual((entry["from_version"], entry["to_version"]), (1, 2))
            self.assertEqual(entry["from_sha"], Q.PINNED_PROFILE_SHA256)
            self.assertEqual(entry["diffs"][0]["name"], name)
            self.assertEqual(entry["change_record"], RECORD)
        self.assertEqual(direction("PAINT_DE_MAX")["direction"], "max")
        self.assertEqual(direction("TYRE_OPAQUE_MIN")["direction"], "min")

    def test_weakening_rejected_every_tolerance(self):
        for t in CURRENT["tolerances"]:
            looser = t["value"] * 1.1 + 1 if t["direction"] == "max" else t["value"] * 0.9 - 1
            with self.assertRaises(T.Rejected, msg=t["name"]):
                T.propose(CURRENT, variant(t["name"], looser), RECORD)
            stricter = t["value"] * 0.9 - 1 if t["direction"] == "max" else t["value"] * 1.1 + 1
            self.assertEqual(T.propose(CURRENT, variant(t["name"], stricter), RECORD)["diffs"][0]["name"], t["name"])

    def test_current_must_be_the_pinned_profile(self):
        forged = copy.deepcopy(CURRENT)
        for t in forged["tolerances"]:
            if t["name"] == "PAINT_DE_MAX":
                t["value"] = 10.0
        proposal = copy.deepcopy(forged)
        proposal["version"] = 2
        for t in proposal["tolerances"]:
            if t["name"] == "PAINT_DE_MAX":
                t["value"] = 8.0
        with self.assertRaisesRegex(T.Rejected, "pinned"):
            T.propose(forged, proposal, RECORD)

    def test_version_rules(self):
        for v in (1, 3, 0):
            with self.assertRaisesRegex(T.Rejected, "version"):
                T.propose(CURRENT, variant("PAINT_DE_MAX", 2.5, version=v), RECORD)

    def test_self_certification_rejected(self):
        for k, other in (("certified_by", "proposed_by"), ("certified_by", "approved_by")):
            rec = dict(RECORD)
            rec[k] = rec[other]
            with self.assertRaises(T.Rejected):
                T.propose(CURRENT, variant("PAINT_DE_MAX", 2.5), rec)

    def test_record_fields(self):
        for k in T.RECORD_FIELDS:
            rec = dict(RECORD)
            del rec[k]
            with self.assertRaises(T.Rejected):
                T.propose(CURRENT, variant("PAINT_DE_MAX", 2.5), rec)
        for bad in ("A" * 64, "a" * 63, ""):
            with self.assertRaises(T.Rejected):
                T.propose(CURRENT, variant("PAINT_DE_MAX", 2.5), dict(RECORD, evidence_sha256=bad))

    def test_renamed_removed_added_rejected(self):
        p = variant("PAINT_DE_MAX", 2.5)
        p["tolerances"][0]["name"] = "PAINT_DE_MAXX"
        with self.assertRaisesRegex(T.Rejected, "names differ"):
            T.propose(CURRENT, p, RECORD)
        p = variant("PAINT_DE_MAX", 2.5)
        p["tolerances"].pop()
        with self.assertRaisesRegex(T.Rejected, "names differ"):
            T.propose(CURRENT, p, RECORD)
        p = variant("PAINT_DE_MAX", 2.5)
        p["tolerances"].append(dict(p["tolerances"][0], name="NEW"))
        with self.assertRaises(T.Rejected):
            T.propose(CURRENT, p, RECORD)

    def test_nonfinite_rejected(self):
        for bad in (float("nan"), float("inf"), "3", None, True):
            with self.assertRaises(T.Rejected):
                T.propose(CURRENT, variant("PAINT_DE_MAX", bad), RECORD)

    def test_unit_direction_fixed_params_immutable(self):
        p = variant("PAINT_DE_MAX", 2.5)
        p["tolerances"][0]["direction"] = "min"
        with self.assertRaises(T.Rejected):
            T.propose(CURRENT, p, RECORD)
        p = variant("PAINT_DE_MAX", 2.5)
        p["fixed_parameters"][0]["value"] += 1
        with self.assertRaisesRegex(T.Rejected, "fixed"):
            T.propose(CURRENT, p, RECORD)
        with self.assertRaisesRegex(T.Rejected, "no tolerance changed"):
            T.propose(CURRENT, variant("PAINT_DE_MAX", 3.0), RECORD)

    def test_does_not_touch_pin(self):
        before = Path(Q.__file__).read_bytes()
        T.propose(CURRENT, variant("PAINT_DE_MAX", 2.5), RECORD)
        self.assertEqual(Path(Q.__file__).read_bytes(), before)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as d:
            files = []
            for n, doc in (("cur", CURRENT), ("new", variant("PAINT_DE_MAX", 2.5)), ("rec", RECORD)):
                f = Path(d) / (n + ".json")
                f.write_text(json.dumps(doc))
                files.append(str(f))
            ok = subprocess.run([sys.executable, str(HERE / "qc_tolerance_tuning.py"), "check"] + files, capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stderr)
            self.assertEqual(json.loads(ok.stdout)["to_version"], 2)
            Path(files[1]).write_text(json.dumps(variant("PAINT_DE_MAX", 4.0)))
            bad = subprocess.run([sys.executable, str(HERE / "qc_tolerance_tuning.py"), "check"] + files, capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1)
            self.assertIn("rejected", json.loads(bad.stdout))


if __name__ == "__main__":
    unittest.main()

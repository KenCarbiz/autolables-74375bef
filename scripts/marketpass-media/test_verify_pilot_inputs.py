"""The runner's input verifier refuses any manifest, prompts or plan whose
digest, money bounds or items do not match, even when the digest is recomputed."""
import copy
import json
import unittest

import staging_readiness as sr
import verify_pilot_inputs as v
from generation_batch_plan import canonical_digest
from pilot_generation_manifest import OUT as MANIFEST
from pilot_prompts import OUT as PROMPTS
from pilot_test_state import synthetic_inputs


def resealed(plan):
    plan = copy.deepcopy(plan)
    plan["plan_sha256"] = canonical_digest({k: x for k, x in plan.items() if k != "plan_sha256"})
    return plan


class Verify(unittest.TestCase):
    def setUp(self):
        self.m, self.p = synthetic_inputs()
        self.plan = self.m["batches"]["infiniti"]["plan"]

    def bad(self, manifest=None, prompts=None, plan=None, oem="infiniti"):
        return v.verify(manifest or self.m, prompts or self.p, plan or self.plan, oem)

    def test_admitted_plans_verify_only_when_their_holds_are_cleared(self):
        for oem in ("infiniti", "hyundai"):
            self.assertIsNone(v.verify(self.m, self.p, self.m["batches"][oem]["plan"], oem))
        committed_m, committed_p = json.loads(MANIFEST.read_text()), json.loads(PROMPTS.read_text())
        self.assertEqual(committed_m["authorized_references"], {"infiniti": [], "hyundai": []})
        self.assertEqual(committed_m["registered_configurations"], {})
        for oem in ("infiniti", "hyundai"):
            self.assertIn("still has open holds", v.verify(committed_m, committed_p, sr.what_if_plan(oem), oem))
        partial_m, partial_p = synthetic_inputs(holds={"architecture-reference-missing"})
        self.assertIn("still has open holds", v.verify(partial_m, partial_p, sr.what_if_plan("infiniti"), "infiniti"))

    def test_evidence_must_exist_and_clear_a_real_hold(self):
        import hashlib
        import tempfile
        from pathlib import Path
        from pilot_generation_manifest import build
        from pilot_test_state import synthetic_state
        st = synthetic_state(items=["plate-infiniti-straight-on"], holds={"architecture-reference-missing"})
        for c in st["cleared"]:
            c["recorded_by"] = "Ken"
        st["registered_configurations"] = {}
        with tempfile.TemporaryDirectory() as d:
            with self.assertRaisesRegex(ValueError, "not in the evidence store"):
                build(st, evidence_store=d)
            proof = b"authorized IREDI elevation"
            st["cleared"][0]["evidence_sha256"] = hashlib.sha256(proof).hexdigest()
            Path(d, st["cleared"][0]["evidence_sha256"] + ".pdf").write_bytes(proof)
            m = build(st, evidence_store=d)
            plate = next(p for p in m["plates"] if p["id"] == "plate-infiniti-straight-on")
            self.assertFalse(any(h.startswith("architecture-reference-missing") for h in plate["open_holds"]))
            st["registered_configurations"] = {"5N1AL1F83VC332112": "cd" * 32}
            with self.assertRaisesRegex(ValueError, "registered configuration record"):
                build(st, evidence_store=d)
            st["registered_configurations"] = {}
            wild = dict(st["cleared"][0], item="*", hold="emblem-artwork-missing")
            with self.assertRaisesRegex(ValueError, "may be cleared for every item"):
                build(dict(st, cleared=st["cleared"] + [wild]), evidence_store=d)
            wrong = dict(st["cleared"][0], item="plate-infiniti-straight-on", hold="emblem-artwork-missing")
            with self.assertRaisesRegex(ValueError, "is not a hold of"):
                build(dict(st, cleared=[wrong]), evidence_store=d)

    def test_synthetic_evidence_is_refused_outside_tests(self):
        from pilot_generation_manifest import build
        from pilot_test_state import synthetic_state
        with self.assertRaisesRegex(ValueError, "synthetic evidence outside a test"):
            build(synthetic_state())

    def test_inflated_totals_with_a_recomputed_digest_are_refused(self):
        plan = copy.deepcopy(self.plan)
        plan["totals"]["plate"]["max_total_cents"] = 100000
        plan["totals"]["vehicle"]["max_total_cents"] = 500000
        self.assertIn("totals", self.bad(plan=resealed(plan)))

    def test_plan_tampering_is_refused(self):
        cases = {
            "digest": lambda p: p.update(plan_sha256="0" * 64),
            "attempts": lambda p: p["items"][0].update(attempts_allowed=9),
            "price": lambda p: p["items"][0].update(cents_per_attempt=1),
            "foreign item": lambda p: p["items"][0].update(id="plate-hyundai-angled"),
            "spec": lambda p: p["items"][0].update(spec_sha256="f" * 64),
            "authorization": lambda p: p["authorizations"][0].update(max_total_cents=99999),
            "dispatch flag": lambda p: p.update(dispatch_authorized=True),
            "worst case": lambda p: p.update(worst_case_cents=1),
        }
        for name, mutate in cases.items():
            plan = copy.deepcopy(self.plan)
            mutate(plan)
            sealed = plan if name == "digest" else resealed(plan)
            self.assertIsNotNone(self.bad(plan=sealed), name)

    def test_inflated_authorizations_with_every_digest_recomputed_are_refused(self):
        m = copy.deepcopy(self.m)
        for b in m["batches"].values():
            for a in b["authorizations"]:
                a["max_total_cents"] *= 100
        m["manifest_sha256"] = canonical_digest({k: x for k, x in m.items() if k != "manifest_sha256"})
        p = copy.deepcopy(self.p)
        p["manifest_sha256"] = m["manifest_sha256"]
        p["prompts_sha256"] = canonical_digest({k: x for k, x in p.items() if k != "prompts_sha256"})
        self.assertIn("owner-approved shares", self.bad(manifest=m, prompts=p))

    def test_manifest_and_prompts_tampering_is_refused(self):
        m = copy.deepcopy(self.m)
        m["authorized_references"]["infiniti"] = ["a" * 64]
        self.assertIn("manifest digest", self.bad(manifest=m))
        m["manifest_sha256"] = canonical_digest({k: x for k, x in m.items() if k != "manifest_sha256"})
        self.assertIn("another manifest", self.bad(manifest=m))
        p = copy.deepcopy(self.p)
        p["items"][0]["prompt"] += " with a logo"
        self.assertIn("prompts digest", self.bad(prompts=p))


if __name__ == "__main__":
    unittest.main()


class VerifyWithoutPlan(unittest.TestCase):
    def setUp(self):
        self.m = json.loads(MANIFEST.read_text())
        self.p = json.loads(PROMPTS.read_text())

    def test_committed_inputs_verify_without_a_plan_for_both_oems_or_none(self):
        self.assertIsNone(v.verify(self.m, self.p))
        for oem in ("infiniti", "hyundai"):
            self.assertIsNone(v.verify(self.m, self.p, None, oem))

    def test_plan_less_mode_still_checks_digests_link_shares_and_references(self):
        m = copy.deepcopy(self.m)
        m["price_estimate"]["model"] = "other"
        self.assertIn("manifest digest", v.verify(m, self.p))
        p = copy.deepcopy(self.p)
        p["items"][0]["prompt"] += " x"
        self.assertIn("prompts digest", v.verify(self.m, p))
        p = copy.deepcopy(self.p)
        p["manifest_sha256"] = "0" * 64
        p["prompts_sha256"] = canonical_digest({k: x for k, x in p.items() if k != "prompts_sha256"})
        self.assertIn("another manifest", v.verify(self.m, p))
        m = copy.deepcopy(self.m)
        for b in m["batches"].values():
            b["authorizations"][0]["max_total_cents"] += 1
        m["manifest_sha256"] = canonical_digest({k: x for k, x in m.items() if k != "manifest_sha256"})
        p = copy.deepcopy(self.p)
        p["manifest_sha256"] = m["manifest_sha256"]
        p["prompts_sha256"] = canonical_digest({k: x for k, x in p.items() if k != "prompts_sha256"})
        self.assertIn("owner-approved shares", v.verify(m, p))
        m = copy.deepcopy(self.m)
        del m["authorized_references"]["hyundai"]
        m["manifest_sha256"] = canonical_digest({k: x for k, x in m.items() if k != "manifest_sha256"})
        p = copy.deepcopy(self.p)
        p["manifest_sha256"] = m["manifest_sha256"]
        p["prompts_sha256"] = canonical_digest({k: x for k, x in p.items() if k != "prompts_sha256"})
        self.assertIn("authorized reference list for hyundai", v.verify(m, p))

    def test_a_plan_without_an_oem_is_refused_and_plan_checks_still_apply(self):
        plan = sr.what_if_plan("infiniti")
        self.assertIn("needs its oem", v.verify(self.m, self.p, plan))
        plan = copy.deepcopy(plan)
        plan["dispatch_authorized"] = True
        plan["plan_sha256"] = canonical_digest({k: x for k, x in plan.items() if k != "plan_sha256"})
        self.assertIn("dispatch", v.verify(self.m, self.p, plan, "infiniti"))

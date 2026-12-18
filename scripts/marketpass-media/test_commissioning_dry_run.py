"""Commissioning dry run: reports every unmet precondition and always refuses."""
import contextlib
import copy
import io
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import commissioning_dry_run as D  # noqa: E402

STATE = D.load_state()


def all_met(state):
    s = copy.deepcopy(state)
    for scope in [s["readiness"]["full_catalog"]] + [L["first_background_generation"] for L in s["readiness"]["layouts"].values()]:
        for r in scope["requirements"]:
            r["status"] = "satisfied"
        scope["permitted"], scope["blocked_by"] = True, []
    s["readiness"]["full_catalog"]["permitted"] = True
    s["calibration"]["layouts"][D.CALIBRATION_LAYOUT]["calibration_render_eligible"].update(calibration_render_eligible=True, unmet=[])
    s["price_evidence"]["status"] = "confirmed by OpenAI in writing"
    s["evidence_state"]["cleared"] = [{"hold": h, "item": "*", "evidence_sha256": "a" * 64} for h in ("provider-model-not-ready", "staging-not-activated")]
    s["real_dispatch_enabled"] = True
    s["calibration_runner_scope"] = True
    s["owner_spend_authorization"] = {"id": "synthetic"}
    s["logs"] = {"calibration": "synthetic.jsonl"}
    s["emblems"]["entries"] = [{"synthetic": True}]
    s["regeneration"]["verified_configurations"] = [{"vin": "synthetic"}]
    s["regeneration"]["calculator"]["scope"]["totals"]["verified_configurations"] = 1
    return s


class DryRun(unittest.TestCase):
    def test_today_every_step_is_blocked_and_named(self):
        r = D.evaluate(STATE)
        self.assertEqual([x["step"] for x in r["steps"]], list(range(1, 8)))
        self.assertFalse(r["dispatched"])
        for x in r["steps"]:
            self.assertFalse(x["ready"], x["step"])
            self.assertTrue(x["unmet"], x["step"])
            self.assertTrue(x["command"] and x["expected_checks"] and x["stop_conditions"], x["step"])
            for p in x["preconditions"]:
                self.assertIn(p["owner"], ("claude", "chatgpt", "external-evidence", "ken"))
        s1 = set(r["steps"][0]["unmet"])
        self.assertTrue({"calibration-gate", "accounts", "historical-fingerprints", "provider-price", "provider-project", "staging",
                         "live-provider-change", "owner-authorization", "runner-scope"} <= s1, s1)
        self.assertIn("customer-room-sql-profiles", r["steps"][4]["unmet"])
        self.assertTrue({"verified-configuration", "catalog-pinned", "emblem-licence", "steering-authority"} <= set(r["steps"][5]["unmet"]))

    def test_refuses_even_when_every_precondition_is_met(self):
        r = D.evaluate(all_met(STATE))
        self.assertTrue(r["steps"][0]["ready"], r["steps"][0]["unmet"])
        self.assertTrue(all(not x["dispatched"] for x in r["steps"]))
        self.assertFalse(r["dispatched"])
        self.assertTrue(r["refused"])
        orig = D.load_state
        D.load_state = lambda: all_met(STATE)
        try:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = D.main([])
        finally:
            D.load_state = orig
        self.assertEqual(code, D.REFUSED)
        self.assertEqual(buf.getvalue().count("REFUSED: dry run never dispatches"), 7)
        D.load_state = lambda: all_met(STATE)
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(D.main(["--step", "1"]), D.REFUSED, "a ready step is still refused")
        finally:
            D.load_state = orig

    def test_web_retrieved_price_never_satisfies_the_price_precondition(self):
        s = all_met(STATE)
        s["price_evidence"]["status"] = "web-retrieved, owner confirmation required"
        pre = {p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}
        self.assertFalse(pre["provider-price"])

    def test_each_precondition_reads_its_source(self):
        base = {p["id"]: p["met"] for p in D.evaluate(STATE)["steps"][0]["preconditions"]}
        flips = {"live-provider-change": lambda s: s.update(real_dispatch_enabled=True),
                 "runner-scope": lambda s: s.update(calibration_runner_scope=True),
                 "provider-project": lambda s: s["evidence_state"].update(cleared=[{"hold": "provider-model-not-ready", "item": "*", "evidence_sha256": "b" * 64}]),
                 "calibration-gate": lambda s: s["calibration"]["layouts"][D.CALIBRATION_LAYOUT]["calibration_render_eligible"].update(calibration_render_eligible=True)}
        for pid, fn in flips.items():
            s = copy.deepcopy(STATE)
            fn(s)
            after = {p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}
            self.assertFalse(base[pid], pid)
            self.assertTrue(after[pid], pid)
        s = copy.deepcopy(STATE)
        s["evidence_state"]["cleared"] = [{"hold": "provider-model-not-ready", "item": "*", "evidence_sha256": "not-a-digest"}]
        self.assertFalse({p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}["provider-project"])

    def test_the_dry_run_cannot_reach_a_provider(self):
        src = (HERE / "commissioning_dry_run.py").read_text()
        for banned in ("import subprocess", "import socket", "urllib", "http.client", "requests", "openai-transport", "fetch(", "os.system"):
            self.assertNotIn(banned, src, banned)
        self.assertFalse(STATE["real_dispatch_enabled"])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(D.main(["--step", "1"]), D.REFUSED)
        self.assertIn("REFUSED", buf.getvalue())


if __name__ == "__main__":
    unittest.main()

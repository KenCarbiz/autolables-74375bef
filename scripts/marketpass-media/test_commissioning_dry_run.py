"""Commissioning dry run: reports every unmet precondition and always refuses."""
import contextlib
import copy
import io
import json
import tempfile
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import commissioning_dry_run as D  # noqa: E402

STATE = D.load_state()
IMG = "a" * 64


def chain(events):
    """A synthetic pilot-plate-runner log with a valid hash chain (test only)."""
    import hashlib
    out, prev = [], D.ZERO
    for i, (actor, ev) in enumerate(events, 1):
        body = {"seq": i, "at": f"2026-12-18T00:00:{i:02d}Z", "actor": actor, "event": ev, "prev_sha256": prev}
        h = hashlib.sha256(D._canonical(body).encode("ascii")).hexdigest()
        out.append(json.dumps({**body, "sha256": h}))
        prev = h
    return "\n".join(out) + "\n"


FULL = [("plate-runner", {"type": "attempt", "item": "cal-mp-g01", "outcome": "accepted", "day": "2026-12-18", "image": IMG}),
        ("reviewer", {"type": "certified", "item": "cal-mp-g01", "image": IMG}),
        ("owner", {"type": "reconciled", "day": "2026-12-18", "findings": []}),
        ("owner", {"type": "approved", "item": "cal-mp-g01", "image": IMG})]


def all_met(state):
    s = copy.deepcopy(state)
    for scope in [s["readiness"]["full_catalog"]] + [L["first_background_generation"] for L in s["readiness"]["layouts"].values()]:
        for r in scope["requirements"]:
            r["status"] = "satisfied"
        scope["permitted"], scope["blocked_by"] = True, []
    s["readiness"]["full_catalog"]["permitted"] = True
    g = s["calibration"]["layouts"][D.CALIBRATION_LAYOUT]["calibration_render_eligible"]
    g.update(calibration_render_eligible=True, unmet=[])
    for r in g["requirements"]:
        r["met"] = True
    for k in ("account_check", "account_check_full"):
        s[k] = dict(s[k], satisfied=True, roles={}, separation=[])
    s["calibration_canvas_choice"] = s["calibration_plan"]["canvas"]["compatible_native_profiles"][0]
    s["calibration_records_profile"] = [s["calibration_canvas_choice"]]
    s["mp_g01_prompt_accepted"] = True
    s["price_evidence"]["status"] = "confirmed by OpenAI in writing"
    s["evidence_state"]["cleared"] = [{"hold": h, "item": "*", "evidence_sha256": "a" * 64} for h in ("provider-model-not-ready", "staging-not-activated")]
    s["real_dispatch_enabled"] = True
    s["calibration_runner_scope"] = True
    s["owner_spend_authorization"] = {"id": "synthetic"}
    s["logs"] = {"calibration": {"path": "synthetic", "entries": D.parse_log(chain(FULL)), "error": None}}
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
        self.assertTrue({"calibration-gate", "calibration-V5-oem-dimensions-from-pinned-evidence", "calibration-canvas-records-active", "mp-g01-prompt-accepted",
                         "accounts", "provider-price", "provider-project", "staging", "live-provider-change", "owner-authorization"} <= s1, s1)
        self.assertNotIn("runner-scope", s1, "the controller admits the pinned calibration item and the runner verifies calibration plans")
        self.assertFalse({"calibration-canvas", "calibration-canvas-owner-selection", "calibration-canvas-engineering"} & s1,
                         "the owner's scoped Option A selection and the HiDPI engineering are recorded; the records are not yet active")
        self.assertNotIn("calibration-plan", s1, "the calibration-only plan is prepared")
        self.assertNotIn("historical-fingerprints", s1, "all 716 historical digests are fingerprinted from digest-matched bytes")
        self.assertIn("customer-room-sql-profiles", r["steps"][4]["unmet"])
        self.assertTrue({"verified-configuration", "catalog-pinned", "emblem-licence", "steering-authority"} <= set(r["steps"][5]["unmet"]))

    def test_refuses_even_when_every_precondition_is_met(self):
        r = D.evaluate(all_met(STATE))
        self.assertTrue(r["steps"][0]["ready"], r["steps"][0]["unmet"])
        self.assertTrue(all(not x["dispatched"] for x in r["steps"]))
        self.assertFalse(r["dispatched"])
        self.assertTrue(r["refused"])
        orig = D.load_state
        D.load_state = lambda *a: all_met(STATE)
        try:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                code = D.main([])
        finally:
            D.load_state = orig
        self.assertEqual(code, D.REFUSED)
        self.assertEqual(buf.getvalue().count("REFUSED: dry run never dispatches"), 7)
        D.load_state = lambda *a: all_met(STATE)
        try:
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(D.main(["--step", "1"]), D.REFUSED, "a ready step is still refused")
        finally:
            D.load_state = orig

    def test_steps_two_to_five_read_the_verified_batch_log(self):
        def pres(events=None, text=None):
            s = copy.deepcopy(STATE)
            d = Path(tempfile.mkdtemp())
            f = d / "cal.jsonl"
            f.write_text(text if text is not None else chain(events))
            s["logs"] = {"calibration": D.load_log(str(f))}
            r = D.evaluate(s)
            return {p["id"]: p["met"] for st in r["steps"] for p in st["preconditions"]}
        none = {p["id"]: p["met"] for st in D.evaluate(STATE)["steps"] for p in st["preconditions"]}
        for k in ("candidate-stored", "charged-day", "certified", "reconciled", "calibration-accepted"):
            self.assertFalse(none[k], k)
        stored = pres(FULL[:1])
        self.assertTrue(stored["candidate-stored"] and stored["charged-day"])
        self.assertFalse(stored["certified"] or stored["reconciled"] or stored["calibration-accepted"])
        full = pres(FULL)
        self.assertTrue(full["certified"] and full["reconciled"] and full["calibration-accepted"])
        other_image = pres(FULL[:1] + [("reviewer", {"type": "certified", "item": "cal-mp-g01", "image": "b" * 64})] + FULL[2:])
        self.assertFalse(other_image["certified"] or other_image["calibration-accepted"])
        same_actor = pres(FULL[:3] + [("reviewer", {"type": "approved", "item": "cal-mp-g01", "image": IMG})])
        self.assertFalse(same_actor["calibration-accepted"], "the certifier cannot also approve")
        findings = pres(FULL[:2] + [("owner", {"type": "reconciled", "day": "2026-12-18", "findings": [{"finding": "daily-mismatch"}]})] + FULL[3:])
        self.assertFalse(findings["reconciled"])
        lines = chain(FULL).splitlines()
        e = json.loads(lines[1]); e["event"]["image"] = "c" * 64; lines[1] = json.dumps(e)
        edited = pres(text="\n".join(lines) + "\n")
        self.assertFalse(any(edited[k] for k in ("candidate-stored", "certified", "reconciled", "calibration-accepted")), "an edited log satisfies nothing")

    def test_first_image_blockers_are_listed_apart_from_the_full_catalog_with_owners(self):
        r = D.evaluate(STATE)
        b = r["blockers"]
        first = {x["id"] for x in b["first_image"]}
        self.assertEqual(first, set(r["steps"][0]["unmet"]) - {"calibration-gate"})
        self.assertFalse(first & {x["id"] for x in b["full_catalog_additional"]})
        for x in b["first_image"] + b["full_catalog_additional"]:
            self.assertIn(x["owner"], ("claude", "chatgpt", "external-evidence", "ken"))
            self.assertTrue(x["blocking"], x["id"])
        self.assertIn("calibration-canvas-records-active", b["first_image_by_owner"]["ken"])
        self.assertIn("calibration-V5-oem-dimensions-from-pinned-evidence", b["first_image_by_owner"]["external-evidence"])
        self.assertIn("C2-verified-configuration-per-model", b["full_catalog_additional_by_owner"]["external-evidence"])
        self.assertIn("C7-master-visual-authority-sheet", b["full_catalog_additional_by_owner"]["chatgpt"])
        self.assertEqual(D.evaluate(all_met(STATE))["blockers"]["first_image"], [])

    def test_the_calibration_canvas_must_be_one_the_model_accepts(self):
        cp = STATE["calibration_plan"]["canvas"]
        self.assertEqual((cp["virtual_calibration_canvas"], cp["provider_accepts_virtual_canvas"]), ([1920, 1080], False))
        self.assertEqual(STATE["provider_model"], "gpt-image-2.5-sunburst-2026-09-08")
        for choice, met in ((None, False), ("mp-ref02-desktop", False), ("not-a-profile", False), ("mp-ref02-ultrawide", False), ("mp-ref02-desktop-hidpi", True)):
            s = copy.deepcopy(STATE)
            s["calibration_canvas_choice"] = choice
            self.assertEqual({p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}["calibration-canvas"], met, choice)
        s = copy.deepcopy(STATE)
        s.update(calibration_canvas_choice="mp-ref02-ultrawide", provider_model="gpt-image-2.6-sunburst")
        self.assertTrue({p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}["calibration-canvas"],
                        "ultrawide is compatible only with the model that accepts it")
        s["provider_model"] = "unknown-model"
        self.assertFalse({p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}["calibration-canvas"])

    def test_accounts_need_the_requirements_check_as_well_as_the_readiness_report(self):
        s = all_met(STATE)
        s["account_check"] = dict(s["account_check"], satisfied=False, roles={"reviewer": {"account_id": None, "unmet": ["no reviewer account id in the registry roles"]}})
        p = {x["id"]: x for x in D.evaluate(s)["steps"][0]["preconditions"]}["accounts"]
        self.assertFalse(p["met"])
        self.assertIn("no reviewer account id", p["evidence"])

    def test_web_retrieved_price_never_satisfies_the_price_precondition(self):
        s = all_met(STATE)
        s["price_evidence"]["status"] = "web-retrieved, owner confirmation required"
        pre = {p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}
        self.assertFalse(pre["provider-price"])

    def test_each_precondition_reads_its_source(self):
        base = {p["id"]: p["met"] for p in D.evaluate(STATE)["steps"][0]["preconditions"]}
        self.assertTrue(base["runner-scope"])
        s = copy.deepcopy(STATE)
        s["calibration_runner_scope"] = False
        self.assertFalse({p["id"]: p["met"] for p in D.evaluate(s)["steps"][0]["preconditions"]}["runner-scope"])
        flips = {"live-provider-change": lambda s: s.update(real_dispatch_enabled=True),
                 "mp-g01-prompt-accepted": lambda s: s.update(mp_g01_prompt_accepted=True),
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
        for banned in ("openai-transport", "fetch(", "createOpenAISend", ".send(", "sendOne", "OPENAI_API_KEY", "http", "child_process"):
            self.assertNotIn(banned, D.PBC.PROBE_JS, "the runner probe the dry run uses: " + banned)
        self.assertFalse(STATE["real_dispatch_enabled"])
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            self.assertEqual(D.main(["--step", "1"]), D.REFUSED)
        self.assertIn("REFUSED", buf.getvalue())


class ComputedRunnerScope(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = D.PBC.committed_calibration_inputs()
        cls.src = staticmethod(lambda plan: True)
        cls.plan = D.PBC.calibration_plan("infiniti", *cls.inputs)

    def test_control_met_from_the_controller_and_the_runner(self):
        self.assertTrue(D.calibration_runner_scope(self.inputs, self.src))
        self.assertTrue(D.load_state()["calibration_runner_scope"])

    def test_the_runner_is_probed_by_behaviour(self):
        P = D.PBC
        self.assertTrue(P.runner_probe(self.plan))
        for banned in ("openai-transport", "send", "fetch", "createOpenAISend"):
            self.assertNotIn(banned, P.PROBE_JS)
        self.assertNotIn("openai-transport.mjs\";", P.RUNNER_SOURCE.read_text().split("const HERE")[0], "the runner imports the transport only inside send")
        bad = json.loads(json.dumps(self.plan))
        bad["items"][0]["spec_sha256"] = "0" * 64
        bad["plan_sha256"] = "1" * 64
        self.assertFalse(P.runner_probe(bad), "the runner's verifier refuses a plan that is not the committed calibration plan")
        plate = dict(self.plan, plan_sha256="2" * 64, items=[dict(self.plan["items"][0], id="plate-infiniti-straight-on")])
        self.assertFalse(P.runner_probe(plate), "the runner does not treat a plate plan as a calibration plan")

    def test_every_probe_answer_field_is_required(self):
        from unittest import mock
        P = D.PBC
        spec = self.plan["items"][0]["spec_sha256"]
        good = {"calibration": True, "plate": False, "ok": True, "spec_sha256": spec}
        for name, answer, want in (("control", good, True), ("plate plan taken for calibration", dict(good, plate=True), False),
                                   ("verifier refused", dict(good, ok=False), False), ("other item", dict(good, spec_sha256="0" * 64), False),
                                   ("not recognised", dict(good, calibration=False), False)):
            P._PROBES.clear()
            with mock.patch.object(P, "PROBE_JS", "console.log(" + json.dumps(json.dumps(answer)) + ");"):
                self.assertEqual(P.runner_probe(self.plan), want, name)
        P._PROBES.clear()

    def test_load_state_reads_the_owner_authorization_from_the_log(self):
        from datetime import datetime, timedelta, timezone
        from unittest import mock
        import test_pilot_batch_controller_cli as T
        now = datetime.now(timezone.utc)
        ev = {"type": "authorize", "plan_sha256": self.plan["plan_sha256"], "owner_account_id": "owner-1",
              "valid_from": (now - timedelta(hours=1)).isoformat(), "valid_until": (now + timedelta(days=1)).isoformat()}
        with tempfile.TemporaryDirectory() as t, mock.patch.object(D.ID, "load_roles", lambda: {"owner_approval_id": "owner-1"}), \
                mock.patch.object(D.ID, "load_accounts", lambda: ["owner-1"]):
            Path(t, "log.jsonl").write_text(T.chained([("owner-1", ev)]))
            s = D.load_state(str(Path(t, "log.jsonl")))
            self.assertEqual(s["owner_spend_authorization"]["plan_sha256"], self.plan["plan_sha256"])
            Path(t, "log.jsonl").write_text(T.chained([("owner-1", dict(ev, valid_until=(now - timedelta(minutes=1)).isoformat()))]))
            self.assertIsNone(D.load_state(str(Path(t, "log.jsonl")))["owner_spend_authorization"])

    def test_unmet_when_the_runner_probe_fails(self):
        self.assertFalse(D.calibration_runner_scope(self.inputs, lambda plan: False))
        from unittest import mock
        P = D.PBC
        with mock.patch.object(P, "RUNNER_SOURCE", P.RUNNER_SOURCE.with_name("missing-runner.mjs")):
            P._PROBES.clear()
            self.assertFalse(P.runner_probe(self.plan))
        P._PROBES.clear()

    def test_unmet_when_the_inputs_are_refused(self):
        freeze, after, rb, price = (json.loads(json.dumps(x)) for x in self.inputs)
        self.assertFalse(D.calibration_runner_scope((freeze, dict(after, canvas=[1920, 1080]), rb, price), self.src))
        self.assertFalse(D.calibration_runner_scope((dict(freeze, status="edited"), after, rb, price), self.src))

    def test_unmet_when_the_controller_does_not_make_the_item_its_canary_or_admits_a_mixed_plan(self):
        from unittest import mock
        real = D.PBC.next_step
        with mock.patch.object(D.PBC, "next_step", lambda plan, ev, oem: dict(real(plan, ev, oem), canary=False)):
            self.assertFalse(D.calibration_runner_scope(self.inputs, self.src))
        with mock.patch.object(D.PBC, "next_step", lambda plan, ev, oem: {"action": "send", "item": "calibration-infiniti-mp-g01", "canary": True}):
            self.assertFalse(D.calibration_runner_scope(self.inputs, self.src))
        with mock.patch.object(D.PBC, "calibration_plan_problems", lambda *a: ["x"]):
            self.assertFalse(D.calibration_runner_scope(self.inputs, self.src))

    def test_prompt_acceptance_is_read_from_the_freeze_candidate(self):
        from unittest import mock
        self.assertFalse(D.load_state()["mp_g01_prompt_accepted"])
        with mock.patch.object(D.PBC, "prompt_final_approval", lambda f: True):
            self.assertTrue(D.load_state()["mp_g01_prompt_accepted"])


if __name__ == "__main__":
    unittest.main()

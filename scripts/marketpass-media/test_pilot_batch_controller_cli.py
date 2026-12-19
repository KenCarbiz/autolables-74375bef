"""The controller's command line prints exactly what next_step returns."""
import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pilot_batch_controller as pbc
from staging_readiness import what_if_plan

HERE = Path(__file__).resolve().parent


class ControllerCli(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.plan = what_if_plan("infiniti")
        (self.dir / "plan.json").write_text(json.dumps(self.plan))

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self, events, oem="infiniti"):
        (self.dir / "events.json").write_text(json.dumps(events))
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = pbc.main(["--plan", str(self.dir / "plan.json"), "--events", str(self.dir / "events.json"), "--oem", oem])
        self.assertEqual(code, 0)
        return json.loads(out.getvalue())

    def test_matches_next_step(self):
        auth = {"type": "authorize", "actor": "ken", "plan_sha256": self.plan["plan_sha256"]}
        for events in ([], [auth]):
            self.assertEqual(self.run_main(events), pbc.next_step(self.plan, events, "infiniti"))

    def test_waits_without_authorization_and_sends_canary_after(self):
        self.assertEqual(self.run_main([])["action"], "wait")
        step = self.run_main([{"type": "authorize", "actor": "ken", "plan_sha256": self.plan["plan_sha256"]}])
        self.assertEqual((step["action"], step["item"], step["attempt"], step["canary"]), ("send", "plate-infiniti-straight-on", 1, True))

    def test_subprocess_exit_code_and_json(self):
        (self.dir / "events.json").write_text(json.dumps({"events": [{"type": "authorize", "actor": "ken", "plan_sha256": self.plan["plan_sha256"]}]}))
        r = subprocess.run([sys.executable, str(HERE / "pilot_batch_controller.py"), "--plan", str(self.dir / "plan.json"),
                            "--events", str(self.dir / "events.json"), "--oem", "infiniti"], capture_output=True, text=True, cwd=self.dir)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(r.stdout)["action"], "send")

    def test_missing_arguments_fail(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as c:
            pbc.main(["--plan", "x"])
        self.assertNotEqual(c.exception.code, 0)


def _reseal_freeze(f):
    f = dict(f)
    f.pop("freeze_candidate_sha256", None)
    f["freeze_candidate_sha256"] = pbc._canonical_sha(f)
    return f


class CalibrationPlan(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = pbc.committed_calibration_inputs()
        cls.plan = pbc.calibration_plan("infiniti", *cls.inputs)
        cls.auth = {"type": "authorize", "actor": "owner", "plan_sha256": cls.plan["plan_sha256"]}

    def changed(self, part, fn):
        freeze, after, rb, price = (json.loads(json.dumps(x)) for x in self.inputs)
        parts = {"freeze": freeze, "after": after, "rb": rb, "price": price}
        fn(parts[part])
        if part == "freeze":
            parts["freeze"] = _reseal_freeze(parts["freeze"])
        return parts["freeze"], parts["after"], parts["rb"], parts["price"]

    def test_control_exactly_the_pinned_item_is_admitted_and_is_its_own_canary(self):
        p = self.plan
        self.assertEqual([i["id"] for i in p["items"]], ["calibration-infiniti-mp-g01"])
        self.assertEqual((p["items"][0]["attempts_allowed"], p["worst_case_cents"], p["dispatch_authorized"]), (3, 675, False))
        self.assertEqual(pbc.calibration_plan_problems(p, "infiniti", self.inputs), [])
        self.assertEqual(pbc.next_step(p, [], "infiniti")["action"], "wait")
        step = pbc.next_step(p, [self.auth], "infiniti")
        self.assertEqual((step["action"], step["item"], step["canary"]), ("send", "calibration-infiniti-mp-g01", True))
        v = pbc.calibration_verdict(p, "infiniti", self.inputs)
        self.assertTrue(v["ok"])
        self.assertEqual((v["item"]["prompt_sha256"], v["item"]["canvas"], v["item"]["references"], v["item"]["output_class"]),
                         (pbc.CALIBRATION_PROMPT_SHA256, [2560, 1440], [], "calibration-only"))
        self.assertEqual(pbc._canonical_sha(v["item"]["prompt"]), pbc.CALIBRATION_PROMPT_SHA256)

    def test_changed_prompt_canvas_model_attempts_or_output_class_is_refused(self):
        cases = {
            "prompt": ("freeze", lambda f: f["prompts"]["MP-G01"].update(prompt=f["prompts"]["MP-G01"]["prompt"] + " ")),
            "prompt digest": ("after", lambda a: a.update(prompt_sha256="0" * 64)),
            "canvas": ("after", lambda a: a.update(canvas=[1920, 1080])),
            "canvas freeze": ("freeze", lambda f: f.update(canvas=[1920, 1440])),
            "canvas profile": ("after", lambda a: a.update(profile="mp-ref02-desktop")),
            "model": ("price", lambda p: p.update(model="gpt-image-2.6-sunburst")),
            "model draft": ("after", lambda a: a.update(model="gpt-image-2.6-sunburst")),
            "attempts": ("after", lambda a: a.update(max_attempts=4)),
            "attempts runbook": ("rb", lambda r: r.update(max_attempts=4)),
            "items": ("after", lambda a: a.update(items=2)),
            "output class": ("after", lambda a: a.update(output_class="production")),
            "output class runbook": ("rb", lambda r: r.update(private=False)),
            "layout": ("after", lambda a: a.update(layout="MP-G02")),
            "price": ("after", lambda a: a.update(planning_cents_per_attempt=1)),
        }
        for name, (part, fn) in cases.items():
            with self.assertRaises(ValueError, msg=name):
                pbc.calibration_plan("infiniti", *self.changed(part, fn))
            self.assertTrue(pbc.calibration_plan_problems(self.plan, "infiniti", self.changed(part, fn)), name)
        broken = dict(self.inputs[0], status="edited")
        self.assertEqual(pbc.calibration_inputs_problems(broken, *self.inputs[1:]), ["the freeze candidate does not match its own digest"])

    def test_a_supplied_plan_must_equal_the_rebuilt_plan(self):
        def resealed(fn):
            p = json.loads(json.dumps(self.plan))
            fn(p)
            p.pop("plan_sha256")
            p["plan_sha256"] = pbc._canonical_sha(p)
            return p
        for name, fn in {"attempts": lambda p: p["items"][0].update(attempts_allowed=2), "price": lambda p: p["items"][0].update(cents_per_attempt=1),
                         "spec": lambda p: p["items"][0].update(spec_sha256="0" * 64),
                         "extra item": lambda p: p["items"].append(dict(p["items"][0], id="calibration-infiniti-mp-g02"))}.items():
            self.assertTrue(pbc.calibration_plan_problems(resealed(fn), "infiniti", self.inputs), name)
            self.assertFalse(pbc.calibration_verdict(resealed(fn), "infiniti", self.inputs)["ok"], name)
        self.assertTrue(pbc.calibration_plan_problems(dict(self.plan, plan_sha256="0" * 64), "infiniti", self.inputs))
        unsealed = json.loads(json.dumps(self.plan))
        unsealed["items"][0]["attempts_allowed"] = 2
        self.assertTrue(pbc.calibration_plan_problems(unsealed, "infiniti", self.inputs), "an edited body under the original digest")
        self.assertTrue(pbc.calibration_plan_problems(self.plan, "hyundai", self.inputs))

    def test_a_calibration_plan_never_mixes_with_other_items(self):
        mixed = dict(self.plan, items=self.plan["items"] + [dict(self.plan["items"][0], id="plate-infiniti-straight-on")])
        self.assertEqual(pbc.next_step(mixed, [dict(self.auth, plan_sha256=mixed["plan_sha256"])], "infiniti")["action"], "stop")

    def test_calibration_step_refuses_a_changed_plan_and_the_real_provider_until_all_six(self):
        st = pbc.calibration_step(dict(self.plan, plan_sha256="0" * 64), [], "infiniti", self.inputs, ok_evidence(self.plan))
        self.assertEqual(st["action"], "stop")
        self.assertIn("calibration plan refused", st["reason"])
        self.assertEqual(pbc.calibration_step(self.plan, [], "infiniti", self.inputs, ok_evidence(self.plan))["action"], "wait")
        self.assertEqual(pbc.calibration_step(self.plan, [self.auth], "infiniti", self.inputs, ok_evidence(self.plan))["action"], "send")
        today = pbc.calibration_step(self.plan, [self.auth], "infiniti", self.inputs)
        self.assertEqual(today["action"], "stop")
        for c in pbc.REAL_PROVIDER_CONDITIONS:
            self.assertIn(c, today["reason"])

    def test_cli_verify_calibration_and_calibration_steps(self):
        with tempfile.TemporaryDirectory() as t:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(pbc.main(["--oem", "infiniti", "--build-calibration", str(Path(t, "built.json"))]), 0)
            self.assertEqual(json.loads(Path(t, "built.json").read_text()), self.plan)
            self.assertEqual(json.loads(out.getvalue())["plan_sha256"], self.plan["plan_sha256"])
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                pbc.main(["--oem", "infiniti"])
            Path(t, "plan.json").write_text(json.dumps(self.plan))
            Path(t, "events.json").write_text(json.dumps([self.auth]))
            r = subprocess.run([sys.executable, "-I", str(HERE / "pilot_batch_controller.py"), "--verify-calibration", "--plan", str(Path(t, "plan.json")),
                                "--oem", "infiniti"], capture_output=True, text=True, cwd=t)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertTrue(json.loads(r.stdout)["ok"])
            r = subprocess.run([sys.executable, "-I", str(HERE / "pilot_batch_controller.py"), "--plan", str(Path(t, "plan.json")),
                                "--events", str(Path(t, "events.json")), "--oem", "infiniti"], capture_output=True, text=True, cwd=t)
            self.assertEqual(r.returncode, 0, r.stderr)
            step = json.loads(r.stdout)
            self.assertEqual(step["action"], "stop")
            self.assertIn("real provider refused", step["reason"])


NOW = datetime.now(timezone.utc).replace(microsecond=0)


def iso(t):
    return t.isoformat()


def window(start_offset_h=-1, hours=24):
    return iso(NOW + timedelta(hours=start_offset_h)), iso(NOW + timedelta(hours=start_offset_h + hours))


def ok_evidence(plan):
    vf, vu = window()
    return {"prompt_final_approval": True, "v7_met": True, "accounts_satisfied": True, "owner_id": "owner-1",
            "owner_authorization": {"plan_sha256": plan["plan_sha256"], "actor_id": "owner-1", "owner_account_id": "owner-1",
                                    "valid_from": vf, "valid_until": vu},
            "price_confirmed": True, "real_dispatch_enabled": True}


def chained(events):
    """A pilot-plate-runner batch log with a valid hash chain (test only)."""
    import hashlib
    import commissioning_dry_run as D
    out, prev = [], D.ZERO
    for i, (actor, ev) in enumerate(events, 1):
        body = {"seq": i, "at": iso(NOW), "actor": actor, "event": ev, "prev_sha256": prev}
        h = hashlib.sha256(D._canonical(body).encode("ascii")).hexdigest()
        out.append(json.dumps({**body, "sha256": h}))
        prev = h
    return "\n".join(out) + "\n"


class RealProviderGate(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = pbc.calibration_plan("infiniti", *pbc.committed_calibration_inputs())

    def test_all_six_together_and_each_alone_refuses(self):
        ok = ok_evidence(self.plan)
        self.assertEqual(pbc.real_provider_refusals(ok, self.plan["plan_sha256"], NOW), [])
        self.assertEqual(pbc.real_provider_refusals(ok, self.plan["plan_sha256"]), [], "the default now is the current UTC time")
        unset = {"prompt-final-approval": {"prompt_final_approval": False}, "v7-owner-authorization": {"v7_met": False},
                 "accounts": {"accounts_satisfied": False}, "owner-authorization-seven-days": {"owner_authorization": None},
                 "provider-price-confirmed": {"price_confirmed": False}, "live-switch": {"real_dispatch_enabled": False}}
        self.assertEqual(set(unset), set(pbc.REAL_PROVIDER_CONDITIONS))
        for cid, change in unset.items():
            why = pbc.real_provider_refusals(dict(ok, **change), self.plan["plan_sha256"], NOW)
            self.assertEqual([w.split(":")[0] for w in why], [cid], cid)
        self.assertEqual(len(pbc.real_provider_refusals({}, self.plan["plan_sha256"], NOW)), 6)

    def test_owner_authorization_is_in_force_now_seven_days_or_less_for_this_plan_by_the_owner(self):
        ok = ok_evidence(self.plan)
        a = ok["owner_authorization"]
        week = iso(NOW - timedelta(hours=1) + timedelta(days=7, seconds=1))
        for name, bad in {"seven days and a second": dict(a, valid_until=week), "other plan": dict(a, plan_sha256="0" * 64),
                          "other actor": dict(a, actor_id="generator-1"), "other owner account": dict(a, owner_account_id="generator-1"),
                          "naive time": dict(a, valid_from=a["valid_from"][:19], valid_until=a["valid_until"][:19]),
                          "reversed": dict(a, valid_from=a["valid_until"], valid_until=a["valid_from"]),
                          "expired": dict(a, valid_from=iso(NOW - timedelta(days=3)), valid_until=iso(NOW - timedelta(days=1))),
                          "future": dict(a, valid_from=iso(NOW + timedelta(days=1)), valid_until=iso(NOW + timedelta(days=2))),
                          "dated 2020": dict(a, valid_from="2020-01-01T00:00:00+00:00", valid_until="2020-01-07T00:00:00+00:00"),
                          "dated 2099": dict(a, valid_from="2099-01-01T00:00:00+00:00", valid_until="2099-01-07T00:00:00+00:00"),
                          "missing": {k: v for k, v in a.items() if k != "valid_until"}, "extra": dict(a, note="x")}.items():
            self.assertIn("owner-authorization-seven-days", " ".join(pbc.real_provider_refusals(dict(ok, owner_authorization=bad), self.plan["plan_sha256"], NOW)), name)
        self.assertIn("owner-authorization-seven-days", " ".join(pbc.real_provider_refusals(dict(ok, owner_id=None), self.plan["plan_sha256"], NOW)))

    def test_the_window_starts_inclusive_and_ends_exclusive_and_now_must_be_aware(self):
        a = ok_evidence(self.plan)["owner_authorization"]
        start, end = datetime.fromisoformat(a["valid_from"]), datetime.fromisoformat(a["valid_until"])
        ok = lambda now: pbc._authorization_ok(a, self.plan["plan_sha256"], "owner-1", now)  # noqa: E731
        self.assertTrue(ok(start))
        self.assertFalse(ok(start - timedelta(microseconds=1)))
        self.assertTrue(ok(end - timedelta(microseconds=1)))
        self.assertFalse(ok(end))
        self.assertFalse(ok(NOW.replace(tzinfo=None)), "a naive now is refused")
        self.assertFalse(ok(None))
        self.assertTrue(ok(NOW.astimezone(timezone(timedelta(hours=-5)))), "any aware zone compares correctly")
        self.assertIn("owner-authorization-seven-days", " ".join(pbc.real_provider_refusals(ok_evidence(self.plan), self.plan["plan_sha256"], NOW.replace(tzinfo=None))))

    def test_committed_evidence_today_refuses_all_six(self):
        e = pbc.real_provider_evidence(plan_sha256=self.plan["plan_sha256"])
        self.assertEqual([w.split(":")[0] for w in pbc.real_provider_refusals(e, self.plan["plan_sha256"])], list(pbc.REAL_PROVIDER_CONDITIONS))

    def test_prompt_final_approval_reads_the_freeze_candidate(self):
        f = json.loads(pbc.FREEZE_FILE.read_text())
        self.assertFalse(pbc.prompt_final_approval(f))
        final = _reseal_freeze(dict(f, status=pbc.PROMPT_FINAL_STATUS, final_approval={"issue": 239, "comment_id": 1}))
        for in_principle in (7871693720, 7871614153):
            self.assertFalse(pbc.prompt_final_approval(_reseal_freeze(dict(final, final_approval={"issue": 239, "comment_id": in_principle}))))
        self.assertTrue(pbc.prompt_final_approval(final))
        for bad in (dict(final, status="accepted in principle; final owner approval pending"), dict(final, final_approval=None),
                    dict(final, final_approval={"issue": 239, "comment_id": True}), dict(final, final_approval={"issue": 1, "comment_id": 1})):
            self.assertFalse(pbc.prompt_final_approval(_reseal_freeze(bad)))
        self.assertFalse(pbc.prompt_final_approval(dict(final, canvas=[1920, 1440])), "an edited freeze fails its own digest")
        changed = json.loads(json.dumps(final))
        changed["prompts"]["MP-G01"]["prompt_sha256"] = "0" * 64
        self.assertFalse(pbc.prompt_final_approval(_reseal_freeze(changed)))


class LogAuthorization(unittest.TestCase):
    """The owner authorization comes from the verified batch log, bound to the plan, by the registered owner, in force now."""

    @classmethod
    def setUpClass(cls):
        import commissioning_dry_run as D
        cls.D = D
        cls.plan = pbc.calibration_plan("infiniti", *pbc.committed_calibration_inputs())
        cls.sha = cls.plan["plan_sha256"]

    def auth(self, **over):
        vf, vu = window()
        ev = {"type": "authorize", "plan_sha256": self.sha, "owner_account_id": "owner-1", "valid_from": vf, "valid_until": vu}
        ev.update(over)
        return ev

    def refusals(self, text, owner="owner-1", registered=("owner-1",)):
        with tempfile.TemporaryDirectory() as t:
            Path(t, "log.jsonl").write_text(text)
            s = self.D.load_state(str(Path(t, "log.jsonl")))
        s["roles"] = dict(s["roles"], owner_approval_id=owner)
        s["accounts"] = list(registered)
        return [w.split(":")[0] for w in pbc.real_provider_refusals(pbc.real_provider_evidence(state=s, plan_sha256=self.sha), self.sha, NOW)], s

    def test_a_valid_authorization_clears_that_one_condition_only(self):
        base, _ = self.refusals(chained([]))
        self.assertEqual(base, list(pbc.REAL_PROVIDER_CONDITIONS))
        got, s = self.refusals(chained([("plate-runner", {"type": "genesis", "oem": "infiniti", "plan_sha256": self.sha}), ("owner-1", self.auth())]))
        self.assertEqual(got, [c for c in pbc.REAL_PROVIDER_CONDITIONS if c != "owner-authorization-seven-days"])
        rec = self.D.owner_authorization(s["logs"]["calibration"], s["roles"], s["accounts"], NOW)
        self.assertEqual((rec["plan_sha256"], rec["actor_id"]), (self.sha, "owner-1"))

    def test_each_bad_authorization_is_refused(self):
        week_after = iso(datetime.fromisoformat(window()[0]) + timedelta(days=7, seconds=1))
        cases = {
            "expired": [("owner-1", self.auth(valid_from=iso(NOW - timedelta(days=3)), valid_until=iso(NOW - timedelta(days=1))))],
            "future": [("owner-1", self.auth(valid_from=iso(NOW + timedelta(days=1)), valid_until=iso(NOW + timedelta(days=2))))],
            "wrong plan": [("owner-1", self.auth(plan_sha256="0" * 64))],
            "wrong actor": [("generator-1", self.auth())],
            "wrong owner account": [("owner-1", self.auth(owner_account_id="generator-1"))],
            "over seven days": [("owner-1", self.auth(valid_until=week_after))],
            "missing field": [("owner-1", {k: v for k, v in self.auth().items() if k != "valid_until"})],
        }
        for name, events in cases.items():
            got, _ = self.refusals(chained(events))
            self.assertIn("owner-authorization-seven-days", got, name)
        got, s = self.refusals(chained([("owner-1", self.auth()), ("owner-1", self.auth(valid_until=week_after)), ("owner-1", self.auth(plan_sha256="0" * 64))]))
        self.assertNotIn("owner-authorization-seven-days", got, "the most recent valid authorization bound to the plan is read")
        self.assertEqual(self.D.owner_authorization(s["logs"]["calibration"], s["roles"], s["accounts"], NOW)["valid_until"], self.auth()["valid_until"])
        got, _ = self.refusals(chained([("owner-1", self.auth())]), registered=())
        self.assertIn("owner-authorization-seven-days", got, "an owner who is not a registered account")

    def test_a_tampered_chain_is_refused(self):
        lines = chained([("owner-1", self.auth())]).splitlines()
        e = json.loads(lines[0])
        e["event"]["valid_until"] = iso(NOW + timedelta(days=6))
        with tempfile.TemporaryDirectory() as t:
            Path(t, "log.jsonl").write_text(json.dumps(e) + "\n")
            s = self.D.load_state(str(Path(t, "log.jsonl")))
        s["roles"] = dict(s["roles"], owner_approval_id="owner-1")
        s["accounts"] = ["owner-1"]
        why = pbc.real_provider_refusals(pbc.real_provider_evidence(state=s, plan_sha256=self.sha), self.sha, NOW)
        self.assertTrue(any(w.startswith("owner-authorization-seven-days: the batch log is refused (log broken") for w in why), why)
        self.assertIsNone(s["owner_spend_authorization"])

    def test_the_cli_reads_the_log_given_by_the_runner(self):
        with tempfile.TemporaryDirectory() as t:
            Path(t, "plan.json").write_text(json.dumps(self.plan))
            Path(t, "events.json").write_text(json.dumps([{"type": "authorize", "actor": "owner-1", "plan_sha256": self.sha}]))
            Path(t, "log.jsonl").write_text("not json\n")
            r = subprocess.run([sys.executable, "-I", str(HERE / "pilot_batch_controller.py"), "--plan", str(Path(t, "plan.json")), "--events",
                                str(Path(t, "events.json")), "--oem", "infiniti", "--log", str(Path(t, "log.jsonl"))], capture_output=True, text=True, cwd=t)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("the batch log is refused (log broken at seq 1", json.loads(r.stdout)["reason"])

    def test_oem_other_than_infiniti_is_refused(self):
        inputs = pbc.committed_calibration_inputs()
        self.assertEqual(pbc.calibration_inputs_problems(*inputs, oem="hyundai"), ["oem: the pinned calibration item is infiniti only"])
        self.assertEqual(pbc.calibration_plan_problems(self.plan, "hyundai", inputs), ["oem: a calibration plan is infiniti only"])
        with self.assertRaises(ValueError):
            pbc.calibration_plan("hyundai", *inputs)


if __name__ == "__main__":
    unittest.main()

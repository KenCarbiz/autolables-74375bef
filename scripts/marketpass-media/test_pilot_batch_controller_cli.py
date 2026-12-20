"""The controller's command line prints exactly what next_step returns."""
import contextlib
import io
import json
import subprocess
import sys
import tempfile
import unittest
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


if __name__ == "__main__":
    unittest.main()

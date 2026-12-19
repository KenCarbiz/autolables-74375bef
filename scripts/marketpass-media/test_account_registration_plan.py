"""Account registration dry run: distinct ids, valid roles and scopes, bounded expiry, no invented ids, no execution."""
import copy
import json
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import account_registration_plan as P  # noqa: E402
import account_requirements as AR  # noqa: E402

NOW = datetime(2026, 12, 19, 12, tzinfo=timezone.utc)
OWN, REV, GEN = ("72000000-0000-4000-8000-00000000000" + c for c in "123")


def proposal(**kw):
    p = {"owner_id": OWN, "reviewer_id": REV, "generator_id": GEN,
         "reviewer": {"purpose": "Independent certification of calibration and QC", "scopes": ["camera-calibration-certification", "qc-control-certification"],
                      "expires_at": (NOW + timedelta(days=60)).isoformat()}}
    p.update(kw)
    return p


class Plan(unittest.TestCase):
    def test_a_complete_proposal_is_ok_and_its_mirror_satisfies_the_existing_validator(self):
        r = P.check(proposal(), now=NOW)
        self.assertTrue(r["ok"] and r["ready_to_run"], r["errors"])
        self.assertTrue(r["executes_nothing"])
        self.assertTrue(AR.validate(r["registry_mirror_preview"], scope="first_image", now=NOW + timedelta(seconds=5))["satisfied"])

    def test_sql_carries_the_ids_scopes_and_expiry_and_nothing_else(self):
        r = P.check(proposal(), now=NOW)
        sql = "\n".join(s["sql"] for s in r["steps"] if s["sql"])
        self.assertIn(f"VALUES ('{OWN}','admin')", sql)
        self.assertIn(f"mp_platform_designate_owner('{OWN}'", sql)
        self.assertIn(f"mp_provision_reviewer('{REV}'", sql)
        self.assertIn("ARRAY['camera-calibration-certification','qc-control-certification']", sql)
        self.assertNotIn("<", sql)
        self.assertNotIn(GEN, sql, "the generator is never granted anything in SQL")

    def test_separation_each_pair_of_roles(self):
        for a, b in (("reviewer_id", "owner_id"), ("generator_id", "owner_id"), ("generator_id", "reviewer_id")):
            p = proposal()
            p[a] = p[b]
            r = P.check(p, now=NOW)
            self.assertFalse(r["ok"], (a, b))
            self.assertIn("owner, reviewer and generator must be three different accounts", r["errors"])

    def test_malformed_nil_and_uppercase_ids_are_refused(self):
        for bad in ("ken@ken.cc", "", None, P.NIL, "7200000a-0000-4000-8000-00000000000A", OWN[:-1]):
            r = P.check(proposal(owner_id=bad), now=NOW)
            self.assertFalse(r["ok"], bad)

    def test_placeholders_refused_unless_template_and_never_ok_to_execute(self):
        t = json.loads((HERE / "account-registration-proposal-template-v1.json").read_text())
        r = P.check(t, now=NOW)
        self.assertFalse(r["ok"])
        r = P.check(t, now=NOW, allow_placeholders=True)
        self.assertEqual(set(r["placeholders"]), {"owner_id", "reviewer_id", "generator_id", "reviewer.expires_at"})
        self.assertFalse(r["ready_to_run"])
        self.assertNotIn("registry_mirror_preview", r)
        self.assertTrue(any("<owner id>" in (s["sql"] or "") for s in r["steps"]))

    def test_each_id_placeholder_alone_blocks_execution(self):
        for key, ph in (("owner_id", "<owner id>"), ("reviewer_id", "<reviewer id>"), ("generator_id", "<generator id>")):
            r = P.check(proposal(**{key: ph}), now=NOW)
            self.assertFalse(r["ok"], key)
            self.assertFalse(r["ready_to_run"], key)

    def test_a_placeholder_in_the_wrong_role_is_not_accepted(self):
        r = P.check(proposal(owner_id="<reviewer id>"), now=NOW, allow_placeholders=True)
        self.assertFalse(r["ok"])

    def test_scopes_must_be_valid_and_cover_the_requested_scope(self):
        p = proposal()
        p["reviewer"]["scopes"] = ["camera-calibration-certification"]
        self.assertTrue(any("qc-control-certification" in e for e in P.check(p, now=NOW)["errors"]))
        p["reviewer"]["scopes"] = ["camera-calibration-certification", "qc-control-certification", "root"]
        self.assertFalse(P.check(p, now=NOW)["ok"])
        p["reviewer"]["scopes"] = ["camera-calibration-certification", "qc-control-certification"]
        self.assertFalse(P.check(p, scope="full_catalog", now=NOW)["ok"])
        p["reviewer"]["scopes"] = list(P.REVIEWER_SCOPES)
        self.assertTrue(P.check(p, scope="full_catalog", now=NOW)["ok"])

    def test_expiry_must_be_future_aware_and_within_90_days(self):
        for exp in ((NOW - timedelta(days=1)).isoformat(), (NOW + timedelta(days=91)).isoformat(), "2027-01-01T00:00:00", "soon"):
            p = proposal()
            p["reviewer"]["expires_at"] = exp
            self.assertFalse(P.check(p, now=NOW)["ok"], exp)
        p = proposal()
        p["reviewer"]["expires_at"] = (NOW + timedelta(days=90)).isoformat()
        self.assertTrue(P.check(p, now=NOW)["ok"])

    def test_purpose_length_bounds_are_inclusive(self):
        for n, ok in ((9, False), (10, True), (500, True), (501, False)):
            p = proposal()
            p["reviewer"]["purpose"] = "x" * n
            self.assertIs(P.check(p, now=NOW)["ok"], ok, n)

    def test_step_4_says_owner_session_rpc_and_mirror_labels_granted_at(self):
        r = P.check(proposal(), now=NOW)
        self.assertIn("NOT from the SQL editor as postgres", r["steps"][3]["who"])
        self.assertIn("replace with the server row", r["registry_mirror_preview"]["accounts"][2]["grant"]["granted_at_note"])

    def test_purpose_length_and_quote_escaping(self):
        p = proposal()
        p["reviewer"]["purpose"] = "short"
        self.assertFalse(P.check(p, now=NOW)["ok"])
        p["reviewer"]["purpose"] = "Ken's independent review; DROP TABLE x;--"
        r = P.check(p, now=NOW)
        self.assertTrue(r["ok"])
        self.assertIn("'Ken''s independent review; DROP TABLE x;--'", r["steps"][3]["sql"])

    def test_confirmation_queries_follow_the_scope_and_carry_the_ids(self):
        r = P.check(proposal(), now=NOW)
        self.assertEqual(len(r["confirmation_queries"]), 4)
        self.assertTrue(all("<" not in q for q in r["confirmation_queries"]))
        self.assertIn(GEN, " ".join(r["confirmation_queries"]))

    def test_the_committed_registry_is_untouched_and_the_input_is_not_mutated(self):
        p = proposal()
        before = copy.deepcopy(p)
        P.check(p, now=NOW)
        self.assertEqual(p, before)
        self.assertEqual(json.loads(AR.REGISTRY.read_text())["accounts"], [])


if __name__ == "__main__":
    unittest.main()

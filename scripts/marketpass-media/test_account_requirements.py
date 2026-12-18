"""Account requirements: three separated registered accounts, a current owner-granted reviewer scope, and today's refusal."""
import copy
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import account_requirements as AR  # noqa: E402

NOW = datetime(2026, 12, 18, 12, tzinfo=timezone.utc)
GEN, OWN, REV = ("71000000-0000-4000-8000-00000000000" + c for c in "123")
ALL = ["artwork-engineering-certification", "camera-calibration-certification", "oem-evidence-review", "qc-control-certification"]


def registry(scopes=ALL, **grant):
    g = {"granted_by": OWN, "scopes": list(scopes), "granted_at": (NOW - timedelta(days=1)).isoformat(), "expires_at": (NOW + timedelta(days=30)).isoformat()}
    g.update(grant)
    return {"accounts": [{"account_id": GEN, "status": "active", "role": "generator"}, {"account_id": OWN, "status": "active", "role": "owner"},
                         {"account_id": REV, "status": "active", "role": "reviewer", "grant": g}],
            "roles": {"generator_id": GEN, "owner_approval_id": OWN, "reviewer_id": REV}}


class Requirements(unittest.TestCase):
    def test_spec_names_three_roles_with_provisioning_and_confirmation(self):
        r = AR.load_requirements()
        self.assertEqual(set(r["roles"]), {"owner", "reviewer", "generator"})
        self.assertTrue(r["provisioning_on_proposed_sql"] and r["confirmation_queries"])
        self.assertIn("no account exists", r["standing"])

    def test_today_the_committed_registry_satisfies_nothing(self):
        for scope in AR.SCOPES:
            v = AR.validate(scope=scope)
            self.assertFalse(v["satisfied"])
            self.assertEqual(len(AR.unmet(v)), 3)

    def test_a_complete_mirror_is_satisfied_but_still_needs_server_confirmation(self):
        v = AR.validate(registry(), now=NOW, scope="full_catalog")
        self.assertTrue(v["satisfied"], AR.unmet(v))
        self.assertTrue(v["server_confirmation_required"])

    def test_first_image_needs_fewer_scopes_than_the_full_catalog(self):
        reg = registry(scopes=["camera-calibration-certification", "qc-control-certification"])
        self.assertTrue(AR.validate(reg, now=NOW, scope="first_image")["satisfied"])
        v = AR.validate(reg, now=NOW, scope="full_catalog")
        self.assertFalse(v["satisfied"])
        self.assertTrue(any("artwork-engineering-certification" in u for u in AR.unmet(v)))

    def test_separation_binds_on_the_ids_whatever_the_entries_say(self):
        for role in ("reviewer_id", "generator_id"):
            r = copy.deepcopy(registry())
            r["roles"][role] = OWN
            v = AR.validate(r, now=NOW)
            self.assertFalse(v["satisfied"])
            self.assertEqual(v["separation"], ["owner, reviewer and generator must be three different accounts"], role)
        r = copy.deepcopy(registry())
        r["roles"]["generator_id"] = REV
        r["roles"]["owner_approval_id"] = None
        self.assertTrue(AR.validate(r, now=NOW)["separation"], "two roles on one account are refused even with a role missing")

    def test_confirmation_queries_check_every_required_scope_and_the_generator_fully(self):
        first = " ".join(AR.validate(registry(), now=NOW, scope="first_image")["confirmation_queries"])
        full = " ".join(AR.validate(registry(), now=NOW, scope="full_catalog")["confirmation_queries"])
        req = AR.load_requirements()
        for scope, text in (("first_image", first), ("full_catalog", full)):
            for sc in req["roles"]["reviewer"]["scopes"][scope]:
                self.assertIn(f"mp_reviewer_grant_active('<reviewer id>','{sc}')", text, (scope, sc))
        gen = next(q for q in req["confirmation_queries"] if q.startswith("SELECT NOT public.has_role('<generator id>'"))
        self.assertIn("mp_reviewer_grants WHERE user_id='<generator id>'", gen)
        self.assertIn("IS DISTINCT FROM public.mp_platform_owner()", gen)
        self.assertIn("count(DISTINCT x) = 3", first)

    def test_every_defect_is_refused(self):
        cases = {
            "same account twice": lambda r: r["roles"].update(reviewer_id=OWN),
            "inactive": lambda r: r["accounts"][2].update(status="revoked"),
            "display name": lambda r: r["roles"].update(generator_id="Ken"),
            "wrong role": lambda r: r["accounts"][0].update(role="owner"),
            "grant by another": lambda r: r["accounts"][2]["grant"].update(granted_by=GEN),
            "expired": lambda r: r["accounts"][2]["grant"].update(expires_at=(NOW - timedelta(hours=1)).isoformat()),
            "over ninety days": lambda r: r["accounts"][2]["grant"].update(expires_at=(NOW + timedelta(days=95)).isoformat()),
            "revoked": lambda r: r["accounts"][2]["grant"].update(revoked_at=NOW.isoformat()),
            "no timezone": lambda r: r["accounts"][2]["grant"].update(expires_at="2027-01-01T00:00:00"),
            "missing scope": lambda r: r["accounts"][2]["grant"].update(scopes=["qc-control-certification"]),
        }
        for name, f in cases.items():
            r = copy.deepcopy(registry())
            f(r)
            self.assertFalse(AR.validate(r, now=NOW, scope="first_image")["satisfied"], name)


if __name__ == "__main__":
    unittest.main()

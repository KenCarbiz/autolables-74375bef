import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import generation_queue_authority as Q  # noqa: E402

EVIDENCE = HERE / "out" / "generation-queue-authority-v1.json"


class SingleQueueTests(unittest.TestCase):
    def test_no_second_queue_table_set_exists_in_migrations_or_proposed(self):
        self.assertEqual(Q.second_queue_tables(Q.scan_tables()), [])

    def test_the_guard_fails_when_a_second_queue_appears(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            (root / "supabase/migrations").mkdir(parents=True)
            (root / "supabase/proposed").mkdir(parents=True)
            (root / "supabase/proposed/20270101000000_second_queue.sql").write_text(
                "CREATE TABLE IF NOT EXISTS public.mp_gen_job(id uuid);\nCREATE TABLE public.mp_generation_jobs(id uuid);\n")
            self.assertEqual(Q.second_queue_tables(Q.scan_tables(root)), ["mp_gen_job"])

    def test_the_artwork_generation_queue_is_defined_once_in_the_migration_chain(self):
        jobs = [t for t in Q.scan_tables() if t["table"] == "mp_generation_jobs" and t["file"].startswith("supabase/migrations/")]
        self.assertEqual([j["file"] for j in jobs], ["supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql"])

    def test_worker_and_admin_projection_target_the_authoritative_queue(self):
        by = {t["role"]: t for t in Q.target_lines()}
        for role in ("worker", "admin-projection", "provider-adapter", "camera-lineage"):
            self.assertGreater(by[role]["references"], 0, role)
        for p in ("generation-worker.mjs", "generation-provider-adapter.mjs"):
            self.assertNotRegex((HERE.parents[1] / "services/marketpass-media-storage" / p).read_text(), r"\bmp_gen_[a-z]")

    def test_no_code_on_this_branch_references_the_second_queue(self):
        pat = re.compile(r"\bmp_gen_(job|control|owner_authorization|spend|output|audit|enqueue|claim|complete|recover|historical_digest)\b")
        for d in ("services", "src", "supabase/functions", "supabase/migrations", "supabase/proposed", "scripts/marketpass-media"):
            for p in (HERE.parents[1] / d).rglob("*"):
                if p.is_file() and p.suffix in (".mjs", ".js", ".ts", ".tsx", ".sql", ".py", ".sh") and p.name != Path(__file__).name \
                        and p.name != "generation_queue_authority.py":
                    self.assertIsNone(pat.search(p.read_text(errors="replace")), str(p))


class EvidenceFileTests(unittest.TestCase):
    def test_committed_evidence_equals_a_fresh_derivation(self):
        doc = json.loads(EVIDENCE.read_text())
        fresh = Q.build(db_evidence=doc["database_evidence"])
        self.assertEqual(doc, json.loads(json.dumps(fresh)))

    def test_determination_names_the_queue_and_recommends_closing_196_without_merging(self):
        d = json.loads(EVIDENCE.read_text())["determination"]
        self.assertIn("mp_generation_jobs", d["authoritative_queue"])
        self.assertEqual(d["second_queue"], "none on the consolidated branch")
        self.assertEqual(d["unmerged_duplicate"]["pull_request"], 196)
        self.assertEqual(d["unmerged_duplicate"]["references_mp_generation_jobs"], 0)
        self.assertIn("close it without merging", d["recommendation"])

    def test_database_evidence_covers_postgres_16_and_17_with_one_queue(self):
        db = json.loads(EVIDENCE.read_text())["database_evidence"]
        self.assertEqual(sorted(db), ["postgres_16", "postgres_17"])
        for v in db.values():
            self.assertEqual((v["mp_gen_underscore_tables"], v["mp_gen_underscore_functions"]), (0, 0))
            self.assertIn("mp_generation_jobs", v["tables_that_lease_work"])
            self.assertEqual(sorted(set(v["tables_that_lease_work"]) - {"mp_media_jobs"}), ["mp_generation_jobs"])
            self.assertIn("mp_generation_claim", v["generation_functions"])
        self.assertEqual(db["postgres_16"]["generation_tables"], db["postgres_17"]["generation_tables"])
        self.assertEqual(db["postgres_16"]["generation_functions"], db["postgres_17"]["generation_functions"])

    def test_evidence_changes_nothing_authorized(self):
        self.assertIn("no queue, table or function added", json.loads(EVIDENCE.read_text())["standing"])


class GuardAndWorkflowTests(unittest.TestCase):
    ROOT = Path(__file__).resolve().parents[2]

    def test_guard_checks_every_public_table_with_a_lease_column_against_an_explicit_allow_list(self):
        t = (self.ROOT / "scripts" / "test-marketpass-generation-queue-authority.sh").read_text()
        self.assertNotIn("like 'mp\\_%' and column_name", t)
        self.assertIn("column_name in ('lease_token','lease_until','lease_owner','lease_expires_at','locked_until','locked_by')", t)
        self.assertIn('ALLOWED_LEASING="mp_generation_jobs,mp_media_jobs"', t)

    def test_workflow_does_not_hide_queue_step_output_or_let_it_skip_the_library_step(self):
        w = (self.ROOT / ".github" / "workflows" / "marketpass-generation-machinery.yml").read_text()
        step = w[w.index("Single generation queue (mp_generation_*"):w.index("Library, storage integrity")]
        self.assertNotIn("/dev/null", step)
        lib = w[w.index("Library, storage integrity"):]
        self.assertIn("if: always()", lib.split("run:")[0])

    def test_committed_evidence_leasing_tables_are_the_allow_list(self):
        for v in json.loads(EVIDENCE.read_text())["database_evidence"].values():
            self.assertEqual(sorted(v["tables_that_lease_work"]), ["mp_generation_jobs", "mp_media_jobs"])


if __name__ == "__main__":
    unittest.main()

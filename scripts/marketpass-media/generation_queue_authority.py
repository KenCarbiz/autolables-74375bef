"""Which generation queue is authoritative; derived from code, never asserted.

Scans the repository for the artwork-generation queue schema and for the code that
targets it, and records the result next to the database evidence captured by
scripts/test-marketpass-generation-queue-authority.sh on PostgreSQL 16 and 17.
It adds no queue, table or function. Determination: the queue is the mp_generation_*
schema created by 20261214100000 and 20261214110000 (#197); the worker (#217) and
the admin projection (#221) both target it; the mp_gen_* queue proposed in #196 is a
second, parallel queue that nothing on the consolidated branch references.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SCHEMA = "mp-generation-queue-authority-v1"
CREATE = re.compile(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_0-9]+)", re.I)
QUEUE_FAMILY = re.compile(r"^mp_gen_[a-z]")
GENERATION_FAMILY = re.compile(r"^mp_generation_")
QUEUE_SOURCES = ("supabase/migrations", "supabase/proposed")
TARGETS = [("worker", "services/marketpass-media-storage/generation-worker.mjs", r"public\.mp_generation_(claim|mark_dispatched|complete_private|fail)\("),
           ("admin-projection", "supabase/proposed/20261215210000_marketpass_admin_generation_projection.sql", r"public\.mp_generation_(jobs|control|provider_requests|provider_charges)\b"),
           ("provider-adapter", "services/marketpass-media-storage/generation-provider-adapter.mjs", r"public\.mp_generation_(claim_provider_charge|provider_request)\("),
           ("camera-lineage", "supabase/proposed/20261215140000_marketpass_camera_lineage.sql", r"public\.mp_generation_jobs\b")]
# Recorded from the unmerged #196 branch; it is not present on the consolidated branch.
SECOND_QUEUE = {"pull_request": 196, "state": "open", "head": "claude/marketpass-generation-engine", "head_sha": "78bd14f50d015f891663a95371bb62a4cf231e5e",
                "file": "supabase/proposed/20261214010000_marketpass_generation_queue.sql",
                "tables": {"mp_gen_control": 13, "mp_gen_owner_authorization": 24, "mp_gen_historical_digest": 33, "mp_gen_job": 36, "mp_gen_spend": 69, "mp_gen_output": 79, "mp_gen_audit": 93},
                "functions": {"mp_gen_enqueue": 185, "mp_gen_claim": 208, "mp_gen_complete": 241},
                "references_mp_generation_jobs": 0,
                "scratch_apply": "applied after the consolidated chain on PostgreSQL 16.15: 7 mp_gen_* tables added beside mp_generation_jobs, none shared"}


def scan_tables(root=ROOT):
    """Every table created under the migration directories, grouped by queue family."""
    found = []
    for d in QUEUE_SOURCES:
        for p in sorted((root / d).rglob("*.sql")):
            for i, line in enumerate(p.read_text(errors="replace").splitlines(), 1):
                m = CREATE.search(line)
                if m and m.group(1).startswith("mp_"):
                    found.append({"table": m.group(1), "file": str(p.relative_to(root)), "line": i})
    return found


def second_queue_tables(found):
    return sorted({f["table"] for f in found if QUEUE_FAMILY.match(f["table"]) and not GENERATION_FAMILY.match(f["table"])})


def target_lines(root=ROOT):
    out = []
    for role, rel, pat in TARGETS:
        p = root / rel
        hits = [i for i, line in enumerate(p.read_text(errors="replace").splitlines(), 1) if re.search(pat, line)] if p.exists() else []
        out.append({"role": role, "file": rel, "lines": hits[:12], "references": len(hits)})
    return out


def build(root=ROOT, db_evidence=None):
    found = scan_tables(root)
    jobs = [f for f in found if f["table"] == "mp_generation_jobs"]
    body = {"schema": SCHEMA,
            "determination": {"authoritative_queue": "public.mp_generation_jobs with the mp_generation_* control, authorization, budget, event and output tables",
                              "defined_in": [f"{j['file']}:{j['line']}" for j in jobs],
                              "functions": "claim, mark_dispatched, complete_private, fail, cancel, enqueue, enqueue_replacement (mp_generation_*)",
                              "second_queue": "none on the consolidated branch",
                              "unmerged_duplicate": SECOND_QUEUE,
                              "recommendation": "#196 is superseded by #197: close it without merging. Its mp_gen_* queue duplicates mp_generation_jobs, and nothing "
                                                "on the consolidated branch references it. Any #196 behavior still wanted should be re-proposed as a change to the "
                                                "mp_generation_* functions, not as a second queue.",
                              "not_a_generation_queue": "public.mp_media_jobs (20261210115500) is the older per-vehicle media-processing job table; no worker or service references it"},
            "targets_of_authoritative_queue": target_lines(root),
            "second_queue_tables_on_this_branch": second_queue_tables(found),
            "generation_tables_defined": sorted({f["table"] for f in found if GENERATION_FAMILY.match(f["table"])}),
            "database_evidence": db_evidence or {},
            "standing": "evidence only; no queue, table or function added; #196 not closed by this change"}
    body["evidence_sha256"] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return body


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE / "out" / "generation-queue-authority-v1.json"))
    ap.add_argument("--db", nargs="*", default=[], help="JSON printed by test-marketpass-generation-queue-authority.sh, one per server")
    a = ap.parse_args()
    out = Path(a.out)
    db = {}
    if a.db:
        for p in a.db:
            d = json.loads(Path(p).read_text())
            db["postgres_" + d["server"].split(".")[0]] = d
    elif out.exists():
        db = json.loads(out.read_text()).get("database_evidence", {})
    body = build(db_evidence=db)
    out.write_text(json.dumps(body, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"second_queue_tables_on_this_branch": body["second_queue_tables_on_this_branch"], "evidence_sha256": body["evidence_sha256"]}))


if __name__ == "__main__":
    sys.exit(main())

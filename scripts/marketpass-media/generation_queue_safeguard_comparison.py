"""#196 safeguards mapped to the authoritative #197 queue, with file:line found in the code.

Each row names one safeguard of the unmerged #196 engine (recorded at head 78bd14f5, file line given) and the
equivalent in the mp_generation_* queue. The #197 location is NOT written by hand: a token is searched for in the
migration files and the row is refused (the generator exits non-zero) when the token is not found, so a
"preserved" claim always points at code that exists. Nothing is ported or applied; #196 is not closed here.

Status:
  preserved           the same protection exists in #197
  stronger            #197 protects more than #196 did
  different-design    the protection exists by a different mechanism (owner may note)
  looser              #197 allows more than #196 did (owner decision)
  missing             no equivalent in #197 (owner decision or port)
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SCHEMA = "mp-generation-queue-safeguard-comparison-v1"
P196 = {"pull_request": 196, "head": "claude/marketpass-generation-engine", "head_sha": "78bd14f50d015f891663a95371bb62a4cf231e5e",
        "file": "supabase/proposed/20261214010000_marketpass_generation_queue.sql"}
F1 = "supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql"
F2 = "supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql"
HARD = "supabase/proposed/20261217100000_marketpass_generation_policy_hardening.sql"
ROLLBACK = "supabase/proposed/20261215_marketpass_staging/ROLLBACK-ALL-THREE.sql"
# (id, safeguard, #196 line(s), #197 file, token regex, status, note)
ROWS = [
    ("default-off", "Generation is off until the owner turns it on", "13-18", F1, r"mode text NOT NULL DEFAULT 'disabled'", "preserved",
     "#196 defaulted emergency_stop true; #197 defaults mode to disabled and also keeps emergency_stop false by default, locked by the mode"),
    ("emergency-stop-engage", "Any authorized role may engage the emergency stop", "170-175", HARD, r"FUNCTION public\.mp_generation_require_stopper", "different-design",
     "#196 let planner, worker, reviewer and owner stop (grant at 347); #197 migrations let only an owner stop. Ported as proposed SQL: the owner (checked first), "
     "or an artwork reviewer who also holds an active reviewer grant (mp_reviewer_grant_any_active). A #197 worker is a service identity that never calls the stop, and there is no planner role, so the roles map differently"),
    ("emergency-stop-release", "Only the owner releases the stop", "176-181", F2, r"FUNCTION public\.mp_generation_emergency_release", "stronger",
     "#197 also refuses release unless the audit chain verifies"),
    ("owner-authorization", "Spending needs an unexpired owner authorization", "24-31,140-150", F1, r"CREATE TABLE IF NOT EXISTS public\.mp_generation_authorizations", "preserved", None),
    ("authorization-window", "Authorization window is short", "146", HARD, r"interval '7 days'", "preserved",
     "ported as proposed SQL: mp_generation_authorize refuses an expiry beyond seven days; the migrations in supabase/migrations still carry 30 days until the proposal is promoted"),
    ("per-job-limit", "Per-job cost limit", "17,224-227", F2, r"platform_job_cap_cents", "stronger", "#197 checks the platform cap and the authorization cap at enqueue"),
    ("monthly-limit", "Monthly spend limit", "18,228-230", F2, r"monthly generation budget unavailable", "stronger",
     "#197 reserves the budget at enqueue under a row lock rather than checking at claim"),
    ("claim-serialization", "Concurrent workers cannot both claim the same headroom or job", "206-216", F2, r"FOR UPDATE SKIP LOCKED", "preserved", None),
    ("idempotent-enqueue", "Duplicate enqueue is refused", "38", F1, r"identity_sha text NOT NULL UNIQUE", "preserved", "also UNIQUE (authorization_id, idempotency_key)"),
    ("historical-seed-refusal", "Historical artwork cannot seed generation", "133-134,193", F2, r"mp_generation_digest_excluded\(s\.background_sha\)", "preserved",
     "#197 pins a 716-record exclusion set via mp_generation_import_exclusions"),
    ("historical-lineage-refusal", "Historical artwork in an output lineage is refused at completion", "251", F2, r"jsonb_each_text\(p_lineage\)", "stronger",
     "flat lineage in the migrations; the proposed hardening (20261217100000) records result-to-parent edges at completion and makes mp_generation_digest_excluded "
     "transitive, so review approval refuses an output whose ancestry reaches an excluded or historical digest at any depth; also enforced in lineage.py for coverage "
     "and in the worker and delivery lineage gates"),
    ("private-output-key", "Outputs live under a private object key", "253", F2, r"mp-private/generation/", "different-design",
     "#196 keyed by tenant and digest; #197 keys by digest alone (content-addressed, one object per digest)"),
    ("hash-chained-audit", "Append-only hash-chained audit", "100-128", F1, r"FUNCTION public\.mp_generation_audit_verify", "preserved", "plus mp_generation_reject_mutation"),
    ("lease-recovery", "Expired leases are recovered", "280-284", F2, r"reconcile-lease", "stronger",
     "an expired dispatched job is reconciled, never blindly re-dispatched"),
    ("backoff", "Retry backoff", "270", F1, r"least\(3600,30\*power\(2", "preserved", None),
    ("max-attempts", "Attempts are bounded", "54", F1, r"j\.attempt<c\.max_attempts", "preserved", None),
    ("spend-settlement", "Reserved spend is settled against actual spend", "69-79", F1, r"succeeded-overage-frozen", "stronger",
     "an overage freezes the authorization and the budget"),
    ("independent-review", "Review is separate from generation and from the owner", "299-309", F2, r"review must be independent of the authorizing owner", "stronger", None),
    ("slot-supersession", "One approved output per slot; replacement and retirement", "311-322", F2, r"mp_generation_one_approved_per_slot", "preserved", None),
    ("cancel-semantics", "Cancel never loses billed work", "290-297", F1, r"never cancelled blind", "stronger", None),
    ("row-level-security", "Tables are closed to direct access", "333-337", F1, r"ALTER TABLE public\.mp_generation_jobs ENABLE ROW LEVEL SECURITY", "stronger",
     "#196 revoked grants but did not enable RLS"),
    ("role-separated-grants", "Separate planner, worker, reviewer and owner roles", "7-10,340-348", F1, r"GRANT EXECUTE ON FUNCTION public\.mp_generation_claim", "different-design",
     "#197 uses authenticated plus an in-function owner or reviewer check and service_role for the worker, not four NOLOGIN roles"),
    ("rollback-refusal", "Rollback refused once evidence exists", "rollback script", ROLLBACK, r"rollback refused", "stronger",
     "the staging rollback refuses unconditionally, because a job count cannot prove absence of evidence"),
    ("used-cpo-source-policy", "Used and CPO vehicles keep the dealer's actual photograph; only new vehicles use factory artwork", "46,62-66", HARD, r"used-or-cpo-keeps-actual-photograph", "different-design",
     "enforced at delivery (services/marketpass-media-storage/destination-delivery.mjs condition branch; cross-platform-artwork.mjs), which stays the real barrier; "
     "ported as proposed SQL at generation admission, where vehicleCondition is required and must be new (used and CPO refused, missing fails closed). "
     "The condition is declared by the spec producer (vehicle-job-binding.mjs sets new under the hardened policy), so admission alone cannot prove a vehicle is new. "
     "#197 has no actual-enhanced generation capability, so a used or CPO unit has no generation path at all"),
    ("lease-expiry-at-completion", "A completion after the lease expired is refused", "247", HARD, r"lease_until>clock_timestamp\(\) FOR UPDATE", "preserved",
     "ported as proposed SQL into mp_generation_complete; the reconcile path leases the job again with a new token"),
    ("actual-cost-above-reservation", "Actual cost above the reservation is refused", "249", HARD, r"cost-exceeds-reservation", "different-design",
     "#196 raised and lost the result; #197 settles the real spend, freezes the authorization and budget, and (proposed SQL) registers the output as rejected, so the charge is never lost"),
    ("owner-revocation", "The owner can revoke an authorization", "152-157", F1, r"FUNCTION public\.mp_generation_revoke\(", "stronger",
     "#196 set revoked_at by authorization id; #197 revokes with an expected revision (no lost update), a required reason and an audit event, and returns the reservation"),
    ("output-lineage-matches-job", "Output lineage must match the job", "252", F2, r"WHEN req IS DISTINCT FROM p_lineage", "preserved", None),
    ("authorization-bound-to-owner", "A job runs only under the authorization of its owner", "217", F1, r"authorization not found for this owner", "preserved",
     "checked at enqueue and re-checked before spend at claim"),
    ("claim-parameter-bounds", "Claim limits and lease length are bounded", "213", F2, r"p_lease_seconds NOT BETWEEN 5 AND 900", "preserved",
     "#197 bounds the lease and worker name; the batch limit does not exist because a claim takes one job"),
]


def find(path, token):
    p = ROOT / path
    if not p.exists():
        return None
    for i, line in enumerate(p.read_text(errors="replace").splitlines(), 1):
        if re.search(token, line):
            return i
    return None


def build():
    rows, bad = [], []
    for rid, safeguard, l196, f197, token, status, note in ROWS:
        line = find(f197, token)
        if line is None:
            bad.append(rid)
        rows.append({"id": rid, "safeguard": safeguard, "p196": {"file": P196["file"], "lines": l196}, "p197": ({"file": f197, "line": line} if line else None),
                     "status": status, **({"note": note} if note else {})})
    if bad:
        raise SystemExit("token not found in #197 for: " + ",".join(bad))
    from collections import Counter
    c = Counter(r["status"] for r in rows)
    unresolved = [r["id"] for r in rows if r["status"] in ("missing", "looser", "different-design")]
    doc = {"schema": SCHEMA, "p196": P196, "authoritative": "mp_generation_* (#197 with #217 and #221)", "rows": rows, "counts": dict(sorted(c.items())),
           "needs_owner_decision": [r["id"] for r in rows if r["status"] in ("missing", "looser")],
           "different_design_noted": [r["id"] for r in rows if r["status"] == "different-design"],
           "verdict": {"every_unique_safeguard_preserved_or_stronger": not any(r["status"] in ("missing", "looser") for r in rows),
                       "unresolved": unresolved,
                       "recommendation": "close #196 without merging and keep its branch; the two safeguards that #197 lacked are ported as proposed SQL (supabase/proposed/20261217100000), not applied anywhere, and the migrations stay unchanged until promotion",
                       "depends_on_unpromoted_proposed_sql": sorted(r["id"] for r in rows if (r.get("p197") or {}).get("file") == HARD or "proposed" in r.get("note", "")),
                       "condition": "the preserved-or-stronger verdict holds only once supabase/proposed/20261217100000 is promoted; against the migrations alone the authorization window is looser (30 days) and the used/CPO policy, expired-lease completion refusal, reservation-bound output and transitive lineage are absent",
                       "closed_by_this_script": False},
           "standing": "comparison only; nothing ported, applied, merged or closed"}
    return doc


def main():
    doc = build()
    out = HERE / "out" / "generation-queue-safeguard-comparison-v1.json"
    out.write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"counts": doc["counts"], "needs_owner_decision": doc["needs_owner_decision"], "sha256": hashlib.sha256(out.read_bytes()).hexdigest()}))


if __name__ == "__main__":
    sys.exit(main())

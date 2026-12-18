"""Historical asset recovery manifest: all 716 pinned historical records, where their bytes were recovered, and their fingerprints.

Built only from committed evidence: the historical digest set (migration 20261211105450, set digest pinned in
historical_set), the three audit manifests (git blobs pinned in retail_artwork_retirement), the artwork repository pin,
the archive checkpoint, the byte recovery evidence (historical-byte-recovery-v1.json, written by
historical_byte_recovery.py, which accepts bytes only by digest) and the pinned fingerprint document. Every record is
preserved for audit and is secondary measurement-only evidence; none is a generation input, master, background,
derivative source or coverage. The manifest fails closed: while any record has no digest-matched bytes or no fingerprint
from those bytes, historical coverage is incomplete and nothing that depends on it may proceed.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "photographic"))
from historical_set import HISTORICAL_SET_SHA, load_full_historical, load_historical_fingerprints  # noqa: E402
from retail_artwork_retirement import PINNED as AUDIT_PINS  # noqa: E402

SCHEMA = "mp-historical-recovery-manifest-v1"
OUT = HERE / "out" / "historical-asset-recovery-manifest-v1.json"
PIN = HERE / "artwork-repository-pin.json"
RECOVERY = HERE / "historical-byte-recovery-v1.json"
# Retrieved 2026-12-18 with gh api: the only ref of KenCarbiz/marketpass-artwork that holds the QX60 and Phase 1 originals.
UNMERGED_RECOVERY_REFS = {"587fc9b916298847794ec2fcf93b8ddef170572c": {"branch": "chatgpt/recover-held-originals-20261211", "pull_request": 1,
                                                                       "state": "open, not merged"}}
# Archives that delivered the 506 available records (artwork-recovery-checkpoint.md, verified 2026-12-11 UTC).
ARCHIVES = {
    "QX60": {"archive": "MarketPASS_2027_v6_QX60.zip", "archive_sha256": "fbf7323924c817d86951c34c434117adc09c4cd4a39249bb5187603d2c744715", "records": 193},
    "QX65": {"archive": "MarketPASS_2027_v6_QX65.zip", "archive_sha256": "37c90945cde2f5d3bf94a9b0f949693e7103906fc25d94d99fcfc8a2e3b34faa", "records": 182},
    "QX80": {"archive": "MarketPASS_2027_v6_QX80.zip", "archive_sha256": "05d0c83eee7c17924548d6ea5ddbcb61187a0e684898381f206bfea4cac4ff36", "records": 114},
    "showroom": {"archive": "MarketPASS_Phase1_Reviewed_Originals.zip", "archive_sha256": "8c806c42b002fe1dd78b665a6b4cd78417b73158bb1cc2ace4933689f0a63cee", "records": 17},
}
ARCHIVE_SOURCES = ("marketpass.json", "showroom-backgrounds.json")
AUDIT_SOURCES = ARCHIVE_SOURCES + ("customer-room.json",)


def git_blob(raw):
    return hashlib.sha1(b"blob " + str(len(raw)).encode() + b"\x00" + raw).hexdigest()


def load_audit(name):
    raw = (HERE / "audit-manifests" / name).read_bytes()
    blob, count, _ = AUDIT_PINS[name]
    if git_blob(raw) != blob:
        raise ValueError(f"audit manifest {name} does not match its pinned git blob")
    doc = json.loads(raw)
    if len(doc["records"]) != count:
        raise ValueError(f"audit manifest {name} record count differs from its pin")
    return doc


def _archive_for(name, rec):
    if name == "showroom-backgrounds.json":
        return ARCHIVES["showroom"]
    return ARCHIVES[rec["path"].split("/")[1]]


def build(historical=None, fingerprints=None, pin=None, recovery=None):
    historical = load_full_historical() if historical is None else frozenset(historical)
    fingerprints = load_historical_fingerprints() if fingerprints is None else fingerprints
    pin = json.loads(PIN.read_text()) if pin is None else pin
    recovery = json.loads(RECOVERY.read_text()) if recovery is None else recovery
    if recovery.get("schema") != "mp-historical-byte-recovery-v1" or recovery.get("historical_set_sha256") != HISTORICAL_SET_SHA:
        raise ValueError("byte recovery evidence is not bound to the pinned historical set")
    recovered = recovery.get("recovered") or {}
    records, seen = [], {}
    for name in AUDIT_SOURCES:
        doc = load_audit(name)
        for r in doc["records"]:
            d = r["sha256"]
            if d in seen:
                raise ValueError(f"historical digest {d[:16]} appears in {seen[d]} and {name}")
            seen[d] = name
            row = {"sha256": d, "record_id": r["id"], "path": r["path"], "kind": r["kind"], "canvas": [r.get("width"), r.get("height")],
                   "audit_manifest": {"file": "scripts/marketpass-media/audit-manifests/" + name, "git_blob": AUDIT_PINS[name][0],
                                      "source_repository": doc["sourceRepository"], "source_commit": doc["sourceCommit"], "source_path": doc["sourcePath"]},
                   "fingerprint_status": "computed" if d in fingerprints else "not-computed",
                   "use": "secondary measurement-only evidence; never an input, master, background, derivative source or coverage"}
            if name in ARCHIVE_SOURCES:
                a = _archive_for(name, r)
                row["delivered_in"] = {"archive": a["archive"], "archive_sha256": a["archive_sha256"], "archive_path": r["path"]}
            locs = [x for x in recovered.get(d, []) if isinstance(x, dict) and x.get("repository") and re.fullmatch(r"[0-9a-f]{40}", str(x.get("commit", "")))]
            if locs:
                row["bytes_status"] = "recovered-digest-match"
                row["bytes_read_from"] = sorted({x["repository"] + "@" + x["commit"] for x in locs})
                row["at_pinned_artwork_commit"] = any(x["repository"] == pin["repository"] and x["commit"] == pin["commit"] for x in locs)
            else:
                row["bytes_status"] = "never-received"
                row["recovery"] = {"expected_sha256": d, "audit_source_repository": doc["sourceRepository"], "audit_source_commit": doc["sourceCommit"],
                                   "accept_only_if": "the received bytes hash to expected_sha256; then fingerprint them from the stored bytes and decoded pixels"}
            records.append(row)
    missing = sorted(historical - set(seen))
    extra = sorted(set(seen) - historical)
    records.sort(key=lambda x: x["sha256"])
    got = sum(1 for r in records if r["bytes_status"] == "recovered-digest-match")
    never = len(records) - got
    at_pin = sum(1 for r in records if r.get("at_pinned_artwork_commit"))
    fp = sum(1 for r in records if r["fingerprint_status"] == "computed")
    unmerged = {}
    for r in records:
        if r["bytes_status"] == "recovered-digest-match" and not r["at_pinned_artwork_commit"]:
            for x in r["bytes_read_from"]:
                c = x.split("@")[1]
                if c in UNMERGED_RECOVERY_REFS:
                    unmerged[c] = unmerged.get(c, 0) + 1
                    break
    per_archive = {}
    for r in records:
        if "delivered_in" in r:
            per_archive[r["delivered_in"]["archive"]] = per_archive.get(r["delivered_in"]["archive"], 0) + 1
    reasons = []
    if missing or extra:
        reasons.append(f"identity set differs from the pinned historical set ({len(missing)} missing, {len(extra)} extra)")
    if hashlib.sha256("\n".join(sorted(seen)).encode()).hexdigest() != HISTORICAL_SET_SHA:
        reasons.append("record digests do not reproduce the pinned historical set digest")
    if (at_pin, len(records)) != (pin["uploaded_remote_verified"], pin["expected_records"]):
        reasons.append(f"{at_pin} of {len(records)} records read at the pinned artwork commit; the repository pin says {pin['uploaded_remote_verified']}")
    if any(per_archive.get(a["archive"]) != a["records"] for a in ARCHIVES.values()):
        reasons.append("per-archive counts differ from the recovery checkpoint")
    if never:
        reasons.append(f"{never} records have no digest-matched bytes; they must be recovered from a pinned source and matched by digest")
    if fp < len(records):
        reasons.append(f"{fp} of {len(records)} records fingerprinted from stored bytes")
    if (pin.get("superseded_by") or {}).get("file") != "scripts/marketpass-media/out/historical-asset-recovery-manifest-v1.json":
        reasons.append("the repository pin's held split is not marked as superseded by this manifest")
    body = {"schema": SCHEMA, "historical_set_sha256": HISTORICAL_SET_SHA,
            "summary": {"records": len(records), "bytes_recovered_digest_match": got, "bytes_never_received": never,
                        "read_at_pinned_artwork_commit": at_pin, "read_only_from_unmerged_recovery_branch": sum(unmerged.values()),
                        "fingerprinted": fp, "per_archive": dict(sorted(per_archive.items())), "identity_set_matches_pin": not missing and not extra},
            "byte_sources": {"evidence": "scripts/marketpass-media/historical-byte-recovery-v1.json", "sources": recovery.get("sources"),
                             "unmerged_recovery_refs": {k: v for k, v in UNMERGED_RECOVERY_REFS.items() if k in unmerged}},
            "findings": ["the earlier split assumed the 506 bytes at the pinned artwork commit were the MarketPASS archive records; at commit "
                         + pin["commit"] + " the private repository holds the QX65 and QX80 archive records (296) and the 210 Customer Room "
                         "originals, while the QX60 archive (193) and the Phase 1 originals (17) are only on the unmerged recovery branch",
                         "the 210 Customer Room originals also match their digests at the public AutoFilm commit named by their audit manifest"],
            "supersedes": {"artwork-repository-pin.json held_bytes_not_received": pin.get("held_bytes_not_received"),
                           "corrected_split": (pin.get("superseded_by") or {}).get("corrected_split")},
            "provenance_risks": [{"risk": f"{n} records' bytes exist only on the unmerged branch {UNMERGED_RECOVERY_REFS[c]['branch']} at {c} "
                                          f"(private repository PR #{UNMERGED_RECOVERY_REFS[c]['pull_request']}, {UNMERGED_RECOVERY_REFS[c]['state']})",
                                  "owner": "ken", "action": "merge or tag that branch in KenCarbiz/marketpass-artwork, or keep an archived copy whose digests match, "
                                                            "so the fingerprints stay reproducible from a pinned ref"}
                                 for c, n in sorted(unmerged.items())],
            "fail_closed": bool(reasons), "fail_closed_reasons": reasons,
            "records": records, "preserved": True, "eligible_as_input_or_coverage": False,
            "standing": "audit and recovery manifest only; no bytes committed, nothing approved, nothing generated"}
    body["manifest_sha256"] = hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    return body


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args()
    m = build()
    Path(a.out).write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
    print(json.dumps({**m["summary"], "fail_closed": m["fail_closed"], "manifest_sha256": m["manifest_sha256"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

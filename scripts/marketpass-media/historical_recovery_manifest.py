"""Historical asset recovery manifest: all 716 pinned historical records, where their bytes are, and what recovers the rest.

Built only from committed pins: the historical digest set (migration 20261211105450, set digest pinned in historical_set),
the three audit manifests (git blobs pinned in retail_artwork_retirement), the artwork repository pin and the archive
checkpoint. Every record is preserved for audit and is secondary measurement-only evidence; none is a generation input,
master, background, derivative source or coverage. The manifest fails closed: while any record has no bytes or no
fingerprint from stored bytes, historical coverage is incomplete and nothing that depends on it may proceed.
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "photographic"))
from historical_set import HISTORICAL_SET_SHA, load_full_historical, load_historical_fingerprints  # noqa: E402
from retail_artwork_retirement import PINNED as AUDIT_PINS  # noqa: E402

SCHEMA = "mp-historical-recovery-manifest-v1"
OUT = HERE / "out" / "historical-asset-recovery-manifest-v1.json"
PIN = HERE / "artwork-repository-pin.json"
# Archives that delivered the 506 available records (artwork-recovery-checkpoint.md, verified 2026-12-11 UTC).
ARCHIVES = {
    "QX60": {"archive": "MarketPASS_2027_v6_QX60.zip", "archive_sha256": "fbf7323924c817d86951c34c434117adc09c4cd4a39249bb5187603d2c744715", "records": 193},
    "QX65": {"archive": "MarketPASS_2027_v6_QX65.zip", "archive_sha256": "37c90945cde2f5d3bf94a9b0f949693e7103906fc25d94d99fcfc8a2e3b34faa", "records": 182},
    "QX80": {"archive": "MarketPASS_2027_v6_QX80.zip", "archive_sha256": "05d0c83eee7c17924548d6ea5ddbcb61187a0e684898381f206bfea4cac4ff36", "records": 114},
    "showroom": {"archive": "MarketPASS_Phase1_Reviewed_Originals.zip", "archive_sha256": "8c806c42b002fe1dd78b665a6b4cd78417b73158bb1cc2ace4933689f0a63cee", "records": 17},
}
AVAILABLE_SOURCES = ("marketpass.json", "showroom-backgrounds.json")
NEVER_RECEIVED_SOURCES = ("customer-room.json",)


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


def build(historical=None, fingerprints=None, pin=None):
    historical = load_full_historical() if historical is None else frozenset(historical)
    fingerprints = load_historical_fingerprints() if fingerprints is None else fingerprints
    pin = json.loads(PIN.read_text()) if pin is None else pin
    records, seen = [], {}
    for name in AVAILABLE_SOURCES + NEVER_RECEIVED_SOURCES:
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
            if name in AVAILABLE_SOURCES:
                a = _archive_for(name, r)
                row["bytes_status"] = "available"
                row["bytes_location"] = {"repository": pin["repository"], "visibility": pin["visibility"], "commit": pin["commit"],
                                         "manifest_path": pin["manifest_path"], "manifest_sha256": pin["manifest_sha256"],
                                         "archive": a["archive"], "archive_sha256": a["archive_sha256"], "archive_path": r["path"]}
            else:
                row["bytes_status"] = "never-received"
                row["recovery"] = {"source_repository": doc["sourceRepository"], "source_commit": doc["sourceCommit"], "source_manifest": doc["sourcePath"],
                                   "source_path": r["path"], "expected_sha256": d,
                                   "accept_only_if": "the received bytes hash to expected_sha256; then fingerprint them from the stored bytes and decoded pixels"}
            records.append(row)
    missing = sorted(historical - set(seen))
    extra = sorted(set(seen) - historical)
    records.sort(key=lambda x: x["sha256"])
    available = sum(1 for r in records if r["bytes_status"] == "available")
    never = sum(1 for r in records if r["bytes_status"] == "never-received")
    fp = sum(1 for r in records if r["fingerprint_status"] == "computed")
    per_archive = {}
    for r in records:
        if r["bytes_status"] == "available":
            per_archive[r["bytes_location"]["archive"]] = per_archive.get(r["bytes_location"]["archive"], 0) + 1
    reasons = []
    if missing or extra:
        reasons.append(f"identity set differs from the pinned historical set ({len(missing)} missing, {len(extra)} extra)")
    if hashlib.sha256("\n".join(sorted(seen)).encode()).hexdigest() != HISTORICAL_SET_SHA:
        reasons.append("record digests do not reproduce the pinned historical set digest")
    if (available, never, len(records)) != (pin["uploaded_remote_verified"], pin["held_bytes_not_received"], pin["expected_records"]):
        reasons.append(f"split {available}/{never} of {len(records)} differs from the repository pin")
    if any(per_archive.get(a["archive"]) != a["records"] for a in ARCHIVES.values()):
        reasons.append("per-archive counts differ from the recovery checkpoint")
    if never:
        reasons.append(f"{never} records have never been received; their bytes must be recovered from the pinned source and verified by digest")
    if fp < len(records):
        reasons.append(f"{fp} of {len(records)} records fingerprinted from stored bytes")
    body = {"schema": SCHEMA, "historical_set_sha256": HISTORICAL_SET_SHA,
            "summary": {"records": len(records), "bytes_available": available, "bytes_never_received": never, "fingerprinted": fp,
                        "per_archive": dict(sorted(per_archive.items())), "identity_set_matches_pin": not missing and not extra},
            "recovery_needed": {"records": never, "source_repository": "carbizken/autofilm-starter-4d8f66db", "source_commit": "801c809736a8e835e806447353429418570de72e",
                                "source_manifest": "assets/customer-room-heroes/MANIFEST.json",
                                "then": "store privately, verify each digest on readback, compute file, canonical pixel and perceptual fingerprints for all 716, pin them in historical-fingerprints-v1.json"},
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

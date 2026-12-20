"""Validate a proposed version of the image QC tolerance profile; offline, writes nothing.

propose(current, proposed, change_record) returns an audit entry or raises Rejected. It
never edits PINNED_PROFILE_SHA256 in image_qc.py: adopting a proposal is a separate,
reviewed edit of that constant and of the profile file.

Rules: same tolerance and fixed-parameter names, units and directions; version is exactly
current + 1; every changed tolerance moves only in the stricter direction (direction max:
a larger value is looser, so it may only fall; min: a smaller value is looser, so it may
only rise); weakening has no override; fixed parameters never change; all values finite.
"""
import json
import math
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
from image_qc import PINNED_PROFILE_SHA256, canonical_profile_sha256  # noqa: E402

SCHEMA = "mp-image-qc-tolerances-v1"
SHA = re.compile(r"[0-9a-f]{64}")
RECORD_FIELDS = ("reason", "evidence_sha256", "proposed_by", "certified_by", "approved_by")


class Rejected(Exception):
    pass


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _index(profile, section, label):
    if not isinstance(profile, dict) or profile.get("schema") != SCHEMA:
        raise Rejected(f"{label}: schema is not {SCHEMA}")
    if not isinstance(profile.get("version"), int) or isinstance(profile.get("version"), bool) or profile["version"] < 1:
        raise Rejected(f"{label}: version must be a positive integer")
    rows = profile.get(section)
    if not isinstance(rows, list) or not rows:
        raise Rejected(f"{label}: {section} missing")
    out = {}
    for r in rows:
        if not isinstance(r, dict) or not isinstance(r.get("name"), str):
            raise Rejected(f"{label}: malformed {section} entry")
        if r["name"] in out:
            raise Rejected(f"{label}: duplicate {section} name {r['name']}")
        if not _num(r.get("value")):
            raise Rejected(f"{label}: {r['name']} value is not a finite number")
        if section == "tolerances" and r.get("direction") not in ("max", "min"):
            raise Rejected(f"{label}: {r['name']} direction must be max or min")
        out[r["name"]] = r
    return out


def _check_record(rec):
    if not isinstance(rec, dict):
        raise Rejected("change_record must be an object")
    for f in RECORD_FIELDS:
        if not isinstance(rec.get(f), str) or not rec[f].strip():
            raise Rejected(f"change_record.{f} is required")
    if not SHA.fullmatch(rec["evidence_sha256"]):
        raise Rejected("change_record.evidence_sha256 must be 64 lowercase hex")
    if rec["certified_by"] == rec["proposed_by"]:
        raise Rejected("certified_by must differ from proposed_by")
    if rec["certified_by"] == rec["approved_by"]:
        raise Rejected("certified_by must differ from approved_by")


def propose(current_profile, proposed_profile, change_record):
    # Tightening is judged against the profile actually in force, never a supplied copy.
    if canonical_profile_sha256(current_profile) != PINNED_PROFILE_SHA256:
        raise Rejected("current profile is not the pinned profile")
    cur_t = _index(current_profile, "tolerances", "current")
    new_t = _index(proposed_profile, "tolerances", "proposed")
    cur_f = _index(current_profile, "fixed_parameters", "current")
    new_f = _index(proposed_profile, "fixed_parameters", "proposed")
    if proposed_profile["version"] != current_profile["version"] + 1:
        raise Rejected(f"version must be exactly {current_profile['version'] + 1}, got {proposed_profile['version']}")
    for label, a, b in (("tolerance", cur_t, new_t), ("fixed parameter", cur_f, new_f)):
        if set(a) != set(b):
            raise Rejected(f"{label} names differ: removed {sorted(set(a) - set(b))}, added {sorted(set(b) - set(a))}")
    _check_record(change_record)
    diffs = []
    for name, c in cur_t.items():
        n = new_t[name]
        if n.get("unit") != c.get("unit") or n["direction"] != c["direction"]:
            raise Rejected(f"{name}: unit and direction are fixed")
        if n["value"] == c["value"]:
            continue
        stricter = n["value"] < c["value"] if c["direction"] == "max" else n["value"] > c["value"]
        if not stricter:
            raise Rejected(f"{name}: {c['value']} -> {n['value']} weakens a {c['direction']} tolerance")
        diffs.append({"name": name, "from": c["value"], "to": n["value"], "direction": c["direction"]})
    for name, c in cur_f.items():
        n = new_f[name]
        if n["value"] != c["value"] or n.get("unit") != c.get("unit"):
            raise Rejected(f"{name}: fixed parameters cannot change")
    if not diffs:
        raise Rejected("no tolerance changed")
    return {"from_version": current_profile["version"], "to_version": proposed_profile["version"],
            "from_sha": canonical_profile_sha256(current_profile), "to_sha": canonical_profile_sha256(proposed_profile),
            "diffs": diffs, "change_record": {f: change_record[f] for f in RECORD_FIELDS}}


def main(argv):
    if len(argv) != 5 or argv[1] != "check":
        print("usage: qc_tolerance_tuning.py check <current.json> <proposed.json> <record.json>", file=sys.stderr)
        return 2
    try:
        docs = [json.loads(Path(p).read_text(encoding="utf-8")) for p in argv[2:5]]
        print(json.dumps(propose(*docs), indent=1, sort_keys=True))
        return 0
    except Rejected as e:
        print(json.dumps({"rejected": str(e)}, indent=1))
        return 1
    except (OSError, ValueError) as e:
        print(json.dumps({"rejected": f"unreadable input: {e}"}, indent=1))
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))

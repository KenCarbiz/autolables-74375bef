"""Prepare/verify the 716 pinned originals for a PRIVATE artwork repository.

No GitHub credentials, network, publishing, LFS pointers, approvals or changes
to source files. Run on a trusted isolated filesystem. A separate authenticated
private-repository import and fresh remote checkout are required for readback.
"""
import argparse
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path

from audit_artwork_archive import audit_archive, inspect, rows_from_manifest, safe_path, MAX_BYTES

PINS = {
    "marketpass": (489, "425fe36a3f49b2dca553243d6e0228e39cca23ff"),
    "customer-room": (210, "cfa9c0931b3b92f80df2f3d4c339f329c6f552a0"),
    "showroom-backgrounds": (17, "48ca3dd6641e8d40b85fe4ae5872ce88f9f95c75"),
}
SOURCE_COMMIT = "801c809736a8e835e806447353429418570de72e"
OK = {"metadata-review", "byte-verified-review-required"}


def git_blob_sha(raw):
    return hashlib.sha1(("blob %d\0" % len(raw)).encode("ascii") + raw).hexdigest()


def load_pinned():
    rows = {}
    directory = Path(__file__).resolve().parent / "audit-manifests"
    digests = set()
    for collection, (count, pin) in PINS.items():
        raw = (directory / (collection + ".json")).read_bytes()
        if git_blob_sha(raw) != pin:
            raise ValueError("manifest blob pin mismatch: " + collection)
        manifest = json.loads(raw)
        if (manifest.get("sourceCommit") != SOURCE_COMMIT or
                manifest.get("production_eligible") is not False or
                manifest.get("remote_bytes_verified") is not False):
            raise ValueError("manifest provenance mismatch")
        records = list(rows_from_manifest(manifest))
        if len(records) != count:
            raise ValueError("manifest count mismatch")
        for r in records:
            key = (collection, r["path"])
            if key in rows or r["sha256"] in digests:
                raise ValueError("duplicate pinned identity")
            rows[key] = r
            digests.add(r["sha256"])
    return rows


def archive_rows(rows, collection, prefix):
    if collection not in PINS:
        raise ValueError("unknown collection")
    if prefix != "-" and not safe_path(prefix):
        raise ValueError("unsafe archive root")
    lead = "" if prefix == "-" else prefix + "/"
    return [{**r, "path": lead + path} for (c, path), r in rows.items() if c == collection]


def plan_archives(rows, archives):
    """All coverage must be proven before creating the destination."""
    coverage = {}
    excluded = 0
    for collection, prefix, archive in archives:
        lead = "" if prefix == "-" else prefix + "/"
        report = audit_archive(Path(archive), {"records": archive_rows(rows, collection, prefix)})
        excluded += len(report["unlisted_image_paths"])
        if report["verified_duplicate_groups"]:
            raise ValueError("duplicate archive bytes")
        for found in report["records"]:
            status = found["status"]
            if status == "missing":
                continue
            if status not in OK:
                raise ValueError("archive member held: " + found["path"] + " (" + status + ")")
            key = (collection, found["path"][len(lead):])
            if key not in rows or key in coverage:
                raise ValueError("duplicate or unexpected original path")
            coverage[key] = (Path(archive), found["path"], found["byte_count"])
    if set(coverage) != set(rows):
        missing = sorted(set(rows) - set(coverage))
        raise ValueError("incomplete pinned coverage: %d missing; first=%r" % (len(missing), missing[:3]))
    return coverage, excluded


def read_checked(raw, row):
    if not 0 < len(raw) <= MAX_BYTES:
        raise ValueError("original exceeds byte budget")
    state, facts = inspect(raw, row)
    if state not in OK:
        raise ValueError("original verification failed: " + row["path"] + " (" + state + ")")
    return facts


def destination(root, key):
    collection, path = key
    if collection not in PINS or not safe_path(path):
        raise ValueError("unsafe destination")
    return root / "originals" / collection / path


def check_tree(root, rows):
    if not root.is_dir() or root.is_symlink():
        raise ValueError("expected isolated checkout")
    original_root = root / "originals"
    if original_root.is_symlink() or not original_root.is_dir():
        raise ValueError("originals missing")
    expected = {destination(root, k) for k in rows}
    actual = set()
    for p in original_root.rglob("*"):
        if p.is_symlink():
            raise ValueError("linked path refused")
        if p.is_file():
            actual.add(p)
        elif not p.is_dir():
            raise ValueError("nonregular path refused")
    if actual != expected:
        raise ValueError("checkout original inventory mismatch")
    entries = []
    for key, row in sorted(rows.items()):
        path = destination(root, key)
        with path.open("rb") as stream:
            facts = read_checked(stream.read(MAX_BYTES+1), row)
        entries.append({"collection": key[0], "path": str(path.relative_to(root)),
                        "sha256": facts["actual_sha256"], "byte_count": facts["byte_count"],
                        "width": facts["width"], "height": facts["height"],
                        "approved": False, "production_eligible": False})
    return {"schema": "mp-private-originals-verification-v1", "verified_records": len(entries),
            "source_commit": SOURCE_COMMIT, "records": entries, "approved": 0,
            "production_eligible": 0, "remote_bytes_verified": False,
            "note": "Local checkout verified; authenticated remote provenance must be established separately."}


def prepare(root, rows, archives):
    coverage, excluded = plan_archives(rows, archives)
    # Exclusive new root; never overwrite an existing checkout or archive.
    root.mkdir(parents=False, exist_ok=False)
    try:
        for key, (archive, member, count) in sorted(coverage.items()):
            with zipfile.ZipFile(archive) as z:
                with z.open(member) as stream:
                    raw = stream.read(count+1)
            if len(raw) != count:
                raise ValueError("archive changed")
            read_checked(raw, rows[key])
            path = destination(root, key)
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as f:
                f.write(raw)
        report = check_tree(root, rows)
        report["unlisted_images_excluded"] = excluded
        with (root / "originals-receipt.json").open("x", encoding="utf-8") as f:
            json.dump(report, f, indent=2, sort_keys=True)
            f.write("\n")
        return report
    except BaseException:
        shutil.rmtree(root)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    p = sub.add_parser("prepare")
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--archive", action="append", nargs=3, required=True,
                   metavar=("COLLECTION", "ROOT_OR_DASH", "ZIP"))
    v = sub.add_parser("verify")
    v.add_argument("--checkout", type=Path, required=True)
    args = parser.parse_args()
    try:
        rows = load_pinned()
        result = prepare(args.output, rows, args.archive) if args.mode == "prepare" else check_tree(args.checkout, rows)
        print(json.dumps({k:v for k,v in result.items() if k != "records"}, sort_keys=True))
        return 0
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, KeyError, TypeError) as exc:
        print("Private intake refused: " + str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

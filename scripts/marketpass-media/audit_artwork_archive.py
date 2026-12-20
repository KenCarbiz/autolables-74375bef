"""Offline read-only ZIP inventory verification. Trusted local archive only.
Never extracts, rewrites, normalizes, registers, approves or publishes artwork.
Run in a resource-limited, network-isolated process with pinned Pillow.
"""
import argparse
import hashlib
import io
import json
import re
import stat
import sys
import warnings
import zipfile
from collections import Counter, defaultdict
from pathlib import Path, PurePosixPath
from PIL import Image, ImageFile

MAX_BYTES = 50 * 1024 * 1024
MAX_TOTAL = 32 * 1024**3
MAX_ENTRIES = 20000
MAX_PIXELS = 40_000_000
MAX_DIM = 16384
MAX_MANIFEST = 32 * 1024 * 1024
FORMATS = {".png": "PNG", ".jpg": "JPEG", ".jpeg": "JPEG", ".webp": "WEBP"}
KINDS = {"oem-reference", "composite-hero", "device-export", "composite-master", "background-candidate", "design-reference", "transparent-master"}
PROFILES = {"wide-16x9": (16, 9), "compact-4x3": (4, 3), "landscape-4x3": (4, 3), "landscape-3x2": (3, 2), "square-1x1": (1, 1), "ultrawide-3440x1440": (43, 18)}
SHA = re.compile(r"[a-f0-9]{64}")
SAFE_PATH = re.compile(r"[A-Za-z0-9_ ./-]{1,1024}")


def safe_path(value):
    if not isinstance(value, str) or not SAFE_PATH.fullmatch(value):
        return False
    return all(p not in ("", ".", "..") and p == p.strip() and not p.endswith(".") for p in value.split("/"))


def size_ok(w, h):
    return type(w) is int and type(h) is int and 0 < w <= MAX_DIM and 0 < h <= MAX_DIM and w*h <= MAX_PIXELS


def rows_from_manifest(manifest):
    # Explicit manifest of archive-relative paths. Never infer vehicle identity,
    # approval, licensing or new geometry from names or legacy image dimensions.
    if not isinstance(manifest, dict) or not isinstance(manifest.get("records"), list):
        raise ValueError("manifest records required")
    records = manifest["records"]
    if not 1 <= len(records) <= MAX_ENTRIES:
        raise ValueError("manifest record count")
    paths, ids = set(), set()
    for r in records:
        if not isinstance(r, dict):
            raise ValueError("record shape")
        asset_id, p, digest = r.get("id"), r.get("path"), r.get("sha256")
        if not isinstance(asset_id, str) or not 1 <= len(asset_id) <= 256 or not asset_id.isascii() or any(ord(c)<32 or ord(c)==127 for c in asset_id):
            raise ValueError("record id")
        if not safe_path(p) or PurePosixPath(p).suffix.lower() not in FORMATS or not isinstance(digest, str) or not SHA.fullmatch(digest):
            raise ValueError("record path or digest")
        if not size_ok(r.get("width"), r.get("height")) or r.get("kind") not in KINDS:
            raise ValueError("record dimensions or kind")
        if r.get("byte_count") is not None and (type(r["byte_count"]) is not int or not 1 <= r["byte_count"] <= MAX_BYTES):
            raise ValueError("record size")
        profile = r.get("profile")
        if profile is not None and (not isinstance(profile, str) or profile not in PROFILES or r["kind"] == "transparent-master"):
            raise ValueError("record profile")
        if asset_id in ids or p.casefold() in paths:
            raise ValueError("ambiguous manifest identity")
        ids.add(asset_id)
        paths.add(p.casefold())
        yield r


def inspect(raw, r):
    digest = hashlib.sha256(raw).hexdigest()
    facts = {"actual_sha256": digest, "byte_count": len(raw)}
    if digest != r["sha256"] or r.get("byte_count") not in (None, len(raw)):
        return "identity-mismatch", facts
    try:
        if ImageFile.LOAD_TRUNCATED_IMAGES:
            raise ValueError("unsafe decoder configuration")
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as im:
                w, h = im.size
                facts.update(width=w, height=h, format=im.format, mode=im.mode)
                if not size_ok(w, h):
                    return "pixel-budget-exceeded", facts
                if im.format != FORMATS[PurePosixPath(r["path"]).suffix.lower()]:
                    return "format-mismatch", facts
                if (w, h) != (r["width"], r["height"]):
                    return "dimension-mismatch", facts
                if getattr(im, "n_frames", 1 if im.format == "JPEG" else None) != 1:
                    return "animation-hold", facts
                im.verify()
            with Image.open(io.BytesIO(raw)) as im:
                im.load()
                facts["metadata_present"] = bool(im.info)
                facts["orientation"] = im.getexif().get(274, 1)
                if facts["orientation"] != 1:
                    return "orientation-hold", facts
                if r["kind"] == "transparent-master" and (im.mode != "RGBA" or im.getchannel("A").getextrema()[0] == 255):
                    return "transparency-hold", facts
                if r.get("profile"):
                    rw, rh = PROFILES[r["profile"]]
                    if abs(h*rw-w*rh) > rw:
                        return "native-profile-mismatch", facts
                if facts["metadata_present"]:
                    return "metadata-review", facts
        # Decoding is not proof of safe trailing bytes, rights, visual accuracy,
        # or isolation from hostile files. No approval follows from this check.
        return "byte-verified-review-required", facts
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning, EOFError):
        return "decode-hold", facts


def audit_archive(archive, manifest):
    records = list(rows_from_manifest(manifest))
    names, folded, total = {}, set(), 0
    with zipfile.ZipFile(archive, "r") as z:
        infos = z.infolist()
        if len(infos) > MAX_ENTRIES:
            raise ValueError("archive entry count")
        for info in infos:
            name = info.filename[:-1] if info.is_dir() else info.filename
            mode = stat.S_IFMT(info.external_attr >> 16)
            if not safe_path(name) or name.casefold() in folded or mode not in (0, stat.S_IFREG, stat.S_IFDIR) or info.flag_bits & 1 or getattr(info, "orig_filename", info.filename) != info.filename:
                raise ValueError("unsafe or ambiguous archive entry")
            folded.add(name.casefold())
            if info.is_dir():
                if mode == stat.S_IFREG:
                    raise ValueError("directory type mismatch")
                continue
            if mode == stat.S_IFDIR or info.file_size < 0 or info.file_size > MAX_BYTES:
                raise ValueError("archive member size or type")
            total += info.file_size
            if total > MAX_TOTAL:
                raise ValueError("archive byte budget")
            names[name] = info
        result, groups = [], defaultdict(list)
        for r in records:
            entry = {"id": r["id"], "path": r["path"], "kind": r["kind"], "expected_sha256": r["sha256"], "profile": r.get("profile"), "production_eligible": False}
            info = names.get(r["path"])
            if info is None:
                status, facts = "missing", {}
            elif not 1 <= info.file_size <= MAX_BYTES:
                status, facts = "size-hold", {}
            else:
                try:
                    with z.open(info) as stream:
                        raw = stream.read(info.file_size+1)
                        if len(raw) != info.file_size:
                            raise ValueError("member byte count")
                    status, facts = inspect(raw, r)
                except (OSError, ValueError, RuntimeError, zipfile.BadZipFile, NotImplementedError, EOFError):
                    status, facts = "read-hold", {}
            entry.update(status=status, **facts)
            if status in ("byte-verified-review-required", "metadata-review"):
                groups[facts["actual_sha256"]].append(r["id"])
            result.append(entry)
        expected = {r["path"] for r in records}
        unlisted = sorted(p for p in names if p not in expected and PurePosixPath(p).suffix.lower() in FORMATS)
    counts = Counter(r["status"] for r in result)
    return {"schema": "mp-archive-audit-v1", "expected_records": len(records), "counts": dict(sorted(counts.items())), "unlisted_image_paths": unlisted, "verified_duplicate_groups": [{"sha256": k, "ids": sorted(v)} for k,v in sorted(groups.items()) if len(v)>1], "records": result, "production_eligible": 0, "rights_verified": False, "appearance_verified": False, "archive_modified": False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("archive", type=Path)
    p.add_argument("manifest", type=Path)
    p.add_argument("--output", type=Path, required=True)
    a = p.parse_args()
    try:
        with a.manifest.open("rb") as f:
            manifest_bytes = f.read(MAX_MANIFEST+1)
        if len(manifest_bytes)>MAX_MANIFEST:
            raise ValueError("manifest byte budget")
        report = audit_archive(a.archive, json.loads(manifest_bytes))
        # Exclusive create: never overwrite the archive, manifest or prior audit.
        with a.output.open("x", encoding="utf-8") as f:
            json.dump(report, f, indent=2, sort_keys=True)
            f.write("\n")
        print(json.dumps({"expected_records": report["expected_records"], "counts": report["counts"], "production_eligible": 0}))
        return 0 if set(report["counts"]) <= {"byte-verified-review-required"} and not report["unlisted_image_paths"] else 2
    except (OSError, ValueError, zipfile.BadZipFile, TypeError, KeyError) as e:
        print("Audit refused: "+type(e).__name__, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())

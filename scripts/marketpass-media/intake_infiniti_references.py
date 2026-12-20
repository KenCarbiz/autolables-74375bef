"""Exact-byte INFINITI reference intake. No generation, approval or deployment.

Use an isolated trusted checkout. This module writes only to a new reference-only
directory supplied by the operator, never public storage. No archive extraction,
resizing, color conversion or Git credentials are needed. Git transfer remains
a separate authenticated operation.
"""
import argparse
import hashlib
import io
import json
import stat
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
from PIL import Image, ImageFile

MANIFEST = Path(__file__).with_name("infiniti-retail-reference-intake-v1.json")
PREFIX = "MarketPASS_2027_INFINITI_Asset_Collection_v6/"
MODELS = {"QX60": 4, "QX65": 3, "QX80": 6}
MAX_BYTES = 8 * 1024 * 1024


def safe_parts(value):
    if not isinstance(value, str) or not value or "\\" in value or ":" in value:
        raise ValueError("invalid reference path")
    parts = value.split("/")
    if any(x in ("", ".", "..") for x in parts):
        raise ValueError("unsafe reference path")
    return parts


def validate_manifest(doc):
    if doc.get("schema") != "mp-infiniti-retail-reference-intake-v1" or doc.get("state") != "reference-only":
        raise ValueError("wrong reference manifest")
    for k in ("approved", "production_eligible", "remote_bytes_verified", "source_modified"):
        if doc.get(k) is not False:
            raise ValueError("manifest must remain reference-only")
    rows = doc.get("records")
    if not isinstance(rows, list) or len(rows) != 17 or doc.get("record_count") != 17 or doc.get("vehicle_count") != 13 or doc.get("background_count") != 4:
        raise ValueError("expected 17 pinned original references")
    paths, digests, ids = set(), set(), set()
    counts = {**dict.fromkeys(MODELS, 0), "background": 0}
    for r in rows:
        p = safe_parts(r["source_path"])
        h = r["sha256"]
        if r["source_path"] in paths or r["id"] in ids or h in digests or not isinstance(h, str) or len(h) != 64 or any(c not in "0123456789abcdef" for c in h):
            raise ValueError("duplicate or invalid reference")
        if type(r["byte_count"]) is not int or not 0 < r["byte_count"] <= MAX_BYTES:
            raise ValueError("reference size")
        if r.get("approved") is not False or r.get("production_eligible") is not False or r.get("local_bytes_verified") is not True:
            raise ValueError("reference hold required")
        if not p[-1].endswith(".png"):
            raise ValueError("PNG required")
        if r["role"] == "vehicle-source-reference":
            if len(p) != 6 or p[0] != "02_VEHICLES" or p[1] not in MODELS or p[4] != "OEM_REFERENCE":
                raise ValueError("wrong vehicle source path")
            model = p[1]
            if r["archive"] != "MarketPASS_2027_v6_" + model + ".zip" or r["archive_member"] != PREFIX+r["source_path"] or (r["width"],r["height"]) != (1920,1080) or r["pose"] != "side-profile-nose-left" or r["mode"] != ("RGBA" if model == "QX65" else "P"):
                raise ValueError("wrong vehicle reference metadata")
            counts[model] += 1
        elif r["role"] == "cinematic-background-reference":
            if len(p) != 3 or p[:2] != ["assets","infiniti"] or r["archive"] != "MarketPASS_Phase1_Reviewed_Originals.zip" or r["archive_member"] != r["source_path"] or (r["width"],r["height"]) != (1672,941) or r["mode"] != "RGB" or r["pose"] != "diagonal":
                raise ValueError("wrong cinematic reference metadata")
            counts["background"] += 1
        else:
            raise ValueError("unknown reference role")
        ids.add(r["id"])
        paths.add(r["source_path"])
        digests.add(h)
    if counts != {**MODELS,"background":4}:
        raise ValueError("incomplete model reference coverage")
    return rows


def check_bytes(raw, row):
    if len(raw) != row["byte_count"] or hashlib.sha256(raw).hexdigest() != row["sha256"]:
        raise ValueError("original byte mismatch: " + row["source_path"])
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("unsafe decoder configuration")
    with Image.open(io.BytesIO(raw)) as im:
        if im.format != "PNG" or im.size != (row["width"],row["height"]) or im.mode != row["mode"] or getattr(im,"n_frames",None) != 1:
            raise ValueError("original image metadata mismatch")
        im.verify()
    with Image.open(io.BytesIO(raw)) as im:
        im.load()
        if im.getexif().get(274,1) != 1:
            raise ValueError("original orientation mismatch")
    return raw


def collect(rows, archive_dir):
    """Read each exact member; never extract arbitrary archive entries."""
    out = {}
    for archive in sorted({r["archive"] for r in rows}):
        path = archive_dir / archive
        if not path.is_file() or path.is_symlink():
            raise ValueError("missing or unsafe archive: " + archive)
        with ZipFile(path) as z:
            infos = {}
            for info in z.infolist():
                if info.filename in infos:
                    raise ValueError("duplicate archive member")
                infos[info.filename] = info
            for row in (r for r in rows if r["archive"] == archive):
                info = infos.get(row["archive_member"])
                if info is None or info.is_dir() or stat.S_ISLNK(info.external_attr >> 16) or info.file_size != row["byte_count"]:
                    raise ValueError("invalid archive member: " + row["source_path"])
                with z.open(info) as f:
                    raw = f.read(row["byte_count"]+1)
                out[row["source_path"]] = check_bytes(raw,row)
    return out


def verify_directory(rows, root):
    if not root.is_dir() or root.is_symlink():
        raise ValueError("reference directory missing")
    expected = {r["source_path"] for r in rows}
    actual = set()
    for p in root.rglob("*"):
        if p.is_symlink() or not (p.is_dir() or p.is_file()):
            raise ValueError("unsafe reference output")
        if p.is_file():
            actual.add(p.relative_to(root).as_posix())
    if actual != expected:
        raise ValueError("unexpected or missing reference files")
    for row in rows:
        p = root.joinpath(*safe_parts(row["source_path"]))
        if p.stat().st_size != row["byte_count"]:
            raise ValueError("reference file size changed")
        check_bytes(p.read_bytes(),row)
    return len(rows)


def stage(rows, archive_dir, root):
    # Validate the entire input before any destination write. Existing output
    # is never overwritten. An interrupted run must use a new directory.
    assets = collect(rows,archive_dir)
    root.mkdir(parents=False,exist_ok=False)
    for name, raw in sorted(assets.items()):
        p = root.joinpath(*safe_parts(name))
        p.parent.mkdir(parents=True,exist_ok=True)
        with p.open("xb") as f:
            f.write(raw)
    return verify_directory(rows,root)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--archive-dir",type=Path)
    ap.add_argument("--reference-dir",type=Path,required=True)
    ap.add_argument("--verify-only",action="store_true")
    args = ap.parse_args()
    rows = validate_manifest(json.loads(MANIFEST.read_text()))
    if args.verify_only:
        count = verify_directory(rows,args.reference_dir)
    else:
        if args.archive_dir is None:
            ap.error("--archive-dir is required for staging")
        count = stage(rows,args.archive_dir,args.reference_dir)
    print(json.dumps({"reference_count":count,"local_bytes_verified":True,
                      "remote_bytes_verified":False,"approved":False,
                      "production_eligible":False,"delivery_authorized":False}))


if __name__ == "__main__":
    main()

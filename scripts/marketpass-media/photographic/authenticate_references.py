"""Authenticate supplied reference images against the pinned registry; evidence only.

Each file is hashed, checked as a PNG (signature, chunk CRCs, IHDR, IEND) and matched by
SHA-256 to a registry reference whose native dimensions it must equal. The result records
what was supplied and what it is. Authentication proves the file is the pinned one; it does
not upgrade any value to a physical measurement. A pinned PNG here is a rendered design
illustration with annotation overlays, never a photograph.

  authenticate_references.py --dir <directory> [--out file]
"""
import argparse
import hashlib
import json
import struct
import sys
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-reference-authentication-v1"
SIGNATURE = b"\x89PNG\r\n\x1a\n"
CLASSIFICATION = "rendered design illustration with annotation overlay; not a photograph; values printed on it are proposals, not measurements"


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def inspect_png(path):
    """Return (dimensions, problems). Every chunk CRC is verified; stdlib only."""
    problems = []
    data = Path(path).read_bytes()
    if data[:8] != SIGNATURE:
        return None, ["not-a-png-signature"]
    pos, dims, saw_iend, first = 8, None, False, True
    while pos + 8 <= len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body, crc = data[pos + 8:pos + 8 + n], data[pos + 8 + n:pos + 12 + n]
        if len(body) != n or len(crc) != 4:
            problems.append("truncated-chunk")
            break
        if zlib.crc32(kind + body) & 0xFFFFFFFF != struct.unpack(">I", crc)[0]:
            problems.append(f"crc-mismatch:{kind.decode('latin1')}")
        if first:
            if kind != b"IHDR" or n != 13:
                problems.append("first-chunk-not-ihdr")
            else:
                dims = list(struct.unpack(">II", body[:8]))
            first = False
        if kind == b"IEND":
            saw_iend = True
            break
        pos += 12 + n
    if not saw_iend:
        problems.append("missing-iend")
    return dims, problems


C2PA_TERMS = ("OpenAI Media Service", "ChatGPT", "gpt-image", "trainedAlgorithmicMedia", "c2pa.watermarked.unbound")


def content_credentials(path):
    """Content Credentials (C2PA) found in the PNG caBX chunk: which generator terms the manifest names; not validated cryptographically."""
    data = Path(path).read_bytes()
    pos, found = 8, {"caBX_chunk_bytes": 0, "terms": []}
    while pos + 8 <= len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        if kind == b"caBX":
            body = data[pos + 8:pos + 8 + n]
            found["caBX_chunk_bytes"] += n
            found["terms"] = sorted(set(found["terms"]) | {t for t in C2PA_TERMS if t.encode() in body})
            found["manifest_sha256"] = hashlib.sha256(body).hexdigest()
        if kind == b"IEND":
            break
        pos += 12 + n
    found["present"] = found["caBX_chunk_bytes"] > 0
    found["standing"] = ("the manifest names an AI image generator; the file is a generated design illustration, never a photograph. "
                         "Signature validity was not checked and is not needed: it is recorded as provenance, not as measurement evidence") if found["present"] else "no C2PA manifest"
    return found


def authenticate(directory, registry, annotations=None):
    by_sha = {r["sha256"].lower(): r for r in registry["references"]}
    meta = (annotations or {}).get("images", {})
    files = sorted(p for p in Path(directory).iterdir() if p.is_file() and p.suffix.lower() == ".png")
    rows, seen = [], {}
    for p in files:
        digest = sha256_file(p)
        dims, problems = inspect_png(p)
        reg = by_sha.get(digest)
        why = list(problems)
        if reg is None:
            why.append("sha256-not-in-registry")
        elif dims != reg["size"]:
            why.append("native-dimensions-differ-from-registry")
        if digest in seen:
            why.append("duplicate-of:" + seen[digest])
        seen[digest] = p.name
        row = {"supplied_filename": p.name, "sha256": digest, "bytes": p.stat().st_size, "dimensions": dims,
               "registry_id": reg["id"] if reg else None, "registry_file": reg["file"] if reg else None,
               "registry_dimensions": reg["size"] if reg else None, "registry_role": reg["role"] if reg else None,
               "content_credentials": content_credentials(p),
               "authenticated": not why, "refusals": why,
               "classification": CLASSIFICATION if not why else None}
        if reg and reg["id"] in meta:
            m = meta[reg["id"]]
            row["observed"] = {"title": m.get("title"), "stamp": m.get("stamp"), "disclaimers": m.get("disclaimers"),
                               "tiles": {t: {k: v for k, v in x.items() if k in ("vehicle", "dealership", "lighting")} for t, x in m["tiles"].items()}}
        rows.append(row)
    pinned = {r["id"] for r in registry["references"] if r["file"].lower().endswith(".png")}
    ok = {r["registry_id"] for r in rows if r["authenticated"]}
    return {"schema": SCHEMA, "files": rows, "registry_png_references": sorted(pinned), "authenticated_ids": sorted(ok),
            "pinned_not_supplied": sorted(pinned - ok), "all_pinned_pngs_authenticated": pinned <= ok,
            "standing": "authentication only; no value is promoted to verified-physical, no image is a photograph, nothing is generated"}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", required=True)
    ap.add_argument("--out", default=str(HERE.parent / "out" / "reference-authentication-v1.json"))
    a = ap.parse_args()
    registry = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    ann = HERE / "reference-annotations-v1.json"
    doc = authenticate(a.dir, registry, json.loads(ann.read_text()) if ann.exists() else None)
    Path(a.out).write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"authenticated": len(doc["authenticated_ids"]), "not_supplied": doc["pinned_not_supplied"], "all": doc["all_pinned_pngs_authenticated"]}))
    return 0 if doc["all_pinned_pngs_authenticated"] else 1


if __name__ == "__main__":
    sys.exit(main())

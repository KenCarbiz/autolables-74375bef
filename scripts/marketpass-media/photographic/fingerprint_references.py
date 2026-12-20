"""Fingerprint the supplied reference images and, for tiles, the tile region; evidence only.

  fingerprint_references.py --dir <directory>
Writes reference-fingerprints-v1.json: per registry image the file digest, canonical pixel digest and dhash64, and
for every transcribed tile the same three for its cropped region. Nothing is copied into the repository.
"""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import authenticate_references as AR  # noqa: E402
import image_fingerprint as FP  # noqa: E402


def build(directory, registry, annotations):
    by_sha = {r["sha256"]: r for r in registry["references"]}
    out, files = {}, {}
    for p in sorted(Path(directory).glob("*.png")):
        r = by_sha.get(AR.sha256_file(p))
        if r:
            files[r["id"]] = p
    for rid, p in sorted(files.items()):
        out[rid] = FP.fingerprint(p)
        tiles = annotations["images"][rid]["tiles"]
        for t, meta in tiles.items():
            if "bbox_px" in meta:
                crop = Image.open(p).convert("RGBA").crop(tuple(meta["bbox_px"]))
                out[f"{rid}#{t}"] = FP.fingerprint(crop, file_bytes=b"tile-region:" + json.dumps(meta["bbox_px"]).encode() + out[rid]["file_sha256"].encode())
    return {"schema": "mp-reference-fingerprints-v1", "dhash_threshold_bits": FP.DHASH_THRESHOLD, "images": out,
            "standing": "fingerprints of the supplied illustrations; tile entries fingerprint the cropped region; no image is stored"}


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dir", required=True)
    a = ap.parse_args()
    reg = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    ann = json.loads((HERE / "reference-annotations-v1.json").read_text())
    doc = build(a.dir, reg, ann)
    (HERE / "reference-fingerprints-v1.json").write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"entries": len(doc["images"])}))


if __name__ == "__main__":
    main()

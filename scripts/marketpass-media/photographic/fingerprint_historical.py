"""Fingerprint the recovered historical artwork bytes and pin the result.

  fingerprint_historical.py --bytes /tmp/hist/recovered
Reads <bytes>/<sha256> for every pinned historical digest that historical-byte-recovery-v1.json lists as recovered,
re-hashes the file, and fingerprints it with image_fingerprint.py only when the file digest equals its name. A digest
without matching bytes gets no entry: it is reported missing and coverage fails closed. Writes
historical-fingerprints-v1.json and its separate pin historical-fingerprints-pin.json. No byte is copied into the
repository. The fingerprints identify historical artwork so that it can be refused; they never make it usable.
"""
import argparse
import hashlib
import json
import platform
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import historical_set as HS  # noqa: E402
import image_fingerprint as FP  # noqa: E402

RECOVERY = HERE.parent / "historical-byte-recovery-v1.json"


def decoder_versions():
    import PIL
    from PIL import features
    return {"python": platform.python_version(), "pillow": PIL.__version__, "libwebp": features.version("webp"),
            "littlecms2": features.version("littlecms2")}


def build(byte_dir, recovery, pinned=None, fingerprint=FP.fingerprint):
    pinned = HS.load_full_historical() if pinned is None else frozenset(pinned)
    if recovery.get("schema") != "mp-historical-byte-recovery-v1" or recovery.get("historical_set_sha256") != HS.HISTORICAL_SET_SHA:
        raise ValueError("recovery evidence is not bound to the pinned historical set")
    fps, missing, refused = {}, [], []
    for d in sorted(pinned):
        p = Path(byte_dir) / d
        if d not in recovery.get("recovered", {}) or not p.is_file():
            missing.append(d)
            continue
        data = p.read_bytes()
        if hashlib.sha256(data).hexdigest() != d:
            refused.append(d)
            continue
        f = fingerprint(p, file_bytes=data)
        if f.get("file_sha256") != d:
            refused.append(d)
            continue
        fps[d] = {k: f[k] for k in ("file_sha256", "canonical_pixel_sha256", "dhash64", "scene_dhash64")}
    doc = {"schema": "mp-historical-fingerprints-v1", "historical_set_sha256": HS.HISTORICAL_SET_SHA, "records_expected": len(pinned),
           "computed": len(fps), "fingerprints": fps,
           "method": "image_fingerprint.py over the stored bytes and decoded pixels of each historical asset; bytes recovered by digest from the "
                     "locations in historical-byte-recovery-v1.json into a scratch directory outside the repository",
           "decoder": decoder_versions(),
           "missing": missing, "refused_digest_mismatch": refused,
           "pin_rule": "the digest of the fingerprint map is pinned outside this document in historical-fingerprints-pin.json; no CI step recomputes "
                       "fingerprints from bytes, because the bytes are never committed; a reviewer reproduces the map with fingerprint_historical.py "
                       "from bytes recovered by historical_byte_recovery.py and compares the pin",
           "standing": "fingerprints are evidence only when computed from stored bytes whose digest matches; a digest without bytes has no entry",
           "use": "identification for refusal only; historical artwork is never an input, master, background, derivative source or coverage"}
    pin = {"schema": "mp-historical-fingerprints-pin-v1", "historical_set_sha256": HS.HISTORICAL_SET_SHA, "computed": len(fps),
           "fingerprints_sha256": HS.fingerprints_digest(fps),
           "rule": "the fingerprint document is accepted only when its map digest and count equal this pin"}
    return doc, pin


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--bytes", required=True)
    ap.add_argument("--recovery", default=str(RECOVERY))
    a = ap.parse_args(argv)
    doc, pin = build(a.bytes, json.loads(Path(a.recovery).read_text()))
    HS.FINGERPRINTS.write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    HS.FINGERPRINT_PIN.write_text(json.dumps(pin, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"computed": doc["computed"], "missing": len(doc["missing"]), "refused": len(doc["refused_digest_mismatch"])}))
    return 0 if doc["computed"] == doc["records_expected"] else 4


if __name__ == "__main__":
    sys.exit(main())

"""Build the mp_generation_import_exclusions arguments from the pinned historical
artwork manifest; fail closed.

Reads manifests/originals.json from a checkout of KenCarbiz/marketpass-artwork
(never committed here), verifies its SHA-256 and record count against
artwork-repository-pin.json, and prints the manifest SHA-256, the sorted digest
list and the digest-set SHA-256 that 20261214110000 pins. No network, database
or artwork bytes are touched.
"""
import hashlib
import json
import re
import sys
from pathlib import Path

PIN = Path(__file__).with_name("artwork-repository-pin.json")
SET_SHA = "63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86"
SHA = re.compile(r"[0-9a-f]{64}")


def build(manifest_bytes, pin=None, set_sha=SET_SHA):
    pin = json.loads(PIN.read_text()) if pin is None else pin
    if hashlib.sha256(manifest_bytes).hexdigest() != pin["manifest_sha256"]:
        raise ValueError("manifest is not the pinned historical manifest")
    doc = json.loads(manifest_bytes)
    records = doc.get("records") if isinstance(doc, dict) else None
    if not isinstance(records, list) or len(records) != pin["expected_records"] or doc.get("record_count") != len(records):
        raise ValueError("manifest record count does not match the pin")
    digests = [r.get("sha256") for r in records]
    if not all(isinstance(d, str) and SHA.fullmatch(d) for d in digests) or len(set(digests)) != len(digests):
        raise ValueError("manifest digests incomplete or duplicated")
    ordered = sorted(digests)
    got = hashlib.sha256("\n".join(ordered).encode()).hexdigest()
    if got != set_sha:
        raise ValueError("digest set does not match the migration pin")
    return {"manifest_sha256": pin["manifest_sha256"], "records": len(ordered), "digest_set_sha256": got,
            "import_call": ["mp_generation_import_exclusions", pin["manifest_sha256"], ordered]}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("usage: historical_exclusion_manifest.py path/to/originals.json", file=sys.stderr)
        sys.exit(2)
    try:
        print(json.dumps(build(Path(sys.argv[1]).read_bytes())))
    except (ValueError, KeyError, json.JSONDecodeError) as e:
        print(json.dumps({"valid": False, "error": str(e)}))
        sys.exit(1)

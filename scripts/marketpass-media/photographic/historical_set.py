"""The full pinned set of historical artwork digests, from the migration that pins them."""
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
HISTORICAL_SET_SHA = "63bbd4bde9e1bc950caa2d4ccaf7becad1b6e25bbb68d58032748c42633edb86"
HISTORICAL_SQL = HERE.parents[2] / "supabase" / "migrations" / "20261211105450_marketpass_historical_artwork.sql"
PIN = HERE.parent / "artwork-repository-pin.json"


def load_full_historical(sql_path=None, expected=None, set_sha=HISTORICAL_SET_SHA):
    """All historical artwork digests; refused unless the count and the digest of the sorted set match the pin."""
    expected = expected if expected is not None else json.loads(PIN.read_text())["expected_records"]
    text = Path(sql_path or HISTORICAL_SQL).read_text()
    digests = re.findall(r"\('([0-9a-f]{64})'\)", text)
    if len(digests) != expected or len(set(digests)) != expected:
        raise ValueError(f"historical digest set has {len(set(digests))} distinct digests, expected {expected}")
    if hashlib.sha256("\n".join(sorted(digests)).encode()).hexdigest() != set_sha:
        raise ValueError("historical digest set does not match the pinned set digest")
    return frozenset(digests)


FINGERPRINTS = HERE / "historical-fingerprints-v1.json"
FINGERPRINT_PIN = HERE / "historical-fingerprints-pin.json"
FP_KEYS = ("file_sha256", "canonical_pixel_sha256", "dhash64", "scene_dhash64")


def load_historical_fingerprints(path=None, pinned=None, pin_path=None):
    """Fingerprints of the historical assets, keyed by historical digest, from the pinned document.

    The document must name the pinned historical set digest, every key must be a pinned historical digest and every
    record must be complete with file_sha256 equal to its key. Coverage is the number of keys; it is never assumed."""
    doc = json.loads(Path(path or FINGERPRINTS).read_text())
    pinned = load_full_historical() if pinned is None else pinned
    if doc.get("schema") != "mp-historical-fingerprints-v1" or doc.get("historical_set_sha256") != HISTORICAL_SET_SHA:
        raise ValueError("historical fingerprint document is not bound to the pinned historical set")
    fps = doc.get("fingerprints")
    if not isinstance(fps, dict):
        raise ValueError("historical fingerprint document has no fingerprint map")
    for k, f in fps.items():
        if k not in pinned:
            raise ValueError("historical fingerprint for a digest outside the pinned set: " + str(k)[:16])
        if not isinstance(f, dict) or not all(isinstance(f.get(x), str) and f[x] for x in FP_KEYS) or f["file_sha256"] != k:
            raise ValueError("incomplete historical fingerprint record: " + k[:16])
    if doc.get("computed") != len(fps):
        raise ValueError("historical fingerprint count does not match the document")
    pin = json.loads(Path(pin_path or FINGERPRINT_PIN).read_text())
    if (pin.get("fingerprints_sha256"), pin.get("computed"), pin.get("historical_set_sha256")) != (fingerprints_digest(fps), len(fps), HISTORICAL_SET_SHA):
        raise ValueError("historical fingerprint map does not match its pin (historical-fingerprints-pin.json)")
    return dict(fps)


def fingerprints_digest(fps):
    """Digest of the fingerprint map; an edited map no longer matches the document's pin."""
    return hashlib.sha256(json.dumps(fps, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

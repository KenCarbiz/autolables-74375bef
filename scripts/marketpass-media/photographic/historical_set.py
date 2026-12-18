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

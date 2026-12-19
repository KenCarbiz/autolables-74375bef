"""Shared paths and digests for the INFINITI MarketPASS artwork and evidence lane (issue #239)."""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
MEDIA = HERE.parent
REPO = MEDIA.parents[1]
OUT = MEDIA / "out" / "infiniti-artwork"
EVIDENCE = MEDIA / "evidence" / "infiniti-2027"
for p in (MEDIA, MEDIA / "photographic"):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

ISSUE = 239
NEVER = ("verified", "certified", "approved", "accepted", "production_eligible", "deliverable", "activated")


def canonical(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def digest(v):
    return hashlib.sha256(canonical(v).encode("ascii")).hexdigest()


def sha_file(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def rel(p):
    return str(Path(p).resolve().relative_to(REPO))


def load(p):
    return json.loads(Path(p).read_text())


def dump(v):
    return json.dumps(v, indent=1, sort_keys=True, ensure_ascii=True) + "\n"


def write(p, v):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(dump(v) if not isinstance(v, str) else v)
    return p


def claims(v, path=""):
    """Every place a document claims a forbidden standing (a truthy verified/certified/approved/... flag)."""
    out = []
    if isinstance(v, dict):
        for k, x in v.items():
            if k in NEVER and x not in (False, None, 0, [], "", "no"):
                out.append(f"{path}.{k}")
            out += claims(x, f"{path}.{k}")
    elif isinstance(v, list):
        for i, x in enumerate(v):
            out += claims(x, f"{path}[{i}]")
    return out

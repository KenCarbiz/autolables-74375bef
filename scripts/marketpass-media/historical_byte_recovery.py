"""Recover historical artwork bytes from pinned git commits into a scratch directory outside this repository.

Reads blobs straight from the object store of local clones (git cat-file at an exact commit), so the working tree and
branch of a clone never matter. A file is accepted only when the SHA-256 of its bytes is one of the 716 pinned
historical digests (historical_set.load_full_historical); it is then written to <dest>/<sha256> and its location is
recorded. Nothing else is accepted, nothing is renamed to fit, and a digest with no matching bytes stays missing. The
evidence file lists where each digest's bytes were read and which digests are still missing; it never contains bytes.
Recovered bytes are secondary measurement-only evidence and never a generation input, master, background or coverage.

    python3 historical_byte_recovery.py --dest /tmp/hist/recovered \
      --source carbizken/autofilm-starter-4d8f66db=/tmp/hist/src@801c8097...:public/customer-room/heroes/ \
      --source KenCarbiz/marketpass-artwork=/tmp/hist/art@48be5ade...:originals/ \
      --source KenCarbiz/marketpass-artwork=/tmp/hist/art@587fc9b9...:originals/
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE / "photographic"))
from historical_set import HISTORICAL_SET_SHA, load_full_historical  # noqa: E402

SCHEMA = "mp-historical-byte-recovery-v1"
OUT = HERE / "historical-byte-recovery-v1.json"
SOURCE = re.compile(r"^(?P<repo>[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)=(?P<dir>[^@]+)@(?P<commit>[0-9a-f]{40}):(?P<prefix>[^\s]*)$")
IMAGE = re.compile(r"\.(webp|png|jpe?g)$", re.I)


def parse_source(text):
    m = SOURCE.match(text)
    if not m:
        raise ValueError("source must be owner/repo=<clone dir>@<40-hex commit>:<path prefix>: " + text)
    return m.groupdict()


def _git(d, *args, binary=False):
    r = subprocess.run(["git", "-C", d, *args], capture_output=True, check=True)
    return r.stdout if binary else r.stdout.decode()


def outside_repo(dest):
    d = Path(dest).resolve()
    return d != REPO and REPO not in d.parents


def recover(sources, dest, historical=None, read_tree=None, read_blob=None):
    """Accept bytes only by digest. read_tree(src) -> [(path, blob)] and read_blob(src, blob) -> bytes default to git."""
    if not outside_repo(dest):
        raise ValueError("recovered bytes are never written inside the repository")
    historical = load_full_historical() if historical is None else frozenset(historical)
    use_git = read_tree is None
    read_tree = read_tree or (lambda s: [(ln.split("\t", 1)[1], ln.split()[2]) for ln in _git(s["dir"], "ls-tree", "-r", s["commit"], "--", s["prefix"] or ".").splitlines()
                                         if ln.split()[1] == "blob"])
    read_blob = read_blob or (lambda s, b: _git(s["dir"], "cat-file", "blob", b, binary=True))
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    found, ignored = {}, 0
    for s in sources:
        if use_git and _git(s["dir"], "cat-file", "-t", s["commit"]).strip() != "commit":
            raise ValueError("commit not present in " + s["dir"])
        for path, blob in read_tree(s):
            if not IMAGE.search(path):
                continue
            data = read_blob(s, blob)
            d = hashlib.sha256(data).hexdigest()
            if d not in historical:
                ignored += 1
                continue
            loc = {"repository": s["repo"], "commit": s["commit"], "path": path, "git_blob": blob}
            if d not in found:
                (dest / d).write_bytes(data)
                if hashlib.sha256((dest / d).read_bytes()).hexdigest() != d:
                    raise ValueError("readback of " + d[:16] + " does not match its digest")
                found[d] = []
            found[d].append(loc)
    missing = sorted(historical - set(found))
    return {"schema": SCHEMA, "historical_set_sha256": HISTORICAL_SET_SHA, "rule": "a file is accepted only when the SHA-256 of its bytes is a pinned historical digest; "
            "a digest without such bytes stays missing and is never fingerprinted",
            "sources": [{k: s[k] for k in ("repo", "commit", "prefix")} for s in sources],
            "summary": {"pinned": len(historical), "recovered": len(found), "missing": len(missing), "non_historical_images_ignored": ignored},
            "recovered": {d: sorted(v, key=lambda x: (x["repository"], x["commit"], x["path"])) for d, v in sorted(found.items())},
            "missing": missing,
            "bytes_committed": False,
            "use": "secondary measurement-only evidence; never an input, master, background, derivative source or coverage"}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--source", action="append", required=True, type=parse_source)
    ap.add_argument("--dest", required=True)
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args(argv)
    ev = recover(a.source, a.dest)
    Path(a.out).write_text(json.dumps(ev, indent=1, sort_keys=True) + "\n")
    print(json.dumps(ev["summary"]))
    return 0 if not ev["missing"] else 4


if __name__ == "__main__":
    sys.exit(main())

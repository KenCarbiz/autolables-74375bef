"""Offline candidate intake and rooftop review shortlist. Never authorizes delivery.

Trusted checkout only; no network, upload, resize, registration or approval.
The plan is a reservation, not proof that bytes exist. Reports are separate.
"""
import argparse
import hashlib
import io
import json
import os
import stat
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageFile
import warnings

BATCH = "regional-foundations-01"
PREFIX = "artwork-candidates/backgrounds/" + BATCH + "/"
MAX_BYTES = 50 * 1024 * 1024
TARGET = (1920, 1080)
SLOTS = (
    ("infiniti", "northeast", "spring"),
    ("infiniti", "florida", "warm"),
    ("infiniti", "northern", "winter"),
    ("nissan", "suburban", "neutral"),
    ("nissan", "florida", "warm"),
    ("nissan", "northern", "winter"),
    ("hyundai", "suburban", "neutral"),
    ("hyundai", "sun-belt", "warm"),
    ("volkswagen", "suburban", "neutral"),
    ("volkswagen", "northern", "winter"),
)
OEM = frozenset(x[0] for x in SLOTS)
CLIMATE = frozenset(("northeast", "northern", "florida", "sun-belt", "unknown"))
SEASONS = frozenset(("winter", "spring", "summer", "fall"))
GATES = frozenset(("appearance", "geometry", "rights", "climate", "digest readback"))


def slot(oem, region, season):
    return (f"{oem}-{region}-{season}-01", f"{PREFIX}{oem}/{region}-{season}-01.png")


def validate_plan(plan):
    if not isinstance(plan, dict) or plan.get("schema") != "mp-background-candidate-plan-v1" or plan.get("batch") != BATCH:
        raise ValueError("wrong plan identity")
    if plan.get("approved") is not False or plan.get("production_eligible") is not False:
        raise ValueError("plan cannot grant approval")
    req = plan.get("requirements")
    if not isinstance(req, dict) or req.get("composition") != "wide-16x9" or (req.get("target_width"), req.get("target_height")) != TARGET:
        raise ValueError("wrong native geometry")
    for key in ("native_aspect_ratio_required", "original_bytes_preserved"):
        if req.get(key) is not True:
            raise ValueError("preservation gate missing")
    for key in ("crop", "upscale", "embedded_oem_marks", "embedded_dealer_names", "foreground_vehicle"):
        if req.get(key) is not False:
            raise ValueError("unsafe plan")
    if not isinstance(req.get("approval_required"), list) or sorted(req["approval_required"]) != sorted(GATES):
        raise ValueError("review gates missing")
    rows = plan.get("records")
    if not isinstance(rows, list) or len(rows) != len(SLOTS):
        raise ValueError("incorrect slot count")
    expected = {slot(*s)[0]: (*s, slot(*s)[1]) for s in SLOTS}
    seen = set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("invalid record")
        ident = row.get("id")
        if not isinstance(ident, str) or ident not in expected or ident in seen:
            raise ValueError("unknown or duplicate slot")
        if (row.get("oem"), row.get("region"), row.get("season"), row.get("planned_path")) != expected[ident]:
            raise ValueError("slot identity or path mismatch")
        if row.get("status") != "awaiting_original_bytes" or row.get("approved") is not False or row.get("production_eligible") is not False:
            raise ValueError("plan cannot certify artwork")
        for key in ("sha256", "byte_count", "width", "height"):
            if key not in row or row[key] is not None:
                raise ValueError("reserved slot cannot claim evidence")
        seen.add(ident)
    return sorted(rows, key=lambda x: x["id"])


def review_shortlist(plan, oem, climate, season, snow_allowed):
    """Select PLANNED review slots only, never a served URL or approved asset.

    Climate and local season must come from validated rooftop configuration.
    No country-wide calendar defaults; no guessing climate from state names.
    A warm-climate rooftop never gets a winter candidate even in December.
    Unknown climate gets no regional candidate. Neutral slots still need review.
    """
    rows = validate_plan(plan)
    if oem not in OEM or climate not in CLIMATE or season not in SEASONS or type(snow_allowed) is not bool:
        raise ValueError("invalid explicit rooftop policy")
    regions = []
    if climate in ("florida", "sun-belt"):
        if snow_allowed:
            raise ValueError("warm climate cannot allow snow default")
        regions = [(climate, "warm")]
    elif climate in ("northern", "northeast"):
        if season == "winter" and snow_allowed:
            regions = [("northern", "winter")]
        elif season == "spring" and climate == "northeast":
            regions = [("northeast", "spring")]
    matches = []
    for region, label in regions + [("suburban", "neutral")]:
        matches.extend(r["id"] for r in rows if (r["oem"], r["region"], r["season"]) == (oem, region, label))
    return {"review_slot_ids": matches, "delivery_authorized": False,
            "fallback": "original-dealer-photography", "production_eligible": False}


def read_candidate(root, relative_path):
    # Exact plan paths only, reject links and nonregular files. This is not a
    # hostile concurrent-filesystem sandbox; operate on an isolated checkout.
    path = root
    parts = relative_path.split("/")
    for i, part in enumerate(parts):
        path = path / part
        try:
            info = path.lstat()
        except FileNotFoundError:
            return None
        if stat.S_ISLNK(info.st_mode):
            raise ValueError("symlink")
        if i < len(parts) - 1:
            if not stat.S_ISDIR(info.st_mode):
                raise ValueError("invalid parent")
        elif not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_BYTES:
            raise ValueError("file type or size")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    fd = os.open(path, flags)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_BYTES:
            raise ValueError("file type or size changed")
        raw = stream.read(MAX_BYTES + 1)
        if len(raw) != info.st_size:
            raise ValueError("file size changed")
    return raw


def inspect_candidate(raw):
    facts = {"sha256": hashlib.sha256(raw).hexdigest(), "byte_count": len(raw)}
    if ImageFile.LOAD_TRUNCATED_IMAGES:
        raise ValueError("unsafe decoder setting")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw)) as im:
                facts.update(width=im.width, height=im.height, format=im.format, mode=im.mode)
                if im.format != "PNG":
                    return "format-hold", facts
                if im.size != TARGET:
                    return "geometry-hold", facts
                if getattr(im, "n_frames", None) != 1:
                    return "animation-hold", facts
                im.verify()
            with Image.open(io.BytesIO(raw)) as im:
                im.load()
                if im.getexif().get(274, 1) != 1:
                    return "orientation-hold", facts
                if im.mode != "RGB":
                    return "color-mode-hold", facts
                facts["metadata_present"] = bool(im.info)
                if facts["metadata_present"]:
                    return "metadata-review", facts
        return "byte-inspected-review-required", facts
    except (OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        return "decode-hold", facts


def audit_checkout(root, plan):
    rows = validate_plan(plan)
    root = Path(root)
    if not root.is_dir() or root.is_symlink():
        raise ValueError("invalid trusted checkout root")
    result, digests = [], defaultdict(list)
    for row in rows:
        entry = {"id": row["id"], "path": row["planned_path"], "approved": False,
                 "production_eligible": False, "remote_bytes_verified": False}
        try:
            raw = read_candidate(root, row["planned_path"])
            status, facts = ("awaiting-original-bytes", {}) if raw is None else inspect_candidate(raw)
        except (OSError, ValueError):
            status, facts = "read-hold", {}
        entry.update(status=status, **facts)
        if "sha256" in facts:
            digests[facts["sha256"]].append(entry["id"])
        result.append(entry)
    duplicates = [{"sha256": digest, "ids": ids} for digest, ids in sorted(digests.items()) if len(ids) > 1]
    duplicate_ids = {ident for group in duplicates for ident in group["ids"]}
    for entry in result:
        if entry["id"] in duplicate_ids:
            entry["pre_duplicate_status"] = entry["status"]
            entry["status"] = "duplicate-hold"
    return {"schema": "mp-regional-candidate-audit-v1", "batch": BATCH,
            "counts": dict(Counter(e["status"] for e in result)), "records": result,
            "duplicate_groups": duplicates, "production_eligible": 0, "approved": 0,
            "appearance_verified": False, "rights_verified": False,
            "remote_bytes_verified": False, "source_modified": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        with args.plan.open("rb") as f:
            raw = f.read(65537)
        if len(raw) > 65536:
            raise ValueError("plan size")
        report = audit_checkout(args.root, json.loads(raw))
        # Never overwrite an original or previous report.
        with args.output.open("x", encoding="utf-8") as f:
            json.dump(report, f, indent=2, sort_keys=True)
            f.write("\n")
        print(json.dumps(report["counts"], sort_keys=True))
        # A fully inspected inventory remains pending approval; incomplete
        # inventory is a hold. Metadata requires separate review.
        return 0 if set(report["counts"]) == {"byte-inspected-review-required"} else 2
    except (OSError, ValueError, TypeError) as exc:
        print("Intake refused: " + type(exc).__name__)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

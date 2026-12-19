"""Checks for the INFINITI QX60 evidence package, the V5 methodology proposal, the logo receipt and the output methodology.

Nothing here changes the V5 gate, reads a private file, calls a provider or writes an output. The checks keep four
rules from drifting: (1) no platform twin (the Pathfinder, another model or another model year) may satisfy OEM
evidence, (2) a value computed from a printed designation is a derivation and is never recorded as printed, (3) the
evidence files carry no private bytes (the sticker PDF, the logo files) and no private path is read, and (4) every
proposal states that it implements nothing. Standard library only.
"""
import hashlib
import json
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
MEDIA = HERE.parent
PACKAGE = HERE / "qx60-346379-evidence-package-v1.json"
PROPOSAL = HERE / "v5-methodology-proposal-v1.json"
TEMPLATE = HERE / "physical-measurement-template-v1.json"
LOGO = HERE / "official-logo-receipt-v1.json"
OUTPUT = HERE / "production-output-methodology-v1.json"
NATIVE_ALTERNATIVES = MEDIA / "out" / "infiniti-artwork" / "native-output-alternatives-v1.json"

TARGET = {"oem": "INFINITI", "model": "QX60", "model_year": 2027}
TWIN_WORDS = ("pathfinder", "platform twin", "platform-twin", "twin", "proxy")
PRINTED_FIELDS = ("wheelbase_m", "length_m", "width_m", "height_m", "track_m")
V5_FIELDS = PRINTED_FIELDS + ("front_overhang_m", "tyre_radius_m")
SECTIONS = ("identity", "stock_and_rooftop", "codes", "dimensions")
SHA = re.compile(r"[0-9a-f]{64}")
VIN = re.compile(r"[A-HJ-NPR-Z0-9]{17}")
BYTES_SUFFIXES = (".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".zip")
PRIVATE_DIGESTS = {
    "1bbcf39785c975bb0b73e6687bc4d63736e2e044f1231eb0e4bf621638a1cf27": "window-sticker PDF",
    "9f4b7fb09cbe0a6dc7e94741a665f2dea93283ee7d109315595b095169a1f901": "primary black logo PNG",
    "58dd3757238a0cf0dde5f5828189135d833334699d58d7d6789ed2a204c78954": "horizontal white logo JPG",
    "a93b77cc1308e6a73f63ffb4e0c8d34f0baae99e1de332da4224473e303a8cee": "colour palette PNG",
}


def vin_check_digit_ok(vin):
    if not isinstance(vin, str) or not VIN.fullmatch(vin):
        return False
    t = {**{str(i): i for i in range(10)}, **dict(zip("ABCDEFGH", range(1, 9))), **dict(zip("JKLMN", range(1, 6))), "P": 7, "R": 9,
         **dict(zip("STUVWXYZ", range(2, 10)))}
    w = (8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2)
    r = sum(t[c] * x for c, x in zip(vin, w)) % 11
    return vin[8] == ("X" if r == 10 else str(r))


def nominal_radius_m(designation):
    """Nominal unloaded radius from a metric designation such as 255/50R20: a derivation, never a printed value."""
    m = re.fullmatch(r"(?:P)?(\d{3})/(\d{2})[A-Z]*R?(\d{2})", designation.replace("HR", "R"))
    if not m:
        raise ValueError("designation")
    w, a, rim = map(int, m.groups())
    return round((w * a / 100 + rim * 25.4 / 2) / 1000, 5)


def source_violations(field, rec, target=TARGET):
    """Why a field record cannot count as OEM evidence for the target vehicle. An empty list means it can."""
    out = []
    cls = rec.get("evidence_class")
    if cls not in ("printed", "derived", "measured"):
        out.append(f"{field}: evidence_class must be printed, derived or measured")
        return out
    subject = rec.get("subject") or {}
    text = json.dumps(rec).lower()
    if any(w in text for w in TWIN_WORDS):
        out.append(f"{field}: a platform-twin or proxy source cannot satisfy OEM evidence")
    for k, v in (("model", target["model"]), ("model_year", target["model_year"])):
        if subject.get(k) != v:
            out.append(f"{field}: the source subject {k} is {subject.get(k)!r}, not {v!r}")
    if cls == "printed":
        for k in ("document_id", "page", "location", "printed_text", "unit", "measurement_definition", "read_method"):
            if rec.get(k) in (None, ""):
                out.append(f"{field}: a printed value needs {k}")
        if rec.get("derived_from") or rec.get("formula"):
            out.append(f"{field}: a printed value cannot carry a derivation")
    if cls == "derived":
        for k in ("formula", "derived_from", "standard"):
            if rec.get(k) in (None, ""):
                out.append(f"{field}: a derived value needs {k}")
        if rec.get("counts_as_oem_printed"):
            out.append(f"{field}: a derived value is never OEM printed evidence")
    if cls == "measured":
        for k in ("vin", "protocol", "uncertainty_mm", "repeats", "reviewer_id"):
            if rec.get(k) in (None, ""):
                out.append(f"{field}: a measured value needs {k}")
        if isinstance(rec.get("repeats"), list) and len(rec["repeats"]) < 3:
            out.append(f"{field}: a measured value needs at least three repeats")
        if rec.get("counts_as_oem_printed"):
            out.append(f"{field}: a measurement is never OEM printed evidence")
    return out


def tree_has_bytes(root=HERE):
    return [str(p.relative_to(root)) for p in Path(root).rglob("*") if p.is_file() and p.suffix.lower() in BYTES_SUFFIXES]


def check_package(pkg):
    p = []
    if set(pkg.get("sections", {})) != set(SECTIONS):
        p.append("the package must have exactly the sections " + ", ".join(SECTIONS))
    s = pkg.get("sections", {})
    ident = s.get("identity", {})
    if not vin_check_digit_ok(ident.get("vin")):
        p.append("identity.vin is not a valid VIN (check digit)")
    if not SHA.fullmatch(str(ident.get("document_sha256", ""))):
        p.append("identity.document_sha256 must be a SHA-256")
    if ident.get("document_bytes_committed") is not False:
        p.append("identity must state the document bytes are not committed")
    if not ident.get("read_method"):
        p.append("identity.read_method is required")
    st = s.get("stock_and_rooftop", {})
    if st.get("exact_stock_confirmed") is not False and not st.get("owner_confirmation"):
        p.append("exact_stock_confirmed may be true only with an owner_confirmation record")
    if st.get("listing_evidence_class") != "third-party":
        p.append("the listing must be classed third-party")
    codes = s.get("codes", {})
    for k in ("model_line", "paint", "interior", "options", "wheels", "appearance_items"):
        if k not in codes:
            p.append(f"codes.{k} is required")
    for k, v in codes.items():
        for item in (v if isinstance(v, list) else [v]):
            if k == "pricing_arithmetic":
                continue
            if isinstance(item, dict) and "read_method" not in item:
                p.append(f"codes.{k} entry has no read_method")
            if isinstance(item, dict) and "page_location" not in item:
                p.append(f"codes.{k} entry has no page_location")
    d = s.get("dimensions", {})
    for f in PRINTED_FIELDS:
        v = d.get("brochure_printed", {}).get(f)
        if not v or v.get("evidence_class") != "printed":
            p.append(f"dimensions.brochure_printed.{f} must be a printed record")
        else:
            p += source_violations(f, v)
    gaps = {g["id"]: g for g in d.get("v5_gaps", [])}
    for need in ("front_overhang_m", "tyre_radius_m", "tracked_document", "registered_reviewer"):
        if need not in gaps:
            p.append(f"dimensions.v5_gaps must name {need}")
    for g in gaps.values():
        if not g.get("closes_with"):
            p.append(f"gap {g['id']} has no closing path")
    if d.get("tyre_radius_m", {}).get("evidence_class") not in (None, "derived") and "tyre_radius_m" in d:
        p.append("a tyre radius computed from a designation is a derivation")
    if d.get("can_satisfy_v5") is not False:
        p.append("can_satisfy_v5 must be false")
    return p


def check_proposal(prop):
    p = []
    if prop.get("changes_v5_gate") is not False or prop.get("implemented") is not False:
        p.append("the proposal must state it changes no gate and implements nothing")
    rules = " ".join(prop.get("platform_twin_rule", [])).lower()
    if "pathfinder" not in rules or "cannot satisfy" not in rules:
        p.append("the platform-twin rule must name the Pathfinder and say a twin cannot satisfy OEM evidence")
    fd = prop.get("field_definitions", {})
    for f in V5_FIELDS:
        r = fd.get(f)
        if not r:
            p.append(f"field_definitions.{f} is missing")
            continue
        for k in ("measurement_definition", "unit", "document_requirement", "evidence_class_allowed"):
            if not r.get(k):
                p.append(f"field_definitions.{f}.{k} is missing")
    tr = fd.get("tyre_radius_m", {})
    if "derived" not in tr.get("evidence_class_allowed", []) or "printed" in tr.get("evidence_class_allowed", []):
        p.append("tyre_radius_m may be derived or measured, never printed")
    if "derivation" not in json.dumps(prop.get("tyre_designation_policy", {})).lower():
        p.append("the tyre policy must say plainly that the computed radius is a derivation")
    if not prop.get("measured_same_vin_path", {}).get("uncertainty_budget_required"):
        p.append("the measured path needs an uncertainty budget requirement")
    return p


def check_logo(rec, root=HERE):
    p = []
    if rec.get("metadata_only") is not True or rec.get("bytes_committed") is not False:
        p.append("the receipt must be metadata only with no bytes committed")
    shas = {f["sha256"] for f in rec.get("files", [])}
    if shas != set(k for k in PRIVATE_DIGESTS if "logo" in PRIVATE_DIGESTS[k] or "palette" in PRIVATE_DIGESTS[k]):
        p.append("the receipt must list exactly the three owner-supplied digests")
    if tree_has_bytes(root):
        p.append("binary or image files are present in the evidence directory: " + ", ".join(tree_has_bytes(root)))
    if "owner decision" not in json.dumps(rec.get("white_variant", {})).lower():
        p.append("the white-variant recolouring must be flagged as an owner decision")
    if rec.get("placement", {}).get("implemented") is not False:
        p.append("placement must be recorded as not implemented")
    return p


def check_output(rec, alternatives=None):
    p = []
    alt = json.loads(NATIVE_ALTERNATIVES.read_text()) if alternatives is None else alternatives
    ids = {a["id"] for a in alt["alternatives"]}
    for e in rec.get("extends", []):
        if e not in ids:
            p.append(f"extends {e}, which is not in native-output-alternatives-v1.json")
    if rec.get("destination") != [1920, 1080]:
        p.append("destination must stay 1920x1080")
    if rec.get("implemented") is not False or rec.get("spend_cents") != 0 or rec.get("provider_requests") != 0:
        p.append("the methodology must state nothing is implemented, no spend and no provider request")
    if rec.get("option_b_resample_075", {}).get("status") != "held":
        p.append("Option B 0.75 resample must stay held")
    crit = set(rec.get("criteria", []))
    if crit != {"visual_quality", "geometry_fidelity", "licensing_and_rights", "cost", "provenance_and_lineage", "performance", "rollback"}:
        p.append("the seven criteria are required")
    for o in rec.get("options", []):
        if set(o.get("evaluation", {})) != crit:
            p.append(f"option {o.get('id')} must evaluate every criterion")
    for pr in rec.get("provider_survey", []):
        if not pr.get("source_url", "").startswith("https://") or not pr.get("page_copy_retrieved_at"):
            p.append(f"provider {pr.get('provider')} needs a dated https source")
        if pr.get("exact_1920x1080_documented") is True and not pr.get("evidence"):
            p.append(f"provider {pr.get('provider')} claims 1920x1080 without evidence")
    if not rec.get("recommendation", {}).get("choice"):
        p.append("a recommendation is required")
    return p


def verify_private_copy(path, sha256):
    """Hash a privately held original; used only where the owner has mounted it. Returns True on an exact match."""
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest() == sha256


def check_template(t):
    p = []
    if t.get("vin") != "5N1AL1HZ6VC346379":
        p.append("vin")
    for k, m in t.get("measurements", {}).items():
        if len(m.get("repeats", [])) != 3 or any(r.get("value_mm") is not None for r in m["repeats"]):
            p.append(f"{k}: a blank template has exactly three empty repeats")
        if m.get("uncertainty_mm") is not None:
            p.append(f"{k}: the template carries no invented uncertainty")
    if set(t.get("measurements", {})) != {"front_overhang", "rear_overhang", "wheelbase", "front_track", "rear_track", "tyre_rolling_radius_front", "tyre_rolling_radius_rear"}:
        p.append("measurement set")
    return p


def check_all():
    out = {"package": check_package(json.loads(PACKAGE.read_text())), "proposal": check_proposal(json.loads(PROPOSAL.read_text())),
           "logo": check_logo(json.loads(LOGO.read_text())), "output": check_output(json.loads(OUTPUT.read_text())),
           "template": check_template(json.loads(TEMPLATE.read_text()))}
    return out


if __name__ == "__main__":
    import sys
    r = check_all()
    print(json.dumps(r, indent=1))
    sys.exit(1 if any(r.values()) else 0)

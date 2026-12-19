"""Checks for the INFINITI QX60 evidence package, the V5 methodology proposal, the logo receipt and the output methodology.

Nothing here changes the V5 gate, reads a private file, calls a provider or writes an output. The checks keep four
rules from drifting: (1) no platform twin (the Pathfinder, another model or another model year) may satisfy OEM
evidence, (2) a value computed from a printed designation is a derivation and is never recorded as printed, (3) the
evidence files carry no private bytes (the sticker PDF, the logo files) and no private path is read, and (4) every
proposal states that it implements nothing. Standard library only.
"""
import hashlib
import json
import math
import re
import unicodedata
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
PACKAGE_VIN = "5N1AL1HZ6VC346379"
# A source may count as printed OEM evidence only if it cites one of these pinned documents and the document actually prints the field.
PINNED_DOCUMENTS = {
    "qx60-2027-oem-brochure": {"sha256": "d75bd105ac65f39b8e76b0da43891faf93119ba9891883b328fefd550de528fa",
                               "prints": {"wheelbase_m", "length_m", "width_m", "height_m", "track_m"}},
    "qx60-346379-window-sticker": {"sha256": "1bbcf39785c975bb0b73e6687bc4d63736e2e044f1231eb0e4bf621638a1cf27", "prints": set()},
}
ALLOWED_CLASSES = {"wheelbase_m": {"printed", "measured"}, "length_m": {"printed", "measured"}, "width_m": {"printed", "measured"},
                   "height_m": {"printed", "measured"}, "track_m": {"printed", "measured"},
                   "front_overhang_m": {"printed", "measured"}, "tyre_radius_m": {"derived", "measured", "printed"}}
DERIVATION_KEY = re.compile(r"(?i)deriv|comput|formula|calculat|estimat|nominal")
DERIVATION_VALUE = re.compile(r"(?i)deriv|comput|formula|calculat|estimat")
# Latin look-alikes from Cyrillic and Greek, applied after NFKC and casefold.
CONFUSABLES = {c: l for c, l in zip(
    "\u0430\u0435\u043e\u0440\u0441\u0445\u0443\u0456\u0455\u0458\u04bb\u043a\u043d\u043c\u0442\u0432\u0501\u0261"
    "\u03b1\u03b5\u03bf\u03c1\u03c5\u03c7\u03b9\u03ba\u03bd\u03c4\u03b7\u03bc\u03c3\u03c9\u03b2",
    "aeopcxyisjhkhmtbdg" "aeopuxikvtnmcwb")}
assert len(CONFUSABLES) == 33, len(CONFUSABLES)
# Letters only on each side: a hyphen, underscore or digit does not shield a word ("nissan-pathfinder", "Pathfinder2022").
# Two explicit benign compounds are removed first.
TWIN_EXCEPTIONS = ("proxy-free", "twin-turbo")
TWIN_PATTERNS = [re.compile(p) for p in (r"(?<![a-z])pathfinder(?![a-z])", r"platform[\s_-]*twin", r"(?<![a-z])twins?(?![a-z])",
                                         r"(?<![a-z])prox(?:y|ies)(?![a-z])", r"(?<![a-z])rogue(?![a-z])", r"(?<![a-z0-9])r53(?![a-z0-9])",
                                         r"sister[\s_-]*vehicles?")]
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


def _norm(text):
    t = unicodedata.normalize("NFKC", str(text))
    t = "".join(c for c in t if not unicodedata.category(c).startswith("C")).casefold()
    return "".join(CONFUSABLES.get(c, c) for c in t)


def _strings(o):
    """Every key and string value, raw (not json-escaped)."""
    if isinstance(o, dict):
        for k, v in o.items():
            yield str(k)
            yield from _strings(v)
    elif isinstance(o, (list, tuple)):
        for v in o:
            yield from _strings(v)
    elif isinstance(o, str):
        yield o


def twin_hits(rec):
    hits = set()
    for t in _strings(rec):
        n = _norm(t)
        for e in TWIN_EXCEPTIONS:
            n = n.replace(e, " ")
        hits.update(p.pattern for p in TWIN_PATTERNS if p.search(n))
    return sorted(hits)


def _keys(o):
    if isinstance(o, dict):
        for k, v in o.items():
            yield str(k)
            yield from _keys(v)
    elif isinstance(o, list):
        for v in o:
            yield from _keys(v)


def _num(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def source_violations(field, rec, target=TARGET):
    """Why a field record cannot count as OEM evidence for the target vehicle. An empty list means it can."""
    out = []
    cls = rec.get("evidence_class")
    if cls not in ("printed", "derived", "measured"):
        return [f"{field}: evidence_class must be printed, derived or measured"]
    if field not in ALLOWED_CLASSES:
        out.append(f"{field}: not a V5 field")
    elif cls not in ALLOWED_CLASSES[field]:
        out.append(f"{field}: evidence_class {cls} is not allowed for this field")
    subject = rec.get("subject") or {}
    if twin_hits(rec):
        out.append(f"{field}: a platform-twin or proxy source cannot satisfy OEM evidence")
    if subject.get("oem") != target["oem"]:
        out.append(f"{field}: the source subject oem is {subject.get('oem')!r}, not {target['oem']!r}")
    if subject.get("model") != target["model"]:
        out.append(f"{field}: the source subject model is {subject.get('model')!r}, not {target['model']!r}")
    my = subject.get("model_year")
    if not (isinstance(my, int) and not isinstance(my, bool)) or my != target["model_year"]:
        out.append(f"{field}: the source subject model_year must be the integer {target['model_year']}")
    if cls == "printed":
        for k in ("document_id", "page", "location", "printed_text", "unit", "measurement_definition", "read_method"):
            if rec.get(k) in (None, ""):
                out.append(f"{field}: a printed value needs {k}")
        pin = PINNED_DOCUMENTS.get(rec.get("document_id"))
        if pin is None:
            out.append(f"{field}: a printed value must cite a pinned document, not {rec.get('document_id')!r}")
        else:
            if field not in pin["prints"]:
                out.append(f"{field}: the pinned document {rec.get('document_id')} does not print this field")
            if rec.get("document_sha256") != pin["sha256"]:
                out.append(f"{field}: document_sha256 is required and must match the pin")
        bad = sorted({k for k in _keys(rec) if DERIVATION_KEY.search(k)})
        if bad:
            out.append(f"{field}: a printed value cannot carry derivation-like keys: " + ", ".join(bad))
        words = sorted({t for t in _strings(rec) if DERIVATION_VALUE.search(_norm(t))})
        if words:
            out.append(f"{field}: a printed value cannot describe a derivation in its text: " + "; ".join(words))
    if cls == "derived":
        for k in ("formula", "derived_from", "standard"):
            if rec.get(k) in (None, ""):
                out.append(f"{field}: a derived value needs {k}")
        if rec.get("counts_as_oem_printed"):
            out.append(f"{field}: a derived value is never OEM printed evidence")
    if cls == "measured":
        if rec.get("vin") != PACKAGE_VIN:
            out.append(f"{field}: a measured value must carry the package VIN {PACKAGE_VIN}")
        if not (isinstance(rec.get("protocol"), str) and rec["protocol"].strip()):
            out.append(f"{field}: a measured value needs a protocol")
        u = rec.get("uncertainty_mm")
        if not _num(u) or u <= 0:
            out.append(f"{field}: uncertainty_mm must be a finite number greater than zero")
        r = rec.get("repeats")
        if not (isinstance(r, list) and len(r) >= 3 and all(_num(x) for x in r)):
            out.append(f"{field}: repeats must be a list of at least three finite numbers")
        if not (isinstance(rec.get("reviewer_id"), str) and _norm(rec["reviewer_id"]).strip()):
            out.append(f"{field}: reviewer_id must be a non-empty string")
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
    if "tyre_radius_m" in d:
        if d["tyre_radius_m"].get("evidence_class") != "derived":
            p.append("a tyre radius computed from a designation is a derivation")
        p += source_violations("tyre_radius_m", d["tyre_radius_m"])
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
    if rec.get("white_variant", {}).get("decision_status") != "open-owner-decision":
        p.append("the white-variant recolouring must carry decision_status open-owner-decision")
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
        if not str(pr.get("source_url", "")).startswith("https://"):
            p.append(f"provider {pr.get('provider')} needs an https source")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(pr.get("accessed_on", ""))):
            p.append(f"provider {pr.get('provider')} needs an accessed_on date")
        pc = pr.get("page_copy_retrieved_at")
        if pc is None:
            if not pr.get("page_date_note"):
                p.append(f"provider {pr.get('provider')} has no page copy date and no page_date_note")
        elif not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z", str(pc)) or str(pc).endswith("T00:00Z"):
            p.append(f"provider {pr.get('provider')} page_copy_retrieved_at must be an real ISO timestamp (not a midnight placeholder) or null, not {pc!r}")
        if pr.get("exact_1920x1080_pixels_documented") is True and not pr.get("evidence"):
            p.append(f"provider {pr.get('provider')} claims 1920x1080 without evidence")
        if pr.get("ratio_value_1920x1080_listed") is True and pr.get("exact_1920x1080_pixels_documented") is not True and not pr.get("verification_needed"):
            p.append(f"provider {pr.get('provider')} lists a 1920x1080 ratio value but states no verification step")
    flagged = [pr for pr in rec.get("provider_survey", []) if pr.get("ratio_value_1920x1080_listed") is True or pr.get("documented_output_resolution_1920x1080") is True]
    if not any(str(pr.get("provider", "")).startswith("Runway") for pr in flagged):
        p.append("Runway's documented 1920:1080 output resolution must be recorded")
    for pr in flagged:
        if pr.get("survey_status") != "documented-as-output-resolution-unverified":
            p.append(f"provider {pr.get('provider')} documents 1920:1080 and cannot be rendered as a plain No")
        if pr.get("delivered_pixel_size_verified") is not False:
            p.append(f"provider {pr.get('provider')} must state the delivered pixel size is unverified")
        if not str(pr.get("ratio_docstring_quote", "")).strip() or not pr.get("ratio_docstring_source"):
            p.append(f"provider {pr.get('provider')} must quote the documentation it relies on")
    if rec.get("survey_headline_flags", {}).get("runway_is_not_a_plain_no") is not True:
        p.append("the survey headline must flag that Runway is not a plain No")
    sr = str(rec.get("survey_result", ""))
    if "Runway" not in sr or "unverified" not in sr or "none of the other ten" not in sr:
        p.append("the survey result must name Runway as documented and unverified and say none of the other ten document exact 1920x1080")
    for o in rec.get("options", []):
        if o.get("id", "").startswith("O1-") and "none accepts" in json.dumps(o):
            p.append("O1 must not say none accepts 1920x1080")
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


# Paths (list indices written [*]) whose leaves are fixed definitions, not data. Every other leaf must be null, false or an empty list.
FIXED_LEAVES = [re.compile(x) for x in (
    r"schema", r"standing", r"vin", r"stock_number", r"location", r"conditions\.floor", r"conditions\.steering", r"datums\.[A-Za-z0-9_]+",
    r"instruments\[\*\]\.role", r"measurements\.[a-z_]+\.(definition|unit)", r"measurements\.[a-z_]+\.repeats\[\*\]\.run",
    r"squareness_check\.note_fixed", r"uncertainty_budget\.(components\[\*\]|method|t_factor_note)", r"private_photographs_to_keep\[\*\]", r"protocol_notes\[\*\]")]
MEASUREMENT_KEYS = {"front_overhang", "rear_overhang", "wheelbase_left", "wheelbase_right", "front_track", "rear_track",
                    "tyre_rolling_radius_front", "tyre_rolling_radius_rear"}


def _leaves(o, path="", ipath=""):
    """Yield (collapsed path, indexed path, value); list indices read [*] in the first and [n] in the second."""
    if isinstance(o, dict):
        for k, v in o.items():
            yield from _leaves(v, f"{path}.{k}" if path else k, f"{ipath}.{k}" if ipath else k)
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from _leaves(v, path + "[*]", f"{ipath}[{i}]")
    else:
        yield path, ipath, o


def fixed_digest(t):
    """Digest of every fixed-definition leaf with its exact indexed path and JSON type, so no free text, extra key or retyped value can sit there."""
    pairs = [[ip, v] for p, ip, v in _leaves(t) if any(r.fullmatch(p) for r in FIXED_LEAVES)]
    return hashlib.sha256(json.dumps(pairs, sort_keys=True, ensure_ascii=True, separators=(",", ":")).encode()).hexdigest()


# Pinned digest of the committed fixed definitions and datums. Changing a definition is a reviewed change to this value.
FIXED_DIGEST = "7cdb5424bfab4fe3ed40b16be16e777a9548c222002862c5feb7da6f78cb6926"


def check_template(t):
    p = []
    if t.get("vin") != PACKAGE_VIN:
        p.append("vin")
    for path, _ip, v in _leaves(t):
        if any(r.fullmatch(path) for r in FIXED_LEAVES):
            continue
        if v is not None and v is not False:
            p.append(f"{path}: a blank template carries no value (found {v!r})")
    if fixed_digest(t) != FIXED_DIGEST:
        p.append("the fixed definitions, datums or their keys differ from the pinned digest")
    for k, m in t.get("measurements", {}).items():
        runs = [r.get("run") for r in m.get("repeats", [])]
        if runs != [1, 2, 3] or not all(type(x) is int for x in runs):
            p.append(f"{k}: a blank template has exactly three repeats, integer runs 1 to 3")
    if set(t.get("measurements", {})) != MEASUREMENT_KEYS:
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

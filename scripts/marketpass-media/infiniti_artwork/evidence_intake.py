"""2027 INFINITI evidence intake for QX60 (first), QX65 (including the mid-year change) and QX80 (including 2027.5).

Reads the candidate files under evidence/infiniti-2027/, checks that every record keeps its source, raw reading, stated model year
and revision, candidate status and independent-review requirement, that conflicts keep every raw reading, and that the QX60
dimension draft can never satisfy V5. It then builds the independent review queue and the evidence counts.

Nothing here is verified or certified: a summarizer re-read that agrees with a lead is not verification, and an owner-held
informational copy identifies its own VIN only. No code is aliased or merged; no value moves between model years or revisions.
"""
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path

from common import EVIDENCE, OUT, claims, digest, load, rel, write

SCHEMA = "mp-infiniti-2027-evidence-intake-v1"
REVIEW = "independent-review-required"
STICKERS = EVIDENCE / "sticker-evidence-v1.json"
CANDIDATES = EVIDENCE / "public-source-candidates-v1.json"
CONFLICTS = EVIDENCE / "conflicts-v1.json"
TRIMS = EVIDENCE / "trim-appearance-candidates-v1.json"
DIMENSIONS = EVIDENCE / "qx60-dimension-intake-draft-v2.json"
ARCHITECTURE = EVIDENCE / "architecture-references-v1.json"
PASS3 = EVIDENCE / "research-pass-3-v1.json"
PASS4 = EVIDENCE / "research-pass-4-v1.json"
PASS5 = EVIDENCE / "research-pass-5-v1.json"
PHOTOS = EVIDENCE / "photo-evidence-intake-v1.json"
PHOTO_ENTRY_KEYS = {"id", "pack", "archive", "member", "owner_recorded_sha256", "width", "height", "duplicate_of", "copyright"}
PHOTO_GRADE_BASES = ("badge visible in this frame: ", "member file name names", "archive name names")
PHOTO_HELD = "held privately; every member sha256 verified against the owner inventory on 2026-12-19"
PHOTO_HELD_ARCHIVES = {"P1": "16cd38aa6250b9074710e0e49663c9feedeedb43f40379a3e77add0af2e64c00",
                       "P2": "b9f14f8a32a060035dc9ee0aa7fede15c7e0ef5d58722ba622c7396e1b8d091a",
                       "P3": "b178ff9b83c289127ffd09d948458649b8e3410ce001092e54c97721655019c0",
                       "P7": "7676a055b61d5967b6d6bfd32d681a88a108dc6641f6b6ce102d0359378afb59"}
PHOTO_ORIGINALS = "partially held privately: P1, P2, P3 and P7 verified; P4, P5 and P6 not held"
PHOTO_REREAD_KEYS = {"id", "photo", "basis", "observation", "standing"}
PHOTO_SIDEWALL_STANDING = "a sidewall reading is an observation; not V5 evidence and never a vehicle dimension"
PHOTO_SIDEWALL_TEXT = re.compile(r"[0-9A-Z/+;. \u2026]+")
PHOTO_SIDEWALL_PATH = re.compile(r"\.original_rereads\[\d+\]\.sidewall_text")
PHOTO_FORBIDDEN_KEYS = {"paint_code", "paint", "dimension", "dimensions", "measurement", "measured_mm", "length", "size_in", "epc", "part_number", "part_id"}
PHOTO_UNITS = re.compile(r"\b\d+(?:\.\d+)?\s*-?\s*(?:mm|cm|in|inch|inches|m|metre|metres|meter|meters|ft|foot|feet)\b|\b\d+(?:\.\d+)?\s*(?:\"|''|\u201d|\u2033|\u2032\u2032)"
                         r"|(?<![a-z0-9])[a-z]?\d{3}\s*/\s*\d{2}(?![0-9])")
EPC_LIKE = re.compile(r"\b\d{5}\s*-?\s*[a-z0-9]{3,5}\b")
DASHES = dict.fromkeys(map(ord, "\u2010\u2011\u2012\u2013\u2014\u2015\u2212\ufe58\ufe63\uff0d"), "-")
PHOTO_UNSCANNED = re.compile(r"\.entries\[\d+\]\.(?:member|archive|owner_recorded_sha256)|\.packs\[\d+\]\.archive"
                             r"|\.source\.(?:inventory_sha256|entries_lock_sha256|observations_lock_sha256)|\.source\.review_derivatives_not_committed\[\d+\]\.sha256")
PHOTO_INVENTORY_LOCK = "7651aac8533252bfe3680bab5c2b0aef72424df59cb8f7bb59a406a0dafce209"
PHOTO_OBSERVATION_LOCK = "bd749a76713f5f6cc180fa3406a5a2377a7b6c46f98a71330c28fdbc6948fd27"
PHOTO_ARCHIVES = {
    "P1": "2027-infiniti-qx60-exterior - Photos.zip", "P2": "2027-infiniti-qx60-interior - Photos.zip",
    "P3": "2027-infiniti-qx60-sport-grade - Photos.zip", "P4": "2027-infiniti-qx65-dynamic - Photos.zip",
    "P5": "2027-infiniti-qx65-exterior - Photos.zip",
    "P6": "2027-infiniti-qx80-brings-commanding-presence-powerful-technology-and-first-class-comforton-sale-from-85590 - Photos.zip",
    "P7": "all-new-infiniti-qx65-earns-2026-iihs-top-safety-pick-adding-to-brands-safety-accolades - Photos.zip"}
DEFAULT_IGNORABLE = (0x00AD, 0x034F, 0x061C, (0x115F, 0x1160), (0x17B4, 0x17B5), (0x180B, 0x180F), (0x200B, 0x200F), (0x202A, 0x202E), (0x2060, 0x206F),
                     0x3164, (0xFE00, 0xFE0F), 0xFEFF, 0xFFA0, (0xFFF0, 0xFFF8), (0x1BCA0, 0x1BCA3), (0x1D173, 0x1D17A), (0xE0000, 0xE0FFF))
PHOTO_STORAGE_RULE = "originals stay private; never committed, never a generation input, reference or background"
PHOTO_CORRELATION_RULES = {"qx60-autograph-wheel": "one bucket per photo", "qx60-sport-wheel": "one bucket per photo", "qx65-wheel": "one bucket per photo",
                           "qx80-dark-wheel": "one bucket per photo", "tyres": "one bucket per photo", "qx65-mid-year-markers": "markers among photos",
                           "qx60-sport-interior": "one bucket per photo"}
PHOTO_COUNTS_PINNED_UNTIL_ORIGINALS = {"qx65-mid-year-markers": {"markers_observed": 0}}
PHOTO_USE_KEYS = {"generation_input", "reference_image", "background", "production_imagery"}
PHOTO_GRADES = {"QX60": {"PURE", "LUXE", "SPORT", "AUTOGRAPH"}, "QX65": {"LUXE", "SPORT", "AUTOGRAPH"}, "QX80": {"PURE", "LUXE", "SPORT", "AUTOGRAPH"}}
PHOTO_BADGES = {"autograph": ("AUTOGRAPH", {"QX60", "QX65", "QX80"}), "qx60 sport": ("SPORT", {"QX60"})}
PHOTO_COUNT_RULES = {"one bucket per photo": {"appearance_consistent", "conflicting", "possible_conflict", "undetermined", "new_observation"},
                     "markers among photos": {"markers_observed"}}
PHOTO_TOP_KEYS = {"schema", "issue", "source", "originals", "use", "use_rule", "packs", "entries", "observations", "never_inferred", "status", "correlations",
                  "contradictions_with_pinned_sources", "gaps", "count_semantics", "original_rereads"}
PHOTO_SOURCE_KEYS = {"kind", "inventory_sha256", "entries_lock_sha256", "observations_lock_sha256", "handoff_rules", "review_derivatives_not_committed",
                     "exclusion_limit"}
PHOTO_ORIGINALS_KEYS = {"status", "member_sha256_standing", "storage_rule", "packs"}
PHOTO_PACK_KEYS = {"id", "archive", "entries", "unique"}
PHOTO_OBS_KEYS = {"id", "model", "grade", "view", "wheel_visible", "badge_text_visible", "basis"}
PHOTO_OBS_OPTIONAL = {"notes", "same_as"}
PHOTO_GRADE_KEYS = {"value", "basis", "status"}
PHOTO_CORRELATION_KEYS = {"id", "photos", "against", "observed", "counts", "count_rule", "note", "closes"}
PHOTO_CORRELATION_OPTIONAL = {"grade_basis"}
PHOTO_GAP_KEYS = {"id", "owner", "need"}
CORRELATION_ID = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
TWIN_WORDS = ("pathfinder", "platform twin", "platform-twin")
ADOPTED_STATUS = "owner-adopted platform-twin proxy"
OWNER_ADOPTION = {"decision_id": "owner-adopted-platform-twin-qx60-overhang", "issue": 239, "comment_id": 7859667817}
OWNER_RESOLUTIONS = {"qx60-approach-departure": 7859671657, "qx65-length": 7859676133}
RISK_ACCEPTANCE = {"infiniti-digital-program-imagery-standard": 7859667817}
V5_DIMENSIONS = ("wheelbase_m", "length_m", "width_m", "height_m", "track_m", "front_overhang_m", "tyre_radius_m")
OEM_PIN_SHA256 = "d75bd105ac65f39b8e76b0da43891faf93119ba9891883b328fefd550de528fa"
OEM_PIN_URL = "https://www.infinitiusa.com/content/dam/Infiniti/US/vehicle-brochures/2027/2027-infiniti-qx60-brochure-en.pdf"
OEM_PIN_FACTS = {"wheelbase_m": ("wheelbase",), "length_m": ("overall_length",), "width_m": ("body_width",), "height_m": ("overall_height",),
                 "track_m": ("front_track", "rear_track")}
OEM_PIN_NOT_PRINTED = {"front_overhang_m", "tyre_radius_m"}
OEM_PIN_KEYS = {"id", "document", "url", "host_tier", "sha256", "size_bytes", "pages", "retrieved", "bytes_committed", "bytes_rule", "unit_statement",
                "text_layer", "printed", "tyre_designations_printed", "not_printed", "status", "review", "standing"}
V5_TRIAL_DOCUMENT = "scripts/marketpass-media/evidence/oem-dimensions/2027-infiniti-qx60-brochure-en.pdf"


def adoption_valid(rec):
    """The owner's adoption of the Pathfinder overhang for the QX60, exactly as recorded on #239; anything else is not an adoption."""
    return isinstance(rec, dict) and all(rec.get(k) == v for k, v in OWNER_ADOPTION.items()) and "not OEM" in str(rec.get("standing", ""))
READ_METHODS = {"pdf-text", "ocr", "ocr-with-visual-check", "visual", "pdf-metadata", "page-text", "summarizer", "arithmetic", "not-found"}
REREAD = EVIDENCE / "independent-reread"
QUEUE_OUT = OUT / "independent-review-queue-v1.json"
VIN = re.compile(r"[A-HJ-NPR-Z0-9]{17}")
SHA = re.compile(r"[0-9a-f]{64}")
MODEL_LINE = re.compile(r"(\d{5})-(\d{6}) ([A-Z0-9]{3})-([A-Z])")
PREFERENCE = re.compile(r"(?i)\b(hold \w+ as|are wrong|is wrong|is correct|prefer(red)?|likely)\b")
PRIORITY = {"QX60": 1, "QX65": 2, "QX80": 3, None: 1}  # owner directive 2027-01-01
REVISIONS = {"2026", "2027", "2027.5", "2027 MID-YEAR CHANGE"}
DOCUMENT_REQUESTS = [
    {"id": "D1", "owner": "ken", "doc": "original 2027 QX60, QX65 (v2) and QX80 brochure PDFs downloaded in a browser from infinitiusa.com "
                                        "(/shopping-tools/request-brochure.html)", "settles": ["dimension drawings", "wheel photographs", "PURE presence"]},
    {"id": "D2", "owner": "ken", "doc": "original VIN-specific Monroney labels (PDF or image, not dealer text copies) printed from the Harte INFINITI DMS or the INFINITI "
                                        "dealer portal for in-stock units; for non-stock VINs only if a dealer provides the image",
     "settles": ["B4317 vs 84317", "VCT vs YCT", "KCN vs KNC", "85117/85217/86xxx series", "in-stock configuration identity"]},
    {"id": "D3", "owner": "ken", "doc": "2027 INFINITI order guides (pricing and option guides) per model, plus any production-change or effective VIN/date notices for "
                                        "QX65 and QX80 (dealer portal; the store GM or the INFINITI field representative)",
     "settles": ["2027.5", "QX65 MID-YEAR CHANGE", "paint by trim", "option codes", "drivetrains"]},
    {"id": "D4", "owner": "ken", "doc": "INFINITI dimensional drawing or product specification sheet for the 2027 QX60 (dealer portal or INFINITI USA product/media "
                                        "contact); alternatively a documented tape measurement of an in-stock 2027 QX60 at Harte INFINITI",
     "settles": ["front overhang", "front and rear track", "V5"]},
    {"id": "D5", "owner": "ken", "doc": "VIN-specific 2027 electronic parts catalogue wheel part numbers from the parts department (existing 40300-* IDs are 2026 QX60)",
     "settles": ["exact wheel design per trim"]},
    {"id": "D6", "owner": "ken", "doc": "original bytes of E532C863-6DCA-4839-828D-E7685CDF6D6A.jpeg (SHA-256 935195c5...) and its source/rights statement",
     "settles": ["building direction reference pinning"]},
    {"id": "D7", "owner": "ken", "doc": "official 2027 QX60 and QX80 US press kits and the two 2023 infinitinews releases (browser save as PDF)",
     "settles": ["dimension corroboration", "architecture background"]},
    {"id": "D8", "owner": "ken", "doc": "evidence of permitted INFINITI emblem and wordmark use for MarketPASS artwork", "settles": ["sign zones"]},
]


DOCUMENT_STATUS = {
    "D1": "largely covered: research pass 3 read the 2027 QX60, QX65 and QX80 brochures (drawings and wheel text); the OEM-hosted QX60 brochure is "
          "pinned by digest d75bd105... (bytes held privately, not committed); pinning the QX65 and QX80 bytes remains",
    "D2": "reduced: 320 dealer label copies were read in pass 3; original Monroneys remain needed for independent confirmation; the two batch VINs are "
          "listed at Kelly INFINITI and George Harte INFINITI (pass 4, third-party), so their labels were not read",
    "D3": "largely covered by the brochures and label series found in pass 3; the order guide stays the authority for codes and availability",
    "D4": "the overhang split is now an owner-adopted Pathfinder proxy (comment 7859667817): front 982 mm, rear 1146.52 mm as the remainder; an INFINITI drawing "
          "or a measurement at Harte would replace it; V5 still needs a single pinned OEM document printing every dimension",
    "D5": "open",
    "D6": "open",
    "D7": "largely covered: the QX65 press kit and 2022-23 QX60 newsroom sheets were read in pass 3; the 2023 infinitinews releases were not retrievable",
    "D8": "closed by owner decision (comment 7865331244, option 1) for Harte INFINITI's own marketing; no legal conclusion; the official logo file "
          "(official-logo-asset) is still to be supplied and pinned, and the sign zones stay blank until then",
}


PASS3_FOR_CLAIM = {"60-04": ["G1-01", "G1-07"], "60-05": ["G1-04", "G1-07"], "60-25": ["G1-01"], "60-26": ["G1-01", "G1-05"], "65-02": ["G4-39"],
                   "65-15": ["G2-27"], "65-16": ["G2-27"], "65-17": ["G2-29"], "65-18": ["G3-34"], "65-20": ["G4-35", "G4-41"], "80-02": ["G4-46"],
                   "80-15": ["G3-30", "G3-31", "G3-32"], "60-23": ["G2-24", "G2-25"], "A-01": [], "A-02": [], "A-03": []}


def reread_claims():
    out = {}
    for p in sorted(REREAD.glob("*.json")):
        for c in load(p)["claims"]:
            out[c["id"]] = c
    return out


def check_stickers(doc):
    why = []
    for r in doc.get("owner_held", []):
        tag = "owner-held " + str(r.get("vin"))
        p, s = r.get("printed", {}), r.get("structural_reading", {})
        if not VIN.fullmatch(str(r.get("vin"))) or not SHA.fullmatch(str(r.get("document_sha256"))):
            why.append(tag + ": VIN and document digest required")
        m = MODEL_LINE.fullmatch(str(p.get("model_line")))
        if not m or [s.get(k) for k in ("model_code", "serial", "paint_code", "interior_code")] != list(m.groups()):
            why.append(tag + ": the structural reading must equal the printed model line")
        elif r["vin"][-6:] != m.group(2):
            why.append(tag + ": the model line serial must be the VIN serial")
        want = "2027.5" if p.get("title_year") == "2027.5" else ("2027 MID-YEAR CHANGE" if p.get("mid_year_change_line") else p.get("title_year"))
        if r.get("revision_label") != want or want not in REVISIONS:
            why.append(tag + ": the revision label must keep 2027, 2027.5 and MID-YEAR CHANGE distinct")
        if "VIN identity only" not in str(r.get("use")):
            why.append(tag + ": owner-held copies are VIN identity only")
        if (r.get("status"), r.get("review")) != ("candidate", REVIEW) or (r.get("transcription") or {}).get("reviewed_by") is not None:
            why.append(tag + ": candidate, independent review required, unreviewed")
    for r in doc.get("web_indexed", []):
        if "lead only" not in str(r.get("use")) or (r.get("status"), r.get("review")) != ("candidate", REVIEW) or not r.get("raw_reading") or not r.get("source_url"):
            why.append(f"web-indexed {r.get('vin')}: a lead keeps its URL and raw reading and stays a candidate")
    return why


def check_candidates(doc, rr=None):
    rr = reread_claims() if rr is None else rr
    why = []
    for r in doc.get("candidates", []):
        tag = r.get("id")
        if (r.get("status"), r.get("review")) != ("candidate", REVIEW):
            why.append(f"{tag}: candidate and independent review required")
        if not (r.get("source_url") or r.get("second_source")) or not r.get("raw_reading"):
            why.append(f"{tag}: source and raw reading required")
        c = (r.get("independent_reread") or {}).get("claim")
        if c is not None and c not in rr:
            why.append(f"{tag}: re-read claim {c} not in the re-read files")
        if r.get("model") is not None and r.get("model_year_stated") not in (2026, 2027):
            why.append(f"{tag}: stated model year required")
        if "verif" in str((r.get("independent_reread") or {}).get("result", "")).replace("not verifiable", ""):
            why.append(f"{tag}: a re-read is never recorded as verification")
    return why


def check_conflicts(doc):
    why = []
    for c in doc.get("resolved_by_owner", []):
        r = c.get("owner_resolution") or {}
        if r.get("comment_id") != OWNER_RESOLUTIONS.get(c.get("id")) or len(c.get("readings", [])) < 2 \
                or any(type(x.get("evidence_count")) is not int for x in c.get("readings", [])):
            why.append(f"{c.get('id')}: an owner-resolved conflict cites the owner's comment and keeps every reading with its count")
    for c in doc.get("conflicts", []):
        vals = [x.get("value") for x in c.get("readings", [])]
        if any(type(x.get("evidence_count")) is not int or x["evidence_count"] < 0 for x in c.get("readings", [])):
            why.append(f"{c.get('id')}: every reading carries an evidence count")
        if len(vals) < 2 or not all(vals) or "resolved_value" in c or "alias" in c:
            why.append(f"{c.get('id')}: a conflict keeps two or more raw readings and nothing is resolved or aliased")
        if PREFERENCE.search(str(c.get("resolution", ""))):
            why.append(f"{c.get('id')}: the resolution states a preference")
    return why


def platform_twin_ids(pass4=None, pass5=None):
    pass4 = load(PASS4) if pass4 is None else pass4
    pass5 = (load(PASS5) if PASS5.exists() else {}) if pass5 is None else pass5
    return {r["id"] for d in (pass4, pass5) for r in d.get("records", []) if r.get("evidence_class") == "platform-twin"}


def _mentions_twin(v, twins):
    text = json.dumps(v).lower()
    return any(w in text for w in TWIN_WORDS) or any(f'"{t.lower()}"' in text for t in twins)


def check_dimensions(doc, twins=None):
    twins = platform_twin_ids() if twins is None else twins
    why = []
    for f in doc.get("facts", []):
        adopted = adoption_valid(f.get("owner_adoption")) and f.get("status") == ADOPTED_STATUS
        if _mentions_twin(f, twins) and not adopted:
            why.append(f"{f.get('field')}: platform-twin evidence is never QX60 dimension evidence unless the owner adoption (comment 7859667817) is recorded")
        if f.get("status") == ADOPTED_STATUS and not adoption_valid(f.get("owner_adoption")):
            why.append(f"{f.get('field')}: an owner-adopted proxy carries the owner adoption record")
    for x in doc.get("platform_twin_proxies", []):
        if "NOT the QX60" not in str(x.get("applies_to", "")) or (x.get("may_feed") != [] and not adoption_valid(x.get("owner_adoption"))):
            why.append(f"{x.get('id')}: a platform-twin proxy names its vehicle and feeds nothing without the owner adoption")
        if any(w in str(t) for t in x.get("may_feed", []) for w in ("worst-case", "clear zone", "QX65", "QX80", "V5")):
            why.append(f"{x.get('id')}: the adopted proxy never feeds V5, the all-model envelope, the clear zone or another model")
    if doc.get("schema") != "mp-oem-dimension-intake-draft-v2" or doc.get("status") != "DRAFT" or doc.get("can_satisfy_v5") is not False:
        why.append("the QX60 dimension draft is a DRAFT that can never satisfy V5")
    fields = {f["field"]: f for f in doc.get("facts", [])}
    pf = (((doc.get("platform_twin_comparison") or {}).get("differ") or {}).get("angles_deg") or {}).get("pathfinder")
    qx = ((fields.get("approach_departure_deg") or {}).get("owner_resolution") or {}).get("values") or {}
    if pf and (qx.get("approach_deg"), qx.get("departure_deg"), qx.get("breakover_deg")) == (pf.get("approach"), pf.get("departure"), pf.get("breakover")):
        why.append("the Pathfinder angles never replace the QX60 angles")
    if "different body" not in str((doc.get("platform_twin_comparison") or {}).get("classification", "")) and doc.get("platform_twin_comparison"):
        why.append("the platform-twin comparison records 'same platform, different body'")
    if any(k in fields and not (adoption_valid(fields[k].get("owner_adoption")) and fields[k].get("status") == ADOPTED_STATUS) for k in ("front_overhang", "rear_overhang")):
        why.append("the overhang is never split except by the recorded owner adoption")
    if all(k in fields for k in ("front_overhang", "rear_overhang", "total_overhang")):
        if abs(fields["front_overhang"]["value_m"] + fields["rear_overhang"]["value_m"] - fields["total_overhang"]["value_m"]) > 1e-4:
            why.append("the adopted front and rear overhangs must add up to the published total")
    if "NOT split" not in str(fields.get("total_overhang", {}).get("note", "")):
        why.append("the total overhang must say it is not split")
    for f in doc.get("facts", []):
        if f.get("value_in") is not None and abs(f["value_in"] * 0.0254 - f["value_m"]) > 5e-7:
            why.append(f"{f['field']}: metre value is not the exact conversion")
        if (f.get("status"), f.get("review")) not in (("candidate", REVIEW), (ADOPTED_STATUS, REVIEW)):
            why.append(f"{f['field']}: candidate and independent review required")
    if len(doc.get("v5_blockers", [])) < 4 or not doc.get("documents_ken_must_download"):
        why.append("the draft lists its V5 blockers and the documents to download")
    return why


def check_oem_pin(doc):
    """The OEM-hosted QX60 brochure pin: one digest, the values printed on it with their page locations, and what it does not print."""
    pin = doc.get("oem_document_pin")
    if not isinstance(pin, dict):
        return ["the QX60 dimension draft pins the OEM-hosted brochure (oem_document_pin)"]
    why = []
    if set(pin) != OEM_PIN_KEYS:
        why.append("oem_document_pin: keys")
    if pin.get("sha256") != OEM_PIN_SHA256 or pin.get("url") != OEM_PIN_URL:
        why.append("oem_document_pin: the pinned digest and OEM URL are fixed")
    if pin.get("bytes_committed") is not False:
        why.append("oem_document_pin: the brochure bytes are not committed")
    if (pin.get("status"), pin.get("review")) != ("candidate", REVIEW):
        why.append("oem_document_pin: candidate and independent review required")
    printed, missing = pin.get("printed") or {}, pin.get("not_printed") or {}
    if set(printed) != set(OEM_PIN_FACTS) or set(missing) != OEM_PIN_NOT_PRINTED or set(printed) | set(missing) != set(V5_DIMENSIONS):
        why.append("oem_document_pin: wheelbase, length, width, height and track are printed; front overhang and tyre radius are not")
    fields = {f.get("field"): f for f in doc.get("facts", [])}
    for k, e in printed.items():
        v_in, v_m = e.get("value_in"), e.get("value_m")
        if not isinstance(v_in, (int, float)) or not isinstance(v_m, (int, float)) or abs(v_in * 0.0254 - v_m) > 5e-7:
            why.append(f"oem_document_pin.{k}: metre value is not the exact conversion")
            continue
        if str(e.get("printed")) != f"{v_in:.1f}\"" or not re.match(r"p7[34] EXTERIOR DIMENSIONS, ", str(e.get("location", ""))):
            why.append(f"oem_document_pin.{k}: printed text and page location required")
        for name in OEM_PIN_FACTS.get(k, ()):
            if (fields.get(name) or {}).get("value_in") != v_in:
                why.append(f"oem_document_pin.{k}: disagrees with the {name} candidate")
    return why


def v5_gate_trial(doc, oem_dir=None):
    """Runs the unchanged V5 gate twice: on the real evidence/oem-dimensions/ directory and on a throwaway intake built from the
    brochure pin in a temporary directory outside the repository. Nothing is written into the repository."""
    import tempfile
    import virtual_layout_calibration as VL
    pin = doc["oem_document_pin"]
    real_dims, real = VL.load_oem_dimension_intake(oem_dir)
    intake = {"schema": "mp-oem-dimension-intake-v1", "document": {"path": V5_TRIAL_DOCUMENT, "sha256": pin["sha256"]},
              "dimensions": {k: {"value_m": e["value_m"], "printed": e["printed"], "location": e["location"]} for k, e in pin["printed"].items()},
              "transcription": {"reviewed_by_id": None}}
    with tempfile.TemporaryDirectory() as t:
        Path(t, "qx60-trial.intake.json").write_text(json.dumps(intake))
        dims, trial = VL.load_oem_dimension_intake(t)
    return {"gate": "virtual_layout_calibration.load_oem_dimension_intake (unchanged)",
            "real_directory": {"reasons": real, "passes": real_dims is not None},
            "trial_from_brochure_pin": {"document_path_named": V5_TRIAL_DOCUMENT, "dimensions_supplied": sorted(intake["dimensions"]),
                                        "passes": dims is not None, "reasons": trial},
            "standing": "the trial intake is never written into the repository; the gate is not changed"}


def check_pass3(doc):
    why = []
    for r in doc.get("records", []):
        tag = r.get("id")
        for k in ("url", "retrieved", "quoted_value", "source_type"):
            if not r.get(k):
                why.append(f"{tag}: {k} required")
        if r.get("read_method") not in READ_METHODS:
            why.append(f"{tag}: read_method must say how the value was read (OCR, visual, ...)")
        if (r.get("status"), r.get("review")) != ("candidate", REVIEW):
            why.append(f"{tag}: candidate and independent review required")
    if not doc.get("not_committed"):
        why.append("research pass 3 states that no label image or PDF is committed")
    return why


def check_pass5(doc):
    why = check_pass4(doc)
    for r in doc.get("records", []):
        if r.get("evidence_class") != "platform-twin":
            why.append(f"{r.get('id')}: research pass 5 holds Pathfinder evidence only and classes it as platform-twin")
        if r.get("document_sha256") is not None and not SHA.fullmatch(str(r["document_sha256"])):
            why.append(f"{r.get('id')}: a recorded document digest is a sha256")
        if "RSOV" in str(r.get("topic")) and "needs review" not in str(r.get("interpretation", "")):
            why.append(f"{r.get('id')}: the rear-axle row reading is marked as an interpretation that needs review")
    return why


def check_pass4(doc):
    why = check_pass3(doc)
    for r in doc.get("records", []):
        if r.get("evidence_class") == "platform-twin" and (r.get("may_feed") != [] or "QX60 dimension facts" not in r.get("never_feeds", [])):
            why.append(f"{r.get('id')}: platform-twin evidence feeds nothing for the QX60")
        if "pathfinder" in str(r.get("model_year", "")).lower() and r.get("evidence_class") != "platform-twin":
            why.append(f"{r.get('id')}: a Pathfinder record is classed as platform-twin")
    return why


def check_compliance(doc):
    why = []
    for c in doc.get("compliance_items", []):
        accepted = c.get("status") == "owner-accepted-risk" and (c.get("closed_by") or {}).get("comment_id") == RISK_ACCEPTANCE.get(c.get("id"))
        if (c.get("status") != "open" and not accepted) or c.get("legal_conclusion") is not None or c.get("linked_to") != "D8" or not c.get("quotes"):
            why.append(f"{c.get('id')}: a compliance item stays open for owner review or is closed only by the recorded owner acceptance; it keeps its "
                       "quotes, links to D8 and draws no legal conclusion")
    return why


def check_trims(doc):
    why = []
    for t in doc.get("trims", []):
        if not all(re.fullmatch(r"[A-Z0-9]{3}", c) for c in t["paint_codes"]["codes"]) or (t.get("status"), t.get("review")) != ("candidate", REVIEW):
            why.append(f"{t['model']} {t['trim']}: three-character codes, candidate, review required")
        if "unpinned" not in t["wheel"]["exact_design"]:
            why.append(f"{t['model']} {t['trim']}: exact wheel design stays unpinned")
    return why


def _strings(v):
    if isinstance(v, dict):
        return [x for k, y in v.items() for x in [k] + _strings(y)]
    if isinstance(v, list):
        return [x for y in v for x in _strings(y)]
    return [v] if isinstance(v, str) else []


def _keys(v):
    if isinstance(v, dict):
        return set(v) | {k for y in v.values() for k in _keys(y)}
    if isinstance(v, list):
        return {k for y in v for k in _keys(y)}
    return set()


def _norm_badge(t):
    return " ".join(re.sub(r"\(.*?\)", "", str(t)).lower().split())


def _names(model, grade, text):
    return re.search(rf"(?<![A-Za-z0-9]){model}[\s_-]+{grade}(?![A-Za-z])", text, re.I) is not None


def _count_int(v):
    return type(v) is int and v >= 0


def _ignorable(cp):
    return any(cp == r if isinstance(r, int) else r[0] <= cp <= r[1] for r in DEFAULT_IGNORABLE)


def _norm_text(t):
    t = "".join(ch for ch in unicodedata.normalize("NFKC", str(t)) if unicodedata.category(ch) != "Cf" and not _ignorable(ord(ch)))
    return t.translate(DASHES).lower()


def _scan(v, path=""):
    """Every (path, key-or-string) pair of a photo document, keys lowercased, NFKC-normalised and stripped of format characters; skips only the
    entries' member, archive and digest, the packs' archive and the source digests (which are validated as sha256)."""
    out = []
    if isinstance(v, dict):
        for k, x in v.items():
            out.append((f"{path}.{k}", _norm_text(k), True))
            if not PHOTO_UNSCANNED.fullmatch(f"{path}.{k}"):
                out += _scan(x, f"{path}.{k}")
    elif isinstance(v, list):
        for n, x in enumerate(v):
            out += _scan(x, f"{path}[{n}]")
    elif isinstance(v, str):
        out.append((path, _norm_text(v), False))
    return out


def photo_derivation_problems(doc, paint_codes):
    """A paint code, dimension, tyre size or part ID anywhere in the photo document (every string except digests, member and archive), or a
    forbidden key at any depth; case-insensitive after NFKC normalisation and dash mapping."""
    codes = {c.lower() for c in paint_codes}
    why = []
    for path, t, is_key in _scan(doc):
        if is_key and t in PHOTO_FORBIDDEN_KEYS:
            why.append(f"photo document {path} uses a forbidden key")
        elif not is_key and ((PHOTO_UNITS.search(t) and not PHOTO_SIDEWALL_PATH.fullmatch(path)) or EPC_LIKE.search(t)
                             or set(re.findall(r"\b[a-z0-9]{3}\b", t)) & codes):
            why.append(f"photo document {path} derives a paint code, dimension or part ID from a photograph")
    return why


def _extra(name, rec, required, optional=frozenset()):
    if not isinstance(rec, dict) or not required <= set(rec) <= required | set(optional):
        got = set(rec) if isinstance(rec, dict) else set()
        return [f"photo {name} keys are not exactly {sorted(required)} (+ optional {sorted(optional)}): {sorted(got ^ required - set(optional))}"]
    return []


def _photo_grade_problem(x, e):
    """Why an observation's model or grade is not bound to its stated basis (None when it is)."""
    m, g = x.get("model") or {}, x.get("grade") or {}
    model = m.get("value")
    if model not in PHOTO_GRADES:
        return "a model outside " + ", ".join(sorted(PHOTO_GRADES))
    member, archive = e.get("member", ""), e.get("archive", "")
    if m.get("basis") == "member file name":
        if re.search(rf"(?<![A-Za-z0-9]){model}", member, re.I) is None or len(set(re.findall(r"QX\d{2}", member.upper()))) != 1:
            return "a model its member file name does not name"
    elif m.get("basis") == "archive name":
        if re.search(rf"(?<![a-z0-9]){model.lower()}(?![0-9])", archive.lower()) is None or re.search(r"QX\d{2}", member, re.I) \
                or len(set(re.findall(r"qx\d{2}", archive.lower()))) != 1:
            return "a model its archive name does not name, or one its member name should give"
    else:
        return "a model basis other than the member file name or the archive name"
    value, basis = g.get("value"), g.get("basis", "")
    if value is None:
        return None if g.get("status") == "unobserved" else "no grade but not marked unobserved"
    if not isinstance(value, str) or value not in PHOTO_GRADES[model] or g.get("status") != "observed":
        return f"a grade outside the closed {model} enum or not marked observed"
    if basis.startswith(PHOTO_GRADE_BASES[0]):
        key = _norm_badge(basis[len(PHOTO_GRADE_BASES[0]):])
        badge = PHOTO_BADGES.get(key)
        seen = {_norm_badge(t) for t in x.get("badge_text_visible", [])}
        if not key or badge is None or badge[0] != value or value.lower() not in key or model not in badge[1] or key not in seen:
            return "a badge basis that does not map to this grade and model or is not among the visible badges"
        return None
    if basis == f"member file name names the {value} grade":
        return None if _names(model, value, member) else "a member file name that does not name this model and grade"
    if basis == f"archive name names the {value} grade":
        return None if re.search(rf"(?<![a-z0-9]){model.lower()}-{value.lower()}-grade(?![a-z])", archive.lower()) else \
            "an archive name that does not name this model and grade"
    return "a grade basis other than a visible badge or a source that names the grade"


LANE_TEXT_SUFFIXES = {".json", ".md", ".svg"}
BINARY_MAGIC = (b"\xff\xd8\xff", b"\x89PNG", b"PK\x03\x04", b"PK\x05\x06", b"GIF8", b"RIFF", b"%PDF", b"\x1f\x8b", b"7z\xbc\xaf", b"Rar!", b"II*\x00", b"MM\x00*")


def lane_file_problems(files):
    """Every file of the evidence lane is text: a .json, .md or .svg suffix, valid UTF-8 and no image, archive or PDF magic bytes. Takes
    (path, bytes) pairs, so staged index content is checked too; applies only to the lane directories it is given (evidence/infiniti-2027/ and
    out/infiniti-artwork/), never to unrelated repository assets."""
    why = []
    for p, raw in sorted(files, key=lambda f: str(f[0])):
        p = Path(p)
        if p.suffix.lower() not in LANE_TEXT_SUFFIXES:
            why.append(f"{p.name}: suffix {p.suffix or '(none)'} is not allowed in the evidence lane")
        if raw.startswith(BINARY_MAGIC) or b"\x00" in raw:
            why.append(f"{p.name}: binary, image or archive content")
        else:
            try:
                raw.decode("utf-8")
            except UnicodeDecodeError:
                why.append(f"{p.name}: not UTF-8 text")
    return why


def check_photos(doc, paint_codes, refs=None):
    """Photo evidence is observational: originals not held, closed key sets everywhere, entries locked to the owner's inventory, every
    observation with a basis, grade only from a visible badge or a source that names it (closed enum, bound to the model), counts tied to the
    photo list, correlations resolving to known candidates, and no paint code, dimension or part ID read from a photograph."""
    why = _extra("document", doc, PHOTO_TOP_KEYS) + _extra("source", doc.get("source"), PHOTO_SOURCE_KEYS) \
        + _extra("originals", doc.get("originals"), PHOTO_ORIGINALS_KEYS)
    o = doc.get("originals") or {}
    if o.get("status") != PHOTO_ORIGINALS:
        why.append("photo originals status must be: " + PHOTO_ORIGINALS)
    op = o.get("packs") if isinstance(o.get("packs"), dict) else {}
    counts_by_pack = {p.get("id"): p.get("entries") for p in doc.get("packs", [])}
    if set(op) != set(PHOTO_ARCHIVES):
        why.append("photo originals must give a status for each of the seven packs")
    for pk, rec in op.items():
        if pk in PHOTO_HELD_ARCHIVES:
            if rec != {"status": PHOTO_HELD, "archive_sha256": PHOTO_HELD_ARCHIVES[pk], "members_verified": counts_by_pack.get(pk)}:
                why.append(f"photo originals {pk} must be held with its pinned archive digest and every member verified")
        elif rec != {"status": "not held"}:
            why.append(f"photo originals {pk} is not held and must say only that")
    held = {pk for pk in PHOTO_HELD_ARCHIVES}
    rr = doc.get("original_rereads")
    if not isinstance(rr, list):
        why.append("photo original_rereads must be a list")
        rr = []
    dup = sorted(k for k, n in Counter(r.get("id") for r in rr if isinstance(r, dict)).items() if n > 1)
    if dup:
        why.append(f"duplicate photo original_rereads ids: {dup}")
    for r in rr:
        why += _extra(f"original_reread {r.get('id') if isinstance(r, dict) else r}", r, PHOTO_REREAD_KEYS, {"sidewall_text"})
        if not isinstance(r, dict):
            continue
        if str(r.get("photo", "")).split("-")[0] not in held or r.get("photo") not in {e.get("id") for e in doc.get("entries", [])}:
            why.append(f"photo original_reread {r.get('id')} names a photo whose original is not held")
        if not all(isinstance(r.get(k), str) and r[k].strip() for k in PHOTO_REREAD_KEYS):
            why.append(f"photo original_reread {r.get('id')} lacks a basis, observation or standing")
        if "sidewall_text" in r and (r.get("standing") != PHOTO_SIDEWALL_STANDING or not isinstance(r["sidewall_text"], str)
                                     or not PHOTO_SIDEWALL_TEXT.fullmatch(r["sidewall_text"])):
            why.append(f"photo original_reread {r.get('id')} sidewall text must be plain marking text with the standing: {PHOTO_SIDEWALL_STANDING}")
    use = doc.get("use")
    if not isinstance(use, dict) or set(use) != PHOTO_USE_KEYS or any(use[k] is not False for k in PHOTO_USE_KEYS):
        why.append("photo evidence must never be a generation input, reference, background or production image (use: exactly "
                   + ", ".join(sorted(PHOTO_USE_KEYS)) + ", all false)")
    packs, entries, obs = doc.get("packs", []), doc.get("entries", []), doc.get("observations", [])
    for name, rows in (("pack", packs), ("entry", entries), ("observation", obs)):
        dup = sorted(k for k, n in Counter(r.get("id") for r in rows).items() if n > 1)
        if dup:
            why.append(f"duplicate photo {name} ids: {dup}")
    src = doc.get("source") or {}
    digests = [src.get(k) for k in ("inventory_sha256", "entries_lock_sha256", "observations_lock_sha256")]
    rd = src.get("review_derivatives_not_committed")
    if not isinstance(rd, list) or not rd or any(_extra("review derivative", r, {"name", "sha256"}) or not isinstance(r.get("name"), str) for r in rd):
        why.append("photo source review_derivatives_not_committed must list {name, sha256} records only")
    else:
        digests += [r["sha256"] for r in rd]
    if not all(isinstance(x, str) and SHA.fullmatch(x) for x in digests):
        why.append("photo source digests must be sha256 hex strings")
    con = doc.get("contradictions_with_pinned_sources")
    why += _extra("contradictions_with_pinned_sources", con, {"found", "basis"})
    if not isinstance(con, dict) or not isinstance(con.get("found"), list) or not all(isinstance(x, str) and x for x in con["found"]) \
            or not isinstance(con.get("basis"), str) or not con["basis"]:
        why.append("photo contradictions_with_pinned_sources must be {found: [text], basis: text}")
    for k in ("count_semantics", "use_rule"):
        if not isinstance(doc.get(k), str) or not doc[k].strip():
            why.append(f"photo {k} must be non-empty text")
    if (doc.get("originals") or {}).get("storage_rule") != PHOTO_STORAGE_RULE:
        why.append("photo originals storage_rule must stay: " + PHOTO_STORAGE_RULE)
    olock = digest([[x.get("id"), (x.get("model") or {}).get("value"), (x.get("model") or {}).get("basis"), (x.get("grade") or {}).get("value"),
                     x.get("badge_text_visible"), x.get("view"), x.get("wheel_visible")] for x in obs])
    if olock != PHOTO_OBSERVATION_LOCK or src.get("observations_lock_sha256") != PHOTO_OBSERVATION_LOCK:
        why.append("photo observations (id, model, grade, badge text) differ from the locked review; a changed reading needs a reviewed lock update")
    lock = digest([[e.get("id"), e.get("owner_recorded_sha256"), e.get("width"), e.get("height"), e.get("duplicate_of"), e.get("member")] for e in entries])
    if {p.get("id"): p.get("archive") for p in packs} != PHOTO_ARCHIVES or len(packs) != len(PHOTO_ARCHIVES):
        why.append("photo packs and archive names differ from the pinned seven archives")
    if lock != PHOTO_INVENTORY_LOCK or (doc.get("source") or {}).get("entries_lock_sha256") != PHOTO_INVENTORY_LOCK:
        why.append("photo entries (id, sha256, width, height, duplicate_of) differ from the locked owner inventory")
    pack_by = {p.get("id"): p for p in packs}
    for p in packs:
        why += _extra(f"pack {p.get('id')}", p, PHOTO_PACK_KEYS)
    by = {e.get("id"): e for e in entries}
    for e in entries:
        i = e.get("id")
        if set(e) != PHOTO_ENTRY_KEYS:
            why.append(f"photo entry {i} carries fields other than the listed metadata: {sorted(set(e) ^ PHOTO_ENTRY_KEYS)}")
        if not SHA.fullmatch(str(e.get("owner_recorded_sha256"))):
            why.append(f"photo entry {i} has no owner-recorded sha256")
        pk = pack_by.get(e.get("pack"))
        if pk is None or not str(i).startswith(f"{e.get('pack')}-") or e.get("archive") != pk.get("archive"):
            why.append(f"photo entry {i} does not match its pack and archive")
        if not all(type(e.get(k)) is int and e[k] > 0 for k in ("width", "height")):
            why.append(f"photo entry {i} has dimensions that are not positive integers")
        t = e.get("duplicate_of")
        if t is not None:
            tgt = by.get(t)
            if tgt is None or t == i or tgt.get("owner_recorded_sha256") != e.get("owner_recorded_sha256") or tgt.get("duplicate_of") is not None:
                why.append(f"photo entry {i} duplicates {t}, which is missing, itself, a different digest or not canonical")
    for p in packs:
        rows = [e for e in entries if e.get("pack") == p.get("id")]
        if p.get("entries") != len(rows) or p.get("unique") != sum(1 for e in rows if e.get("duplicate_of") is None):
            why.append(f"photo pack {p.get('id')} counts do not match its entries")
    if Counter(x.get("id") for x in obs) != Counter(e.get("id") for e in entries):
        why.append("every photo entry needs exactly one observation and every observation exactly one entry")
    for x in obs:
        i = x.get("id")
        e = by.get(i, {})
        why += _extra(f"observation {i}", x, PHOTO_OBS_KEYS, PHOTO_OBS_OPTIONAL) + _extra(f"observation {i} model", x.get("model"), {"value", "basis"}) \
            + _extra(f"observation {i} grade", x.get("grade"), PHOTO_GRADE_KEYS, {"pack_context"})
        if not x.get("basis") or not (x.get("model") or {}).get("basis") or not (x.get("grade") or {}).get("basis"):
            why.append(f"photo observation {i} lacks a basis")
        problem = _photo_grade_problem(x, e)
        if problem:
            why.append(f"photo observation {i} states {problem}")
        if x.get("same_as") != e.get("duplicate_of"):
            why.append(f"photo observation {i} same_as does not match the entry's duplicate_of")
        if not isinstance(x.get("wheel_visible"), bool) or not isinstance(x.get("badge_text_visible"), list) or not x.get("view"):
            why.append(f"photo observation {i} lacks view, wheel visibility or badge text")
    why += photo_derivation_problems(doc, paint_codes)
    cors = doc.get("correlations", [])
    if sorted(c.get("id") for c in cors) != sorted(PHOTO_CORRELATION_RULES):
        why.append("photo correlation ids differ from the pinned set: " + ", ".join(sorted(PHOTO_CORRELATION_RULES)))
    dup = sorted(k for k, n in Counter(c.get("id") for c in cors).items() if n > 1)
    if dup:
        why.append(f"duplicate photo correlation ids: {dup}")
    for c in cors:
        cid = c.get("id")
        why += _extra(f"correlation {cid}", c, PHOTO_CORRELATION_KEYS, PHOTO_CORRELATION_OPTIONAL) + _extra(f"correlation {cid} against", c.get("against"), {"refs"})
        photos = c.get("photos") or []
        if not isinstance(cid, str) or not CORRELATION_ID.fullmatch(cid) or not photos or any(p not in by for p in photos) or len(set(photos)) != len(photos):
            why.append(f"photo correlation {cid} has an invalid id or references a photo that does not exist")
        against = (c.get("against") or {}).get("refs")
        if refs is not None and (not against or any(r not in refs for r in against)):
            why.append(f"photo correlation {cid} is against a candidate, conflict or label that does not exist")
        counts, rule = c.get("counts"), c.get("count_rule")
        if PHOTO_CORRELATION_RULES.get(cid) != rule:
            why.append(f"photo correlation {cid} has a count rule other than its pinned one ({PHOTO_CORRELATION_RULES.get(cid)})")
        pinned = PHOTO_COUNTS_PINNED_UNTIL_ORIGINALS.get(cid)
        if pinned is not None and not {"P4", "P5"} <= set(PHOTO_HELD_ARCHIVES) and counts != pinned:
            why.append(f"photo correlation {cid} counts stay {pinned} until the originals are verified")
        ok = (c.get("closes") is None and isinstance(counts, dict) and counts and rule in PHOTO_COUNT_RULES and set(counts) <= PHOTO_COUNT_RULES[rule]
              and all(_count_int(v) for v in counts.values()))
        if ok and rule == "one bucket per photo":
            ok = sum(counts.values()) == len(photos)
        if ok and rule == "markers among photos":
            ok = counts.get("markers_observed", -1) <= len(photos)
        if not ok:
            why.append(f"photo correlation {cid} must close nothing and keep non-negative integer counts tied to its photos by its count rule")
    for g in doc.get("gaps", []):
        why += _extra(f"gap {g.get('id')}", g, PHOTO_GAP_KEYS)
    return why


def photo_refs(docs):
    return ({f"trim:{t['model']}:{t['trim']}" for t in docs["trims"]["trims"]} | {"conflict:" + c["id"] for c in docs["conflicts"]["conflicts"]}
            | {"candidate:" + c["id"] for c in docs["candidates"]["candidates"]} | {"vin-label:" + r["vin"] for r in docs["stickers"]["owner_held"]})


def load_all():
    docs = {"stickers": load(STICKERS), "candidates": load(CANDIDATES), "conflicts": load(CONFLICTS), "trims": load(TRIMS),
            "dimensions": load(DIMENSIONS), "architecture": load(ARCHITECTURE), "pass3": load(PASS3), "pass4": load(PASS4), "pass5": load(PASS5), "photos": load(PHOTOS)}
    why = check_stickers(docs["stickers"]) + check_candidates(docs["candidates"]) + check_conflicts(docs["conflicts"]) + check_dimensions(docs["dimensions"], platform_twin_ids(docs["pass4"], docs["pass5"])) + check_oem_pin(docs["dimensions"]) \
        + check_trims(docs["trims"]) + check_pass3(docs["pass3"]) + check_pass4(docs["pass4"]) + check_pass5(docs["pass5"]) + check_compliance(docs["architecture"]) \
        + check_photos(docs["photos"], paint_codes(docs), photo_refs(docs)) + [f"{k}: claims {c}" for k, d in docs.items() for c in claims(d)]
    if why:
        raise ValueError("; ".join(why))
    return docs


def paint_codes(docs):
    codes = {c for t in docs["trims"]["trims"] for c in t["paint_codes"]["codes"]}
    return codes | {r["structural_reading"]["paint_code"] for r in docs["stickers"]["owner_held"]}


def queue(docs):
    items = []
    for c in docs["conflicts"]["conflicts"]:
        model = next((m for m in ("QX60", "QX80", "QX65") if m in c["subject"]), None)
        items.append({"id": "conflict:" + c["id"], "kind": "conflict", "model": model, "priority": PRIORITY[model], "subject": c["subject"],
                      "readings": [x["value"] for x in c["readings"]],
                      "evidence_counts": [{"value": x["value"], "evidence_count": x["evidence_count"]} for x in c["readings"]],
                      "research_pass_3_confidence": c.get("research_pass_3_confidence"), "reviewer_task": "compare every reading with the original document; record, do not resolve by preference",
                      "needs": [d["id"] for d in DOCUMENT_REQUESTS if any(s in c["subject"] or s in c["id"] for s in ("paint", "code", "kcn", "yct", "b4317")) and d["id"] in ("D2", "D3")] or ["D1", "D3"]})
    items.append({"id": "owner-adopted-proxy:qx60-overhang", "kind": "owner-adopted-proxy", "model": "QX60", "priority": 1,
                  "subject": "QX60 front overhang 982 mm and rear remainder adopted from the 2022 Pathfinder NHTSA test (comment 7859667817)",
                  "reviewer_task": "review the adoption record and the arithmetic; the proxy is not OEM and predates the 2026 body change", "needs": ["D4"]})
    for c in docs["conflicts"].get("running_changes", []):
        items.append({"id": "running-change:" + c["id"], "kind": "running-change", "model": "QX80", "priority": PRIORITY["QX80"], "subject": c["subject"],
                      "evidence_counts": [{"value": x["value"], "evidence_count": x["evidence_count"]} for x in c["readings"]],
                      "reviewer_task": "confirm the running change between the revisions on original labels or the order guide", "needs": ["D2", "D3"]})
    for r in docs["stickers"]["owner_held"]:
        items.append({"id": "transcription:" + r["vin"], "kind": "owner-held-transcription", "model": r["printed"]["model"], "priority": PRIORITY[r["printed"]["model"]],
                      "subject": f"{r['printed']['title_year']} {r['printed']['model']} {r['printed']['trim']} {r['printed']['model_line']}",
                      "reviewer_task": "check the transcription against the original copy (digest " + r["document_sha256"][:12] + "...); VIN identity only",
                      "needs": ["original copy from the owner through an approved private channel"]})
    for r in docs["stickers"]["web_indexed"]:
        items.append({"id": "lead:" + r["vin"], "kind": "web-indexed-label-lead", "model": r["model"], "priority": PRIORITY[r["model"]], "subject": r["raw_reading"],
                      "reviewer_task": "read the original label once supplied; the web copy was not readable", "needs": ["D2"]})
    for t in docs["trims"]["trims"]:
        items.append({"id": f"trim:{t['model']}:{t['trim']}", "kind": "trim-paint-wheel-mapping", "model": t["model"], "priority": PRIORITY[t["model"]],
                      "subject": f"{t['model']} {t['trim']}: paints {' '.join(t['paint_codes']['codes']) or 'none listed'}; wheel {t['wheel']['descriptor']}",
                      "reviewer_task": "confirm against the order guide and pinned wheel photographs", "needs": ["D1", "D3", "D5"]})
    items.append({"id": "qx60-oem-pin:transcription", "kind": "oem-document-transcription", "model": "QX60", "priority": 1,
                  "subject": "wheelbase, length, width, height and track read from p73-74 of the OEM-hosted 2027 QX60 brochure (sha256 "
                             + docs["dimensions"]["oem_document_pin"]["sha256"][:12] + "...)",
                  "reviewer_task": "read the five values on p73-74 of the pinned document and confirm that no overhang or tyre radius is printed", "needs": ["D1"]})
    for i, b in enumerate(docs["dimensions"]["v5_blockers"], 1):
        items.append({"id": f"qx60-v5:{i}", "kind": "dimension-v5-blocker", "model": "QX60", "priority": 1, "subject": b, "reviewer_task": "clear before any V5 intake",
                      "needs": ["D1", "D4"]})
    for r in docs["candidates"]["candidates"]:
        if r["independent_reread"]["result"] == "not verifiable":
            items.append({"id": "unverifiable:" + r["id"], "kind": "not-verifiable-lead", "model": r["model"],
                          "research_pass_3": PASS3_FOR_CLAIM.get(r["independent_reread"]["claim"]) or None,
                          "priority": 4 if r["topic"] == "architecture" else PRIORITY[r["model"]], "subject": r["raw_reading"],
                          "reviewer_task": "obtain the original document; the web lead could not be read", "needs": ["D1", "D3", "D7"] if r["topic"] != "architecture" else ["D6", "D7"]})
    for c in docs["photos"]["correlations"]:
        model = next((m for m in ("QX60", "QX80", "QX65") if m.lower() in c["id"]), None)
        items.append({"id": "photo:" + c["id"], "kind": "photo-evidence-correlation", "model": model, "priority": PRIORITY[model], "subject": c["observed"],
                      "photos": c["photos"], "counts": c["counts"],
                      "reviewer_task": "check the observation on the original photograph once supplied; record, do not resolve by appearance",
                      "needs": ["photo originals", "D3", "D5"] if "wheel" in c["id"] else ["photo originals", "D3"]})
    items.append({"id": "photo:originals", "kind": "photo-evidence-originals", "model": None, "priority": PRIORITY[None],
                  "subject": f"{len(docs['photos']['entries'])} press-photo members in {len(docs['photos']['packs'])} packs; " + docs["photos"]["originals"]["status"],
                  "reviewer_task": "verify every member sha256 against the owner-recorded inventory on receipt; keep the originals private", "needs": ["photo originals"]})
    items.sort(key=lambda x: (x["priority"], x["kind"], x["id"]))
    return items


def counts(docs):
    rr = Counter(r["independent_reread"]["result"] for r in docs["candidates"]["candidates"])
    conflict_claims = sorted({c for x in docs["conflicts"]["conflicts"] for c in x.get("claims", [])})
    records = (len(docs["candidates"]["candidates"]) + len(docs["pass3"]["records"]) + len(docs["pass4"]["records"]) + len(docs["pass5"]["records"]) + len(docs["stickers"]["owner_held"]) + len(docs["stickers"]["web_indexed"])
               + len(docs["trims"]["trims"]) + len(docs["dimensions"]["facts"]))
    by_model = Counter((r.get("model") or "architecture") for r in docs["candidates"]["candidates"])
    return {"verified": 0, "certified": 0, "candidate_records": records,
            "candidate_records_by_kind": {"public_source": len(docs["candidates"]["candidates"]), "research_pass_3": len(docs["pass3"]["records"]), "research_pass_4": len(docs["pass4"]["records"]), "research_pass_5": len(docs["pass5"]["records"]), "owner_held_copies": len(docs["stickers"]["owner_held"]),
                                          "web_indexed_label_leads": len(docs["stickers"]["web_indexed"]), "trim_mappings": len(docs["trims"]["trims"]),
                                          "qx60_dimension_facts": len(docs["dimensions"]["facts"])},
            "photo_evidence": {"packs": len(docs["photos"]["packs"]), "entries": len(docs["photos"]["entries"]), "observations": len(docs["photos"]["observations"]),
                               "counted_separately": "photo observations are not candidate records and are not in candidate_records",
                               "correlations": len(docs["photos"]["correlations"]), "originals_held": sorted(PHOTO_HELD_ARCHIVES),
                               "contradictions_with_pinned_sources": len(docs["photos"]["contradictions_with_pinned_sources"]["found"])},
            "public_source_by_model": dict(sorted(by_model.items())),
            "independent_reread_results": dict(sorted(rr.items())),
            "conflicts_preserved": len(docs["conflicts"]["conflicts"]), "resolved_by_owner": len(docs["conflicts"].get("resolved_by_owner", [])), "running_changes": len(docs["conflicts"].get("running_changes", [])),
            "research_pass_3_records": len(docs["pass3"]["records"]), "research_pass_4_records": len(docs["pass4"]["records"]), "research_pass_5_records": len(docs["pass5"]["records"]),
            "platform_twin_records": len(platform_twin_ids(docs["pass4"], docs["pass5"])), "research_pass_3_label_counts": docs["pass3"]["label_counts"]["code_readings"], "conflicting_claims": len(conflict_claims), "basis_notes": len(docs["conflicts"]["basis_notes"]),
            "rule": "verified counts only records independently reviewed against original documents; none is"}


def build():
    docs = load_all()
    q = queue(docs)
    body = {"schema": SCHEMA, "issue": 239, "inputs": {k: rel(p) for k, p in (("stickers", STICKERS), ("candidates", CANDIDATES), ("conflicts", CONFLICTS),
                                                                             ("trims", TRIMS), ("dimensions", DIMENSIONS), ("architecture", ARCHITECTURE), ("pass3", PASS3), ("pass4", PASS4), ("pass5", PASS5), ("photos", PHOTOS))},
            "input_digests": {k: digest(d) for k, d in sorted(docs.items())}, "counts": counts(docs), "document_requests": [dict(d, status=DOCUMENT_STATUS[d["id"]]) for d in DOCUMENT_REQUESTS],
            "owner_review_items": [c for c in docs["architecture"].get("compliance_items", []) if c["status"] == "open"],
            "owner_accepted_risks": [c for c in docs["architecture"].get("compliance_items", []) if c["status"] == "owner-accepted-risk"],
            "resolved_by_owner": [{"id": c["id"], "comment_id": c["owner_resolution"]["comment_id"], "adopted": c["owner_resolution"]["adopted"],
                                   "evidence_counts": [{"value": x["value"], "evidence_count": x["evidence_count"]} for x in c["readings"]]}
                                  for c in docs["conflicts"].get("resolved_by_owner", [])],
            "qx60_v5_gate_trial": v5_gate_trial(docs["dimensions"]),
            "queue": q, "queue_length": len(q),
            "standing": "candidates for independent review; nothing verified, certified or registered; the reviewer is not the author or the owner"}
    body["queue_sha256"] = digest(body)
    return body


def main(argv=None):
    b = build()
    write(QUEUE_OUT, b)
    print(f"evidence intake: {b['counts']['candidate_records']} candidate records, verified 0, conflicts {b['counts']['conflicts_preserved']}; queue {b['queue_length']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

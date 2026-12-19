"""2027 INFINITI evidence intake for QX60 (first), QX80 (including 2027.5) and QX65 (including the mid-year change).

Reads the candidate files under evidence/infiniti-2027/, checks that every record keeps its source, raw reading, stated model year
and revision, candidate status and independent-review requirement, that conflicts keep every raw reading, and that the QX60
dimension draft can never satisfy V5. It then builds the independent review queue and the evidence counts.

Nothing here is verified or certified: a summarizer re-read that agrees with a lead is not verification, and an owner-held
informational copy identifies its own VIN only. No code is aliased or merged; no value moves between model years or revisions.
"""
import json
import re
import sys
from collections import Counter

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
PHOTO_ORIGINALS = "not held; owner to supply 7 ZIPs; verify member sha256 on receipt"
PHOTO_FORBIDDEN_KEYS = {"paint_code", "paint", "dimension", "dimensions", "measurement", "measured_mm", "length", "size_in", "epc", "part_number", "part_id"}
PHOTO_UNITS = re.compile(r"(?i)\b\d+(?:\.\d+)?\s?(?:mm|cm|in|inch|inches|m|ft)\b")
EPC_LIKE = re.compile(r"\b\d{5}-[A-Z0-9]{4,5}\b")
TWIN_WORDS = ("pathfinder", "platform twin", "platform-twin")
ADOPTED_STATUS = "owner-adopted platform-twin proxy"
OWNER_ADOPTION = {"decision_id": "owner-adopted-platform-twin-qx60-overhang", "issue": 239, "comment_id": 7859667817}
OWNER_RESOLUTIONS = {"qx60-approach-departure": 7859671657, "qx65-length": 7859676133}
RISK_ACCEPTANCE = {"infiniti-digital-program-imagery-standard": 7859667817}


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
PRIORITY = {"QX60": 1, "QX80": 2, "QX65": 3, None: 1}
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
    "D1": "largely covered: research pass 3 read the 2027 QX60, QX65 and QX80 brochures (drawings and wheel text); pinning the bytes remains",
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


def check_photos(doc, paint_codes):
    """Photo evidence is observational: originals not held, metadata limited to the listed fields, every observation with a basis, grade only
    from a visible badge or a source that names it, and no paint code, dimension or part ID read from a photograph."""
    why = []
    o = doc.get("originals") or {}
    if o.get("held") is not False or o.get("status") != PHOTO_ORIGINALS:
        why.append("photo originals must be recorded as not held: " + PHOTO_ORIGINALS)
    if any(v is not False for k, v in (doc.get("use") or {}).items() if k != "rule") or not doc.get("use"):
        why.append("photo evidence must never be a generation input, reference, background or production image")
    entries = {e.get("id"): e for e in doc.get("entries", [])}
    for e in doc.get("entries", []):
        if set(e) != PHOTO_ENTRY_KEYS:
            why.append(f"photo entry {e.get('id')} carries fields other than the listed metadata: {sorted(set(e) ^ PHOTO_ENTRY_KEYS)}")
        if not SHA.fullmatch(str(e.get("owner_recorded_sha256"))):
            why.append(f"photo entry {e.get('id')} has no owner-recorded sha256")
        if e.get("duplicate_of") is not None and e["duplicate_of"] not in entries:
            why.append(f"photo entry {e.get('id')} duplicates an unknown entry")
    obs = doc.get("observations", [])
    if sorted(x.get("id") for x in obs) != sorted(entries):
        why.append("every photo entry needs exactly one observation")
    for x in obs:
        i = x.get("id")
        if not x.get("basis") or not (x.get("model") or {}).get("basis") or not (x.get("grade") or {}).get("basis"):
            why.append(f"photo observation {i} lacks a basis")
        g = x.get("grade") or {}
        if g.get("value") is not None:
            b = g.get("basis", "")
            e = entries.get(i, {})
            ok = (b.startswith(PHOTO_GRADE_BASES[0]) and any(t.startswith(b[len(PHOTO_GRADE_BASES[0]):]) for t in x.get("badge_text_visible", []))
                  or b.startswith(PHOTO_GRADE_BASES[1]) and g["value"] in e.get("member", "").upper()
                  or b.startswith(PHOTO_GRADE_BASES[2]) and g["value"].lower() in e.get("archive", "").lower())
            if not ok or g.get("status") != "observed":
                why.append(f"photo observation {i} states a grade without a visible badge or a source that names it")
        elif g.get("status") != "unobserved":
            why.append(f"photo observation {i} has no grade but is not marked unobserved")
        if not isinstance(x.get("wheel_visible"), bool) or not isinstance(x.get("badge_text_visible"), list) or not x.get("view"):
            why.append(f"photo observation {i} lacks view, wheel visibility or badge text")
    derived = obs + [{"observed": c.get("observed"), "keys": sorted(_keys(c) - {"against"})} for c in doc.get("correlations", [])]
    for x in derived:
        bad = _keys(x) & PHOTO_FORBIDDEN_KEYS | (set(x.get("keys", [])) & PHOTO_FORBIDDEN_KEYS)
        text = " ".join(_strings({k: v for k, v in x.items() if k != "keys"}))
        tokens = set(re.findall(r"\b[A-Z0-9]{3}\b", text))
        if bad or PHOTO_UNITS.search(text) or EPC_LIKE.search(text) or tokens & paint_codes:
            why.append(f"photo record {x.get('id', x.get('observed'))} derives a paint code, dimension or part ID from a photograph")
    for c in doc.get("correlations", []):
        if c.get("closes") is not None or not c.get("counts") or not all(isinstance(v, int) for v in c["counts"].values()):
            why.append(f"photo correlation {c.get('id')} must keep integer counts and close nothing")
    return why


def load_all():
    docs = {"stickers": load(STICKERS), "candidates": load(CANDIDATES), "conflicts": load(CONFLICTS), "trims": load(TRIMS),
            "dimensions": load(DIMENSIONS), "architecture": load(ARCHITECTURE), "pass3": load(PASS3), "pass4": load(PASS4), "pass5": load(PASS5), "photos": load(PHOTOS)}
    why = check_stickers(docs["stickers"]) + check_candidates(docs["candidates"]) + check_conflicts(docs["conflicts"]) + check_dimensions(docs["dimensions"], platform_twin_ids(docs["pass4"], docs["pass5"])) \
        + check_trims(docs["trims"]) + check_pass3(docs["pass3"]) + check_pass4(docs["pass4"]) + check_pass5(docs["pass5"]) + check_compliance(docs["architecture"]) \
        + check_photos(docs["photos"], paint_codes(docs)) + [f"{k}: claims {c}" for k, d in docs.items() for c in claims(d)]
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
               + len(docs["trims"]["trims"]) + len(docs["dimensions"]["facts"]) + len(docs["photos"]["observations"]))
    by_model = Counter((r.get("model") or "architecture") for r in docs["candidates"]["candidates"])
    return {"verified": 0, "certified": 0, "candidate_records": records,
            "candidate_records_by_kind": {"public_source": len(docs["candidates"]["candidates"]), "research_pass_3": len(docs["pass3"]["records"]), "research_pass_4": len(docs["pass4"]["records"]), "research_pass_5": len(docs["pass5"]["records"]), "owner_held_copies": len(docs["stickers"]["owner_held"]),
                                          "web_indexed_label_leads": len(docs["stickers"]["web_indexed"]), "trim_mappings": len(docs["trims"]["trims"]),
                                          "qx60_dimension_facts": len(docs["dimensions"]["facts"]), "photo_observations": len(docs["photos"]["observations"])},
            "photo_evidence": {"packs": len(docs["photos"]["packs"]), "entries": len(docs["photos"]["entries"]),
                               "correlations": len(docs["photos"]["correlations"]), "originals_held": docs["photos"]["originals"]["held"],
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

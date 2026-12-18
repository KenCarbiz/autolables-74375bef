"""Web-retrieved INFINITI evidence held for independent review: the QX60 dimension draft and the 2027 configuration candidates.

Both files live under evidence/web-retrieved/, outside evidence/oem-dimensions/ (the only place the V5 gate and the virtual
scene read dimensions) and outside the catalog intake path, so neither can change a scene, a gate or the calculator.
The checks here keep them honest: every fact names its source, tier, retrieval date and the model year the source
states; a value never moves to another model year; the draft can never claim to satisfy V5; the candidates are never
verified, never catalog entries, and a production revision no source confirms carries no facts.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DIR = HERE / "evidence" / "web-retrieved"
DIMENSION_DRAFT = DIR / "infiniti-qx60-dimensions-draft-v1.json"
CONFIGURATION_CANDIDATES = DIR / "infiniti-2027-configuration-candidates-v1.json"
REVIEW = "independent review required"
BUCKET_YEAR = {"oem_model_year_2026": 2026, "secondary_model_year_2027": 2027, "oem_model_year_2027_partial": 2027}


def _fact_problems(f, where):
    why = []
    for k in ("field", "source_url", "source_tier", "retrieved", "status", "model_year_stated"):
        if not f.get(k):
            why.append(f"{where}: {k} required")
    if REVIEW not in str(f.get("status", "")):
        why.append(f"{where}: status must say {REVIEW}")
    for k in ("verified", "approved", "certified"):
        if f.get(k):
            why.append(f"{where}: a web-retrieved fact is never {k}")
    return why


def check_dimension_draft(doc):
    """Reasons the draft is malformed (empty when well formed). A well-formed draft still never satisfies V5."""
    why = []
    if doc.get("schema") != "mp-oem-dimension-intake-draft-v1" or doc.get("status") != "DRAFT" or doc.get("can_satisfy_v5") is not False:
        why.append("a dimension draft is schema mp-oem-dimension-intake-draft-v1, status DRAFT and can_satisfy_v5 false")
    for bucket, facts in (doc.get("facts") or {}).items():
        if bucket not in BUCKET_YEAR:
            why.append("unknown fact bucket " + bucket)
            continue
        for i, f in enumerate(facts):
            why += _fact_problems(f, f"{bucket}[{i}]")
            if f.get("model_year_stated") != BUCKET_YEAR[bucket]:
                why.append(f"{bucket}[{i}]: model year {f.get('model_year_stated')} is not this bucket's {BUCKET_YEAR[bucket]}; values keep their stated year")
    if not doc.get("v5_blockers"):
        why.append("the draft must list why it cannot satisfy V5")
    if not doc.get("documents_ken_must_download"):
        why.append("the draft must name the documents to download and pin")
    return why


def check_configuration_candidates(doc):
    why = []
    if doc.get("schema") != "mp-oem-configuration-candidates-v1" or doc.get("verified") is not False or doc.get("catalog_entries") != 0 \
            or doc.get("production_eligible") is not False:
        why.append("configuration candidates are unverified, never catalog entries and never production eligible")
    for m in doc.get("models") or []:
        tag = f"{m.get('model')} {m.get('production_revision')}"
        if m.get("existence") == "NOT CONFIRMED":
            if m.get("facts"):
                why.append(f"{tag}: an unconfirmed production revision carries no facts")
            if not m.get("flag"):
                why.append(f"{tag}: an unconfirmed production revision is flagged, not assumed")
        for i, f in enumerate(m.get("facts") or []):
            why += _fact_problems(f, f"{tag}[{i}]")
            if f.get("model_year_stated") != m.get("model_year") and "reference only" not in str(f.get("note", "")):
                why.append(f"{tag}[{i}]: a model year {f.get('model_year_stated')} fact is marked reference only, never a {m.get('model_year')} value")
            if any(k in f for k in ("code", "codes", "catalog_sha256")):
                why.append(f"{tag}[{i}]: codes come only from an owner-supplied order guide")
        if not m.get("missing"):
            why.append(f"{tag}: missing evidence must be listed")
    if not doc.get("owner_must_supply"):
        why.append("the owner-supplied evidence must be listed")
    return why


def load(path, check):
    doc = json.loads(Path(path).read_text())
    why = check(doc)
    if why:
        raise ValueError("; ".join(why))
    return doc


def summary():
    d = load(DIMENSION_DRAFT, check_dimension_draft)
    c = load(CONFIGURATION_CANDIDATES, check_configuration_candidates)
    return {"dimension_draft": {"file": str(DIMENSION_DRAFT.relative_to(HERE.parents[1])), "can_satisfy_v5": False, "v5_blockers": d["v5_blockers"],
                                "documents_ken_must_download": [x["doc"] for x in d["documents_ken_must_download"]]},
            "configuration_candidates": {"file": str(CONFIGURATION_CANDIDATES.relative_to(HERE.parents[1])), "verified": False, "catalog_entries": 0,
                                         "unconfirmed_revisions": [f"{m['model_year']} {m['model']} {m['production_revision']}" for m in c["models"]
                                                                   if m["existence"] == "NOT CONFIRMED"],
                                         "owner_must_supply": c["owner_must_supply"]}}


if __name__ == "__main__":
    print(json.dumps(summary(), indent=1))
    sys.exit(0)

"""Exact OEM configuration evidence for retail artwork matching; fail closed.

Turns a per-VIN evidence bundle into the exact identity that
retail_master_registry.resolve_candidate matches on, or a hold. Nothing here
knows a manufacturer code: every code comes verbatim from an authoritative
per-VIN document and must be a member of a reviewed model catalog whose source
document digest is pinned. With no reviewed catalog for a model, every vehicle
of that model holds. No network, database, approval or delivery.

Bundles, catalogs and the current date come from a trusted operator or server,
never a browser. A source digest identifies a document; it does not prove it.
"""
import hashlib
import json
import re
from datetime import date
from pathlib import Path

from retail_scene_gate import valid_text
from retail_master_registry import EXACT_IDENTITY, SURFACE

BUNDLE_SCHEMA = "mp-oem-configuration-evidence-v1"
CATALOG_SCHEMA = "mp-oem-model-code-catalog-v1"
SCOPE_SCHEMA = "mp-oem-configuration-scope-v1"
SCOPE = Path(__file__).with_name("oem-configuration-scope-v1.json")
SHA = re.compile(r"[0-9a-f]{64}")
TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")
VIN = re.compile(r"[A-HJ-NPR-Z0-9]{17}")
UNRESOLVED = {"unknown", "unspecified", "n/a", "na", "tbd", "none", "other", "various", "see dealer"}

# Which per-VIN document kinds can establish which field. A VIN decode can say
# the year and model; only the manufacturer's own vehicle documents can say the
# paint, roof, wheels, packages, trim and drivetrain. Dealer entries and photo
# reviews may agree, but never establish a value and never break a tie.
AUTHORITATIVE = {"oem-window-sticker", "oem-build-record"}
SUPPORTING = {"vin-decode", "dealer-entry", "photo-review"}
FIELD_SOURCES = {k: AUTHORITATIVE for k in EXACT_IDENTITY}
FIELD_SOURCES["model_year"] = AUTHORITATIVE | {"vin-decode"}
FIELD_SOURCES["model"] = AUTHORITATIVE | {"vin-decode"}
FIELD_SOURCES["oem"] = AUTHORITATIVE | {"vin-decode"}
CATALOG_FIELDS = {"drivetrain": "drivetrains", "paint_code": "paint_codes", "roof_paint_code": "roof_paint_codes",
                  "body_style": "body_styles", "powertrain_code": "powertrain_codes",
                  "appearance_package_code": "appearance_package_codes", "wheel_code": "wheel_codes",
                  "oem_configuration_code": "oem_configuration_codes"}
EQUIPMENT_STATES = {"confirmed", "unverified"}

# ISO 3779 / 49 CFR 565 (North America): transliteration, weights, year codes.
_TRANS = {**{str(d): d for d in range(10)}, **dict(zip("ABCDEFGH", range(1, 9))),
          **dict(zip("JKLMN", range(1, 6))), "P": 7, "R": 9, **dict(zip("STUVWXYZ", range(2, 10)))}
_WEIGHTS = (8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2)
_YEARS = "ABCDEFGHJKLMNPRSTVWXY123456789"


def vin_check_digit(vin):
    total = sum(_TRANS[c] * w for c, w in zip(vin, _WEIGHTS))
    r = total % 11
    return "X" if r == 10 else str(r)


def vin_model_year(vin):
    """Model year from position 10, disambiguated by position 7 (49 CFR 565.15)."""
    code = vin[9]
    if code not in _YEARS:
        raise ValueError("vin year code")
    base = 2010 if vin[6].isalpha() else 1980
    return base + _YEARS.index(code)


def _day(value):
    if not isinstance(value, str) or not DATE.fullmatch(value):
        raise ValueError("explicit ISO date required")
    return date.fromisoformat(value)


def _token(value):
    return isinstance(value, str) and bool(TOKEN.fullmatch(value))


def _resolved(value):
    return valid_text(value) and value.strip().casefold() not in UNRESOLVED


def canonical_digest(value):
    raw = json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False).encode("ascii")
    return hashlib.sha256(raw).hexdigest()


def load_scope(path=SCOPE):
    scope = json.loads(Path(path).read_text())
    if scope.get("schema") != SCOPE_SCHEMA or scope.get("approved") is not False or scope.get("production_eligible") is not False:
        raise ValueError("configuration scope invalid")
    models = scope.get("models")
    if not isinstance(models, list) or not models:
        raise ValueError("configuration scope models")
    out = {}
    for m in models:
        if set(m) != {"oem", "model_year", "model", "production_revision", "catalog_sha256", "status"}:
            raise ValueError("configuration scope entry")
        if not _token(m["production_revision"]):
            raise ValueError("configuration scope production revision")
        if m["catalog_sha256"] is not None and not SHA.fullmatch(m["catalog_sha256"]):
            raise ValueError("configuration scope catalog pin")
        if (m["catalog_sha256"] is None) != (m["status"] == "awaiting-authoritative-catalog"):
            raise ValueError("configuration scope status")
        key = (m["oem"], m["model_year"], m["model"], m["production_revision"])
        if key in out:
            raise ValueError("configuration scope duplicate revision")
        out[key] = m
    return out


def validate_catalog(catalog, today):
    keys = {"schema", "oem", "model_year", "model", "production_revision", "wmi", "source", "trims"}
    if not isinstance(catalog, dict) or set(catalog) != keys or catalog["schema"] != CATALOG_SCHEMA:
        raise ValueError("catalog shape")
    if not _token(catalog["production_revision"]):
        raise ValueError("catalog production revision")
    src = catalog["source"]
    if not isinstance(src, dict) or set(src) != {"kind", "document_sha256", "reviewer", "reviewed_on", "valid_through"}:
        raise ValueError("catalog source")
    if src["kind"] not in {"oem-order-guide", "oem-dealer-data-feed"} or not SHA.fullmatch(src["document_sha256"]) or not _token(src["reviewer"]):
        raise ValueError("catalog source authority")
    if _day(src["reviewed_on"]) > today or _day(src["valid_through"]) < today:
        raise ValueError("catalog review stale")
    # World manufacturer identifiers are copied from the catalog's own source
    # document, never from a table here, so a VIN from another maker cannot match.
    wmi = catalog["wmi"]
    if not isinstance(wmi, list) or not 1 <= len(wmi) <= 16 or len(set(wmi)) != len(wmi) or \
            not all(isinstance(w, str) and re.fullmatch(r"[A-HJ-NPR-Z0-9]{3}", w) for w in wmi):
        raise ValueError("catalog wmi")
    trims = catalog["trims"]
    if not isinstance(trims, dict) or not trims:
        raise ValueError("catalog trims")
    for name, t in trims.items():
        if not _resolved(name) or not isinstance(t, dict) or set(t) != set(CATALOG_FIELDS.values()) | {"exterior_visible_equipment", "non_exterior_equipment"}:
            raise ValueError("catalog trim shape")
        for field, plural in CATALOG_FIELDS.items():
            vals = t[plural]
            if not isinstance(vals, list) or not vals or len(set(map(str, vals))) != len(vals):
                raise ValueError("catalog list: " + plural)
            for v in vals:
                if v is None and field == "roof_paint_code":
                    continue
                if not _resolved(v):
                    raise ValueError("catalog code: " + plural)
        for key in ("exterior_visible_equipment", "non_exterior_equipment"):
            eq = t[key]
            if not isinstance(eq, list) or not all(_resolved(v) for v in eq) or len(set(eq)) != len(eq):
                raise ValueError("catalog equipment")
        if set(t["exterior_visible_equipment"]) & set(t["non_exterior_equipment"]):
            raise ValueError("catalog equipment listed as both visible and not visible")
    return catalog


def hold(reason, detail=None):
    out = {"verified": False, "reason": reason, "identity": None, "approved": False, "production_eligible": False}
    if detail is not None:
        out["detail"] = detail
    return out


def resolve_identity(bundle, current_date, catalogs=(), scope=None):
    """Return the exact identity for resolve_candidate, or a hold.

    catalogs: reviewed model code catalogs; each is matched to the scope by the
    SHA-256 of its canonical JSON, so an edited catalog no longer applies.
    """
    try:
        today = _day(current_date)
        scope = load_scope() if scope is None else scope
    except (ValueError, TypeError, OSError, json.JSONDecodeError):
        return hold("scope-or-date-invalid")
    keys = {"schema", "vin", "rooftop_id", "inventory_stay_id", "condition", "surface", "sources", "claims", "visible_equipment"}
    if not isinstance(bundle, dict) or set(bundle) != keys or bundle["schema"] != BUNDLE_SCHEMA:
        return hold("bundle-shape")
    vin = bundle["vin"]
    if not isinstance(vin, str) or not VIN.fullmatch(vin) or vin_check_digit(vin) != vin[8]:
        return hold("vin-invalid")
    if bundle["condition"] != "new" or bundle["surface"] != SURFACE or not _token(bundle["rooftop_id"]) or not _token(bundle["inventory_stay_id"]):
        return hold("not-new-retail-inventory")

    sources = {}
    if not isinstance(bundle["sources"], list) or not bundle["sources"] or len(bundle["sources"]) > 16:
        return hold("sources-missing")
    for s in bundle["sources"]:
        if not isinstance(s, dict) or set(s) != {"id", "kind", "document_sha256", "vin", "retrieved_on", "reviewer", "valid_through"}:
            return hold("source-shape")
        if not _token(s["id"]) or s["id"] in sources or s["kind"] not in AUTHORITATIVE | SUPPORTING:
            return hold("source-identity")
        if not SHA.fullmatch(str(s["document_sha256"])) or not _token(s["reviewer"]):
            return hold("source-evidence")
        if s["vin"] != vin:
            return hold("source-for-another-vin", s["id"])
        try:
            if _day(s["retrieved_on"]) > today or _day(s["valid_through"]) < today:
                return hold("source-stale", s["id"])
        except ValueError:
            return hold("source-dates")
        sources[s["id"]] = s
    if not any(s["kind"] in AUTHORITATIVE for s in sources.values()):
        return hold("no-authoritative-source")

    claims = bundle["claims"]
    if not isinstance(claims, list) or len(claims) > 256:
        return hold("claims-shape")
    by_field = {}
    for c in claims:
        if not isinstance(c, dict) or set(c) != {"field", "value", "source", "locator"} or c["field"] not in EXACT_IDENTITY:
            return hold("claim-shape")
        if c["source"] not in sources or not valid_text(c["locator"]):
            return hold("claim-unsourced", c.get("field"))
        by_field.setdefault(c["field"], []).append(c)

    identity, provenance = {}, {}
    for field in sorted(EXACT_IDENTITY - {"production_revision"}):
        cs = by_field.get(field, [])
        values = {json.dumps(c["value"]) for c in cs}
        if len(values) > 1:
            return hold("conflicting-evidence", field)
        backing = [c for c in cs if sources[c["source"]]["kind"] in FIELD_SOURCES[field]]
        if not backing:
            return hold("unsupported-field", field)
        v = backing[0]["value"]
        if field == "model_year":
            if type(v) is not int:
                return hold("field-unresolved", field)
        elif field == "roof_paint_code":
            if v is not None and not _resolved(v):
                return hold("field-unresolved", field)
        elif not _resolved(v):
            return hold("field-unresolved", field)
        identity[field] = v
        provenance[field] = sorted(c["source"] for c in backing)

    try:
        if vin_model_year(vin) != identity["model_year"]:
            return hold("vin-year-mismatch")
    except ValueError:
        return hold("vin-invalid")

    # The window sticker may state the production revision (for example a QX65
    # "MID-YEAR CHANGE"); otherwise the revision is the one pinned catalog that
    # lists this trim and factory model code. A model with any revision still
    # unpinned holds, because that revision could also list the code.
    stated = by_field.get("production_revision", [])
    if len({json.dumps(c["value"]) for c in stated}) > 1:
        return hold("conflicting-evidence", "production_revision")
    stated = [c for c in stated if sources[c["source"]]["kind"] in AUTHORITATIVE]
    if by_field.get("production_revision") and not stated:
        return hold("unsupported-field", "production_revision")
    if stated and not _token(stated[0]["value"]):
        return hold("field-unresolved", "production_revision")
    family = [e for k, e in scope.items() if k[:3] == (identity["oem"], identity["model_year"], identity["model"])]
    if not family:
        return hold("model-out-of-scope")
    if stated:
        family = [e for e in family if e["production_revision"] == stated[0]["value"]]
        if not family:
            return hold("production-revision-out-of-scope", stated[0]["value"])
    loaded = []
    for entry in family:
        catalog = None if entry["catalog_sha256"] is None else \
            next((c for c in catalogs if canonical_digest(c) == entry["catalog_sha256"]), None)
        if catalog is None:
            return hold("model-catalog-missing", identity["model"] + " " + entry["production_revision"])
        try:
            validate_catalog(catalog, today)
        except (ValueError, TypeError, KeyError):
            return hold("model-catalog-invalid")
        if (catalog["oem"], catalog["model_year"], catalog["model"], catalog["production_revision"]) != \
                (identity["oem"], identity["model_year"], identity["model"], entry["production_revision"]):
            return hold("model-catalog-invalid")
        loaded.append((entry, catalog))
    matches = [(e, c) for e, c in loaded if identity["trim"] in c["trims"] and
               identity["oem_configuration_code"] in c["trims"][identity["trim"]]["oem_configuration_codes"]]
    if len(matches) > 1:
        return hold("production-revision-ambiguous")
    if not matches:
        if not any(identity["trim"] in c["trims"] for _, c in loaded):
            return hold("trim-not-in-catalog")
        return hold("code-not-in-catalog", "oem_configuration_code")
    entry, catalog = matches[0]
    identity["production_revision"] = entry["production_revision"]
    provenance["production_revision"] = sorted(c["source"] for c in stated) or ["catalog:" + entry["catalog_sha256"]]
    if vin[:3] not in catalog["wmi"]:
        return hold("vin-manufacturer-not-in-catalog", vin[:3])
    trim = catalog["trims"][identity["trim"]]
    for field, plural in CATALOG_FIELDS.items():
        if identity[field] not in trim[plural]:
            return hold("code-not-in-catalog", field)

    # Exterior-visible equipment changes the appearance. A visible item that is
    # not confirmed by an authoritative source makes the appearance unknown.
    equipment = bundle["visible_equipment"]
    if not isinstance(equipment, list) or len(equipment) > 128:
        return hold("equipment-shape")
    confirmed, excluded, seen = [], [], set()
    for e in equipment:
        if not isinstance(e, dict) or set(e) != {"code", "state", "source"} or not _resolved(e["code"]) or e["state"] not in EQUIPMENT_STATES:
            return hold("equipment-shape")
        if e["code"] in seen or e["source"] not in sources:
            return hold("equipment-shape")
        seen.add(e["code"])
        code = e["code"]
        visible = code in trim["exterior_visible_equipment"]
        hidden = code in trim["non_exterior_equipment"]
        if not visible and not hidden:
            return hold("equipment-visibility-unknown", code)
        if e["state"] == "confirmed" and sources[e["source"]]["kind"] in AUTHORITATIVE:
            if visible:
                confirmed.append(code)
        elif visible:
            return hold("unverified-visible-equipment", code)
        else:
            excluded.append(code)
    return {"verified": True, "reason": "exact-authoritative-identity", "identity": identity,
            "visible_equipment": sorted(confirmed), "unverified_non_exterior_equipment": sorted(excluded),
            "provenance": provenance, "evidence_sha256": canonical_digest(bundle), "catalog_sha256": entry["catalog_sha256"],
            "approved": False, "production_eligible": False}


def registry_request(bundle, result, selected_plate_id, climate_profile):
    """The resolve_candidate request for a verified result; identity_verified is
    True only when this module verified it."""
    if not isinstance(result, dict) or result.get("verified") is not True:
        raise ValueError("identity not verified")
    return {"rooftop_id": bundle["rooftop_id"], "inventory_stay_id": bundle["inventory_stay_id"], "condition": "new",
            "identity_verified": True, "surface": SURFACE, "selected_plate_id": selected_plate_id,
            "climate_profile": climate_profile, "identity": dict(result["identity"])}

"""Offline trusted-catalog resolver for locked retail scenes; no delivery.

Registry, request, review evidence and current date must come from a trusted
operator/server, never directly from browser or renderer input. Evidence
digests identify external review records; they do not prove their authenticity.
No database writes, network access, approvals or production authorization.
"""
import hashlib
import json
import re
from datetime import date

from retail_scene_gate import OEM, SHA, TARGET, IDENTITY_KEYS, valid_text
from retail_artwork_retirement import legacy_digests, assert_new_render_digest, assert_new_scene_assets
from retail_locked_compositor import REVISION as LOCKED_REVISION, validate_pin, verify_locked_scene

SCHEMA = "mp-retail-master-registry-v1"
REVISION = "retail-oem-registry-v1"
SURFACE = "retail-inventory"
FALLBACK = "original-dealer-photography"
PROGRAMS = {"hyundai": "GDSI-2.0-bronze-shaped-sky", "infiniti": "IREDI",
            "nissan": "NREDI-2.0", "volkswagen": "White-Frame"}
CLIMATES = {"neutral", "northeast", "northern", "florida", "sun-belt"}
# production_revision separates midyear phases that can share a model year and,
# for some models, the factory model code (2027 vs 2027.5 QX80; QX65 midyear).
EXTRA_IDENTITY = {"body_style", "powertrain_code", "appearance_package_code",
                  "wheel_code", "oem_configuration_code", "production_revision"}
EXACT_IDENTITY = IDENTITY_KEYS | EXTRA_IDENTITY
ASSET_ROLES = {"source", "plate", "vehicle_layer", "shadow_layer", "composite"}
PLATE_KEYS = {"id", "surface", "oem", "architecture_program", "scope",
              "climate_profile", "revision", "width", "height", "plate_sha256",
              "pavement_start_y", "lighting_reference_sha256",
              "dimension_evidence_sha256", "rights_evidence_sha256",
              "review_evidence_sha256", "state", "valid_through"}
SCENE_KEYS = {"id", "surface", "plate_id", "identity", "plate_sha256",
              "lighting_reference_sha256", "asset_digests",
              "source_rights_evidence_sha256", "review_evidence_sha256",
              "state", "valid_through"}
REQUEST_KEYS = {"rooftop_id", "inventory_stay_id", "condition", "identity_verified",
                "surface", "selected_plate_id", "climate_profile", "identity"}
TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}")
DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")


def token(value):
    return isinstance(value, str) and bool(TOKEN.fullmatch(value))


def sha(value):
    return isinstance(value, str) and bool(SHA.fullmatch(value))


def day(value):
    if not isinstance(value, str) or not DATE.fullmatch(value):
        raise ValueError("explicit ISO date required")
    return date.fromisoformat(value)


def exact_identity(identity):
    if not isinstance(identity, dict) or set(identity) != EXACT_IDENTITY:
        raise ValueError("all exact OEM identity fields required")
    if not isinstance(identity["oem"], str) or identity["oem"] not in OEM:
        raise ValueError("unsupported OEM")
    if type(identity["model_year"]) is not int or not 1900 <= identity["model_year"] <= 2100:
        raise ValueError("model year")
    for k in EXACT_IDENTITY - {"oem", "model_year", "roof_paint_code"}:
        if not valid_text(identity[k]) or identity[k].casefold() in {"unknown", "unspecified", "n/a", "tbd"}:
            raise ValueError("unresolved identity: " + k)
    roof = identity["roof_paint_code"]
    if roof is not None and (not valid_text(roof) or roof.casefold() in {"unknown", "unspecified", "n/a", "tbd"}):
        raise ValueError("explicit roof paint code or authoritative null required")
    # Exact strings only; upstream canonical OEM codes must already be resolved.
    return tuple(identity[k] for k in sorted(EXACT_IDENTITY))


def plate_pin(row):
    return {"oem": row["oem"], "plate_sha256": row["plate_sha256"],
            "pavement_start_y": row["pavement_start_y"], "revision": LOCKED_REVISION}


def validate_state(row):
    if row.get("state") not in ("reviewed-candidate", "revoked"):
        raise ValueError("invalid registry state")
    day(row.get("valid_through"))


def validate_registry(registry):
    if not isinstance(registry, dict) or set(registry) != {"schema", "revision", "plates", "scenes"}:
        raise ValueError("registry shape")
    if registry["schema"] != SCHEMA or registry["revision"] != REVISION:
        raise ValueError("registry revision")
    if not isinstance(registry["plates"], list) or not isinstance(registry["scenes"], list) or len(registry["plates"]) > 2000 or len(registry["scenes"]) > 100000:
        raise ValueError("registry size")
    legacy_digests()  # Require the pinned policy even with an empty catalog.
    plates, scenes, plate_digests, scene_keys = {}, {}, set(), set()
    for row in registry["plates"]:
        if not isinstance(row, dict) or set(row) != PLATE_KEYS or not token(row["id"]) or row["id"] in plates:
            raise ValueError("plate identity")
        if row["surface"] != SURFACE or row["revision"] != LOCKED_REVISION or (row["width"], row["height"]) != TARGET or type(row["width"]) is not int or type(row["height"]) is not int:
            raise ValueError("plate surface or native geometry")
        oem = row["oem"]
        if not isinstance(oem, str) or oem not in PROGRAMS:
            raise ValueError("incorrect OEM facility program")
        program = row["architecture_program"]
        permitted = (PROGRAMS[oem], "INFINITI-global-retail-2023") if oem == "infiniti" else (PROGRAMS[oem],)
        if not isinstance(program, str) or program not in permitted:
            raise ValueError("incorrect OEM facility program")
        if not isinstance(row["climate_profile"], str) or row["climate_profile"] not in CLIMATES:
            raise ValueError("climate profile")
        scope = row["scope"]
        if not isinstance(scope, dict) or set(scope) != {"kind", "rooftop_id"}:
            raise ValueError("explicit plate scope required")
        if not ((scope["kind"] == "shared-illustrative" and scope["rooftop_id"] is None) or
                (scope["kind"] == "rooftop" and token(scope["rooftop_id"]))):
            raise ValueError("invalid plate scope")
        # Legacy INFINITI architecture must be a matching, authorized rooftop
        # reference, not the default shared illustrative master.
        if oem == "infiniti" and program == "IREDI" and scope["kind"] != "rooftop":
            raise ValueError("legacy INFINITI requires explicit rooftop scope")
        for key in ("plate_sha256", "lighting_reference_sha256", "dimension_evidence_sha256",
                    "rights_evidence_sha256", "review_evidence_sha256"):
            if not sha(row[key]):
                raise ValueError("missing plate evidence: " + key)
        if row["plate_sha256"] in plate_digests:
            raise ValueError("duplicate plate bytes; use one canonical master")
        validate_pin(plate_pin(row), oem)
        validate_state(row)
        if row["state"] == "reviewed-candidate":
            assert_new_render_digest(row["plate_sha256"])
        plate_digests.add(row["plate_sha256"])
        plates[row["id"]] = row
    for row in registry["scenes"]:
        if not isinstance(row, dict) or set(row) != SCENE_KEYS or not token(row["id"]) or row["id"] in scenes:
            raise ValueError("scene identity")
        if row["surface"] != SURFACE or not token(row["plate_id"]) or row["plate_id"] not in plates:
            raise ValueError("scene must reference a known retail master")
        plate = plates[row["plate_id"]]
        key = exact_identity(row["identity"])
        if row["identity"]["oem"] != plate["oem"] or row["plate_sha256"] != plate["plate_sha256"] or row["lighting_reference_sha256"] != plate["lighting_reference_sha256"]:
            raise ValueError("scene OEM, plate or lighting revision mismatch")
        assets = row["asset_digests"]
        if not isinstance(assets, dict) or set(assets) != ASSET_ROLES or not all(sha(v) for v in assets.values()) or len(set(assets.values())) != len(ASSET_ROLES) or assets["plate"] != plate["plate_sha256"]:
            raise ValueError("scene must pin five distinct asset roles")
        for k in ("source_rights_evidence_sha256", "review_evidence_sha256"):
            if not sha(row[k]):
                raise ValueError("missing scene evidence")
        validate_state(row)
        # Revoked historical scenes may remain in the ledger. Never choose
        # between two current reviewed candidates for the same identity.
        if row["state"] == "reviewed-candidate":
            assert_new_scene_assets(assets)
            selector = (row["plate_id"], key)
            if selector in scene_keys:
                raise ValueError("ambiguous exact scene")
            scene_keys.add(selector)
        scenes[row["id"]] = row
    return plates, scenes


def hold(reason):
    return {"match": False, "reason": reason, "fallback": FALLBACK,
            "approved": False, "production_eligible": False, "delivery_authorized": False}


def resolve_candidate(registry, request, current_date):
    """Returns only a review candidate; no URL, publication or entitlement."""
    try:
        today = day(current_date)
        plates, scenes = validate_registry(registry)
    except (ValueError, TypeError, KeyError, OSError):
        return hold("registry-or-date-invalid")
    if not isinstance(request, dict) or set(request) != REQUEST_KEYS:
        return hold("request-invalid")
    if request["condition"] != "new" or request["identity_verified"] is not True or request["surface"] != SURFACE:
        return hold("not-authoritative-new-retail-inventory")
    if not token(request["rooftop_id"]) or not token(request["inventory_stay_id"]) or not token(request["selected_plate_id"]):
        return hold("missing-inventory-or-plate-scope")
    try:
        key = exact_identity(request["identity"])
    except (ValueError, TypeError):
        return hold("vehicle-identity-incomplete")
    plate = plates.get(request["selected_plate_id"])
    if plate is None:
        return hold("no-selected-master")
    if plate["state"] != "reviewed-candidate" or day(plate["valid_through"]) < today:
        return hold("master-revoked-or-expired")
    if plate["oem"] != request["identity"]["oem"] or plate["climate_profile"] != request["climate_profile"]:
        return hold("master-oem-or-climate-mismatch")
    scope = plate["scope"]
    if scope["kind"] == "rooftop" and scope["rooftop_id"] != request["rooftop_id"]:
        return hold("wrong-rooftop-master")
    candidates = [row for row in scenes.values() if row["plate_id"] == plate["id"] and
                  row["state"] == "reviewed-candidate" and day(row["valid_through"]) >= today and
                  exact_identity(row["identity"]) == key]
    if len(candidates) != 1:
        return hold("no-current-exact-scene")
    scene = candidates[0]
    return {"match": True, "reason": "exact-review-candidate", "scene_id": scene["id"],
            "plate_id": plate["id"], "plate_pin": plate_pin(plate),
            "lighting_reference_sha256": plate["lighting_reference_sha256"],
            "expected_digests": dict(scene["asset_digests"]),
            "review_evidence_sha256": scene["review_evidence_sha256"],
            "source_rights_evidence_sha256": scene["source_rights_evidence_sha256"],
            "dimension_evidence_sha256": plate["dimension_evidence_sha256"],
            "plate_rights_evidence_sha256": plate["rights_evidence_sha256"],
            "plate_review_evidence_sha256": plate["review_evidence_sha256"],
            "rooftop_id": request["rooftop_id"], "inventory_stay_id": request["inventory_stay_id"],
            "illustrative": scope["kind"] == "shared-illustrative",
            "fallback": FALLBACK, "approved": False, "production_eligible": False,
            "delivery_authorized": False}


def review_digest(review):
    """Hash canonical JSON review evidence; not an authenticated attestation."""
    raw = json.dumps(review, sort_keys=True, ensure_ascii=True,
                     separators=(",", ":"), allow_nan=False).encode("ascii")
    return hashlib.sha256(raw).hexdigest()


def verify_candidate(registry, request, current_date, inputs, visual_review=None):
    """Re-resolve current catalog, then verify bytes and composition.

    Optional visual_review is a catalog-bound envelope containing the full OEM
    identity, lighting reference and locked-scene review. Authenticity of the
    trusted registry and its evidence must be established upstream.
    """
    match = resolve_candidate(registry, request, current_date)
    if not match["match"]:
        return match
    identity = {k: request["identity"][k] for k in IDENTITY_KEYS}
    locked_review = None
    try:
        if visual_review is not None:
            keys = {"registry_revision", "scene_id", "identity",
                    "lighting_reference_sha256", "locked_review"}
            if not isinstance(visual_review, dict) or set(visual_review) not in (keys, keys | {"photometry_evidence_sha256"}):
                raise ValueError("review envelope")
            if "photometry_evidence_sha256" in visual_review and not sha(visual_review["photometry_evidence_sha256"]):
                raise ValueError("invalid photometry evidence digest")
            if (visual_review["registry_revision"] != REVISION or
                visual_review["scene_id"] != match["scene_id"] or
                visual_review["identity"] != request["identity"] or
                visual_review["lighting_reference_sha256"] != match["lighting_reference_sha256"] or
                review_digest(visual_review) != match["review_evidence_sha256"]):
                raise ValueError("stale or substituted catalog review")
            locked_review = visual_review["locked_review"]
            if not isinstance(locked_review, dict):
                raise ValueError("locked review required")
        report = verify_locked_scene(identity, match["plate_pin"], inputs,
                                     match["expected_digests"], locked_review)
    except (ValueError, TypeError, KeyError, OverflowError):
        return hold("locked-scene-byte-or-review-mismatch")
    return {**match, "review_evidence_digest_matched": visual_review is not None,
            "technical_report": report}

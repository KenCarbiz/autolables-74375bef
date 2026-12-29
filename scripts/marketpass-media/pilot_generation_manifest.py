"""The owner-approved 12-image Inventory pilot: four background masters and
eight vehicle images, planned against the $20 + $40 authorizations.

The pilot runs as two independent batches, one per OEM, each with its own
share of the approvals (half of each), its own holds and its own plan, so a
hold that belongs to one OEM (the Tucson paint code, say) never delays the
other. The two shares add up to the approvals, so both batches together stay
inside $60.

Preparation only. Every item is listed with what holds it; nothing is ready,
so no plan admits anything. A clearly labelled what-if plan treats items as
ready to show the worst case stays inside the ceilings at the estimated
provider price. No provider is called and nothing is generated.
"""
import json
import re
import sys
from pathlib import Path

from generation_batch_plan import canonical_digest, plan

HERE = Path(__file__).resolve().parent
PREP = HERE / "photographic" / "out" / "inventory-pilot-prep-v1.json"
OUT = HERE / "out" / "pilot-generation-manifest-v1.json"
QX60_INTAKE = HERE / "evidence" / "infiniti-2027-qx60-5N1AL1F83VC332112.intake.json"
TUCSON_INTAKE = HERE / "evidence" / "hyundai-2026-tucson-5NMJECDE8TH818500.intake.json"

# Owner approvals 2026-12-15 16:22: backgrounds max $20 ($5 per plate, 12 attempts),
# vehicles max $40 ($5 per image), combined $60.
AUTHORIZATIONS = [
    {"id": "pilot-plates-2026-12-15", "kind": "plate", "max_total_cents": 2000, "max_per_attempt_cents": 500,
     "max_attempts_per_item": 3, "max_attempts_total": 12, "max_items": 4},
    {"id": "pilot-vehicles-2026-12-15", "kind": "vehicle", "max_total_cents": 4000, "max_per_attempt_cents": 500,
     "max_attempts_per_item": 3, "max_attempts_total": 24, "max_items": 8},
]

# Planning price per attempt: at or above estimateMaxCents() in
# services/marketpass-generation-providers/openai-image-provider.mjs for the
# worst priced quality, the longest prompt and the reference counts below (the
# provider test enforces this). Unconfirmed until the provider's calculator or a
# zero-spend quote confirms it.
# Model candidates and what keeps each out of the pilot, mirroring pilotReadiness()
# in openai-image-provider.mjs (the provider test enforces equality). The primary
# is a dated snapshot so the model cannot change under an approved plan.
MODEL_CANDIDATES = [
    {"model": "gpt-image-2.5-sunburst-2026-09-08", "role": "primary",
     "why": "custom 1920x1440 and 1920x1280 sizes documented in both the guide and the API reference; dated snapshot",
     "readiness_blockers": ["price-not-on-official-pricing-page", "tokens-per-image-unconfirmed"]},
    {"model": "gpt-image-2.6-sunburst", "role": "alternate",
     "why": "published token rates; no dated snapshot listed and the API reference does not list custom sizes for it",
     "readiness_blockers": ["no-dated-snapshot-pinned", "custom-size-support-conflicts-in-openai-docs", "tokens-per-image-unconfirmed"]},
]
PRICE_ESTIMATE = {"provider": "openai", "model": MODEL_CANDIDATES[0]["model"], "candidates": MODEL_CANDIDATES,
                  "cents_per_attempt": {"plate": 75, "vehicle": 80}, "basis": "estimate-unconfirmed",
                  "reference_policy": {"max_references_plate": 1, "max_references_vehicle": 2,
                                       "rule": "a plate takes at most its architecture reference; a vehicle at most its plate and one OEM reference"}}

OEMS = ("infiniti", "hyundai")

# Evidence that clears holds, the registered configuration digest per VIN and
# the architecture references the plate runner may send, all recorded in one
# committed file so the manifest digest, and through it the frozen prompts and
# every plan, bind them. Empty until Ken supplies the evidence.
STATE = HERE / "pilot-evidence-state-v1.json"
# Every evidence digest in the state names a committed file here (<sha256> or
# <sha256>.<ext>) whose bytes hash to it: the order guide page, the door-jamb
# photo, the reviewer's grant record, OpenAI's confirmation, and so on.
EVIDENCE_STORE = HERE / "evidence" / "pilot-state"
# Holds that are the same for every item and may be cleared once for all ("*").
WILDCARD_HOLDS = ("provider-model-not-ready", "staging-not-activated")
CONDITION_HOLD = "vehicle-condition-unknown"
CONDITION_NEW = "condition: new"
UNKNOWN_CONDITION = {"value": None, "source": "dealer inventory record not supplied; a window sticker does not show whether the unit is new, used or CPO"}
# Holds the controller and the runner enforce at run time rather than through
# evidence: Ken's authorization of the exact plan, and the approved plate a
# vehicle is composed on.
RUNTIME_HOLDS = ("generation-execution-authorization", "plate-not-yet-approved")
SHA_RE = re.compile(r"[0-9a-f]{64}")


def _prefix(hold):
    return hold.split(":", 1)[0]


def _evidence_present(digest, store):
    import hashlib
    store = Path(store)
    for f in [store / digest] + sorted(store.glob(digest + ".*")):
        if f.is_file() and hashlib.sha256(f.read_bytes()).hexdigest() == digest:
            return True
    return False


def load_state(state=None, *, allow_synthetic=False, evidence_store=None):
    st = state if state is not None else json.loads(STATE.read_text())
    store = evidence_store or EVIDENCE_STORE
    if set(st) != {"schema", "standing", "cleared", "registered_configurations", "authorized_references"} \
            or st["schema"] != "mp-pilot-evidence-state-v1":
        raise ValueError("evidence state shape")
    for c in st["cleared"]:
        if set(c) != {"item", "hold", "evidence_sha256", "recorded_by", "note"} or not SHA_RE.fullmatch(str(c["evidence_sha256"])) \
                or not isinstance(c["recorded_by"], str) or not c["recorded_by"].strip() or c["hold"] in RUNTIME_HOLDS:
            raise ValueError("cleared hold entry")
        if c["recorded_by"].startswith("synthetic") and not allow_synthetic:
            raise ValueError("synthetic evidence outside a test")
        if c["hold"] == CONDITION_HOLD and c["note"].strip() != CONDITION_NEW:
            raise ValueError("vehicle condition: only a dealer inventory record that shows the unit as new clears this hold; "
                             "used and CPO units keep the dealer's actual photograph")
        if c["item"] == "*" and c["hold"] not in WILDCARD_HOLDS:
            raise ValueError("only " + ", ".join(WILDCARD_HOLDS) + " may be cleared for every item")
        if not allow_synthetic and not _evidence_present(c["evidence_sha256"], store):
            raise ValueError("cleared hold evidence is not in the evidence store: " + c["evidence_sha256"])
    for vin, sha in st["registered_configurations"].items():
        if not re.fullmatch(r"[A-HJ-NPR-Z0-9]{17}", vin) or not SHA_RE.fullmatch(str(sha)):
            raise ValueError("registered configuration entry")
        if not allow_synthetic and not _evidence_present(sha, store):
            raise ValueError("registered configuration record is not in the evidence store: " + sha)
    if set(st["authorized_references"]) != set(OEMS) or not all(isinstance(v, list) and all(SHA_RE.fullmatch(str(x)) for x in v)
                                                                 for v in st["authorized_references"].values()):
        raise ValueError("authorized references")
    return st


def condition_of(item_id, vehicle, state):
    for c in state["cleared"]:
        if c["item"] == item_id and c["hold"] == CONDITION_HOLD:
            return {"value": "new", "source": "dealer inventory record " + c["evidence_sha256"]}
    return vehicle["vehicle_condition"]


def open_holds(item_id, holds, state):
    cleared = {(c["item"], c["hold"]) for c in state["cleared"]}
    return [h for h in holds if _prefix(h) not in RUNTIME_HOLDS
            and (item_id, _prefix(h)) not in cleared and ("*", _prefix(h)) not in cleared]

# Each batch runs in this order and stops at the first failed condition. The
# canary is one plate attempt whose billed tokens are compared with the
# per-attempt ceiling before anything else is sent.
STAGES = [
    {"stage": "canary", "sends": "one attempt of the straight-on plate",
     "continue_only_if": ["the answer was accepted (completed, request id, PNG of the asked size)",
                          "billed cents at or below half the per-attempt planning price",
                          "the ledger entry reconciles with the provider usage in the answer"]},
    {"stage": "plates", "sends": "remaining plate attempts within the batch's plate share",
     "continue_only_if": ["the independent reviewer certifies each plate against its 4:3 spec and its 3:2 crop",
                          "Ken approves each plate for production use"]},
    {"stage": "vehicles", "sends": "vehicle images referencing only that batch's approved plates",
     "continue_only_if": ["each image passes automated QC under the pinned profile",
                          "the independent reviewer certifies it against the real-render acceptance checklist",
                          "Ken approves it; it then becomes eligible for Inventory only"]},
]


def _share(auth, oem, parts=2):
    a = dict(auth)
    a["id"] = auth["id"] + "." + oem
    for k in ("max_total_cents", "max_attempts_total", "max_items"):
        assert auth[k] % parts == 0, k
        a[k] = auth[k] // parts
    return a


POSES = {"signature": {"steering_outer_deg": 0.0, "steering_inner_deg": 0.0},
         "sport": {"steering_outer_deg": 15.0, "steering_inner_deg": None}}


COMMON_HOLDS = ["provider-model-not-ready: OpenAI confirms the model's price, custom-size support and tokens per image (see price_estimate.candidates)",
                "generation-execution-authorization: Ken separately authorizes executing this batch",
                "staging-not-activated: hosted migrations applied and live mode enabled under their own authorizations"]


# A plate is shot with exactly the vehicle camera and is certified by the
# independent reviewer, so both precede its first attempt. Neither depends on
# any vehicle or on the other OEM.
PLATE_HOLDS = ["camera-calibration-uncertified: independent reviewer certifies the camera targets",
               "reviewer-not-provisioned: a named independent reviewer holds an active grant"]


def _intake(path):
    return json.loads(path.read_text())


def vehicles():
    qx, tu = _intake(QX60_INTAKE), _intake(TUCSON_INTAKE)
    prep = json.loads(PREP.read_text())["specification"]["sport"]["per_vehicle"]
    return [
        {"key": "qx60", "vin": qx["transcription"]["vin"], "title": qx["transcription"]["title"], "oem": "infiniti",
         "document_sha256": qx["document"]["sha256"], "classification": qx["document"]["classification"],
         "printed": {"model_code": qx["derived_without_catalog"]["mdl_parts"]["model_code_candidate"],
                     "paint_code": qx["derived_without_catalog"]["mdl_parts"]["paint_code_candidate"],
                     "exterior": qx["transcription"]["ext"], "interior": qx["transcription"]["int"],
                     "option_tokens": qx["derived_without_catalog"]["opt_tokens"],
                     "wheels": qx["transcription"]["standard_wheels"]},
         "sport_inner_deg": prep["qx60"]["inner_deg"],
         "paint_verification": {"status": "printed-on-oem-sticker", "code": qx["derived_without_catalog"]["mdl_parts"]["paint_code_candidate"],
                                "name_printed": qx["transcription"]["ext"],
                                "discrepancies": ["premium paint option: sticker OPT carries E09 at $900; hosted provider decode lists E10 at $695; "
                                                  "research registry describes E09 as super-premium. Order guide decides."]},
         "vehicle_condition": dict(UNKNOWN_CONDITION),
         "holds": ["vehicle-condition-unknown: the dealer inventory record must show the unit as new before factory artwork is generated",
                   "model-catalog-missing: 2027 QX60 order guide (codes 84217, E09, C03, L11, S55, wheel and powertrain)",
                   "independent-review: reviewer confirms the transcription"]},
        {"key": "tucson", "vin": tu["transcription"]["vin"], "title": tu["transcription"]["title"], "oem": "hyundai",
         "document_sha256": tu["document"]["sha256"], "classification": tu["document"]["classification"],
         "printed": {"model_code": tu["transcription"]["model"], "paint_code": None, "exterior": tu["transcription"]["ext"],
                     "interior": tu["transcription"]["int_seat"], "wheels": tu["transcription"]["standard_wheels"]},
         "sport_inner_deg": prep["tucson"]["inner_deg"],
         "paint_verification": {
             "status": "unverified",
             "evidence": [
                 {"source": "OEM window sticker 5NMJECDE8TH818500", "authority": "oem-window-sticker", "code": None, "name": "PHANTOM BLACK"},
                 tu["third_party_decodes"][0],
                 {"source": "owner Hyundai paint research list (2026-12-15)", "authority": "research", "code": "S3B",
                  "name": "Phantom Black", "scope": "researched 2027 Santa Fe, Santa Fe Hybrid and Santa Cruz only"},
                 {"source": "third-party paint catalogs (handoff and touch-up retailers)", "authority": "research",
                  "codes": ["BN", "MJB", "NKA", "S3", "9417"], "note": "aliases and retailer numbers; not OEM codes"}],
             "discrepancies": [
                 "no OEM document for this VIN prints a paint code",
                 "the only VIN-specific code (S3B) is third-party at 0.83 confidence",
                 "the decoder names it Phantom Black Pearl; the OEM sticker prints PHANTOM BLACK",
                 "the owner list scopes S3B to Santa Fe, Santa Fe Hybrid and Santa Cruz, not the 2026 Tucson"],
             "needed": "a photo of the paint code on the driver door-jamb label of this vehicle, or the Hyundai build record or 2026 Tucson order guide"},
         "vehicle_condition": dict(UNKNOWN_CONDITION),
         "holds": ["vehicle-condition-unknown: the dealer inventory record must show the unit as new before factory artwork is generated",
                   "paint-code-unverified (see paint_verification)",
                   "model-catalog-missing: 2026 Tucson order guide (TC7AAL9AWDAS, paint, interior, wheel and powertrain codes)",
                   "independent-review: reviewer confirms the transcription"]},
    ]


def build(state=None, *, allow_synthetic=False, evidence_store=None):
    state = load_state(state, allow_synthetic=allow_synthetic, evidence_store=evidence_store)
    prep = json.loads(PREP.read_text())
    masters = {m["id"]: m for m in prep["5_master_specs"]}
    plate_items, plates = [], []
    for oem in ("infiniti", "hyundai"):
        for version in ("straight-on", "angled"):
            master = masters[f"{oem}-inventory-{version}-inventory-oem-signature-4x3"]
            crop = masters[f"{oem}-inventory-{version}-inventory-oem-signature-3x2"]
            spec_sha = canonical_digest(master)
            top = (master["canvas"][1] - crop["canvas"][1]) // 2
            horizon_residual = abs(master["horizon_y_fraction"] * master["canvas"][1] - top
                                   - crop["horizon_y_fraction"] * crop["canvas"][1])
            pid = f"plate-{oem}-{version}"
            plates.append({"id": pid, "oem": oem, "background_version": version, "generate": master["id"],
                           "canvas": master["canvas"], "spec_sha256": spec_sha, "camera": master["camera"],
                           "derived_without_generation": {"id": crop["id"], "canvas": crop["canvas"], "crop_top_px": top,
                                                          "spec_sha256": canonical_digest(crop),
                                                          "horizon_residual_px": round(horizon_residual, 3),
                                                          "rule": "centred 80 px crop of the approved 4:3 master; the crop's horizon differs from the 3:2 spec by the residual shown, so each crop is certified against its own 3:2 spec (QC placement tolerance) at zero cost before use"},
                           "holds": ["architecture-reference-missing: authorized " + ("IREDI" if oem == "infiniti" else "GDSI")
                                     + " elevation or signage reference for the rooftop"] + PLATE_HOLDS + COMMON_HOLDS})
            plates[-1]["open_holds"] = open_holds(pid, plates[-1]["holds"], state)
            plate_items.append({"kind": "plate", "id": pid, "oem": oem, "spec_sha256": spec_sha,
                                "status": "held" if plates[-1]["open_holds"] else "ready"})
    vehicle_items, images = [], []
    for v in vehicles():
        for pose, steer in POSES.items():
            inner = v["sport_inner_deg"] if pose == "sport" else steer["steering_inner_deg"]
            for profile in ("3x2", "4x3"):
                master = masters[f"infiniti-inventory-straight-on-inventory-oem-signature-{profile}"]
                spec = {"vin": v["vin"], "pose": pose, "device_profile": f"inventory-oem-signature-{profile}",
                        "canvas": master["canvas"], "camera": {k: master["camera"][k] for k in
                                                               ("yaw_deg_from_head_on", "camera_height_m", "lens_equivalent_mm",
                                                                "pitch_deg", "roll_deg", "distance_m", "shift")},
                        "steering": {"outer_deg": steer["steering_outer_deg"], "inner_deg": inner,
                                     "rule": "Ackermann right turn; rears aligned; body yaw unchanged"},
                        "evidence_document_sha256": v["document_sha256"]}
                iid = f"vehicle-{v['key']}-{pose}-{profile}"
                spec_sha = canonical_digest(spec)
                images.append({"id": iid, "oem": v["oem"], "spec": spec, "spec_sha256": spec_sha,
                               "plate_reference": f"plate-{v['oem']}-straight-on", "vehicle_condition": condition_of(iid, v, state),
                               "holds": v["holds"] + ["camera-calibration-uncertified: independent reviewer certifies the camera targets",
                                                      "emblem-artwork-missing: authorized " + v["oem"].upper() + " emblem and model lettering artwork with licence in photographic/oem-emblem-registry-v1.json",
                                                      "plate-not-yet-approved: plate-" + v["oem"] + "-straight-on"] + COMMON_HOLDS})
                images[-1]["open_holds"] = open_holds(iid, images[-1]["holds"], state)
                vehicle_items.append({"kind": "vehicle", "id": iid, "oem": v["oem"], "spec_sha256": spec_sha,
                                      "status": "held" if images[-1]["open_holds"] else "ready"})
    holds_by_id = {i["id"]: {_prefix(h) for h in i["holds"]} for i in plates + images}
    for c in state["cleared"]:
        if c["item"] != "*" and c["hold"] not in holds_by_id.get(c["item"], set()):
            raise ValueError(f"cleared hold {c['hold']} is not a hold of {c['item']}")
    vins = {v["vin"] for v in vehicles()}
    if not set(state["registered_configurations"]) <= vins:
        raise ValueError("registered configuration for a VIN outside the pilot")
    price = {"provider": PRICE_ESTIMATE["provider"], "model": PRICE_ESTIMATE["model"],
             "source_sha256": canonical_digest(PRICE_ESTIMATE), "cents_per_attempt": PRICE_ESTIMATE["cents_per_attempt"]}
    strip = lambda items: [{k: v for k, v in i.items() if k != "oem"} for i in items]
    every = plate_items + vehicle_items
    actual = plan(strip(every), AUTHORIZATIONS, price)
    what_if = plan(strip([dict(i, status="ready") for i in every]), AUTHORIZATIONS, price)
    holds_of = {i["id"]: i["holds"] for i in plates + images}
    batches = {}
    for oem in OEMS:
        mine = [i for i in every if i["oem"] == oem]
        auths = [_share(a, oem) for a in AUTHORIZATIONS]
        b_actual = plan(strip(mine), auths, price)
        b_what_if = plan(strip([dict(i, status="ready") for i in mine]), auths, price)
        batches[oem] = {"items": [i["id"] for i in mine], "authorizations": auths, "stages": STAGES,
                        "independent_of": [o for o in OEMS if o != oem],
                        "batch_holds": sorted({h for i in mine for h in holds_of[i["id"]]}),
                        "oem_specific_holds": sorted({h for i in mine for h in holds_of[i["id"]]} - set(COMMON_HOLDS)),
                        "plan": b_actual,
                        "what_if_all_ready": {"label": "illustration only; not an authorization", "items": len(b_what_if["items"]),
                                              "worst_case_cents": b_what_if["worst_case_cents"], "totals": b_what_if["totals"],
                                              "plan_sha256": b_what_if["plan_sha256"]}}
    body = {"schema": "mp-pilot-generation-manifest-v2", "approved_scope": "4 background masters ($20) + 8 vehicle images ($40) = $60",
            "standing": "preparation only: nothing generated, dispatched or spent; real dispatch disabled",
            "vehicles": vehicles(), "plates": plates, "vehicle_images": images,
            "price_estimate": PRICE_ESTIMATE, "plan": actual, "batches": batches,
            "authorized_references": state["authorized_references"],
            "registered_configurations": state["registered_configurations"],
            "evidence_state": {"cleared": state["cleared"], "runtime_holds": list(RUNTIME_HOLDS),
                               "rule": "an item enters a plan only when it has no open holds; runtime holds are enforced by the controller and the runner"},
            "what_if_all_ready": {"label": "illustration only; not an authorization", "items": len(what_if["items"]),
                                  "worst_case_cents": what_if["worst_case_cents"], "totals": what_if["totals"],
                                  "plan_sha256": what_if["plan_sha256"]}}
    assert len(plates) == 4 and len(images) == 8
    assert state["cleared"] or actual["items"] == []
    assert what_if["worst_case_cents"] <= 6000 and len(what_if["items"]) == 12
    assert all((state["cleared"] or b["plan"]["items"] == []) and len(b["what_if_all_ready"]["totals"]) == 2 for b in batches.values())
    assert sum(b["what_if_all_ready"]["worst_case_cents"] for b in batches.values()) <= 6000
    return {**body, "manifest_sha256": canonical_digest(body)}


def main(argv=None):
    out = build()
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"manifest_sha256": out["manifest_sha256"], "plates": len(out["plates"]),
                      "vehicle_images": len(out["vehicle_images"]), "admitted": len(out["plan"]["items"]),
                      "what_if_worst_case_cents": out["what_if_all_ready"]["worst_case_cents"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

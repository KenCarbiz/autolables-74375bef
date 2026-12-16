"""The owner-approved 12-image Inventory pilot: four background masters and
eight vehicle images, planned against the $20 + $40 authorizations.

Preparation only. Every item is listed with what holds it; nothing is ready,
so the plan admits nothing. A second, clearly labelled what-if plan treats all
twelve as ready to show the worst case stays inside the ceilings at the
estimated provider price. No provider is called and nothing is generated.
"""
import json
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
PRICE_ESTIMATE = {"provider": "openai", "model": "gpt-image-2.5-sunburst",
                  "cents_per_attempt": {"plate": 75, "vehicle": 80}, "basis": "estimate-unconfirmed",
                  "reference_policy": {"max_references_plate": 1, "max_references_vehicle": 2,
                                       "rule": "a plate takes at most its architecture reference; a vehicle at most its plate and one OEM reference"}}

POSES = {"signature": {"steering_outer_deg": 0.0, "steering_inner_deg": 0.0},
         "sport": {"steering_outer_deg": 15.0, "steering_inner_deg": None}}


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
         "holds": ["model-catalog-missing: 2027 QX60 order guide (codes 84217, E09, C03, L11, S55, wheel and powertrain)",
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
         "holds": ["paint-code-unverified (see paint_verification)",
                   "model-catalog-missing: 2026 Tucson order guide (TC7AAL9AWDAS, paint, interior, wheel and powertrain codes)",
                   "independent-review: reviewer confirms the transcription"]},
    ]


def build():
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
                                     + " elevation or signage reference for the rooftop",
                                     "plate-production-authorization: owner authorizes the plate batch (approved ceiling $20)",
                                     "provider-not-selected"]})
            plate_items.append({"kind": "plate", "id": pid, "spec_sha256": spec_sha, "status": "held"})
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
                               "holds": v["holds"] + ["camera-calibration-uncertified: independent reviewer certifies the camera targets",
                                                      "provider-not-selected"]})
                vehicle_items.append({"kind": "vehicle", "id": iid, "spec_sha256": spec_sha, "status": "held"})
    price = {"provider": PRICE_ESTIMATE["provider"], "model": PRICE_ESTIMATE["model"],
             "source_sha256": canonical_digest(PRICE_ESTIMATE), "cents_per_attempt": PRICE_ESTIMATE["cents_per_attempt"]}
    actual = plan(plate_items + vehicle_items, AUTHORIZATIONS, price)
    what_if = plan([dict(i, status="ready") for i in plate_items + vehicle_items], AUTHORIZATIONS, price)
    body = {"schema": "mp-pilot-generation-manifest-v1", "approved_scope": "4 background masters ($20) + 8 vehicle images ($40) = $60",
            "standing": "preparation only: nothing generated, dispatched or spent; real dispatch disabled",
            "vehicles": vehicles(), "plates": plates, "vehicle_images": images,
            "price_estimate": PRICE_ESTIMATE, "plan": actual,
            "what_if_all_ready": {"label": "illustration only; not an authorization", "items": len(what_if["items"]),
                                  "worst_case_cents": what_if["worst_case_cents"], "totals": what_if["totals"],
                                  "plan_sha256": what_if["plan_sha256"]}}
    assert len(plates) == 4 and len(images) == 8 and actual["items"] == []
    assert what_if["worst_case_cents"] <= 6000 and len(what_if["items"]) == 12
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

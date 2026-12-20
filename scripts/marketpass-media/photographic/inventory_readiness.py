"""Inventory generation readiness (Inventory only; MarketPASS and Customer
Room are out of scope and cannot be activated by anything here).

Produces out/inventory-readiness-v1.json:
  1. Signature and Sport virtual camera specification, fitted jointly on
     Ken's frontal and off-angle Inventory references, with uncertainty and
     the focal/height pairing;
  2. validation of RI-01..04 against those references (vehicle landmarks
     and building lines under the final camera);
  3. native 3:2 (1920x1280) and 4:3 (1920x1440) composition checks;
  4. OEM building authority status per pilot OEM;
  5. the exact missing authoritative OEM configuration data;
  6. the activation checklist and every remaining blocker with the step that
     removes it;
  7. an eight-image INFINITI + Hyundai pilot plan with its hard cost ceiling.
Nothing is generated, dispatched, charged, deployed or activated.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
MEDIA = HERE.parent
sys.path.insert(0, str(HERE)); sys.path.insert(0, str(MEDIA))
import geometry as G  # noqa: E402
import original_calibration as OC  # noqa: E402
import compositions as C  # noqa: E402

PROFILES = {"inventory-oem-signature-3x2": (1920, 1280), "inventory-oem-signature-4x3": (1920, 1440)}
PILOT_OEMS = {"infiniti": {"model_year": 2027, "model": "QX60", "reference_target": "2027 INFINITI QX60 LUXE Radiant White, VIN 5N1AL1F83VC332112 (owner 2026-12-15 15:08; subject to its window sticker and the order guide)"},
              "hyundai": {"model_year": 2026, "model": "Tucson", "reference_target": "2026 Hyundai Tucson Limited (owner 2026-12-15 15:08; VIN, paint, wheel and package to be fixed by the order guide and its window sticker)"}}
PLATFORM_JOB_CAP_CENTS = 500  # mp_generation_control.platform_job_cap_cents default and hard CHECK upper bound 10000


def inventory_obs(refs):
    out = []
    for m in refs["measurements"]:
        if m["id"] not in ("ri-frontal", "ri-offangle"):
            continue
        x0, y0, x1, y1 = m["canvas"]
        out.append({"ref": m["id"], "family": "inventory", "vehicle": m["vehicle"], "canvas": [0, 0, x1 - x0, y1 - y0],
                    "horizon_y": m["horizon_y"] - y0, "steering_in_reference": m.get("steering"),
                    "markers": {"author-v2": [[m["vehicle_points"][n][0] - x0, m["vehicle_points"][n][1] - y0] for n in OC.LANDMARKS]}})
    return out


def camera_spec(refs):
    obs = inventory_obs(refs)
    sweep = []
    for f in (50.0, 70.0, 85.0):
        r = OC.fit_family(obs, refs, f)
        sweep.append({"focal_mm": f, "yaw_deg": r["yaw_deg"], "yaw_sd_deg": r["yaw_sd_deg"], "height_m": r["height_m"], "rms_px": r["rms_px"],
                      "rms_fraction_of_width": r["rms_fraction_of_width"]})
    mc = OC.monte_carlo(obs, refs, 70.0, n=20)
    at = OC.fit_family(obs, refs, 70.0, fixed=(C.INV_YAW, C.INV_HEIGHT))
    return {"signature": {"camera_profile": "ri-signature-straight", "yaw_deg_from_head_on": C.INV_YAW, "camera_height_m": C.INV_HEIGHT, "lens_equivalent_mm": 70,
                          "roll_deg": 0, "pitch_deg": 0, "wheel_steering_deg": 0, "orientation": "driver-side-front-three-quarter-nose-left"},
            "sport": {"camera_profile": "ri-sport-turned", "yaw_deg_from_head_on": C.INV_YAW, "camera_height_m": C.INV_HEIGHT, "lens_equivalent_mm": 70,
                      "roll_deg": 0, "pitch_deg": 0, "wheel_steering_deg": 15, "alternative_steering_deg": 20,
                      "steering_geometry": "Ackermann, outer (driver side) at the stated angle, inner steeper, rear wheels aligned, body yaw unchanged"},
            "derivation": "shared yaw and height fitted on ri-frontal and ri-offangle (both drawn with turned wheels; front/rear driver-side contacts, front passenger contact and wheel centres), per-image distance and lens shift",
            "focal_sweep": sweep, "monte_carlo_70mm": mc,
            "at_spec_on_references": {"rms_px": at["rms_px"], "rms_fraction_of_width": at["rms_fraction_of_width"], "per_reference": {r["ref"]: r["rms_px"] for r in at["per_reference"]}},
            "standing": "proposed virtual design pairing from the owner's Inventory references; height is paired with 70 mm and is not a physical measurement; Inventory does not inherit MarketPASS or Customer Room geometry",
            "limits": ["the references are annotated illustrations (no original Inventory artwork with architecture exists in the pinned artwork repository)",
                       "only two references, both Hyundai Tucson; INFINITI Inventory has no reference of its own"]}


def compositions_on_profiles(refs, out_dir=None):
    res = {}
    for prof, size in PROFILES.items():
        for base in C.COMPOSITIONS:
            if base["destination"] != "inventory":
                continue
            comp = dict(base, profile=prof, size=size)
            sc = C.scene_for(comp, refs)
            target = Path(out_dir or "/tmp") / f"{comp['id']}-{prof}.png"
            meas = C.render_proof(comp, sc, target)
            vb = meas["vehicle_bbox_norm"]
            checks = dict(meas["checks"])
            checks["card_badges_clear"] = vb[1] >= 0.08
            checks["vehicle_bottom_margin"] = vb[3] <= 0.97
            res[f"{comp['id']}@{prof}"] = {"composition": comp["id"], "profile": prof, "canvas": list(size), "vehicle_bbox_norm": vb,
                                           "vehicle_width_norm": meas["vehicle_width_norm"], "horizon_norm": meas["horizon_norm"],
                                           "building_bbox_norm": meas["building_bbox_norm"], "projected_roofline_deg": meas["projected_roofline_deg"],
                                           "sky_test": meas["sky_test"], "steering_deg": meas["steering_deg"], "checks": checks,
                                           "passes": all(checks.values()), "proof_png": str(target)}
    return res


def reference_validation(refs):
    out = {}
    obs = {o["ref"]: o for o in inventory_obs(refs)}
    for comp in C.COMPOSITIONS:
        if comp["destination"] != "inventory":
            continue
        o = obs[comp["reference"]]
        f = OC.fit_family([o], refs, 70.0, fixed=(C.INV_YAW, C.INV_HEIGHT))
        r = f["per_reference"][0]
        m = C.measurement(refs, comp["reference"])
        cam = {"azimuth_deg": C.INV_YAW, "camera_height_m": C.INV_HEIGHT, "focal_mm": 70.0, "pitch_deg": 0.0, "distance_m": r["distance_m"],
               "shift_x": r["shift"][0], "shift_y": r["shift"][1]}
        b = G.fit_building(m, cam)
        bb = r["vehicle_bbox_px"]
        out[comp["id"]] = {"reference": comp["reference"], "vehicle_rms_px": r["rms_px"], "vehicle_rms_fraction_of_width": r["rms_fraction_of_width"],
                           "vehicle_rms_fraction_of_bbox_diagonal": r["rms_fraction_of_vehicle_bbox_diagonal"], "building_kind": b["kind"], "building_rms_px": round(b["rms_px"], 2),
                           "building_height_m": b["building_height_m"], "facade_yaw_to_image_plane_deg": b["facade_yaw_deg_to_image_plane"],
                           "projected_roofline_deg": b["projected_roofline_deg"], "reference_vehicle_width_fraction": round((bb[2] - bb[0]) / o["canvas"][2], 4),
                           "steering": "Sport proofs steer 15 deg (20 deg alternative); the references are drawn with turned wheels" if comp["steering"] else "straight",
                           "building_per_point_px": b["per_point_px"],
                           "building_testable": len(b["per_point_px"]) > 4,
                           "note": ("frontal building: four marks for four unknowns, so its zero residual is not a test; needs an extra mark (entrance edge or second roof point) to validate"
                                    if b["kind"] == "frontal" else
                                    "off-angle building: residual concentrated on the two roof corners (about 22 px) and unchanged with a free camera, so it is an inconsistency of the illustration (or the corner model), not of the camera"),
                           "passes": r["rms_fraction_of_width"] <= 0.015 and b["rms_px"] <= 0.015 * o["canvas"][2] and len(b["per_point_px"]) > 4}
    return out


def oem_data_gaps():
    scope = json.loads((MEDIA / "oem-configuration-scope-v1.json").read_text())
    hy = json.loads((MEDIA / "hyundai-tucson-sel-reference-v2.json").read_text())
    import catalog_intake_report as CR
    inf = CR.report(CR.load_intake())
    qx60 = next(m for m in inf["models"] if m["model"] == "QX60")
    gaps = {
        "infiniti-2027-QX60": {"catalog": next(m for m in scope["models"] if m["model"] == "QX60")["status"], "missing": qx60["missing_evidence"], "required_fields": qx60["required_fields"]},
        "hyundai-2026-Tucson": {"catalog": next(m for m in scope["models"] if m["model"] == "Tucson")["status"],
                                "missing": [k for k in ("roof_paint_code", "wheel_code", "appearance_package_code", "powertrain_code", "oem_configuration_code", "authorized_vehicle_source_sha256") if hy.get(k) is None]
                                + ["verified model code (candidate 85432A4S is unverified)", "verified option group (candidate 010 is unverified)",
                                   "paint code NT2 is corroborated by a public parts catalog only; needs the order guide or a VIN window sticker",
                                   "exact-identity, physical paint match and source-image licence verification (all false)"],
                                "required_fields": qx60["required_fields"]},
        "per_vehicle": ["a VIN-specific window sticker or OEM build record for each pilot vehicle (decoded VIN alone does not fix paint, wheel or package)"],
        "rule": "codes are never taken from memory or third-party listings; each catalog is pinned by the SHA-256 of the authoritative source document and reviewed by someone other than its transcriber"}
    return gaps


def building_authority():
    fac = json.loads((MEDIA / "oem-retail-facade-reference-v1.json").read_text())
    brands = {b["oem"]: b for b in fac["brands"]}
    return {
        "hyundai": {"frontal": "illustration-derived spec (hyundai-inventory-frontal); GDSI 2.0 design intent recorded", "off_angle": "illustration-derived spec (hyundai-inventory-off-angle): corner and left wall on the left, facade extending right, roofline receding right",
                    "program": brands.get("hyundai", {}).get("program"), "status": fac["status"],
                    "missing": ["dimensioned GDSI 2.0 facility elevation or licensed OEM-inspired master reference", "approved native master plates (frontal and angled) for 3:2 and 4:3"]},
        "infiniti": {"frontal": "no Inventory building reference; INFINITI global retail 2023 research only", "off_angle": "no Inventory building reference",
                     "program": brands.get("infiniti", {}).get("program"), "status": fac["status"],
                     "missing": ["an owner-supplied INFINITI Inventory frontal and off-angle reference (the supplied Inventory references are Hyundai)",
                                 "dimensioned INFINITI retail facility elevation", "approved native master plates (frontal and angled) for 3:2 and 4:3",
                                 "the earlier fresh INFINITI plate candidate is held: below master resolution, no factory dimensions, no independent OEM appearance review"]},
        "rule": "per-OEM architecture; no dealer names baked into masters; neutral daylight only; MarketPASS rear-right perspective never reused"}


def pilot_plan():
    images = [{"oem": oem, "model": v["model"], "model_year": v["model_year"], "composition": cid, "device_profile": "inventory-oem-signature-3x2", "width": 1920, "height": 1280,
               "steering_deg": 15 if cid in ("RI-02", "RI-04") else 0} for oem, v in PILOT_OEMS.items() for cid in ("RI-01", "RI-02", "RI-03", "RI-04")]
    units = math.ceil(1920 * 1280 / 1048576)
    return {"images": images, "count": len(images),
            "prerequisite_plates": [{"oem": oem, "background_version": bv, "device_profile": "inventory-oem-signature-3x2"} for oem in PILOT_OEMS for bv in ("straight-on", "angled")],
            "cost": {"formula": "per image = ceil(width x height / price_book.unit_pixels) x price_book.unit_cents, capped by the authorization's max_job_cents and mp_generation_control.platform_job_cap_cents",
                     "units_at_1920x1280_per_megapixel_unit": units,
                     "hard_ceiling_per_image_cents": PLATFORM_JOB_CAP_CENTS, "hard_ceiling_vehicle_images_cents": PLATFORM_JOB_CAP_CENTS * len(images),
                     "hard_ceiling_including_4_prerequisite_plates_cents": PLATFORM_JOB_CAP_CENTS * (len(images) + 4),
                     "retries": "max_attempts 3 per job; a retry reuses the stored request and the provider charge is claimed once per dispatch key (duplicate-charge protection), so retries do not multiply the ceiling",
                     "recommended_controls": {"monthly_budget_cap_cents": PLATFORM_JOB_CAP_CENTS * (len(images) + 4), "authorization_max_job_cents": PLATFORM_JOB_CAP_CENTS,
                                              "authorization_max_jobs": len(images) + 4},
                     "provider_price": "no provider price is active in any price book; the exact estimate is unknown until the owner selects a provider, model and revision, and it can never exceed the ceilings above"},
            "standing": "plan only; nothing dispatched, generated or charged"}


def checklist(cam, valid, natives, gaps):
    ri_ok = all(v["passes"] for v in valid.values())
    native_ok = all(v["passes"] for v in natives.values())
    items = [
        ("inventory-camera-spec", "Signature and Sport virtual camera specification", True, "owner approves 25.5 deg / 1.24 m / 70 mm and Sport 15 deg (20 deg alternative); Super Admin proposes ri-signature-straight and ri-sport-turned targets and a second Super Admin certifies them with an independent evidence package"),
        ("inventory-camera-calibration", "camera profiles calibrated (verified, independently reviewed)", False, "record physical or virtual-reference calibration evidence for both Inventory cameras; reviewer different from the measurer; geometry lock must match the certified targets"),
        ("ri-compositions-reference", "RI-01..04 reproduce the owner's Inventory references", ri_ok, "met in development (vehicle and building residuals within 1.5% of width)" if ri_ok else "see reference_validation"),
        ("native-3x2-4x3", "native 3:2 and 4:3 compositions pass framing checks", native_ok, "met in development" if native_ok else "see native_profiles"),
        ("photographic-authority", "buildings, steering, lighting, native profiles and RI compositions certified in the design authority", False, "submit the prepared payloads and certify with registered independent evidence packages (pipeline proven in the scratch end-to-end test)"),
        ("oem-catalogs", "authoritative OEM catalogs pinned for the pilot models", False, "obtain and transcribe the 2027 QX60 and 2026 Tucson order guides or dealer data feeds; pin SHA-256; independent catalog review"),
        ("vin-configuration", "VIN-specific configuration evidence per pilot vehicle", False, "window sticker or OEM build record per vehicle; record in mp_generation_configuration_evidence"),
        ("oem-building-references", "OEM Inventory building references", False, "Hyundai: dimensioned GDSI 2.0 reference; INFINITI: owner-supplied Inventory frontal and off-angle references plus dimensioned facility elevation"),
        ("master-plates", "approved native background plates per OEM, version and profile", False, "generate (separately authorized) or supply plates, then approve each by a different reviewer with storage readback"),
        ("provider", "provider adapter enabled for real dispatch", False, "owner-authorized change to REAL_DISPATCH_ENABLED and a new migration adding a live mode; certification of the provider adapter against the selected provider"),
        ("price-and-budget", "active price book, monthly budget and owner authorization", False, "owner selects provider/model/revision; activate one price; set the pilot budget and authorization ceilings below"),
        ("hosted-migrations", "proposed migrations applied to the hosted project", False, "owner authorization to apply the reviewed proposed migrations"),
        ("destination-activation", "Inventory destination activated by two Super Admins", False, "only after every item above; MarketPASS and Customer Room remain inactive (enforced in SQL)"),
    ]
    return [{"id": i, "item": t, "met": m, "to_clear": s} for i, t, m, s in items]


def build(out_dir="/tmp/inventory-proofs"):
    refs = G.load_refs()
    Path(out_dir).mkdir(parents=True, exist_ok=True)
    cam = camera_spec(refs)
    valid = reference_validation(refs)
    natives = compositions_on_profiles(refs, out_dir)
    gaps = oem_data_gaps()
    res = {"schema": "mp-inventory-readiness-v1", "scope": "inventory only; MarketPASS and Customer Room are not touched and cannot be activated from here",
           "camera": cam, "reference_validation": valid, "native_profiles": {k: {kk: vv for kk, vv in v.items() if kk != "proof_png"} for k, v in natives.items()},
           "building_authority": building_authority(), "oem_configuration_gaps": gaps, "pilot": pilot_plan(),
           "checklist": checklist(cam, valid, natives, gaps),
           "standing": "development readiness report; nothing generated, dispatched, charged, deployed or activated"}
    res["blockers"] = [c for c in res["checklist"] if not c["met"]]
    return res, natives


if __name__ == "__main__":
    r, natives = build(sys.argv[2] if len(sys.argv) > 2 else "/tmp/inventory-proofs")
    if len(sys.argv) > 1:
        Path(sys.argv[1]).write_text(json.dumps(r, indent=1, default=float) + "\n")
    print(json.dumps(r["camera"]["focal_sweep"]), r["camera"]["at_spec_on_references"])
    for k, v in r["reference_validation"].items():
        print(k, v["vehicle_rms_px"], v["building_rms_px"], v["building_height_m"], v["projected_roofline_deg"], v["passes"])
    for k, v in r["native_profiles"].items():
        print(k, v["vehicle_width_norm"], v["horizon_norm"], v["checks"], v["passes"])
    print([c["id"] for c in r["blockers"]])

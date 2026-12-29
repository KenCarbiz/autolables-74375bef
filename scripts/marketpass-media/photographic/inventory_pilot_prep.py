"""Inventory pilot preparation (owner directive 2026-12-15 14:21).

Builds, without generating artwork, dispatching a provider or spending:
  1. the exact OEM catalog and per-VIN document request for the 2027 INFINITI
     QX60 and the 2026 Hyundai Tucson;
  2. an inventory of the OEM evidence already supplied (repository, pinned
     artwork repository, uploads, and a read-only aggregate of the hosted
     records captured on 2026-12-15);
  3. the two Inventory camera calibration evidence packages, from reproducible
     virtual-reference captures that an independent solver re-derives;
  4. a validation of the Inventory architectural references against a real
     dimension (OEM signage) instead of the annotated geometry alone;
  5. frontal and off-angle background master specifications for INFINITI and
     Hyundai at native 3:2 and 4:3;
  6. a provider selection and cost comparison for the pilot;
  7. the Inventory activation checklist.

Usage: python3 inventory_pilot_prep.py [out_json] [capture_dir]
"""
import hashlib
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

import compositions as C
import geometry as G
import inventory_readiness as IR

HERE = Path(__file__).parent
MEDIA = HERE.parent
REPO = MEDIA.parent.parent
NATIVE = {"inventory-oem-classic-3x2": (1920, 1280), "inventory-oem-classic-4x3": (1920, 1440),
          "inventory-oem-signature-3x2": (1920, 1280), "inventory-oem-signature-4x3": (1920, 1440)}
CAMERAS = {"ri-signature-straight": "RI-01", "ri-sport-turned": "RI-02"}
MEASURER = "claude-photographic-engine"
SUN_ANGULAR_DIAMETER_DEG = 0.53


def canonical(v):
    return json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False)


def sha(v):
    return hashlib.sha256(canonical(v).encode("ascii")).hexdigest()


def r(x, n=6):
    return float(round(float(x), n))


# --------------------------------------------------------------------------- 1
CATALOG_FIELDS = [
    ("model_code", "OEM model code for every grade and drivetrain", "binds a VIN to one configuration; selects body and wheelbase geometry"),
    ("grade", "trim/grade names and grade codes", "grade-specific exterior trim (grille, badging, lower fascia, window surround)"),
    ("drivetrain_code", "drivetrain codes (FWD/AWD as printed)", "badging and ride height where they differ"),
    ("exterior_paint", "every exterior paint code with its printed name and the grades it is valid on", "body colour of the generated vehicle"),
    ("roof_two_tone", "two-tone/roof paint codes and the grades they are valid on", "roof colour; two-tone combinations are separate codes"),
    ("wheel", "wheel codes with size, design name and finish per grade", "wheel design, diameter and finish"),
    ("tire", "tire size per wheel code", "sidewall height in the render"),
    ("appearance_packages", "packages and options that change the exterior, with codes", "dark/chrome trim, roof rails, illuminated emblems, running boards"),
    ("exterior_accessories", "port- and dealer-installed exterior accessories with codes (splash guards, rails, crossbars)", "visible accessories; interior-only items are excluded"),
    ("visibility_flag", "for every option: exterior-visible or not", "only exterior-visible codes enter the configuration digest"),
    ("orderability", "valid and invalid combinations (paint x grade x package)", "refuses impossible configurations"),
    ("wmi_and_vin_pattern", "world manufacturer identifiers and model-year/plant characters printed in the guide", "cross-checks the per-VIN document"),
    ("revision", "order guide revision and valid-through date", "pins the catalog; a later revision is a new catalog"),
]


def catalog_request(hosted):
    models = {
        "infiniti-2027-QX60": {
            "oem": "INFINITI", "model_year": 2027, "model": "QX60",
            "authoritative_documents": ["2027 INFINITI QX60 retailer order guide (Harte INFINITI retailer access), original file",
                                        "or the INFINITI dealer configuration data feed export covering the 2027 QX60"],
            "grades_to_cover": "every grade in the guide; hosted provider decodes show PURE, LUXE, SPORT and AUTOGRAPH",
            "cross_check_only": hosted["infiniti-2027-QX60"]["provider_decoded_paints"],
            "known_inconsistency": "the provider decode reports the same grade as AWD on some VINs and 4WD on others; the order guide settles drivetrain naming",
        },
        "hyundai-2026-Tucson": {
            "oem": "Hyundai", "model_year": 2026, "model": "Tucson",
            "authoritative_documents": ["2026 Hyundai Tucson dealer order guide (from a Hyundai retailer), original file",
                                        "or a licensed vehicle configuration data feed covering the 2026 Tucson with OEM option codes"],
            "grades_to_cover": "every grade in the guide, gasoline and hybrid separately; hosted provider decodes show SEL and XRT",
            "cross_check_only": hosted["hyundai-2026-Tucson"]["provider_decoded_paints"],
            "open_items_from_research": ["model code 85432A4S (seen on one dealer-hosted sticker) is unverified",
                                         "option group 010 (third-party label) is unverified",
                                         "Hampton Gray NT2 is corroborated by a parts catalog and one provider decode, not by an OEM document"],
        },
    }
    for m in models.values():
        m["fields"] = [{"field": f, "required": d, "drives": why} for f, d, why in CATALOG_FIELDS]
    return {
        "models": models,
        "per_vehicle": {
            "document": "OEM window sticker (Monroney) as the original PDF or a full-resolution scan; OEM build record only where the sticker is unavailable",
            "pilot_vehicles": {
                "infiniti": {"count": 1, "selected": {"vin": "5N1AL1F83VC332112", "grade": "LUXE", "paint": "QBE Radiant White (provider decode, to be confirmed)",
                                                      "by": "owner 2026-12-15 15:08", "subject_to": "its OEM window sticker and the 2027 QX60 order guide"},
                             "alternatives_from_active_inventory": hosted["infiniti-2027-QX60"]["pilot_candidates"][1:]},
                "hyundai": {"count": 1, "selected": {"vin": None, "grade": "Limited", "by": "owner 2026-12-15 15:08",
                                                     "subject_to": "a VIN with its OEM window sticker and the 2026 Tucson order guide; no active Tucson in the hosted inventory"}},
            },
            "must_show": ["full VIN", "model code", "exterior paint code and name", "interior code", "every installed option and package with code",
                          "wheel and tire description", "assembly plant", "the printed date or document number"],
        },
        "acceptance": ["original file kept; SHA-256 recorded at intake",
                       "one person transcribes into the import_oem_evidence.py catalog format; a different person reviews every row against the original",
                       "the reviewed catalog's canonical SHA-256 is pinned in oem-configuration-scope-v1.json and mp_generation_oem_catalogs",
                       "provider decodes, dealer listings and third-party labels are cross-checks only and never a source"],
        "send_to": "Ken (INFINITI order guide via Harte INFINITI); Hyundai order guide and Tucson sticker from a Hyundai retailer contact of Ken's choosing",
    }


# --------------------------------------------------------------------------- 2
def supplied_evidence():
    snap = json.loads((HERE / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    return {
        "repository": {
            "oem_window_stickers_or_build_records_for_pilot_models": [],
            "related": ["data/window-sticker-reference/binding-crosswalk.json: Figma layout handoff of a 2026 QX60 SPORT AWD window sticker; sample text deliberately excluded, so it carries no codes",
                        "scripts/marketpass-media/hyundai-tucson-sel-reference-v2.json: public research for a 2026 Tucson SEL (NT2, candidate 85432A4S, candidate 010), all unverified",
                        "scripts/marketpass-media/infiniti-2027-catalog-intake-v1.json: intake structure; every authoritative source not supplied"]},
        "pinned_artwork_repository": {"commit": "48be5ade", "oem_documents": [],
                                      "note": "9 INFINITI OEM exterior reference images (2027 QX65 and QX80, no QX60); their file names carry model codes and paint codes that are not a catalog"},
        "uploads_this_session": {"oem_documents": [], "content": "7 annotated design illustrations (camera geometry references), no OEM documents"},
        "hosted_records": snap,
        "conclusion": ["no OEM window sticker, build record or order guide for the 2027 QX60 or the 2026 Tucson has been supplied anywhere; nothing is requested twice",
                       "the hosted stickers are regenerated records decoded by a VIN provider (verification_status PROVIDER_DECODED), not OEM documents; they are useful to choose pilot VINs and to cross-check codes",
                       "the hosted oem-stickers storage bucket holds no object for any of these VINs"],
    }


# --------------------------------------------------------------------------- 3
def wheel_points(veh, steer):
    wa = C.wheel_angles(steer, veh) if steer else {"front_driver": 0.0, "front_passenger": 0.0, "rear_driver": 0.0, "rear_passenger": 0.0}
    wb, tr, rad = veh["wheelbase_m"], veh["track_m"], veh["tyre_radius_m"]
    pts = {}
    for name, x, y in (("front_driver", wb / 2, tr / 2), ("front_passenger", wb / 2, -tr / 2), ("rear_driver", -wb / 2, tr / 2), ("rear_passenger", -wb / 2, -tr / 2)):
        a = math.radians(-wa[name])
        h = np.array([math.cos(a), math.sin(a), 0.0])
        c = np.array([x, y, rad])
        pts[f"{name}_centre"] = c
        pts[f"{name}_contact"] = np.array([x, y, 0.0])
        pts[f"{name}_rim_fore"] = c + rad * h
        pts[f"{name}_rim_aft"] = c - rad * h
    return pts, wa


def capture_points(veh, steer):
    pts, wa = wheel_points(veh, steer)
    L, W, H, fo = veh["length_m"], veh["width_m"], veh["height_m"], veh["front_overhang_m"]
    xf, xr = veh["wheelbase_m"] / 2 + fo, veh["wheelbase_m"] / 2 + fo - L
    for xs, x in (("front", xf), ("rear", xr)):
        for ys, y in (("driver", W / 2), ("passenger", -W / 2)):
            for zs, z in (("ground", 0.0), ("roof", H)):
                pts[f"box_{xs}_{ys}_{zs}"] = np.array([x, y, z])
    for i, gx in enumerate(np.arange(-8.0, 8.01, 2.0)):
        for j, gy in enumerate(np.arange(-8.0, 8.01, 2.0)):
            pts[f"grid_{i}_{j}"] = np.array([gx, gy, 0.0])
    return pts, wa


def solve_camera(pts3, uv, W, H):
    """Recover the camera from the capture alone, starting far from the truth."""
    names = list(pts3)
    X = np.array([pts3[n] for n in names]); U = np.array([uv[n] for n in names])

    def cam_of(p):
        return {"azimuth_deg": p[0], "camera_height_m": p[1], "distance_m": p[2], "focal_mm": p[3], "pitch_deg": p[4], "shift_x": p[5], "shift_y": p[6]}

    def res(p):
        try:
            return (G.project(cam_of(p), X, W, H) - U).ravel()
        except ValueError:
            return np.full(U.size, 1e6)
    def res_safe(p):
        out = res(p)
        if out[0] == 1e6:
            raise ValueError("behind camera")
        return out
    with np.errstate(over="ignore", invalid="ignore"):
        x, _, _ = G.lm(res_safe, [35.0, 0.9, 12.0, 50.0, 2.0, 0.0, 0.0], iters=600)
    for _ in range(8):  # Gauss-Newton polish with central differences
        f0 = res(x)
        J = np.empty((f0.size, x.size))
        for i in range(x.size):
            e = 1e-5 * max(1.0, abs(x[i])); a = x.copy(); b = x.copy(); a[i] += e; b[i] -= e
            J[:, i] = (res(a) - res(b)) / (2 * e)
        x = x - np.linalg.lstsq(J, f0, rcond=None)[0]
    f = res(x)
    rms = float(np.sqrt(np.mean(f.reshape(-1, 2) ** 2 @ np.ones(2))))
    return cam_of(x), rms


def ground_homography(cam, W, H):
    K, R, c = G.camera_matrices(cam, W, H)
    P = K @ np.hstack([R, (-R @ c).reshape(3, 1)])
    Hg = P[:, [0, 1, 3]]
    Hi = np.linalg.inv(Hg)
    return [float(f"{v:.6g}") for v in (Hi / Hi[2, 2]).ravel()]


def penumbra_px(cam, W, H, elev_deg, edge_height_m=0.45):
    """Contact-shadow softness: penumbra of a sun of finite size cast by the lower body edge."""
    blur_m = edge_height_m * math.tan(math.radians(SUN_ANGULAR_DIAMETER_DEG)) / math.sin(math.radians(elev_deg))
    a = G.project(cam, [[0.0, 0.0, 0.0], [blur_m, 0.0, 0.0]], W, H)
    return r(float(np.linalg.norm(a[1] - a[0])), 2)


def safe_area(sc, uv_body, W, H):
    q = C.facade_quads(sc["building_fit"]["kind"], sc["building"], sc["arch_row"])
    sign = G.project(sc["camera"], q["signage"], W, H)
    x0, y0 = uv_body[:, 0].min() / W, uv_body[:, 1].min() / H
    x1, y1 = uv_body[:, 0].max() / W, uv_body[:, 1].max() / H
    clip = lambda v: min(max(v, 0.0), 1.0)
    box = lambda a, b, c, d: [r(clip(a), 4), r(clip(b), 4), r(clip(c) - clip(a), 4), r(clip(d) - clip(b), 4)]
    out = {"vehicle_box": box(x0, y0, x1, y1), "text_overlay_box": [0.0, 0.0, 1.0, 0.08],
           "crop_guard_box": box(x0 - 0.02, y0 - 0.02, x1 + 0.02, y1 + 0.02)}
    out["logo_exclusion_box"] = box(sign[:, 0].min() / W, sign[:, 1].min() / H, sign[:, 0].max() / W, sign[:, 1].max() / H)
    return out


def capture_for(cam_id, comp_id, profile, size, refs, lighting, capture_dir):
    base = next(c for c in C.COMPOSITIONS if c["id"] == comp_id)
    comp = dict(base, profile=profile, size=size)
    sc = C.scene_for(comp, refs)
    # The published scene fixes the camera on a coarse grid, so the capture is
    # defined by these values rather than by the last bits of a fit.
    cam = {k: round(float(v), 4 if k == "distance_m" else 5) for k, v in sc["camera"].items()}
    sc = dict(sc, camera=cam)
    veh, (W, H) = sc["vehicle"], size
    steer = comp["steering"]
    pts, wa = capture_points(veh, steer)
    uv = {n: G.project(cam, [p], W, H)[0] for n, p in pts.items()}
    scene = {"schema": "mp-inventory-virtual-reference-capture-v1", "camera_profile": cam_id, "composition": comp_id, "native_profile": profile,
             "canvas": [W, H], "camera": {k: r(v, 6) for k, v in cam.items()}, "vehicle": {k: v for k, v in veh.items() if isinstance(v, (int, float, str))},
             "wheel_angles_deg": {k: r(v, 4) for k, v in wa.items()}, "lighting": lighting,
             "points_vehicle_frame": {n: [r(c, 6) for c in p] for n, p in pts.items()},
             "conventions": "vehicle origin midway between axle centres on the ground; +X nose, +Y driver side, +Z up; 36 mm sensor width; pinhole, pitch with lens shift; image origin top-left"}
    scene_sha = sha(scene)
    capture = {n: [r(u[0], 3), r(u[1], 3)] for n, u in uv.items()}
    capture_sha = sha({"scene_sha256": scene_sha, "projected_px": capture})
    solved, rms = solve_camera(pts, {n: np.array(v) for n, v in capture.items()}, W, H)
    recovered = {"azimuth_deg": solved["azimuth_deg"], "camera_height_m": solved["camera_height_m"], "focal_mm": solved["focal_mm"], "pitch_deg": solved["pitch_deg"]}
    err = {"azimuth_deg": abs(solved["azimuth_deg"] - cam["azimuth_deg"]), "camera_height_m": abs(solved["camera_height_m"] - cam["camera_height_m"]),
           "focal_mm": abs(solved["focal_mm"] - cam["focal_mm"]), "pitch_deg": abs(solved["pitch_deg"] - cam.get("pitch_deg", 0.0))}
    if capture_dir:
        img = Image.new("RGB", (W, H), (248, 248, 246)); d = ImageDraw.Draw(img)
        for n, u in uv.items():
            col = (150, 150, 150) if n.startswith("grid") else (20, 60, 200) if n.startswith("box") else (200, 40, 40)
            d.ellipse([u[0] - 3, u[1] - 3, u[0] + 3, u[1] + 3], fill=col)
        hy = H / 2 + cam.get("shift_y", 0.0) * H
        d.line([0, hy, W, hy], fill=(0, 160, 0), width=1)
        d.text((16, 16), f"VIRTUAL REFERENCE CAPTURE - KNOWN GEOMETRY - {cam_id} {profile} - not artwork", fill=(0, 0, 0))
        Path(capture_dir).mkdir(parents=True, exist_ok=True)
        img.save(Path(capture_dir) / f"{cam_id}-{profile}.png")
    K, R, c = G.camera_matrices(cam, W, H)
    body = np.array([p for n, p in pts.items() if n.startswith("box_")])
    ub = G.project(cam, body, W, H)
    contacts = np.array([uv[n] for n in ("front_driver_contact", "rear_driver_contact", "front_passenger_contact", "rear_passenger_contact")])
    image_x = R[0]
    vehicle_yaw = math.degrees(math.atan2(abs(R[2][0]), abs(R[0][0])))
    values = {"camera_height_m": r(cam["camera_height_m"], 4), "camera_yaw_deg": r(cam["azimuth_deg"], 4), "camera_pitch_deg": r(cam.get("pitch_deg", 0.0), 4),
              "focal_length_mm": r(cam["focal_mm"], 4), "vehicle_yaw_deg": r(vehicle_yaw, 4), "steering_deg": r(steer, 4),
              "vehicle_anchor_x": r(contacts[:, 0].mean() / W, 4), "vehicle_ground_y": r(contacts[:, 1].mean() / H, 4),
              "vehicle_length_fraction": r((ub[:, 0].max() - ub[:, 0].min()) / W, 4),
              "ground_plane": ground_homography(cam, W, H), "horizon_y": r((K[1][2] - K[1][1] * math.tan(math.radians(cam.get("pitch_deg", 0.0)))) / H, 4),
              "shadow": {"azimuth_deg": r(((lighting["sunAzimuthDeg"] + 180) % 360) - 180, 3), "elevation_deg": r(lighting["sunElevationDeg"], 3),
                         "softness_px": r(penumbra_px(cam, W, H, lighting["sunElevationDeg"]), 1)},
              "reflection": {"reflectance": r(lighting["reflection"], 3), "falloff_px": r(0.25 * (ub[:, 1].max() - ub[:, 1].min()), 1)}}
    return {"scene": scene, "scene_sha256": scene_sha, "capture_sha256": capture_sha, "values": values, "safe_area": safe_area(sc, ub, W, H),
            "independent_resolve": {"method": "Levenberg-Marquardt from a far start (35 deg, 0.9 m, 12 m, 50 mm) then Gauss-Newton polish, all seven camera parameters free",
                                    "recovered": {k: r(v, 6) for k, v in recovered.items()}, "abs_error": {k: float(f"{v:.3e}") for k, v in err.items()},
                                    "rms_px": float(f"{rms:.3e}"), "reproduces": all(v < 1e-3 for v in err.values()) and rms < 0.01,
                                    "tolerance": "within 0.001 deg / m / mm and 0.01 px RMS; the capture is published at 0.001 px"},
            "image_x_axis": [r(v, 6) for v in image_x]}


def evidence_digest(caps):
    return sha({k: {"scene_sha256": v["scene_sha256"], "capture_sha256": v["capture_sha256"], "values": v["values"], "safe_area": v["safe_area"]} for k, v in caps.items()})


def camera_packages(refs, capture_dir):
    light = next(x for x in json.loads((HERE / "out" / "authority-proposals-v1.json").read_text())["lighting"] if x["subject"] == "inventory-neutral-daylight")["spec"]
    out = {}
    measurements = []
    for cam_id, comp_id in CAMERAS.items():
        caps = {p: capture_for(cam_id, comp_id, p, s, refs, light, capture_dir) for p, s in NATIVE.items()}
        lead = caps["inventory-oem-signature-3x2"]
        evidence = evidence_digest(caps)
        method = f"virtual-reference-capture of {comp_id} at 25.5 deg / 1.24 m / 70 mm ({'Ackermann 15 deg outer' if cam_id == 'ri-sport-turned' else 'straight wheels'}); values set exactly in the published scene and re-derived by an independent solver"
        for field, value in lead["values"].items():
            measurements.append({"camera": cam_id, "field": field, "value": value, "status": "estimated", "method_kind": "virtual-reference-capture",
                                 "scene_sha256": lead["scene_sha256"], "measured_by": MEASURER, "method": method})
        for p, cap in caps.items():
            measurements.append({"camera": cam_id, "field": "safe_area", "native_profile": p, "value": cap["safe_area"], "status": "estimated",
                                 "method_kind": "virtual-reference-capture", "scene_sha256": cap["scene_sha256"], "measured_by": MEASURER, "method": method})
        out[cam_id] = {"composition": comp_id, "evidence_sha256": evidence,
                       "captures": {p: {k: v for k, v in c.items() if k != "scene"} | {"scene_points": len(c["scene"]["points_vehicle_frame"])} for p, c in caps.items()},
                       "all_reproduce": all(c["independent_resolve"]["reproduces"] for c in caps.values()),
                       "status": "complete package; every value estimated until a reviewer other than the measurer re-runs this module, compares the evidence digest and signs",
                       "to_verify": [f"re-run python3 scripts/marketpass-media/photographic/inventory_pilot_prep.py and confirm evidence_sha256 {evidence}",
                                     "flip each measurement to status verified with evidence_sha256, reviewed_by (not the measurer) and reviewed_on",
                                     "camera-calibration.mjs registration() then emits mp_generation_record_calibration; the geometry lock accepts only the certified 25.5 / 1.24 / 70 targets"]}
    return out, measurements


def evaluate_with_tool(measurements):
    tmp = Path("/tmp/inventory-camera-measurements.json"); tmp.write_text(json.dumps(measurements))
    js = ("import {loadInputs, validateSpec, evaluate, evidencePacket} from './camera-calibration.mjs';"
          "import {readFileSync} from 'node:fs';"
          "const {spec, contract, native} = loadInputs(); validateSpec(spec, contract, native);"
          f"const m = JSON.parse(readFileSync('{tmp}', 'utf8')); const e = evaluate(spec, m);"
          "console.log(JSON.stringify({errors: e.errors, cameras: e.cameras.filter((c) => c.id.startsWith('ri-')).map((c) => ({id: c.id, complete: c.complete, missing: c.missing, states: [...new Set(c.fields.map((f) => f.state))]})), packet: evidencePacket(spec, m)}));")
    res = subprocess.run(["node", "--input-type=module", "-e", js], cwd=MEDIA, capture_output=True, text=True, check=True)
    return json.loads(res.stdout)


# --------------------------------------------------------------------------- 4
EMBLEM_MARKS = {
    "source": "Dealership_Camera_Geometry_Spec_Sheet-1.png (sha256 f2300ba1...), RI-G01 and RI-G02 tiles; marked by eye at 4x zoom; estimates",
    "real_dimension": {"value_m": 0.8128, "what": "Hyundai GDSI emblem height 32 in, as specified for the Rockwall (TX) 2022 project",
                       "standing": "project-specific per oem-retail-facade-reference-v1.json; a real dimension, not a universal standard"},
    "ri-frontal": {"emblem_height_px": 22.5, "facade_height_px_at_emblem": 162.0},
    "ri-offangle": {"emblem_height_px": 25.75, "facade_height_px_at_emblem": 168.5},
}


def architecture_validation(refs):
    valid = IR.reference_validation(refs)
    out = {"what_exists": {
        "inventory_architecture_originals_in_pinned_repository": 0,
        "annotated_illustrations": ["ref-grid-b RI-G01 frontal and RI-G02 off-angle tiles (Hyundai GDSI)"],
        "hyundai_gdsi_plate_and_composite_originals": {"sha256": ["d294495a42c2f339346fbb9ef2cf19b5bd7c9f2c96ca24b185c3c53b1672c8ee",
                                                                  "3c79ede48e34cc0f20df883665c0872adbf2a9ce2a1f113d97621c9ab65fd39c"],
                                                       "state": "hashes recorded in hyundai-gdsi-pilot-evidence-01.json; bytes not present in this session or any repository"},
        "infiniti_inventory_originals": "none; the INFINITI MarketPASS originals show a different (MarketPASS) building and are not reused for Inventory",
        "public_dimensioned_elevations": "Rockwall SP2022-003 elevation sheet covers only the oil-change building; two other municipal packets were unreachable"},
        "signage_scale_check": {}}
    proposals = {b["subject"]: b["spec"] for b in json.loads((HERE / "out" / "hyundai-pilot" / "authority-proposals-hyundai-pilot-v1.json").read_text())["buildings"]}
    for ref, comp, subject in (("ri-frontal", "RI-01", "hyundai-inventory-frontal"), ("ri-offangle", "RI-03", "hyundai-inventory-off-angle")):
        m = EMBLEM_MARKS[ref]
        implied = m["facade_height_px_at_emblem"] / m["emblem_height_px"] * EMBLEM_MARKS["real_dimension"]["value_m"]
        at_spec = valid[comp]["building_height_m"]
        proposed = proposals[subject]["heightM"]
        out["signage_scale_check"][ref] = {"emblem_height_px": m["emblem_height_px"], "facade_height_px": m["facade_height_px_at_emblem"],
                                           "height_implied_by_emblem_m": r(implied, 2),
                                           "height_at_spec_camera_on_reference_m": at_spec, "ratio_to_spec_camera_fit": r(implied / at_spec, 3),
                                           "height_in_proposed_building_m": proposed, "ratio_to_proposed_building": r(implied / proposed, 3),
                                           "proposed_building_within_5_percent": abs(implied / proposed - 1) <= 0.05}
    f, o = out["signage_scale_check"]["ri-frontal"], out["signage_scale_check"]["ri-offangle"]
    pct = lambda x: round((x - 1) * 100)
    out["findings"] = [
        f"off-angle: the emblem implies {o['height_implied_by_emblem_m']} m; the proposed off-angle building is {o['height_in_proposed_building_m']} m ({pct(o['ratio_to_proposed_building']):+d} %), so its scale agrees with a real GDSI sign size",
        f"frontal: the emblem implies {f['height_implied_by_emblem_m']} m; the proposed frontal building is {f['height_in_proposed_building_m']} m ({pct(f['ratio_to_proposed_building']):+d} %). The frontal fit is exactly determined (four marks, four unknowns), so it had no test until now, and it fails this one",
        f"refitting each tile with the 25.5 deg / 1.24 m camera fixed gives {f['height_at_spec_camera_on_reference_m']} m and {o['height_at_spec_camera_on_reference_m']} m, below both emblem-implied heights ({pct(f['ratio_to_spec_camera_fit']):+d} % and {pct(o['ratio_to_spec_camera_fit']):+d} %): the illustrations draw signage relatively large, and the frontal tile more so",
        "consequence: both Hyundai masters take the signage-consistent facade height (about 5.3 m) as the target, the frontal pose and the off-angle pose kept from their tiles",
        "the off-angle roof corners keep a 22 px residual with the camera free, so that tile's roofline is not reproducible exactly; the master constrains corner height, not the drawn roofline",
        "none of this verifies factory dimensions: a dimensioned GDSI 2.0 showroom elevation and an INFINITI retail elevation remain required"]
    out["validated_scale_m"] = {"hyundai_facade_height": o["height_implied_by_emblem_m"],
                                "basis": "emblem-implied height on the off-angle view, matching the proposed off-angle building; the 32 in emblem is one project's specification"}
    return out


# --------------------------------------------------------------------------- 5
def master_specs(refs, arch):
    fac = json.loads((MEDIA / "oem-retail-facade-reference-v1.json").read_text())
    brands = {b["oem"]: b for b in fac["brands"]}
    light = next(x for x in json.loads((HERE / "out" / "authority-proposals-v1.json").read_text())["lighting"] if x["subject"] == "inventory-neutral-daylight")["spec"]
    hy_height = arch["validated_scale_m"]["hyundai_facade_height"]
    specs = []
    for oem in ("infiniti", "hyundai"):
        for version, comp_id in (("straight-on", "RI-01"), ("angled", "RI-03")):
            for prof in ("inventory-oem-signature-3x2", "inventory-oem-signature-4x3"):
                size = NATIVE[prof]
                comp = dict(next(c for c in C.COMPOSITIONS if c["id"] == comp_id), profile=prof, size=size)
                sc = C.scene_for(comp, refs)
                W, H = size
                b = sc["building_fit"]
                q = C.facade_quads(b["kind"], sc["building"], sc["arch_row"])
                fac_uv = G.project(sc["camera"], q["facade"], W, H)
                body = [p for n, p in C.vehicle_points(sc["vehicle"]).items() if n.startswith("box_") or n.endswith("_contact")]
                ub = G.project(sc["camera"], body, W, H)
                drawn_h = b["building_height_m"]
                target_h = hy_height if oem == "hyundai" else None
                specs.append({
                    "id": f"{oem}-inventory-{version}-{prof}", "oem": oem, "background_version": version, "device_profile": prof, "canvas": [W, H],
                    "deliverable": {"format": "PNG, 8-bit sRGB, lossless, exactly the canvas size, no resampling", "contains": "building, ground plane, sky, landscaping; no vehicle, no dealer name, no generated lettering",
                                    "signage": "flat blank fascia panel in the sign zone; authorized OEM vector signage is composited later"},
                    "camera": {"yaw_deg_from_head_on": C.INV_YAW, "camera_height_m": C.INV_HEIGHT, "lens_equivalent_mm": 70, "pitch_deg": 0, "roll_deg": 0,
                               "distance_m": r(sc["camera"]["distance_m"], 4), "shift": [r(sc["camera"]["shift_x"], 5), r(sc["camera"]["shift_y"], 5)],
                               "rule": "the plate is captured with exactly the vehicle camera; vehicle and building share one ground plane"},
                    "horizon_y_fraction": r(0.5 + sc["camera"]["shift_y"], 5),
                    "ground_plane_image_to_ground": ground_homography(sc["camera"], W, H),
                    "building": {"pose": "frontal: facade parallel to the image plane, verticals vertical, roofline level" if b["kind"] == "frontal" else
                                 "off-angle: corner and side wall on the left, main facade extending right and receding",
                                 "facade_yaw_to_image_plane_deg": b["facade_yaw_deg_to_image_plane"], "projected_roofline_deg": b["projected_roofline_deg"],
                                 "facade_bbox_fraction": [r(fac_uv[:, 0].min() / W, 4), r(fac_uv[:, 1].min() / H, 4), r(fac_uv[:, 0].max() / W, 4), r(fac_uv[:, 1].max() / H, 4)],
                                 "facade_height_m": {"geometry_drawn": drawn_h, "target": target_h,
                                                     "standing": ("signage-validated estimate (architecture_validation); factory elevation still required" if oem == "hyundai" else
                                                                  "pending: INFINITI retail elevation required; geometry is the Inventory pose only, scale and architecture must come from INFINITI's own program")}},
                    "vehicle_reserve_box_fraction": [r(ub[:, 0].min() / W, 4), r(ub[:, 1].min() / H, 4), r(ub[:, 0].max() / W, 4), r(ub[:, 1].max() / H, 4)],
                    "keep_clear": {"card_badges": [0.0, 0.0, 1.0, 0.08], "rule": "no architectural detail that must be read sits under the vehicle reserve box or the badge strip"},
                    "lighting": {"profile": "inventory-neutral-daylight", **light, "sky": "clear to light scattered cloud, no dramatic colour"},
                    "architecture": {"program": brands[oem]["program"], "must_include": brands[oem]["must_include"], "reject": brands[oem]["reject"],
                                     "independence": "Inventory architecture of this OEM only; never the MarketPASS rear-right building, never another OEM's facade"},
                    "acceptance": {"horizon_y_tolerance": 0.02, "roofline_tolerance_deg": 1.5, "facade_bbox_tolerance": 0.02, "verticals_max_lean_deg": 0.3,
                                   "reviewer": "the technical reviewer (not the recorder) approves with storage readback (mp_generation_approve_oem_background)"},
                    "status": "specification; no plate exists and none may be generated without separate authorization"})
    for m in specs:
        m["spec_sha256"] = sha({k: v for k, v in m.items() if k != "spec_sha256"})
    return specs


# --------------------------------------------------------------------------- 6
PROVIDERS = [
    {"provider": "Black Forest Labs", "model": "FLUX.2 [pro]", "pricing": "per output megapixel: $0.03 first MP, $0.015 each further MP; reference inputs $0.015/MP",
     "source": "openrouter.ai/black-forest-labs/flux.2-pro (quoting BFL docs); docs.bfl.ai/quick_start/pricing did not render prices when read 2026-12-15",
     "native_1920x1280": "requested directly (custom width and height)", "native_1920x1440": "requested directly", "reference_conditioning": "yes (multi-reference)",
     "per_image": lambda w, h: 0.03 + max(0.0, w * h / 1048576 - 1) * 0.015, "reference_cost": lambda w, h: (w * h / 1048576) * 0.015},
    {"provider": "Google", "model": "Nano Banana 3 (gemini-nano-banana-3, GA 2026-12-08)", "pricing": "$0.0504 per 2K image, $0.113 per 4K, batch half",
     "source": "Gemini API pricing as reported 2026-12-08 to 2026-12-12 (beri.net, techjacksolutions.com)", "native_1920x1280": "2K tier then exact crop/resample to 1920x1280 (not native)",
     "native_1920x1440": "2K tier then crop/resample (not native)", "reference_conditioning": "yes (image inputs)", "per_image": lambda w, h: 0.0504, "reference_cost": lambda w, h: 0.0},
    {"provider": "Google", "model": "Nano Banana Pro (gemini-3-pro-image)", "pricing": "$0.134 per 1K/2K image, $0.24 per 4K", "source": "Gemini API pricing page as reported 2026-09 to 2026-12",
     "native_1920x1280": "2K tier then crop/resample (not native)", "native_1920x1440": "2K tier then crop/resample (not native)", "reference_conditioning": "yes",
     "per_image": lambda w, h: 0.134, "reference_cost": lambda w, h: 0.0},
    {"provider": "OpenAI", "model": "GPT Image 1.5 (high)", "pricing": "about $0.20 per 1536x1024 high-quality image", "source": "developers.openai.com model page and token tables",
     "native_1920x1280": "no: largest landscape size 1536x1024 would need upscaling, which the native-master rule forbids", "native_1920x1440": "no",
     "reference_conditioning": "yes (edits)", "per_image": lambda w, h: 0.20, "reference_cost": lambda w, h: 0.0},
]


def provider_comparison():
    plan = [("vehicle", 1920, 1280, 8, True), ("plate", 1920, 1280, 4, False)]
    rows = []
    for p in PROVIDERS:
        per = {}
        total = 0.0
        for kind, w, h, n, ref in plan:
            unit = p["per_image"](w, h) + (p["reference_cost"](w, h) if ref else 0.0)
            per[kind] = round(unit, 4)
            total += unit * n
        rows.append({k: v for k, v in p.items() if not callable(v)} | {"per_image_usd": per, "pilot_12_usd": round(total, 2), "pilot_12_worst_case_3_attempts_usd": round(total * 3, 2),
                                                                   "fits_ceiling": total * 3 <= 60 and max(per.values()) <= 5})
    return {"plan": "8 vehicle images (QX60 and Tucson x RI-01..04, 1920x1280, plate as reference input) + 4 plates (2 OEMs x straight-on/angled, 1920x1280)",
            "ceiling": {"total_usd": 60, "per_image_usd": 5, "max_images": 12, "standing": "proposed by the owner, pending explicit authorization"},
            "providers": rows,
            "recommendation": {"provider": "Black Forest Labs FLUX.2 [pro]",
                               "why": ["only option here that renders the native 1920x1280 and 1920x1440 canvases directly; the others require resampling, which the native-master rule forbids",
                                       "published per-megapixel pricing maps exactly onto the price book (ceil(W*H/unit_pixels) x unit_cents)",
                                       "reference-image input lets each vehicle image be conditioned on the approved plate"],
                               "price_book_entry": {"unit_pixels": 1048576, "unit_cents": 3, "note": "integer cents per megapixel unit, rounded up: 3 units x 3 c = 9 c reserved per 1920x1280 image against about 5-9 c actual"},
                               "before_selection": ["confirm the current price on BFL's own pricing page on the day of selection", "confirm commercial-use and output-ownership terms",
                                                    "confirm the model revision string to pin in the price book", "certify the provider adapter against that provider's real response shape"],
                               "standing": "recommendation only; the owner selects provider, model and revision"},
            "prices_are": "published list prices read 2026-12-15 from the sources named; nothing was purchased or called"}


# --------------------------------------------------------------------------- procedures
def procedures(masters):
    pilot_specs = {m["id"]: m["spec_sha256"] for m in masters if m["device_profile"] == "inventory-oem-signature-3x2"}
    return {
        "A_order_guide_intake": {"blocker": "oem-catalog-not-pinned:<oem>", "steps": [
            "keep the original order guide or data feed file; record its SHA-256 at receipt",
            "transcriber writes the model code catalog JSON (schema of import_oem_evidence.py catalog), every code verbatim",
            "python3 scripts/marketpass-media/import_oem_evidence.py catalog <catalog.json>  -> canonical SHA-256 and the exact mp_generation_pin_catalog arguments; fails closed on any gap",
            "a different reviewer checks every row against the original document and signs",
            "Ken (owner) calls mp_generation_pin_catalog(...) with the printed arguments; the technical reviewer then calls mp_review_generation_evidence('catalog', <sha>) (refused for whoever pinned it; an unreviewed catalog is an activation blocker); scripts/marketpass-media/oem-configuration-scope-v1.json gets the pinned SHA-256"]},
        "B_window_sticker_intake": {"blocker": "configuration-evidence-required (per job)", "steps": [
            "per VIN: the original Monroney PDF or full-resolution scan, SHA-256 at receipt; QX60 5N1AL1F83VC332112 first, then Tucson SE AWD Atlantis Blue 5NMJACDE0TH626063",
            "write the evidence bundle (sticker first, build record only if no sticker) under one directory per VIN",
            "python3 scripts/marketpass-media/import_oem_evidence.py bundles <dir> --catalogs <pinned catalogs>  -> mp_generation_register_configuration arguments for verified vehicles, a hold otherwise",
            "after Ken registers each configuration, the technical reviewer confirms the sticker's codes against the catalog and calls mp_review_generation_evidence('configuration', <sha>); no job is admissible without it"]},
        "C_camera_calibration_signoff": {"blocker": "camera-not-calibrated:ri-signature-straight / ri-sport-turned", "steps": [
            "reviewer (not the measurer) runs python3 scripts/marketpass-media/photographic/inventory_pilot_prep.py and confirms the two evidence_sha256 values",
            "flip the 34 measurement records to status verified with evidence_sha256, reviewed_by and reviewed_on",
            "node scripts/marketpass-media/camera-calibration.mjs <verified.json> -> registration ready for both cameras",
            "Ken (owner) proposes the camera targets (mp_admin_propose_camera_targets, payloads in authority-proposals-v1.json); the technical reviewer reads mp_admin_camera_targets_for_review and certifies with that targetsSha256 and the evidence digest; the owner can never certify his own proposal",
            "mp_generation_record_calibration with the registration arguments; Ken submits camera evidence (mp_admin_submit_camera_evidence), the technical reviewer reviews it (mp_admin_review_camera_evidence)"]},
        "D_design_authority": {"blocker": "RI-0n:* composition blockers, native-profile-not-certified:*", "steps": [
            "Ken (owner) submits lighting, native profiles 3:2 and 4:3, buildings, steering and RI-01..04 from authority-proposals-v1.json (mp_admin_propose_photo_design)",
            "the technical reviewer registers an evidence package per item (mp_admin_register_photo_evidence) with the reproduced values, then certifies (mp_admin_certify_photo_design); the scratch end-to-end test 70 runs exactly this sequence"]},
        "E_architecture_references": {"blocker": "facade-height targets and INFINITI architecture", "steps": [
            "Hyundai: a dimensioned GDSI 2.0 showroom elevation (or the licensed plate originals d294495a... and 3c79ede4... re-supplied)",
            "INFINITI: owner-supplied Inventory frontal and off-angle references plus a dimensioned INFINITI retail elevation",
            "update the master specification targets, re-run inventory_pilot_prep.py; changed spec digests require a new plate authorization"]},
        "F_plate_production": {"blocker": "master-plate-not-approved:<oem>:<version>", "independent_of_vehicle_generation": True,
            "authorize": "single-owner policy: Ken requests (mp_admin_request_plate_production) and approves (mp_admin_decide_plate_production) as platform owner; under the optional two-admin policy a different Super Admin approves",
            "proposed_first_authorization": {"oems": ["infiniti", "hyundai"], "master_specs": pilot_specs, "max_plates": 12, "max_plate_cents": 500, "max_total_cents": 2000,
                                             "note": "4 plates with up to 3 attempts each; sits inside the owner's proposed 60 dollar pilot ceiling; pending explicit authorization"},
            "prepared_call": ("SELECT public.mp_admin_request_plate_production(ARRAY['infiniti','hyundai'],'<provider>','<model>','<revision>','"
                              + json.dumps(pilot_specs, sort_keys=True, separators=(",", ":")) + "'::jsonb,12,500,2000,now()+interval '30 days','Inventory pilot plates: 4 backgrounds, $20 ceiling')"),
            "prepared_call_note": "ceilings approved by Ken 2026-12-15 16:22 ($20 for four background masters); run only once the provider is selected and the hosted migrations are applied; Ken then approves with mp_admin_decide_plate_production(id,'approved') as platform owner",
            "produce": "an operator produces each plate to its master specification under that authorization; this build performs no provider call (REAL_DISPATCH_ENABLED is false and no plate tool sends anything)",
            "record": ["check the plate: exactly the canvas, sRGB PNG, horizon/roofline/facade box within the specification's tolerances, no lettering or vehicle",
                       "mp_admin_record_plate_provenance(sha, 'produced', authorization, oem, profile, version, spec id, spec sha, provider receipt, charged cents, NULL) - counted against the ceilings",
                       "mp_generation_record_oem_background(...) - refused without matching provenance",
                       "storage readback, then mp_generation_approve_oem_background by a reviewer other than the recorder"],
            "never": ["requires no destination activation and creates no generation job", "MarketPASS and Customer Room plates are outside this authority"]},
        "G_spend_and_activation": {"blocker": "no-active-price, no-open-budget-this-month, no-live-mode-in-this-build, destination activation", "steps": [
            "owner selects provider/model/revision; one price book entry activated (recommended 1048576 px units at 3 cents)",
            "approved by Ken 2026-12-15 16:22: monthly budget 6000 cents (combined $60); vehicle generation authorization mp_generation_authorize(ARRAY['infiniti','hyundai'], 8, 500, 4000, now()+30 days, 'Inventory pilot: 8 vehicle images, max $40'); plate authorization 2000 cents (above)",
            "hosted migrations 180000-240000 applied with owner authorization",
            "live mode: a separately reviewed change to REAL_DISPATCH_ENABLED plus a live control mode (neither exists in this build)",
            "Inventory activation: Ken calls mp_owner_activation_challenge('inventory') for a one-time 10-minute code, then mp_owner_activate_destination('inventory', reason, 'ACTIVATE INVENTORY GENERATION <code>') as platform owner; refused while mp_inventory_generation_readiness() lists any blocker"]}}


# --------------------------------------------------------------------------- 10
def activation_checklist(cam_pkgs, arch, catalog, providers):
    steps = [
        ("01", "Owner authorizes the photographic specification", "Ken", "done 2026-12-15 14:21 (25.5 deg, 1.24 m, 70 mm; Signature 0 deg; Sport 15 deg outer with Ackermann inner)", True),
        ("02", "Camera targets proposed and certified for ri-signature-straight and ri-sport-turned", "Ken proposes; the technical reviewer certifies with the reviewed targets digest and an evidence package", "payloads prepared (authority-proposals-v1.json); certification needs Ken as proposer and a separate registered technical reviewer on the hosted project", False),
        ("03", "Camera calibration evidence verified", "reviewer other than the measurer", f"packages complete; evidence digests {cam_pkgs['ri-signature-straight']['evidence_sha256'][:12]} and {cam_pkgs['ri-sport-turned']['evidence_sha256'][:12]}; all captures reproduce independently", False),
        ("04", "Lighting, native profiles 3:2 and 4:3, buildings, steering and RI-01..04 certified in the design authority", "Ken proposes; the technical reviewer registers evidence and certifies", "payloads prepared; scratch end-to-end certification passes", False),
        ("05", "OEM catalogs pinned: 2027 QX60 and 2026 Tucson", "Ken supplies order guides; transcriber and a different reviewer", "request prepared (catalog_request)", False),
        ("06", "Per-VIN window stickers for the two pilot vehicles", "Ken", "QX60 LUXE AWD Radiant White 5N1AL1F83VC332112 informational copy and Tucson SE AWD Atlantis Blue 5NMJACDE0TH626063 OEM sticker received in chat; source acceptance and evidence registration remain pending", False),
        ("07", "Architecture references: dimensioned GDSI 2.0 elevation; INFINITI Inventory frontal and off-angle references with elevation", "Ken", "Hyundai scale validated against signage; INFINITI pending", False),
        ("08", "Four master plates (INFINITI and Hyundai x straight-on/angled, 3:2) produced to master_specs and approved with storage readback", "plate production authority (Ken as platform owner; $20 approved), independent of vehicle generation; the technical reviewer approves each plate", "specifications and the plate authority complete; no plate produced", False),
        ("09", "Provider selected, adapter certified, price book entry activated", "Ken selects; engineering certifies", f"comparison complete; recommendation {providers['recommendation']['provider']}", False),
        ("10", "Budget and authorizations: $60 monthly cap; plates $20 (12 attempts, $5 each); vehicles $40 (8 images, $5 each)", "Ken", "ceilings approved 2026-12-15 16:22; recorded on the hosted project once migrations are applied", False),
        ("11", "Hosted migrations applied (proposed 180000 to 230000)", "Ken authorizes", "not applied", False),
        ("12", "Live mode enabled (REAL_DISPATCH_ENABLED and control live mode)", "Ken in writing; independent review of the change", "locked in this build", False),
        ("13", "Inventory activation by Ken's explicit owner authorization (typed confirmation; readiness must report no blockers)", "Ken (platform owner)", "enforced in SQL; MarketPASS and Customer Room cannot be activated", False),
        ("14", "Pilot run of at most 8 vehicle image jobs plus 4 background plates; every output reviewed independently before any use", "reviewer other than the authorizing owner", "not started", False),
        ("15", "Deactivation drill: revoke Inventory, confirm queued jobs cancel and in-flight jobs only reconcile", "Ken (single-admin stop)", "proven in scratch tests (80_destination_activation, race 22)", False),
    ]
    return [{"step": s, "item": i, "who": w, "state": st, "met": m} for s, i, w, st, m in steps]


def build(out_path, capture_dir=None):
    refs = G.load_refs()
    snap = json.loads((HERE / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    cam_pkgs, measurements = camera_packages(refs, capture_dir)
    tool = evaluate_with_tool(measurements)
    arch = architecture_validation(refs)
    catalog = catalog_request(snap["by_model"])
    providers = provider_comparison()
    qx60 = refs["vehicles"]["qx60"]
    steering = {"outer_deg": 15, "rule": "Ackermann for a right turn: outer (driver side) at the stated angle, inner steeper, rears aligned, body yaw unchanged",
                "per_vehicle": {k: {"inner_deg": r(C.ackermann(15, v["wheelbase_m"], v["track_m"])[1], 4), "wheelbase_m": v["wheelbase_m"], "track_m": v["track_m"]}
                                for k, v in (("qx60", qx60), ("tucson", refs["vehicles"]["tucson"]))}}
    doc = {"schema": "mp-inventory-pilot-prep-v1", "directive": "owner 2026-12-15 14:21", "standing": "preparation only: no artwork generated, no provider dispatched, nothing spent, nothing deployed or activated",
           "specification": {"yaw_deg_from_head_on": C.INV_YAW, "camera_height_m": C.INV_HEIGHT, "lens_equivalent_mm": 70, "signature_steering_deg": 0, "sport": steering},
           "1_catalog_request": catalog, "2_supplied_evidence": supplied_evidence(),
           "3_camera_calibration": {"packages": cam_pkgs, "measurements": measurements, "tool_evaluation": {"errors": tool["errors"], "cameras": tool["cameras"]}},
           "4_architecture_validation": arch, "5_master_specs": (masters := master_specs(refs, arch)), "8_providers": providers,
           "9_intake_and_certification_procedures": procedures(masters),
           "10_activation_checklist": activation_checklist(cam_pkgs, arch, catalog, providers)}
    Path(out_path).write_text(json.dumps(doc, indent=1, sort_keys=False) + "\n")
    (Path(out_path).parent / "inventory-camera-evidence-packet.md").write_text(tool["packet"])
    return doc


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else str(HERE / "out" / "inventory-pilot-prep-v1.json")
    build(out, sys.argv[2] if len(sys.argv) > 2 else "/tmp/inventory-captures")
    print(out)

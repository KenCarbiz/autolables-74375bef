"""Non-production virtual scenes for the approved MarketPASS compositions.

Builds, from marketpass-virtual-scene-contract-v1.json, exact virtual geometry
for each camera, background family, native profile and placement:

  - the camera at the design targets (azimuth from head-on, height, 70 mm
    equivalent, roll 0), with distance solved for the proposed framing and
    pitch 0, the composition window moved by lens shift only;
  - one ground plane shared by vehicle and background, the horizon at eye level;
  - an angled or straight-on building massing, light direction, cast and
    contact shadow and the ground reflectance of the background family;
  - wireframe proofs at every native canvas and a JSON record with digests.

It also fits the design camera to the approved vehicle reference with the
targets held fixed, to show how well the scene contract's design targets reproduce it.
Everything is virtual and proposed; nothing is measured, verified, generated
or registered. No legacy artwork is an input to any scene.
"""
import hashlib
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from virtual_calibration_scene import canonical, sha256_text, vehicle_points

HERE = Path(__file__).parent
CONTRACT = HERE / "marketpass-virtual-scene-contract-v1.json"
PILOT = HERE / "calibration-pilot-qx65-v1.json"
SENSOR_W_MM = 36.0


def load_contract(path=CONTRACT):
    c = json.loads(Path(path).read_text())
    if c.get("schema") != "mp-virtual-scene-contract-v1" or c.get("approved") is not False or c.get("production_eligible") is not False:
        raise ValueError("scene contract invalid")
    g = c["governing_contract"]
    if g["commit"] != "9fa920f588501a066151f4467d9970898c1a6c1a" or g["sha256"] != "6565f821c9d845a8686f59705a39fa870e14a1b9df57bc5e5974e13973201de1":
        raise ValueError("governing contract pin changed")
    t = c["cameras"]["marketpass-signature"]["design_targets"]
    if (t["roll_deg"], t["wheel_steering_deg"]) != (0, 0):
        raise ValueError("Signature camera must have roll 0 and straight wheels")
    for k in ("retail-signature", "retail-sport", "customer-room"):
        if c["cameras"][k]["design_targets"] is not None:
            raise ValueError(k + " has no design targets yet; none may be inherited")
    return c


def design_camera(targets, distance_m, pitch_deg=0.0, shift=(0.0, 0.0)):
    return {"azimuth_deg": float(targets["yaw_deg_from_head_on"]), "camera_height_m": float(targets["camera_height_m"]),
            "focal_mm": float(targets["lens_equivalent_mm"]), "distance_m": float(distance_m), "pitch_deg": float(pitch_deg),
            "shift_x": float(shift[0]), "shift_y": float(shift[1])}


def matrices(cam, w, h):
    az = math.radians(cam["azimuth_deg"])
    c = np.array([cam["distance_m"] * math.cos(az), cam["distance_m"] * math.sin(az), cam["camera_height_m"]])
    psi = math.atan2(-c[1], -c[0])
    p = math.radians(cam["pitch_deg"])
    f = np.array([math.cos(p) * math.cos(psi), math.cos(p) * math.sin(psi), math.sin(p)])
    rgt = np.cross(f, [0.0, 0.0, 1.0]); rgt /= np.linalg.norm(rgt)
    dn = np.cross(f, rgt)
    fx = cam["focal_mm"] / SENSOR_W_MM * w
    K = np.array([[fx, 0, w / 2 + cam["shift_x"] * w], [0, fx, h / 2 + cam["shift_y"] * h], [0, 0, 1]])
    return K, np.stack([rgt, dn, f]), c, f


def project(cam, pts, w, h):
    K, R, c, _ = matrices(cam, w, h)
    X = (np.asarray(pts, float) - c) @ R.T
    if np.any(X[:, 2] <= 0.05):
        raise ValueError("point behind the camera")
    uv = X @ K.T
    return uv[:, :2] / uv[:, 2:3]


def body_points(vehicle):
    return [p for n, p in vehicle_points(vehicle).items() if n.startswith("box_") or n.endswith("_contact")]


def solve_distance(targets, vehicle, width_fraction, w=1920, h=1080):
    """Distance at which the vehicle spans width_fraction of the canvas. Because
    the lens is equivalent on the horizontal, the fraction holds on every canvas."""
    lo, hi = 2.0, 80.0
    for _ in range(100):
        mid = (lo + hi) / 2
        uv = project(design_camera(targets, mid), body_points(vehicle), w, h)
        frac = (uv[:, 0].max() - uv[:, 0].min()) / w
        lo, hi = (mid, hi) if frac > width_fraction else (lo, mid)
    return (lo + hi) / 2


def place(targets, vehicle, distance, w, h, anchor):
    """Lens shift that puts the vehicle's horizontal centre at anchor.vehicle_x
    and its lowest tyre contact on anchor.ground_y. Pose is untouched."""
    base = design_camera(targets, distance)
    pts = vehicle_points(vehicle)
    uv = project(base, body_points(vehicle), w, h)
    contacts = project(base, [p for n, p in pts.items() if n.endswith("_contact")], w, h)
    cx = (uv[:, 0].max() + uv[:, 0].min()) / 2
    gy = contacts[:, 1].max()
    return design_camera(targets, distance, 0.0, ((anchor["vehicle_x"] * w - cx) / w, (anchor["ground_y"] * h - gy) / h))


def building_points(bg, cam):
    """Facade and roof corners of the background massing in the vehicle frame."""
    _, _, c, f = matrices(cam, 1, 1)
    fh = np.array([f[0], f[1], 0.0]); fh /= np.linalg.norm(fh)
    rgt = np.array([fh[1], -fh[0], 0.0])
    b = bg["building"]
    centre = fh * b["setback_m"] + rgt * b["lateral_offset_m"]
    a = math.radians(b["facade_yaw_deg_to_image_plane"])
    t = rgt * math.cos(a) + fh * math.sin(a)
    n = np.cross([0.0, 0.0, 1.0], t); n = n if n @ fh > 0 else -n
    hw, H, D = b["facade_width_m"] / 2, b["facade_height_m"], b["depth_m"]
    corners = {}
    for s, sgn in (("l", -1), ("r", 1)):
        for z, zn in ((0.0, "g"), (H, "t")):
            corners[f"front_{s}_{zn}"] = centre + sgn * hw * t + np.array([0, 0, z])
            corners[f"back_{s}_{zn}"] = centre + sgn * hw * t + n * D + np.array([0, 0, z])
    return corners


def sun_vector(light):
    if light["sun_elevation_deg"] <= 0:
        return None
    az, el = math.radians(light["sun_azimuth_deg_vehicle_frame"]), math.radians(light["sun_elevation_deg"])
    return np.array([math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)])


def cast_shadow(vehicle, light):
    s = sun_vector(light)
    if s is None:
        return None
    pts = [np.array(p) for n, p in vehicle_points(vehicle).items() if n.startswith("box_") and not n.endswith("_roof")]
    pts += [np.array(p) * np.array([1, 1, 0]) + np.array([0, 0, vehicle["height_m"]]) for n, p in vehicle_points(vehicle).items()
            if n.startswith("box_") and n.endswith("_roof") and "rear" in n]
    return [p - s * (p[2] / s[2]) for p in pts]


def hull(xy):
    pts = sorted(map(tuple, xy))
    if len(pts) < 3:
        return pts
    cross = lambda o, a, b: (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lo, up = [], []
    for p in pts:
        while len(lo) >= 2 and cross(lo[-2], lo[-1], p) <= 0:
            lo.pop()
        lo.append(p)
    for p in reversed(pts):
        while len(up) >= 2 and cross(up[-2], up[-1], p) <= 0:
            up.pop()
        up.append(p)
    return lo[:-1] + up[:-1]


def scene_record(contract, family, profile_id, placement, vehicle, distance):
    bg = contract["backgrounds"][family]
    prof = contract["native_profiles"][profile_id]
    cam_key = bg["camera"]
    cam_spec = contract["cameras"][cam_key]
    targets = cam_spec["design_targets"] or cam_spec.get("preview_only")
    if targets is None:
        raise ValueError(cam_key + " has no targets")
    w, h = prof["width"], prof["height"]
    cam = place(targets, vehicle, distance, w, h, prof["anchors"][placement])
    names = sorted(vehicle_points(vehicle))
    uv = project(cam, [vehicle_points(vehicle)[n] for n in names], w, h)
    body = project(cam, body_points(vehicle), w, h)
    bpts = building_points(bg, cam)
    buv = {k: v for k, v in zip(bpts, project(cam, list(bpts.values()), w, h))}
    facade_top = min(buv[k][1] for k in buv if k.endswith("_t"))
    K, R, c, f = matrices(cam, w, h)
    rec = {"schema": "mp-virtual-scene-record-v1", "family": family, "camera": cam_key, "database_profile": cam_spec["database_profile"],
           "preview_only": cam_spec["design_targets"] is None, "profile": profile_id, "placement": placement, "width": w, "height": h,
           "vehicle": vehicle, "camera_pose": {k: round(v, 6) for k, v in cam.items()},
           "aimed_pitch_equivalent_deg": round(math.degrees(math.atan2(0.8 - cam["camera_height_m"], cam["distance_m"])), 3),
           "horizon_y_px": round(float(K[1, 2]), 2), "horizon_y_fraction": round(float(K[1, 2]) / h, 4),
           "vehicle_bbox_px": [round(float(body[:, 0].min()), 2), round(float(body[:, 1].min()), 2), round(float(body[:, 0].max()), 2), round(float(body[:, 1].max()), 2)],
           "vehicle_width_fraction": round(float(body[:, 0].max() - body[:, 0].min()) / w, 4),
           "tyre_contacts_px": {n: [round(float(a), 2), round(float(b), 2)] for n, (a, b) in zip(names, uv) if n.endswith("_contact")},
           "sky_fraction_above_facade": round(max(0.0, float(facade_top)) / h, 4),
           "ground_plane": "z=0 in the vehicle frame; shared by vehicle and background",
           "lighting": bg["lighting"], "shadow": bg["shadow"], "reflection": bg["reflection"], "building": bg["building"],
           "checks": {}}
    rec["checks"]["whole_vehicle_in_frame"] = bool(body[:, 0].min() >= 0.02 * w and body[:, 0].max() <= 0.98 * w and body[:, 1].min() >= 0)
    rec["checks"]["sky_visible"] = rec["sky_fraction_above_facade"] >= 0.18 if "visible above the facade; at least 0.18" in bg["sky"] else rec["sky_fraction_above_facade"] > 0
    rec["checks"]["horizon_in_frame"] = 0 < rec["horizon_y_px"] < h
    scene = {k: rec[k] for k in ("family", "camera", "profile", "placement", "width", "height", "vehicle", "camera_pose", "building", "lighting")}
    rec["scene_sha256"] = sha256_text(canonical(scene))
    return rec, cam, bpts


def render(rec, cam, bpts, out):
    w, h = rec["width"], rec["height"]
    dusk = rec["lighting"]["kind"] == "cinematic-dusk"
    img = Image.new("RGB", (w, h), (24, 28, 44) if dusk else (196, 214, 232))
    d = ImageDraw.Draw(img, "RGBA")
    hy = rec["horizon_y_px"]
    d.rectangle([0, hy, w, h], fill=(40, 40, 44) if dusk else (168, 166, 160))
    for i in range(-30, 31, 2):
        for a, b in (((i, -30, 0), (i, 30, 0)), ((-30, i, 0), (30, i, 0))):
            try:
                (x1, y1), (x2, y2) = project(cam, [a, b], w, h)
                d.line([(x1, y1), (x2, y2)], fill=(90, 110, 150, 120), width=1)
            except ValueError:
                pass
    B = {k: tuple(v) for k, v in zip(bpts, project(cam, list(bpts.values()), w, h))}
    face = [B["front_l_g"], B["front_r_g"], B["front_r_t"], B["front_l_t"]]
    d.polygon(face, fill=(70, 66, 60, 255) if dusk else (226, 224, 218, 255), outline=(20, 20, 20))
    for s in ("l", "r"):
        d.line([B[f"front_{s}_t"], B[f"back_{s}_t"]], fill=(30, 30, 30), width=2)
    d.line([B["back_l_t"], B["back_r_t"]], fill=(30, 30, 30), width=2)
    if dusk:
        (gx1, gy1), (gx2, gy2) = B["front_l_g"], B["front_r_t"]
        for k in range(1, 6):
            t = k / 6
            x = gx1 + (B["front_r_g"][0] - gx1) * t
            d.line([(x, (gy1 + B["front_r_g"][1]) / 2 - 4), (x, (B["front_l_t"][1] + B["front_r_t"][1]) / 2 + 4)], fill=(255, 200, 120, 160), width=3)
    sh = cast_shadow(rec["vehicle"], rec["lighting"])
    if sh is not None:
        poly = hull(project(cam, sh, w, h))
        d.polygon([tuple(p) for p in poly], fill=(0, 0, 0, 90))
    con = project(cam, [p for n, p in vehicle_points(rec["vehicle"]).items() if n.endswith("_contact")], w, h)
    for x, y in con:
        d.ellipse([x - 26, y - 6, x + 26, y + 6], fill=(0, 0, 0, 140))
    pts = vehicle_points(rec["vehicle"])
    edges = []
    for zs in ("low", "belt", "roof"):
        for xs in ("front", "rear"):
            edges.append((f"box_{xs}_driver_{zs}", f"box_{xs}_passenger_{zs}"))
        for side in ("driver", "passenger"):
            edges.append((f"box_front_{side}_{zs}", f"box_rear_{side}_{zs}"))
    for xs in ("front", "rear"):
        for side in ("driver", "passenger"):
            edges += [(f"box_{xs}_{side}_low", f"box_{xs}_{side}_belt"), (f"box_{xs}_{side}_belt", f"box_{xs}_{side}_roof")]
    for a, b in edges:
        (x1, y1), (x2, y2) = project(cam, [pts[a], pts[b]], w, h)
        d.line([(x1, y1), (x2, y2)], fill=(230, 170, 30), width=3)
    for x, y in con:
        d.ellipse([x - 7, y - 7, x + 7, y + 7], outline=(40, 200, 90), width=3)
    d.line([(0, hy), (w, hy)], fill=(220, 60, 60), width=2)
    bx = rec["vehicle_bbox_px"]
    d.rectangle(bx, outline=(80, 160, 255), width=1)
    label = f"NON-PRODUCTION VIRTUAL SCENE  {rec['family']}  {rec['profile']} {w}x{h}  {rec['placement']}"
    if rec["preview_only"]:
        label += "  PREVIEW: PRIOR RETAIL PROPOSAL, NOT ASSIGNED"
    d.rectangle([0, 0, w, 34], fill=(0, 0, 0, 220))
    d.text((10, 10), label, fill=(255, 255, 255))
    img.save(out, "PNG")
    return hashlib.sha256(Path(out).read_bytes()).hexdigest()


def translation_only(contract, family, profile_id, vehicle, distance):
    """Maximum deviation (px) of the vehicle's projection between centred and
    right from a pure translation: the proof that placement never changes pose."""
    a, ca, _ = scene_record(contract, family, profile_id, "centered", vehicle, distance)
    b, cb, _ = scene_record(contract, family, profile_id, "right", vehicle, distance)
    pts = list(vehicle_points(vehicle).values())
    ua, ub = project(ca, pts, a["width"], a["height"]), project(cb, pts, b["width"], b["height"])
    dlt = ub - ua
    return float(np.abs(dlt - dlt.mean(axis=0)).max()), [float(v) for v in dlt.mean(axis=0)]


def fit_reference(targets, vehicle, annotation, free=("distance_m", "pitch_deg", "shift_x", "shift_y"), init=None):
    """Fit the design camera to the approved reference with the design targets
    held fixed; only distance, pitch and the window move. Returns the residual."""
    w, h = annotation["width"], annotation["height"]
    pts = vehicle_points(vehicle)
    names = sorted(annotation["points"])
    P3 = [pts[n] for n in names]
    P2 = np.array([annotation["points"][n] for n in names], float)
    cam = design_camera(targets, 9.0)
    if init:
        cam.update(init)
    x = np.array([cam[k] for k in free])

    def res(v):
        c = dict(cam); c.update(dict(zip(free, v)))
        return (project(c, P3, w, h) - P2).ravel()

    lam, r = 1e-3, res(x)
    for _ in range(300):
        J = np.empty((r.size, x.size))
        for i in range(x.size):
            e = 1e-6 * max(1.0, abs(x[i])); y = x.copy(); y[i] += e
            J[:, i] = (res(y) - r) / e
        A, g = J.T @ J, J.T @ r
        step = np.linalg.solve(A + lam * np.diag(np.diag(A) + 1e-12), -g)
        try:
            r2 = res(x + step)
        except ValueError:
            lam *= 10; continue
        if r2 @ r2 < r @ r:
            x, r, lam = x + step, r2, lam / 3
            if np.linalg.norm(step) < 1e-10:
                break
        else:
            lam *= 10
    out = dict(cam); out.update({k: float(v) for k, v in zip(free, x)})
    per = np.sqrt((r.reshape(-1, 2) ** 2).sum(axis=1))
    return {"camera": out, "rms_px": float(math.sqrt((r @ r) / len(names))), "per_point_px": {n: round(float(e), 2) for n, e in zip(names, per)}}


def render_reference_overlay(fit, vehicle, annotation, reference, out, label):
    w, h = annotation["width"], annotation["height"]
    bg = Image.open(reference).convert("RGBA")
    if bg.size != (w, h):
        raise ValueError("reference is not the annotated canvas")
    base = Image.new("RGBA", (w, h), (18, 20, 24, 255)); base.alpha_composite(bg)
    img = base.convert("RGB"); d = ImageDraw.Draw(img)
    cam = fit["camera"]; pts = vehicle_points(vehicle)
    for zs in ("low", "belt"):
        for xs in ("front", "rear"):
            a, b = project(cam, [pts[f"box_{xs}_driver_{zs}"], pts[f"box_{xs}_passenger_{zs}"]], w, h)
            d.line([tuple(a), tuple(b)], fill=(240, 200, 60), width=2)
        for side in ("driver", "passenger"):
            a, b = project(cam, [pts[f"box_front_{side}_{zs}"], pts[f"box_rear_{side}_{zs}"]], w, h)
            d.line([tuple(a), tuple(b)], fill=(240, 200, 60), width=2)
    for n, (u, v) in annotation["points"].items():
        (x, y), = project(cam, [pts[n]], w, h)
        d.ellipse([u - 6, v - 6, u + 6, v + 6], outline=(255, 255, 255), width=2)
        d.ellipse([x - 5, y - 5, x + 5, y + 5], outline=(60, 220, 120), width=3)
        d.line([(u, v), (x, y)], fill=(255, 80, 80), width=2)
    d.rectangle([0, 0, w, 28], fill=(0, 0, 0)); d.text((8, 8), label, fill=(255, 255, 255))
    img.save(out, "PNG")
    return hashlib.sha256(Path(out).read_bytes()).hexdigest()


def build(out_dir, reference=None):
    contract = load_contract()
    pilot = json.loads(PILOT.read_text())
    vehicle = pilot["vehicle"]
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    sig = contract["cameras"]["marketpass-signature"]
    distances = {"marketpass-signature": solve_distance(sig["design_targets"], vehicle, sig["framing"]["vehicle_width_fraction_desktop"])}
    rp = contract["cameras"]["retail-signature"]["preview_only"]
    distances["retail-signature"] = solve_distance(rp, vehicle, 0.72, 1920, 1280)
    records, proofs, invariance = [], {}, {}
    profiles = [k for k in contract["native_profiles"] if isinstance(contract["native_profiles"][k], dict)]
    for fam in [k for k in contract["backgrounds"] if isinstance(contract["backgrounds"][k], dict)]:
        cam_key = contract["backgrounds"][fam]["camera"]
        fam_profiles = profiles if cam_key == "marketpass-signature" else ["inventory-3x2", "inventory-4x3"]
        for pid in fam_profiles:
            if pid.startswith("inventory-"):
                size = (1920, 1280) if pid.endswith("3x2") else (1920, 1440)
                contract["native_profiles"][pid] = {"width": size[0], "height": size[1], "anchors": {"centered": {"vehicle_x": 0.5, "ground_y": 0.82}}}
            for placement in contract["native_profiles"][pid]["anchors"]:
                rec, cam, bpts = scene_record(contract, fam, pid, placement, vehicle, distances[cam_key])
                name = f"{fam}__{pid}__{placement}.png"
                rec["render_sha256"] = proofs[name] = render(rec, cam, bpts, out / name)
                records.append(rec)
            if "right" in contract["native_profiles"][pid]["anchors"]:
                invariance[f"{fam}/{pid}"] = translation_only(contract, fam, pid, vehicle, distances[cam_key])
    comparison = None
    if reference is not None:
        ann = {"width": pilot["reference"]["width"], "height": pilot["reference"]["height"], "points": pilot["annotation"]["points"]}
        if hashlib.sha256(Path(reference).read_bytes()).hexdigest() != pilot["reference"]["sha256"]:
            raise ValueError("reference does not match its pinned digest")
        fixed = fit_reference(sig["design_targets"], vehicle, ann, ("distance_m", "shift_x", "shift_y"))
        fixed_pitch = fit_reference(sig["design_targets"], vehicle, ann)
        free_h = fit_reference(sig["design_targets"], vehicle, ann, ("distance_m", "pitch_deg", "shift_x", "shift_y", "camera_height_m"))
        free_hy = fit_reference(sig["design_targets"], vehicle, ann, ("distance_m", "pitch_deg", "shift_x", "shift_y", "camera_height_m", "azimuth_deg"))
        comparison = {"reference_sha256": pilot["reference"]["sha256"], "annotation_status": pilot["annotation"]["status"],
                      "design_targets_fixed_pitch_0": fixed, "design_targets_fixed_pitch_free": fixed_pitch, "height_free": free_h, "height_and_yaw_free": free_hy}
        proofs["reference-design-targets.png"] = render_reference_overlay(fixed, vehicle, ann, reference, out / "reference-design-targets.png",
            f"DESIGN TARGETS 38 deg / {sig['design_targets']['camera_height_m']} m / 70 mm on approved reference: white = marked, green = projected; rms {fixed['rms_px']:.1f} px")
        proofs["reference-height-free.png"] = render_reference_overlay(free_h, vehicle, ann, reference, out / "reference-height-free.png",
            f"COMPARISON ONLY: height left free ({free_h['camera']['camera_height_m']:.2f} m); not a measurement; rms {free_h['rms_px']:.1f} px")
    body = {"schema": "mp-virtual-scene-evidence-v1", "contract_sha256": hashlib.sha256(CONTRACT.read_bytes()).hexdigest(),
            "governing_contract": contract["governing_contract"], "vehicle": vehicle, "vehicle_sources": pilot["vehicle_sources"],
            "distances_m": {k: round(v, 4) for k, v in distances.items()}, "records": records,
            "placement_translation_check": {k: {"max_deviation_px": round(v[0], 6), "translation_px": [round(t, 2) for t in v[1]]} for k, v in invariance.items()},
            "reference_comparison": comparison, "proofs": proofs,
            "status": "proposed virtual geometry; nothing verified, registered, generated or approved"}
    (out / "virtual-scene-evidence.json").write_text(json.dumps(body, indent=1) + "\n")
    write_packets(out, body, contract)
    return body


def write_packets(out, body, contract):
    t = contract["cameras"]["marketpass-signature"]["design_targets"]
    L = ["# MarketPASS virtual scene evidence (non-production)", "",
         f"Governing contract: {contract['governing_contract']['repository']}@{contract['governing_contract']['commit']} {contract['governing_contract']['path']} (sha256 {contract['governing_contract']['sha256']}).",
         f"Scene contract sha256: {body['contract_sha256']}. Status: {body['status']}.", "",
         "## MarketPASS Signature camera", "",
         f"Design targets (proposed specification, not measured): {t['yaw_deg_from_head_on']} deg from head-on, {t['camera_height_m']} m, {t['lens_equivalent_mm']} mm equivalent, roll {t['roll_deg']}, wheels {t['wheel_steering_deg']} deg, driver-side front three-quarter nose left.",
         f"Established in virtual geometry: distance {body['distances_m']['marketpass-signature']} m (vehicle spans {contract['cameras']['marketpass-signature']['framing']['vehicle_width_fraction_desktop']} of the canvas), pitch 0 (verticals vertical; framing by lens shift).", ""]
    rc = body["reference_comparison"]
    if rc:
        L += ["## Design targets against the approved vehicle reference", "",
              "Marked points on the approved QX65 reference (estimates) fitted with the targets held fixed; only distance and the window move. The reference is a rendered concept, so this compares appearance, it does not measure a camera.", "",
              "| Fit | RMS (px) | Height (m) | Yaw (deg) | Pitch (deg) | Distance (m) |", "|---|---|---|---|---|---|"]
        for k, v in rc.items():
            if isinstance(v, dict) and "rms_px" in v:
                c = v["camera"]
                L.append(f"| {k} | {v['rms_px']:.1f} | {c['camera_height_m']:.2f} | {c['azimuth_deg']:.1f} | {c['pitch_deg']:.1f} | {c['distance_m']:.2f} |")
        L += ["", f"The free-height rows are comparisons only and are not substituted for the {t['camera_height_m']} m target.", ""]
    L += ["## Centred and right placement", "", "Maximum deviation of the vehicle's projection from a pure translation between placements (px):", ""]
    L += [f"- {k}: {v['max_deviation_px']} (window moved {v['translation_px']} px)" for k, v in body["placement_translation_check"].items()]
    L += ["", "## Scenes", "", "| Background | Profile | Placement | Horizon y | Vehicle width | Sky above facade | Checks |", "|---|---|---|---|---|---|---|"]
    for r in body["records"]:
        bad = [k for k, v in r["checks"].items() if not v]
        L.append(f"| {r['family']} | {r['profile']} | {r['placement']} | {r['horizon_y_fraction']} | {r['vehicle_width_fraction']} | {r['sky_fraction_above_facade']} | {'FAIL ' + ', '.join(bad) if bad else 'pass'} |")
    L += ["", "Inventory scenes use the prior retail proposal as a labelled preview only; the Retail Signature and Sport cameras have no assigned targets.", "",
          "## Proof files", ""] + [f"- {n}: {h}" for n, h in sorted(body["proofs"].items())]
    (out / "EVIDENCE.md").write_text("\n".join(L) + "\n")
    R = ["# Independent review packet: MarketPASS virtual scenes", "",
         "For a reviewer who did not build the scenes. Record findings separately.", "",
         "1. Confirm the governing contract digest at the pinned commit.",
         "2. Run `python3 marketpass_virtual_scene.py <dir> <approved reference>` and confirm every proof digest and virtual-scene-evidence.json match.",
         "3. Recompute three projected points of two scenes with your own pinhole code (35 mm equivalent on a 36 mm horizontal; principal point = canvas centre + shift; pitch 0; azimuth from head-on toward the driver side).", "",
         f"- [ ] The Signature targets are exactly {t['yaw_deg_from_head_on']} deg, {t['camera_height_m']} m, {t['lens_equivalent_mm']} mm, roll {t['roll_deg']}, wheels {t['wheel_steering_deg']} in every MarketPASS scene.",
         "- [ ] Centred and right differ by a pure translation (deviation 0).",
         "- [ ] Each native profile is its own composition; nothing is cropped or scaled from another.",
         "- [ ] Horizon, ground plane, contact points, light direction, shadow and reflection values agree between vehicle and background.",
         "- [ ] Inventory and Customer Room inherit nothing from MarketPASS; inventory previews are labelled.",
         "- [ ] No legacy artwork is a scene input; the reference appears only in the comparison overlays.",
         "- [ ] Failing checks are reported, not hidden.", "",
         "Outcome: reviewer, date, 'reproduced' or the differences found."]
    (out / "INDEPENDENT-REVIEW.md").write_text("\n".join(R) + "\n")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("usage: marketpass_virtual_scene.py <out-dir> [approved-reference.webp]")
    b = build(sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None)
    print(json.dumps({"distances_m": b["distances_m"], "placement_translation_check": b["placement_translation_check"],
                      "reference_comparison": None if not b["reference_comparison"] else {k: (v["rms_px"], {kk: round(vv, 3) for kk, vv in v["camera"].items()})
                          for k, v in b["reference_comparison"].items() if isinstance(v, dict) and "rms_px" in v},
                      "checks_failed": [(r["family"], r["profile"], r["placement"], [k for k, v in r["checks"].items() if not v]) for r in b["records"] if not all(r["checks"].values())],
                      "proofs": len(b["proofs"])}, indent=1))


def height_study(reference, out_dir, heights=(0.52, 0.65, 0.80, 1.10)):
    """Virtual-only comparison of camera heights at 38 deg / 70 mm / roll 0 /
    straight wheels with matched framing, each fitted to the approved reference
    with pitch 0. Comparison evidence; nothing is registered or selected."""
    contract = load_contract(); pilot = json.loads(PILOT.read_text()); vehicle = pilot["vehicle"]
    if hashlib.sha256(Path(reference).read_bytes()).hexdigest() != pilot["reference"]["sha256"]:
        raise ValueError("reference does not match its pinned digest")
    ann = {"width": pilot["reference"]["width"], "height": pilot["reference"]["height"], "points": pilot["annotation"]["points"]}
    base = contract["cameras"]["marketpass-signature"]["design_targets"]
    frac = contract["cameras"]["marketpass-signature"]["framing"]["vehicle_width_fraction_desktop"]
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    rows, proofs = [], {}
    for hgt in heights:
        t = dict(base, camera_height_m=hgt)
        dist = solve_distance(t, vehicle, frac)
        fit = fit_reference(t, vehicle, ann, ("distance_m", "shift_x", "shift_y"))
        rec, cam, bpts = scene_record(dict(contract, cameras=dict(contract["cameras"], **{"marketpass-signature": dict(contract["cameras"]["marketpass-signature"], design_targets=t)})),
                                      "marketpass-angled-daylight", "mp-ref02-desktop", "centered", vehicle, dist)
        n1, n2 = f"height-{hgt:.2f}m-scene.png", f"height-{hgt:.2f}m-reference.png"
        proofs[n1] = render(rec, cam, bpts, out / n1)
        proofs[n2] = render_reference_overlay(fit, vehicle, ann, reference, out / n2,
            f"COMPARISON {hgt:.2f} m / 38 deg / 70 mm / pitch 0 on approved reference: rms {fit['rms_px']:.1f} px (virtual-only; not registered)")
        rows.append({"camera_height_m": hgt, "matched_framing_distance_m": round(dist, 3), "horizon_y_fraction": rec["horizon_y_fraction"],
                     "reference_fit_rms_px": round(fit["rms_px"], 2), "reference_fit_distance_m": round(fit["camera"]["distance_m"], 3),
                     "per_point_px": fit["per_point_px"], "is_design_target": hgt == base["camera_height_m"]})
    body = {"schema": "mp-camera-height-study-v1", "status": "virtual-only comparison; no estimate is registered or selected",
            "fixed": {"yaw_deg_from_head_on": base["yaw_deg_from_head_on"], "lens_equivalent_mm": base["lens_equivalent_mm"], "roll_deg": 0, "wheel_steering_deg": 0, "pitch_deg": 0},
            "framing": {"vehicle_width_fraction": frac, "canvas": "mp-ref02-desktop"}, "rows": rows, "proofs": proofs}
    (out / "height-study.json").write_text(json.dumps(body, indent=1) + "\n")
    return body


def ultrawide_study(out_dir, extension_of="mp-ref02-desktop"):
    """Ultrawide as a native scene extension of the desktop composition: same
    camera position, direction and vertical scale, so perspective and building
    proportions are unchanged and the vehicle occupies a smaller share of the
    wider canvas. Held if any check fails."""
    contract = load_contract(); vehicle = json.loads(PILOT.read_text())["vehicle"]
    sig = contract["cameras"]["marketpass-signature"]; t = sig["design_targets"]
    d = solve_distance(t, vehicle, sig["framing"]["vehicle_width_fraction_desktop"])
    src, ultra = contract["native_profiles"][extension_of], contract["native_profiles"]["mp-ref02-ultrawide"]
    scale = (ultra["height"] / src["height"]) / (ultra["width"] / src["width"])
    t2 = dict(t, lens_equivalent_mm=t["lens_equivalent_mm"] * scale)
    c2 = dict(contract, cameras=dict(contract["cameras"], **{"marketpass-signature": dict(sig, design_targets=t2)}))
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    recs, proofs = [], {}
    for fam in ("marketpass-angled-dusk", "marketpass-angled-daylight"):
        for pl in ultra["anchors"]:
            rec, cam, bpts = scene_record(c2, fam, "mp-ref02-ultrawide", pl, vehicle, d)
            n = f"ultrawide-extension__{fam}__{pl}.png"
            rec["render_sha256"] = proofs[n] = render(rec, cam, bpts, out / n)
            recs.append(rec)
    ok = all(all(r["checks"].values()) for r in recs)
    body = {"schema": "mp-ultrawide-extension-study-v1", "extension_of": extension_of, "camera_distance_m": round(d, 4),
            "pixels_per_radian_vs_extension_source": 1.0, "horizontal_35mm_equivalent_mm": round(t2["lens_equivalent_mm"], 2),
            "note": "Same camera position and vertical scale as the desktop composition (70 mm there); the wider canvas shows more scene, so the 35 mm-equivalent on the 3440 px horizontal reads shorter. Perspective and building proportions are unchanged.",
            "vehicle_width_fraction": recs[0]["vehicle_width_fraction"], "sky_fraction": sorted({r["sky_fraction_above_facade"] for r in recs}),
            "checks_pass": ok, "decision": "compatible; for Ken's visual review" if ok else "hold: incompatible with the checks",
            "records": recs, "proofs": proofs}
    (out / "ultrawide-study.json").write_text(json.dumps(body, indent=1) + "\n")
    return body

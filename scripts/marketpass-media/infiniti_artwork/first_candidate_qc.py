"""Photographic QC of the mock run for the first INFINITI MarketPASS QX60 candidate, and proof that each QC rejects a bad fixture.

On each synthetic output of the mock runner (MP-G01 dusk, MP-G02 daylight, primary placement, 2560x1440):
  registration    measured from the pixels against the locked framing of the active records: horizon row, roofline angle, facade
                  position, and (on a QC-only placement proof with the owner-adopted QX60 proxy dimensions, non-OEM) vehicle width and
                  anchor; the camera solution must equal the locked targets (0.65 m, 70 mm, 38 deg, pitch and roll 0, straight wheels);
  sign zones      each blank zone measured in the pixels: present, whole (area against the projected zone), not touching the frame,
                  clear of the UI areas, plain; plus the projected zone points inside the canvas and outside the UI for the run camera;
  photorealism    image_qc's duplicate_historical check (the pinned 716 historical byte digests), the pinned 716 historical fingerprints
                  (image_fingerprint.same_image), the exact native size, and the human photorealism items, which stay pending: the
                  automated checks never pass photorealism, so the overall result is hold;
  exclusion       the calibration_runner registration gate refuses every stored original, a pinned historical digest and a lineage
                  that reaches historical artwork.
The matched pair is also proved in the pixels: every geometric measurement is identical between dusk and daylight. Fixtures are
synthetic and in memory; nothing here satisfies a real gate.
"""
import copy
import math
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

from common import OUT, digest, load, rel, write

import building_direction as B  # noqa: E402
import calibration_runner as R  # noqa: E402
import image_fingerprint as F  # noqa: E402
import image_qc as Q  # noqa: E402
from historical_set import load_full_historical, load_historical_fingerprints  # noqa: E402

SCHEMA = "mp-infiniti-first-candidate-mock-qc-v1"
RUN_OUT = OUT / "first-candidate-mock-run-v1.json"
HUMAN_ITEMS = ("building-perspective", "reflections", "shadows", "concrete-apron-dry-light-grey", "native-dimensions", "no-generated-marks")
EDGE_MARGIN_PX = 1
MIN_ZONE_AREA_RATIO = 0.97
MAX_ZONE_AREA_RATIO = 1.03
PLACEMENT_BASIS = "projection-derived placement proof, not an image property: the QC draws the silhouette from the camera and the proxy dimensions"


def locked():
    """The locked framing of the active MP-G02 records (the daylight master) and their tolerances."""
    cal = load(B.CALIBRATION)
    recs = {r["placement"]: r for r in cal["layouts"][B.MASTER_LAYOUT]["records"]}
    return recs, cal["tolerances"]


def qx60_proxy_dims():
    """The owner-adopted QX60 platform-twin proxy (non-OEM) for the QC placement proof only."""
    from common import EVIDENCE
    d = load(EVIDENCE / "qx60-dimension-intake-draft-v2.json")
    f = {x["field"]: x for x in d["facts"]}
    return {"front_overhang_m": f["front_overhang"]["value_m"], "height_m": f["overall_height"]["value_m"], "length_m": f["overall_length"]["value_m"],
            "track_m": f["front_track"]["value_m"], "tyre_radius_m": d["tyres"]["nominal_unloaded_radius_m"]["P255/50R20"],
            "wheelbase_m": f["wheelbase"]["value_m"], "width_m": f["body_width"]["value_m"]}


def _status(ok):
    return "pass" if ok else "fail"


def _check(cid, measured, expected, tol):
    ok = measured is not None and abs(measured - expected) <= tol
    return {"id": cid, "measured": None if measured is None else round(float(measured), 4), "expected": round(float(expected), 4), "tolerance": tol,
            "status": _status(ok) if measured is not None else "hold"}


def _mask(a, rgb):
    return np.all(a == np.array(rgb, np.uint8), axis=2)


def measure_plate(im, kind):
    """Horizon row from the clean sky-over-ground columns; the facade top edge (first non-sky row) fitted for the roofline angle; the
    facade's left end from the fascia colour."""
    a = np.asarray(im)
    h, w = a.shape[:2]
    col = R.colours(kind)
    sky, ground = _mask(a, col["sky"]), _mask(a, col["ground"])
    n = sky.sum(axis=0)
    clean = (sky | ground).all(axis=0) & ((np.arange(h)[:, None] < n[None, :]) == sky).all(axis=0)
    horizon = float(np.median(n[clean])) if clean.any() else None
    first = np.argmax(~sky, axis=0).astype(float)
    tall = (~sky).any(axis=0) & (first < (horizon if horizon is not None else h) - 50)
    xs = np.nonzero(tall)[0]
    roof = None
    if len(xs) > 10:
        m = np.polyfit(xs + 0.5, first[xs], 1)[0]
        roof = math.degrees(math.atan(-m))
    fascia = np.nonzero(_mask(a, col["fascia_band"]).any(axis=0))[0]
    return {"horizon_y_norm": None if horizon is None else round(horizon / h, 6), "clean_columns": int(clean.sum()),
            "roofline_deg": None if roof is None else round(roof, 4), "facade_left_x_norm": None if not len(fascia) else round(float(fascia.min()) / w, 6)}


def measure_vehicle(im, plate=None):
    """Width and anchor of the QC-drawn silhouette: a projection-derived placement proof, not a property of the candidate image. Only
    pixels that the placement changed to the marker colour count."""
    a = np.asarray(im)
    w = a.shape[1]
    mk = _mask(a, R.VEHICLE_MARKER)
    if plate is not None:
        mk &= ~_mask(np.asarray(plate), R.VEHICLE_MARKER)
    cols = np.nonzero(mk.any(axis=0))[0]
    if not len(cols):
        return {"frame_width_pct": None, "anchor_x_norm": None}
    return {"frame_width_pct": round(float(cols.max() - cols.min() + 1) / w * 100, 4), "anchor_x_norm": round(float(cols.min() + cols.max() + 1) / 2 / w, 6)}


def camera_matches_locked(camera, geometry):
    t = geometry["camera_targets"]
    return (camera["azimuth_deg"] == t["yaw_deg_from_head_on"] and camera["camera_height_m"] == t["camera_height_m"] and camera["focal_mm"] == t["lens_equivalent_mm"]
            and camera["pitch_deg"] == t["pitch_deg"] and camera["roll_deg"] == t["roll_deg"] and t["wheel_steering_deg"] == 0)


def registration(plate, kind, placed, camera, geometry, placement=R.PLACEMENT):
    recs, tol = locked()
    dg = recs[placement]["derived_virtual_geometry"]
    w, h = plate.size
    fascia = next(p for p in B.primitives(geometry, placement, [w, h]) if p["role"] == "fascia_band")
    m, v = measure_plate(plate, kind), measure_vehicle(placed, plate)
    marker_in_plate = bool(_mask(np.asarray(plate), R.VEHICLE_MARKER).any())
    checks = [_check("horizon_y_norm", m["horizon_y_norm"], dg["horizon_y_norm"], tol["horizon_y_norm"]),
              _check("roofline_deg", m["roofline_deg"], dg["roofline_deg"], tol["facade_yaw_deg"]),
              _check("facade_left_x_norm", m["facade_left_x_norm"], min(x for x, _ in fascia["poly"]) / w, tol["anchor_norm"]),
              dict(_check("vehicle_frame_width_pct", v["frame_width_pct"], dg["frame_width_pct"], tol["frame_width_pct"]), basis=PLACEMENT_BASIS),
              dict(_check("vehicle_anchor_x_norm", v["anchor_x_norm"], dg["anchor_x_norm"], tol["anchor_norm"]), basis=PLACEMENT_BASIS),
              {"id": "placement_marker_absent_from_plate", "measured": marker_in_plate, "expected": False, "status": _status(not marker_in_plate),
               "basis": "fail closed: a plate that already holds the marker colour cannot give a placement reading"},
              {"id": "camera_solution_is_locked", "measured": camera, "expected": "0.65 m, 70 mm, 38 deg, pitch 0, roll 0, straight wheels",
               "status": _status(camera_matches_locked(camera, geometry))}]
    return {"checks": checks, "status": "pass" if all(c["status"] == "pass" for c in checks) else "fail",
            "tolerance_source": rel(B.CALIBRATION) + " tolerances", "framing_source": f"{rel(B.CALIBRATION)} {B.MASTER_LAYOUT} {placement} derived_virtual_geometry"}


def _in_ui_rect(x0, y0, x1, y1, w, h):
    return any(not (x1 / w < a or x0 / w > c or y1 / h < b or y0 / h > d) for a, b, c, d in B.UI_SAFE_AREAS.values())


def _zone_masks(poly, w, h, margin=EDGE_MARGIN_PX):
    """The projected zone rasterized as the renderer does, its interior eroded by margin pixels (8-neighbour, no wrap) and the edge band
    between them; every pixel of both must be the plain zone colour."""
    a = np.zeros((h, w, 3), np.uint8)
    R.fill(a, poly, (1, 1, 1))
    m = a[:, :, 0] == 1
    inner = m.copy()
    for _ in range(margin):
        p = np.pad(inner, 1)
        inner = np.logical_and.reduce([p[1 + dy:h + 1 + dy, 1 + dx:w + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
    return inner, m & ~inner


def sign_zones(im, kind, camera, geometry):
    """Pixel and projection framing of the two blank sign zones; the vehicle may hide them later (owner decision 7858521325), the
    frame and the UI never may."""
    a = np.asarray(im)
    h, w = a.shape[:2]
    col = R.colours(kind)
    g = dict(geometry, camera_solutions={"_": camera})
    prims = {p["role"]: p for p in B.primitives(g, "_", [w, h])}
    out, ok = {}, True
    for zone in ("emblem_zone", "wordmark_zone"):
        mk = _mask(a, col[zone])
        ys, xs = np.nonzero(mk)
        poly = np.asarray(prims[zone]["poly"])
        area = 0.5 * abs(np.dot(poly[:, 0], np.roll(poly[:, 1], 1)) - np.dot(poly[:, 1], np.roll(poly[:, 0], 1)))
        if not len(xs):
            r = {"present": False, "status": "fail"}
        else:
            x0, x1, y0, y1 = int(xs.min()), int(xs.max()), int(ys.min()), int(ys.max())
            inner, band = _zone_masks(poly, w, h)
            r = {"present": True, "bbox_px": [x0, y0, x1, y1], "area_ratio": round(float(mk.sum() / area), 4),
                 "touches_frame": x0 == 0 or y0 == 0 or x1 == w - 1 or y1 == h - 1, "in_ui_area": _in_ui_rect(x0, y0, x1, y1, w, h),
                 "plain": bool(inner.any() and mk[inner].all()), "edge_band_plain": bool(band.any() and mk[band].all())}
            r["status"] = _status(MIN_ZONE_AREA_RATIO <= r["area_ratio"] <= MAX_ZONE_AREA_RATIO and not r["touches_frame"] and not r["in_ui_area"]
                                  and r["plain"] and r["edge_band_plain"])
        ok = ok and r["status"] == "pass"
        out[zone] = r
    return {"zones": out, "status": _status(ok), "rule": "each zone whole, inside the frame, clear of the UI areas and plain; occlusion by the vehicle is "
                                                         "accepted; the projected framing is refused at spec build (building_direction.refusals)"}


def photorealism(im, other, png_path, historical, fingerprints):
    case = {"spec": {"native_width": R.CANVAS[0], "native_height": R.CANVAS[1]}, "files": {"composite": str(png_path)},
            "historical_sha256": sorted(historical), "historical_phashes": [Q.phash(other)]}
    dup = Q.run_check(case, "duplicate_historical")
    fp = {"file_sha256": Q.sha256_file(png_path), "canonical_pixel_sha256": F.canonical_pixel_sha256(im), "dhash64": F.dhash64(im), "scene_dhash64": F.scene_dhash64(im)}
    matches = sorted(k[:12] for k, f in fingerprints.items() if F.same_image(fp, f))
    automated = {"image_qc_duplicate_historical": dup["status"], "historical_fingerprint_matches": matches, "compared_fingerprints": len(fingerprints),
                 "exact_native_size": list(im.size) == R.CANVAS}
    human = [{"id": i, "status": "pending-independent-reviewer", "automated": False} for i in HUMAN_ITEMS]
    passed = dup["status"] == "pass" and not matches and automated["exact_native_size"]
    return {"automated": automated, "automated_status": _status(passed), "human_items": human,
            "status": "hold" if passed else "fail",
            "note": "image_qc needs at least one perceptual hash and the pinned historical set has none in its format, so its perceptual leg compares "
                    "against the run's other lighting state; the pinned 716 historical dHash fingerprints are compared by image_fingerprint"}


def exclusion(record, file_digests, historical):
    ex = record["calibration_original_exclusions"]["canonical_pixel_sha256"] + list(file_digests)
    clean = digest("synthetic-clean-provider-original")
    receipt = digest({"synthetic-receipt": clean})
    graph = {clean: {"origin": "original-provider-generation", "provider_receipt_sha256": receipt}}
    derived = digest("synthetic-derived")
    hist0 = sorted(historical)[0]
    graph[derived] = {"derived_from": [hist0]}
    px = record["calibration_original_exclusions"]["canonical_pixel_sha256"]
    stored = {d[:12]: R.registration_refusal(d, ex, historical=historical) for d in px}
    files = [R.registration_refusal(d, ex, historical=historical) for d in file_digests]
    res = {"stored_originals_refused": all(str(v).startswith("calibration-original") for v in list(stored.values()) + files) and len(files) == 2 * len(px),
           "stored_pixel_digests": stored, "stored_file_digests_refused": sum(str(v).startswith("calibration-original") for v in files),
           "stored_file_digests": len(files),
           "clean_provider_original_not_refused_by_this_gate": R.registration_refusal(clean, ex, graph, {receipt: clean}, historical) is None,
           "unrecorded_lineage": R.registration_refusal(digest("unrecorded"), ex, graph, historical=historical)}
    res["status"] = _status(res["stored_originals_refused"] and res["clean_provider_original_not_refused_by_this_gate"]
                            and str(res["unrecorded_lineage"]).startswith("lineage-record-missing"))
    res["gate"] = "calibration_runner.registration_refusal (calibration-original exclusion + pinned historical set + transitive lineage gate)"
    return res, graph, ex


def bad_fixtures(images, record, file_digests, spec, dims, historical, tmp):
    geom = spec["master"]["geometry"]
    cam = record["inputs"]["camera_solution"]
    day = images["daylight"]
    good_placed = R.place_vehicle(day, cam, dims)
    out = {}
    tilted = dict(cam, shift_y=cam["shift_y"] + 0.02)
    reg = registration(R.render(geom, tilted, "daylight", R.CANVAS), "daylight", good_placed, cam, geom)
    out["wrong_horizon"] = {"fixture": "camera shift_y + 0.02 (the horizon moves about 29 px)", "status": reg["status"],
                            "failing": [c["id"] for c in reg["checks"] if c["status"] != "pass"]}
    wide = {k: (v * 1.08 if k in ("length_m", "width_m", "wheelbase_m", "track_m", "front_overhang_m") else v) for k, v in dims.items()}
    reg = registration(day, "daylight", R.place_vehicle(day, cam, wide), cam, geom)
    out["vehicle_width_out_of_tolerance"] = {"fixture": "QX60 proxy plan dimensions scaled by 1.08", "status": reg["status"],
                                             "failing": [c["id"] for c in reg["checks"] if c["status"] != "pass"]}
    hist0 = sorted(historical)[0]
    png = Path(tmp) / "historical-fixture.png"
    day.save(png)
    case = {"spec": {"native_width": R.CANVAS[0], "native_height": R.CANVAS[1]}, "files": {"composite": str(png)},
            "historical_sha256": sorted(set(historical) | {Q.sha256_file(png)}), "historical_phashes": [Q.phash(images["dusk"])]}
    px0 = sorted(R.historical_pixel_digests(historical))[0]
    out["historical_digest"] = {"fixture": "the candidate's file digest listed in the historical file set, a pinned historical file digest and a pinned "
                                           "historical canonical pixel digest presented for registration, and a lineage derived from a pinned historical digest",
                                "registration_of_historical_pixel_digest": R.registration_refusal(px0, [], historical=historical),
                                "image_qc_duplicate_historical": Q.run_check(case, "duplicate_historical")["status"],
                                "registration_of_pinned_historical_digest": R.registration_refusal(hist0, [], historical=historical),
                                "registration_of_derived_from_historical": R.registration_refusal(digest("synthetic-derived"), [], {digest("synthetic-derived"): {"derived_from": [hist0]}},
                                                                                                    historical=historical)}
    h = out["historical_digest"]
    h["status"] = _status(not (h["image_qc_duplicate_historical"] == "fail" and str(h["registration_of_pinned_historical_digest"]).startswith("historical-digest")
                               and str(h["registration_of_historical_pixel_digest"]).startswith("historical-pixels")
                               and str(h["registration_of_derived_from_historical"]).startswith("lineage-reaches-historical-artwork")))
    shifted = dict(cam, shift_x=cam["shift_x"] + 0.16)
    sz = sign_zones(R.render(geom, shifted, "daylight", R.CANVAS), "daylight", shifted, geom)
    out["sign_zone_clipped_by_frame"] = {"fixture": "camera shift_x + 0.16: the right wing and its zones run off the right edge", "status": sz["status"],
                                         "zones": {z: {k: r.get(k) for k in ("touches_frame", "area_ratio")} for z, r in sz["zones"].items()}}
    low = dict(cam, shift_y=cam["shift_y"] + 0.45)
    sz = sign_zones(R.render(geom, low, "daylight", R.CANVAS), "daylight", low, geom)
    out["sign_zone_under_ui_area"] = {"fixture": "camera shift_y + 0.45: the emblem zone falls under the bottom controls area", "status": sz["status"],
                                      "zones": {z: {k: r.get(k) for k in ("in_ui_area", "touches_frame")} for z, r in sz["zones"].items()}}
    marked = np.array(day)
    x0, y0, x1, y1 = next(r["bbox_px"] for z, r in sign_zones(day, "daylight", cam, geom)["zones"].items() if z == "emblem_zone")
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    marked[cy - 5:cy + 5, cx - 5:cx + 5] = (20, 20, 20)
    sz = sign_zones(Image.fromarray(marked), "daylight", cam, geom)
    out["mark_in_sign_zone"] = {"fixture": "a 10 px dark mark inside the blank emblem zone (a generated logo would do this)", "status": sz["status"],
                                "zones": {z: {k: r.get(k) for k in ("plain", "area_ratio")} for z, r in sz["zones"].items()}}
    for k, v in out.items():
        v["rejected"] = v["status"] == "fail"
    return out


PAIR_TOLERANCE_PX = {"horizon_row": 2.0, "horizon_tilt": 2.0, "roofline_row_at_centre": 3.0, "facade_left": 3.0, "facade_right": 3.0,
                     "mullion_spacing": 2.0, "canopy_edge": 3.0, "sign_zone": 3.0}
PAIR_TOLERANCE_DEG = {"roofline_angle": 0.05}


def pair_geometry(im, kind):
    """Pixel measurements for the independent pair comparison: horizon row and tilt from the clean sky-over-ground columns either side of the
    building, roofline (coping) angle and row at the frame centre, the facade's end verticals, the mullion count and rhythm across the glazing,
    the canopy edge and the two sign-zone rectangles. Mock outputs only: the colour masks are the mock palette's."""
    a = np.asarray(im)
    h, w = a.shape[:2]
    col = R.colours(kind)
    sky, ground = _mask(a, col["sky"]), _mask(a, col["ground"])
    n = sky.sum(axis=0)
    clean = (sky | ground).all(axis=0) & ((np.arange(h)[:, None] < n[None, :]) == sky).all(axis=0)
    left, right = clean & (np.arange(w) < w // 2), clean & (np.arange(w) >= w // 2)
    hl = float(np.median(n[left])) if left.any() else None
    hr = float(np.median(n[right])) if right.any() else None
    horizon = hl if hr is None else (hr if hl is None else (hl + hr) / 2)
    first = np.argmax(~sky, axis=0).astype(float)
    xs = np.nonzero((~sky).any(axis=0) & (first < (horizon if horizon is not None else h) - 50))[0]
    m, c = np.polyfit(xs + 0.5, first[xs], 1) if len(xs) > 10 else (None, None)
    mul = _mask(a, col["mullion"])
    out = {"horizon_row": horizon, "horizon_tilt": None if hl is None or hr is None else hr - hl,
           "roofline_angle": None if m is None else round(math.degrees(math.atan(-m)), 4),
           "roofline_row_at_centre": None if m is None else round(float(m * (w / 2) + c), 3),
           "facade_left": int(xs.min()) if len(xs) else None, "facade_right": int(xs.max()) if len(xs) else None}
    if mul.any():
        row = int(np.median(np.nonzero(mul)[0]))
        r = mul[row].astype(int)
        starts, ends = np.nonzero(np.diff(np.r_[0, r]) == 1)[0], np.nonzero(np.diff(np.r_[r, 0]) == -1)[0]
        centres = (starts + ends) / 2
        out.update(mullion_count=len(centres), mullion_spacing=round(float(np.median(np.diff(centres))), 3) if len(centres) > 1 else None)
    else:
        out.update(mullion_count=0, mullion_spacing=None)
    for role, key in (("canopy_edge", "canopy_edge"), ("emblem_zone", "sign_zone_emblem"), ("wordmark_zone", "sign_zone_wordmark")):
        ys, xx = np.nonzero(_mask(a, col[role]))
        out[key] = [int(xx.min()), int(ys.min()), int(xx.max()), int(ys.max())] if len(xx) else None
    return {k: (round(v, 3) if isinstance(v, float) else v) for k, v in out.items()}


def compare_pair(a, b):
    """Agreement of two pair_geometry readings within the stated pixel tolerances; any missing reading fails."""
    checks = []
    for k in ("horizon_row", "horizon_tilt", "roofline_row_at_centre", "facade_left", "facade_right", "mullion_spacing"):
        tol = PAIR_TOLERANCE_PX[k]
        ok = a.get(k) is not None and b.get(k) is not None and abs(a[k] - b[k]) <= tol
        checks.append({"id": k, "dusk": a.get(k), "daylight": b.get(k), "tolerance_px": tol, "status": _status(ok)})
    ok = a.get("roofline_angle") is not None and b.get("roofline_angle") is not None and abs(a["roofline_angle"] - b["roofline_angle"]) <= PAIR_TOLERANCE_DEG["roofline_angle"]
    checks.append({"id": "roofline_angle", "dusk": a.get("roofline_angle"), "daylight": b.get("roofline_angle"),
                   "tolerance_deg": PAIR_TOLERANCE_DEG["roofline_angle"], "status": _status(ok)})
    checks.append({"id": "mullion_count", "dusk": a.get("mullion_count"), "daylight": b.get("mullion_count"), "tolerance": 0,
                   "status": _status(bool(a.get("mullion_count")) and a.get("mullion_count") == b.get("mullion_count"))})
    for k, tol in (("canopy_edge", PAIR_TOLERANCE_PX["canopy_edge"]), ("sign_zone_emblem", PAIR_TOLERANCE_PX["sign_zone"]),
                   ("sign_zone_wordmark", PAIR_TOLERANCE_PX["sign_zone"])):
        ok = a.get(k) is not None and b.get(k) is not None and max(abs(x - y) for x, y in zip(a[k], b[k])) <= tol
        checks.append({"id": k, "dusk": a.get(k), "daylight": b.get(k), "tolerance_px": tol, "status": _status(ok)})
    return {"checks": checks, "status": _status(all(c["status"] == "pass" for c in checks)),
            "failing": [c["id"] for c in checks if c["status"] != "pass"],
            "independent_reviewer_must_confirm": True,
            "note": "automated pixel agreement only; an independent reviewer must confirm the pair geometry on the real generated pair"}


def pair_geometry_fixtures(images, geom, cam):
    dusk = pair_geometry(images["dusk"], "dusk")

    def bent(change):
        g = copy.deepcopy(geom)
        change(g)
        return g
    cases = {"shifted_roofline": ("facade 0.6 m taller (roofline moves)", bent(lambda g: g["massing"].update(facade_height_m=g["massing"]["facade_height_m"] + 0.6)), cam),
             "different_facade_length": ("facade 6 m longer", bent(lambda g: g["massing"].update(facade_width_m=g["massing"]["facade_width_m"] + 6.0)), cam),
             "moved_sign_zone": ("emblem zone 1 m along the facade", bent(lambda g: g["elements"]["emblem_zone"].update(s=[x - 1.0 for x in g["elements"]["emblem_zone"]["s"]])), cam),
             "tilted_horizon": ("camera roll 1 degree", geom, dict(cam, roll_deg=1.0))}
    out = {}
    for name, (what, g, c) in cases.items():
        r = compare_pair(dusk, pair_geometry(R.render(g, c, "daylight", R.CANVAS), "daylight"))
        out[name] = {"fixture": what, "status": r["status"], "failing": r["failing"], "rejected": r["status"] == "fail"}
    return out


def build(spec=None):
    spec = spec or load(B.SPEC_OUT)
    historical = load_full_historical()
    fingerprints = load_historical_fingerprints(pinned=historical)
    dims = qx60_proxy_dims()
    with tempfile.TemporaryDirectory() as tmp:
        record, images, file_digests = R.run(R.frozen_inputs(spec), R.mock_adapter(), Path(tmp) / "private", spec=spec)
        cam, geom = record["inputs"]["camera_solution"], spec["master"]["geometry"]
        qc = {}
        for kind in ("dusk", "daylight"):
            other = images["daylight" if kind == "dusk" else "dusk"]
            png = Path(tmp) / f"{kind}.png"
            images[kind].save(png)
            reg = registration(images[kind], kind, R.place_vehicle(images[kind], cam, dims), cam, geom)
            qc[kind] = {"registration": reg, "sign_zones": sign_zones(images[kind], kind, cam, geom),
                        "photorealism": photorealism(images[kind], other, png, historical, fingerprints)}
        ex, _, _ = exclusion(record, file_digests, historical)
        fixtures = bad_fixtures(images, record, file_digests, spec, dims, historical, tmp)
    pair_cmp = compare_pair(pair_geometry(images["dusk"], "dusk"), pair_geometry(images["daylight"], "daylight"))
    pair_cmp["bad_fixtures"] = pair_geometry_fixtures(images, geom, cam)
    m = {k: measure_plate(images[k], k) for k in ("dusk", "daylight")}
    pair_pixels = {"dusk": m["dusk"], "daylight": m["daylight"], "identical": m["dusk"] == m["daylight"]}
    automated_ok = all(qc[k]["registration"]["status"] == "pass" and qc[k]["sign_zones"]["status"] == "pass" and qc[k]["photorealism"]["automated_status"] == "pass"
                       for k in qc) and ex["status"] == "pass" and pair_pixels["identical"]
    body = {"schema": SCHEMA, "issue": 239, "run": record, "qc": qc, "exclusion": ex, "matched_pair_pixels": pair_pixels, "bad_fixtures": fixtures,
            "placement_proof_vehicle": {"dimensions_m": dims, "basis": "owner-adopted QX60 platform-twin proxy (comment 7859667817) and candidate public "
                                                                       "dimensions; non-OEM, never V5; QC placement proof only"},
            "pair_geometry": pair_cmp,
            "automated_qc": "pass" if automated_ok and pair_cmp["status"] == "pass" else "fail", "every_bad_fixture_rejected": all(v["rejected"] for v in fixtures.values()) and all(v["rejected"] for v in pair_cmp["bad_fixtures"].values()),
            "overall": "hold: automated checks pass on the mock outputs; photorealism needs the independent reviewer on a real image" if automated_ok else "fail",
            "satisfies_real_gates": False, "standing": "mock-only QC on synthetic outputs; never artwork, never certified, never counts"}
    body["qc_sha256"] = digest(body)
    return body


def main(argv=None):
    b = build()
    write(RUN_OUT, b)
    print(f"first candidate mock QC: automated {b['automated_qc']}, every bad fixture rejected {b['every_bad_fixture_rejected']}; {b['overall']}")
    return 0 if b["automated_qc"] == "pass" and b["every_bad_fixture_rejected"] else 1


if __name__ == "__main__":
    sys.exit(main())

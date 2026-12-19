"""Building direction B (owner-selected contemporary luxury dealership) as matched daylight and dusk design specifications.

The owner selected the contemporary luxury dealership direction on 2026-12-18 (issue #239 comments 7857002465 and 7857026310)
and directed that the DAYLIGHT building is the architectural master: dusk uses identical architectural geometry and only the
lighting changes (comment 7857090326). This module encodes that as a contract:

  - the daylight specification (MP-G02) takes its massing and camera from the active MP-G02 virtual calibration records;
  - the dusk specification (MP-G01) is derived from the daylight specification; its geometry and materials are the master's,
    byte for byte, and only its lighting block differs;
  - check_pair refuses any dusk specification whose geometry, materials or any other non-lighting field diverges, and
    records_check reports any divergence between the active MP-G01 and MP-G02 records.

"Building direction B" is not "calibration Option B" (resampling a 2560x1440 original to 1920x1080): that remains not
authorized and has no implementation anywhere in this lane. Facade elements are a proposed virtual design inside the approved
massing, never measurements of a dealership. The owner's reference rendering is referenced, not held: its bytes are not in
this repository and nothing here is drawn from it. The schematic SVGs are drawn from the virtual geometry, labelled as
schematics, and are not artwork, renders or generation inputs. Nothing here generates, dispatches, charges or approves.
"""
import copy
import hashlib
import sys

import numpy as np

from common import MEDIA, OUT, canonical, digest, load, rel, write

import virtual_calibration_scene as V  # noqa: E402
import virtual_layout_calibration as VL  # noqa: E402

SCHEMA = "mp-infiniti-building-direction-v1"
DIRECTION = "building-direction-b-contemporary-luxury"
NOT_THIS = "calibration-option-b-resample"
CALIBRATION = MEDIA / "out" / "virtual-layout-calibration-v1.json"
SCENE_CONTRACT = MEDIA / "marketpass-virtual-scene-contract-v1.json"
SPEC_OUT = OUT / "building-direction-b-spec-v1.json"
SCHEMATICS = OUT / "schematics"
MASTER_LAYOUT, DUSK_LAYOUT = "MP-G02", "MP-G01"
CANVASES = {"mp-ref02-desktop": [1920, 1080], "mp-ref02-desktop-hidpi": [2560, 1440]}
CANVAS_ROLE = {"mp-ref02-desktop": "approved destination canvas (unchanged)",
               "mp-ref02-desktop-hidpi": "private MP-G01 calibration canvas only (owner Option A, PR #235 comment 7851920582); never a destination"}
ALLOWED_VARIANT_KEYS = {"variant", "layout", "lighting", "derived_from"}
GEOMETRY_KEYS = {"geometry", "massing", "elements", "hero_clear_zone", "camera_solution", "camera_solutions", "camera_targets", "facade_width_m",
                 "facade_height_m", "depth_m", "facade_yaw_deg_to_image_plane", "setback_m", "lateral_offset_m", "s", "z", "projection_m", "behind_glass_m",
                 "mullion_pitch_m", "distance_m", "azimuth_deg", "camera_height_m", "focal_mm", "shift_x", "shift_y", "pitch_deg", "roll_deg"}
CLEAR_MARGIN_M = 2.0
CLEAR_HEIGHT_MARGIN_M = 0.5

OWNER = {
    "selection": {"issue": 239, "comment_id": 7857002465, "created_at": "2026-12-19T00:08:20Z",
                  "summary": "Ken selected building Option B, contemporary luxury dealership; Option A, the A+B hybrid and Option C are not selected"},
    "refinement": {"issue": 239, "comment_id": 7857026310, "created_at": "2026-12-19T00:09:40Z",
                   "summary": "single-story rectilinear silver-gray metal-panel fascia, low flat roof, thin warm canopy, full-height glazed showroom with dark "
                              "vertical mullions, warm wood accents and interior light, prominent emblem and spaced wordmark, restrained landscaping; "
                              "omit generic dealer-category lettering; uncluttered hero foreground; identical architecture day and dusk"},
    "daylight_master": {"issue": 239, "comment_id": 7857090326, "created_at": "2026-12-19T00:13:14Z",
                        "summary": "owner prefers the daylight building as master, identical geometry in dusk, not separate architecture"},
}
REFERENCE = {"file": "E532C863-6DCA-4839-828D-E7685CDF6D6A.jpeg", "size": [1140, 856],
             "sha256": "935195c505b2e4ba3a62e0e9c3584755451ed5e51d8d3825ce5a33f8c770b87d",
             "held": False, "status": "referenced-not-held",
             "where": "original bytes remain in the owner's ChatGPT attachment; not committed and not available to this lane",
             "use": "visual direction only: never a production background, never cropped, stretched or measured; no metric architecture is inferred from it",
             "rights": "source provenance and rights unverified"}

# Proposed virtual facade elements inside the approved massing. s runs along the facade from its left end (metres), z is height
# above the ground plane; projection_m is depth toward the apron. A None end closes against the massing. A design proposal only.
ELEMENTS = {
    "roof": {"kind": "low flat roof with thin coping", "coping_m": 0.3},
    "fascia_band": {"s": [0.0, None], "z": [6.2, None], "finish": "brushed silver-gray metal panel, horizontal joints"},
    "wing_left": {"s": [0.0, 10.0], "z": [0.0, 6.2], "finish": "silver-gray metal panel"},
    "wing_right": {"s": [48.0, None], "z": [0.0, 6.2], "finish": "silver-gray metal panel"},
    "glazing": {"s": [10.0, 48.0], "z": [0.0, 6.2], "finish": "full-height clear low-iron glazing", "mullion_pitch_m": 1.9, "mullion_finish": "dark bronze-black"},
    "canopy": {"s": [24.0, 38.0], "z": [3.4, 3.65], "projection_m": 3.0, "finish": "thin warm-toned canopy, wood-look soffit"},
    "entrance": {"s": [28.5, 33.5], "z": [0.0, 2.9], "finish": "glass doors within the glazing"},
    "wood_feature": {"s": [38.5, 46.5], "z": [0.0, 5.6], "behind_glass_m": 4.0, "finish": "warm wood interior feature wall seen through the glazing"},
    "emblem_zone": {"s": [49.5, 53.1], "z": [2.8, 5.2], "finish": "reserved blank panel for the authorized emblem; never drawn by the generator"},
    "wordmark_zone": {"s": [48.5, 54.5], "z": [6.5, 7.3], "finish": "reserved blank band for the authorized spaced wordmark; never drawn by the generator"},
    "planting_left": {"s": [1.0, 9.0], "z": [0.0, 0.6], "projection_m": 1.5, "finish": "restrained low planting bed"},
    "planting_right": {"s": [48.5, 55.0], "z": [0.0, 0.6], "projection_m": 1.5, "finish": "restrained low planting bed"},
}
MATERIALS = {
    "fascia_and_wings": "brushed silver-gray metal panel, satin finish",
    "glazing": "clear low-iron glass, dark bronze-black vertical mullions",
    "canopy": "thin warm-toned canopy with a warm wood-look soffit",
    "interior": "warm wood accents and warm interior lighting visible through the glazing",
    "apron": "uniform dry light-grey concrete forecourt, no painted stripes, no curbs, no wheel stops in the hero footprint",
    "landscaping": "restrained low planting beds at the solid wings only",
    "sky": "clear, uncluttered; no poles, banners or overhead wires",
}
PROHIBITIONS = ["vehicles of any kind anywhere in the image", "people", "parked cars, curbs, kerbs, wheel stops or painted parking stripes in or near the hero footprint",
                "generic dealer-category lettering", "any lettering, logo, emblem or wordmark drawn by the generator",
                "dealer names, phone numbers, prices, flags, banners or temporary signage", "another manufacturer's facade design"]
PROCESS_RULES = ["historical MarketPASS artwork is never an input, reference or likeness target", "the reference rendering's generic dealer-category lettering is omitted",
                 "brand artwork is composited later from authorized vectors only, after rights evidence"]
LIGHTING_STATE = {
    "daylight": {"interior_lights": "on, soft and warm, readable through the glazing", "canopy_downlights": "off", "sign_illumination": "none"},
    "dusk": {"interior_lights": "on, warm 3200 K glow filling the showroom", "canopy_downlights": "on, warm", "sign_illumination": "none (authorized artwork is composited later)"},
}


def _records(cal=None):
    cal = cal or load(CALIBRATION)
    return {lid: {r["placement"]: r for r in cal["layouts"][lid]["records"]} for lid in (MASTER_LAYOUT, DUSK_LAYOUT)}


def _massing(rec):
    return {k: v for k, v in rec["proposed_virtual_design"]["building"].items() if k != "solved"}


def _resolved(b):
    W, H = b["facade_width_m"], b["facade_height_m"]
    out = {}
    for k, e in ELEMENTS.items():
        e = copy.deepcopy(e)
        if "s" in e:
            e["s"] = [e["s"][0], W if e["s"][1] is None else e["s"][1]]
            e["z"] = [e["z"][0], H if e["z"][1] is None else e["z"][1]]
        out[k] = e
    return out


def element_problems(geom):
    """Reasons the facade elements do not fit the approved massing (empty when they fit)."""
    m, el = geom["massing"], geom["elements"]
    W, H = m["facade_width_m"], m["facade_height_m"]
    why = []
    for k, e in el.items():
        if "s" not in e:
            continue
        (s0, s1), (z0, z1) = e["s"], e["z"]
        if not (0 <= s0 < s1 <= W and 0 <= z0 < z1 <= H):
            why.append(f"{k} lies outside the approved massing ({W} m x {H} m)")
    if el["glazing"]["z"][1] > el["fascia_band"]["z"][0] or el["wordmark_zone"]["z"][0] < el["fascia_band"]["z"][0]:
        why.append("the glazing must stop under the fascia band and the wordmark zone must sit on it")
    if not (el["glazing"]["s"][0] <= el["entrance"]["s"][0] and el["entrance"]["s"][1] <= el["glazing"]["s"][1]):
        why.append("the entrance must sit inside the glazing")
    if not (el["wing_right"]["s"][0] <= el["emblem_zone"]["s"][0] and el["emblem_zone"]["s"][1] <= el["wing_right"]["s"][1]):
        why.append("the emblem zone must sit on the solid right wing")
    return why


def master_geometry(cal=None):
    """The daylight master geometry: massing and camera solutions from the active MP-G02 records, the locked camera targets from
    the scene contract, the proposed facade elements and the hero clear zone."""
    recs = _records(cal)[MASTER_LAYOUT]
    t = load(SCENE_CONTRACT)["cameras"]["marketpass-signature"]["design_targets"]
    b = _massing(recs["primary"])
    if any(_massing(r) != b for r in recs.values()):
        raise ValueError("the MP-G02 records disagree on the building massing")
    v = recs["primary"]["scale_vehicle"]["dimensions"]
    reach = round(v["length_m"] - v["wheelbase_m"] / 2, 4)
    dg = recs["primary"]["derived_virtual_geometry"]
    return {
        "source": {"file": rel(CALIBRATION), "layout": MASTER_LAYOUT,
                   "records": {pl: {"record_sha256": r["record_sha256"], "scene_sha256": r["scene_sha256"]} for pl, r in sorted(recs.items())}},
        "camera_targets": {"yaw_deg_from_head_on": t["yaw_deg_from_head_on"], "camera_height_m": t["camera_height_m"], "lens_equivalent_mm": t["lens_equivalent_mm"],
                           "roll_deg": t["roll_deg"], "wheel_steering_deg": t["wheel_steering_deg"], "pitch_deg": 0.0,
                           "source": rel(SCENE_CONTRACT) + " cameras.marketpass-signature.design_targets"},
        "camera_solutions": {pl: r["proposed_virtual_design"]["camera_solution"] for pl, r in sorted(recs.items())},
        "framing": {"vehicle_width_pct": dg["frame_width_pct"], "horizon_y_norm": dg["horizon_y_norm"], "sky_pct": dg["sky_pct"], "placements": sorted(recs),
                    "placement_rule": "centred and right differ by lens shift only; each is its own native composition, never a crop of the other"},
        "massing": b,
        "elements": _resolved(b),
        "scale_vehicle": recs["primary"]["scale_vehicle"],
        "hero_clear_zone": {"x_m": [-(reach + CLEAR_MARGIN_M), reach + CLEAR_MARGIN_M], "y_m": [-(v["width_m"] / 2 + CLEAR_MARGIN_M), v["width_m"] / 2 + CLEAR_MARGIN_M],
                            "z_m": [0.0, round(v["height_m"] + CLEAR_HEIGHT_MARGIN_M, 3)],
                            "basis": "split-agnostic envelope of the scale vehicle (length minus half the wheelbase either side of the axle midpoint) plus "
                                     f"{CLEAR_MARGIN_M} m; no overhang split is assumed; one world zone serves centred and right because placement is lens shift only",
                            "rule": "nothing but the uniform apron surface inside the zone or between it and the camera"},
        "canvases": {p: {"canvas": c, "role": CANVAS_ROLE[p]} for p, c in CANVASES.items()},
        "standing": "proposed virtual design inside the approved massing; not measured, not certified, not a production background",
    }


def variant(geometry, kind, records=None):
    recs = records or _records()
    lid = MASTER_LAYOUT if kind == "daylight" else DUSK_LAYOUT
    rec = recs[lid]["primary"]["proposed_virtual_design"]
    return {"variant": kind, "layout": lid, "geometry": geometry, "geometry_sha256": digest(geometry), "materials": copy.deepcopy(MATERIALS),
            "prohibitions": list(PROHIBITIONS), "process_rules": list(PROCESS_RULES), "direction": DIRECTION,
            "lighting": {"record": {"lighting": rec["lighting"], "surface_response": rec["surface"]}, "state": LIGHTING_STATE[kind],
                         "source": f"{rel(CALIBRATION)} {lid} primary proposed_virtual_design.lighting and .surface"}}


def derive_dusk(master, records=None):
    """The dusk specification from the daylight master: the master's geometry, materials and prohibitions, the dusk lighting only."""
    d = variant(copy.deepcopy(master["geometry"]), "dusk", records)
    d["materials"] = copy.deepcopy(master["materials"])
    d["prohibitions"] = copy.deepcopy(master["prohibitions"])
    d["process_rules"] = copy.deepcopy(master["process_rules"])
    d["direction"] = master["direction"]
    d["derived_from"] = digest(master)
    return d


def _geometry_keys(v, path=""):
    out = []
    if isinstance(v, dict):
        for k, x in v.items():
            if k in GEOMETRY_KEYS:
                out.append(f"{path}.{k}")
            out += _geometry_keys(x, f"{path}.{k}")
    return out


def check_pair(master, dusk):
    """Reasons the dusk specification is refused against the daylight master (empty when it holds)."""
    why = []
    if master.get("variant") != "daylight" or master.get("layout") != MASTER_LAYOUT:
        why.append("the master is the daylight specification of MP-G02")
    if dusk.get("variant") != "dusk" or dusk.get("layout") != DUSK_LAYOUT:
        why.append("the derived specification is the dusk specification of MP-G01")
    if canonical(dusk.get("geometry")) != canonical(master.get("geometry")):
        why.append("dusk geometry diverges from the daylight master geometry")
    if not (dusk.get("geometry_sha256") == master.get("geometry_sha256") == digest(master.get("geometry"))):
        why.append("geometry digests do not bind dusk to the daylight master")
    if canonical(dusk.get("materials")) != canonical(master.get("materials")):
        why.append("dusk materials diverge from the daylight master")
    if dusk.get("derived_from") != digest(master):
        why.append("dusk is not derived from this daylight master")
    fixed = {"geometry", "geometry_sha256", "materials"}
    extra = sorted(k for k in set(master) | set(dusk) if k not in ALLOWED_VARIANT_KEYS | fixed and canonical(master.get(k)) != canonical(dusk.get(k)))
    if extra:
        why.append("dusk differs from the master outside lighting: " + ", ".join(extra))
    bad = _geometry_keys(dusk.get("lighting") or {})
    if bad:
        why.append("the dusk lighting block carries geometry: " + ", ".join(bad))
    if isinstance(master.get("geometry"), dict):
        why += element_problems(master["geometry"])
    return why


def records_check(cal=None):
    """The active MP-G01 (dusk) records against the MP-G02 (daylight) master records: geometry must be identical per placement."""
    recs = _records(cal)
    out = []
    for pl in sorted(recs[MASTER_LAYOUT]):
        a, b = recs[MASTER_LAYOUT][pl], recs[DUSK_LAYOUT].get(pl)
        if b is None:
            out.append({"placement": pl, "identical": False, "differences": ["no MP-G01 record for this placement"]})
            continue
        diff = [k for k in ("building", "camera_solution", "front_wheels", "front_steer_deg")
                if canonical(a["proposed_virtual_design"][k]) != canonical(b["proposed_virtual_design"][k])]
        diff += [k for k in ("canvas", "scale_vehicle") if canonical(a[k]) != canonical(b[k])]
        out.append({"placement": pl, "identical": not diff, "differences": diff,
                    "master_record_sha256": a["record_sha256"], "dusk_record_sha256": b["record_sha256"]})
    return out


def provenance_findings(cal=None):
    """Where the active records' geometry targets cite the dusk sheet although daylight is now the master (numbers unchanged)."""
    recs = _records(cal)
    cites = []
    for lid in (MASTER_LAYOUT, DUSK_LAYOUT):
        dt = recs[lid]["primary"]["design_targets"]
        for k in ("facade_height_m", "facade_yaw_deg", "horizon_y_norm", "placement_horizon_y_norm", "frame_width_pct", "sky_min_pct"):
            src = dt.get(k, {}).get("source", "")
            if src.startswith("ref-mp-dusk"):
                cites.append({"layout": lid, "target": k, "value": dt[k]["value"], "cites": src.split(":")[0]})
    dt = recs[MASTER_LAYOUT]["primary"]["design_targets"]
    h_day, h_place = dt["horizon_y_norm"]["value"], dt["placement_horizon_y_norm"]["value"]
    s_day = recs[MASTER_LAYOUT]["primary"]["proposed_virtual_design"]["surface"]["reflection"]
    s_dusk = recs[DUSK_LAYOUT]["primary"]["proposed_virtual_design"]["surface"]["reflection"]
    return {"geometry_targets_citing_the_dusk_sheet": cites,
            "horizon": {"daylight_sheet_target": h_day, "placement_target_used_by_both": h_place, "difference": round(abs(h_day - h_place), 4),
                        "within_tolerance": abs(h_day - h_place) <= 0.010,
                        "note": "the placement horizon comes from the dusk sheet; the daylight sheet prints its own value; the difference is inside the 0.010 tolerance"},
            "ground_surface": {"daylight": s_day, "dusk": s_dusk, "same_material": s_day["surface"] == s_dusk["surface"],
                               "note": "the active dusk record names a different apron surface from the daylight record; under 'only lighting changes' the master "
                                       "keeps one apron material for both and any dusk sheen is lighting; owner confirmation requested"},
            "ledger_image_space_estimates": "six-layout-authority-v1.json carries 8.0 m and 68.87 deg for MP as image-space estimates fitted to an illustration; "
                                            "the active calibration records (7.6 m, 38 deg, printed design values) are the geometry used here",
            "decision": "numbers stay as they are; re-attributing these targets to the daylight sheet changes record digests and needs the owner to adopt re-derived records"}


# ---- schematic review concepts (virtual geometry only)

def _frame(cam, m):
    pts, tng = VL.facade(cam, m)
    nrm = (pts["back_l_g"] - pts["front_l_g"]) / m["depth_m"]
    return pts["front_l_g"], tng, nrm


def primitives(geometry, placement, canvas):
    """Projected 2D primitives of one composition, each a role with a closed polygon or a polyline. Depends on geometry only."""
    cam, m, el = geometry["camera_solutions"][placement], geometry["massing"], geometry["elements"]
    w, h = canvas
    base, tng, nrm = _frame(cam, m)
    up = np.array([0.0, 0.0, 1.0])

    def P(s, z, d=0.0):
        return base + s * tng + z * up - d * nrm

    def proj(pts):
        return [[round(float(x), 2), round(float(y), 2)] for x, y in V.posed_project(cam, pts, w, h)]

    def box(e, d=0.0):
        return proj([P(e["s"][0], e["z"][0], d), P(e["s"][1], e["z"][0], d), P(e["s"][1], e["z"][1], d), P(e["s"][0], e["z"][1], d)])

    K, _, _ = V.posed_matrices(cam, w, h)
    hy = round(float(K[1, 2]), 2)
    out = [{"role": "sky", "poly": [[0, 0], [w, 0], [w, hy], [0, hy]]}, {"role": "ground", "poly": [[0, hy], [w, hy], [w, h], [0, h]]},
           {"role": "facade", "poly": box({"s": [0, m["facade_width_m"]], "z": [0, m["facade_height_m"]]})}]
    for k in ("wing_left", "wing_right", "glazing", "wood_feature", "entrance", "fascia_band"):
        e = el[k]
        out.append({"role": k, "poly": box(e, -e.get("behind_glass_m", 0.0))})
    g = el["glazing"]
    n = int(round((g["s"][1] - g["s"][0]) / g["mullion_pitch_m"]))
    for i in range(n + 1):
        s = g["s"][0] + i * (g["s"][1] - g["s"][0]) / n
        out.append({"role": "mullion", "line": proj([P(s, g["z"][0]), P(s, g["z"][1])])})
    c = el["canopy"]
    out.append({"role": "canopy", "poly": proj([P(c["s"][0], c["z"][1], c["projection_m"]), P(c["s"][1], c["z"][1], c["projection_m"]),
                                                 P(c["s"][1], c["z"][1]), P(c["s"][0], c["z"][1])])})
    out.append({"role": "canopy_edge", "poly": proj([P(c["s"][0], c["z"][0], c["projection_m"]), P(c["s"][1], c["z"][0], c["projection_m"]),
                                                      P(c["s"][1], c["z"][1], c["projection_m"]), P(c["s"][0], c["z"][1], c["projection_m"])])})
    for k in ("planting_left", "planting_right"):
        e = el[k]
        out.append({"role": "planting", "poly": proj([P(e["s"][0], 0, e["projection_m"]), P(e["s"][1], 0, e["projection_m"]),
                                                       P(e["s"][1], e["z"][1], e["projection_m"]), P(e["s"][0], e["z"][1], e["projection_m"])])})
    out.append({"role": "emblem_zone", "poly": box(el["emblem_zone"])})
    out.append({"role": "wordmark_zone", "poly": box(el["wordmark_zone"])})
    z = geometry["hero_clear_zone"]
    (x0, x1), (y0, y1) = z["x_m"], z["y_m"]
    out.append({"role": "hero_clear_zone", "poly": proj([[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]])})
    from marketpass_virtual_scene import hull
    body = [np.array(p) for p in VL.body(VL.vehicle_points_posed(geometry["scale_vehicle"]["dimensions"]))]
    out.append({"role": "vehicle_envelope", "poly": [[round(float(x), 2), round(float(y), 2)] for x, y in hull(V.posed_project(cam, body, w, h))]})
    out.append({"role": "horizon", "line": [[0, hy], [w, hy]]})
    return out


PALETTE = {
    "daylight": {"sky": "#b9d3ea", "ground": "#c9c7c1", "facade": "#a9adb3", "wing_left": "#a9adb3", "wing_right": "#a9adb3", "fascia_band": "#bfc3c9",
                 "glazing": "#3b4650", "wood_feature": "#8a5a32", "entrance": "#2c353e", "mullion": "#1d2126", "canopy": "#b07a4a", "canopy_edge": "#c8a27a",
                 "planting": "#6f8a5a"},
    "dusk": {"sky": "#1c2438", "ground": "#2b2c31", "facade": "#5e636b", "wing_left": "#5e636b", "wing_right": "#5e636b", "fascia_band": "#6b7078",
             "glazing": "#e9b46a", "wood_feature": "#c88a4c", "entrance": "#f2c27f", "mullion": "#15181c", "canopy": "#f0c27b", "canopy_edge": "#d9a35f",
             "planting": "#2f3d2c"},
}
OUTLINE = {"vehicle_envelope": "#ffffff", "emblem_zone": "#d04a4a", "wordmark_zone": "#d04a4a", "hero_clear_zone": "#2f7fd1", "horizon": "#6fa8dc"}
SCHEMATIC_LABEL = "SCHEMATIC REVIEW CONCEPT - VIRTUAL GEOMETRY - NOT ARTWORK - NOT A RENDER"


def svg(spec, placement, profile):
    w, h = CANVASES[profile]
    pal = PALETTE[spec["variant"]]

    def pts(ps):
        return " ".join(f"{float(x):.2f},{float(y):.2f}" for x, y in ps)

    lines = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">']
    for p in primitives(spec["geometry"], placement, (w, h)):
        r = p["role"]
        if "line" in p:
            lines.append(f'<polyline points="{pts(p["line"])}" fill="none" stroke="{OUTLINE.get(r) or pal[r]}" stroke-width="{2 if r == "horizon" else 1.5}"/>')
        elif r in OUTLINE:
            lines.append(f'<polygon points="{pts(p["poly"])}" fill="none" stroke="{OUTLINE[r]}" stroke-width="2" stroke-dasharray="8 6"/>')
        else:
            lines.append(f'<polygon points="{pts(p["poly"])}" fill="{pal[r]}" stroke="#202020" stroke-width="0.8"/>')
    fs = round(h / 60)
    head = [SCHEMATIC_LABEL,
            f"building direction B, {spec['variant']}{' (architectural master)' if spec['variant'] == 'daylight' else ' (geometry of the daylight master)'}"
            f" - {spec['layout']} {placement} - {profile} {w}x{h}",
            "red dashed: reserved blank sign zones, authorized emblem and wordmark only after rights evidence; blue dashed: hero clear zone; "
            "white dashed: scale-vehicle envelope (placeholder dimensions)",
            "facade elements are a proposed virtual design, not measurements"]
    lines.append(f'<rect x="0" y="0" width="{w}" height="{round(fs * 6.2)}" fill="#000000" fill-opacity="0.72"/>')
    for i, t in enumerate(head):
        lines.append(f'<text x="{fs}" y="{round(fs * (1.5 + 1.4 * i))}" fill="#ffffff" font-family="monospace" font-size="{fs if i < 2 else round(fs * 0.85)}">{t}</text>')
    lines.append("</svg>")
    return "\n".join(lines) + "\n"


UI_SAFE_AREAS = {"left_info": [0.0, 0.0, 0.34, 1.0], "header": [0.0, 0.0, 1.0, 0.1], "controls": [0.0, 0.9, 1.0, 1.0]}
UI_SAFE_SOURCE = "scripts/marketpass-media/photographic/out/MP-01..MP-04.spec.json safe_areas_normalized (identical for all four)"
SIGN_MIN_VISIBLE = {"emblem_zone": 0.9, "wordmark_zone": 0.7}


def _inside_convex(poly, p):
    sign = None
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
        if c != 0:
            if sign is None:
                sign = c > 0
            elif sign != (c > 0):
                return False
    return True


def sign_visibility(geometry):
    """Share of each reserved sign zone that is inside the canvas, outside the UI safe areas and not behind the hero vehicle (the
    scale vehicle's body box), per placement and canvas. Lens-shift placement moves vehicle and building together, so occlusion is
    the same in both placements; only the canvas edges and UI areas differ."""
    from marketpass_virtual_scene import hull
    body = [np.array(p) for p in VL.body(VL.vehicle_points_posed(geometry["scale_vehicle"]["dimensions"]))]
    up = np.array([0.0, 0.0, 1.0])
    out = {}
    for zone in ("emblem_zone", "wordmark_zone"):
        e = geometry["elements"][zone]
        for pl, cam in sorted(geometry["camera_solutions"].items()):
            base, tng, _ = _frame(cam, geometry["massing"])
            pts = [base + s * tng + z * up for s in np.linspace(e["s"][0], e["s"][1], 13) for z in np.linspace(e["z"][0], e["z"][1], 7)]
            for profile, (w, h) in CANVASES.items():
                hv = hull(V.posed_project(cam, body, w, h))
                ok = 0
                for x, y in V.posed_project(cam, pts, w, h):
                    xn, yn = x / w, y / h
                    if 0 <= xn <= 1 and 0 <= yn <= 1 and not _inside_convex(hv, (x, y)) \
                            and not any(a <= xn <= c and b <= yn <= d for a, b, c, d in UI_SAFE_AREAS.values()):
                        ok += 1
                out[f"{zone}/{pl}/{profile}"] = round(ok / len(pts), 3)
    return {"visible_share": out, "minimum": SIGN_MIN_VISIBLE, "ui_safe_areas": UI_SAFE_AREAS, "ui_safe_source": UI_SAFE_SOURCE,
            "meets_minimum": all(v >= SIGN_MIN_VISIBLE[k.split("/")[0]] for k, v in out.items()),
            "finding": "at the locked camera the hero vehicle covers the facade centre in both placements; the zones sit on the solid right wing "
                       "and the fascia above it, the part of the facade left visible beside the vehicle and outside the UI areas"}


def clearance(geometry):
    """Distance from the hero clear zone to the nearest scene element, and whether every element lies beyond the zone from the camera."""
    cam, m, el = geometry["camera_solutions"]["primary"], geometry["massing"], geometry["elements"]
    base, tng, nrm = _frame(cam, m)
    up = np.array([0.0, 0.0, 1.0])
    z = geometry["hero_clear_zone"]
    pts = np.array([base + s * tng + zz * up - e.get("projection_m", 0.0) * nrm for e in el.values() if "s" in e for s in e["s"] for zz in e["z"]])
    lo = np.array([z["x_m"][0], z["y_m"][0], z["z_m"][0]])
    hi = np.array([z["x_m"][1], z["y_m"][1], z["z_m"][1]])
    d = np.linalg.norm(np.maximum(0, np.maximum(lo - pts, pts - hi)), axis=1)
    _, R, c = V.posed_matrices(cam, 1920, 1080)
    depth = (pts - c) @ R[2]
    zone_far = max(float((np.array([x, y, zz]) - c) @ R[2]) for x in z["x_m"] for y in z["y_m"] for zz in z["z_m"])
    return {"min_distance_m": round(float(d.min()), 3), "all_elements_beyond_zone": bool(depth.min() > zone_far),
            "nearest_element_depth_m": round(float(depth.min()), 3), "zone_far_depth_m": round(zone_far, 3)}


OPEN_EVIDENCE = [
    {"id": "emblem-and-wordmark-rights", "owner": "ken",
     "need": "evidence of permitted INFINITI emblem and wordmark use for this artwork (the emblem registry holds no licence); until then the sign zones stay blank"},
    {"id": "reference-original-bytes", "owner": "ken", "need": "original bytes and a source/rights statement for the reference rendering (sha256 935195c5...) if it is to be pinned"},
    {"id": "iredi-references", "owner": "external-evidence",
     "need": "authorized IREDI conceptual elevations or material standards (pohwarchitects national facility program is a lead only); the owner chose a generic "
             "contemporary design, so these corroborate, they are not required"},
    {"id": "ground-surface", "owner": "ken", "need": "confirm one apron material for day and dusk (the active dusk record names wet-look asphalt)"},
]


def build(cal=None):
    records = _records(cal)
    geometry = master_geometry(cal)
    master = variant(geometry, "daylight", records)
    dusk = derive_dusk(master, records)
    files = {}
    for spec in (master, dusk):
        for profile in CANVASES:
            for pl in geometry["framing"]["placements"]:
                files[f"building-b-{spec['variant']}-{spec['layout'].lower()}-{pl}-{profile}.svg"] = svg(spec, pl, profile)
    body = {"schema": SCHEMA, "direction": DIRECTION, "is_not": NOT_THIS, "issue": 239, "owner": OWNER, "reference": REFERENCE,
            "master": master, "dusk": dusk, "pair_check": check_pair(master, dusk), "records_check": records_check(cal),
            "provenance_findings": provenance_findings(cal), "element_problems": element_problems(geometry), "clearance": clearance(geometry),
            "sign_visibility": sign_visibility(geometry),
            "schematics": {n: {"sha256": hashlib.sha256(t.encode()).hexdigest(), "path": rel(SCHEMATICS / n)} for n, t in sorted(files.items())},
            "open_evidence": OPEN_EVIDENCE,
            "standing": "proposed design specification for owner review; not artwork, not certified, not a generation input until separately accepted"}
    body["spec_sha256"] = digest(body)
    return body, files


def main(argv=None):
    body, files = build()
    write(SPEC_OUT, body)
    for n, t in files.items():
        write(SCHEMATICS / n, t)
    print(f"building direction B: pair check {'holds' if not body['pair_check'] else 'REFUSED'}; MP-G01 records identical to the master "
          f"{all(r['identical'] for r in body['records_check'])}; {len(files)} schematics")
    return 0 if not body["pair_check"] else 1


if __name__ == "__main__":
    sys.exit(main())

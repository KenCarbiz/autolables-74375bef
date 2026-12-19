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
import math
import re
import sys
import unicodedata

import numpy as np

from common import MEDIA, OUT, canonical, digest, load, rel, write

import virtual_calibration_scene as V  # noqa: E402
import virtual_layout_calibration as VL  # noqa: E402

SCHEMA = "mp-infiniti-building-direction-v1"
DIRECTION = "building-direction-b-contemporary-luxury"
NOT_THIS = "calibration-option-b-resample"
CALIBRATION = MEDIA / "out" / "virtual-layout-calibration-v1.json"
SCENE_CONTRACT = MEDIA / "marketpass-virtual-scene-contract-v1.json"
ANNOTATIONS = MEDIA / "photographic" / "reference-annotations-v1.json"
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
INCH = 0.0254
# Candidate public dimensions of every model that shares the MP-G01/MP-G02 backgrounds (evidence/infiniti-2027, unverified), used only
# to build a conservative, split-agnostic worst-case envelope: the farthest body point from the axle midpoint is at most
# length - wheelbase / 2 whatever the overhang split.
ENVELOPE_MODELS = {
    "QX60": {"length_in": 198.0, "wheelbase_in": 114.2, "width_in": 78.0, "height_in": 69.7, "claims": ["60-01", "60-02", "60-03", "60-04", "G1-01", "G1-02", "G1-03", "G1-06"],
             "note": "2027 brochure drawing read visually in research pass 3 (candidate); body width"},
    "QX65": {"length_in": 198.5, "wheelbase_in": 114.17, "width_in": 77.9, "height_in": 69.7, "claims": ["65-01", "65-03", "G4-35", "P4-G1-08"],
             "owner_decision": {"issue": 239, "comment_id": 7859676133, "adopted": "198.5 in (5040.8 mm), the body figure"},
             "note": "length 198.5 in by owner decision (comment 7859676133; 4 sources: brochure drawing, press kit, US specs, owner's manual); the readings "
                     "198.9 (with plate bracket, 3 sources) and 199.2 (one dealer page, not adopted) are kept in conflicts-v1.json resolved_by_owner"},
    "QX80": {"length_in": 211.2, "wheelbase_in": 121.1, "width_in": 83.3, "height_in": 78.0, "claims": ["80-01", "80-19", "G4-46"],
             "note": "wheelbase, length and heights (77.0/76.6/78.0) from the 2027 brochure drawing p68 read visually in research pass 3, candidates only; "
                     "83.3 in body width from the US specs (92.5 in is mirror-inclusive); height is the tallest trim"},
}
LIGHTING_NUMBER = {"sun_elevation_deg": (-18.0, 90.0), "sun_azimuth_deg_vehicle_frame": (-360.0, 360.0), "key_elevation_deg": (-90.0, 90.0),
                   "contact_shadow_falloff_m": (0.01, 1.0), "apron_sheen_reflectance": (0.0, 0.3)}
LIGHTING_COLOUR_KEYS = {"sun", "sky", "facade"}
COLOUR_TEMPERATURE_K = (1000.0, 20000.0)
SUN_BY_KIND = {"daylight": (0.0, 90.0), "dusk": (-18.0, 0.0)}
MATERIAL_WORDS = re.compile(r"(?i)\b(asphalt|concrete|marble|stone|granite|brick|metal|panel|anodi[sz]ed|alumin(i)?um|timber|wood|oak|walnut|terrazzo|"
                            r"glass|glazing|tile|paint|finish|cladding|gold|chrome|steel|surface|material|veneer|copper|brass)(s|es)?\b")
ZERO_WIDTH = re.compile("[\u00ad\u180e\u200b-\u200f\u2060-\u2064\ufeff]")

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
DECISIONS = {
    "ground_surface": {"issue": 239, "comment_id": 7858510008, "created_at": "2026-12-19T01:36:20Z",
                       "decision": "one uniform dry light-grey concrete apron for daylight and dusk; dusk adds only the apron sheen lighting term (0.18 dusk, "
                                   "0.06 daylight); no wet look, no asphalt, no puddle reflections; the MP-G01 record's 'wet-look dark asphalt' is superseded as a "
                                   "design input"},
    "sign_zone_visibility": {"issue": 239, "comment_id": 7858521325, "created_at": "2026-12-19T01:37:04Z", "quote": "it's ok if logo is not visible",
                             "decision": "option 1: the hero vehicle, any model and either placement, may partly or fully hide the emblem and wordmark zones; "
                                         "framing stays a hard rule (zones fully in frame, clear of UI areas, never clipped by the canvas edge); no massing change; "
                                         "no per-image compositing; the rights item stays open and the zones stay blank"},
    "logo_use": {"issue": 239, "comment_id": 7865331244, "created_at": "2026-12-19T10:23:04Z", "option": 1,
                 "decision": "D8 closed as an owner-accepted item: the INFINITI emblem and wordmark may appear in MarketPASS dealership backgrounds for Harte "
                             "INFINITI's own marketing, under Harte's dealer rights; no legal conclusion"},
}
LOGO_APPLICATION = {
    "decision": {"issue": 239, "comment_id": 7865331244, "option": 1},
    "scope": "Harte INFINITI",
    "generation": "never generated: every prompt keeps the sign zones blank and names no brand",
    "placement": "after generation, the official INFINITI logo artwork file is placed into the sign zones unedited",
    "colours": ["white", "black"],
    "retailer_lettering": False,
    "branding_instances_in_frame": 1,
    "asset": {"id": "official-logo-asset", "status": "open", "sha256": None,
              "rule": "Ken supplies the official INFINITI logo file (brand site or dealer portal), pinned by sha256; until it exists the zones stay blank"},
    "followup": {"id": "post-generation-logo-placement", "status": "specify and review before implementation; not implemented",
                 "requirements": ["placement inside the reserved sign zones only", "perspective matched to the facade plane of the virtual geometry",
                                  "vehicle occlusion respected (the logo sits behind the hero vehicle)", "the placed file is byte-identical to the pinned asset before warping",
                                  "white or black only; branding once; no 'Retailer' lettering", "lineage records the asset digest and the placement transform"]},
    "other_dealers": "any use for another dealer needs a separate owner decision",
}


def logo_problems(logo):
    """Reasons the logo application breaks the owner's D8 constraints (empty when it holds)."""
    why = []
    if (logo.get("decision") or {}).get("comment_id") != 7865331244:
        why.append("the logo application cites the D8 decision (comment 7865331244)")
    if logo.get("scope") != "Harte INFINITI":
        why.append("the logo scope is Harte INFINITI only; another dealer needs a separate decision")
    if not str(logo.get("generation", "")).startswith("never generated"):
        why.append("the logo is never generated")
    if not set(logo.get("colours") or []) <= {"white", "black"} or not logo.get("colours"):
        why.append("the logo is white or black only")
    if logo.get("retailer_lettering") is not False or logo.get("branding_instances_in_frame") != 1:
        why.append("no 'Retailer' lettering and branding once in the frame")
    a = logo.get("asset") or {}
    if a.get("id") != "official-logo-asset" or (a.get("status") != "open" and not re.fullmatch(r"[0-9a-f]{64}", str(a.get("sha256")))):
        why.append("the official logo asset stays open until it is pinned by sha256")
    if "not implemented" not in str((logo.get("followup") or {}).get("status", "")):
        why.append("post-generation logo placement is specified and reviewed before it is implemented")
    return why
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
    "emblem_zone": {"s": [50.4, 53.4], "z": [2.8, 5.2], "finish": "reserved blank panel for the authorized emblem; never drawn by the generator"},
    "wordmark_zone": {"s": [48.8, 53.4], "z": [6.5, 7.3], "finish": "reserved blank band for the authorized spaced wordmark; never drawn by the generator"},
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
    "daylight": {"interior_lights": "on, soft and warm, visible inside the showroom", "canopy_downlights": "off", "sign_illumination": "none"},
    "dusk": {"interior_lights": "on, warm 3200 K glow filling the showroom", "canopy_downlights": "on, warm", "sign_illumination": "none; authorized artwork is composited later"},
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


def worst_case_envelope():
    """Split-agnostic envelope over every model sharing the MarketPASS backgrounds: reach = max(length - wheelbase / 2)."""
    rows = {m: {"reach_m": round((d["length_in"] - d["wheelbase_in"] / 2) * INCH, 5), "half_width_m": round(d["width_in"] * INCH / 2, 5),
                "height_m": round(d["height_in"] * INCH, 5), **d} for m, d in ENVELOPE_MODELS.items()}
    return {"models": rows, "reach_m": max(r["reach_m"] for r in rows.values()), "half_width_m": max(r["half_width_m"] for r in rows.values()),
            "height_m": max(r["height_m"] for r in rows.values()), "status": "candidate public dimensions; conservative envelope only, never a vehicle dimension",
            "rule": "farthest body point from the axle midpoint is at most length - wheelbase / 2 for any overhang split"}


PER_MODEL_OVERHANG = {
    "QX60": {"front_overhang_m": 0.982, "rear_overhang_m": 1.14652, "claims": ["P4-G1-01", "60-04", "G1-01"],
             "owner_adoption": {"decision_id": "owner-adopted-platform-twin-qx60-overhang", "issue": 239, "comment_id": 7859667817,
                                "standing": "owner-adopted platform-twin proxy; not OEM, not verified; independent review still applies"},
             "note": "front 982 mm from the 2022 Pathfinder NHTSA test (predates the 2026 QX60 body change; comment 7859671657); rear = published total minus front"}}


def per_model_envelopes(env):
    """One envelope per model for analysis: the QX60 uses the owner-adopted overhang split; QX65 and QX80 keep the split-agnostic reach.
    The shared-background clear zone and the worst-case envelope are not affected."""
    out = {}
    for m, d in env["models"].items():
        half_wb = d["wheelbase_in"] * INCH / 2
        o = PER_MODEL_OVERHANG.get(m)
        front = round(half_wb + o["front_overhang_m"], 5) if o else d["reach_m"]
        rear = round(half_wb + o["rear_overhang_m"], 5) if o else d["reach_m"]
        out[m] = {"front_reach_m": front, "rear_reach_m": rear, "half_width_m": d["half_width_m"], "height_m": d["height_m"],
                  "basis": "owner-adopted overhang split" if o else "split-agnostic (length - wheelbase / 2 either side)",
                  **({"owner_adoption": o["owner_adoption"], "claims": o["claims"], "note": o["note"]} if o else {})}
    return out


def envelope_problems(env, twins=None, per_model=None):
    """The worst-case envelope takes only the models' own candidate dimensions; platform-twin (Pathfinder) evidence never feeds it.
    A per-model envelope may carry platform-twin evidence only with the owner's adoption record (comment 7859667817)."""
    if twins is None:
        from common import EVIDENCE
        p = EVIDENCE / "research-pass-4-v1.json"
        twins = {r["id"] for r in load(p)["records"] if r.get("evidence_class") == "platform-twin"} if p.exists() else set()
    why = []
    for m, d in env["models"].items():
        if set(d.get("claims", [])) & set(twins) or "pathfinder" in canonical(d).lower():
            why.append(f"{m}: platform-twin evidence may not feed the worst-case envelope")
    import evidence_intake as EI
    for m, d in (per_model or {}).items():
        twin = bool(set(d.get("claims", [])) & set(twins)) or "pathfinder" in canonical(d).lower()
        if twin and not (m == "QX60" and EI.adoption_valid(d.get("owner_adoption"))):
            why.append(f"{m}: platform-twin evidence feeds a per-model envelope only with the owner adoption for the QX60")
    return why


def envelope_box(env, rear_reach_m=None):
    """Envelope corners; +X is the nose. rear_reach_m (analysis only) replaces the reach behind the axle midpoint."""
    r, hw, h = env["reach_m"], env["half_width_m"], env["height_m"]
    rr = r if rear_reach_m is None else rear_reach_m
    return [np.array([x, y, z]) for x in (-rr, r) for y in (-hw, hw) for z in (0.0, h)]


def master_geometry(cal=None):
    """The daylight master geometry: massing and camera solutions from the active MP-G02 records, the locked camera targets from
    the scene contract, the proposed facade elements and the hero clear zone."""
    recs = _records(cal)[MASTER_LAYOUT]
    t = load(SCENE_CONTRACT)["cameras"]["marketpass-signature"]["design_targets"]
    b = _massing(recs["primary"])
    if any(_massing(r) != b for r in recs.values()):
        raise ValueError("the MP-G02 records disagree on the building massing")
    env = worst_case_envelope()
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
        "vehicle_envelope": env,
        "hero_clear_zone": {"x_m": [-round(env["reach_m"] + CLEAR_MARGIN_M, 5), round(env["reach_m"] + CLEAR_MARGIN_M, 5)],
                            "y_m": [-round(env["half_width_m"] + CLEAR_MARGIN_M, 5), round(env["half_width_m"] + CLEAR_MARGIN_M, 5)],
                            "z_m": [0.0, round(env["height_m"] + CLEAR_HEIGHT_MARGIN_M, 3)],
                            "basis": "the split-agnostic worst-case envelope of QX60, QX65 and QX80 (vehicle_envelope) plus "
                                     f"{CLEAR_MARGIN_M} m; no overhang split is assumed; one world zone serves centred and right because placement is lens shift only; "
                                     "the half-width is body width (mirrors excluded): the widest mirror-inclusive figure, 92.5 in (QX80), adds about 0.12 m a side at "
                                     "the front, toward frame-left, and stays inside the clear-zone margin",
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
            "lighting": lighting_block(rec, kind, f"{rel(CALIBRATION)} {lid} primary proposed_virtual_design.lighting and .surface")}


def lighting_block(rec, kind, source):
    """The allowlisted lighting of one variant. The record's ground material name is not carried: the apron material is the master's;
    only its lighting-dependent sheen (reflectance) is kept."""
    li, sh = rec["lighting"], rec["surface"]["shadow"]
    out = {"kind": li["kind"], "colour_temperature_k": dict(li["colour_temperature_k"]), "sun_elevation_deg": li["sun_elevation_deg"],
           "sun_azimuth_deg_vehicle_frame": li.get("sun_azimuth_deg_vehicle_frame"), "fill": li["fill"],
           "shadow_penumbra": sh["penumbra"], "contact_shadow_falloff_m": sh["contact_falloff_m"],
           "apron_sheen_reflectance": rec["surface"]["reflection"]["ground_reflectance"], "source": source, **LIGHTING_STATE[kind]}
    for k in ("key", "key_elevation_deg"):
        if k in li:
            out[k] = li[k]
    return out


def _clean(text):
    return ZERO_WIDTH.sub("", unicodedata.normalize("NFKC", text))


def lighting_vocabulary():
    """The only text a lighting block may carry, field by field: the values the active records and LIGHTING_STATE use."""
    recs = _records()
    vocab = {"kind": set(LIGHTING_STATE), "key": set(), "fill": set(), "shadow_penumbra": set(),
             "source": {f"{rel(CALIBRATION)} {lid} primary proposed_virtual_design.lighting and .surface" for lid in (MASTER_LAYOUT, DUSK_LAYOUT)}}
    for lid in (MASTER_LAYOUT, DUSK_LAYOUT):
        rec = recs[lid]["primary"]["proposed_virtual_design"]
        for k in ("key", "fill"):
            if k in rec["lighting"]:
                vocab[k].add(rec["lighting"][k])
        vocab["shadow_penumbra"].add(rec["surface"]["shadow"]["penumbra"])
    for st in LIGHTING_STATE.values():
        for k, v in st.items():
            vocab.setdefault(k, set()).add(v)
    return vocab


def lighting_problems(lighting, variant_kind=None, vocab=None):
    """Reasons a lighting block carries anything but lighting (empty when it holds). Keys are an allowlist; text fields take only the
    enumerated vocabulary, scanned after NFKC normalization and zero-width stripping, ASCII only, with a best-effort material word list
    as a second line; numbers are finite and inside physical ranges; the kind and the sun are bound to the variant."""
    vocab = vocab or lighting_vocabulary()
    why = []
    if not isinstance(lighting, dict):
        return ["lighting must be an object"]
    for k, v in lighting.items():
        if k == "colour_temperature_k":
            ok = isinstance(v, dict) and set(v) <= LIGHTING_COLOUR_KEYS and all(
                isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and COLOUR_TEMPERATURE_K[0] <= x <= COLOUR_TEMPERATURE_K[1] for x in v.values())
            if not ok:
                why.append("lighting.colour_temperature_k allows only finite sun, sky and facade values of 1000-20000 K")
        elif k in LIGHTING_NUMBER:
            lo, hi = LIGHTING_NUMBER[k]
            if v is None and k == "sun_azimuth_deg_vehicle_frame":
                continue
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                why.append(f"lighting.{k} must be a finite number")
            elif not lo <= v <= hi:
                why.append(f"lighting.{k} must be within {lo}..{hi}")
        elif k in vocab:
            if not isinstance(v, str):
                why.append(f"lighting.{k} must be text")
                continue
            c = _clean(v)
            if c != v or not c.isascii():
                why.append(f"lighting.{k} carries hidden or non-ASCII characters")
            if MATERIAL_WORDS.search(c) and k != "source":
                why.append(f"lighting.{k} names a material or finish: {MATERIAL_WORDS.search(c).group(0)}")
            if v not in vocab[k]:
                why.append(f"lighting.{k} is not in the lighting vocabulary")
        else:
            why.append(f"lighting.{k} is not an allowed lighting key")
    for k in ("kind", "sun_elevation_deg", "colour_temperature_k", "fill"):
        if k not in lighting:
            why.append(f"lighting.{k} is required")
    if variant_kind is not None:
        if lighting.get("kind") != variant_kind:
            why.append(f"lighting.kind must be the variant's kind ({variant_kind})")
        el = lighting.get("sun_elevation_deg")
        lo, hi = SUN_BY_KIND.get(variant_kind, (-90, 90))
        if isinstance(el, (int, float)) and not isinstance(el, bool) and math.isfinite(el) and not lo <= el <= hi:
            why.append(f"lighting.sun_elevation_deg {el} does not fit {variant_kind}")
    return why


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


def _safe_digest(v):
    try:
        return digest(v)
    except (ValueError, TypeError):
        return None


def _same(a, b):
    da = _safe_digest(a)
    return da is not None and da == _safe_digest(b)


def check_pair(master, dusk):
    """Reasons the dusk specification is refused against the daylight master (empty when it holds)."""
    why = []
    if _safe_digest(master) is None or _safe_digest(dusk) is None:
        why.append("a specification carries a non-finite or non-JSON value")
    if master.get("variant") != "daylight" or master.get("layout") != MASTER_LAYOUT:
        why.append("the master is the daylight specification of MP-G02")
    if dusk.get("variant") != "dusk" or dusk.get("layout") != DUSK_LAYOUT:
        why.append("the derived specification is the dusk specification of MP-G01")
    if not _same(dusk.get("geometry"), master.get("geometry")):
        why.append("dusk geometry diverges from the daylight master geometry")
    if not (dusk.get("geometry_sha256") == master.get("geometry_sha256") == _safe_digest(master.get("geometry"))):
        why.append("geometry digests do not bind dusk to the daylight master")
    if not _same(dusk.get("materials"), master.get("materials")):
        why.append("dusk materials diverge from the daylight master")
    if dusk.get("derived_from") != _safe_digest(master):
        why.append("dusk is not derived from this daylight master")
    fixed = {"geometry", "geometry_sha256", "materials"}
    extra = sorted(k for k in set(master) | set(dusk) if k not in ALLOWED_VARIANT_KEYS | fixed and not _same(master.get(k), dusk.get(k)))
    if extra:
        why.append("dusk differs from the master outside lighting: " + ", ".join(extra))
    bad = _geometry_keys(dusk.get("lighting") or {})
    if bad:
        why.append("the dusk lighting block carries geometry: " + ", ".join(bad))
    for name, spec in (("master", master), ("dusk", dusk)):
        why += [f"{name} {w}" for w in lighting_problems(spec.get("lighting"), spec.get("variant"))]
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
    printed = [{"image": a["image"], "layout": a["layout"], "printed": a["printed"], "value": a["value"]}
               for a in load(ANNOTATIONS)["illustrated_values"]
               if a.get("parameter") == "camera_distance_m" and a.get("kind") == "printed" and a.get("layout") in (MASTER_LAYOUT, DUSK_LAYOUT)]
    solved = recs[MASTER_LAYOUT]["primary"]["proposed_virtual_design"]["camera_solution"]["distance_m"]
    return {"geometry_targets_citing_the_dusk_sheet": cites,
            "camera_distance": {"solved_m": solved, "printed_by_sheet": printed, "source": rel(ANNOTATIONS),
                                "daylight_sheet_difference_m": next((round(solved - x["value"], 4) for x in printed if x["image"] == "ref-mp-daylight"), None),
                                "note": "the distance is solved from the framing; the daylight master sheet prints 16.176 m and the dusk sheet 16.18 m (the overview grid "
                                        "prints 7.6 m); recorded beside the dusk-sheet citations, numbers unchanged"},
            "horizon": {"daylight_sheet_target": h_day, "placement_target_used_by_both": h_place, "difference": round(abs(h_day - h_place), 4),
                        "within_tolerance": abs(h_day - h_place) <= 0.010,
                        "note": "the placement horizon comes from the dusk sheet; the daylight sheet prints its own value; the difference is inside the 0.010 tolerance"},
            "ground_surface": {"daylight_record": s_day, "dusk_record": s_dusk, "same_material_in_records": s_day["surface"] == s_dusk["surface"],
                               "superseded_design_input": {"layout": DUSK_LAYOUT, "surface": s_dusk["surface"], "ground_reflectance": s_dusk["ground_reflectance"],
                                                           "superseded_by": {"issue": 239, "comment_id": DECISIONS["ground_surface"]["comment_id"]}},
                               "decision": DECISIONS["ground_surface"]["decision"],
                               "records": "the active MP-G01 and MP-G02 records stay untouched (their digests unchanged) until they are re-derived and adopted; any "
                                          "re-derived record and every prompt use the dry light-grey concrete apron"},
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
    body = envelope_box(geometry["vehicle_envelope"])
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
            "red dashed: reserved blank sign zones (authorized artwork only after rights evidence); blue dashed: hero clear zone",
            "white dashed: worst-case envelope of QX60, QX65 and QX80 (candidate dimensions); the vehicle may hide the sign zones (owner, #239 7858521325)",
            "facade elements are a proposed virtual design, not measurements"]
    lines.append(f'<rect x="0" y="0" width="{w}" height="{round(fs * 7.6)}" fill="#000000" fill-opacity="0.72"/>')
    for i, t in enumerate(head):
        lines.append(f'<text x="{fs}" y="{round(fs * (1.5 + 1.4 * i))}" fill="#ffffff" font-family="monospace" font-size="{fs if i < 2 else round(fs * 0.85)}">{t}</text>')
    lines.append("</svg>")
    return "\n".join(lines) + "\n"


UI_SAFE_AREAS = {"left_info": [0.0, 0.0, 0.34, 1.0], "header": [0.0, 0.0, 1.0, 0.1], "controls": [0.0, 0.9, 1.0, 1.0]}
UI_SAFE_SOURCE = "scripts/marketpass-media/photographic/out/MP-01..MP-04.spec.json safe_areas_normalized (identical for all four)"
SIGN_OCCLUSION_OPTIONS = ["accept partial or full occlusion of the sign zones by the hero vehicle (any model, either placement)",
                          "emblem fully visible in the centred placement only: needs a placement-specific zone or a relaxed frame rule, because the centred clear "
                          "strip (s 53.0-56.0 m) runs past the right placement's frame edge (about s 53.5 m)",
                          "change the massing (facade length or lateral offset), which re-derives the records and needs adoption",
                          "composite brand artwork only where the per-image vehicle leaves it visible",
                          "tighten the envelope per model once front- and rear-overhang evidence exists"]
REAR_REACH_NOTE = ("reviewer estimate, unverified: the QX80 rear reach is about 2.83 m (half wheelbase plus a rear overhang of about 1.29 m); "
                   "overhang evidence (D4 for QX60 plus the QX80 equivalent) would settle it")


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


def _facade_points(cam, m, e, ns=25, nz=9):
    base, tng, _ = _frame(cam, m)
    up = np.array([0.0, 0.0, 1.0])
    return [base + s * tng + z * up for s in np.linspace(e["s"][0], e["s"][1], ns) for z in np.linspace(e["z"][0], e["z"][1], nz)]


def _in_ui(xn, yn):
    return any(a <= xn <= c and b <= yn <= d for a, b, c, d in UI_SAFE_AREAS.values())


def sign_visibility(geometry):
    """For each reserved sign zone, placement and canvas: whether the whole zone is inside the canvas and outside the UI safe areas
    (a hard rule: the frame and the UI never cut a zone), and the share not hidden by the worst-case vehicle envelope (the
    split-agnostic envelope of every model sharing these backgrounds). Lens-shift placement moves vehicle and building together, so
    occlusion is the same in both placements; only the frame and the UI areas differ. When no placement of the zones on the
    approved massing keeps them visible the shares stay analysis: the owner accepted vehicle occlusion (comment 7858521325)."""
    from marketpass_virtual_scene import hull
    box = envelope_box(geometry["vehicle_envelope"])
    share, framing = {}, []
    for zone in ("emblem_zone", "wordmark_zone"):
        e = geometry["elements"][zone]
        for pl, cam in sorted(geometry["camera_solutions"].items()):
            pts = _facade_points(cam, geometry["massing"], e)
            for profile, (w, h) in CANVASES.items():
                hv = hull(V.posed_project(cam, box, w, h))
                uv = V.posed_project(cam, pts, w, h)
                if not all(0 <= x <= w and 0 <= y <= h and not _in_ui(x / w, y / h) for x, y in uv):
                    framing.append(f"{zone} is cut by the canvas edge or a UI area in {pl} {profile}")
                share[f"{zone}/{pl}/{profile}"] = round(sum(1 for x, y in uv if not _inside_convex(hv, (x, y))) / len(uv), 3)
    window = {}
    up = np.array([0.0, 0.0, 1.0])
    for pl, cam in sorted(geometry["camera_solutions"].items()):
        base, tng, _ = _frame(cam, geometry["massing"])
        ss = np.arange(0.0, geometry["massing"]["facade_width_m"] + 1e-9, 0.1)
        for profile, (w, h) in CANVASES.items():
            hv = hull(V.posed_project(cam, box, w, h))
            uv = V.posed_project(cam, [base + s * tng + 4.0 * up for s in ss], w, h)
            ok = [round(float(s), 1) for s, (x, y) in zip(ss, uv) if 0 <= x <= w and not _in_ui(x / w, y / h) and not _inside_convex(hv, (x, y))]
            window[f"{pl}/{profile}"] = [ok[0], ok[-1]] if ok else None
    emblem = geometry["elements"]["emblem_zone"]
    env = geometry["vehicle_envelope"]

    def emblem_clear(rear):
        b = envelope_box(env, rear)
        for pl, cam in geometry["camera_solutions"].items():
            pts = _facade_points(cam, geometry["massing"], emblem)
            for w, h in CANVASES.values():
                hv = hull(V.posed_project(cam, b, w, h))
                if any(_inside_convex(hv, (x, y)) for x, y in V.posed_project(cam, pts, w, h)):
                    return False
        return True
    lo, hi = 0.5, env["reach_m"]
    if emblem_clear(hi):
        threshold = hi
    elif not emblem_clear(lo):
        threshold = None
    else:
        for _ in range(30):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if emblem_clear(mid) else (lo, mid)
        threshold = round(lo, 2)
    per = per_model_envelopes(env)
    per_share = {}
    for m, e in per.items():
        b = [np.array([x, y, z]) for x in (-e["rear_reach_m"], e["front_reach_m"]) for y in (-e["half_width_m"], e["half_width_m"]) for z in (0.0, e["height_m"])]
        res = {}
        for zone in ("emblem_zone", "wordmark_zone"):
            vals = []
            for pl, cam in sorted(geometry["camera_solutions"].items()):
                pts = _facade_points(cam, geometry["massing"], geometry["elements"][zone])
                for w, h in CANVASES.values():
                    hv = hull(V.posed_project(cam, b, w, h))
                    vals.append(sum(1 for x, y in V.posed_project(cam, pts, w, h) if not _inside_convex(hv, (x, y))) / len(pts))
            res[zone] = {"min_unoccluded_share": round(min(vals), 3), "fully_clear": min(vals) == 1.0}
        per_share[m] = res
    d = DECISIONS["sign_zone_visibility"]
    return {"framing_problems": framing,
            "per_model_analysis": {"envelopes": per, "shares": per_share,
                                   "standing": "analysis only, at the shared camera solution; the hero clear zone and the worst-case envelope keep the all-model "
                                               "split-agnostic values; the owner decision (occlusion accepted) and the framing rule are unchanged"},
            "rear_reach_analysis": {"emblem_fully_clear_when_rear_reach_at_most_m": threshold, "front_reach_m": env["reach_m"],
                                    "envelope_rear_reach_m": env["reach_m"], "note": REAR_REACH_NOTE,
                                    "standing": "analysis only; the owner decision and the framing rule are unchanged"}, "framing_rule": "hard refusal: every zone fully inside the canvas and clear of the UI areas in both placements and canvases",
            "unoccluded_share_analysis": share, "clear_facade_window_s_m_at_4m": window, "occluder": "worst-case vehicle envelope (vehicle_envelope)",
            "ui_safe_areas": UI_SAFE_AREAS, "ui_safe_source": UI_SAFE_SOURCE,
            "occlusion_requirement": None, "owner_acceptance": {"comment_id": d["comment_id"], "quote": d["quote"], "option_selected": 1, "options": SIGN_OCCLUSION_OPTIONS},
            "status": f"owner accepted vehicle occlusion of the sign zones (#239 comment {d['comment_id']}); the shares are reported analysis, not a requirement; "
                      "framing remains a hard refusal"}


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
    {"id": "emblem-and-wordmark-rights", "owner": "ken", "status": "resolved", "resolved_by": {"issue": 239, "comment_id": 7865331244},
     "need": "D8 closed as an owner-accepted item for Harte INFINITI's own marketing (option 1); no legal conclusion; see logo_application"},
    {"id": "official-logo-asset", "owner": "ken", "status": "open",
     "need": "the official INFINITI logo artwork file, pinned by sha256; until it exists the sign zones stay blank"},
    {"id": "post-generation-logo-placement", "owner": "claude", "status": "open", "kind": "follow-up engineering",
     "need": "specify and review a perspective-matched, occlusion-respecting placement of the pinned logo file; not implemented"},
    {"id": "reference-original-bytes", "owner": "ken", "status": "open", "need": "original bytes and a source/rights statement for the reference rendering (sha256 935195c5...) if it is to be pinned"},
    {"id": "infiniti-digital-program-imagery-standard", "owner": "ken", "status": "resolved", "linked_to": "D8",
     "resolved_by": {"issue": 239, "comment_id": 7859667817},
     "need": "closed as an owner-accepted risk ('go past that'); the 2025-04-03 Imagery Standards quotes stay in architecture-references-v1.json for provenance; "
             "no legal conclusion; D8 was later closed for Harte INFINITI (comment 7865331244)"},
    {"id": "iredi-references", "owner": "external-evidence", "status": "open",
     "need": "authorized IREDI conceptual elevations or material standards (pohwarchitects national facility program is a lead only); the owner chose a generic "
             "contemporary design, so these corroborate, they are not required"},
    {"id": "ground-surface", "owner": "ken", "status": "resolved", "resolved_by": {"issue": 239, "comment_id": 7858510008},
     "need": "one apron material for day and dusk: dry light-grey concrete; dusk adds only the sheen lighting term"},
    {"id": "sign-zone-visibility", "owner": "ken", "status": "resolved", "resolved_by": {"issue": 239, "comment_id": 7858521325},
     "need": "how the sign zones behave where the vehicle hides them: occlusion accepted (option 1); framing stays a hard refusal"},
]


class Refused(ValueError):
    pass


def refusals(body):
    """Reasons the specification may not be written or used (empty when it may)."""
    why = list(body["pair_check"]) + list(body["element_problems"]) + list(body["sign_visibility"]["framing_problems"]) + logo_problems(body["logo_application"])
    why += envelope_problems(body["master"]["geometry"]["vehicle_envelope"], per_model=body["sign_visibility"]["per_model_analysis"]["envelopes"])
    why += [f"active MP-G01 record {r['placement']} differs from the MP-G02 master: {', '.join(r['differences'])}" for r in body["records_check"] if not r["identical"]]
    return why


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
            "open_evidence": [x for x in OPEN_EVIDENCE if x["status"] == "open"], "resolved_owner_items": [x for x in OPEN_EVIDENCE if x["status"] == "resolved"],
            "owner_decisions": DECISIONS, "logo_application": copy.deepcopy(LOGO_APPLICATION),
            "standing": "proposed design specification for owner review; not artwork, not certified, not a generation input until separately accepted"}
    why = refusals(body)
    if why:
        raise Refused("; ".join(why))
    body["architecture_sha256"] = architecture_digest(body)
    body["spec_sha256"] = digest(body)
    return body, files


ARCHITECTURE_EXCLUDES = ("records_check", "provenance_findings", "architecture_sha256", "spec_sha256")


def architecture_digest(body):
    """The spec without its checks against the active records: the architecture, camera, lighting and owner decisions only. Adopting
    re-derived records changes the record checks, never this digest, so a freeze candidate pinned to it survives adoption."""
    return digest({k: v for k, v in body.items() if k not in ARCHITECTURE_EXCLUDES})


def main(argv=None):
    body, files = build()
    write(SPEC_OUT, body)
    for n, t in files.items():
        write(SCHEMATICS / n, t)
    print(f"building direction B: pair check holds; MP-G01 records identical to the master; sign zones framed; "
          f"occlusion accepted by the owner (comment {DECISIONS['sign_zone_visibility']['comment_id']}); {len(files)} schematics")
    return 0


if __name__ == "__main__":
    sys.exit(main())

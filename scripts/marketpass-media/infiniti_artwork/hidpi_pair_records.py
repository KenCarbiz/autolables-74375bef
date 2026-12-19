"""Proposed MP-G02 daylight 2560x1440 calibration records and the matched MP-G01/MP-G02 HiDPI pair, for owner adoption (issue #239).

The MP-G02 primary (centre) and right records are derived from the authoritative daylight scene (virtual_layout_calibration.scene on
the pinned mp-ref02-desktop-hidpi canvas), exactly as calibration_canvas_authority derived the MP-G01 ones. They are proved equivalent
in normalized coordinates and camera to the active MP-G02 desktop (1920x1080) records and to MP-G01's proposed HiDPI records. Every
record stays proposed and inactive; nothing is adopted. The roofline annotation discrepancy is reconciled by measurement definition,
never by changing a target. Side-by-side schematics are synthetic virtual geometry, bound to the record digests they show.
"""
import json
import math
import sys

from common import OUT, digest, load, rel, sha_file, write

import building_direction as B  # noqa: E402
import calibration_canvas_authority as CA  # noqa: E402

SCHEMA = "mp-infiniti-hidpi-pair-records-v1"
JSON_OUT = OUT / "mp-g02-hidpi-calibration-records-v1.json"
SVG_DIR = OUT / "hidpi-schematics"
STATUS = "proposed; inactive; not adopted"
PLACEMENTS = ("primary", "right")
OWNER_TARGETS = {"camera_height_m": 0.65, "focal_mm": 70.0, "vehicle_yaw_deg": 38.0, "facade_yaw_deg": 38.0, "pitch_deg": 0.0, "roll_deg": 0.0,
                 "wheel_steer_deg": 0.0, "horizon_y_norm": 0.558, "shift_y": 0.058, "frame_width_pct": 56.0}
GROUND = 7858510008
PANEL = (1280, 720)
# The MP-G01 records before the owner's ground decision was applied: the active desktop records stay these (historical active state)
# until Ken adopts the re-derived ones; the earlier 2560x1440 proposal is superseded by its re-derivation.
PREVIOUS_MP_G01 = {
    "desktop": {"primary": "f8a86c99654e373e1a41a303431405b757298626a34f2ec17c1b8e6f8165436b",
                "right": "a9e07045587bfd27ff98f9a150b84e659b2edf8c24b90f5e1d42c30396f650a2"},
    "hidpi": {"primary": "6ebbad61c8829558fd101af16bfb70e79ed6dd24ba081be3518387709ddeb3d2",
              "right": "9ffaefb9ee08f35d39e7e4175f302e10df3272ed53b9092f860f51951e4978eb"}}


def desktop_records(layout):
    return {r["placement"]: r for r in load(B.CALIBRATION)["layouts"][layout]["records"]}


def mp_g01_hidpi():
    doc, why = CA.load_verified()
    if why:
        raise ValueError("the MP-G01 calibration canvas authority is not verified: " + "; ".join(why))
    return {r["placement"]: r for r in doc["proposed_hidpi_records"]}


def mp_g01_rederived(hidpi=False, ground=True):
    """MP-G01 records under the owner's dry concrete ground decision (ground=False gives the earlier, superseded derivation)."""
    _, VL = CA._scene()
    cv = VL.pinned_canvas(CA.CALIBRATION_PROFILE) if hidpi else None
    gd = VL.GROUND_DECISION["comment_id"] if ground else None
    return {pl: VL.scene("MP-G01", pl, pr, canvas_override=cv, ground_decision=gd) for pl, pr in VL.VARIANTS["MP-G01"]}


SURFACE_ONLY = {"record_sha256", "scene_sha256"}


def geometry_unchanged(old, new):
    """Everything but the two digests and the surface descriptor is byte-identical; within the surface only the material name and the
    ground decision citation differ (sheen and shadows unchanged)."""
    rest = lambda r: {k: (dict(v, surface=None) if k == "proposed_virtual_design" else v) for k, v in r.items() if k not in SURFACE_ONLY}  # noqa: E731
    so, sn = old["proposed_virtual_design"]["surface"], new["proposed_virtual_design"]["surface"]
    same_rest = digest(rest(old)) == digest(rest(new))
    same_terms = so["shadow"] == sn["shadow"] and so["reflection"]["ground_reflectance"] == sn["reflection"]["ground_reflectance"] \
        and so["reflection"]["mirror_plane"] == sn["reflection"]["mirror_plane"]
    return {"geometry_camera_reprojection_identical": same_rest, "sheen_and_shadows_identical": same_terms,
            "surface_before": so["reflection"]["surface"], "surface_after": sn["reflection"]["surface"],
            "ground_decision": sn.get("ground_decision"), "unchanged": same_rest and same_terms}


def mp_g02_hidpi():
    """MP-G02 records on the pinned 2560x1440 calibration canvas, recomputed from the authoritative daylight scene."""
    _, VL = CA._scene()
    cv = VL.pinned_canvas(CA.CALIBRATION_PROFILE)
    return {pl: VL.scene("MP-G02", pl, pr, canvas_override=cv) for pl, pr in VL.VARIANTS["MP-G02"]}


def owner_target_checks(r):
    """The owner's photographic targets, against the record's derived geometry and camera solution. The record's own printed targets are
    reported separately and never changed."""
    g, cam = r["derived_virtual_geometry"], r["proposed_virtual_design"]["camera_solution"]
    derived = {"camera_height_m": g["camera_height_m"], "focal_mm": g["focal_mm"], "vehicle_yaw_deg": g["vehicle_yaw_deg"], "facade_yaw_deg": g["facade_yaw_deg"],
               "pitch_deg": g["pitch_deg"], "roll_deg": g["horizon_tilt_deg"], "wheel_steer_deg": g["front_steer_deg"], "horizon_y_norm": g["horizon_y_norm"],
               "shift_y": cam["shift_y"], "frame_width_pct": g["frame_width_pct"]}
    tol = {"camera_height_m": CA.IR.TOL["camera_height_m"], "focal_mm": CA.IR.TOL["focal_mm"], "vehicle_yaw_deg": 0.1, "facade_yaw_deg": CA.IR.TOL["facade_yaw_deg"],
           "pitch_deg": CA.IR.TOL["pitch_deg"], "roll_deg": CA.IR.TOL["roll_deg"], "wheel_steer_deg": 0.1, "horizon_y_norm": CA.IR.TOL["horizon_y_norm"],
           "shift_y": 1e-9, "frame_width_pct": CA.IR.TOL["frame_width_pct"]}
    rows = [{"id": k, "owner_target": v, "derived": derived[k], "tolerance": tol[k], "pass": abs(float(derived[k]) - v) <= tol[k] + 1e-9}
            for k, v in OWNER_TARGETS.items()]
    rows.append({"id": "aspect-16-9", "derived": [r["canvas"]["width"], r["canvas"]["height"]], "pass": CA.is_16_9(r["canvas"]["width"], r["canvas"]["height"])})
    rows.append({"id": "gating-reprojection-checks", "pass": r["reprojection_pass"],
                 "failing": sorted(c["id"] for c in r["reprojection_checks"] if c.get("gating") and not c["pass"])})
    return rows


def printed_targets(r):
    return {k: {"value": v["value"], "source": v.get("source")} for k, v in sorted(r["design_targets"].items())
            if k in ("horizon_y_norm", "frame_width_pct", "facade_yaw_deg", "sky_pct", "sky_min_pct")}


def pair_identity(a, b):
    """Two layouts' records of one placement: identical camera solution and building, equal normalized geometry; only the lighting and
    the ground-reflection term may differ."""
    eq = CA.equivalence(a, b)
    da, db = a["proposed_virtual_design"], b["proposed_virtual_design"]
    lighting_only = sorted(k for k in set(da) | set(db) if da.get(k) != db.get(k))
    ga, gb = da["surface"]["reflection"]["surface"], db["surface"]["reflection"]["surface"]
    return {"placement": a["placement"], "a": {"layout": a["layout"], "record_sha256": a["record_sha256"]},
            "b": {"layout": b["layout"], "record_sha256": b["record_sha256"]},
            "camera_solution_identical": da["camera_solution"] == db["camera_solution"], "building_identical": da["building"] == db["building"],
            "normalized_equivalent": eq["equivalent"], "differing_design_keys": lighting_only, "ground_surface": [ga, gb],
            "ground_surface_equal": ga == gb,
            "only_lighting_and_surface_differ": set(lighting_only) <= {"lighting", "surface"} and ga == gb, "checks": eq["checks"]}


def _ang(p, q):
    return math.degrees(math.atan2(-(q[1] - p[1]), q[0] - p[0]))


def roofline_reconciliation(record):
    """Which line, which side, image space or world, which sign: the definitions behind the computed roofline and the reference annotation."""
    V, VL = CA._scene()
    cam, b = record["proposed_virtual_design"]["camera_solution"], record["proposed_virtual_design"]["building"]
    w, h = record["canvas"]["width"], record["canvas"]["height"]
    pts, _ = VL.facade(cam, b)
    P = dict(zip(pts, [tuple(float(x) for x in p) for p in V.posed_project(cam, list(pts.values()), w, h)]))
    refs = json.loads((CA.HERE / "photographic" / "approved-visual-references-v1.json").read_text())
    ref = next(x for x in refs["measurements"] if x["id"] == "mp-daylight")
    rp = ref["building_points"]
    roof_ref, base_ref = _ang(rp["far_roof"], rp["near_roof"]), _ang(rp["far_base"], rp["near_base"])
    (x1, y1), (x2, y2), (x3, y3), (x4, y4) = rp["far_roof"], rp["near_roof"], rp["far_base"], rp["near_base"]
    m1, m2 = (y2 - y1) / (x2 - x1), (y4 - y3) / (x4 - x3)
    vx = (y3 - y1 + m1 * x1 - m2 * x3) / (m1 - m2)
    vp = [vx, y1 + m1 * (vx - x1)]

    def solve_setback(target):
        lo, hi = 5.0, 400.0
        f = lambda s: VL._roofline(cam, dict(b, setback_m=s), w, h) - target  # noqa: E731
        for _ in range(80):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if f(mid) > 0 else (lo, mid)
        return (lo + hi) / 2
    s10 = solve_setback(10.2)
    sky10 = VL._sky(cam, dict(b, setback_m=s10), w, h)
    virtual = {"front_roof_edge_chord_deg": _ang(P["front_l_t"], P["front_r_t"]), "front_base_edge_chord_deg": _ang(P["front_l_g"], P["front_r_g"]),
               "right_end_wall_top_edge_deg": _ang(P["front_r_t"], P["back_r_t"]), "left_end_wall_top_edge_deg": _ang(P["front_l_t"], P["back_l_t"]),
               "world_roofline_deg": 0.0, "facade_yaw_to_image_plane_deg": b["facade_yaw_deg_to_image_plane"]}
    virtual["roof_to_base_convergence_deg"] = virtual["front_roof_edge_chord_deg"] - virtual["front_base_edge_chord_deg"]
    virtual["half_roof_to_base_convergence_deg"] = virtual["roof_to_base_convergence_deg"] / 2
    illustration = {"canvas": ref["canvas"][2:], "points": {k: rp[k] for k in ("far_roof", "near_roof", "far_base", "near_base")},
                    "front_roof_edge_chord_deg": roof_ref, "front_base_edge_chord_deg": base_ref, "roof_to_base_convergence_deg": roof_ref - base_ref,
                    "half_roof_to_base_convergence_deg": (roof_ref - base_ref) / 2,
                    "near_roof_from_horizon_at_far_end_deg": _ang((rp["far_roof"][0], ref["horizon_y"]), rp["near_roof"]),
                    "drawn_horizon_y": ref["horizon_y"], "roof_and_base_meet_at": [round(vp[0], 2), round(vp[1], 2)],
                    "meeting_point_above_drawn_horizon_px": round(ref["horizon_y"] - vp[1], 2)}
    rnd = lambda d: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in d.items()}  # noqa: E731
    within = sorted(f"illustration.{k}" for k, v in illustration.items() if isinstance(v, float) and abs(v - 10.2) <= 0.5) + \
        sorted(f"virtual.{k}" for k, v in virtual.items() if isinstance(v, float) and abs(v - 10.2) <= 0.5)
    return {
        "annotation": {"image": "ref-mp-daylight", "printed": "Roofline Angle (Rise) +10.2", "value_deg": 10.2,
                       "states": "an image-space rise angle with a positive sign; it does not say which line, which end or which point pair"},
        "computed": {"value_deg": round(virtual["front_roof_edge_chord_deg"], 6), "record_sha256": record["record_sha256"],
                     "definition": "image space; the projected front roof edge, chord from its left (far) top corner to its right (near) top corner; "
                                   "angle = atan2(-(y_near - y_far), x_near - x_far) with image y downward, so positive means rising toward the near, "
                                   "right-hand end; a straight world edge projects to a straight image line (no lens distortion), so the chord is the line",
                     "source": "photographic/virtual_layout_calibration._roofline"},
        "same_sign_convention": True,
        "virtual_scene_definitions_deg": rnd(virtual),
        "illustration_definitions_deg": rnd(illustration),
        "definitions_within_half_degree_of_10_2": within,
        "what_10_2_would_need": {"definition": "front roof edge chord, owner camera unchanged", "setback_m": round(s10, 3),
                                 "sky_pct_at_that_setback": round(sky10, 3), "printed_sky_pct": record["design_targets"].get("sky_pct", {}).get("value"),
                                 "active_setback_m": b["setback_m"]},
        "finding": ("Both values use image space and the same sign (rise toward the near, right-hand end). The computed "
                    f"{virtual['front_roof_edge_chord_deg']:.2f} deg is the chord of the projected front roof edge of the physically consistent "
                    "scene: the owner camera (0.65 m, 70 mm, 38 deg, pitch 0, roll 0, shift_y +0.058), the printed 7.6 m facade and the printed 32 "
                    f"percent sky put that edge about {b['setback_m']:.0f} m away, where it rises only {virtual['front_roof_edge_chord_deg']:.2f} deg. The +10.2 annotation is not that line in a consistent scene: the illustration's own drawn roof edge rises "
                    f"{roof_ref:.2f} deg and its base edge {base_ref:.2f} deg, and the two meet {ref['horizon_y'] - vp[1]:.1f} px above the drawn "
                    f"horizon, so no single facade plane fits both. Holding the owner camera, a 10.2 deg roof chord needs the facade about {s10:.1f} m "
                    f"away instead of about {b['setback_m']:.0f} m, which leaves {sky10:.1f} percent sky against the printed 32 percent. The only tested "
                    f"definition within 0.5 deg of 10.2 is half the angle between the illustration's drawn roof and base edges "
                    f"({(roof_ref - base_ref) / 2:.2f} deg), a construction and not a single line. "
                    "The annotation is therefore an illustrated value of the same quantity with an inconsistent drawing behind it; the projection "
                    "takes precedence (commissioning-visual-authority rule) and the record keeps it as a non-gating, owner-reviewed comparison."),
        "targets_changed": False,
    }


def _panel(r, x, y, label):
    inner = CA.schematic_svg(r).split("\n", 1)[1].rsplit("</svg>", 1)[0]
    w, h = r["canvas"]["width"], r["canvas"]["height"]
    return (f'<svg x="{x}" y="{y}" width="{PANEL[0]}" height="{PANEL[1]}" viewBox="0 0 {w} {h}">\n{inner}</svg>\n'
            f'<text x="{x + 12}" y="{y + PANEL[1] + 28}" fill="#e6e6e6" font-family="monospace" font-size="14">{label}</text>\n')


def side_by_side(left, right, title):
    W, H = PANEL[0] * 2 + 48, PANEL[1] + 96
    lab = lambda r: f'{r["layout"]} {r["placement"]} {r["canvas"]["profile"]} {r["canvas"]["width"]}x{r["canvas"]["height"]} record {r["record_sha256"]}'  # noqa: E731
    return "".join([f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">\n',
                    f'<rect x="0" y="0" width="{W}" height="{H}" fill="#0e1116"/>\n',
                    f'<text x="16" y="24" fill="#e6e6e6" font-family="monospace" font-size="18">SYNTHETIC SCHEMATIC - VIRTUAL GEOMETRY - NOT ARTWORK - {title}</text>\n',
                    _panel(left, 16, 40, lab(left)), _panel(right, PANEL[0] + 32, 40, lab(right)), "</svg>\n"])


def schematics(g01h, g02h, g02d, g01d):
    out = {}
    for pl in PLACEMENTS:
        out[f"mp-g01-desktop-vs-hidpi-{pl}.svg"] = side_by_side(g01d[pl], g01h[pl], f"MP-G01 re-derived desktop 1920x1080 vs proposed 2560x1440, {pl}")
        out[f"mp-g01-vs-mp-g02-hidpi-{pl}.svg"] = side_by_side(g01h[pl], g02h[pl], f"MP-G01 dusk vs MP-G02 daylight, 2560x1440, {pl}")
        out[f"mp-g02-desktop-vs-hidpi-{pl}.svg"] = side_by_side(g02d[pl], g02h[pl], f"MP-G02 desktop 1920x1080 vs proposed 2560x1440, {pl}")
    return out


def build():
    g02d, g01_active, g01h, g02h = desktop_records("MP-G02"), desktop_records("MP-G01"), mp_g01_hidpi(), mp_g02_hidpi()
    g01d = mp_g01_rederived()
    legacy_d, legacy_h = mp_g01_rederived(ground=False), mp_g01_rederived(hidpi=True, ground=False)
    if any(g01_active[pl] != legacy_d[pl] for pl in PLACEMENTS) or {pl: r["record_sha256"] for pl, r in legacy_d.items()} != PREVIOUS_MP_G01["desktop"] \
            or {pl: r["record_sha256"] for pl, r in legacy_h.items()} != PREVIOUS_MP_G01["hidpi"]:
        raise ValueError("the earlier MP-G01 derivation no longer recomputes to its recorded digests")
    if any(g01h[pl] != mp_g01_rederived(hidpi=True)[pl] for pl in PLACEMENTS):
        raise ValueError("the MP-G01 2560x1440 records in the canvas authority are not the re-derived ones")
    transition = [dict({"layout": "MP-G01", "placement": pl, "canvas": kind, "previous": PREVIOUS_MP_G01[kind][pl], "rederived": new[pl]["record_sha256"],
                        "previous_scene": old[pl]["scene_sha256"], "rederived_scene": new[pl]["scene_sha256"],
                        "previous_status": "active (historical state, unchanged until Ken adopts the re-derived record)" if kind == "desktop"
                        else "superseded proposal (never adopted)", "rederived_status": "proposed; inactive; not adopted"},
                       **geometry_unchanged(old[pl], new[pl])) for kind, old, new in (("desktop", legacy_d, g01d), ("hidpi", legacy_h, g01h)) for pl in PLACEMENTS]
    _, VL = CA._scene()
    cal = load(B.CALIBRATION)
    others = [r for L, x in cal["layouts"].items() if L != "MP-G02" for r in x["records"]] + list(g01h.values())
    iso = VL.isolation_findings(others + list(g02h.values()))
    gate = VL.calibration_render_eligible("MP-G02", list(g02h.values()), isolation=iso, canvas_profile=CA.CALIBRATION_PROFILE)
    eq_desktop = [CA.equivalence(g02d[pl], g02h[pl]) for pl in PLACEMENTS]
    pairs_hidpi = [pair_identity(g01h[pl], g02h[pl]) for pl in PLACEMENTS]
    pairs_desktop = [pair_identity(g01d[pl], g02d[pl]) for pl in PLACEMENTS]
    active_pair_ground = {pl: [g01_active[pl]["proposed_virtual_design"]["surface"]["reflection"]["surface"],
                               g02d[pl]["proposed_virtual_design"]["surface"]["reflection"]["surface"]] for pl in PLACEMENTS}
    targets = {pl: owner_target_checks(g02h[pl]) for pl in PLACEMENTS}
    svgs = schematics(g01h, g02h, g02d, g01d)
    spec = load(B.SPEC_OUT)
    ca_doc = CA.load()
    engineering = {"recomputed_from_the_authoritative_daylight_scene": True, "reprojection_pass": all(r["reprojection_pass"] for r in g02h.values()),
                   "normalized_equivalent_to_active_desktop": all(e["equivalent"] for e in eq_desktop),
                   "camera_and_geometry_equal_to_mp_g01_hidpi": all(p["camera_solution_identical"] and p["building_identical"] and p["normalized_equivalent"]
                                                                   and p["only_lighting_and_surface_differ"] for p in pairs_hidpi),
                   "rederived_desktop_pair_identical": all(p["camera_solution_identical"] and p["building_identical"] and p["normalized_equivalent"]
                                                           and p["only_lighting_and_surface_differ"] for p in pairs_desktop),
                   "mp_g01_geometry_unchanged_by_the_ground_decision": all(t["unchanged"] for t in transition),
                   "owner_targets_met": all(c["pass"] for rows in targets.values() for c in rows), "destination_isolation_clean": not iso,
                   "gate_engineering_requirements_met": all(r["met"] for r in gate["requirements"] if r["id"].split("-")[0] in ("V0", "V1", "V2", "V3", "V4", "V8"))}
    g01_gate = VL.calibration_render_eligible("MP-G01", list(g01d.values()), isolation=[])
    engineering["mp_g01_rederived_desktop_gate_engineering_met"] = all(r["met"] for r in g01_gate["requirements"]
                                                                        if r["id"].split("-")[0] in ("V0", "V1", "V2", "V3", "V4", "V8"))
    engineering["complete"] = all(engineering.values())
    engineering["gate_engineering_unmet"] = [{"id": r["id"], "detail": r.get("detail")} for r in gate["requirements"]
                                             if r["id"].split("-")[0] in ("V0", "V1", "V2", "V3", "V4", "V8") and not r["met"]]
    engineering["mp_g02_canvas_selection"] = {"record": CA.OWNER_CANVAS_SELECTION_MP_G02["id"], "source_comment": 7871614153,
                                              "valid": CA.selection_valid(CA.OWNER_CANVAS_SELECTION_MP_G02, "MP-G02")}
    body = {
        "schema": SCHEMA, "issue": 239, "status": STATUS, "active": False, "adopted": False,
        "canvas": {"profile": CA.CALIBRATION_PROFILE, "canvas": [2560, 1440], "scope": "private calibration only (owner Option A, comment 7871614153)",
                   "destination_canvases_changed": False, "marketpass_desktop": [1920, 1080],
                   "native_profiles_registry_sha256": sha_file(CA.PROFILES),
                   "registry_unchanged_since_canvas_authority": sha_file(CA.PROFILES) == ca_doc["authorities"]["approved_destination_canvases"]["registry_sha256"]},
        "proposed_records": {"MP-G01-desktop": {pl: g01d[pl]["record_sha256"] for pl in PLACEMENTS},
                             "MP-G01": {pl: g01h[pl]["record_sha256"] for pl in PLACEMENTS}, "MP-G02": {pl: g02h[pl]["record_sha256"] for pl in PLACEMENTS}},
        "proposed_scenes": {"MP-G01-desktop": {pl: g01d[pl]["scene_sha256"] for pl in PLACEMENTS},
                            "MP-G01": {pl: g01h[pl]["scene_sha256"] for pl in PLACEMENTS}, "MP-G02": {pl: g02h[pl]["scene_sha256"] for pl in PLACEMENTS}},
        "active_records": {"MP-G02": {pl: g02d[pl]["record_sha256"] for pl in PLACEMENTS}, "MP-G01": {pl: g01_active[pl]["record_sha256"] for pl in PLACEMENTS},
                           "status": "the active records keep their committed digests; nothing is re-pointed until Ken adopts the re-derived records"},
        "mp_g01_ground_transition": {"mechanism": "re-derived MP-G01 records are produced as PROPOSED records under the owner's ground decision "
                                                  "(virtual_layout_calibration.surface ground_decision, comment 7858510008); the active desktop records keep "
                                                  "their committed digests as the historical active state; V1 recomputes each record with its own recorded "
                                                  "ground decision", "records": transition, "active_pair_ground_today": active_pair_ground},
        "mp_g01_rederived_desktop_records": [g01d[pl] for pl in PLACEMENTS],
        "mp_g02_hidpi_records": [g02h[pl] for pl in PLACEMENTS],
        "equivalence_to_active_desktop": eq_desktop,
        "hidpi_pair_identity": pairs_hidpi, "desktop_pair_identity": pairs_desktop,
        "owner_target_checks": targets,
        "printed_targets_unchanged": {pl: printed_targets(g02h[pl]) for pl in PLACEMENTS},
        "printed_horizon_note": "ref-mp-daylight prints the horizon as '~0.556 (frame, example)'; the derived horizon is 0.558 (shift_y +0.058) and "
                                "passes the record's own horizon-row check within 0.010; the owner target 55.8 percent is met; no target is changed",
        "preserved": {"building": {"direction": spec["direction"], "spec_sha256": spec["spec_sha256"]},
                      "ground": {"decision_comment": GROUND, "rule": "dry light-grey concrete apron in both lighting states",
                                 "mp_g02_record_surface": g02h["primary"]["proposed_virtual_design"]["surface"]["reflection"]["surface"],
                                 "mp_g01_proposed_surface": g01h["primary"]["proposed_virtual_design"]["surface"]["reflection"]["surface"],
                                 "mp_g01_active_surface_note": "the active MP-G01 desktop records still say 'wet-look dark asphalt' until Ken adopts the "
                                                               "re-derived records; geometry is unaffected and the frozen prompts say dry light-grey concrete"},
                      "camera": OWNER_TARGETS, "wheels": "straight (signature-straight profile, front steer 0)",
                      "output_dimensions": "every pinned destination canvas unchanged, including MarketPASS desktop 1920x1080"},
        "calibration_gate": gate, "isolation_findings": iso, "engineering": engineering,
        "roofline_reconciliation": roofline_reconciliation(g02d["primary"]),
        "schematics": {"directory": rel(SVG_DIR), "kind": "synthetic side-by-side schematics of virtual geometry; not artwork, not a render",
                       "files": {k: {"sha256": digest_bytes(v), "records": _records_in(k, g01h, g02h, g02d, g01d)} for k, v in sorted(svgs.items())}},
        "adoption": {"requires": "Ken's adoption of the re-derived MP-G01 desktop records and the proposed MP-G01 and MP-G02 2560x1440 records; V6 "
                                 "independent reproduction and V7 authorization of the adopted digests follow separately",
                     "standing": "nothing is adopted, certified, authorized or generated here"},
    }
    body = json.loads(json.dumps(body))
    body["hidpi_pair_sha256"] = digest(body)
    return body, svgs


def digest_bytes(s):
    import hashlib
    return hashlib.sha256(s.encode("utf-8")).hexdigest()


def _records_in(name, g01h, g02h, g02d, g01d):
    pl = "right" if name.endswith("-right.svg") else "primary"
    if name.startswith("mp-g01-vs-mp-g02"):
        return [g01h[pl]["record_sha256"], g02h[pl]["record_sha256"]]
    if name.startswith("mp-g01-desktop"):
        return [g01d[pl]["record_sha256"], g01h[pl]["record_sha256"]]
    return [g02d[pl]["record_sha256"], g02h[pl]["record_sha256"]]


def main(argv=None):
    body, svgs = build()
    write(JSON_OUT, body)
    SVG_DIR.mkdir(parents=True, exist_ok=True)
    for k, v in svgs.items():
        (SVG_DIR / k).write_text(v)
    p = body["proposed_records"]["MP-G02"]
    print(f"MP-G02 HiDPI records: primary {p['primary'][:12]}, right {p['right'][:12]}; engineering complete {body['engineering']['complete']}; {STATUS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

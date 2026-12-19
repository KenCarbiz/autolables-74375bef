"""Proposed calibration canvas authority for MarketPASS MP-G01 (Option A, private calibration engineering only).

Separates five authorities that must never stand in for one another: the provider generation canvas (what the pinned model
is asked for and must return exactly), the virtual calibration canvas (where the deterministic scene is solved), the
approved destination canvases (the pinned native matrix, unchanged), the transformation policy (native only, transformation
none) and the approval and certification records. The owner selected mp-ref02-desktop-hidpi (2560x1440) as the MP-G01
private calibration canvas on 2026-12-18 (PR #235 comment 7851920582); that selection is recorded with its scope and is
not V7, spend authorization, prompt acceptance, independent certification, a destination approval or a production
transformation method.

Proposed HiDPI records are computed from the authoritative virtual scene alongside the existing desktop records, whose
digests and active status are unchanged. Option B (resampling a 2560x1440 original to 1920x1080) is not authorized and
has no implementation or test here. The Customer Room working canvases are a documentation-only comparison against the
provider size rule; Customer Room stays held. Nothing here generates, dispatches, charges, migrates, deploys or approves.
"""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE / "photographic"))
sys.path.insert(0, str(HERE))
import customer_room_design_targets as DT  # noqa: E402
import infiniti_layout_requirements as IR  # noqa: E402
import provider_canvas_compatibility as PC  # noqa: E402

SCHEMA = "mp-calibration-canvas-authority-v1"
VERSION = "1.0.0-proposed"
OUT = HERE / "out" / "calibration-canvas-authority-v1.json"
FIXTURES = HERE / "out" / "calibration-canvas"
PROFILES = HERE / "native-screen-profiles-r2.pinned.json"
LAYOUT = "MP-G01"
MODEL = "gpt-image-2.5-sunburst-2026-09-08"
CANDIDATE_MODELS = PC.MODELS
CALIBRATION_PROFILE = "mp-ref02-desktop-hidpi"
DESKTOP_PROFILE = "mp-ref02-desktop"
TRANSFORMATION = "none"
POLICY = "native-only"
CALIBRATION_ONLY = "calibration-only"
NEVER = ["V7-owner-authorization-for-a-private-calibration-candidate", "spend-authorization", "prompt-acceptance", "independent-certification",
         "destination-approval", "production-transformation", "generation-authorization", "activation"]

OWNER_CANVAS_SELECTION = {
    "id": "owner-calibration-canvas-selection-mp-g01-2026-12-18",
    "kind": "owner-canvas-selection",
    "layout": LAYOUT, "profile": CALIBRATION_PROFILE, "canvas": [2560, 1440], "model": MODEL,
    "scope": "private-calibration-engineering-only",
    "source": {"pr": 235, "comment_id": 7851920582, "author": "KenCarbiz", "created_at": "2026-12-18T20:04:05Z",
               "url": "https://github.com/KenCarbiz/autolables-74375bef/pull/235#issuecomment-7851920582"},
    "quote": "I explicitly approve Option A: 2560 \u00d7 1440 for private calibration engineering only. Preserve all approved output dimensions. "
             "No paid generation, production transformations, hosted migrations or deployment.",
    "limits": ["Option A only", "Customer Room and unsupported native production canvases remain held", "all other approval gates remain in force",
               "no production transformation and no Option B resampling implementation or testing"],
    "is_not": NEVER,
}


OWNER_CANVAS_SELECTION_MP_G02 = {
    "id": "owner-calibration-canvas-selection-mp-g02-2026-12-19",
    "kind": "owner-canvas-selection",
    "layout": "MP-G02", "profile": CALIBRATION_PROFILE, "canvas": [2560, 1440], "model": None,
    "model_note": "the decision names no model; the calibration plan pins its model separately and model choice stays a separate owner item",
    "scope": "private-calibration-engineering-only",
    "source": {"issue": 239, "comment_id": 7871614153, "author": "KenCarbiz", "created_at": "2026-12-19T17:36:42Z",
               "url": "https://github.com/KenCarbiz/autolables-74375bef/issues/239#issuecomment-7871614153"},
    "quote": "number 2 approved",
    "corroborated_by": [{"issue": 239, "comment_id": 7871693720,
                         "condition_4": "2560x1440 is used only for private calibration; 1920x1080 and every approved output dimension are preserved"},
                        {"issue": 239, "comment_id": 7874155368, "reading": "both 2560x1440 canvases selected privately; record adoption still separate"}],
    "limits": ["private calibration canvas only, the same 2560x1440 as MP-G01 dusk", "1920x1080 and every destination size unchanged",
               "no production transformation or resample"],
    "is_not": NEVER + ["prompt-acceptance", "record-adoption"],
}
OWNER_CANVAS_SELECTIONS = {LAYOUT: OWNER_CANVAS_SELECTION, "MP-G02": OWNER_CANVAS_SELECTION_MP_G02}


def _sha(b):
    return hashlib.sha256(b).hexdigest()


def _canonical_sha(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode()).hexdigest()


def _scene():
    # The virtual scene needs numpy; the dry run and the runbook read only the committed contract and stay standard-library.
    import virtual_calibration_scene as V
    import virtual_layout_calibration as VL
    return V, VL


# Each selection record is pinned by its canonical digest (its source comment included), so an edited record never validates.
_PINNED = {LAYOUT: "8934f8ab491d9287d8ae757926feee1f1bad28f2ca04e93e98fd905854bc92b3",
           "MP-G02": "8b8263cb6d155efb2ac4ae03a7ec35f689747d76a1cbbb4006d34e1f826bcbe0"}


def selection_valid(rec, layout=LAYOUT):
    """A layout's recorded owner canvas selection, checked against that layout's own pinned record and source; anything else is not
    a selection."""
    if not isinstance(rec, dict) or layout not in _PINNED:
        return False
    return (_canonical_sha(rec) == _PINNED[layout] and rec.get("kind") == "owner-canvas-selection" and rec.get("layout") == layout
            and rec.get("profile") == CALIBRATION_PROFILE and rec.get("scope") == "private-calibration-engineering-only"
            and rec.get("canvas") == [2560, 1440] and set(NEVER) <= set(rec.get("is_not") or []))


def pinned_profiles():
    return json.loads(PROFILES.read_text())["profiles"]


def destination_canvases():
    """Every approved destination canvas as the pinned matrix states it; this contract changes none of them."""
    return [{"profile": p["id"], "family": p["family"], "canvas": [p["width"], p["height"]], "approved": p["approved"],
             "production_eligible": p["production_eligible"]} for p in pinned_profiles()]


def is_16_9(w, h):
    return w * 9 == h * 16


# ---- classification and admission (pure; exercised by the acceptance tests; the dry run and the runbook read only the
# committed, verified contract)

def classify(output):
    """The authority class of a produced or proposed image. Anything made on the calibration canvas, or marked
    calibration-only, or carrying any transformation, is never a destination asset, whatever its pixel size. Like destination
    delivery, a destination candidate must state calibration_only False explicitly and every approval must be exactly True."""
    o = output or {}
    if o.get("output_class") == CALIBRATION_ONLY or o.get("canvas_authority") == "virtual-calibration" or o.get("plan_scope") == "calibration":
        return {"class": CALIBRATION_ONLY, "destination_asset": False, "deliverable": False, "counts_toward_coverage": False,
                "reason": "calibration evidence only"}
    if (o.get("transformation") or TRANSFORMATION) != TRANSFORMATION:
        return {"class": "derived-not-authorized", "destination_asset": False, "deliverable": False, "counts_toward_coverage": False,
                "reason": "transformation policy is native-only (transformation none)"}
    if o.get("canvas_authority") == "provider-generation":
        dest = {p["profile"]: p for p in destination_canvases()}.get(o.get("destination_profile"))
        approved = bool(dest and dest["approved"] is True and dest["production_eligible"] is True and o.get("canvas") == dest["canvas"]
                        and o.get("calibration_only") is False and o.get("owner_approval") is True and o.get("independent_certification") is True)
        return {"class": "provider-native-original", "destination_asset": approved, "deliverable": False, "counts_toward_coverage": False,
                "reason": "an approved destination asset needs an approved production-eligible destination profile of the exact canvas, "
                          "owner approval and independent certification; delivery and coverage are decided by their own gates"}
    return {"class": "unknown", "destination_asset": False, "deliverable": False, "counts_toward_coverage": False, "reason": "no authority"}


def admit_transformation(request):
    """Every transformation is refused: the policy is native-only and the transformation is none, approved or not."""
    return {"admitted": False, "policy": POLICY, "transformation": TRANSFORMATION,
            "reason": "no transformation is permitted; Option B is not authorized and a methodology revision needs its own owner approval",
            "requested": (request or {}).get("method")}


def admit_provider_canvas(requested, returned):
    """A provider image is admitted only at exactly the requested native canvas; a mismatch is refused, never resized."""
    ok = isinstance(returned, (list, tuple)) and list(returned) == list(requested)
    return {"admitted": ok, "action": "store-original" if ok else "reject", "resized": False,
            "reason": None if ok else "provider output differs from the requested native canvas"}


# ---- proposed HiDPI records and normalized geometry

def hidpi_records():
    _, VL = _scene()
    cv = VL.pinned_canvas(CALIBRATION_PROFILE)
    return [VL.scene(LAYOUT, pl, pr, canvas_override=cv, ground_decision=VL.GROUND_DECISION["comment_id"]) for pl, pr in VL.VARIANTS[LAYOUT]]


def normalized(r):
    """Resolution-independent geometry of one record: pixel values divided by the canvas edge they lie along."""
    w, h = r["canvas"]["width"], r["canvas"]["height"]
    g = r["derived_virtual_geometry"]
    pt = lambda p: None if p is None else [p[0] / w, p[1] / h]  # noqa: E731
    bb = g["vehicle_bbox_px"]
    return {"aspect": [w, h], "is_16_9": is_16_9(w, h),
            "camera_height_m": g["camera_height_m"], "focal_mm": g["focal_mm"], "pitch_deg": g["pitch_deg"], "horizon_tilt_deg": g["horizon_tilt_deg"],
            "vehicle_yaw_deg": g["vehicle_yaw_deg"], "vehicle_pitch_deg": g["vehicle_pitch_deg"], "vehicle_roll_deg": g["vehicle_roll_deg"],
            "front_steer_deg": g["front_steer_deg"], "facade_yaw_deg": g["facade_yaw_deg"], "roofline_deg": g["roofline_deg"],
            "frame_width_pct": g["frame_width_pct"], "horizon_y_norm": g["horizon_y_norm"], "anchor_x_norm": g["anchor_x_norm"],
            "anchor_y_norm": g["anchor_y_norm"], "min_margin_norm": g["min_margin_norm"], "sky_pct": g["sky_pct"],
            "vehicle_bbox_norm": [bb[0] / w, bb[1] / h, bb[2] / w, bb[3] / h],
            "tyre_contacts_norm": {k: pt(v) for k, v in sorted(g["tyre_contacts_px"].items())},
            "vanishing_points_norm": {k: pt(v) for k, v in sorted(g["vanishing_points_px"].items())},
            "camera_solution": r["proposed_virtual_design"]["camera_solution"]}


# Tolerances are the established reprojection tolerances (infiniti_layout_requirements.TOL); positions use the anchor
# tolerance and vanishing points the half-pixel rule at the desktop width.
EQUIVALENCE_TOL = {"camera_height_m": IR.TOL["camera_height_m"], "focal_mm": IR.TOL["focal_mm"], "pitch_deg": IR.TOL["pitch_deg"],
                   "horizon_tilt_deg": IR.TOL["roll_deg"], "vehicle_yaw_deg": 0.1, "vehicle_pitch_deg": IR.TOL["vehicle_level_deg"],
                   "vehicle_roll_deg": IR.TOL["vehicle_level_deg"], "front_steer_deg": 0.1, "facade_yaw_deg": IR.TOL["facade_yaw_deg"],
                   "roofline_deg": 0.5, "frame_width_pct": IR.TOL["frame_width_pct"], "horizon_y_norm": IR.TOL["horizon_y_norm"],
                   "anchor_x_norm": IR.TOL["anchor_norm"], "anchor_y_norm": IR.TOL["anchor_norm"], "min_margin_norm": IR.TOL["anchor_norm"],
                   "sky_pct": 2.0, "vehicle_bbox_norm": IR.TOL["anchor_norm"], "tyre_contacts_norm": IR.TOL["anchor_norm"],
                   "vanishing_points_norm": IR.TOL["vp_on_horizon_px"] / 1920}


def _flat(v):
    if isinstance(v, dict):
        return [x for k in sorted(v) for x in _flat(v[k])]
    if isinstance(v, (list, tuple)):
        return [x for e in v for x in _flat(e)]
    return [v]


def equivalence(desktop, hidpi):
    """Normalized geometry of each proposed HiDPI record against the existing desktop record of the same placement."""
    a, b = normalized(desktop), normalized(hidpi)
    rows = []
    for k, tol in EQUIVALENCE_TOL.items():
        xa, xb = _flat(a[k]), _flat(b[k])
        dev = max((abs(float(p) - float(q)) for p, q in zip(xa, xb)), default=0.0) if len(xa) == len(xb) and None not in xa + xb else None
        rows.append({"id": k, "max_deviation": None if dev is None else round(dev, 9), "tolerance": tol, "pass": dev is not None and dev <= tol + 1e-12})
    cams = a["camera_solution"] == b["camera_solution"]
    rows.append({"id": "camera-solution-identical", "pass": cams})
    rows.append({"id": "both-16-9", "pass": a["is_16_9"] and b["is_16_9"]})
    return {"placement": desktop["placement"], "desktop_record_sha256": desktop["record_sha256"], "hidpi_record_sha256": hidpi["record_sha256"],
            "checks": rows, "equivalent": all(r["pass"] for r in rows)}


TARGETS = {"camera_height_m": 0.65, "focal_mm": 70.0, "vehicle_yaw_deg": 38.0, "facade_yaw_deg": 38.0, "frame_width_pct": 56.0,
           "horizon_y_norm": 0.558, "pitch_deg": 0.0, "roll_deg": 0.0, "wheel_steer_deg": 0.0}


def target_checks(r):
    """The owner targets the proposal must keep: the record's targets equal them and its derived geometry meets them."""
    t = {k: v["value"] for k, v in r["design_targets"].items()}
    g = r["derived_virtual_geometry"]
    derived = {"camera_height_m": g["camera_height_m"], "focal_mm": g["focal_mm"], "vehicle_yaw_deg": g["vehicle_yaw_deg"], "facade_yaw_deg": g["facade_yaw_deg"],
               "frame_width_pct": g["frame_width_pct"], "horizon_y_norm": g["horizon_y_norm"], "pitch_deg": g["pitch_deg"], "roll_deg": g["horizon_tilt_deg"],
               "wheel_steer_deg": g["front_steer_deg"]}
    tol = {"camera_height_m": IR.TOL["camera_height_m"], "focal_mm": IR.TOL["focal_mm"], "vehicle_yaw_deg": 0.1, "facade_yaw_deg": IR.TOL["facade_yaw_deg"],
           "frame_width_pct": IR.TOL["frame_width_pct"], "horizon_y_norm": IR.TOL["horizon_y_norm"], "pitch_deg": IR.TOL["pitch_deg"],
           "roll_deg": IR.TOL["roll_deg"], "wheel_steer_deg": 0.1}
    rows = []
    for k, want in TARGETS.items():
        rows.append({"id": k, "target": want, "record_target": t.get(k), "derived": derived[k], "tolerance": tol[k],
                     "pass": t.get(k) is not None and abs(float(t[k]) - want) < 1e-9 and abs(float(derived[k]) - want) <= tol[k] + 1e-9})
    w, h = r["canvas"]["width"], r["canvas"]["height"]
    rows.append({"id": "aspect-16-9", "target": [16, 9], "derived": [w, h], "pass": is_16_9(w, h)})
    rows.append({"id": "gating-reprojection-checks", "pass": r["reprojection_pass"],
                 "failing": sorted(c["id"] for c in r["reprojection_checks"] if c.get("gating") and not c["pass"])})
    return rows


# ---- provider rule (one rule: the provider profile's checkSize, through Node)

def provider_matrix(check=PC.node_check):
    sizes = [[2560, 1440], [1920, 1080]]
    q = [[m, w, h] for w, h in sizes for m in CANDIDATE_MODELS]
    a = iter(check(q))
    out = []
    for w, h in sizes:
        for m in CANDIDATE_MODELS:
            x = next(a)
            out.append({"model": m, "canvas": [w, h], "ok": x["ok"], "reason": x["reason"]})
    return out


def node_estimates(queries):
    import subprocess
    prov = (REPO / "services" / "marketpass-generation-providers" / "openai-image-provider.mjs").as_uri()
    src = ("import {estimateMaxCents} from " + json.dumps(prov) + ";const q=JSON.parse(process.argv[1]);"
           "console.log(JSON.stringify(q.map(([m,w,h,r,qu,p])=>{try{return estimateMaxCents(m,w,h,r,qu,p)}catch(e){return null}})));")
    r = subprocess.run(["node", "--input-type=module", "-e", src, json.dumps(queries)], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def cost_projection(runbook_plan, estimate=node_estimates):
    q = [[MODEL, 2560, 1440, 1, "high", 32000], [MODEL, 2560, 1440, 0, "high", 32000], [MODEL, 1920, 1080, 1, "high", 32000],
         [MODEL, 1920, 1440, 1, "high", 32000]]
    hidpi_ref, hidpi_none, desktop, plate_ref = estimate(q)
    attempts = runbook_plan["max_attempts"]
    calc = json.loads((HERE / "out" / "infiniti-regeneration-requirement-v1.json").read_text())["calculator"]["generation_attempts_and_projected_cost"]["price"]
    return {"basis": "estimateMaxCents in openai-image-provider.mjs (estimate-unconfirmed price proxy); planning only",
            "model": MODEL, "quality": "high", "prompt_chars_ceiling": 32000,
            "per_attempt_ceiling_cents": {"2560x1440_one_reference": hidpi_ref, "2560x1440_no_reference": hidpi_none,
                                          "1920x1440_one_reference_inventory_plate_canvas": plate_ref,
                                          "1920x1080": desktop, "1920x1080_note": "refused by the size rule (edge-not-multiple-of-16); no estimate exists"},
            "first_image": {"items": 1, "max_attempts": attempts, "worst_case_cents_at_2560x1440": hidpi_ref * attempts,
                            "per_attempt_delta_cents_like_for_like": hidpi_ref - plate_ref,
                            "per_attempt_delta_like_for_like_basis": "estimateMaxCents at 2560x1440 against estimateMaxCents at the 1920x1440 Inventory "
                                                                     "plate canvas, both with one reference, high quality and the 32000-character ceiling",
                            "calculator_plate_cents_per_attempt": calc["plate_cents_per_attempt"],
                            "per_attempt_delta_cents_vs_inventory_plate_planning_price": hidpi_ref - calc["plate_cents_per_attempt"],
                            "per_attempt_delta_vs_inventory_plate_planning_price_basis": "different canvas and basis: the calculator's Inventory plate "
                                                                                         "planning price, not an estimateMaxCents figure",
                            "previous_runbook_worst_case_cents": runbook_plan["worst_case_cents"], "spend_ceiling_cents": runbook_plan["spend_ceiling_cents"],
                            "within_ceiling": hidpi_ref * attempts <= runbook_plan["spend_ceiling_cents"],
                            "operative_worst_case_cents": runbook_plan["worst_case_cents"],
                            "operative_worst_case": "the runbook planning figure (calculator basis) is the one the dry run's worst-case-within-ceiling gate "
                                                    "uses; the 2560x1440 proxy worst case above is a comparison only and gates nothing"},
            "delta": "the HiDPI canvas raises the per-attempt ceiling estimate for MP-G01 calibration only; destination canvases and every other "
                     "layout's projection are unchanged",
            "spend_authorized": False, "standing": "projection at an unconfirmed price; not a quote, not authorized spend, nothing dispatched"}


# ---- Customer Room (documentation-only comparison; held)

CR_ALTERNATIVES = [("cr-desktop", [1536, 512]), ("cr-desktop-wide", [1920, 640]), ("cr-tablet", [1536, 512]), ("cr-mobile", [1040, 768])]


def customer_room_comparison(check=PC.node_check):
    pinned = {p["id"]: [p["width"], p["height"]] for p in pinned_profiles()}
    q = [[m, w[0], w[1]] for _, w in CR_ALTERNATIVES for m in CANDIDATE_MODELS] + [[m, *pinned[p]] for p, _ in CR_ALTERNATIVES for m in CANDIDATE_MODELS]
    a = iter(check(q))
    rows = []
    for p, work in CR_ALTERNATIVES:
        dest = pinned[p]
        same_w = work[0] == dest[0]
        rows.append({"profile": p, "destination_canvas": dest, "working_canvas": work,
                     "working_canvas_provider_rule": {m: (lambda x: {"ok": x["ok"], "reason": x["reason"]})(next(a)) for m in CANDIDATE_MODELS},
                     "implied_operation": ("crop " + str(work[1] - dest[1]) + " rows") if same_w else
                                          ("uniform resample " + str(dest[0]) + "/" + str(work[0])),
                     "operation_authorized": False})
    for r in rows:
        r["destination_canvas_provider_rule"] = {m: (lambda x: {"ok": x["ok"], "reason": x["reason"]})(next(a)) for m in CANDIDATE_MODELS}
    cams = {lid: {k: DT.TARGETS[lid][k] for k in DT.CAMERA_KEYS} for lid in ("CR-G01", "CR-G02")}
    return {"status": "held; documentation-only comparison; no pipeline, cropping or resampling implemented or authorized",
            "destination_dimensions_unchanged": True, "alternatives": rows,
            "direct_native_rendering": {"deterministic_composition_pipeline": "not implemented; would render each pinned cr-* canvas natively and needs its own "
                                                                              "owner-approved methodology",
                                        "another_compatible_provider": "not evaluated: no provider evidence is pinned and no provider was called"},
            "camera_authority": {"CR-G01": dict(cams["CR-G01"], lighting="dusk"), "CR-G02": dict(cams["CR-G02"], lighting="daylight"),
                                 "inherits_marketpass": False, "rule": "CR-G01 dusk and CR-G02 daylight keep their own camera authority; never MarketPASS"}}


# ---- synthetic schematic fixtures (virtual geometry only; not artwork, not a render, no resampling)

def schematic_svg(r):
    V, VL = _scene()
    w, h = r["canvas"]["width"], r["canvas"]["height"]
    cam, b = r["proposed_virtual_design"]["camera_solution"], r["proposed_virtual_design"]["building"]
    fpts, _ = VL.facade(cam, b)
    fu = dict(zip(fpts, V.posed_project(cam, list(fpts.values()), w, h)))
    g = r["derived_virtual_geometry"]
    f = lambda v: f"{float(v):.3f}"  # noqa: E731
    bb = g["vehicle_bbox_px"]
    line = lambda p, q, c: f'<line x1="{f(p[0])}" y1="{f(p[1])}" x2="{f(q[0])}" y2="{f(q[1])}" stroke="{c}" stroke-width="2"/>'  # noqa: E731
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">',
             f'<rect x="0" y="0" width="{w}" height="{h}" fill="#1b1f27"/>',
             line((0, g["horizon_y_px"]), (w, g["horizon_y_px"]), "#6fa8dc"),
             line(fu["front_l_t"], fu["front_r_t"], "#c9a66b"), line(fu["front_l_g"], fu["front_r_g"], "#c9a66b"),
             line(fu["front_l_g"], fu["front_l_t"], "#c9a66b"), line(fu["front_r_g"], fu["front_r_t"], "#c9a66b"),
             f'<rect x="{f(bb[0])}" y="{f(bb[1])}" width="{f(bb[2] - bb[0])}" height="{f(bb[3] - bb[1])}" fill="none" stroke="#e6e6e6" stroke-width="2"/>']
    for k, (x, y) in sorted(g["tyre_contacts_px"].items()):
        parts.append(f'<circle cx="{f(x)}" cy="{f(y)}" r="5" fill="#93c47d"/>')
    parts.append(f'<text x="16" y="32" fill="#e6e6e6" font-family="monospace" font-size="20">SYNTHETIC SCHEMATIC - VIRTUAL GEOMETRY - NOT ARTWORK - '
                 f'{r["layout"]} {r["placement"]} {r["canvas"]["profile"]} {w}x{h}</text>')
    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def fixtures(desktop, hidpi):
    out = {}
    for r in list(desktop) + list(hidpi):
        name = f"{r['layout'].lower()}-{r['placement']}-{r['canvas']['profile']}.svg"
        out[name] = schematic_svg(r)
    return out


# ---- the contract

def build():
    _, VL = _scene()
    cal = json.loads((HERE / "out" / "virtual-layout-calibration-v1.json").read_text())
    desktop = cal["layouts"][LAYOUT]["records"]
    hidpi = hidpi_records()
    others = [r for L, x in cal["layouts"].items() if L != LAYOUT for r in x["records"]]
    iso = VL.isolation_findings(others + hidpi)
    gate = VL.calibration_render_eligible(LAYOUT, hidpi, isolation=iso, canvas_profile=CALIBRATION_PROFILE)
    eq = [equivalence(d, next(x for x in hidpi if x["placement"] == d["placement"])) for d in desktop]
    tchecks = {r["placement"]: target_checks(r) for r in hidpi}
    import mp_g01_calibration_runbook as RB
    plan = RB.load_plan()
    matrix = provider_matrix()
    fx = fixtures(desktop, hidpi)
    preserved = {L: [{"placement": r["placement"], "vehicle_profile": r["vehicle_profile"], "canvas": [r["canvas"]["width"], r["canvas"]["height"]],
                      "record_sha256": r["record_sha256"]} for r in x["records"]] for L, x in sorted(cal["layouts"].items())}
    engineering = {"records_recomputed_from_the_authoritative_scene": True, "reprojection_pass": all(r["reprojection_pass"] for r in hidpi),
                   "normalized_equivalent": all(e["equivalent"] for e in eq), "targets_met": all(c["pass"] for v in tchecks.values() for c in v),
                   "destination_isolation_clean": not iso,
                   "gate_engineering_requirements_met": all(r["met"] for r in gate["requirements"] if r["id"].split("-")[0] in ("V0", "V1", "V2", "V3", "V4", "V8"))}
    engineering["complete"] = all(engineering.values())
    body = {
        "schema": SCHEMA, "version": VERSION, "status": "proposed", "layout": LAYOUT,
        "authorities": {
            "provider_generation_canvas": {"profile": CALIBRATION_PROFILE, "canvas": [2560, 1440], "model": MODEL, "rule_source": "services/marketpass-generation-providers/openai-image-provider.mjs checkSize",
                                           "rule": "the provider output must equal the requested native canvas exactly (parseResponse refuses any other size; "
                                                   "nothing is resized, cropped or padded)",
                                           "accepted_by_pinned_model": next(x["ok"] for x in matrix if x["model"] == MODEL and x["canvas"] == [2560, 1440])},
            "virtual_calibration_canvas": {"profile": CALIBRATION_PROFILE, "canvas": [2560, 1440], "status": "proposed", "active": False,
                                           "record_sha256": [r["record_sha256"] for r in hidpi], "ground_decision": VL.GROUND_DECISION,
                                           "ground": "re-derived under the owner's dry light-grey concrete apron decision; geometry and camera unchanged",
                                           "rule": "an intermediate calibration canvas is never an approved destination asset"},
            "active_calibration_records": {"profile": desktop[0]["canvas"]["profile"], "canvas": [desktop[0]["canvas"]["width"], desktop[0]["canvas"]["height"]],
                                           "record_sha256": [r["record_sha256"] for r in desktop], "status": "unchanged"},
            "approved_destination_canvases": {"registry": "scripts/marketpass-media/native-screen-profiles-r2.pinned.json",
                                              "registry_sha256": _sha(PROFILES.read_bytes()), "profiles": destination_canvases(),
                                              "marketpass_desktop": {"profile": DESKTOP_PROFILE, "canvas": [1920, 1080]}, "changed": False},
            "transformation_policy": {"policy": POLICY, "transformation": TRANSFORMATION, "permitted": [],
                                      "held": [{"id": "option-b-uniform-resample", "from": [2560, 1440], "to": [1920, 1080], "status": "not-authorized",
                                                "implementation": "none", "tests": "none",
                                                "note": "owner decision 2026-12-18 authorizes Option A only; derived production artwork stays prohibited "
                                                        "pending a separate owner-approved methodology revision"}]},
            "records": {"owner_canvas_selection": OWNER_CANVAS_SELECTION, "owner_canvas_selection_sha256": _canonical_sha(OWNER_CANVAS_SELECTION),
                        "owner_canvas_selection_mp_g02": OWNER_CANVAS_SELECTION_MP_G02,
                        "owner_canvas_selection_mp_g02_sha256": _canonical_sha(OWNER_CANVAS_SELECTION_MP_G02),
                        "owner_calibration_authorization_v7": None, "independent_certification": None, "independent_reproduction_v6": None,
                        "spend_authorization": None, "prompt_acceptance": None},
        },
        "before_after": {"before": {"virtual_calibration_canvas": [1920, 1080], "provider_accepts": False,
                                    "provider_reason": next(x["reason"] for x in matrix if x["model"] == MODEL and x["canvas"] == [1920, 1080]),
                                    "authorities": "one canvas served as calibration, provider and destination canvas"},
                         "after": {"virtual_calibration_canvas": [2560, 1440], "provider_generation_canvas": [2560, 1440], "provider_accepts": True,
                                   "destination_canvas": [1920, 1080], "transformation": TRANSFORMATION,
                                   "authorities": "provider, calibration and destination canvases are separate records; no transformation joins them"}},
        "proposed_hidpi_records": hidpi, "normalized_equivalence": eq, "target_checks": tchecks,
        "hidpi_calibration_gate": gate, "isolation_findings_with_hidpi": iso,
        "engineering": engineering,
        "preserved_records": preserved,
        "provider_compatibility": matrix,
        "customer_room": customer_room_comparison(),
        "cost_projection": cost_projection(plan),
        "fixtures": {"directory": "scripts/marketpass-media/out/calibration-canvas", "kind": "synthetic schematic SVG of virtual geometry; not artwork, not a render",
                     "sha256": {k: _sha(v.encode()) for k, v in sorted(fx.items())}},
        "remaining_first_image_gates": ["calibration-canvas-records-active (ken: adopt the proposed HiDPI records as the active MP-G01 records)",
                                        "V5 pinned OEM dimensions", "V6 independent reproduction of the HiDPI record digests", "V7 owner authorization of the HiDPI record digests",
                                        "frozen MP-G01 prompt acceptance", "runner scope", "accounts", "provider price and project", "staging", "live provider change",
                                        "owner spend authorization"],
        "certified": False, "generation_ready": False, "real_dispatch": False,
        "standing": "proposal only; the owner canvas selection is recorded with its scope; nothing is certified, approved for production, activated, "
                    "generated, dispatched or charged",
    }
    body = json.loads(json.dumps(body))
    body["contract_sha256"] = _canonical_sha(body)
    return body, fx


def load():
    return json.loads(OUT.read_text())


def _record_digest(r):
    return _canonical_sha({k: v for k, v in r.items() if k != "record_sha256"})


def verify(doc):
    """Reasons a committed contract cannot be relied on (empty when it can), checked with the standard library only: the
    contract digest, the owner selection digest, each proposed record's own digest, and that the authorities, the equivalence
    rows and the selection all name those same records on the selected canvas. A stale or edited contract fails closed."""
    why = []
    if not isinstance(doc, dict) or doc.get("schema") != SCHEMA:
        return ["contract schema"]
    if _canonical_sha({k: v for k, v in doc.items() if k != "contract_sha256"}) != doc.get("contract_sha256"):
        why.append("contract digest does not match its content")
    rec = (doc.get("authorities") or {}).get("records") or {}
    sel = rec.get("owner_canvas_selection")
    if not selection_valid(sel) or _canonical_sha(sel) != rec.get("owner_canvas_selection_sha256"):
        why.append("owner canvas selection record or its digest")
    sel2 = rec.get("owner_canvas_selection_mp_g02")
    if not selection_valid(sel2, "MP-G02") or _canonical_sha(sel2) != rec.get("owner_canvas_selection_mp_g02_sha256"):
        why.append("MP-G02 owner canvas selection record or its digest")
    recs = doc.get("proposed_hidpi_records") or []
    digests = [r.get("record_sha256") for r in recs]
    if not recs or any(_record_digest(r) != r.get("record_sha256") for r in recs):
        why.append("a proposed record does not hash to its digest")
    if any(r.get("layout") != LAYOUT or (r.get("canvas") or {}).get("profile") != CALIBRATION_PROFILE
           or [(r.get("canvas") or {}).get("width"), (r.get("canvas") or {}).get("height")] != (sel or {}).get("canvas") for r in recs):
        why.append("proposed records are not on the selected calibration canvas")
    if (doc.get("authorities") or {}).get("virtual_calibration_canvas", {}).get("record_sha256") != digests \
            or sorted(e.get("hidpi_record_sha256") for e in doc.get("normalized_equivalence") or []) != sorted(digests):
        why.append("the authorities or the equivalence rows name other records")
    return why


def load_verified(path=None):
    """(contract, reasons): the committed contract with its verification; a missing file is a reason, never an empty pass."""
    f = Path(path) if path else OUT
    if not f.exists():
        return None, ["no calibration canvas authority contract"]
    doc = json.loads(f.read_text())
    return doc, verify(doc)


def main():
    body, fx = build()
    OUT.write_text(json.dumps(body, indent=1, sort_keys=True) + "\n")
    FIXTURES.mkdir(parents=True, exist_ok=True)
    for k, v in fx.items():
        (FIXTURES / k).write_text(v)
    print(json.dumps({"engineering": body["engineering"], "gate_unmet": body["hidpi_calibration_gate"]["unmet"],
                      "cost": body["cost_projection"]["first_image"]}, indent=1))


if __name__ == "__main__":
    main()

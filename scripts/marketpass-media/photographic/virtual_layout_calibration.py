"""Deterministic virtual calibration scenes for the six photographic layouts; calibration only.

Builds on virtual_calibration_scene.py (the virtual-reference-capture method and its conventions: vehicle origin at the
axle midpoint on the ground, +X nose, +Y driver side, +Z up, metres and degrees, 35 mm-equivalent focal length on the
canvas horizontal, image origin top-left). Each layout gets one numpy-projected scene on its native canvas and three
classes of value that are never mixed:

  design_targets            what the scene is asked to show: owner design targets, numbers printed on the layout's
                            authenticated primary reference (illustrated, not measured), or, for Inventory where neither
                            exists, a labelled engineering proposal awaiting an owner decision
  derived_virtual_geometry  what the deterministic scene shows, computed from its numpy projections by a fixed method
                            (back-projection to the ground plane, vanishing points from projected edges); no image is
                            rendered, and anyone can reproduce every value from the scene record
  physical_oem_evidence     dimensions printed on a pinned OEM document with its SHA-256; anything not printed there is
                            missing, never filled from a third-party source

Pitch is positive upward (the optical axis above the horizontal), so a positive pitch puts the horizon below the principal
point; the owner confirmed on 2026-12-17 22:13 that the Customer Room "+0.6" and "+0.4" are upward camera pitch.

Customer Room is calibrated on the pinned native profiles only (the historical 2172x724 banner is not one): the cr-mobile
record carries the owner's vehicle width target; every other native profile is framed on its own and, until the owner sets
its framing, reports only what its canvas admits. Rooflines and sky follow from the proposed building and the camera; the
illustrated roofline and sky are recorded as superseded.

The vehicle used for scale is the registry's QX60 record (third-party published dimensions, labelled); architectural
dimensions are a proposed virtual design, never a measured dealership. Reprojection checks compare the derived virtual
geometry with the design targets within documented tolerances (infiniti_layout_requirements.TOL).

calibration_render_eligible is a separate gate for a private calibration candidate. It never satisfies
generation_eligible, independently_approved, deliverable, delivery or completed coverage, and nothing here generates,
dispatches, approves or registers anything.
"""
import hashlib
import json
import math
import re
import subprocess
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE.parent))
import customer_room_design_targets as DT  # noqa: E402
import identity as ID  # noqa: E402
import infiniti_inventory_calibration as F  # noqa: E402
import infiniti_layout_requirements as IR  # noqa: E402
import virtual_calibration_scene as V  # noqa: E402

SCHEMA = "mp-virtual-layout-calibration-v1"
OUT = HERE.parent / "out" / "virtual-layout-calibration-v1.json"
SHA = re.compile(r"[0-9a-f]{64}")
OEM_INTAKE = HERE.parent / "evidence" / "infiniti-2027-qx60-5N1AL1F83VC332112.intake.json"
OEM_DIMENSIONS = ("wheelbase_m", "length_m", "width_m", "height_m", "track_m", "front_overhang_m", "tyre_radius_m")
NEVER_SATISFIES = ["planned", "generation_eligible", "independently_approved", "deliverable", "destination-delivery", "completed-coverage",
                   "first-background-generation-readiness", "full-catalog-readiness"]
PROPOSED = "proposed-virtual-design"
RI_SOURCE = ("Claude engineering proposal 2026-12-17 for the parts of the INFINITI Inventory camera and framing that the owner baseline "
             "(1.00 m, 60 mm, 33 deg, Signature 0, Sport 18) does not set; differs from every Hyundai pilot value; needs an owner decision")
CR_FRAMING_SOURCE = ("Claude engineering proposal 2026-12-17 for the cr-mobile framing (anchor and ground line); the owner sets the camera and "
                     "the mobile vehicle width only; needs an owner decision")
CLASS_ORDER = (IR.OWNER, IR.PRINTED, "layout-definition", PROPOSED)


def _t(value, cls, source):
    return {"value": value, "class": cls, "source": source}


def _from(e, fallback=None):
    return e if isinstance(e, dict) else fallback


def design(lid):
    """Design targets and proposed virtual design for one layout. Only values with a class and a source."""
    pv = IR.proposed_values(lid)
    mp, cr, ri = lid.startswith("MP"), lid.startswith("CR"), lid.startswith("RI")
    t = {}
    if ri:
        for k in ("camera_height_m", "focal_mm", "vehicle_yaw_deg", "sport_steer_deg"):
            t[k] = pv[k]
        for k, v in (("pitch_deg", 0.0), ("roll_deg", 0.0), ("frame_width_pct", 66.0), ("ground_y_norm", 0.84)):
            t[k] = _t(v, PROPOSED, RI_SOURCE)
        t["anchor_x_norm"] = _t(0.5, "layout-definition", "owner composition choice 2026-12-11: Inventory centred")
        t["facade_yaw_deg"] = _t(0.0, "layout-definition", "frontal: facade parallel to the image plane") if lid == "RI-G01" else \
            _t(28.0, PROPOSED, "marketpass-virtual-scene-contract-v1 inventory-angled-daylight facade (proposed virtual design)")
    elif cr:
        # Owner camera and mobile width; the printed facade yaw. The illustrated roofline and sky are superseded (derived from
        # the building and the camera), and the reference tile's framing is not carried onto a native profile.
        for k in ("camera_height_m", "focal_mm", "pitch_deg", "roll_deg", "vehicle_yaw_deg"):
            t[k] = pv[k]
        t["frame_width_pct"] = pv["vehicle_frame_width_pct"]
        t["facade_yaw_deg"] = pv["facade_yaw_deg"]
        t["anchor_x_norm"] = _t(0.5, PROPOSED, CR_FRAMING_SOURCE)
        t["ground_y_norm"] = _t(0.80, PROPOSED, CR_FRAMING_SOURCE)
    else:
        for k in ("camera_height_m", "focal_mm", "pitch_deg", "roll_deg", "vehicle_yaw_deg"):
            t[k] = pv[k]
        t["frame_width_pct"] = pv["vehicle_frame_width_pct"]
        t["horizon_y_norm"] = pv["horizon_y_norm"]
        t["facade_yaw_deg"] = pv["facade_yaw_deg"]
        t["anchor_x_norm"] = _t(0.5, "layout-definition", "owner composition choice 2026-12-11: centred")
        if mp:
            # One standardized camera: both MarketPASS layouts are placed with the dusk sheet's horizon and the daylight sheet's sky.
            dusk, day = IR.proposed_values("MP-G01"), IR.proposed_values("MP-G02")
            t["placement_horizon_y_norm"] = dusk["horizon_y_norm"]
            t["placement_sky_pct"] = day["sky_pct"]
            t["sky_min_pct"] = pv["sky_min_pct"]
            if pv["sky_pct"] is not None:
                t["sky_pct"] = pv["sky_pct"]
            t["facade_height_m"] = dusk["facade_height_m"]
    t["wheel_steer_deg"] = _t(0.0, "layout-definition", "Signature profile is straight")
    return {k: v for k, v in t.items() if v is not None}


def canvas(lid):
    """The layout's native canvas from its composition specification, and whether it is in the pinned native matrix.
    Customer Room uses the pinned profile that carries the owner's width target (cr-mobile)."""
    if lid.startswith("CR"):
        p = next(p for p in DT.native_profiles() if p["id"] == DT.WIDTH_PROFILE)
        return {"width": p["width"], "height": p["height"], "profile": p["id"], "pinned": True}
    cid = {"MP-G01": "MP-01", "MP-G02": "MP-03", "RI-G01": "RI-01", "RI-G02": "RI-03", "CR-G01": "CR-01", "CR-G02": "CR-02"}[lid]
    spec = json.loads((HERE / "out" / f"{cid}.spec.json").read_text())
    pinned = {p["id"]: p for p in json.loads((HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())["profiles"]}
    w, h = spec["canvas"]
    prof = pinned.get(spec.get("native_screen_profile"))
    return {"width": w, "height": h, "profile": spec.get("native_screen_profile"), "pinned": bool(prof and [prof["width"], prof["height"]] == [w, h])}


def pinned_canvas(profile_id):
    """A pinned native profile's exact canvas from native-screen-profiles-r2.pinned.json; raises for any other id."""
    pinned = {p["id"]: p for p in json.loads((HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())["profiles"]}
    p = pinned[profile_id]
    return {"width": p["width"], "height": p["height"], "profile": p["id"], "pinned": True}


def scale_vehicle(oem_dir=None):
    # The scene is built on the document's dimensions once its bytes and values check out; the transcription review is
    # a separate gate requirement (V5), so an unreviewed intake changes the scene but never makes it eligible.
    dims, _ = load_oem_dimension_intake(oem_dir, require_review=False) if oem_dir or OEM_DIM_DIR.exists() else (None, [])
    if dims:
        return {"dimensions": dims, "class": "physical-oem-evidence", "source": "evidence/oem-dimensions intake (pinned document)"}
    reg = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    v = reg["vehicles"]["qx60"]
    return {"dimensions": {k: v[k] for k in OEM_DIMENSIONS}, "class": "third-party-published-scale-placeholder",
            "source": "approved-visual-references-v1.json vehicles.qx60 (third-party published; overhang and tyre radius estimated); never OEM evidence",
            "sources": v["sources"]}


OEM_DIM_DIR = HERE.parent / "evidence" / "oem-dimensions"
REPO = HERE.parents[2]


def is_tracked(path):
    """True only for a file git tracks in this repository."""
    try:
        r = subprocess.run(["git", "-C", str(REPO), "ls-files", "--error-unmatch", "--", str(path.relative_to(REPO))],
                           capture_output=True, timeout=30)
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    return r.returncode == 0


def _repository_document(raw):
    if not isinstance(raw, str) or not raw.strip():
        return None
    rel = Path(raw)
    if rel.is_absolute() or ".." in rel.parts:
        return None
    path = (REPO / rel).resolve()
    if not path.is_relative_to(REPO.resolve()) or not path.is_file() or not is_tracked(path):
        return None
    return path


def _positive_length(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and v > 0


def non_dimension_documents():
    """Per-VIN window-sticker documents: they print no exterior dimensions."""
    out = set()
    for f in sorted((HERE.parent / "evidence").glob("*.intake.json")):
        sha = str((json.loads(f.read_text()).get("document") or {}).get("sha256", "")).lower()
        if SHA.fullmatch(sha):
            out.add(sha)
    return frozenset(out)


def load_oem_dimension_intake(oem_dir=None, accounts=None, roles=None, require_review=True):
    """The pinned OEM dimension evidence, read from evidence/oem-dimensions/*.intake.json and checked here, never taken from
    a caller: the document bytes must be in the repository and hash to the pinned digest; every dimension needs its value,
    the text printed on the document and where it is printed; the transcription needs a registered reviewer who is neither
    the generator nor the owner. Returns (dimensions or None, reasons)."""
    d = Path(oem_dir) if oem_dir else OEM_DIM_DIR
    files = sorted(d.glob("*.intake.json")) if d.exists() else []
    if not files:
        return None, ["no pinned OEM dimension intake (" + str(d.relative_to(REPO) if d.is_relative_to(REPO) else d) + "/*.intake.json)"]
    accounts = frozenset(ID.load_accounts() if accounts is None else accounts)
    roles = ID.load_roles() if roles is None else roles
    why = []
    doc = json.loads(files[0].read_text())
    if len(files) > 1:
        why.append("more than one OEM dimension intake")
    if doc.get("schema") != "mp-oem-dimension-intake-v1":
        why.append("intake schema")
    dd = doc.get("document") or {}
    path = _repository_document(dd.get("path"))
    if path is None:
        why.append("document path must name a git-tracked file inside the repository")
    elif hashlib.sha256(path.read_bytes()).hexdigest() != dd.get("sha256") or not SHA.fullmatch(str(dd.get("sha256", ""))):
        why.append("document bytes do not match the pinned digest")
    if str(dd.get("sha256", "")).lower() in non_dimension_documents():
        why.append("the window sticker prints no exterior dimensions and is never a dimension document")
    dims = {}
    for k in OEM_DIMENSIONS:
        e = (doc.get("dimensions") or {}).get(k) or {}
        v = e.get("value_m")
        if not _positive_length(v) or not str(e.get("printed") or "").strip() or not str(e.get("location") or "").strip():
            why.append(f"{k}: positive value, printed text and location required")
        else:
            dims[k] = float(v)
    rid = (doc.get("transcription") or {}).get("reviewed_by_id")
    if require_review and (not _registered(rid, accounts) or rid in (roles.get("generator_id"), roles.get("owner_approval_id"))):
        why.append("transcription needs a registered reviewer who is neither the generator nor the owner")
    return (dims if not why else None), why


def oem_evidence():
    """Dimensions printed on the pinned QX60 window sticker. The sticker prints no exterior dimensions, so they stay missing."""
    doc = json.loads(OEM_INTAKE.read_text())
    sha = doc["document"]["sha256"]
    rim = re.match(r"(\d+)-Inch", doc["transcription"].get("standard_wheels") or "")
    return {"class": "physical-oem-evidence", "document": {"sha256": sha, "classification": doc["document"]["classification"],
                                                           "intake": str(OEM_INTAKE.relative_to(HERE.parents[2])), "pinned": bool(SHA.fullmatch(sha))},
            "printed": {"wheel_rim_diameter_in": {"value": int(rim.group(1)), "printed": doc["transcription"]["standard_wheels"]}} if rim else {},
            "dimensions": {k: None for k in OEM_DIMENSIONS},
            "missing": list(OEM_DIMENSIONS),
            "transcription_reviewed": doc["transcription"].get("reviewed_by") is not None,
            "standing": "the window sticker prints no exterior dimensions; an OEM dimension drawing or specification sheet with its digest is needed"}


def lighting(lid):
    dusk = lid in ("MP-G01", "CR-G01")
    if dusk:
        return {"kind": "dusk", "sun_elevation_deg": -4.0, "sun_azimuth_deg_vehicle_frame": None,
                "key": "facade interior glow and canopy downlights", "key_elevation_deg": 12.0, "fill": "sky dome",
                "colour_temperature_k": {"sky": 9000, "facade": 3200}, "class": "proposed-virtual-design"}
    sun = {"MP": (42.0, 75.0), "CR": (45.0, 60.0), "RI": (55.0, 70.0)}[lid[:2]]
    return {"kind": "daylight", "sun_elevation_deg": sun[0], "sun_azimuth_deg_vehicle_frame": sun[1], "fill": "sky dome",
            "colour_temperature_k": {"sun": 5600}, "class": "proposed-virtual-design"}


GROUND_DECISION = {"issue": 239, "comment_id": 7858510008}


def surface(lid, ground_decision=None):
    """The proposed ground surface. ground_decision re-derives the MP-G01 record under the owner's dry light-grey concrete apron
    decision (#239 comment 7858510008): the MP-G02 surface descriptor, with the dusk sheen and dusk shadows unchanged. The active
    records are computed without it and keep their committed digests until the owner adopts re-derived records."""
    dusk = lid in ("MP-G01", "CR-G01")
    if ground_decision is not None:
        if ground_decision != GROUND_DECISION["comment_id"] or lid != "MP-G01":
            raise ValueError("a ground decision re-derives only the MP-G01 record, under comment 7858510008")
        out = surface(lid)
        out["reflection"]["surface"] = surface("MP-G02")["reflection"]["surface"]
        out["ground_decision"] = dict(GROUND_DECISION)
        return out
    return {"shadow": {"cast": None if dusk else "sun direction onto the ground plane", "contact": "under all four tyres",
                       "contact_falloff_m": 0.25 if dusk else 0.12, "penumbra": "diffuse" if dusk else "hard"},
            "reflection": {"mirror_plane": "z = 0 (ground plane)", "ground_reflectance": {"MP": 0.18 if dusk else 0.06, "CR": 0.2 if dusk else 0.08, "RI": 0.05}[lid[:2]],
                           "surface": "wet-look dark asphalt" if dusk else "dry concrete forecourt"},
            "class": "proposed-virtual-design"}


def building_base(lid):
    """Proposed virtual massing; setback (and, where two printed values constrain it, height) is solved, not chosen."""
    return {"MP": {"facade_width_m": 56.0, "depth_m": 18.0, "lateral_offset_m": -2.0},
            "CR": {"facade_width_m": 48.0, "depth_m": 16.0, "lateral_offset_m": 0.0, "setback_m": 30.0, "facade_height_m": 7.0},
            "RI": {"facade_width_m": 40.0, "depth_m": 16.0, "lateral_offset_m": 0.0, "setback_m": 40.0, "facade_height_m": 6.5}}[lid[:2]]


def _val(t, k):
    e = t.get(k)
    return None if e is None else e["value"]


def vehicle_points_posed(dims, pitch_deg=0.0, roll_deg=0.0):
    pts = V.vehicle_points(dims)
    p, r = math.radians(pitch_deg), math.radians(roll_deg)
    Ry = np.array([[math.cos(p), 0, math.sin(p)], [0, 1, 0], [-math.sin(p), 0, math.cos(p)]])
    Rx = np.array([[1, 0, 0], [0, math.cos(r), -math.sin(r)], [0, math.sin(r), math.cos(r)]])
    M = Rx @ Ry
    return {n: tuple(M @ np.array(x)) for n, x in pts.items()}


def body(pts):
    return [x for n, x in pts.items() if n.startswith("box_") or n.endswith("_contact")]


def camera_for(t, distance, shift=(0.0, 0.0)):
    return {"azimuth_deg": float(_val(t, "vehicle_yaw_deg")), "camera_height_m": float(_val(t, "camera_height_m")), "distance_m": float(distance),
            "focal_mm": float(_val(t, "focal_mm")), "pitch_deg": float(_val(t, "pitch_deg")), "roll_deg": float(_val(t, "roll_deg")),
            "shift_x": float(shift[0]), "shift_y": float(shift[1])}


def _bisect(f, lo, hi, n=200):
    flo = f(lo)
    for _ in range(n):
        mid = (lo + hi) / 2
        if (f(mid) > 0) == (flo > 0):
            lo, flo = mid, f(mid)
        else:
            hi = mid
    return (lo + hi) / 2


def _width(cam, pts, w, h):
    try:
        uv = V.posed_project(cam, body(pts), w, h)
    except ValueError:
        return 10.0
    return (uv[:, 0].max() - uv[:, 0].min()) / w


def horizon_row(cam, w, h, x):
    K, R, _ = V.posed_matrices(cam, w, h)
    l = np.linalg.inv(K).T @ (R @ np.array([0.0, 0.0, 1.0]))
    return float(-(l[0] * x + l[2]) / l[1])


def solve_camera(t, pts, w, h):
    """Distance for the frame width, then lens shift for the anchor and the horizon (or the ground line)."""
    frac = _val(t, "frame_width_pct") / 100
    d = _bisect(lambda dist: _width(camera_for(t, dist), pts, w, h) - frac, 2.0, 200.0)
    cam = camera_for(t, d)
    uv = V.posed_project(cam, body(pts), w, h)
    sx = (_val(t, "anchor_x_norm") * w - (uv[:, 0].max() + uv[:, 0].min()) / 2) / w
    if _val(t, "placement_horizon_y_norm") is not None or _val(t, "horizon_y_norm") is not None:
        target = _val(t, "placement_horizon_y_norm") if _val(t, "placement_horizon_y_norm") is not None else _val(t, "horizon_y_norm")
        sy = (target * h - horizon_row(dict(cam, shift_x=sx), w, h, w / 2)) / h
    else:
        con = V.posed_project(cam, [x for n, x in pts.items() if n.endswith("_contact")], w, h)
        sy = (_val(t, "ground_y_norm") * h - con[:, 1].max()) / h
    return camera_for(t, d, (sx, sy))


def facade(cam, b):
    """World corners of the facade massing: setback along the horizontal heading, yawed to the image plane."""
    K, R, c = V.posed_matrices(dict(cam, pitch_deg=0.0, roll_deg=0.0, shift_x=0.0, shift_y=0.0), 1, 1)
    fh = np.array([R[2][0], R[2][1], 0.0]); fh /= np.linalg.norm(fh)
    rgt = np.array([R[0][0], R[0][1], 0.0]); rgt /= np.linalg.norm(rgt)
    centre = fh * b["setback_m"] + rgt * b["lateral_offset_m"]
    # Positive facade yaw: the right end of the facade is nearer the camera, so its roofline rises to the right (as every sheet draws it).
    a = -math.radians(b["facade_yaw_deg_to_image_plane"])
    tng = rgt * math.cos(a) + fh * math.sin(a)
    nrm = np.cross([0.0, 0.0, 1.0], tng); nrm = nrm if nrm @ fh > 0 else -nrm
    hw, H, D = b["facade_width_m"] / 2, b["facade_height_m"], b["depth_m"]
    out = {}
    for s, sg in (("l", -1), ("r", 1)):
        for z, zn in ((0.0, "g"), (H, "t")):
            out[f"front_{s}_{zn}"] = centre + sg * hw * tng + np.array([0, 0, z])
            out[f"back_{s}_{zn}"] = centre + sg * hw * tng + nrm * D + np.array([0, 0, z])
    return out, tng


def _sky(cam, b, w, h):
    pts, _ = facade(cam, b)
    try:
        uv = V.posed_project(cam, [pts["front_l_t"], pts["front_r_t"]], w, h)
    except ValueError:
        return 0.0
    return max(0.0, float(uv[:, 1].min())) / h * 100


def _roofline(cam, b, w, h):
    pts, _ = facade(cam, b)
    try:
        (x1, y1), (x2, y2) = V.posed_project(cam, [pts["front_l_t"], pts["front_r_t"]], w, h)
    except ValueError:
        return float("nan")
    return math.degrees(math.atan2(-(y2 - y1), x2 - x1)) if x2 != x1 else 90.0


def solve_building(lid, t, cam, w, h):
    b = dict(building_base(lid), facade_yaw_deg_to_image_plane=float(_val(t, "facade_yaw_deg")))
    if lid.startswith("MP"):
        b["facade_height_m"] = float(_val(t, "facade_height_m"))
        b["setback_m"] = _bisect(lambda s: _sky(cam, dict(b, setback_m=s), w, h) - _val(t, "placement_sky_pct"), 10.0, 400.0)
        b["solved"] = ["setback_m from the printed facade height and sky"]
    elif lid.startswith("CR"):
        b["solved"] = []
        b["roofline_rule"] = "derived from this proposed building and the camera projection; the illustrated roofline is superseded"
    else:
        b["solved"] = []
    return b


def _r(x, n=6):
    if isinstance(x, (list, tuple, np.ndarray)):
        return [_r(v, n) for v in x]
    return None if x is None else round(float(x), n)


def measure(lid, t, cam, b, pts, w, h, steer_deg, light, surf):
    """Measured virtual geometry: every value is computed from the scene's projections with a fixed method."""
    K, R, c = V.posed_matrices(cam, w, h)
    names = sorted(pts)
    uv = dict(zip(names, V.posed_project(cam, [pts[n] for n in names], w, h)))
    bu = V.posed_project(cam, body(pts), w, h)
    contacts = sorted(n for n in names if n.endswith("_contact"))
    g = {n: V.posed_ground_point(cam, uv[n], w, h) for n in contacts}
    fm, rm = (g["front_driver_contact"] + g["front_passenger_contact"]) / 2, (g["rear_driver_contact"] + g["rear_passenger_contact"]) / 2
    axis = fm - rm
    wb, tr = float(np.linalg.norm(axis[:2])), float(np.linalg.norm((g["front_driver_contact"] - g["front_passenger_contact"])[:2]))
    origin = (fm + rm) / 2
    yaw = math.degrees(math.atan2(c[1] - origin[1], c[0] - origin[0]) - math.atan2(axis[1], axis[0]))
    steer = {}
    for n, sd in (("front_driver_contact", steer_deg[0]), ("front_passenger_contact", steer_deg[1])):
        heading = np.array([math.cos(math.radians(sd)), -math.sin(math.radians(sd)), 0.0])
        p0 = np.array(pts[n])
        a, bb = V.posed_project(cam, [p0, p0 + 0.4 * heading], w, h)
        q0, q1 = V.posed_ground_point(cam, a, w, h), V.posed_ground_point(cam, bb, w, h)
        steer[n] = math.degrees(math.atan2(-(q1 - q0)[1], (q1 - q0)[0]) + math.atan2(axis[1], axis[0]))
    # contact plane of the posed vehicle (pitch, roll from the four contacts in 3D)
    P = np.array([pts[n] for n in contacts])
    nrm = np.cross(P[1] - P[0], P[2] - P[0]); nrm /= np.linalg.norm(nrm); nrm = nrm if nrm[2] > 0 else -nrm
    vpitch, vroll = math.degrees(math.atan2(nrm[0], nrm[2])), math.degrees(math.atan2(nrm[1], nrm[2]))
    fpts, tng = facade(cam, b)
    fu = {k: v for k, v in zip(fpts, V.posed_project(cam, list(fpts.values()), w, h))}
    base = [V.posed_ground_point(cam, fu["front_l_g"], w, h), V.posed_ground_point(cam, fu["front_r_g"], w, h)]
    rgt_h = np.array([R[0][0], R[0][1], 0.0]); rgt_h /= np.linalg.norm(rgt_h)
    e = base[1] - base[0]; e = e / np.linalg.norm(e)
    fh_h = np.array([R[2][0], R[2][1], 0.0]); fh_h /= np.linalg.norm(fh_h)
    fy = math.degrees(math.atan2(-float(e[:2] @ fh_h[:2]), float(e[:2] @ rgt_h[:2])))

    def inter(p1, p2, p3, p4):
        a1, a2 = np.append(p1, 1), np.append(p2, 1)
        a3, a4 = np.append(p3, 1), np.append(p4, 1)
        x = np.cross(np.cross(a1, a2), np.cross(a3, a4))
        return None if abs(x[2]) < 1e-9 else x[:2] / x[2]
    vp_edges = inter(fu["front_l_t"], fu["front_r_t"], fu["front_l_g"], fu["front_r_g"])
    vp_an = V.posed_vanishing(cam, tng, w, h)
    vps = [("facade", vp_edges)]
    side = inter(fu["front_l_t"], fu["back_l_t"], fu["front_l_g"], fu["back_l_g"])
    vps.append(("facade-depth", side))
    vp_rows = [None if p is None else float(p[1] - horizon_row(cam, w, h, p[0])) for _, p in vps]
    hor_c = horizon_row(cam, w, h, w / 2)
    tilt = math.degrees(math.atan2(horizon_row(cam, w, h, w) - horizon_row(cam, w, h, 0), w))
    sky = _sky(cam, b, w, h)
    shadow = None
    if light["sun_elevation_deg"] > 0:
        el, az = math.radians(light["sun_elevation_deg"]), math.radians(light["sun_azimuth_deg_vehicle_frame"])
        s = np.array([math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el)])
        top = np.array(pts["box_rear_passenger_roof"])
        foot = top * np.array([1, 1, 0])
        tip = top - s * (top[2] / s[2])
        su, fu2 = V.posed_project(cam, [tip, foot], w, h)
        gt, gf = V.posed_ground_point(cam, su, w, h), V.posed_ground_point(cam, fu2, w, h)
        sh_az = math.degrees(math.atan2((gt - gf)[1], (gt - gf)[0]))
        err = (sh_az - (light["sun_azimuth_deg_vehicle_frame"] + 180) + 540) % 360 - 180
        shadow = {"azimuth_deg_vehicle_frame": sh_az, "length_m": float(np.linalg.norm((gt - gf)[:2])), "error_deg": err,
                  "tip_px": su, "foot_px": fu2}
    mirror = max(float(np.linalg.norm(V.posed_project(cam, [np.array(pts[n]) * np.array([1, 1, -1])], w, h)[0] - uv[n])) for n in contacts)
    m = {"class": "derived-virtual-geometry", "method": "computed from the numpy projections of the scene record (no image is rendered); contacts and facade base back-projected to z = 0; "
                                                       "vanishing points intersected from projected edges; horizon from the ground plane's vanishing line",
         "camera_height_m": c[2], "focal_mm": K[0, 0] / w * V.SENSOR_W_MM, "pitch_deg": math.degrees(math.asin(R[2][2])),
         "horizon_tilt_deg": tilt, "camera_distance_m": float(np.linalg.norm(c[:2])),
         "vehicle_yaw_deg": yaw, "vehicle_pitch_deg": vpitch, "vehicle_roll_deg": vroll,
         "front_steer_deg": steer["front_driver_contact"], "front_steer_deg_passenger": steer["front_passenger_contact"],
         "recovered_wheelbase_m": wb, "recovered_track_m": tr,
         "contact_reconstruction_error_m": max(abs(float(np.linalg.norm(g[n][:2] - np.array(pts[n])[:2]))) for n in contacts),
         "tyre_contacts_px": {n: uv[n] for n in contacts},
         "horizon_y_px": hor_c, "horizon_y_norm": hor_c / h,
         "facade_yaw_deg": fy, "vanishing_points_px": {k: p for k, p in vps}, "vanishing_point_analytic_px": vp_an,
         "vp_edges_minus_analytic_px": None if vp_edges is None or vp_an is None else float(np.linalg.norm(vp_edges - vp_an)),
         "vp_rows_minus_horizon_px": [r_ for r_ in vp_rows if r_ is not None],
         "roofline_deg": _roofline(cam, b, w, h),
         "vehicle_bbox_px": [bu[:, 0].min(), bu[:, 1].min(), bu[:, 0].max(), bu[:, 1].max()],
         "frame_width_pct": (bu[:, 0].max() - bu[:, 0].min()) / w * 100,
         "anchor_x_norm": (bu[:, 0].max() + bu[:, 0].min()) / 2 / w, "anchor_y_norm": (bu[:, 1].max() + bu[:, 1].min()) / 2 / h,
         "min_margin_norm": min(bu[:, 0].min() / w, 1 - bu[:, 0].max() / w, bu[:, 1].min() / h, 1 - bu[:, 1].max() / h),
         "sky_pct": sky, "cast_shadow": shadow, "cast_shadow_azimuth_error_deg": None if shadow is None else shadow["error_deg"],
         "contact_shadows": 4, "contact_mirror_offset_px": mirror, "ground_reflectance": surf["reflection"]["ground_reflectance"]}
    return m


def _round_tree(v):
    if isinstance(v, dict):
        return {k: _round_tree(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_round_tree(x) for x in v]
    if isinstance(v, np.ndarray):
        return [_round_tree(x) for x in v.tolist()]
    if isinstance(v, (bool, np.bool_)):
        return bool(v)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, (float, np.floating)):
        return round(float(v), 6)
    return v


def _cmp(name, got, want, tol, gating=True, source=None):
    ok = got is not None and want is not None and abs(float(got) - float(want)) <= tol + 1e-9
    return {"id": name, "derived": _r(got), "target": want, "tolerance": tol, "pass": bool(ok), "gating": gating,
            **({"tolerance_source": source} if source else {})}


def reference_contacts(lid):
    """Registry-marked tyre contacts on the layout's primary reference (image-space estimates on an illustration)."""
    reg = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    mid = {"MP-G01": "mp-dusk", "MP-G02": "mp-daylight"}.get(lid)
    m = next((x for x in reg["measurements"] if x["id"] == mid), None)
    if not m:
        return None
    x0, y0, x1, y1 = m["canvas"]
    return {k: [(v[0] - x0) / (x1 - x0), (v[1] - y0) / (y1 - y0)] for k, v in m["vehicle_points"].items() if k.endswith("_contact")}, m["reference"]


def reprojection_checks(lid, t, m, w, h, profile):
    tol = IR.TOL
    ft = _val(t, "frame_width_pct")
    ftol = (_val({"x": IR.proposed_values(lid).get("vehicle_frame_width_tolerance_pct")}, "x") if lid.startswith("CR") else None) or tol["frame_width_pct"]
    out = [_cmp("frame-width-pct", m["frame_width_pct"], ft, ftol, source=IR.TOL_SOURCE["frame_width_pct"]),
           _cmp("anchor-x", m["anchor_x_norm"], _val(t, "anchor_x_norm"), tol["anchor_norm"]),
           _cmp("camera-height", m["camera_height_m"], _val(t, "camera_height_m"), tol["camera_height_m"]),
           _cmp("camera-focal", m["focal_mm"], _val(t, "focal_mm"), tol["focal_mm"]),
           _cmp("camera-pitch", m["pitch_deg"], _val(t, "pitch_deg"), tol["pitch_deg"]),
           _cmp("camera-roll-horizon-tilt", m["horizon_tilt_deg"], _val(t, "roll_deg"), tol["roll_deg"]),
           _cmp("vehicle-yaw", m["vehicle_yaw_deg"], _val(t, "vehicle_yaw_deg"), 0.1),
           _cmp("vehicle-level-pitch", m["vehicle_pitch_deg"], 0.0, tol["vehicle_level_deg"]),
           _cmp("vehicle-level-roll", m["vehicle_roll_deg"], 0.0, tol["vehicle_level_deg"]),
           _cmp("contacts-on-ground-plane", m["contact_reconstruction_error_m"], 0.0, tol["contact_on_ground_m"]),
           _cmp("facade-yaw", m["facade_yaw_deg"], _val(t, "facade_yaw_deg"), tol["facade_yaw_deg"], source=IR.TOL_SOURCE["facade_yaw_deg"]),
           _cmp("mirror-plane-is-ground", m["contact_mirror_offset_px"], 0.0, tol["mirror_plane_px"])]
    for i, r in enumerate(m["vp_rows_minus_horizon_px"]):
        out.append(_cmp(f"vanishing-point-{i}-on-horizon", r, 0.0, tol["vp_on_horizon_px"]))
    if m["vp_edges_minus_analytic_px"] is not None:
        out.append(_cmp("vanishing-point-edges-equal-analytic", m["vp_edges_minus_analytic_px"], 0.0, 0.5))
    ht = _val(t, "horizon_y_norm")
    if ht is not None:
        out.append(_cmp("horizon-row", m["horizon_y_norm"], ht, IR.horizon_tol(lid), source=IR.TOL_SOURCE["horizon_y_norm"]))
    if _val(t, "anchor_y_norm") is not None:
        out.append(dict(_cmp("anchor-y", m["anchor_y_norm"], _val(t, "anchor_y_norm"), 0.02, gating=False, source="ref-grid-a legend +-0.02"),
                        not_gating_because="the printed focal point is a crosshair on the vehicle; which vehicle point it marks is not stated, so the comparison is informational"))
    pr = IR.proposed_values(lid).get("roofline_deg")
    if lid.startswith("MP") and pr:
        out.append(dict(_cmp("roofline-vs-primary-reference", m["roofline_deg"], pr["value"], 0.5, gating=False, source=pr["source"]),
                        not_gating_because="the sheets disagree on the roofline (annotation reconciliation: unresolved); listed for owner review"))
    if _val(t, "roofline_deg") is not None:
        out.append(_cmp("roofline", m["roofline_deg"], _val(t, "roofline_deg"), 0.5, source="reconciliation tolerance 0.5 deg"))
    if _val(t, "sky_pct") is not None:
        out.append(_cmp("sky-pct", m["sky_pct"], _val(t, "sky_pct"), 2.0, source="reconciliation tolerance 2%"))
    if _val(t, "sky_min_pct") is not None:
        out.append({"id": "sky-minimum", "derived": _r(m["sky_pct"]), "target": _val(t, "sky_min_pct"), "pass": m["sky_pct"] >= _val(t, "sky_min_pct"), "gating": True})
    out.append({"id": "whole-vehicle-in-frame", "derived": _r(m["min_margin_norm"]), "target": tol["frame_margin_norm"],
                "pass": m["min_margin_norm"] >= tol["frame_margin_norm"], "gating": True})
    out.append({"id": "contacts-inside-canvas", "derived": None, "target": None, "gating": True,
                "pass": all(0 <= u <= w and 0 <= v <= h for u, v in m["tyre_contacts_px"].values())})
    if m["cast_shadow"] is not None:
        out.append(_cmp("cast-shadow-azimuth", m["cast_shadow_azimuth_error_deg"], 0.0, tol["shadow_direction_deg"]))
    ref = reference_contacts(lid)
    if ref:
        pts, rid = ref
        mine = {k: [v[0] / w, v[1] / h] for k, v in m["tyre_contacts_px"].items()}
        common = sorted(set(pts) & set(mine))
        a0, b0 = np.array(pts[common[0]]), np.array(mine[common[0]])
        dev = max(float(np.linalg.norm((np.array(mine[k]) - b0) - (np.array(pts[k]) - a0))) for k in common)
        owner_camera = all(t.get(k, {}).get("class") == IR.OWNER for k in ("camera_height_m", "focal_mm", "vehicle_yaw_deg"))
        out.append({"id": "contact-configuration-vs-primary-reference", "derived": _r(dev), "target": 0.0, "tolerance": 0.03, "pass": dev <= 0.03,
                    "gating": not owner_camera, "reference": rid, "points": common,
                    **({"not_gating_because": "the owner camera direction outranks positions drawn on an illustration (reconciliation rule 2); a deviation is a conflict for owner review"}
                       if owner_camera else {}),
                    "method": "tyre contacts normalised to the canvas, translation removed at the front driver contact, compared with the registry marks on the primary reference",
                    "tolerance_source": "engineering tolerance 3% of the canvas for marks made by eye on an illustration"})
    return out


def superseded_values(lid):
    """Illustrated Customer Room values that no longer constrain the scene, with what replaced them."""
    pv = IR.proposed_values(lid)
    out = {k: pv[k] for k in ("roofline_deg", "sky_pct") if pv.get(k)}
    out["reference_tile_framing"] = {k: pv[k] for k in ("horizon_y_norm", "focal_point_x_norm", "focal_point_y_norm") if pv.get(k)}
    out["reference_tile_framing_rule"] = "framing printed for the reference tile; each native profile is framed on its own"
    return out


def max_whole_vehicle_width(t, pts, w, h):
    """Largest vehicle width (% of the canvas) at which the whole vehicle still fits the canvas with the frame margin, at this
    layout's camera height, focal length, pitch, roll and yaw. Derived from the projection; not a framing target."""
    m = IR.TOL["frame_margin_norm"]

    def fit(dist):
        try:
            uv = V.posed_project(camera_for(t, dist), body(pts), w, h)
        except ValueError:
            return 10.0
        return max((uv[:, 1].max() - uv[:, 1].min()) / (h * (1 - 2 * m)), (uv[:, 0].max() - uv[:, 0].min()) / (w * (1 - 2 * m))) - 1
    d = _bisect(fit, 2.0, 400.0)
    return _width(camera_for(t, d), pts, w, h) * 100


def native_profile_framing(lid, primary):
    """Each pinned Customer Room profile composed on its own: the width-target profile points at its calibration record; any
    other profile has no owner framing target and reports only the widest whole-vehicle framing its canvas admits."""
    t = design(lid)
    pts = vehicle_points_posed(scale_vehicle()["dimensions"])
    rows = []
    for p in DT.native_profiles():
        w, h = p["width"], p["height"]
        row = {"profile": p["id"], "canvas": [w, h], "max_whole_vehicle_width_pct": _r(max_whole_vehicle_width(t, pts, w, h), 3)}
        if p["id"] == DT.WIDTH_PROFILE:
            row.update(framing="owner vehicle width target " + str(_val(t, "frame_width_pct")) + "%", record_sha256=primary["record_sha256"],
                       status="calibrated in the virtual scene (calibration only)")
        else:
            row.update(framing=None, status="owner framing target not set; not calibrated; never cropped, stretched or resized from another profile")
        rows.append(row)
    return {"profiles": rows, "historical_banner": DT.banner_reconciliation()}


def front_wheels(target, sv):
    """Sport front wheels for a right turn (driver side outer, passenger side inner). Inner and outer are separate parameters:
    derived by Ackermann from the target only on pinned OEM wheelbase and track, with the outer wheel at the target (the
    compositions.py convention); otherwise both stay unresolved and nothing is invented."""
    if not target:
        return {"target_deg": 0.0, "outer_deg": 0.0, "inner_deg": 0.0, "status": "straight"}
    if sv["class"] != "physical-oem-evidence":
        return {"target_deg": target, "outer_deg": None, "inner_deg": None,
                "status": "unresolved: inner and outer wheel angles need pinned OEM wheelbase and track (V5); not invented",
                "projection_placeholder_deg": target}
    wb, tr = sv["dimensions"]["wheelbase_m"], sv["dimensions"]["track_m"]
    inner = math.degrees(math.atan(wb / (wb / math.tan(math.radians(target)) - tr)))
    return {"target_deg": target, "outer_deg": target, "inner_deg": inner,
            "status": "derived: Ackermann on the pinned OEM wheelbase and track, outer wheel at the target"}


def scene(lid, placement="primary", profile="signature-straight", canvas_override=None, oem_dir=None, ground_decision=None):
    t = design(lid)
    cv = dict(canvas_override) if canvas_override else canvas(lid)
    w, h = cv["width"], cv["height"]
    if placement == "right":
        t = dict(t, anchor_x_norm=_t(0.64, "layout-definition", "marketpass-virtual-scene-contract-v1 mp-ref02-desktop right anchor (proposed)"))
    steer = _val(t, "sport_steer_deg") if profile == "sport-turned" else 0.0
    sv = scale_vehicle(oem_dir)
    wheels = front_wheels(steer, sv)
    wheel_deg = (wheels["outer_deg"], wheels["inner_deg"]) if wheels["outer_deg"] is not None else (steer, steer)
    pts = vehicle_points_posed(sv["dimensions"])
    cam = solve_camera(t, pts, w, h)
    if lid.startswith("MP"):
        # Single standardized camera: the MarketPASS pose is solved once (on the MP-G01 targets) and reused unchanged.
        t0 = design("MP-G01")
        if placement == "right":
            t0 = dict(t0, anchor_x_norm=t["anchor_x_norm"])
        cam = solve_camera(t0, pts, w, h)
    b = solve_building(lid, t, cam, w, h)
    light, surf = lighting(lid), surface(lid, ground_decision)
    m = measure(lid, t, cam, b, pts, w, h, wheel_deg, light, surf)
    inputs = {"layout": lid, "placement": placement, "vehicle_profile": profile, "canvas": cv, "design_targets": t,
              "scale_vehicle": sv["dimensions"], "camera": cam, "building": b, "front_steer_deg": steer, "front_wheels": wheels,
              "lighting": light, "surface": surf}
    inputs = _round_tree(inputs)
    checks = reprojection_checks(lid, t, m, w, h, profile)
    if profile == "sport-turned":
        if wheels["outer_deg"] is not None:
            checks.append(_cmp("sport-outer-wheel", m["front_steer_deg"], wheels["outer_deg"], 0.1))
            checks.append(_cmp("sport-inner-wheel", m["front_steer_deg_passenger"], wheels["inner_deg"], 0.1))
        else:
            checks.append({"id": "sport-inner-outer-calibrated", "derived": None, "target": wheels["target_deg"], "pass": False, "gating": True,
                           "detail": wheels["status"]})
        checks.append({"id": "sport-not-straight", "derived": _r(m["front_steer_deg"]), "target": IR.TOL["sport_min_steer_deg"],
                       "pass": abs(m["front_steer_deg"]) >= IR.TOL["sport_min_steer_deg"], "gating": True})
    else:
        checks.append(_cmp("signature-straight", m["front_steer_deg"], 0.0, 0.1))
    rec = {"layout": lid, "placement": placement, "vehicle_profile": profile, "canvas": cv,
           "design_targets": {k: v for k, v in t.items() if v["class"] != PROPOSED},
           "proposed_virtual_design": {"proposed_targets": {k: v for k, v in t.items() if v["class"] == PROPOSED},
                                       "building": _round_tree(b), "lighting": light, "surface": surf,
                                                            "camera_solution": _round_tree(cam), "front_steer_deg": steer,
                                                            "front_wheels": _round_tree(wheels),
                                                            "class": "proposed-virtual-design",
                                                            "standing": "architectural dimensions are a proposed virtual design, never a measured dealership"},
           "scale_vehicle": sv, "derived_virtual_geometry": _round_tree(m), "reprojection_checks": _round_tree(checks),
           **({"superseded_illustrated_values": superseded_values(lid)} if lid.startswith("CR") else {}),
           "reprojection_pass": all(c["pass"] for c in checks if c.get("gating")),
           "scene_sha256": hashlib.sha256(V.canonical(inputs).encode()).hexdigest()}
    rec["record_sha256"] = hashlib.sha256(V.canonical(_round_tree(rec)).encode()).hexdigest()
    return _round_tree(rec)


VARIANTS = {"MP-G01": [("primary", "signature-straight"), ("right", "signature-straight")],
            "MP-G02": [("primary", "signature-straight"), ("right", "signature-straight")],
            "RI-G01": [("primary", "signature-straight"), ("primary", "sport-turned")],
            "RI-G02": [("primary", "signature-straight"), ("primary", "sport-turned")],
            "CR-G01": [("primary", "signature-straight")], "CR-G02": [("primary", "signature-straight")]}


def all_targets(r):
    """Design targets and engineering proposals together, for checks that must see every value the scene used."""
    return {**r["design_targets"], **(r["proposed_virtual_design"].get("proposed_targets") or {})}


def isolation_findings(records):
    """MarketPASS keeps one camera; Customer Room never inherits it; Inventory carries no Hyundai, MarketPASS or Customer Room camera."""
    f = []
    cams = {(r["layout"], r["placement"], r["vehicle_profile"]): r["proposed_virtual_design"]["camera_solution"] for r in records}
    for pl in ("primary", "right"):
        if cams.get(("MP-G01", pl, "signature-straight")) != cams.get(("MP-G02", pl, "signature-straight")):
            f.append(f"marketpass-camera-differs-between-dusk-and-daylight:{pl}")
    mp = {"camera_height_m": IR.MP_OWNER["camera_height_m"], "focal_mm": IR.MP_OWNER["focal_mm"], "vehicle_yaw_deg": IR.MP_OWNER["vehicle_yaw_deg"],
          "pitch_deg": IR.MP_OWNER["pitch_deg"]}
    crt = {}
    for lid in ("CR-G01", "CR-G02"):
        t = all_targets(next(r for r in records if r["layout"] == lid))
        crt[lid] = {k: _val(t, k) for k in DT.CAMERA_KEYS}
    f += ["customer-room:" + p for p in DT.problems(crt, mp)]
    hy = F.hyundai_pilot_values()
    tiles = {"camera_height_m": {0.65, 1.25}, "vehicle_yaw_deg": {30.0, 38.0}, "lens_equivalent_mm": {70.0}, "front_wheel_steer_deg": {12.0, 15.0, 22.0},
             "facade_perspective_deg": {16.0, 38.0}}
    for r in records:
        if not r["layout"].startswith("RI"):
            continue
        t, c = all_targets(r), r["proposed_virtual_design"]["camera_solution"]
        vals = {"camera_height_m": _val(t, "camera_height_m"), "vehicle_yaw_deg": _val(t, "vehicle_yaw_deg"), "lens_equivalent_mm": _val(t, "focal_mm"),
                "front_wheel_steer_deg": r["proposed_virtual_design"]["front_steer_deg"] or None, "camera_distance_m": c["distance_m"],
                "facade_perspective_deg": _val(t, "facade_yaw_deg") or None, "horizon_y_norm": r["derived_virtual_geometry"]["horizon_y_norm"],
                "vehicle_width_norm": r["derived_virtual_geometry"]["frame_width_pct"] / 100}
        for k, v in vals.items():
            if v is None:
                continue
            if any(abs(v - x) <= 0.5 * (1 if "deg" in k or "mm" in k else 0.02) for x in hy.get(k, set()) | tiles.get(k, set())):
                f.append(f"{r['layout']}:{r['vehicle_profile']}:{k}-equals-a-hyundai-value")
        if any(abs(_val(t, a) - mp[b]) < 1e-9 for a, b in (("camera_height_m", "camera_height_m"), ("focal_mm", "focal_mm"), ("vehicle_yaw_deg", "vehicle_yaw_deg"))):
            f.append(f"{r['layout']}:inventory-shares-a-marketpass-camera-value")
        for lid, ct in crt.items():
            if all(abs(_val(t, k) - ct[k]) <= DT.INHERIT_TOLERANCE[k] for k in DT.CAMERA_KEYS):
                f.append(f"{r['layout']}:inventory-equals-{lid}-camera")
    return sorted(set(f))


def canvas_compatibility(lid):
    """Whether this layout's targets fit each pinned canvas of its destination (whole vehicle in frame, horizon target met)."""
    pinned = json.loads((HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())["profiles"]
    fam = {"MP": "marketpass-signature", "RI": "inventory-oem-signature", "CR": "customer-room-signature"}[lid[:2]]
    t = design(lid)
    pts = vehicle_points_posed(scale_vehicle()["dimensions"])
    rows = []
    for p in pinned:
        if p.get("family") != fam:
            continue
        w, h = p["width"], p["height"]
        try:
            cam = solve_camera(t, pts, w, h)
            bu = V.posed_project(cam, body(pts), w, h)
            margin = min(bu[:, 0].min() / w, 1 - bu[:, 0].max() / w, bu[:, 1].min() / h, 1 - bu[:, 1].max() / h)
            rows.append({"profile": p["id"], "canvas": [w, h], "min_margin_norm": round(float(margin), 4), "fits": bool(margin >= IR.TOL["frame_margin_norm"])})
        except ValueError as e:
            rows.append({"profile": p["id"], "canvas": [w, h], "fits": False, "error": str(e)})
    return rows


def build():
    records = [scene(lid, pl, pr) for lid, vs in VARIANTS.items() for pl, pr in vs]
    oem = oem_evidence()
    iso = isolation_findings(records)
    layouts = {}
    for lid in VARIANTS:
        mine = [r for r in records if r["layout"] == lid]
        layouts[lid] = {"records": mine, "canvas_compatibility": canvas_compatibility(lid),
                        **({"native_profiles": native_profile_framing(lid, mine[0])} if lid.startswith("CR") else {}),
                        "reprojection_pass": all(r["reprojection_pass"] for r in mine),
                        "calibration_render_eligible": calibration_render_eligible(lid, mine, isolation=iso)}
    body = {"schema": SCHEMA, "classes": {"design_targets": [c for c in CLASS_ORDER if c != PROPOSED], "proposed_virtual_design": PROPOSED,
                                          "derived_virtual_geometry": "derived-virtual-geometry",
                                          "physical_oem_evidence": "physical-oem-evidence"},
            "physical_oem_evidence": oem, "layouts": layouts, "isolation_findings": iso,
            "tolerances": IR.TOL, "never_satisfies": NEVER_SATISFIES, "output_class": "calibration-only",
            "standing": "virtual calibration scenes only; nothing generated, measured physically, certified, approved, registered or authorized"}
    body["evidence_sha256"] = hashlib.sha256(V.canonical(body).encode()).hexdigest()
    return body


def _registered(i, accounts):
    return ID.is_account_id(i) and i in accounts


def calibration_render_eligible(lid, records, review=None, authorization=None, accounts=None, roles=None, isolation=None, oem_dir=None, canvas_profile=None):
    """Gate for a PRIVATE calibration candidate render of one layout's virtual scene. Never a production state.

    Requires, each on its own evidence: the deterministic scene recomputes to its digests; every gating reprojection check
    passes; the native canvas is pinned; every target is an owner target or an authenticated-reference value (an engineering
    proposal needs an owner decision); OEM dimensions come from the pinned intake that this gate loads and checks itself, and
    the scene was built with them; the virtual geometry was reproduced by a registered active reviewer who is neither the
    generator (the scene author) nor the owner; and the registry owner authorized this layout's scene digests for a private
    calibration candidate. Identities come from the registry roles, never from the caller's records. canvas_profile names a
    pinned native profile the records were computed on (the layout's specification canvas when absent); its size is read
    from the pinned matrix, never from the caller."""
    override = pinned_canvas(canvas_profile) if canvas_profile else None
    allowed = allowed_calibration_profiles(lid)
    accounts = frozenset(ID.load_accounts() if accounts is None else accounts)
    roles = ID.load_roles() if roles is None else roles
    author, owner = roles.get("generator_id"), roles.get("owner_approval_id")
    reqs = []

    def req(rid, ok, detail=None):
        reqs.append({"id": rid, "met": bool(ok), **({"detail": detail} if detail and not ok else {})})
    records = list(records or [])
    want = sorted(VARIANTS.get(lid, []))
    have = sorted((r.get("placement"), r.get("vehicle_profile")) for r in records)
    req("V0-complete-record-set-for-this-layout", want and have == want and all(r.get("layout") == lid for r in records),
        "records must be exactly this layout's variants " + ",".join(f"{a}/{b}" for a, b in want))
    fresh_ok = True
    for r in records:
        try:
            fresh = scene(r["layout"], r["placement"], r["vehicle_profile"], canvas_override=override, oem_dir=oem_dir,
                          ground_decision=((r["proposed_virtual_design"].get("surface") or {}).get("ground_decision") or {}).get("comment_id"))
        except Exception:
            fresh = None
        fresh_ok = fresh_ok and fresh is not None and fresh == r
    grounds = {json.dumps(((r.get("proposed_virtual_design") or {}).get("surface") or {}).get("ground_decision"), sort_keys=True) for r in records}
    req("V1-deterministic-scene-recomputes-to-its-digests", records and fresh_ok and len(grounds) == 1,
        "a record differs from a fresh derivation" if not fresh_ok else "the layout's records mix ground decisions")
    bad = sorted({c["id"] for r in records for c in r["reprojection_checks"] if c.get("gating") and not c["pass"]})
    req("V2-reprojection-checks-pass", records and not bad, "failing: " + ",".join(bad))
    req("V3-native-canvas-pinned", records and all(r["canvas"]["pinned"] for r in records)
        and (canvas_profile is None or canvas_profile in allowed) and all(r["canvas"].get("profile") in allowed for r in records),
        ("canvas profile " + str(canvas_profile or records[0]["canvas"].get("profile")) + " is not this layout's specification canvas or the owner's "
         "selected calibration canvas (" + ", ".join(sorted(allowed)) + "), or is not in the pinned native matrix") if records else None)
    owner_dec = (authorization or {}).get("design_decision_sha256")
    weak = sorted({k for r in records for k in (r["proposed_virtual_design"].get("proposed_targets") or {})})
    req("V4-design-targets-from-owner-or-authenticated-reference", records and (not weak or (owner_dec and owner_dec == design_digest(lid))),
        "engineering proposals need an owner decision: " + ",".join(weak))
    dims, why = load_oem_dimension_intake(oem_dir, accounts, roles)
    built = dims is not None and all(all(abs(r["scale_vehicle"]["dimensions"][k] - dims[k]) <= 1e-6 for k in OEM_DIMENSIONS) for r in records)
    req("V5-oem-dimensions-from-pinned-evidence", dims is not None and built,
        "; ".join(why) if why else "the scene was not built with the pinned OEM dimensions")
    digests = sorted(r["record_sha256"] for r in records)
    rv = review or {}
    rid = rv.get("reviewer_id")
    req("V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author",
        rv.get("outcome") == "reproduced" and sorted(rv.get("record_sha256") or []) == digests and _registered(rid, accounts)
        and _registered(author, accounts) and _registered(owner, accounts) and rid not in (author, owner),
        "no reproduction record by a registered active reviewer distinct from the registry generator (scene author) and owner")
    au = authorization or {}
    req("V7-owner-authorization-for-a-private-calibration-candidate",
        au.get("authorized") is True and au.get("scope") == "private-calibration-candidate" and au.get("layout") == lid
        and sorted(au.get("record_sha256") or []) == digests and _registered(owner, accounts) and au.get("owner_id") == owner
        and owner not in (author, rid),
        "no authorization by the registry owner for this layout's scene digests")
    if isolation is not None:
        req("V8-destination-isolation", not [x for x in isolation if lid in x or (lid.startswith("CR") and x.startswith("customer-room"))],
            ",".join(isolation))
    ok = all(r["met"] for r in reqs)
    return {"layout": lid, "calibration_render_eligible": ok, "requirements": reqs, "unmet": [r["id"] for r in reqs if not r["met"]],
            "output_class": "calibration-only", "never_satisfies": NEVER_SATISFIES,
            "standing": "a private calibration candidate render only; it never counts toward generation eligibility, approval, delivery or coverage"}


def allowed_calibration_profiles(lid):
    """The canvases a layout may be calibrated on: its specification canvas, and the owner's selected calibration canvas when
    the scoped selection record names this layout. Every other pinned profile is refused."""
    import calibration_canvas_authority as CA
    out = {canvas(lid)["profile"]} if lid in VARIANTS else set()
    sel = CA.OWNER_CANVAS_SELECTIONS.get(lid)
    if sel is not None and CA.selection_valid(sel, lid):
        out.add(sel["profile"])
    return frozenset(out)


def design_digest(lid):
    return hashlib.sha256(V.canonical(_round_tree(design(lid))).encode()).hexdigest()


def main():
    b = build()
    OUT.write_text(json.dumps(b, indent=1, sort_keys=True) + "\n")
    print(json.dumps({lid: {"reprojection_pass": L["reprojection_pass"], "calibration_render_eligible": L["calibration_render_eligible"]["calibration_render_eligible"],
                            "unmet": L["calibration_render_eligible"]["unmet"]} for lid, L in b["layouts"].items()}, indent=1))
    print(json.dumps({"isolation_findings": b["isolation_findings"], "evidence_sha256": b["evidence_sha256"]}))


if __name__ == "__main__":
    main()

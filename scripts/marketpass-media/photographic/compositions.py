"""The ten approved compositions as non-production virtual scenes.

For each composition ID (MP-01..04, CR-01..02, RI-01..04) this builds, from
the image-space measurements of Ken's references:

  - the camera (vehicle yaw, height candidate, 70 mm equivalent, pitch 0,
    roll 0) with distance and lens shift reproducing the reference framing;
  - the building massing fitted so that, seen from that camera, its roofline,
    facade ends and vanishing direction land where the reference draws them
    (camera-to-building relationship), plus its entrance and signage panel;
  - wheel geometry (straight, or both front wheels steered with Ackermann
    geometry for the Sport candidates; rear wheels aligned);
  - a full-resolution annotated proof with plan and elevation insets, and a
    machine-readable specification separating the six evidence classes.

Every value is an estimate or a proposed design specification. Nothing is
verified, approved, registered or generated, and green is never drawn.
"""
import hashlib
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
import geometry as G  # noqa: E402
from virtual_calibration_scene import vehicle_points  # noqa: E402

CYAN, YELLOW, RED, WHITE = (0, 220, 255), (255, 214, 0), (235, 40, 40), (255, 255, 255)
STEERING_CANDIDATES = (12, 15, 20, 22)
SHOWN_STEERING = 15
HEIGHT_SHOWN = 1.10

# Inventory Signature/Sport camera: common fit over Ken's frontal and
# off-angle Inventory references (inventory_readiness.py), 70 mm pairing.
INV_YAW, INV_HEIGHT = 25.5, 1.24
# One standardized MarketPASS camera for dusk and daylight, read from the scene contract (owner target 2026-12-17 22:13).
MP_TARGETS = json.loads((HERE.parent / "marketpass-virtual-scene-contract-v1.json").read_text())["cameras"]["marketpass-signature"]["design_targets"]
MP_YAW, MP_HEIGHT = float(MP_TARGETS["yaw_deg_from_head_on"]), float(MP_TARGETS["camera_height_m"])
COMPOSITIONS = [
    {"id": "MP-01", "destination": "marketpass", "camera_profile": "mp-locked-straight", "reference": "mp-daylight", "building_reference": "mp-daylight", "lighting": "dusk", "placement": "centered", "steering": 0, "profile": "mp-ref02-desktop", "size": (1920, 1080), "azimuth": MP_YAW, "height": MP_HEIGHT},
    {"id": "MP-02", "destination": "marketpass", "camera_profile": "mp-locked-straight", "reference": "mp-daylight", "building_reference": "mp-daylight", "lighting": "dusk", "placement": "right", "steering": 0, "profile": "mp-ref02-desktop", "size": (1920, 1080), "azimuth": MP_YAW, "height": MP_HEIGHT},
    {"id": "MP-03", "destination": "marketpass", "camera_profile": "mp-locked-straight", "reference": "mp-daylight", "building_reference": "mp-daylight", "lighting": "daylight", "placement": "centered", "steering": 0, "profile": "mp-ref02-desktop", "size": (1920, 1080), "azimuth": MP_YAW, "height": MP_HEIGHT},
    {"id": "MP-04", "destination": "marketpass", "camera_profile": "mp-locked-straight", "reference": "mp-daylight", "building_reference": "mp-daylight", "lighting": "daylight", "placement": "right", "steering": 0, "profile": "mp-ref02-desktop", "size": (1920, 1080), "azimuth": MP_YAW, "height": MP_HEIGHT},
    {"id": "CR-01", "destination": "customer-room", "camera_profile": "cr-independent (held)", "reference": "m-orig-cr-qx60-white-dealership", "building_reference": "m-orig-cr-qx60-white-dealership", "lighting": "dusk", "placement": "reference-right", "steering": 0, "profile": "cr-original-3x1", "size": (2172, 724), "azimuth": 28.3, "height": 0.73, "held": True},
    {"id": "CR-02", "destination": "customer-room", "camera_profile": "cr-independent (held)", "reference": "m-orig-cr-qx60-white-dealership", "building_reference": "m-orig-cr-qx60-white-dealership", "lighting": "daylight", "placement": "reference-right", "steering": 0, "profile": "cr-original-3x1", "size": (2172, 724), "azimuth": 28.3, "height": 0.73, "held": True},
    {"id": "RI-01", "destination": "inventory", "camera_profile": "ri-signature-straight", "reference": "ri-frontal", "building_reference": "ri-frontal", "lighting": "neutral-daylight", "placement": "centered", "steering": 0, "profile": "inventory-oem-signature-3x2", "size": (1920, 1280), "azimuth": INV_YAW, "height": INV_HEIGHT},
    {"id": "RI-02", "destination": "inventory", "camera_profile": "ri-sport-turned", "reference": "ri-frontal", "building_reference": "ri-frontal", "lighting": "neutral-daylight", "placement": "centered", "steering": SHOWN_STEERING, "profile": "inventory-oem-signature-3x2", "size": (1920, 1280), "azimuth": INV_YAW, "height": INV_HEIGHT},
    {"id": "RI-03", "destination": "inventory", "camera_profile": "ri-signature-straight", "reference": "ri-offangle", "building_reference": "ri-offangle", "lighting": "neutral-daylight", "placement": "centered", "steering": 0, "profile": "inventory-oem-signature-3x2", "size": (1920, 1280), "azimuth": INV_YAW, "height": INV_HEIGHT},
    {"id": "RI-04", "destination": "inventory", "camera_profile": "ri-sport-turned", "reference": "ri-offangle", "building_reference": "ri-offangle", "lighting": "neutral-daylight", "placement": "centered", "steering": SHOWN_STEERING, "profile": "inventory-oem-signature-3x2", "size": (1920, 1280), "azimuth": INV_YAW, "height": INV_HEIGHT},
]
_ANCHORS = json.loads((HERE.parent / "marketpass-virtual-scene-contract-v1.json").read_text())["native_profiles"]
RIGHT_ANCHOR_X = float(_ANCHORS["mp-ref02-desktop"]["anchors"]["right"]["vehicle_x"])

VALIDATION = {}
UI_SAFE = {"marketpass": {"left_info": [0.0, 0.0, 0.34, 1.0], "header": [0.0, 0.0, 1.0, 0.10], "controls": [0.0, 0.90, 1.0, 1.0]},
           "customer-room": {"left_info": [0.0, 0.0, 0.34, 1.0], "right_actions": [0.76, 0.0, 1.0, 1.0], "header": [0.0, 0.0, 1.0, 0.12], "controls": [0.0, 0.88, 1.0, 1.0]},
           "inventory": {"card_badges": [0.0, 0.0, 1.0, 0.08]}}


Q = 64


def _q(v):
    """Coordinates rounded to 1/64 px. Linear algebra results differ in the last bits between BLAS kernels; rounding before
    rasterization keeps the proof bytes identical across machines."""
    if isinstance(v, (list, tuple)):
        return type(v)(_q(x) for x in v)
    if isinstance(v, np.ndarray):
        return _q(v.tolist())
    if isinstance(v, (float, np.floating)):
        return round(float(v) * Q) / Q
    return v


_SIGNED_ZERO = re.compile(r"(?<![0-9A-Za-z.])[+-](?=0(?:\.0+)?(?![0-9.]))")


def _plain(v):
    """Signed zeros dropped from JSON values and printed text: a value of -1e-12 on one machine and +1e-12 on another
    must not print differently."""
    if isinstance(v, dict):
        return {k: _plain(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_plain(x) for x in v]
    if isinstance(v, float):
        return v + 0.0
    return v


def _plain_text(t):
    return _SIGNED_ZERO.sub("", t)


class _Draw:
    """ImageDraw whose shape and text positions are rounded by _q."""

    def __init__(self, im, mode=None):
        self._d = ImageDraw.Draw(im, mode) if mode else ImageDraw.Draw(im)

    def __getattr__(self, name):
        f = getattr(self._d, name)
        if not callable(f):
            return f

        def call(*a, **k):
            if a:
                a = (_q(a[0]),) + a[1:]
            if "xy" in k:
                k["xy"] = _q(k["xy"])
            if name in ("text", "textbbox", "textlength", "multiline_text") and len(a) > 1 and isinstance(a[1], str):
                a = (a[0], _plain_text(a[1])) + a[2:]
            return f(*a, **k)
        return call


def proof_digest(path):
    """SHA-256 of the decoded image: mode, size and raw pixel bytes. The PNG encoder (zlib-ng in the Pillow wheel) selects
    CPU-specific code paths whose compressed bytes differ between machines for identical pixels, so a file digest of a
    proof is not reproducible across machines; the pixels are."""
    with Image.open(path) as im:
        im.load()
        head = f"{im.mode}:{im.size[0]}x{im.size[1]}:".encode()
        return hashlib.sha256(head + im.tobytes()).hexdigest()


def font(size):
    # Pillow's embedded font only: proof bytes must not depend on the fonts installed on the machine that renders them.
    f = ImageFont.load_default(size)
    if not isinstance(f, ImageFont.FreeTypeFont):
        raise RuntimeError("Pillow without FreeType cannot render the pinned proofs")
    return f


def measurement(refs, mid):
    return next(m for m in refs["measurements"] + refs.get("original_measurements", []) if m["id"] == mid)


def fit_for(comp, m, veh):
    """Composition camera fitted to its reference. MarketPASS uses the owner's
    provisional yaw and height; Customer Room and Inventory are fitted on their
    own references with yaw and height free (independent calibration)."""
    if comp.get("horizon_row") is not None:
        m = dict(m, horizon_y=comp["horizon_row"])
    if comp.get("free"):
        return G.fit_camera(m, veh, 1.0, azimuth=25.0, free_azimuth=True, free_height=True)
    return G.fit_camera(m, veh, comp["height"], azimuth=comp["azimuth"])


SKY_MIN, SKY_MARGIN, BOTTOM_LIMIT = 0.18, 0.005, {"marketpass": 0.90, "customer-room": 0.88, "inventory": 0.97}


def roof_top_in_canvas(cam, roof_pts, W, H):
    """Highest image row of the roofline segment inside the canvas width."""
    (x0, y0), (x1, y1) = sorted(map(tuple, G.project(cam, roof_pts, W, H)))
    if x1 == x0:
        return min(y0, y1)
    t = lambda x: y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    xs = [x for x in (max(0.0, x0), min(float(W), x1)) if x0 <= x <= x1] or [x0]
    return min(t(x) for x in xs)


def frame_for_sky(comp, cam, veh_bottom_px, roof_top_px, W, H):
    """Vertical framing only: lens shift moves the window over an unchanged
    scene, so vehicle and building keep their geometry and perspective. Returns
    the shift change and whether both limits can hold together."""
    need = (SKY_MIN + SKY_MARGIN) * H - roof_top_px  # aim 0.005H above the threshold so a pass is not a floating-point tie
    room = BOTTOM_LIMIT[comp["destination"]] * H - veh_bottom_px
    if need <= 0:
        return 0.0, True, "sky already sufficient"
    if need <= room:
        return need / H, True, f"window moved {need / H:.3f}H for sky; vehicle stays above the {BOTTOM_LIMIT[comp['destination']]:.2f}H controls limit"
    return max(0.0, room) / H, False, f"needs {need / H:.3f}H more sky but only {max(0.0, room) / H:.3f}H before the vehicle reaches the controls limit; geometry not altered - blocked for review"


def ackermann(steer_deg, wheelbase, track):
    """Outer (driver-side) and inner (passenger-side) road-wheel angles for a
    right turn whose outer wheel is steer_deg."""
    if steer_deg == 0:
        return 0.0, 0.0
    t = math.tan(math.radians(steer_deg))
    inner = math.degrees(math.atan(wheelbase / (wheelbase / t - track)))
    return float(steer_deg), float(inner)


def wheel_angles(steer_deg, veh):
    """Road-wheel angle of every wheel for a Sport candidate (the single place
    the renderer and the validation read them from)."""
    o, i = ackermann(steer_deg, veh["wheelbase_m"], veh["track_m"])
    return {"front_driver": o, "front_passenger": i, "rear_driver": 0.0, "rear_passenger": 0.0}


def wheel_ellipse(cam, centre, radius, steer_deg, w, h, n=48):
    """Projected tyre outline: a circle in the wheel plane. A right turn
    rotates the wheel heading toward -Y (clockwise seen from above)."""
    a = math.radians(-steer_deg)
    heading = np.array([math.cos(a), math.sin(a), 0.0])
    up = np.array([0.0, 0.0, 1.0])
    pts = [np.asarray(centre) + radius * (math.cos(t) * heading + math.sin(t) * up) for t in np.linspace(0, 2 * math.pi, n)]
    return G.project(cam, pts, w, h)


def facade_extent(points):
    return [k for k in points]


def scene_for(comp, refs):
    """Camera and building for one composition, on the reference canvas first
    (to reproduce the reference) and then on the native canvas."""
    m = measurement(refs, comp["reference"])
    mb = measurement(refs, comp["building_reference"])
    veh = refs["vehicles"][m["vehicle"]]
    fit = fit_for(comp, m, veh)
    # The fitted camera differs in its last bits between BLAS kernels; the scene uses it at the precision the spec records.
    cam = {k: (round(float(v), 5) if isinstance(v, (float, np.floating)) else v) for k, v in fit["camera"].items()}
    W, H = comp["size"]
    body = [p for n, p in vehicle_points(veh).items() if n.startswith("box_") or n.endswith("_contact")]
    architecture = None
    if comp["destination"] == "marketpass":
        # Physically constrained building (mp_architecture), solved in the
        # reference framing so its relation to the vehicle is the reference's.
        import mp_architecture as A
        architecture = A.reconstruct(dict(cam), veh, W, H, refs)
        row = architecture["baseline"]
        building = {k: np.array(v) for k, v in row["points_vehicle_frame"].items()}
        nb, fb = building["near_base"], building["far_base"]
        b = {"kind": "receding", "rms_px": 0.0, "facade_yaw_deg_to_image_plane": row["facade_yaw_to_image_plane_deg"],
             "facade_yaw_deg_vehicle_frame": row["facade_direction_vehicle_frame_deg"], "projected_roofline_deg": row["projected_roofline_deg"],
             "building_height_m": row["showroom_height_m"], "vanishing_point_px": None, "vanishing_point_sigma_x_px": None,
             "points_vehicle_frame": row["points_vehicle_frame"], "constrained": True}
    else:
        mb = measurement(refs, comp["building_reference"])
        fitb_cam = fit_for(comp, mb, refs["vehicles"][mb["vehicle"]])
        b = G.fit_building(mb, fitb_cam["camera"])
        cb = fitb_cam["camera"]
        _, Rb, cb_pos = G.camera_matrices(cb, *G.canvas_of(mb)[:2])
        rel = {k: (np.array(v) - cb_pos) for k, v in b["points_vehicle_frame"].items()}
    # Placement anchors (lens shift only; pose unchanged): "centered" puts the
    # vehicle bounding-box centre at x = 0.5 of the native canvas, "right" at
    # x = RIGHT_ANCHOR_X; "reference-right" keeps the original's placement.
    if comp["placement"] in ("centered", "right"):
        target = 0.5 if comp["placement"] == "centered" else RIGHT_ANCHOR_X
        uv = G.project(dict(cam, shift_x=0.0), body, W, H)
        cam["shift_x"] = round(float((target * W - (uv[:, 0].min() + uv[:, 0].max()) / 2) / W), 5)
    _, R, c = G.camera_matrices(cam, W, H)
    if architecture is None:
        yaw_b = math.atan2(Rb[2][1], Rb[2][0]); yaw_c = math.atan2(R[2][1], R[2][0]); d = yaw_c - yaw_b
        rot = np.array([[math.cos(d), -math.sin(d), 0], [math.sin(d), math.cos(d), 0], [0, 0, 1]])
        building = {}
        for k, v in rel.items():
            p = rot @ v + c
            p[2] = v[2] + cb_pos[2]
            building[k] = p
    arch_row = None if architecture is None else architecture["baseline"]
    q = facade_quads(b["kind"], building, arch_row)
    body3 = [p for n, p in vehicle_points(veh).items() if n.startswith("box_") or n.endswith("_contact")]
    vb = float(G.project(cam, body3, W, H)[:, 1].max())
    top = roof_top_in_canvas(cam, [q["facade"][3], q["facade"][2]], W, H)
    ds, ok, note = frame_for_sky(comp, cam, vb, top, W, H)
    cam["shift_y"] = round(float(cam["shift_y"] + ds), 5)
    framing = {"vertical_shift_change": round(ds, 4), "sky_and_controls_compatible": ok, "note": note}
    return {"architecture": architecture, "arch_row": arch_row, "framing": framing, "measurement": m, "vehicle": veh, "camera": cam, "camera_fit": fit, "building_fit": b, "building": building, "size": (W, H)}


def facade_quads(kind, B, arch=None):
    """Facade, side wall, entrance and signage quads in the vehicle frame."""
    def lerp(a, b, t):
        return a + (b - a) * t
    if kind == "receding":
        nb, nr, fb, fr = B["near_base"], B["near_roof"], B["far_base"], B["far_roof"]
        H = nr[2]
        def pt(t, z):
            p = lerp(nb, fb, t); return np.array([p[0], p[1], z])
        facade = [nb, fb, fr, nr]
        if arch:
            L = float(np.linalg.norm(fb[:2] - nb[:2]))
            e0, e1 = arch["entrance_from_near_corner_m"]; s0, s1 = arch["signage_panel_from_near_corner_m"]
            eh, sh, band = arch["entrance_height_m"], arch["signage_panel_height_m"], arch["roof_fascia_band_m"]
            top = H - band * 0.35
            return {"facade": facade, "entrance": [pt(e0 / L, 0), pt(e1 / L, 0), pt(e1 / L, eh), pt(e0 / L, eh)],
                    "signage": [pt(s0 / L, top - sh), pt(s1 / L, top - sh), pt(s1 / L, top), pt(s0 / L, top)], "anchor": pt(0.5, 0.5 * H)}
        entrance = [pt(0.06, 0), pt(0.17, 0), pt(0.17, min(3.4, 0.5 * H)), pt(0.06, min(3.4, 0.5 * H))]
        signage = [pt(0.10, 0.62 * H), pt(0.42, 0.62 * H), pt(0.42, 0.92 * H), pt(0.10, 0.92 * H)]
        return {"facade": facade, "entrance": entrance, "signage": signage, "anchor": pt(0.5, 0.5 * H)}
    if kind == "frontal":
        lb, rb, lr, rr = B["left_base"], B["right_base"], B["left_roof"], B["right_roof"]
        H = lr[2]
        def pt(t, z):
            p = lerp(lb, rb, t); return np.array([p[0], p[1], z])
        return {"facade": [lb, rb, rr, lr], "entrance": [pt(0.44, 0), pt(0.56, 0), pt(0.56, min(3.4, 0.5 * H)), pt(0.44, min(3.4, 0.5 * H))],
                "signage": [pt(0.30, 0.66 * H), pt(0.70, 0.66 * H), pt(0.70, 0.92 * H), pt(0.30, 0.92 * H)], "anchor": pt(0.5, 0.5 * H)}
    cb, cr, mb, mr, sb, sr = B["corner_base"], B["corner_roof"], B["main_far_base"], B["main_far_roof"], B["side_far_base"], B["side_far_roof"]
    H = cr[2]
    def pt(t, z):
        p = lerp(cb, mb, t); return np.array([p[0], p[1], z])
    return {"facade": [cb, mb, mr, cr], "side": [sb, cb, cr, sr], "entrance": [pt(0.36, 0), pt(0.50, 0), pt(0.50, min(3.4, 0.5 * H)), pt(0.36, min(3.4, 0.5 * H))],
            "signage": [pt(0.22, 0.66 * H), pt(0.78, 0.66 * H), pt(0.78, 0.92 * H), pt(0.22, 0.92 * H)], "anchor": pt(0.5, 0.5 * H)}


def render_proof(comp, sc, out):
    W, H = sc["size"]; cam = sc["camera"]; veh = sc["vehicle"]; b = sc["building_fit"]
    dusk = comp["lighting"] == "dusk"
    img = Image.new("RGB", (W, H), (26, 30, 52) if dusk else (176, 204, 232))
    d = _Draw(img, "RGBA")
    P = lambda pts: [tuple(map(float, p)) for p in G.project(cam, pts, W, H)]
    K, R, cpos = G.camera_matrices(cam, W, H)
    hy = float(K[1, 2])
    d.rectangle([0, hy, W, H], fill=(46, 46, 52) if dusk else (150, 150, 146))
    for i in range(-40, 41, 2):
        for a, bb in (((i, -40, 0), (i, 40, 0)), ((-40, i, 0), (40, i, 0))):
            try:
                d.line(P([a, bb]), fill=(110, 130, 170, 90), width=1)
            except ValueError:
                pass
    q = facade_quads(b["kind"], sc["building"], sc.get("arch_row"))
    for name in ("side", "facade"):
        if name in q:
            try:
                d.polygon(P(q[name]), fill=(58, 58, 64, 255) if dusk else (205, 205, 200, 255), outline=YELLOW)
            except ValueError:
                pass
    try:
        d.polygon(P(q["entrance"]), fill=(255, 210, 140, 150) if dusk else (120, 150, 170, 200), outline=YELLOW)
        d.polygon(P(q["signage"]), fill=(240, 240, 240, 200), outline=YELLOW)
    except ValueError:
        pass
    pts = vehicle_points(veh)
    steer_o, steer_i = ackermann(comp["steering"], veh["wheelbase_m"], veh["track_m"])
    if not dusk:
        s = np.array([math.cos(math.radians(70)) * 0.57, math.sin(math.radians(70)) * 0.57, 0.82])
        foot = [np.array(p) - s * (p[2] / s[2]) for n, p in pts.items() if n.startswith("box_")]
        uvs = G.project(cam, foot, W, H)
        hullp = _hull([tuple(p) for p in _q(uvs)])
        d.polygon([tuple(p) for p in hullp], fill=(0, 0, 0, 80))
    for n, p in pts.items():
        if n.endswith("_contact"):
            (x, y), = G.project(cam, [p], W, H)
            d.ellipse([x - 34, y - 7, x + 34, y + 7], fill=(0, 0, 0, 120))
    edges = []
    for zs in ("low", "belt", "roof"):
        for xs in ("front", "rear"):
            edges.append((f"box_{xs}_driver_{zs}", f"box_{xs}_passenger_{zs}"))
        for side in ("driver", "passenger"):
            edges.append((f"box_front_{side}_{zs}", f"box_rear_{side}_{zs}"))
    for xs in ("front", "rear"):
        for side in ("driver", "passenger"):
            edges += [(f"box_{xs}_{side}_low", f"box_{xs}_{side}_belt"), (f"box_{xs}_{side}_belt", f"box_{xs}_{side}_roof")]
    for a, bb in edges:
        d.line(P([pts[a], pts[bb]]), fill=(255, 255, 255, 150), width=2)
    angles = wheel_angles(comp["steering"], veh)
    for n in ("front_driver", "front_passenger", "rear_driver", "rear_passenger"):
        st = angles[n]
        poly = wheel_ellipse(cam, pts[n + "_wheel_centre"], veh["tyre_radius_m"], st, W, H)
        d.line([tuple(p) for p in poly] + [tuple(poly[0])], fill=(20, 20, 20, 255), width=6)
        (x, y), = G.project(cam, [pts[n + "_wheel_centre"]], W, H)
        d.line([(x - 12, y), (x + 12, y)], fill=CYAN, width=2); d.line([(x, y - 12), (x, y + 12)], fill=CYAN, width=2)
        (cx_, cy_), = G.project(cam, [pts[n + "_contact"]], W, H)
        d.ellipse([cx_ - 5, cy_ - 5, cx_ + 5, cy_ + 5], fill=CYAN)
    body = np.array(G.project(cam, [p for n, p in pts.items() if n.startswith("box_") or n.endswith("_contact")], W, H))
    x0, y0, x1, y1 = body[:, 0].min(), body[:, 1].min(), body[:, 0].max(), body[:, 1].max()
    d.rectangle([x0, y0, x1, y1], outline=WHITE, width=2)
    vc = ((x0 + x1) / 2, (y0 + y1) / 2)
    d.line([(vc[0] - 28, vc[1]), (vc[0] + 28, vc[1])], fill=CYAN, width=3); d.line([(vc[0], vc[1] - 28), (vc[0], vc[1] + 28)], fill=CYAN, width=3)
    fpoly = np.array(P(q["facade"] + q.get("side", [])))
    bx0, by0, bx1, by1 = fpoly[:, 0].min(), fpoly[:, 1].min(), fpoly[:, 0].max(), fpoly[:, 1].max()
    d.rectangle([max(0, bx0), max(0, by0), min(W - 1, bx1), min(H - 1, by1)], outline=YELLOW, width=1)
    (ax, ay), = G.project(cam, [q["anchor"]], W, H)
    d.line([(ax - 22, ay), (ax + 22, ay)], fill=CYAN, width=3); d.line([(ax, ay - 22), (ax, ay + 22)], fill=CYAN, width=3)
    roof = [q["facade"][3], q["facade"][2]] if b["kind"] != "corner" else [q["facade"][3], q["facade"][2]]
    r0, r1 = P(roof)
    d.line([r0, r1], fill=YELLOW, width=5)
    roof_deg = G.image_line_angle(r0, r1)
    for v in (q["facade"][0], q["facade"][1]):
        a_, b_ = P([v, v + np.array([0, 0, q["facade"][3][2]])])
        d.line([a_, b_], fill=YELLOW, width=2)
    u = np.array(q["facade"][1]) - np.array(q["facade"][0]); u[2] = 0
    vp = G.vanishing_point(cam, u, W, H)
    d.line([(0, hy), (W, hy)], fill=RED, width=3)
    F = font(max(14, W // 110)); Fs = font(max(12, W // 140)); Fb = font(max(18, W // 80))
    if vp is not None:
        vx = float(np.clip(vp[0], 8, W - 8))
        d.ellipse([vx - 10, vp[1] - 10, vx + 10, vp[1] + 10], outline=RED, width=3)
        sig = b.get("vanishing_point_sigma_x_px")
        d.text((vx + 14 if vx < W / 2 else vx - 330, vp[1] + 12), f"VP {'(off-canvas) ' if not 0 <= vp[0] <= W else ''}x={vp[0]:.0f}px ({vp[0] / W:.2f}W)" + (f" ±{sig:.0f}px ref" if sig else ""), fill=RED, font=Fs)
        for e in (q["facade"][3], q["facade"][0]):
            (ex, ey), = G.project(cam, [e], W, H)
            d.line([(ex, ey), (vx, vp[1])], fill=(235, 40, 40, 110), width=1)
    sky = max(0.0, min(roof_top_in_canvas(cam, [q["facade"][3], q["facade"][2]], W, H), hy)) / H
    for name, box in UI_SAFE.get(comp["destination"], {}).items():
        X0, Y0, X1, Y1 = box[0] * W, box[1] * H, box[2] * W, box[3] * H
        for xx in range(int(X0), int(X1), 18):
            d.line([(xx, Y0), (min(xx + 9, X1), Y0)], fill=WHITE, width=1); d.line([(xx, Y1 - 1), (min(xx + 9, X1), Y1 - 1)], fill=WHITE, width=1)
        for yy in range(int(Y0), int(Y1), 18):
            d.line([(X0, yy), (X0, min(yy + 9, Y1))], fill=WHITE, width=1); d.line([(X1 - 1, yy), (X1 - 1, min(yy + 9, Y1))], fill=WHITE, width=1)
        d.text((X0 + 6, Y1 - 22 if Y1 - Y0 > 40 else Y0 + 4), f"UI safe: {name}", fill=WHITE, font=Fs)
    for t in np.arange(0.1, 1.0, 0.1):
        d.line([(t * W, H - 10), (t * W, H)], fill=WHITE, width=2); d.text((t * W + 3, H - 26), f"{t:.1f}", fill=WHITE, font=Fs)
        d.line([(W - 10, t * H), (W, t * H)], fill=WHITE, width=2); d.text((W - 40, t * H + 3), f"{t:.1f}", fill=WHITE, font=Fs)
    checks = {}
    checks["vehicle_inside_canvas"] = bool(x0 >= 0.01 * W and x1 <= 0.99 * W and y0 >= 0 and y1 <= H)
    checks["sky_at_least_18_percent"] = bool(sky >= SKY_MIN)  # predicate: highest roofline row inside the canvas / H >= 0.18, unrounded
    cx = (max(0.0, bx0) + min(float(W), bx1)) / 2
    (rx0, ry0), (rx1, ry1) = sorted(map(tuple, P([q["facade"][3], q["facade"][2]])))
    sky_mid = max(0.0, ry0 + (ry1 - ry0) * (cx - rx0) / (rx1 - rx0) if rx1 != rx0 else ry0) / H
    checks["vehicle_above_controls_limit"] = bool(y1 <= BOTTOM_LIMIT[comp["destination"]] * H + 0.5)
    if comp["placement"] == "right":
        checks["left_info_area_clear"] = bool(x0 >= 0.34 * W)
        checks["building_retained_in_frame"] = bool(bx1 > 0.5 * W and bx0 < W)
    vw, vh_ = (x1 - x0) / W, (y1 - y0) / H
    panel = [f"{comp['id']}  {comp['destination']}  {comp['lighting']}  {comp['placement']}  {comp['profile']} {W}x{H}",
             f"Camera {comp['camera_profile']}: yaw {cam['azimuth_deg']:.1f} deg from head-on, height {cam['camera_height_m']:.2f} m ({'owner design pairing with 70 mm' if not comp.get('free') else 'independent fit on its own reference'}),",
             f"  70 mm FF-equiv, pitch {cam['pitch_deg']:.1f}, roll 0.0, distance {cam['distance_m']:.2f} m to the vehicle origin, lens shift ({cam['shift_x']:.3f}, {cam['shift_y']:.3f})",
             f"Camera origin (vehicle frame) x {cpos[0]:.2f} y {cpos[1]:.2f} z {cpos[2]:.2f} m; reference point = mid-axle ground point",
             f"Steering: outer {steer_o:.1f} deg, inner {steer_i:.1f} deg (Ackermann; rear aligned)" + ("  candidate shown, not selected" if comp["steering"] else ""),
             f"Building: facade yaw to image plane {b['facade_yaw_deg_to_image_plane']:.1f} deg, projected roofline {roof_deg:+.1f} deg, height {sc['building']['near_roof' if 'near_roof' in sc['building'] else ('corner_roof' if 'corner_roof' in sc['building'] else 'left_roof')][2]:.1f} m (fit rms {b['rms_px']:.1f} px on reference)",
             f"Horizon y {hy / H:.3f}H; vehicle width {vw:.3f}W height {vh_:.3f}H; sky above building {sky:.6f}H ({'meets' if sky >= SKY_MIN else 'FAILS'} >= {SKY_MIN})",
             f"Light: {'dusk - sun below horizon, facade glow; contact shadow only' if dusk else 'sun az 70 deg el 55 deg (vehicle frame), cast shadow behind'}; reflection {'0.18 wet-look' if dusk else '0.05 dry'}",
             "ESTIMATES AND PROPOSED SPECIFICATIONS ONLY - nothing verified (green is reserved and unused)" + ("  |  CUSTOMER ROOM HELD" if comp.get("held") else "")]
    pad = 8; lh = int(F.size * 1.35)
    header = Image.new("RGB", (W, pad * 3 + lh * (len(panel) + 1) + 6), (16, 18, 24))
    hd = _Draw(header)
    for i, line in enumerate(panel):
        hd.text((pad, pad + i * lh), line, fill=WHITE if i else CYAN, font=F if i else Fb)
    fails = [k for k, v in checks.items() if not v]
    hd.text((pad, pad * 2 + lh * len(panel) + 6), "FAILED CHECKS: " + (", ".join(fails) if fails else "none") + "   (passing checks are not independently verified)   Scene canvas below is native resolution; this header is outside it.", fill=RED if fails else WHITE, font=F)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    boxes = _insets(_Draw(layer, "RGBA"), comp, sc, W, H, Fs, cpos, q, roof_deg, top=16)
    from PIL import ImageChops
    mask = Image.new("L", (W, H), 0)
    for bx in boxes:
        _Draw(mask).rectangle(bx, fill=255)
    layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))
    img.paste(layer, (0, 0), layer)
    full = Image.new("RGB", (W, H + header.height), (16, 18, 24))
    full.paste(header, (0, 0)); full.paste(img, (0, header.height))
    full.save(out, "PNG")
    return {"vehicle_bbox_norm": [round(x0 / W, 4), round(y0 / H, 4), round(x1 / W, 4), round(y1 / H, 4)], "vehicle_centre_norm": [round(vc[0] / W, 4), round(vc[1] / H, 4)],
            "building_anchor_norm": [round(ax / W, 4), round(ay / H, 4)], "building_bbox_norm": [round(max(0, bx0) / W, 4), round(max(0, by0) / H, 4), round(min(W, bx1) / W, 4), round(min(H, by1) / H, 4)],
            "horizon_norm": round(hy / H, 4), "projected_roofline_deg": round(roof_deg, 2), "vanishing_point_px": None if vp is None else [round(float(vp[0]), 1), round(float(vp[1]), 1)],
            "vehicle_width_norm": round(vw, 4), "vehicle_height_norm": round(vh_, 4), "sky_norm": round(sky, 4), "sky_norm_unrounded": round(float(sky), 9),
            "sky_test": {"predicate": "min(highest roofline row inside the canvas, horizon row) / canvas height >= 0.18", "value": round(float(sky), 9), "threshold": SKY_MIN, "passes": bool(sky >= SKY_MIN),
                         "note": "framing solves the window to 0.185 (threshold + 0.005 margin), so a pass is by construction; the independent quantity is whether the building and vehicle still fit, reported in framing"},
            "sky_above_roofline_at_building_centre_norm": round(sky_mid, 4), "checks": checks,
            "wheel_centres_px": {n: [round(float(v), 1) for v in G.project(cam, [pts[n + "_wheel_centre"]], W, H)[0]] for n in ("front_driver", "front_passenger", "rear_driver", "rear_passenger")},
            "tyre_contacts_px": {n: [round(float(v), 1) for v in G.project(cam, [pts[n + "_contact"]], W, H)[0]] for n in ("front_driver", "front_passenger", "rear_driver", "rear_passenger")},
            "steering_deg": {"outer": round(steer_o, 2), "inner": round(steer_i, 2)}}


def _hull(xy):
    pts = sorted(map(tuple, np.asarray(xy)))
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


def _insets(d, comp, sc, W, H, F, cpos, q, roof_deg, top=0):
    """Top-down plan and side elevation, top-left below the panel (inside the
    left information area or open sky, clear of the vehicle); not to image scale."""
    iw, ih = int(W * 0.24), int(min(H * 0.2, (H * 0.92 - top - 14) / 2))
    ox, oy = 16, int(top)
    for k, title in enumerate(("PLAN (top-down)", "SIDE ELEVATION")):
        y = oy + k * (ih + 14)
        d.rectangle([ox, y, ox + iw, y + ih], fill=(0, 0, 0, 200), outline=WHITE)
        d.text((ox + 6, y + 4), title, fill=WHITE, font=F)
    veh = sc["vehicle"]; cam = sc["camera"]
    pts2 = [np.array(cpos[:2])] + [np.array(p[:2]) for p in q["facade"]] + [np.array([veh["length_m"] / 2, 0]), np.array([-veh["length_m"] / 2, 0])]
    allp = np.array(pts2); mn, mx = allp.min(axis=0) - 2, allp.max(axis=0) + 2
    sc_ = min((iw - 20) / (mx[0] - mn[0]), (ih - 30) / (mx[1] - mn[1]))
    T = lambda p: (ox + 10 + (p[0] - mn[0]) * sc_, oy + ih - 8 - (p[1] - mn[1]) * sc_)
    L, Wd = veh["length_m"], veh["width_m"]
    car = [T((L / 2, Wd / 2)), T((L / 2, -Wd / 2)), T((-L / 2, -Wd / 2)), T((-L / 2, Wd / 2))]
    d.polygon(car, outline=WHITE); d.line([T((0, 0)), T((L / 2 + 0.8, 0))], fill=WHITE, width=2)
    d.line([T(q["facade"][0][:2]), T(q["facade"][1][:2])], fill=YELLOW, width=3)
    if "side" in q:
        d.line([T(q["side"][0][:2]), T(q["side"][1][:2])], fill=YELLOW, width=2)
    d.ellipse([T(cpos[:2])[0] - 5, T(cpos[:2])[1] - 5, T(cpos[:2])[0] + 5, T(cpos[:2])[1] + 5], fill=CYAN)
    d.line([T(cpos[:2]), T((0, 0))], fill=CYAN, width=1)
    d.text((ox + 6, oy + 22), f"yaw {cam['azimuth_deg']:.0f} deg; facade {sc['building_fit']['facade_yaw_deg_to_image_plane']:.0f} deg to image plane", fill=YELLOW, font=F)
    y = oy + ih + 14
    gy = y + ih - 14; x0 = ox + 14; x1 = ox + iw - 14
    d.line([(x0, gy), (x1, gy)], fill=WHITE, width=2)
    hmax = 9.0; s = (ih - 40) / hmax
    d.line([(x0 + 10, gy), (x0 + 10, gy - cam["camera_height_m"] * s)], fill=CYAN, width=3)
    d.line([(x0 + 10, gy - cam["camera_height_m"] * s), (x1, gy - cam["camera_height_m"] * s)], fill=RED, width=1)
    vx = x0 + (x1 - x0) * 0.45
    d.rectangle([vx, gy - veh["height_m"] * s, vx + 60, gy], outline=WHITE)
    bh = q["facade"][3][2]
    d.rectangle([x1 - 40, gy - bh * s, x1 - 8, gy], outline=YELLOW)
    d.text((x0 + 16, y + 22), f"camera {cam['camera_height_m']:.2f} m, d {cam['distance_m']:.1f} m; building {bh:.1f} m; roofline {roof_deg:+.1f} deg", fill=WHITE, font=F)
    return [[ox, oy, ox + iw, oy + ih], [ox, oy + ih + 14, ox + iw, oy + 2 * ih + 14]]


def build(out_dir):
    refs = G.load_refs()
    import original_calibration as OC
    mp = [o for o in OC.OBS if o["family"] == "marketpass" and o.get("building") != "corner-two-facades"]
    cr = [o for o in OC.OBS if o["family"] == "customer-room" and o.get("building") != "corner-two-facades"]
    f_mp = OC.fit_family(mp, refs, 70.0, fixed=(MP_YAW, MP_HEIGHT)); f_cr = OC.fit_family(cr, refs, 70.0, fixed=OC.OWNER_CR[:2])
    VALIDATION["marketpass"] = {"owner_pairing": {"yaw_deg": MP_YAW, "camera_height_m": MP_HEIGHT, "focal_mm": float(MP_TARGETS["lens_equivalent_mm"])}, "rms_px_on_originals": f_mp["rms_px"],
                                "rms_fraction_of_width": f_mp["rms_fraction_of_width"], "per_reference_rms_px": {r["ref"]: r["rms_px"] for r in f_mp["per_reference"]},
                                "reference_exceptions": ["orig-qx65-luxe-radiant-white", "orig-qx80-pure-radiant-white"]}
    VALIDATION["customer-room"] = {"owner_pairing": {"yaw_deg": 28.3, "camera_height_m": 0.73, "focal_mm": 70.0}, "rms_px_on_originals": f_cr["rms_px"],
                                   "rms_fraction_of_width": f_cr["rms_fraction_of_width"], "per_reference_rms_px": {r["ref"]: r["rms_px"] for r in f_cr["per_reference"]},
                                   "reference_exceptions": ["orig-cr-qx65-white-dealership (building)"]}
    VALIDATION["inventory"] = {"note": "no original approved inventory artwork with architecture exists in the pinned repository; calibrated on the annotated illustrations only"}
    out = Path(out_dir); out.mkdir(parents=True, exist_ok=True)
    specs, proofs = [], {}
    for comp in COMPOSITIONS:
        sc = scene_for(comp, refs)
        name = f"{comp['id']}.png"
        meas = render_proof(comp, sc, out / name)
        proofs[name] = proof_digest(out / name)
        specs.append(spec_for(comp, sc, meas, refs, proofs[name]))
    import inventory_scope as IS
    (out / "hyundai-pilot").mkdir(parents=True, exist_ok=True)
    for s in specs:
        if s["composition_id"] in IS.RI:
            pilot = IS.pilot_of(s)
            (out / "hyundai-pilot" / f"{s['composition_id']}.hyundai-pilot.spec.json").write_text(json.dumps(_plain(pilot), indent=1) + "\n")
            s = IS.scrub(pilot)
        if s["composition_id"] in ("CR-01", "CR-02"):
            import customer_room_design_targets as DT
            s = DT.scope_spec(s["composition_id"], s)
        (out / f"{s['composition_id']}.spec.json").write_text(json.dumps(_plain(s), indent=1) + "\n")
    _sheet(out, [c["id"] for c in COMPOSITIONS])
    proofs["ten-composition-sheet.png"] = proof_digest(out / "ten-composition-sheet.png")
    steer = steering_sheet(out, refs)
    proofs["sport-steering-comparison-sheet.png"] = proof_digest(out / "sport-steering-comparison-sheet.png")
    (out / "steering-candidates.json").write_text(json.dumps({"schema": "mp-sport-steering-comparison-v1", "shown_default": SHOWN_STEERING, "emphasis": list(EMPHASIS),
        "layout": "15 and 20 deg large for frontal (RI-02) and off-angle (RI-04); 12 and 22 deg small below", "candidates": steer,
        "geometry": "Ackermann: both front wheels steer about vertical axes through the wheel centres, outer wheel at the candidate angle, inner wheel steeper; rear wheels aligned with the body; body yaw unchanged",
        "status": "comparison only; no candidate selected or approved"}, indent=1) + "\n")
    (out / "proof-digests.json").write_text(json.dumps(proofs, indent=1, sort_keys=True) + "\n")
    return specs, proofs


EMPHASIS = (15, 20)


def validate_steering(veh, steer_deg, cam=None, W=1920, H=1280):
    """Front wheels: each wheel's spin axis (perpendicular to its heading,
    through its centre) must meet the other front wheel's and the rear axle
    line at one turn centre. Rear wheels: heading equal to the body, so their
    projected outlines are identical to the straight configuration."""
    wb, tr = veh["wheelbase_m"], veh["track_m"]
    o, i = ackermann(steer_deg, wb, tr)
    out = {"steering_outer_deg": o, "steering_inner_deg": round(i, 3), "rear_wheel_heading_deg": 0.0}
    if steer_deg:
        # right turn: turn centre on the passenger side (-Y) of the rear axle line
        fd = np.array([wb / 2, tr / 2]); fp = np.array([wb / 2, -tr / 2])
        def axis(p, deg):
            a = math.radians(-deg); h = np.array([math.cos(a), math.sin(a)])
            return p, np.array([-h[1], h[0]])
        (p1, d1), (p2, d2) = axis(fd, o), axis(fp, i)
        t = np.linalg.solve(np.stack([d1, -d2], axis=1), p2 - p1)
        c = p1 + t[0] * d1
        out["turn_centre_m"] = [round(float(c[0]), 6), round(float(c[1]), 4)]
        out["turn_centre_offset_from_rear_axle_line_m"] = round(float(abs(c[0] + wb / 2)), 9)
        out["turning_radius_outer_front_m"] = round(float(np.linalg.norm(c - fd)), 3)
    out["front_axes_meet_on_rear_axle_line"] = bool(steer_deg == 0 or out["turn_centre_offset_from_rear_axle_line_m"] < 1e-6)
    if cam is not None:
        pts = vehicle_points(veh)
        steered, straight = wheel_angles(steer_deg, veh), wheel_angles(0, veh)
        outline = lambda n, a: wheel_ellipse(cam, pts[n + "_wheel_centre"], veh["tyre_radius_m"], a, W, H)
        same = all(np.allclose(outline(n, steered[n]), outline(n, straight[n])) for n in ("rear_driver", "rear_passenger"))
        moved = [float(np.abs(outline(n, steered[n]) - outline(n, straight[n])).max()) for n in ("front_driver", "front_passenger")]
        out["rendered_wheel_angles_deg"] = {k: round(v, 3) for k, v in steered.items()}
        # steering axis vertical through the wheel centre: the contact patch stays put
        def contact(n, a):
            # lowest point of the 3D tyre circle (t = -90 deg) for this steering angle
            hd = np.array([math.cos(math.radians(-a)), math.sin(math.radians(-a)), 0.0])
            p3 = np.asarray(pts[n + "_wheel_centre"]) + veh["tyre_radius_m"] * (math.cos(-math.pi / 2) * hd + math.sin(-math.pi / 2) * np.array([0, 0, 1.0]))
            return G.project(cam, [p3], W, H)[0]
        out["front_contact_shift_px"] = [round(float(np.linalg.norm(contact(n, steered[n]) - contact(n, 0.0))), 6) for n in ("front_driver", "front_passenger")]
        out["tyre_radius_m"] = veh["tyre_radius_m"]; out["wheelbase_m"] = veh["wheelbase_m"]; out["track_m"] = veh["track_m"]
        out["rear_render_angles_equal_straight"] = bool(same)  # the pixel-level check is in the tests
        out["front_outline_max_change_px"] = [round(m, 1) for m in moved]
        out["body_yaw_unchanged"] = True
    return out


def steering_sheet(out, refs):
    """RI-02 and RI-04 at every Sport candidate; 15 and 20 deg large."""
    tiles = {}
    checks = []
    for base in ("RI-02", "RI-04"):
        comp = dict(next(c for c in COMPOSITIONS if c["id"] == base))
        for st in STEERING_CANDIDATES:
            c = dict(comp, steering=st, id=f"{base}-steer{st}")
            sc = scene_for(c, refs)
            f = out / f"_steer-{base}-{st}.png"
            meas = render_proof(c, sc, f)
            tiles[(base, st)] = Image.open(f).convert("RGB")
            f.unlink()
            v = validate_steering(sc["vehicle"], st, sc["camera"], *sc["size"])
            checks.append({"id": c["id"], "emphasis": st in EMPHASIS, "steering_deg": meas["steering_deg"], "validation": v})
    big, small = 1100, 540
    bh = int(big * tiles[("RI-02", 15)].height / tiles[("RI-02", 15)].width); sh = int(small * bh / big)
    sheet = Image.new("RGB", (2 * big + 10, 2 * (bh + 10) + sh + 10), (255, 255, 255))
    for r, base in enumerate(("RI-02", "RI-04")):
        for j, st in enumerate(EMPHASIS):
            sheet.paste(tiles[(base, st)].resize((big, bh)), (j * (big + 10), r * (bh + 10)))
    k = 0
    for base in ("RI-02", "RI-04"):
        for st in (12, 22):
            sheet.paste(tiles[(base, st)].resize((small, sh)), (k * (small + 6), 2 * (bh + 10))); k += 1
    sheet.save(out / "sport-steering-comparison-sheet.png", "PNG")
    return checks


def _sheet(out, ids):
    tiles = [Image.open(out / f"{i}.png").convert("RGB") for i in ids]
    tw = 760
    rows = [t.resize((tw, int(tw * t.height / t.width))) for t in tiles]
    pairs = [rows[i:i + 2] for i in range(0, len(rows), 2)]
    heights = [max(r.height for r in p) for p in pairs]
    sheet = Image.new("RGB", (2 * tw + 10, sum(heights) + 10 * len(pairs)), (255, 255, 255))
    y = 0
    for p, hgt in zip(pairs, heights):
        for j, r in enumerate(p):
            sheet.paste(r, (j * (tw + 10), y))
        y += hgt + 10
    sheet.save(out / "ten-composition-sheet.png", "PNG")


def spec_for(comp, sc, meas, refs, proof_sha):
    m, cam, b = sc["measurement"], sc["camera"], sc["building_fit"]
    origs = {i["id"]: i for i in refs.get("original_photographic_references", {}).get("items", [])}
    if m["reference"] in origs:
        o = origs[m["reference"]]
        ref = {"kind": "original approved artwork (pinned private repository)", "file": o["repo_path"], "sha256": o["sha256"]}
    else:
        r = next(r for r in refs["references"] if r["id"] == m["reference"])
        ref = {"kind": "owner-supplied annotated illustration (proposal; printed values illustrative only)", "file": r["file"], "sha256": r["sha256"]}
    return {"schema": "mp-photographic-composition-spec-v1", "revision": "2026-12-15-r1", "composition_id": comp["id"], "destination": comp["destination"],
            "oem": "infiniti" if m["vehicle"] == "qx60" else "hyundai", "camera_profile_id": comp["camera_profile"], "camera_revision": None,
            "building_profile_id": f"{m['family']}:{refs['vehicles'][m['vehicle']]['model'].split()[1].lower()}", "building_revision": None,
            "vehicle_orientation": "driver-side-front-three-quarter-nose-left", "steering_profile": "straight" if not comp["steering"] else f"sport-candidate-{comp['steering']}",
            "native_screen_profile": comp["profile"], "canvas": list(sc["size"]), "vehicle_placement": comp["placement"], "lighting_profile": comp["lighting"],
            "seasonal_profile": "neutral" if comp["destination"] == "inventory" else "neutral-fallback (seasonal variants by rooftop climate rules)",
            "ground_plane": "z = 0 in the vehicle frame, shared by vehicle and building; horizon = camera eye level (pitch 0)",
            "anchors_normalized": {k: meas[k] for k in ("vehicle_bbox_norm", "vehicle_centre_norm", "building_anchor_norm", "building_bbox_norm", "horizon_norm")},
            "safe_areas_normalized": UI_SAFE.get(comp["destination"], {}),
            "proposed_tolerances": {"vehicle_yaw_deg": 2.0, "horizon_norm": 0.02, "vehicle_width_norm": 0.04, "roofline_deg": 1.5, "status": "proposed, not certified"},
            "evidence": {
                "1_original_approved_visual_reference": {"kind": ref["kind"], "reference": ref["file"], "sha256": ref["sha256"], "measurement_id": m["id"]},
                "2_image_space_measurement": {"vehicle_points_px": m["vehicle_points"], "building_points_px": m["building_points"], "horizon_y_px": m["horizon_y"], "method": "marked by eye; estimate"},
                "3_proposed_design_specification": {"vehicle_yaw_deg": comp.get("azimuth"), "camera_height_m": comp.get("height"), "lens_equivalent_mm": 70, "roll_deg": 0, "pitch_deg": 0, "steering_candidate_deg": comp["steering"] or 0,
                                                    "status": ("Inventory common camera from the owner's Inventory references (25.5 deg, 1.24 m paired with 70 mm); proposal for owner approval, not a measurement" if comp["destination"] == "inventory" else "owner proposed virtual design pairing 2026-12-15 (height paired with 70 mm; not a measurement)" if comp["destination"] == "marketpass" else "owner candidate 0.73 m (closest reproduction of the QX60/QX80 originals with the concurrency-tested facade horizon; 0.82 m wins only under an assumed common row 420) for owner approval; independent Customer Room authority; height paired with 70 mm; not a measurement") if not comp.get("free") else "none; independently fitted on its own reference, pending an owner design specification", "steering_candidates_deg": list(STEERING_CANDIDATES) if comp["steering"] else []},
                "4_reproduced_virtual_scene_parameter": {"camera": {k: round(v, 5) for k, v in cam.items()}, "building_fit": {k: (round(b[k], 6) if k == "rms_px" else b[k]) for k in ("kind", "rms_px", "facade_yaw_deg_to_image_plane", "facade_yaw_deg_vehicle_frame", "projected_roofline_deg", "building_height_m", "vanishing_point_px", "vanishing_point_sigma_x_px")},
                                                         "vehicle_fit_rms_px_on_reference": round(sc["camera_fit"]["rms_px"], 2), "framing": sc["framing"],
                                                         "architecture_reconstruction": None if not sc.get("architecture") else {k: sc["architecture"][k] for k in ("status", "selected_height_m", "selected_plausible", "selection_rule", "inconsistency", "baseline_decision")} | {
                                                             "baseline": {k: v for k, v in sc["architecture"]["baseline"].items() if k != "points_vehicle_frame"},
                                                             "comparison": [{k: v for k, v in r.items() if k != "points_vehicle_frame"} for r in sc["architecture"]["comparison"]]}, "measured_on_proof": meas},
                "validation_against_originals": VALIDATION.get(comp["destination"]),
                "5_verified_physical_measurement": None,
                "6_independently_approved_photographic_composition": None},
            "evidence_sha256": {"proof_png": proof_sha},
            "independent_reviewer": None, "approval_status": "not-approved", "production_eligible": False,
            "holds": ["G4 photographic reference approval", "G5 calibration", "G6 native visual acceptance"] + (["customer-room-held"] if comp.get("held") else [])}


if __name__ == "__main__":
    specs, proofs = build(sys.argv[1] if len(sys.argv) > 1 else "/tmp/compositions")
    print(json.dumps({s["composition_id"]: {"checks": s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]["checks"],
                                             "roof": s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]["projected_roofline_deg"],
                                             "bld_rms": s["evidence"]["4_reproduced_virtual_scene_parameter"]["building_fit"]["rms_px"]} for s in specs}, indent=1))

"""The O2b prototype scene as data: meshes, camera and lighting, built from committed records only (numpy, no renderer).

Geometry comes from building direction B (the committed building specification) and the locked camera solutions; the vehicle is a
NEUTRAL PROXY BLOCK with the QX60 brochure dimensions recorded in the evidence package. It draws no vehicle design. Geometry is
built without looking at the lighting, and lighting is a separate table, so daylight and dusk can differ only in light and
material response. rasterize() draws object ids and depth directly at the requested size, with no anti-aliasing and no resampling.
"""
import ast
import hashlib
import math

import numpy as np

from common import MEDIA, digest, load

import building_direction as B  # noqa: E402
import virtual_calibration_scene as V  # noqa: E402

SIZE = (1920, 1080)
CALIBRATION_SIZE = (2560, 1440)   # private calibration only, never customer-facing
CANVASES = (SIZE, CALIBRATION_SIZE)
SENSOR_WIDTH_MM = 36.0
DIMENSIONS = MEDIA / "infiniti_methodology" / "qx60-346379-evidence-package-v1.json"
VARIANTS = ("daylight", "dusk")
PLACEMENTS = (("center", "primary"), ("right", "right"))
APRON_MIN_LEVEL, APRON_MAX_CAST = 105, 20   # 8-bit: the empty apron is this light at least and this close to grey
APPROVED = {"camera_height_m": 0.65, "focal_mm": 70.0, "azimuth_deg": 38.0, "pitch_deg": 0.0, "roll_deg": 0.0}

# Every number below that the specification does not print is a prototype modelling choice, listed here and nowhere else.
# building_setback_m and building_lateral_offset_m replace the specification's 101.996 and -2.0 in this prototype only: at the
# specification's figures the building is cut by the right edge. The massing itself and the camera are unchanged.
CHOICES = {"building_setback_m": 116.0, "building_lateral_offset_m": -12.0, "fascia_projection_m": 0.15, "wing_thickness_m": 0.4,
           "glazing_setback_m": 0.12, "mullion_width_m": 0.09, "mullion_depth_m": 0.16, "roof_thickness_m": 0.18, "roof_overhang_m": 0.3,
           "interior_depth_m": 16.0, "shrubs_per_metre": 1.6, "leaves_per_shrub": 110, "portal_s": [26.0, 36.0], "portal_blade_m": 0.7,
           "portal_height_m": 8.5, "portal_projection_m": 1.4, "proxy_clearance_m": 0.16, "proxy_pad_m": [0.42, 0.26],
           "bollard_pitch_m": 5.5, "bollard_distance_m": 6.0, "column_pitch_m": 7.6, "joint_pitch_m": 4.5}
FRAME_MARGIN_PX = 40


def spec():
    return load(B.SPEC_OUT)


def camera(placement_key, s=None):
    cam = (s or spec())["master"]["geometry"]["camera_solutions"][placement_key]
    wrong = {k: cam[k] for k, v in APPROVED.items() if cam[k] != v}
    if wrong:
        raise ValueError(f"the camera solution is not the approved camera: {wrong}")
    return dict(cam)


def proxy_dimensions():
    printed = load(DIMENSIONS)["sections"]["dimensions"]["brochure_printed"]
    return {k: printed[k]["value_m"] for k in ("length_m", "width_m", "height_m", "wheelbase_m", "track_m")}


def _box(corners):
    """corners: eight points, bottom ring then top ring."""
    faces = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    return {"verts": [[round(float(v), 6) for v in p] for p in corners], "faces": faces}


def _aligned(x0, x1, y0, y1, z0, z1):
    return _box([(x, y, z) for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))])


def massing(g):
    return dict(g["massing"], setback_m=CHOICES["building_setback_m"], lateral_offset_m=CHOICES["building_lateral_offset_m"])


def facade_frame(s=None):
    """(left end of the facade on the ground, unit vector along it, unit vector from it toward the camera)."""
    g = (s or spec())["master"]["geometry"]
    base, tng, nrm = B._frame(g["camera_solutions"]["primary"], massing(g))
    return base, tng, -nrm


def meshes(s=None, vehicle=True):
    """[{name, material, verts, faces}] in a fixed order; the same list for every lighting and placement."""
    s = s or spec()
    g = s["master"]["geometry"]
    m, el = g["massing"], g["elements"]
    base, tng, out_dir = facade_frame(s)
    up = np.array([0.0, 0.0, 1.0])
    out = []
    groups = {}

    def P(along, z, d):
        return base + along * tng + z * up + d * out_dir

    def add(name, material, verts, faces):
        """Append to the named mesh, creating it on first use, so repeated parts share one object."""
        mesh = groups.get(name)
        if mesh is None:
            mesh = groups[name] = {"name": name, "material": material, "verts": [], "faces": []}
            out.append(mesh)
        n = len(mesh["verts"])
        mesh["verts"] += [[round(float(v), 6) for v in p] for p in verts]
        mesh["faces"] += [tuple(n + i for i in f) for f in faces]

    def slab(name, material, s0, s1, z0, z1, d0, d1):
        box = _box([P(a, z, d) for z in (z0, z1) for a, d in ((s0, d0), (s1, d0), (s1, d1), (s0, d1))])
        add(name, material, box["verts"], box["faces"])

    W, H, D = m["facade_width_m"], m["facade_height_m"], m["depth_m"]
    fz = el["fascia_band"]["z"]
    proj, setback = CHOICES["fascia_projection_m"], CHOICES["glazing_setback_m"]
    over = CHOICES["roof_overhang_m"]
    slab("roof", "coping", -over, W + over, H, H + CHOICES["roof_thickness_m"], -D, over)
    slab("fascia", "panel", 0, W, fz[0], fz[1], -0.4, proj)
    slab("fascia_reveal", "joint", 0, W, fz[0], fz[0] + 0.07, proj, proj + 0.005)
    for i in range(1, int(W // 2.4) + 1):
        slab("fascia_joints", "joint", i * 2.4, i * 2.4 + 0.035, fz[0], fz[1], proj, proj + 0.006)
    for k in ("wing_left", "wing_right"):
        s0, s1 = el[k]["s"]
        slab(k, "panel", s0, s1, *el[k]["z"], -CHOICES["wing_thickness_m"], 0.0)
        for a in np.arange(s0 + 2.5, s1 - 0.5, 2.5):
            slab("wing_joints", "joint", a, a + 0.035, 0.35, el[k]["z"][1], 0.0, 0.006)
        slab("wing_joints", "joint", s0, s1, 3.1, 3.135, 0.0, 0.006)
        slab("plinth", "plinth", s0, s1, 0.0, 0.35, 0.0, 0.05)
        for a in np.arange(s0 + 1.25, s1, 2.5):
            slab("uplights", "uplight", a - 0.18, a + 0.18, 0.35, 0.39, 0.05, 0.3)
    slab("side_left", "panel", 0, 0.3, 0, H, -D, -CHOICES["wing_thickness_m"])
    slab("side_right", "panel", W - 0.3, W, 0, H, -D, -CHOICES["wing_thickness_m"])
    for a in np.arange(3.0, D - 1.0, 3.0):
        slab("side_joints", "joint", W, W + 0.006, 0.0, H, -a - 0.035, -a)
    slab("side_windows", "dark_glass", W, W + 0.012, 1.0, 5.4, -14.0, -4.0)
    for a in np.arange(4.0, 14.5, 2.0):
        slab("side_mullions", "mullion", W, W + 0.08, 1.0, 5.4, -a - 0.04, -a + 0.04)
    slab("rear_wall", "panel", 0, W, 0, H, -D, -D + 0.3)

    glz = el["glazing"]
    g0, g1 = glz["s"]
    # One pane, not a slab: a second face would be seen from behind at a grazing angle and reflect totally.
    add("glazing", "glass", [P(g0, glz["z"][0], -setback), P(g1, glz["z"][0], -setback), P(g1, glz["z"][1], -setback), P(g0, glz["z"][1], -setback)],
        [(0, 1, 2, 3)])
    n = int(round((g1 - g0) / glz["mullion_pitch_m"]))
    mw, md = CHOICES["mullion_width_m"], CHOICES["mullion_depth_m"]
    for i in range(n + 1):
        a = g0 + i * (g1 - g0) / n
        slab("mullions", "mullion", a - mw / 2, a + mw / 2, glz["z"][0], glz["z"][1], -setback, -setback + md)
    for z, h in ((0.0, 0.14), (3.08, 0.08), (4.85, 0.05), (glz["z"][1] - 0.12, 0.12)):
        slab("transoms", "mullion", g0, g1, z, z + h, -setback, -setback + md)
    e0, e1 = el["entrance"]["s"]
    top = el["entrance"]["z"][1]
    for a in (e0, (e0 + e1) / 2, e1):
        slab("door_frames", "mullion", a - 0.08, a + 0.08, 0, top, -0.08, 0.08)
    slab("door_frames", "mullion", e0, e1, top, top + 0.16, -0.08, 0.08)
    for a in ((3 * e0 + e1) / 4 + 0.45, (e0 + 3 * e1) / 4 - 0.45):
        slab("door_pulls", "coping", a - 0.03, a + 0.03, 0.8, 1.9, 0.0, 0.12)

    # Entrance portal: two blades and a head that rise just above the roof line. Generic, and it carries no lettering.
    q0, q1 = CHOICES["portal_s"]
    blade, ph, pp = CHOICES["portal_blade_m"], CHOICES["portal_height_m"], CHOICES["portal_projection_m"]
    slab("portal", "portal", q0, q0 + blade, 0.0, ph, -setback, pp)
    slab("portal", "portal", q1 - blade, q1, 0.0, ph, -setback, pp)
    slab("portal", "portal", q0 + blade, q1 - blade, ph - 0.75, ph, -setback, pp)
    slab("portal_reveal", "wood", q0 + blade, q1 - blade, ph - 0.82, ph - 0.75, 0.0, pp - 0.1)

    depth = CHOICES["interior_depth_m"]
    slab("interior_floor", "interior_floor", 0.3, W - 0.3, 0.0, 0.02, -depth, -0.45)
    slab("interior_ceiling", "interior_ceiling", 0.3, W - 0.3, fz[0] - 0.05, fz[0], -depth, -0.45)
    slab("interior_wall", "interior_wall", 0.3, W - 0.3, 0.02, fz[0], -depth - 0.2, -depth)
    for a in np.arange(g0 + 3.8, g1 - 1.0, CHOICES["column_pitch_m"]):
        slab("interior_columns", "column", a - 0.2, a + 0.2, 0.02, fz[0] - 0.05, -3.4, -3.0)
        slab("interior_columns", "column", a - 0.2, a + 0.2, 0.02, fz[0] - 0.05, -10.0, -9.6)
    slab("mezzanine", "interior_ceiling", g0, 24.0, 3.25, 3.55, -depth, -8.5)
    slab("mezzanine_rail", "mullion", g0, 24.0, 4.55, 4.61, -8.56, -8.5)
    for a in np.arange(g0, 24.1, 1.4):
        slab("mezzanine_rail", "mullion", a, a + 0.04, 3.55, 4.55, -8.56, -8.52)
    for a in np.arange(g0 + 1.0, g1 - 2.0, 4.4):
        slab("interior_bays", "bay", a, a + 2.6, 0.6, 2.7, -depth, -depth + 0.08)
    slab("reception_desk", "wood", 20.0, 23.6, 0.02, 1.1, -6.4, -5.4)
    slab("reception_desk", "coping", 19.9, 23.7, 1.1, 1.16, -6.45, -5.35)
    for a in (13.0, 16.2, 41.0, 44.2):
        slab("lounge", "lounge", a, a + 1.7, 0.02, 0.46, -4.6, -3.7)
        slab("lounge", "lounge", a, a + 1.7, 0.46, 0.92, -4.6, -4.35)
    wf = el["wood_feature"]
    slab("wood_feature", "wood", wf["s"][0], wf["s"][1], wf["z"][0], wf["z"][1], -wf["behind_glass_m"] - 0.2, -wf["behind_glass_m"])
    for a in np.arange(wf["s"][0] + 0.5, wf["s"][1] - 0.2, 0.5):
        slab("wood_battens", "joint", a, a + 0.05, wf["z"][0], wf["z"][1], -wf["behind_glass_m"], -wf["behind_glass_m"] + 0.04)
    for a in np.arange(g0 + 0.8, g1 - 2.4, 3.8):
        for d in (-2.4, -6.4, -11.4):
            slab("ceiling_lights", "ceiling_light", a, a + 2.4, fz[0] - 0.09, fz[0] - 0.05, d - 0.22, d)

    c = el["canopy"]
    slab("canopy", "canopy", c["s"][0], c["s"][1], c["z"][0], c["z"][1], -setback, c["projection_m"])
    slab("canopy_edge", "coping", c["s"][0] - 0.05, c["s"][1] + 0.05, c["z"][1], c["z"][1] + 0.05, -setback, c["projection_m"] + 0.05)
    slab("canopy_soffit", "wood", c["s"][0] + 0.1, c["s"][1] - 0.1, c["z"][0] - 0.03, c["z"][0], 0.05, c["projection_m"] - 0.1)
    for a in np.arange(c["s"][0] + 0.9, c["s"][1] - 0.6, 1.9):
        for d in (c["projection_m"] - 0.7, 0.8):
            slab("downlights", "downlight", a, a + 0.3, c["z"][0] - 0.04, c["z"][0] - 0.03, d - 0.25, d)
    for k in ("emblem_zone", "wordmark_zone"):
        e = el[k]
        proud = 0.0 if k == "emblem_zone" else proj
        slab(k, "blank_panel", e["s"][0], e["s"][1], e["z"][0], e["z"][1], proud, proud + 0.03)

    d_b = CHOICES["bollard_distance_m"]
    for a in np.arange(2.0, W - 1.0, CHOICES["bollard_pitch_m"]):
        if CHOICES["portal_s"][0] - 0.5 < a < CHOICES["portal_s"][1] + 0.5:
            continue
        slab("bollards", "mullion", a - 0.09, a + 0.09, 0.0, 0.72, d_b - 0.09, d_b + 0.09)
        slab("bollard_lamps", "bollard_lamp", a - 0.085, a + 0.085, 0.72, 0.86, d_b - 0.085, d_b + 0.085)
        slab("bollards", "mullion", a - 0.1, a + 0.1, 0.86, 0.9, d_b - 0.1, d_b + 0.1)

    rng = np.random.RandomState(0)   # the legacy generator: its stream is fixed across numpy versions
    for k in ("planting_left", "planting_right"):
        e = el[k]
        slab(k, "soil", e["s"][0], e["s"][1], 0.0, 0.2, 0.05, e["projection_m"])
        count = int((e["s"][1] - e["s"][0]) * CHOICES["shrubs_per_metre"])
        for i in range(count):
            a = e["s"][0] + (i + 0.5) * (e["s"][1] - e["s"][0]) / count
            r, h = 0.34 + 0.07 * (i % 3), e["z"][1] + 0.06 - 0.05 * (i % 2)
            centre = P(a, 0.18 + (h - 0.18) / 2, 0.45 + 0.5 * ((i * 7) % 3) / 2)
            for _ in range(CHOICES["leaves_per_shrub"]):
                v = rng.normal(size=3)
                v *= rng.uniform(0.35, 1.0) ** (1 / 3) / np.linalg.norm(v)
                at = centre + v * np.array([r, r, (h - 0.18) / 2])
                add(f"shrubs_{k}", "foliage", [at + rng.uniform(-0.11, 0.11, 3) for _ in range(3)], [(0, 1, 2)])

    out.append({"name": "apron", "material": "concrete", "verts": [[-300, -220, 0], [60, -220, 0], [60, 220, 0], [-300, 220, 0]], "faces": [(0, 1, 2, 3)]})
    if vehicle:
        d = proxy_dimensions()
        hl, hw, clear = d["length_m"] / 2, d["width_m"] / 2, CHOICES["proxy_clearance_m"]
        out.append(dict(name="vehicle_proxy_block", material="proxy", **_aligned(-hl, hl, -hw, hw, clear, d["height_m"])))
        # Four plain pads at the recorded wheelbase hold the block off the ground, so the renderer makes a real contact shadow.
        px, py = CHOICES["proxy_pad_m"]
        for i, x in enumerate((-d["wheelbase_m"] / 2, d["wheelbase_m"] / 2)):
            for j, side in enumerate((-1, 1)):
                out.append(dict(name=f"wheelbase_marker_{i}{j}", material="marker",
                                **_aligned(x - px / 2, x + px / 2, *sorted((side * hw, side * (hw - py))), 0.0, clear)))
    return out


def building_extent(size=SIZE, s=None):
    """{placement: (leftmost, rightmost, topmost) projected pixel} over every vertex of the architecture."""
    s = s or spec()
    pts = np.array([p for x in meshes(s, False) if x["name"] != "apron" for p in x["verts"]])
    out = {}
    for placement, key in PLACEMENTS:
        uv = V.posed_project(camera(key, s), pts, *size)
        out[placement] = (float(uv[:, 0].min()), float(uv[:, 0].max()), float(uv[:, 1].min()))
    return out


def framing_problems(extent, size=SIZE):
    margin = FRAME_MARGIN_PX * size[0] / SIZE[0]
    return [f"{p}: the architecture is not {margin:.0f} px inside the frame" for p, (x0, x1, y0) in sorted(extent.items())
            if x0 < margin or x1 > size[0] - margin or y0 < margin]


def lighting(variant, s=None):
    """Light and material response only: nothing here moves, adds or removes a vertex."""
    li = (s or spec())["master" if variant == "daylight" else "dusk"]["lighting"]
    day = variant == "daylight"
    table = {"kind": li["kind"], "apron_sheen_reflectance": li["apron_sheen_reflectance"], "colour_temperature_k": li["colour_temperature_k"],
             "sun_elevation_deg": li["sun_elevation_deg"], "sun_azimuth_deg": li["sun_azimuth_deg_vehicle_frame"]}
    # sky_view is what the camera and the glass see, sky_fill what lights the scene: the fill is kept near neutral so that the
    # dry concrete stays light grey under a coloured sky. Each entry of a ramp is (height of the view direction, linear colour).
    if day:
        table.update(sun_strength=4.6, sun_angle_deg=2.0, sky_strength=1.0,
                     sky_view=[(0.0, (0.74, 0.79, 0.84)), (0.05, (0.50, 0.66, 0.86)), (0.16, (0.22, 0.43, 0.76)), (0.6, (0.09, 0.22, 0.56))],
                     sky_fill=[(0.0, (0.54, 0.56, 0.58)), (0.5, (0.38, 0.47, 0.62))], cloud=0.4, treeline=(0.075, 0.125, 0.075), haze=0.14,
                     interior_strength=3.0, downlight_strength=0.0, fixture_strength=0.0, interior_lamp_w=60.0, site_lamp_w=0.0, facade_lamp_w=0.0,
                     exposure=-0.12)
    else:
        table.update(sun_strength=0.0, sun_angle_deg=0.0, sky_strength=1.0,
                     sky_view=[(0.0, (0.95, 0.46, 0.24)), (0.035, (0.62, 0.34, 0.30)), (0.08, (0.20, 0.20, 0.34)), (0.16, (0.045, 0.075, 0.20)),
                               (0.6, (0.010, 0.018, 0.060))],
                     sky_fill=[(0.0, (0.30, 0.31, 0.33)), (0.5, (0.18, 0.20, 0.24))], cloud=0.5, treeline=(0.008, 0.016, 0.018), haze=0.035,
                     interior_strength=9.0, downlight_strength=45.0, fixture_strength=14.0, interior_lamp_w=450.0, site_lamp_w=2100.0,
                     facade_lamp_w=45.0, exposure=0.45)
    return table


def png_chunks(data):
    """[(type, whole chunk bytes)] of a PNG."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG")
    out, i = [], 8
    while i < len(data):
        n = int.from_bytes(data[i:i + 4], "big")
        out.append((data[i + 4:i + 8], data[i:i + 12 + n]))
        i += 12 + n
    return out


def without_text_chunks(data):
    """The same PNG without its text chunks (render times); every other chunk, the pixels included, is copied as it is."""
    return data[:8] + b"".join(c for t, c in png_chunks(data) if t not in (b"tEXt", b"iTXt", b"zTXt"))


def geometry_sha256(mesh_list, cam):
    h = hashlib.sha256()
    for x in mesh_list:
        h.update(repr((x["name"], x["verts"], [tuple(f) for f in x["faces"]])).encode())
    h.update(repr(sorted(cam.items())).encode())
    return h.hexdigest()


def rasterize(mesh_list, cam, size=SIZE, near=0.1):
    """(ids, depth) drawn at exactly size by a z-buffer over triangles; pixel centres, one sample, no filtering."""
    w, h = size
    K, R, c = V.posed_matrices(cam, w, h)
    ids = np.zeros((h, w), np.uint16)
    inv = np.zeros((h, w), np.float64)
    for index, mesh in enumerate(mesh_list, 1):
        pts = (np.asarray(mesh["verts"], float) - c) @ R.T
        for face in mesh["faces"]:
            poly = [pts[i] for i in face]
            clipped = []
            for a, b in zip(poly, poly[1:] + poly[:1]):
                if a[2] >= near:
                    clipped.append(a)
                if (a[2] >= near) != (b[2] >= near):
                    clipped.append(a + (b - a) * (near - a[2]) / (b[2] - a[2]))
            for i in range(1, len(clipped) - 1):
                tri = np.array([clipped[0], clipped[i], clipped[i + 1]])
                uv = tri @ K.T
                uv = uv[:, :2] / uv[:, 2:3]
                x0, x1 = max(int(np.floor(uv[:, 0].min() - 0.5)), 0), min(int(np.ceil(uv[:, 0].max())), w)
                y0, y1 = max(int(np.floor(uv[:, 1].min() - 0.5)), 0), min(int(np.ceil(uv[:, 1].max())), h)
                if x0 >= x1 or y0 >= y1:
                    continue
                (ax, ay), (bx, by), (cx, cy) = uv
                area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
                if abs(area) < 1e-12:
                    continue
                xs = np.arange(x0, x1) + 0.5
                ys = (np.arange(y0, y1) + 0.5)[:, None]
                wa = ((bx - xs) * (cy - ys) - (by - ys) * (cx - xs)) / area
                wb = ((cx - xs) * (ay - ys) - (cy - ys) * (ax - xs)) / area
                wc = 1.0 - wa - wb
                z = wa / tri[0, 2] + wb / tri[1, 2] + wc / tri[2, 2]
                hit = (wa >= -1e-9) & (wb >= -1e-9) & (wc >= -1e-9) & (z > inv[y0:y1, x0:x1])
                inv[y0:y1, x0:x1][hit] = z[hit]
                ids[y0:y1, x0:x1][hit] = index
    depth = np.zeros((h, w), np.float32)
    depth[inv > 0] = (1.0 / inv[inv > 0]).astype(np.float32)
    return ids, depth


def geometry_pass(variant, placement_key, size=SIZE, vehicle=True, s=None):
    """The pass for one lighting and placement, built through the same calls a render makes."""
    s = s or spec()
    lighting(variant, s)
    mesh_list, cam = meshes(s, vehicle), camera(placement_key, s)
    ids, depth = rasterize(mesh_list, cam, size)
    return {"ids": ids, "depth": depth, "sha256": hashlib.sha256(ids.tobytes() + depth.tobytes()).hexdigest(),
            "geometry_sha256": geometry_sha256(mesh_list, cam), "names": [m["name"] for m in mesh_list]}


TRANSFORM_CALLS = {"resize", "reduce", "crop", "thumbnail", "resample", "rescale", "scale", "transform", "rotate", "zoom", "stretch"}


def transform_problems(source):
    """Reasons a renderer source could change an image's size or sampling (empty when none): an image transform call, or a
    render setting that is not native."""
    why = []
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Call) and getattr(node.func, "attr", getattr(node.func, "id", None)) in TRANSFORM_CALLS:
            why.append(f"line {node.lineno}: calls {getattr(node.func, 'attr', getattr(node.func, 'id', None))}")
    for need in ("r.resolution_x, r.resolution_y, r.resolution_percentage = size[0], size[1], 100",
                 "r.use_border = r.use_crop_to_border = r.use_compositing = r.use_sequencer = False", "assert_native(size)",
                 "if tuple(size) not in S.CANVASES:"):
        if need not in source:
            why.append(f"the native render setting is missing: {need}")
    return why


def _frame_problems(name, f, size, mesh_sha):
    why = []
    if f["size"] != list(size):
        why.append(f"{name}: not {size[0]}x{size[1]}")
    if f["geometry_sha256"] != mesh_sha:
        why.append(f"{name}: rendered from other geometry or another camera; render again")
    if f["numpy_raster_agreement"] < 0.999 or f["camera_error_px"] > 0.05:
        why.append(f"{name}: the renderer's camera or objects differ from the repository's")
    rgb = f["apron_mean_rgb"]
    if name.endswith("empty") and (min(rgb) < APRON_MIN_LEVEL or max(rgb) - min(rgb) > APRON_MAX_CAST):
        why.append(f"{name}: the apron does not read as light grey concrete: {rgb}")
    return why


def manifest_problems(manifest, s=None):
    """Reasons the recorded render run no longer describes this scene, or does not show what it is cited for."""
    why = []
    if manifest["manifest_sha256"] != digest({k: v for k, v in manifest.items() if k != "manifest_sha256"}):
        why.append("the manifest digest does not match its body")
    s = s or spec()
    keys = dict(PLACEMENTS)
    sets = (("frames", SIZE, ("empty", "proxy")), ("calibration_frames", CALIBRATION_SIZE, ("empty",)))
    for group, size, kinds in sets:
        frames = manifest.get(group, {})
        if set(frames) != {f"{v}-{p}-{k}" for v in VARIANTS for p, _ in PLACEMENTS for k in kinds}:
            return why + [f"the manifest does not record every one of its {group}"]
        for name, f in sorted(frames.items()):
            why += _frame_problems(name, f, size, geometry_sha256(meshes(s, f["vehicle_proxy"]), camera(keys[f["placement"]], s)))
            twin = frames[name.replace(f["lighting"], "dusk" if f["lighting"] == "daylight" else "daylight", 1)]
            if f["geometry_pass_sha256"] != twin["geometry_pass_sha256"]:
                why.append(f"{name}: the geometry pass differs between daylight and dusk")
            if f["scene_objects_sha256"] != twin["scene_objects_sha256"]:
                why.append(f"{name}: the renderer's objects or camera differ between daylight and dusk")
    return why

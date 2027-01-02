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
SENSOR_WIDTH_MM = 36.0
DIMENSIONS = MEDIA / "infiniti_methodology" / "qx60-346379-evidence-package-v1.json"
VARIANTS = ("daylight", "dusk")
PLACEMENTS = (("center", "primary"), ("right", "right"))
APPROVED = {"camera_height_m": 0.65, "focal_mm": 70.0, "azimuth_deg": 38.0, "pitch_deg": 0.0, "roll_deg": 0.0}

# Every number below that the specification does not print is a prototype modelling choice, listed here and nowhere else.
CHOICES = {"fascia_projection_m": 0.15, "wing_thickness_m": 0.4, "glazing_setback_m": 0.12, "mullion_width_m": 0.07, "mullion_depth_m": 0.12,
           "roof_thickness_m": 0.18, "roof_overhang_m": 0.3, "interior_depth_m": 16.0, "shrubs_per_metre": 1.4, "marker_m": [0.16, 0.06, 0.02]}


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


def meshes(s=None, vehicle=True):
    """[{name, material, verts, faces}] in a fixed order; the same list for every lighting and placement."""
    g = (s or spec())["master"]["geometry"]
    m, el = g["massing"], g["elements"]
    base, tng, nrm = B._frame(g["camera_solutions"]["primary"], m)
    out_dir, up = -nrm, np.array([0.0, 0.0, 1.0])
    out = []

    def P(along, z, d):
        return base + along * tng + z * up + d * out_dir

    def slab(name, material, s0, s1, z0, z1, d0, d1):
        out.append(dict(name=name, material=material, **_box([P(a, z, d) for z in (z0, z1) for a, d in ((s0, d0), (s1, d0), (s1, d1), (s0, d1))])))

    W, H, D = m["facade_width_m"], m["facade_height_m"], m["depth_m"]
    fz = el["fascia_band"]["z"]
    slab("roof", "coping", -CHOICES["roof_overhang_m"], W + CHOICES["roof_overhang_m"], H, H + CHOICES["roof_thickness_m"], -D, CHOICES["roof_overhang_m"])
    slab("fascia", "panel", 0, W, fz[0], fz[1], -0.4, CHOICES["fascia_projection_m"])
    for i in range(1, int(W // 3.5)):
        slab(f"fascia_joint_{i}", "joint", i * 3.5, i * 3.5 + 0.025, fz[0], fz[1], CHOICES["fascia_projection_m"], CHOICES["fascia_projection_m"] + 0.004)
    for k in ("wing_left", "wing_right"):
        s0, s1 = el[k]["s"]
        slab(k, "panel", s0, s1, *el[k]["z"], -CHOICES["wing_thickness_m"], 0.0)
    slab("side_left", "panel", 0, 0.3, 0, H, -D, -CHOICES["wing_thickness_m"])
    slab("side_right", "panel", W - 0.3, W, 0, H, -D, -CHOICES["wing_thickness_m"])
    slab("rear_wall", "panel", 0, W, 0, H, -D, -D + 0.3)

    glz = el["glazing"]
    g0, g1 = glz["s"]
    # One pane, not a slab: a second face would be seen from behind at a grazing angle and reflect totally.
    pane = [P(g0, glz["z"][0], -CHOICES["glazing_setback_m"]), P(g1, glz["z"][0], -CHOICES["glazing_setback_m"]),
            P(g1, glz["z"][1], -CHOICES["glazing_setback_m"]), P(g0, glz["z"][1], -CHOICES["glazing_setback_m"])]
    out.append({"name": "glazing", "material": "glass", "verts": [[round(float(v), 6) for v in p] for p in pane], "faces": [(0, 1, 2, 3)]})
    n = int(round((g1 - g0) / glz["mullion_pitch_m"]))
    mw, md = CHOICES["mullion_width_m"], CHOICES["mullion_depth_m"]
    for i in range(n + 1):
        a = g0 + i * (g1 - g0) / n
        slab(f"mullion_{i}", "mullion", a - mw / 2, a + mw / 2, glz["z"][0], glz["z"][1], -CHOICES["glazing_setback_m"], -CHOICES["glazing_setback_m"] + md)
    slab("transom", "mullion", g0, g1, 3.05, 3.12, -CHOICES["glazing_setback_m"], -CHOICES["glazing_setback_m"] + md)
    e0, e1 = el["entrance"]["s"]
    for i, a in enumerate((e0, (e0 + e1) / 2, e1)):
        slab(f"door_frame_{i}", "mullion", a - 0.06, a + 0.06, 0, el["entrance"]["z"][1], -0.08, 0.04)
    slab("door_head", "mullion", e0, e1, el["entrance"]["z"][1], el["entrance"]["z"][1] + 0.12, -0.08, 0.04)

    depth = CHOICES["interior_depth_m"]
    slab("interior_floor", "interior_floor", 0.3, W - 0.3, 0.0, 0.02, -depth, -0.45)
    slab("interior_ceiling", "interior_ceiling", 0.3, W - 0.3, fz[0] - 0.05, fz[0], -depth, -0.45)
    slab("interior_wall", "interior_wall", 0.3, W - 0.3, 0.02, fz[0], -depth - 0.2, -depth)
    wf = el["wood_feature"]
    slab("wood_feature", "wood", wf["s"][0], wf["s"][1], wf["z"][0], wf["z"][1], -wf["behind_glass_m"] - 0.2, -wf["behind_glass_m"])
    for i, a in enumerate(np.arange(13.0, 46.0, 6.0)):
        slab(f"ceiling_light_{i}", "ceiling_light", a, a + 2.6, fz[0] - 0.09, fz[0] - 0.05, -6.0, -2.0)

    c = el["canopy"]
    slab("canopy", "canopy", c["s"][0], c["s"][1], c["z"][0], c["z"][1], -CHOICES["glazing_setback_m"], c["projection_m"])
    slab("canopy_soffit", "wood", c["s"][0] + 0.1, c["s"][1] - 0.1, c["z"][0] - 0.03, c["z"][0], 0.05, c["projection_m"] - 0.1)
    for i, a in enumerate(np.arange(c["s"][0] + 1.5, c["s"][1] - 1.0, 2.75)):
        slab(f"downlight_{i}", "downlight", a, a + 0.25, c["z"][0] - 0.04, c["z"][0] - 0.03, c["projection_m"] - 0.9, c["projection_m"] - 0.65)
    for k, material in (("emblem_zone", "blank_panel"), ("wordmark_zone", "blank_panel")):
        e = el[k]
        proud = 0.0 if k == "emblem_zone" else CHOICES["fascia_projection_m"]
        slab(k, material, e["s"][0], e["s"][1], e["z"][0], e["z"][1], proud, proud + 0.03)
    for k in ("planting_left", "planting_right"):
        e = el[k]
        slab(k, "soil", e["s"][0], e["s"][1], 0.0, 0.18, 0.05, e["projection_m"])
        count = int((e["s"][1] - e["s"][0]) * CHOICES["shrubs_per_metre"])
        for i in range(count):
            a = e["s"][0] + (i + 0.5) * (e["s"][1] - e["s"][0]) / count
            r, h = 0.28 + 0.07 * (i % 3), e["z"][1] - 0.04 * (i % 2)
            d = 0.35 + 0.5 * ((i * 7) % 3) / 2
            n, pts = 10, []
            for lift, width, turn in ((0.3, 0.9, 0.0), (0.62, 1.0, 0.31), (0.9, 0.6, 0.0)):
                pts += [P(a + r * width * math.cos(t + turn), 0.18 + (h - 0.18) * lift, d + r * width * math.sin(t + turn))
                        for t in np.linspace(0, 2 * math.pi, n + 1)[:-1]]
            pts += [P(a, h, d), P(a, 0.14, d)]
            faces = [(k0 + j, k0 + (j + 1) % n, k0 + n + (j + 1) % n, k0 + n + j) for k0 in (0, n) for j in range(n)]
            faces += [(2 * n + j, 2 * n + (j + 1) % n, 3 * n) for j in range(n)] + [((j + 1) % n, j, 3 * n + 1) for j in range(n)]
            out.append({"name": f"shrub_{k}_{i}", "material": "foliage", "verts": [[round(float(v), 6) for v in p] for p in pts], "faces": faces})

    out.append({"name": "apron", "material": "concrete", "verts": [[-300, -220, 0], [60, -220, 0], [60, 220, 0], [-300, 220, 0]], "faces": [(0, 1, 2, 3)]})
    if vehicle:
        d = proxy_dimensions()
        hl, hw = d["length_m"] / 2, d["width_m"] / 2
        out.append(dict(name="vehicle_proxy_block", material="proxy", **_aligned(-hl, hl, -hw, hw, 0.0, d["height_m"])))
        lx, ly, lz = CHOICES["marker_m"]
        for i, x in enumerate((-d["wheelbase_m"] / 2, d["wheelbase_m"] / 2)):
            for j, side in enumerate((-1, 1)):
                out.append(dict(name=f"wheelbase_marker_{i}{j}", material="marker",
                                **_aligned(x - lx / 2, x + lx / 2, *sorted((side * hw, side * (hw + ly))), 0.0, lz)))
    return out


def lighting(variant, s=None):
    """Light and material response only: nothing here moves, adds or removes a vertex."""
    li = (s or spec())["master" if variant == "daylight" else "dusk"]["lighting"]
    table = {"kind": li["kind"], "apron_sheen_reflectance": li["apron_sheen_reflectance"], "colour_temperature_k": li["colour_temperature_k"],
             "sun_elevation_deg": li["sun_elevation_deg"], "sun_azimuth_deg": li["sun_azimuth_deg_vehicle_frame"]}
    day = variant == "daylight"
    table.update(sun_strength=5.0 if day else 0.0, sky_zenith=[0.16, 0.32, 0.72] if day else [0.018, 0.028, 0.062],
                 sky_horizon=[0.55, 0.68, 0.85] if day else [0.11, 0.14, 0.22], sky_strength=0.85 if day else 1.0,
                 interior_strength=1.6 if day else 7.0, downlight_strength=0.0 if day else 30.0, exposure=0.35 if day else 1.5)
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
    for need in ("r.resolution_x, r.resolution_y, r.resolution_percentage = S.SIZE[0], S.SIZE[1], 100",
                 "r.use_border = r.use_crop_to_border = r.use_compositing = r.use_sequencer = False", "assert_native()"):
        if need not in source:
            why.append(f"the native render setting is missing: {need}")
    return why


def manifest_problems(manifest, s=None):
    """Reasons the recorded render run no longer describes this scene, or does not show what it is cited for."""
    why = []
    if manifest["manifest_sha256"] != digest({k: v for k, v in manifest.items() if k != "manifest_sha256"}):
        why.append("the manifest digest does not match its body")
    frames = manifest["frames"]
    expected = {f"{v}-{p}-{k}" for v in VARIANTS for p, _ in PLACEMENTS for k in ("empty", "proxy")}
    if set(frames) != expected:
        return why + ["the manifest does not record the eight frames"]
    s = s or spec()
    keys = dict(PLACEMENTS)
    for name, f in sorted(frames.items()):
        if f["size"] != list(SIZE):
            why.append(f"{name}: not {SIZE[0]}x{SIZE[1]}")
        if f["geometry_sha256"] != geometry_sha256(meshes(s, f["vehicle_proxy"]), camera(keys[f["placement"]], s)):
            why.append(f"{name}: rendered from other geometry or another camera; render again")
        if f["numpy_raster_agreement"] < 0.999 or f["camera_error_px"] > 0.05:
            why.append(f"{name}: the renderer's camera or objects differ from the repository's")
        twin = frames[name.replace(f["lighting"], "dusk" if f["lighting"] == "daylight" else "daylight", 1)]
        if f["geometry_pass_sha256"] != twin["geometry_pass_sha256"]:
            why.append(f"{name}: the geometry pass differs between daylight and dusk")
    return why

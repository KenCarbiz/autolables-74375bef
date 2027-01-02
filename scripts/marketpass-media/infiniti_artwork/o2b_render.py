"""O2b prototype: render the o2b_scene with Blender Cycles (the bpy module) on the CPU. A manual step, never run by CI.

    python3.11 -m venv <dir> && <dir>/bin/pip install bpy==5.0.1 Pillow==11.3.0
    <dir>/bin/python o2b_render.py --out <image dir> [--samples N] [--frames NAME ...] [--manifest]

A frame is rendered at 1920x1080, or for private calibration at 2560x1440 (each natively, neither from the other), and written by Blender straight from its render buffer: resolution percentage 100, no border,
no compositor, no sequencer. The one later change to a file removes the PNG text chunks, where Cycles records render times; the
pixel chunks are copied byte for byte. --manifest records digests, settings and timings in
out/infiniti-artwork; the images themselves are not committed. It is a prototype renderer setup, not production art.
"""
import argparse
import hashlib
import json
import math
import os
import platform
import struct
import sys
import time
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

import numpy as np

from common import OUT, REPO, digest, write

import o2b_scene as S  # noqa: E402

MANIFEST = OUT / "o2b-proof-manifest-v1.json"
SEED = 0
THREADS = 4
SAMPLES = 48
PASS_SAMPLES = 1
DEPTH_SCALE_M = 400.0
ID_SCALE = 1000.0


def _linear(kelvin):
    """Approximate linear RGB of a black body, for lamp colours."""
    t = kelvin / 100.0
    r = 255 if t <= 66 else 329.7 * (t - 60) ** -0.1332
    g = 99.47 * math.log(t) - 161.12 if t <= 66 else 288.12 * (t - 60) ** -0.0755
    b = 255 if t >= 66 else 0 if t <= 19 else 138.52 * math.log(t - 10) - 305.04
    return [(max(0, min(255, v)) / 255.0) ** 2.2 for v in (r, g, b)]


def _principled(name, colour, rough, metal=0.0, emit=None, strength=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*colour, 1)
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    if emit is not None:
        p.inputs["Emission Color"].default_value = (*emit, 1)
        p.inputs["Emission Strength"].default_value = strength
    return m


def _noisy(mat, base, spread, scale, bump=0.0):
    """Procedural mottling (and fine bump) from object coordinates: no texture file, no third-party asset."""
    t = mat.node_tree
    p = t.nodes["Principled BSDF"]
    coord = t.nodes.new("ShaderNodeNewGeometry")
    n = t.nodes.new("ShaderNodeTexNoise")
    n.inputs["Scale"].default_value = scale
    n.inputs["Detail"].default_value = 6.0
    t.links.new(coord.outputs["Position"], n.inputs["Vector"])
    ramp = t.nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value, ramp.inputs["From Max"].default_value = 0.3, 0.7
    ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = 1 - spread, 1 + spread
    t.links.new(n.outputs["Fac"], ramp.inputs["Value"])
    mix = t.nodes.new("ShaderNodeVectorMath")
    mix.operation = "SCALE"
    mix.inputs[0].default_value = base
    t.links.new(ramp.outputs["Result"], mix.inputs["Scale"])
    t.links.new(mix.outputs["Vector"], p.inputs["Base Color"])
    if bump:
        fine = t.nodes.new("ShaderNodeTexNoise")
        fine.inputs["Scale"].default_value = scale * 40
        t.links.new(coord.outputs["Position"], fine.inputs["Vector"])
        b = t.nodes.new("ShaderNodeBump")
        b.inputs["Strength"].default_value = bump
        b.inputs["Distance"].default_value = 0.01
        t.links.new(fine.outputs["Fac"], b.inputs["Height"])
        t.links.new(b.outputs["Normal"], p.inputs["Normal"])


def _glass():
    """Thin architectural glass: mostly see-through with a Fresnel reflection, so the lit interior reads without refraction noise."""
    m = bpy.data.materials.new("glass")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out = t.nodes.new("ShaderNodeOutputMaterial")
    clear = t.nodes.new("ShaderNodeBsdfTransparent")
    clear.inputs["Color"].default_value = (0.86, 0.92, 0.93, 1)
    gloss = t.nodes.new("ShaderNodeBsdfGlossy")
    gloss.inputs["Roughness"].default_value = 0.02
    fres = t.nodes.new("ShaderNodeFresnel")
    fres.inputs["IOR"].default_value = 1.52
    mix = t.nodes.new("ShaderNodeMixShader")
    t.links.new(fres.outputs["Fac"], mix.inputs["Fac"])
    t.links.new(clear.outputs["BSDF"], mix.inputs[1])
    t.links.new(gloss.outputs["BSDF"], mix.inputs[2])
    t.links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return m


def _node(t, kind, **values):
    n = t.nodes.new(kind)
    for k, v in values.items():
        setattr(n, k, v)
    return n


def _math(t, operation, a, b=None):
    n = _node(t, "ShaderNodeMath", operation=operation)
    for i, v in enumerate((a, b)):
        if v is None:
            continue
        if isinstance(v, (int, float)):
            n.inputs[i].default_value = v
        else:
            t.links.new(v, n.inputs[i])
    return n.outputs["Value"]


def _concrete(light):
    """One dry light-grey concrete: matte, with saw-cut joints on a grid square to the facade, a tone per slab, broad mottling and
    fine grain. The recorded dusk sheen term lowers the roughness only slightly; there is no wet layer and no mirror response."""
    base = (0.46, 0.45, 0.43)
    m = _principled("concrete", base, 0.93 - 0.5 * light["apron_sheen_reflectance"])
    t = m.node_tree
    p = t.nodes["Principled BSDF"]
    p.inputs["Specular IOR Level"].default_value = 0.2
    origin, along, _ = S.facade_frame()
    geo = _node(t, "ShaderNodeNewGeometry")
    mapping = _node(t, "ShaderNodeMapping", vector_type="TEXTURE")
    mapping.inputs["Location"].default_value = (float(origin[0]), float(origin[1]), 0.0)
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, math.atan2(along[1], along[0]))
    t.links.new(geo.outputs["Position"], mapping.inputs["Vector"])
    split = _node(t, "ShaderNodeSeparateXYZ")
    t.links.new(mapping.outputs["Vector"], split.inputs[0])
    pitch = S.CHOICES["joint_pitch_m"]
    cells, lines = [], []
    for axis in ("X", "Y"):
        u = _math(t, "DIVIDE", split.outputs[axis], pitch)
        cells.append(_math(t, "FLOOR", u))
        off = _math(t, "ABSOLUTE", _math(t, "SUBTRACT", _math(t, "FRACT", u), 0.5))
        lines.append(_math(t, "GREATER_THAN", off, 0.5 - 0.011 / pitch))
    joint = _math(t, "MAXIMUM", *lines)
    cell = _node(t, "ShaderNodeCombineXYZ")
    t.links.new(cells[0], cell.inputs["X"])
    t.links.new(cells[1], cell.inputs["Y"])
    tone = _node(t, "ShaderNodeTexWhiteNoise", noise_dimensions="3D")
    t.links.new(cell.outputs["Vector"], tone.inputs["Vector"])
    shade = _math(t, "ADD", 0.955, _math(t, "MULTIPLY", tone.outputs["Value"], 0.09))
    for scale, spread, detail in ((0.16, 0.30, 6.0), (1.1, 0.16, 9.0), (22.0, 0.18, 2.0)):
        noise = _node(t, "ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value, noise.inputs["Detail"].default_value = scale, detail
        t.links.new(geo.outputs["Position"], noise.inputs["Vector"])
        shade = _math(t, "MULTIPLY", shade, _math(t, "ADD", 1.0, _math(t, "MULTIPLY", _math(t, "SUBTRACT", noise.outputs["Fac"], 0.5), spread * 2)))
    shade = _math(t, "MULTIPLY", shade, _math(t, "SUBTRACT", 1.0, _math(t, "MULTIPLY", joint, 0.42)))
    colour = _node(t, "ShaderNodeVectorMath", operation="SCALE")
    colour.inputs[0].default_value = base
    t.links.new(shade, colour.inputs["Scale"])
    t.links.new(colour.outputs["Vector"], p.inputs["Base Color"])
    grain = _node(t, "ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 55.0
    t.links.new(geo.outputs["Position"], grain.inputs["Vector"])
    bump = _node(t, "ShaderNodeBump")
    bump.inputs["Strength"].default_value, bump.inputs["Distance"].default_value = 0.35, 0.008
    t.links.new(_math(t, "SUBTRACT", grain.outputs["Fac"], _math(t, "MULTIPLY", joint, 0.8)), bump.inputs["Height"])
    t.links.new(bump.outputs["Normal"], p.inputs["Normal"])
    return m


def materials(light):
    warm = _linear(3200)
    wood = _principled("wood", (0.26, 0.13, 0.055), 0.45)
    _noisy(wood, (0.26, 0.13, 0.055), 0.35, 2.2)
    foliage = _principled("foliage", (0.045, 0.105, 0.032), 0.7)
    _noisy(foliage, (0.045, 0.105, 0.032), 0.7, 5.0)
    panel = _principled("panel", (0.50, 0.51, 0.52), 0.42, 0.6)
    _noisy(panel, (0.50, 0.51, 0.52), 0.05, 0.35)
    lamp = light["fixture_strength"]
    return {
        "concrete": _concrete(light), "wood": wood, "foliage": foliage, "glass": _glass(), "panel": panel,
        "joint": _principled("joint", (0.07, 0.07, 0.08), 0.5, 0.5), "coping": _principled("coping", (0.16, 0.165, 0.175), 0.35, 0.8),
        "mullion": _principled("mullion", (0.018, 0.014, 0.01), 0.35, 0.8), "plinth": _principled("plinth", (0.08, 0.082, 0.086), 0.6),
        "portal": _principled("portal", (0.075, 0.072, 0.07), 0.38, 0.6), "dark_glass": _principled("dark_glass", (0.015, 0.022, 0.03), 0.06, 0.0),
        "blank_panel": _principled("blank_panel", (0.56, 0.57, 0.58), 0.35, 0.6), "canopy": _principled("canopy", (0.42, 0.28, 0.16), 0.4, 0.4),
        "soil": _principled("soil", (0.05, 0.04, 0.03), 0.95),
        "interior_floor": _principled("interior_floor", (0.55, 0.52, 0.47), 0.16),
        "interior_ceiling": _principled("interior_ceiling", (0.75, 0.73, 0.69), 0.8),
        "interior_wall": _principled("interior_wall", (0.62, 0.57, 0.5), 0.7),
        "column": _principled("column", (0.7, 0.68, 0.64), 0.5), "bay": _principled("bay", (0.16, 0.13, 0.1), 0.5),
        "lounge": _principled("lounge", (0.05, 0.05, 0.055), 0.7),
        "ceiling_light": _principled("ceiling_light", (0.8, 0.78, 0.72), 0.5, emit=warm, strength=light["interior_strength"]),
        "downlight": _principled("downlight", (0.5, 0.5, 0.5), 0.5, emit=warm, strength=light["downlight_strength"]),
        "uplight": _principled("uplight", (0.12, 0.12, 0.12), 0.4, emit=warm, strength=lamp),
        "bollard_lamp": _principled("bollard_lamp", (0.6, 0.6, 0.58), 0.3, emit=warm, strength=lamp),
        "proxy": _principled("proxy", (0.18, 0.18, 0.18), 0.55), "marker": _principled("marker", (0.02, 0.02, 0.02), 0.6),
    }


def _ramp(t, fac, stops):
    ramp = _node(t, "ShaderNodeValToRGB")
    elements = ramp.color_ramp.elements
    while len(elements) < len(stops):
        elements.new(0.5)
    for element, (position, colour) in zip(elements, stops):
        element.position, element.color = position, (*colour, 1)
    t.links.new(fac, ramp.inputs["Fac"])
    return ramp.outputs["Color"]


def _blend(t, fac, a, b):
    """a*(1-fac) + b*fac for colours; a and b are sockets or RGB tuples."""
    mix = _node(t, "ShaderNodeMix", data_type="RGBA")
    t.links.new(fac, mix.inputs["Factor"])
    for socket, v in ((mix.inputs[6], a), (mix.inputs[7], b)):
        if isinstance(v, tuple):
            socket.default_value = (*v, 1)
        else:
            t.links.new(v, socket)
    return mix.outputs[2]


def _world(light):
    """The sky as the camera and glass see it (gradient, thin cloud, a distant hazy tree line on the horizon) and, separately, the
    near-neutral sky that lights the scene."""
    w = bpy.data.worlds.new("sky")
    bpy.context.scene.world = w
    w.use_nodes = True
    t = w.node_tree
    bg = t.nodes["Background"]
    coord = _node(t, "ShaderNodeTexCoord")
    split = _node(t, "ShaderNodeSeparateXYZ")
    t.links.new(coord.outputs["Generated"], split.inputs[0])
    view = _ramp(t, split.outputs["Z"], light["sky_view"])
    stretch = _node(t, "ShaderNodeMapping")
    stretch.inputs["Scale"].default_value = (1.0, 1.0, 9.0)
    t.links.new(coord.outputs["Generated"], stretch.inputs["Vector"])
    cloud = _node(t, "ShaderNodeTexNoise")
    cloud.inputs["Scale"].default_value, cloud.inputs["Detail"].default_value, cloud.inputs["Roughness"].default_value = 3.2, 9.0, 0.62
    t.links.new(stretch.outputs["Vector"], cloud.inputs["Vector"])
    amount = _math(t, "MULTIPLY", _math(t, "MINIMUM", _math(t, "MAXIMUM", _math(t, "MULTIPLY", _math(t, "SUBTRACT", cloud.outputs["Fac"], 0.48), 4.0), 0.0), 1.0),
                   light["cloud"])
    top = light["sky_view"][1][1]
    view = _blend(t, amount, view, tuple(min(1.0, c * 1.25 + 0.06) for c in top))
    height = []
    for scale, size in ((55.0, 0.007), (230.0, 0.0045)):
        noise = _node(t, "ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value, noise.inputs["Detail"].default_value = scale, 4.0
        flat = _node(t, "ShaderNodeVectorMath", operation="MULTIPLY")
        flat.inputs[1].default_value = (1.0, 1.0, 0.0)
        t.links.new(coord.outputs["Generated"], flat.inputs[0])
        t.links.new(flat.outputs["Vector"], noise.inputs["Vector"])
        height.append(_math(t, "MULTIPLY", _math(t, "MAXIMUM", _math(t, "SUBTRACT", noise.outputs["Fac"], 0.34), 0.0), size * 2.4))
    crown = _math(t, "ADD", *height)
    leaf = _node(t, "ShaderNodeTexNoise")
    leaf.inputs["Scale"].default_value, leaf.inputs["Detail"].default_value = 520.0, 5.0
    t.links.new(coord.outputs["Generated"], leaf.inputs["Vector"])
    crown = _math(t, "ADD", crown, _math(t, "MULTIPLY", _math(t, "SUBTRACT", leaf.outputs["Fac"], 0.5), 0.005))
    trees = _math(t, "LESS_THAN", split.outputs["Z"], crown)
    haze = light["sky_view"][0][1]
    foliage = tuple(a * (1 - light["haze"]) + b * light["haze"] for a, b in zip(light["treeline"], haze))
    shade = _node(t, "ShaderNodeVectorMath", operation="SCALE")
    shade.inputs[0].default_value = foliage
    t.links.new(_math(t, "ADD", 0.35, _math(t, "MULTIPLY", leaf.outputs["Fac"], 1.3)), shade.inputs["Scale"])
    view = _blend(t, trees, view, shade.outputs["Vector"])
    fill = _ramp(t, split.outputs["Z"], light["sky_fill"])
    path = _node(t, "ShaderNodeLightPath")
    seen = _math(t, "MAXIMUM", path.outputs["Is Camera Ray"], path.outputs["Is Glossy Ray"])
    t.links.new(_blend(t, seen, fill, view), bg.inputs["Color"])
    bg.inputs["Strength"].default_value = light["sky_strength"]


def _area(name, at, toward, watts, colour, size):
    lamp = bpy.data.lights.new(name, "AREA")
    lamp.energy, lamp.color, lamp.size = watts, colour, size
    ob = bpy.data.objects.new(name, lamp)
    ob.location = tuple(float(v) for v in at)
    ob.rotation_euler = Vector(tuple(float(v) for v in toward)).to_track_quat("-Z", "Y").to_euler()
    ob.visible_camera = False
    bpy.context.scene.collection.objects.link(ob)


def _lamps(light):
    """Lamps only (no geometry): showroom fill, facade grazers, and soft forecourt floodlights standing outside every frame."""
    base, along, out = S.facade_frame()
    el = S.spec()["master"]["geometry"]["elements"]
    warm, neutral = _linear(3200), _linear(5600)

    def at(a, z, d):
        return base + a * along + np.array([0.0, 0.0, z]) + d * out

    if light["interior_lamp_w"]:
        g0, g1 = el["glazing"]["s"]
        for i, a in enumerate(np.arange(g0 + 3.0, g1, 6.4)):
            for j, d in enumerate((-4.5, -12.5)):
                _area(f"showroom_{i}_{j}", at(a, 5.6, d), (0, 0, -1), light["interior_lamp_w"], warm, 2.0)
    if light["facade_lamp_w"]:
        for k in ("wing_left", "wing_right"):
            s0, s1 = el[k]["s"]
            for i, a in enumerate(np.arange(s0 + 1.25, s1, 2.5)):
                _area(f"grazer_{k}_{i}", at(a, 0.45, 0.5), (0, 0, 1) - 0.25 * out, light["facade_lamp_w"], warm, 0.25)
    if light["site_lamp_w"]:
        for i, a in enumerate(np.arange(0.0, 57.0, 11.2)):
            _area(f"site_{i}", at(a, 9.5, 16.0), (0, 0, -1) - 0.35 * out, light["site_lamp_w"] * 0.6, neutral, 3.0)
        for i, (x, y) in enumerate(((11.0, 9.0), (13.0, -11.0), (-9.0, 13.0), (-14.0, -12.0), (-34.0, 2.0), (-62.0, -6.0), (24.0, 2.0))):
            _area(f"forecourt_{i}", (x, y, 11.0), (0, 0, -1), light["site_lamp_w"] * (0.35 if i < 4 else 1.0), neutral, 6.0)


def _camera(cam, size):
    """Level camera; the principal point moves by lens shift only. Blender's shift is in sensor widths and moves the window, so the
    horizontal sign flips; the vertical shift is converted from a fraction of the height to a fraction of the width."""
    data = bpy.data.cameras.new("cam")
    data.lens, data.sensor_width, data.sensor_fit = cam["focal_mm"], S.SENSOR_WIDTH_MM, "HORIZONTAL"
    data.shift_x = -cam["shift_x"]
    data.shift_y = cam["shift_y"] * size[1] / size[0]
    data.clip_start, data.clip_end = 0.1, 2000.0
    ob = bpy.data.objects.new("cam", data)
    bpy.context.scene.collection.objects.link(ob)
    az = math.radians(cam["azimuth_deg"])
    ob.location = (cam["distance_m"] * math.cos(az), cam["distance_m"] * math.sin(az), cam["camera_height_m"])
    ob.rotation_euler = (math.radians(90), 0.0, math.atan2(-ob.location.y, -ob.location.x) - math.radians(90))
    bpy.context.scene.camera = ob
    return ob


def check_camera(ob, cam, size):
    """Largest difference in pixels between Blender's projection and the repository's pinhole, over points around the scene."""
    pts = [(x, y, z) for x in (-80.0, -20.0, -2.5, 2.5) for y in (-30.0, 0.0, 30.0) for z in (0.0, 1.8, 7.6)]
    bpy.context.view_layer.update()
    _, R, c = S.V.posed_matrices(cam, *size)
    pts = [p for p in pts if (np.array(p) - c) @ R[2] > 1.0]
    if len(pts) < 20:
        raise AssertionError("too few points in front of the camera to check it")
    ours = S.V.posed_project(cam, np.array(pts), *size)
    worst = 0.0
    for p, (u, v) in zip(pts, ours):
        q = world_to_camera_view(bpy.context.scene, ob, Vector(p))
        worst = max(worst, abs(q.x * size[0] - u), abs((1 - q.y) * size[1] - v))
    return worst


def scene_fingerprint():
    """Digest of every mesh (transform, vertices, polygons) and camera (transform, lens, shift) in the built Blender scene.
    Lamps, materials and the sky are lighting and are left out on purpose."""
    bpy.context.view_layer.update()
    rows = []
    for ob in sorted(bpy.context.scene.collection.all_objects, key=lambda o: o.name):
        if ob.type == "LIGHT":
            continue
        row = [ob.name, ob.type, [round(float(v), 6) for r in ob.matrix_world for v in r]]
        if ob.type == "MESH":
            row.append([[round(float(c), 6) for c in v.co] for v in ob.data.vertices])
            row.append([list(p.vertices) for p in ob.data.polygons])
        elif ob.type == "CAMERA":
            d = ob.data
            row.append([d.type, d.sensor_fit] + [round(float(v), 8) for v in (d.lens, d.sensor_width, d.shift_x, d.shift_y)])
        rows.append(row)
    return digest(rows)


def build(variant, placement_key, vehicle, size=S.SIZE):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = S.spec()
    light, cam = S.lighting(variant, s), S.camera(placement_key, s)
    mats = materials(light)
    mesh_list = S.meshes(s, vehicle)
    for index, m in enumerate(mesh_list, 1):
        data = bpy.data.meshes.new(m["name"])
        data.from_pydata(m["verts"], [], [tuple(f) for f in m["faces"]])
        data.materials.append(mats[m["material"]])
        ob = bpy.data.objects.new(m["name"], data)
        ob.pass_index = index
        bpy.context.scene.collection.objects.link(ob)
    _world(light)
    _lamps(light)
    if light["sun_strength"]:
        sun = bpy.data.lights.new("sun", "SUN")
        sun.energy, sun.color, sun.angle = light["sun_strength"], _linear(light["colour_temperature_k"]["sun"]), math.radians(light["sun_angle_deg"])
        ob = bpy.data.objects.new("sun", sun)
        el, az = math.radians(light["sun_elevation_deg"]), math.radians(light["sun_azimuth_deg"])
        ob.rotation_euler = Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))).to_track_quat("Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(ob)
    return light, cam, _camera(cam, size), mesh_list


def settings(samples, size):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples, sc.cycles.seed = samples, SEED
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.max_bounces = 6
    sc.cycles.sample_clamp_indirect = 6.0
    sc.render.threads_mode, sc.render.threads = "FIXED", THREADS
    r = sc.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = size[0], size[1], 100
    r.use_border = r.use_crop_to_border = r.use_compositing = r.use_sequencer = False
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.film_transparent = False
    for name in dir(r):
        if name.startswith("use_stamp"):
            setattr(r, name, False)


def assert_native(size):
    if tuple(size) not in S.CANVASES:
        raise AssertionError(f"not a recorded canvas: {size}")
    r = bpy.context.scene.render
    state = (r.resolution_x, r.resolution_y, r.resolution_percentage, r.use_border, r.use_compositing, r.use_sequencer)
    if state != (size[0], size[1], 100, False, False, False):
        raise AssertionError(f"not a native render setup: {state}")


def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError("not a PNG")
    return list(struct.unpack(">II", data[16:24]))


def _write(path, size):
    assert_native(size)
    bpy.context.scene.render.filepath = str(path)
    start = time.time()
    bpy.ops.render.render(write_still=True)
    seconds = time.time() - start
    Path(path).write_bytes(S.without_text_chunks(Path(path).read_bytes()))
    return seconds


def render_frame(variant, key, vehicle, samples, out, size):
    light, cam, ob, _ = build(variant, key, vehicle, size)
    settings(samples, size)
    sc = bpy.context.scene
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = "OPENIMAGEDENOISE"
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.exposure = light["exposure"]
    error = check_camera(ob, cam, size)
    if error > 0.05:
        raise AssertionError(f"Blender camera differs from the repository pinhole by {error:.3f} px")
    fingerprint = scene_fingerprint()
    seconds = _write(out, size)
    return seconds, error, fingerprint


def render_pass(variant, key, vehicle, out, size):
    """Object ids and depth from the same built scene, every surface replaced by an emitter, one sample at the pixel centre."""
    _, _, _, mesh_list = build(variant, key, vehicle, size)
    settings(PASS_SAMPLES, size)
    m = bpy.data.materials.new("pass")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out_node, emit = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeEmission")
    info, view = t.nodes.new("ShaderNodeObjectInfo"), t.nodes.new("ShaderNodeCameraData")
    rgb = t.nodes.new("ShaderNodeCombineColor")
    for source, socket, divisor, target in ((info, "Object Index", ID_SCALE, "Red"), (view, "View Z Depth", DEPTH_SCALE_M, "Green")):
        div = t.nodes.new("ShaderNodeMath")
        div.operation = "DIVIDE"
        div.inputs[1].default_value = divisor
        t.links.new(source.outputs[socket], div.inputs[0])
        t.links.new(div.outputs["Value"], rgb.inputs[target])
    t.links.new(rgb.outputs["Color"], emit.inputs["Color"])
    t.links.new(emit.outputs["Emission"], out_node.inputs["Surface"])
    bpy.context.view_layer.material_override = m
    sc = bpy.context.scene
    sc.world.node_tree.nodes.clear()
    sc.cycles.use_denoising = False
    sc.cycles.filter_width = 0.01
    sc.render.dither_intensity = 0.0
    sc.view_settings.view_transform = "Raw"
    sc.view_settings.exposure = 0.0
    sc.render.image_settings.color_depth = "16"
    seconds = _write(out, size)
    return seconds, mesh_list


def agreement(path, key, vehicle, size):
    """Share of pixels where Blender's object ids equal the numpy rasterizer's. Reads a copy of the pass; changes no image."""
    img = bpy.data.images.load(str(path))
    img.colorspace_settings.name = "Non-Color"
    px = np.empty(size[0] * size[1] * img.channels, np.float32)
    img.pixels.foreach_get(px)
    ids = np.rint(px.reshape(size[1], size[0], img.channels)[::-1, :, 0] * ID_SCALE).astype(np.uint16)
    ours, _ = S.rasterize(S.meshes(S.spec(), vehicle), S.camera(key), size)
    return float((ids == ours).mean())


def apron_rgb(path, size):
    """Mean 8-bit colour of the bottom ninth of the rows (open apron in every frame), read from the written file."""
    img = bpy.data.images.load(str(path))
    img.colorspace_settings.name = "Non-Color"
    px = np.empty(size[0] * size[1] * img.channels, np.float32)
    img.pixels.foreach_get(px)
    low = px.reshape(size[1], size[0], img.channels)[:size[1] // 9, :, :3]
    return [int(round(float(v) * 255)) for v in low.reshape(-1, 3).mean(axis=0)]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def frame_set():
    """[(group, file name, frame name, variant, placement, key, vehicle, size)] in render order."""
    out = [("frames", f"{v}-{p}-{'proxy' if veh else 'empty'}", v, p, k, veh, S.SIZE)
           for veh in (False, True) for p, k in S.PLACEMENTS for v in S.VARIANTS]
    out += [("calibration_frames", f"{v}-{p}-empty", v, p, k, False, S.CALIBRATION_SIZE) for p, k in S.PLACEMENTS for v in S.VARIANTS]
    return [(g, f"private-calibration-{n}-{z[0]}x{z[1]}" if g == "calibration_frames" else n, n, v, p, k, veh, z) for g, n, v, p, k, veh, z in out]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=SAMPLES)
    ap.add_argument("--frames", nargs="*", help="file names without .png")
    ap.add_argument("--manifest", action="store_true")
    ap.add_argument("--recheck", action="store_true", help="render --frames again and record whether the bytes equal the manifest's")
    a = ap.parse_args(argv)
    out = Path(a.out).resolve()
    if REPO in out.parents or out == REPO:
        raise SystemExit("images are not written into the repository")
    out.mkdir(parents=True, exist_ok=True)
    if a.recheck and (a.manifest or not a.frames):
        raise SystemExit("--recheck takes --frames and not --manifest")
    if a.manifest and a.frames:
        raise SystemExit("the manifest records a full run only")
    unknown = set(a.frames or []) - {f[1] for f in frame_set()}
    if unknown:
        raise SystemExit(f"no such frame: {sorted(unknown)}")
    recorded = json.loads(MANIFEST.read_text()) if a.recheck else None
    if recorded and a.samples != recorded["renderer"]["samples"]:
        raise SystemExit("--recheck renders with the recorded sample count")
    done = {"frames": {}, "calibration_frames": {}}
    for group, stem, name, variant, placement, key, vehicle, size in frame_set():
        if a.frames and stem not in a.frames:
            continue
        path = out / f"{stem}.png"
        seconds, error, fingerprint = render_frame(variant, key, vehicle, a.samples, path, size)
        geo = out / f"{stem}.geometry.png"
        _, mesh_list = render_pass(variant, key, vehicle, geo, size)
        f = {"lighting": variant, "placement": placement, "vehicle_proxy": vehicle, "size": png_size(path.read_bytes()),
             "file": path.name, "sha256": sha(path), "bytes": path.stat().st_size, "render_seconds": round(seconds, 1),
             "geometry_pass_sha256": sha(geo), "geometry_sha256": S.geometry_sha256(mesh_list, S.camera(key)),
             "scene_objects_sha256": fingerprint, "numpy_raster_agreement": round(agreement(geo, key, vehicle, size), 6),
             "camera_error_px": round(error, 5), "apron_mean_rgb": apron_rgb(path, size)}
        done[group][name] = f
        print(stem, json.dumps(f), flush=True)
        twin = done[group].get(name.replace(variant, "daylight", 1)) if variant == "dusk" else None
        for k in ("geometry_pass_sha256", "scene_objects_sha256"):
            if twin and twin[k] != f[k]:
                raise AssertionError(f"{stem}: {k} differs between daylight and dusk")
    if recorded:
        recorded["repeat_run"] = {}
        for group, frames in done.items():
            for name, f in sorted(frames.items()):
                key = name if group == "frames" else f"calibration:{name}"
                recorded["repeat_run"][key] = {"image_identical": f["sha256"] == recorded[group][name]["sha256"],
                                               "geometry_pass_identical": f["geometry_pass_sha256"] == recorded[group][name]["geometry_pass_sha256"]}
        recorded.pop("manifest_sha256")
        recorded["manifest_sha256"] = digest(recorded)
        write(MANIFEST, recorded)
        print("repeat run recorded", json.dumps(recorded["repeat_run"]))
    if a.manifest:
        body = {"schema": "mp-o2b-proof-manifest-v1", "status": "prototype evidence; not production art, not reviewed, not approved",
                "renderer": {"engine": "Blender Cycles (bpy module)", "version": bpy.app.version_string, "device": "CPU", "samples": a.samples,
                             "seed": SEED, "threads": THREADS, "adaptive_sampling": False, "denoiser": "OpenImageDenoise",
                             "view_transform": "AgX", "machine": platform.machine(), "logical_cpus": os.cpu_count()},
                "resolution": {"size": list(S.SIZE), "private_calibration_size": list(S.CALIBRATION_SIZE), "percentage": 100, "border": False,
                               "compositor": False, "sequencer": False},
                "camera": {k: S.camera(k) for _, k in S.PLACEMENTS}, "sensor_width_mm": S.SENSOR_WIDTH_MM,
                "proxy_dimensions_m": S.proxy_dimensions(), "modelling_choices": S.CHOICES,
                "architecture_extent_px": S.building_extent(), "frames": done["frames"], "calibration_frames": done["calibration_frames"],
                "calibration_use": "private calibration, never customer-facing",
                "images_committed": False, "reproducibility": "repeat_run records a second run on this machine; byte identity across machines is not shown"}
        body["manifest_sha256"] = digest(body)
        write(MANIFEST, body)
        print("manifest written")
    return 0


if __name__ == "__main__":
    sys.exit(main())

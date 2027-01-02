"""O2b prototype: render the o2b_scene with Blender Cycles (the bpy module) on the CPU. A manual step, never run by CI.

    python3.11 -m venv <dir> && <dir>/bin/pip install bpy==5.0.1 Pillow==11.3.0
    <dir>/bin/python o2b_render.py --out <image dir> [--samples N] [--frames NAME ...] [--manifest]

The frame is rendered at 1920x1080 and written by Blender straight from its render buffer: resolution percentage 100, no border,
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
SAMPLES = 64
PASS_SAMPLES = 1
DEPTH_SCALE_M = 400.0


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


def materials(light):
    warm = _linear(light["colour_temperature_k"].get("facade", 3200))
    day = light["kind"] != "dusk"
    # The owner's ground decision: one dry light-grey concrete; dusk adds only a sheen term (reflectance 0.18 against 0.06).
    concrete = _principled("concrete", (0.42, 0.41, 0.39), 0.9 - 2.0 * light["apron_sheen_reflectance"])
    _noisy(concrete, (0.42, 0.41, 0.39), 0.16, 0.45, bump=0.25)
    wood = _principled("wood", (0.24, 0.12, 0.05), 0.45)
    _noisy(wood, (0.24, 0.12, 0.05), 0.35, 2.2)
    foliage = _principled("foliage", (0.035, 0.085, 0.03), 0.8)
    _noisy(foliage, (0.035, 0.085, 0.03), 0.6, 9.0, bump=1.0)
    return {
        "concrete": concrete, "wood": wood, "foliage": foliage, "glass": _glass(),
        "panel": _principled("panel", (0.46, 0.47, 0.49), 0.38, 0.75), "joint": _principled("joint", (0.08, 0.08, 0.09), 0.5, 0.5),
        "coping": _principled("coping", (0.3, 0.31, 0.33), 0.4, 0.8), "mullion": _principled("mullion", (0.018, 0.014, 0.01), 0.35, 0.8),
        "blank_panel": _principled("blank_panel", (0.52, 0.53, 0.55), 0.35, 0.7), "canopy": _principled("canopy", (0.45, 0.3, 0.17), 0.4, 0.4),
        "soil": _principled("soil", (0.05, 0.04, 0.03), 0.95),
        "interior_floor": _principled("interior_floor", (0.55, 0.52, 0.47), 0.25),
        "interior_ceiling": _principled("interior_ceiling", (0.75, 0.73, 0.69), 0.8),
        "interior_wall": _principled("interior_wall", (0.62, 0.57, 0.5), 0.7, emit=warm, strength=0.06 if day else 0.5),
        "ceiling_light": _principled("ceiling_light", (0.8, 0.78, 0.72), 0.5, emit=warm, strength=light["interior_strength"]),
        "downlight": _principled("downlight", (0.5, 0.5, 0.5), 0.5, emit=warm, strength=light["downlight_strength"]),
        "proxy": _principled("proxy", (0.18, 0.18, 0.18), 0.55), "marker": _principled("marker", (0.02, 0.02, 0.02), 0.6),
    }


def _world(light):
    w = bpy.data.worlds.new("sky")
    bpy.context.scene.world = w
    w.use_nodes = True
    t = w.node_tree
    bg = t.nodes["Background"]
    coord = t.nodes.new("ShaderNodeTexCoord")
    split = t.nodes.new("ShaderNodeSeparateXYZ")
    t.links.new(coord.outputs["Generated"], split.inputs[0])
    ramp = t.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position, ramp.color_ramp.elements[0].color = 0.0, (*light["sky_horizon"], 1)
    ramp.color_ramp.elements[1].position, ramp.color_ramp.elements[1].color = 0.45, (*light["sky_zenith"], 1)
    t.links.new(split.outputs["Z"], ramp.inputs["Fac"])
    t.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = light["sky_strength"]


def _camera(cam):
    """Level camera; the principal point moves by lens shift only. Blender's shift is in sensor widths and moves the window, so the
    horizontal sign flips; the vertical shift is converted from a fraction of the height to a fraction of the width."""
    data = bpy.data.cameras.new("cam")
    data.lens, data.sensor_width, data.sensor_fit = cam["focal_mm"], S.SENSOR_WIDTH_MM, "HORIZONTAL"
    data.shift_x = -cam["shift_x"]
    data.shift_y = cam["shift_y"] * S.SIZE[1] / S.SIZE[0]
    data.clip_start, data.clip_end = 0.1, 2000.0
    ob = bpy.data.objects.new("cam", data)
    bpy.context.scene.collection.objects.link(ob)
    az = math.radians(cam["azimuth_deg"])
    ob.location = (cam["distance_m"] * math.cos(az), cam["distance_m"] * math.sin(az), cam["camera_height_m"])
    ob.rotation_euler = (math.radians(90), 0.0, math.atan2(-ob.location.y, -ob.location.x) - math.radians(90))
    bpy.context.scene.camera = ob
    return ob


def check_camera(ob, cam):
    """Largest difference in pixels between Blender's projection and the repository's pinhole, over points around the scene."""
    pts = [(x, y, z) for x in (-80.0, -20.0, -2.5, 2.5) for y in (-30.0, 0.0, 30.0) for z in (0.0, 1.8, 7.6)]
    bpy.context.view_layer.update()
    _, R, c = S.V.posed_matrices(cam, *S.SIZE)
    pts = [p for p in pts if (np.array(p) - c) @ R[2] > 1.0]
    if len(pts) < 20:
        raise AssertionError("too few points in front of the camera to check it")
    ours = S.V.posed_project(cam, np.array(pts), *S.SIZE)
    worst = 0.0
    for p, (u, v) in zip(pts, ours):
        q = world_to_camera_view(bpy.context.scene, ob, Vector(p))
        worst = max(worst, abs(q.x * S.SIZE[0] - u), abs((1 - q.y) * S.SIZE[1] - v))
    return worst


def build(variant, placement_key, vehicle):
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
    if light["sun_strength"]:
        sun = bpy.data.lights.new("sun", "SUN")
        sun.energy, sun.color, sun.angle = light["sun_strength"], _linear(light["colour_temperature_k"]["sun"]), math.radians(0.53)
        ob = bpy.data.objects.new("sun", sun)
        el, az = math.radians(light["sun_elevation_deg"]), math.radians(light["sun_azimuth_deg"])
        ob.rotation_euler = Vector((math.cos(el) * math.cos(az), math.cos(el) * math.sin(az), math.sin(el))).to_track_quat("Z", "Y").to_euler()
        bpy.context.scene.collection.objects.link(ob)
    return light, cam, _camera(cam), mesh_list


def settings(samples):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples, sc.cycles.seed = samples, SEED
    sc.cycles.use_adaptive_sampling = False
    sc.cycles.max_bounces = 6
    sc.render.threads_mode, sc.render.threads = "FIXED", THREADS
    r = sc.render
    r.resolution_x, r.resolution_y, r.resolution_percentage = S.SIZE[0], S.SIZE[1], 100
    r.use_border = r.use_crop_to_border = r.use_compositing = r.use_sequencer = False
    r.image_settings.file_format = "PNG"
    r.image_settings.color_mode = "RGB"
    r.film_transparent = False
    for name in dir(r):
        if name.startswith("use_stamp"):
            setattr(r, name, False)


def assert_native():
    r = bpy.context.scene.render
    state = (r.resolution_x, r.resolution_y, r.resolution_percentage, r.use_border, r.use_compositing, r.use_sequencer)
    if state != (S.SIZE[0], S.SIZE[1], 100, False, False, False):
        raise AssertionError(f"not a native render setup: {state}")


def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError("not a PNG")
    return list(struct.unpack(">II", data[16:24]))


def _write(path):
    assert_native()
    bpy.context.scene.render.filepath = str(path)
    start = time.time()
    bpy.ops.render.render(write_still=True)
    seconds = time.time() - start
    Path(path).write_bytes(S.without_text_chunks(Path(path).read_bytes()))
    return seconds


def render_frame(variant, placement, key, vehicle, samples, out):
    light, cam, ob, _ = build(variant, key, vehicle)
    settings(samples)
    sc = bpy.context.scene
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = "OPENIMAGEDENOISE"
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.exposure = light["exposure"]
    error = check_camera(ob, cam)
    if error > 0.05:
        raise AssertionError(f"Blender camera differs from the repository pinhole by {error:.3f} px")
    seconds = _write(out)
    return seconds, error


def render_pass(variant, key, vehicle, out):
    """Object ids and depth from the same built scene, every surface replaced by an emitter, one sample at the pixel centre."""
    _, _, _, mesh_list = build(variant, key, vehicle)
    settings(PASS_SAMPLES)
    m = bpy.data.materials.new("pass")
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out_node, emit = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeEmission")
    info, view = t.nodes.new("ShaderNodeObjectInfo"), t.nodes.new("ShaderNodeCameraData")
    rgb = t.nodes.new("ShaderNodeCombineColor")
    for source, socket, divisor, target in ((info, "Object Index", 255.0, "Red"), (view, "View Z Depth", DEPTH_SCALE_M, "Green")):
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
    seconds = _write(out)
    return seconds, mesh_list


def agreement(path, key, vehicle):
    """Share of pixels where Blender's object ids equal the numpy rasterizer's. Reads a copy of the pass; changes no image."""
    img = bpy.data.images.load(str(path))
    img.colorspace_settings.name = "Non-Color"
    px = np.empty(S.SIZE[0] * S.SIZE[1] * img.channels, np.float32)
    img.pixels.foreach_get(px)
    ids = np.rint(px.reshape(S.SIZE[1], S.SIZE[0], img.channels)[::-1, :, 0] * 255).astype(np.uint16)
    ours, _ = S.rasterize(S.meshes(S.spec(), vehicle), S.camera(key))
    return float((ids == ours).mean())


def apron_rgb(path):
    """Mean 8-bit colour of the bottom 120 rows (open apron in every frame), read from the written file."""
    img = bpy.data.images.load(str(path))
    img.colorspace_settings.name = "Non-Color"
    px = np.empty(S.SIZE[0] * S.SIZE[1] * img.channels, np.float32)
    img.pixels.foreach_get(px)
    low = px.reshape(S.SIZE[1], S.SIZE[0], img.channels)[:120, :, :3]
    return [int(round(float(v) * 255)) for v in low.reshape(-1, 3).mean(axis=0)]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--samples", type=int, default=SAMPLES)
    ap.add_argument("--frames", nargs="*")
    ap.add_argument("--manifest", action="store_true")
    ap.add_argument("--recheck", action="store_true", help="render --frames again and record whether the bytes equal the manifest's")
    a = ap.parse_args(argv)
    out = Path(a.out).resolve()
    if REPO in out.parents or out == REPO:
        raise SystemExit("images are not written into the repository")
    out.mkdir(parents=True, exist_ok=True)
    if a.recheck and (a.manifest or not a.frames):
        raise SystemExit("--recheck takes --frames and not --manifest")
    recorded = json.loads(MANIFEST.read_text()) if a.recheck else None
    if recorded and a.samples != recorded["renderer"]["samples"]:
        raise SystemExit("--recheck renders with the recorded sample count")
    frames = {}
    for vehicle in (False, True):
        for placement, key in S.PLACEMENTS:
            passes = {}
            for variant in S.VARIANTS:
                name = f"{variant}-{placement}-{'proxy' if vehicle else 'empty'}"
                if a.frames and name not in a.frames:
                    continue
                path = out / f"{name}.png"
                seconds, error = render_frame(variant, placement, key, vehicle, a.samples, path)
                geo = out / f"{name}.geometry.png"
                _, mesh_list = render_pass(variant, key, vehicle, geo)
                passes[variant] = sha(geo)
                frames[name] = {"lighting": variant, "placement": placement, "vehicle_proxy": vehicle, "size": png_size(path.read_bytes()),
                                "file": path.name, "sha256": sha(path), "bytes": path.stat().st_size, "render_seconds": round(seconds, 1),
                                "geometry_pass_sha256": passes[variant], "geometry_sha256": S.geometry_sha256(mesh_list, S.camera(key)),
                                "numpy_raster_agreement": round(agreement(geo, key, vehicle), 6), "camera_error_px": round(error, 5), "apron_mean_rgb": apron_rgb(path)}
                print(name, json.dumps(frames[name]), flush=True)
            if len(passes) == 2 and passes["daylight"] != passes["dusk"]:
                raise AssertionError(f"{placement}: the geometry pass differs between daylight and dusk")
    if recorded:
        recorded["repeat_run"] = {name: {"image_identical": f["sha256"] == recorded["frames"][name]["sha256"],
                                         "geometry_pass_identical": f["geometry_pass_sha256"] == recorded["frames"][name]["geometry_pass_sha256"]}
                                  for name, f in sorted(frames.items())}
        recorded.pop("manifest_sha256")
        recorded["manifest_sha256"] = digest(recorded)
        write(MANIFEST, recorded)
        print("repeat run recorded", json.dumps(recorded["repeat_run"]))
    if a.manifest:
        if a.frames:
            raise SystemExit("the manifest records a full run only")
        body = {"schema": "mp-o2b-proof-manifest-v1", "status": "prototype evidence; not production art, not reviewed, not approved",
                "renderer": {"engine": "Blender Cycles (bpy module)", "version": bpy.app.version_string, "device": "CPU", "samples": a.samples,
                             "seed": SEED, "threads": THREADS, "adaptive_sampling": False, "denoiser": "OpenImageDenoise",
                             "view_transform": "AgX", "machine": platform.machine(), "logical_cpus": os.cpu_count()},
                "resolution": {"size": list(S.SIZE), "percentage": 100, "border": False, "compositor": False, "sequencer": False},
                "camera": {k: S.camera(k) for _, k in S.PLACEMENTS}, "sensor_width_mm": S.SENSOR_WIDTH_MM,
                "proxy_dimensions_m": S.proxy_dimensions(), "modelling_choices": S.CHOICES, "frames": frames,
                "images_committed": False, "reproducibility": "repeat_run records a second run on this machine; byte identity across machines is not shown"}
        body["manifest_sha256"] = digest(body)
        write(MANIFEST, body)
        print("manifest written")
    return 0


if __name__ == "__main__":
    sys.exit(main())

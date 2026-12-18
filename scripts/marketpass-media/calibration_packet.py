"""Build the camera calibration evidence and independent review packets for one pilot.

    python3 calibration_packet.py calibration-pilot-qx65-v1.json <reference.webp> <out-dir>

Writes, into out-dir only:
  estimates.json            image estimates for every focal candidate (status estimated)
  virtual-captures.json     the exact virtual scenes for the proposal, with digests
  measurements.json         records in the camera-calibration format: image
                            estimates as image-estimate, virtual values as
                            virtual-reference-capture, all status estimated
                            until an independent reviewer reproduces them
  overlay-<f>mm.png         the fitted scene drawn over the approved reference
  virtual-<profile>.png     the virtual scene at each native profile
  compare.png               reference and virtual scene side by side
  EVIDENCE.md               what was done, what is known, what is only estimated
  INDEPENDENT-REVIEW.md     a separate checklist for a reviewer who did not build it

The reference is checked against the pinned digest before anything is drawn.
Nothing is registered, generated, uploaded or approved.
"""
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image

from virtual_calibration_scene import canonical, estimate_from_reference, render, sha256_text, virtual_capture

FIELDS = {"camera_height_m": "camera_height_m", "camera_yaw_deg": None, "focal_length_mm": "focal_mm", "vehicle_yaw_deg": None}


def file_sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def build(pilot, reference, out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    ref = pilot["reference"]
    if file_sha(reference) != ref["sha256"]:
        raise ValueError("reference does not match its pinned digest")
    with Image.open(reference) as im:
        if im.size != (ref["width"], ref["height"]):
            raise ValueError("reference canvas differs from the pilot record")
    ann = {"reference_sha256": ref["sha256"], "width": ref["width"], "height": ref["height"], "points": pilot["annotation"]["points"]}
    veh = pilot["vehicle"]
    estimates, proofs = [], {}
    for f in pilot["focal_candidates_mm"]:
        init = dict(pilot["init"], focal_mm=f)
        e = estimate_from_reference(ann, veh, init, tuple(pilot["fixed"]))
        e["focal_candidate_mm"] = f
        estimates.append(e)
        name = f"overlay-{f}mm.png"
        proofs[name] = render({"width": ref["width"], "height": ref["height"], "vehicle": veh, "camera": e["params"]}, out / name, reference,
                              f"ESTIMATE {f} mm over approved reference - visual comparison only, not a measurement")
    free = estimate_from_reference(ann, veh, dict(pilot["init"]), tuple(k for k in pilot["fixed"] if k != "focal_mm"))
    sd = free["sigma"].get("focal_mm")
    free_outcome = ("determined" if sd is not None and sd < 5 and 8 <= free["params"]["focal_mm"] <= 400 else "not-determined")
    chosen = next(e for e in estimates if e["focal_candidate_mm"] == pilot["proposal_focal_mm"])
    cam = {k: round(v, 4) for k, v in chosen["params"].items()}
    captures = []
    for prof in pilot["virtual_profiles"]:
        scene = {"profile": prof["id"], "width": prof["width"], "height": prof["height"], "vehicle": veh, "camera": cam}
        cap = virtual_capture(scene)
        name = f"virtual-{prof['id']}.png"
        cap["render_sha256"] = proofs[name] = render(scene, out / name, None, f"VIRTUAL SCENE {prof['id']} {prof['width']}x{prof['height']} - known geometry")
        captures.append(cap)
    same = {"profile": "reference-canvas", "width": ref["width"], "height": ref["height"], "vehicle": veh, "camera": cam}
    render(same, out / "_virtual-reference-canvas.png", None, "VIRTUAL SCENE at reference canvas")
    a, b = Image.open(reference).convert("RGBA"), Image.open(out / "_virtual-reference-canvas.png").convert("RGBA")
    sheet = Image.new("RGBA", (a.width + b.width, a.height), (18, 20, 24, 255))
    sheet.alpha_composite(a, (0, 0)); sheet.alpha_composite(b, (a.width, 0))
    sheet.convert("RGB").save(out / "compare.png", "PNG")
    (out / "_virtual-reference-canvas.png").unlink()
    proofs["compare.png"] = file_sha(out / "compare.png")

    sweep = [(e["focal_candidate_mm"], e["rms_px"]) for e in estimates]
    measurements = [
        {"camera": pilot["camera"], "field": "focal_length_mm", "value": chosen["params"]["focal_mm"], "status": "estimated", "method_kind": "image-estimate",
         "measured_by": "claude", "method": "fixed candidate; the reference does not determine focal length (see sweep)"},
        {"camera": pilot["camera"], "field": "camera_height_m", "value": round(chosen["params"]["camera_height_m"], 3), "status": "estimated", "method_kind": "image-estimate",
         "measured_by": "claude", "method": f"fitted to marked points at {pilot['proposal_focal_mm']} mm; rms {chosen['rms_px']:.1f} px"},
        {"camera": pilot["camera"], "field": "steering_deg", "value": 0, "status": "estimated", "method_kind": "image-estimate", "measured_by": "claude",
         "method": "straight wheels on the approved reference"},
    ]
    for cap in captures:
        measurements.append({"camera": pilot["camera"], "field": "camera_height_m", "value": cap["scene"]["camera"]["camera_height_m"], "status": "estimated",
                             "method_kind": "virtual-reference-capture", "scene_sha256": cap["scene_sha256"], "measured_by": "claude",
                             "method": f"set exactly in the virtual scene for {cap['scene']['profile']}; verifiable only after independent reproduction"})
    write = lambda n, v: (out / n).write_text(json.dumps(v, indent=1) + "\n")
    write("estimates.json", {"free_focal_fit": {**free, "outcome": free_outcome}, "fixed_focal_candidates": estimates})
    write("virtual-captures.json", captures)
    write("measurements.json", measurements)

    src = pilot["vehicle_sources"]
    lines = [f"# Camera calibration evidence: {pilot['camera']} pilot ({pilot['revision']})", "",
             "Status: estimate and virtual proposal. Nothing here is verified or registrable.", "",
             "## What Ken is asked to judge", "",
             f"Whether the virtual scene at {pilot['proposal_focal_mm']} mm (compare.png, virtual-*.png) matches the approved design pose. This is a visual decision; it does not make any number a physical measurement.", "",
             "## Reference", "", f"- {ref['repository']}:{ref['path']}", f"- SHA-256 {ref['sha256']}, {ref['width']}x{ref['height']}", f"- Use: {ref['use']}", "",
             "## Vehicle dimensions and their standing", ""]
    for k, v in src.items():
        lines.append(f"- {k} = {veh[k]}: {v['status']}" + (f" ({v.get('value_in')} in)" if v.get("value_in") else "") + (f"; {v['note']}" if v.get("note") else "") + (f"; {v['source']}" if v.get("source") else ""))
    lines += ["", "## Focal length is not determined by the reference", "",
              f"A fit with focal length free ended at {free['params']['focal_mm']:.0f} mm with 1-sigma {('%.0f mm' % sd) if sd is not None else 'unbounded'} ({free_outcome}): the marked points cannot separate focal length from distance.", "",
              "Each candidate focal length was held fixed and the remaining pose fitted to the marked points. A lower residual at a longer lens is a weak preference, not a measurement.", "",
              "| Focal (mm, 35 mm eq.) | RMS reprojection (px) | Camera height (m) | Distance (m) | Azimuth from head-on (deg) |", "|---|---|---|---|---|"]
    for e in estimates:
        p = e["params"]
        lines.append(f"| {e['focal_candidate_mm']} | {e['rms_px']:.1f} | {p['camera_height_m']:.2f} | {p['distance_m']:.2f} | {p['azimuth_deg']:.1f} |")
    lines += ["", "## Virtual scenes (known geometry)", ""]
    for cap in captures:
        lines.append(f"- {cap['scene']['profile']} {cap['scene']['width']}x{cap['scene']['height']}: scene {cap['scene_sha256']}, capture {cap['capture_sha256']}, render {cap['render_sha256']}, horizon y {cap['horizon_y_px']} px")
    lines += ["", "## Proof files", ""] + [f"- {n}: {h}" for n, h in sorted(proofs.items())]
    lines += ["", "## Not yet established", "",
              "- Front overhang and tyre radius (estimated), body width and track (third-party): need the OEM dimension drawing.",
              "- Ground plane, shadow and reflection for the approved backgrounds: need the background masters' virtual scenes.",
              "- Safe areas per native profile: measured on the virtual captures after the pose is approved.",
              "- The Retail Signature and Sport cameras: same method on their approved references; Sport needs a non-zero steering angle set in the scene.",
              "- Customer Room: held; its camera is independent and is not derived from this pilot."]
    (out / "EVIDENCE.md").write_text("\n".join(lines) + "\n")

    review = [f"# Independent review packet: {pilot['camera']} pilot ({pilot['revision']})", "",
              "For a reviewer who did not build the evidence. Record findings separately; do not edit the evidence.", "",
              "## Reproduce", "",
              "1. Fetch the reference from the repository path above and confirm its SHA-256.",
              f"2. Run `python3 calibration_packet.py calibration-pilot-qx65-v1.json <reference> <new dir>` and confirm every digest below matches.",
              "3. Recompute three projected points of each virtual capture by hand or with your own pinhole code from the scene parameters (35 mm-equivalent focal, 36 mm sensor width, principal point at the canvas centre, vehicle frame +X nose, +Y driver side, +Z up).", "",
              "## Check", "",
              "- [ ] Every cited dimension matches its source; third-party and estimated values are labelled as such.",
              "- [ ] The marked points sit on the tyre contacts and wheel centres they name (overlay files).",
              "- [ ] No image estimate is labelled verified anywhere (measurements.json).",
              "- [ ] The focal sweep shows the focal length is a choice, not a measurement.",
              "- [ ] The virtual scenes use no historical artwork and contain no dealer signage.",
              "- [ ] Customer Room is not derived from this pilot.", "",
              "## Digests to match", ""] + [f"- {n}: {h}" for n, h in sorted(proofs.items())] + [
              f"- estimates.json: {file_sha(out / 'estimates.json')}", f"- virtual-captures.json: {file_sha(out / 'virtual-captures.json')}",
              f"- measurements.json: {file_sha(out / 'measurements.json')}", "",
              "## Outcome", "", "Reviewer name, date and either 'reproduced' or the list of differences. Only a reproduced virtual capture may then be submitted as virtual-reference-capture evidence with this reviewer as the independent reviewer."]
    (out / "INDEPENDENT-REVIEW.md").write_text("\n".join(review) + "\n")
    return {"estimates": estimates, "captures": captures, "proofs": proofs, "sweep": sweep}


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    r = build(json.loads(Path(sys.argv[1]).read_text()), sys.argv[2], sys.argv[3])
    print(json.dumps({"sweep": r["sweep"], "proofs": r["proofs"]}, indent=1))

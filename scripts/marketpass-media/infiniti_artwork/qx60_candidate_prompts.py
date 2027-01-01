"""Candidate MarketPASS prompts for the QX60 pilot: native backgrounds and vehicle images, dusk and daylight, center and right.

Candidates only: not frozen, not approved, read by no dispatch path. They reuse the frozen calibration pair's architecture and
lighting text, the locked camera from the building specification and the shared rules of pilot_prompts.py (whose own frozen file is
Inventory-only and unchanged). A fact no committed document prints is a named {{PLACEHOLDER}}, and a prompt with a placeholder, or
whose transcription is unreviewed, cannot be frozen. Two configurations are on file and the owner has not named one for
MarketPASS, so vehicle prompts exist for both.

    python3 qx60_candidate_prompts.py [--check]
"""
import argparse
import re
import sys

from common import EVIDENCE, OUT, digest, dump, load, rel, write

import building_direction as B  # noqa: E402
import calibration_prompt as CP  # noqa: E402
from pilot_prompts import COMMON_RULES, EMBLEM_INSTRUCTION, OTHER_BRANDS, code_like  # noqa: E402

SCHEMA = "mp-infiniti-qx60-candidate-prompts-v1"
STATUS = "candidate: not frozen, not approved"
JSON_OUT = OUT / "qx60-marketpass-candidate-prompts-v1.json"
STICKERS = EVIDENCE / "sticker-evidence-v1.json"
CANVAS = [1920, 1080]
SERIALS = {"A": "332112", "B": "346379"}
LIGHTINGS = (("daylight", "master"), ("dusk", "dusk"))
PLACEMENTS = (("center", "primary"), ("right", "right"))
PLACEHOLDER = re.compile(r"\{\{([A-Z0-9_]+)\}\}")
PLACEHOLDERS = {
    "BODY_PAINT_NAME": "the manufacturer's colour name as the order guide or an original label prints it for this paint code",
    "ROOF_COLOUR_AND_FINISH": "the order guide entry for the paint code, or the physical vehicle",
    "WHEEL_DESIGN_AND_FINISH": "the order guide or a wheel code label, and an authorized image of that wheel",
    "OEM_EXTERIOR_REFERENCE": "an authorized front three-quarter image of this exact configuration, with written usage rights, pinned by sha256",
}


def _placement(g, key):
    cam = g["camera_solutions"][key]
    share = 50 if key == "primary" else round(50 + (cam["shift_x"] - g["camera_solutions"]["primary"]["shift_x"]) * 100)
    return (f"The vehicle position is centred at {share} percent of the image width from the left; the camera does not move or turn, "
            f"and a horizontal perspective-control lens shift of {round(cam['shift_x'] * 100, 1)} percent of the image width places it there.")


def _camera(g):
    t, fr = g["camera_targets"], g["framing"]
    cam = g["camera_solutions"]["primary"]
    return (f"Camera: {round(t['lens_equivalent_mm'])} mm full-frame-equivalent lens at {t['camera_height_m']} metres above the ground, held level, "
            f"pitch 0 degrees and roll 0 degrees, vertical lines vertical, a vertical lens shift placing the horizon at "
            f"{round(fr['horizon_y_norm'] * 100, 1)} percent of the image height from the top. The camera is {round(cam['distance_m'], 1)} metres from the "
            f"vehicle position, {round(t['yaw_deg_from_head_on'])} degrees off the head-on axis toward the front-left corner of a vehicle facing the left of the frame.")


def background_prompt(spec, key):
    g = spec["geometry"]
    w, h = CANVAS
    return " ".join([
        f"Photorealistic exterior photograph of a contemporary luxury automotive showroom, {w}x{h} pixels.",
        CP.architecture(g), _camera(g), _placement(g, key),
        "The forecourt from the camera to the building is one uniform surface and the vehicle position is completely empty.",
        CP.lighting(spec), "Do not show: " + "; ".join(spec["prohibitions"]) + ".", COMMON_RULES])


def vehicle_facts(record):
    """(text for the prompt, placeholders). Only words printed on the label copy are written out."""
    p = record["printed"]
    title = f"{p['title_year']} INFINITI {p['model']} {p['trim'] if p['trim'] == 'LUXE' else p['trim'].title()} {p['drivetrain']}"
    words = p["exterior"]
    # A label may abbreviate a two-tone paint ("2T ..."): the abbreviation names no colour, so the name stays a placeholder.
    paint = words.title() if re.fullmatch(r"[A-Z]+(?: [A-Z]+)*", words) else "{{BODY_PAINT_NAME}}"
    extras = [o["name"].title() for o in record["options_classified"] if o["class"] == "appearance-affecting"]
    wheels = p.get("standard_wheels") or "20-Inch Aluminum-Alloy Wheels"
    text = [
        f"Vehicle: one {title}.",
        f"Body paint: {paint}. Roof: {{{{ROOF_COLOUR_AND_FINISH}}}}.",
        f"Wheels: {wheels}, design and finish {{{{WHEEL_DESIGN_AND_FINISH}}}}.",
        "Factory items visible on this vehicle: " + ", ".join(x.lower() for x in extras) + ".",
        "Body, lamps, grille, mirrors, roof rails, trim and glass exactly as the authorized reference {{OEM_EXTERIOR_REFERENCE}} shows them; "
        "nothing added, removed or restyled; no licence plate text, no dealer badge.",
    ]
    return " ".join(text)


def vehicle_prompt(spec, key, record):
    g = spec["geometry"]
    w, h = CANVAS
    return " ".join([
        f"Photorealistic vehicle photograph on the attached approved showroom background, {w}x{h} pixels.",
        vehicle_facts(record),
        "Pose: front three-quarter view showing the front and the driver (left) side, nose toward the left of the frame, front wheels pointed "
        f"straight ahead, the vehicle spanning {round(g['framing']['vehicle_width_pct'])} percent of the image width, all four tyres on the ground.",
        _camera(g), _placement(g, key), CP.lighting(spec),
        "Keep the attached background unchanged apart from the vehicle, its contact shadow and its reflections on the dry light-grey concrete.",
        EMBLEM_INSTRUCTION,
        "Do not show: any other vehicle; people; lettering, logos or emblems drawn by the generator; dealer names, prices or signage.",
        COMMON_RULES])


def problems(text):
    """Reasons a candidate prompt breaks the shared rules (empty when it does not)."""
    plain = PLACEHOLDER.sub("", text)
    why = [f"code-like token {t}" for t in code_like(plain)]
    why += [f"another manufacturer named: {m}" for m in OTHER_BRANDS.findall(plain) if m.lower() != "infiniti"]
    why += [f"undeclared placeholder {p}" for p in PLACEHOLDER.findall(text) if p not in PLACEHOLDERS]
    if re.search(r"(?i)asphalt|(?<!no )wet[- ]look|historical|previously generated", plain):
        why.append("names a superseded surface or an old image")
    return why


def freeze_refusals(item):
    """A candidate may be frozen only when nothing is returned."""
    why = [f"placeholder not filled: {p}" for p in sorted(set(PLACEHOLDER.findall(item["prompt"])))]
    if item["transcription_review"] != "complete":
        why.append("the configuration transcription has not been independently reviewed")
    return why


def _item(iid, kind, lighting, placement, prompt, configuration, review, references):
    why = problems(prompt)
    if why:
        raise ValueError(f"{iid}: " + "; ".join(why))
    item = {"id": iid, "kind": kind, "lighting": lighting, "placement": placement, "canvas": CANVAS, "configuration": configuration,
            "status": STATUS, "transcription_review": review, "references": references, "prompt": prompt,
            "prompt_chars": len(prompt), "prompt_sha256": digest(prompt)}
    item["freeze_refusals"] = freeze_refusals(item)
    return item


def build(spec=None, stickers=None):
    spec = spec or load(B.SPEC_OUT)
    owner = (stickers or load(STICKERS))["owner_held"]
    records = {}
    for key, serial in SERIALS.items():
        hits = [r for r in owner if r["structural_reading"]["serial"] == serial]
        if len(hits) != 1:
            raise ValueError(f"expected one owner-held record with serial {serial}")
        records[key] = hits[0]
    items = []
    for lighting, variant in LIGHTINGS:
        v = spec["master" if variant == "master" else "dusk"]
        for placement, key in PLACEMENTS:
            items.append(_item(f"background-{lighting}-{placement}", "background", lighting, placement, background_prompt(v, key), None,
                               "complete", []))
            for c, record in records.items():
                items.append(_item(f"vehicle-{c.lower()}-{lighting}-{placement}", "vehicle", lighting, placement, vehicle_prompt(v, key, record),
                                   c, "complete" if record.get("review") != "independent-review-required" else "required",
                                   ["the approved background of the same lighting and placement", "{{OEM_EXTERIOR_REFERENCE}}",
                                    "never an earlier generated vehicle image"]))
    body = {"schema": SCHEMA, "status": STATUS, "items": sorted(items, key=lambda i: i["id"]),
            "placeholders": PLACEHOLDERS, "geometry_sha256": spec["master"]["geometry_sha256"],
            "configurations": {k: {"serial_suffix": SERIALS[k], "document_sha256": r["document_sha256"]} for k, r in records.items()},
            "source_files": [rel(B.SPEC_OUT), rel(STICKERS)],
            "standing": "candidates for review; not frozen; no attempt, plan or runner reads this file"}
    return {**body, "prompts_sha256": digest(body)}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args(argv)
    text = dump(build())
    if a.check:
        ok = JSON_OUT.exists() and JSON_OUT.read_text() == text
        print("qx60 candidate prompts: " + ("committed output is current" if ok else "stale"))
        return 0 if ok else 1
    write(JSON_OUT, text)
    print(f"qx60 candidate prompts written: {STATUS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

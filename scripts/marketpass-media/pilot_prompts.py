"""Frozen prompts for the 12 pilot items, derived only from the pilot manifest,
the master specifications and what the OEM documents print.

A prompt is part of an item's request identity: it is versioned, digest-pinned
and reviewed before any attempt. It never names an option, paint or model code
(no OEM document for these vehicles maps them yet), a dealer, a person or any
lettering; OEM signage is composited later from authorized vectors. A vehicle
image always takes its batch's approved plate as its first reference; an
approved OEM reference photograph is optional and, when present, second.
"""
import json
import re
import sys
from pathlib import Path

from generation_batch_plan import canonical_digest
from pilot_generation_manifest import OUT as MANIFEST, PREP, build as build_manifest

HERE = Path(__file__).resolve().parent
OUT = HERE / "out" / "pilot-prompts-v1.json"
VERSION = "pilot-prompts-v1"
QUALITY = "high"

# Identical to photographic/emblem_compositor.PROMPT_INSTRUCTION (tested):
# emblems and model lettering are composited afterwards from authorized
# artwork, never drawn by the generator.
EMBLEM_INSTRUCTION = ("Brand emblems and model lettering are rendered as smooth, plain, unmarked shapes in their factory "
                      "positions, sizes and finishes, with no letters, numbers, marks or symbols on them, because authorized "
                      "artwork is applied afterwards.")

COMMON_RULES = ("Photorealistic, as if shot on a full-frame camera; neutral, accurate colour; no people; no text, "
                "letters, numbers, logos, badges added beyond what is described; no watermark; no border; "
                "do not crop, pad or resample: fill the whole canvas.")


def _camera(c):
    return (f"Camera: {c['lens_equivalent_mm']} mm full-frame equivalent lens at {c['camera_height_m']} m above the ground, "
            f"pitch {c['pitch_deg']} degrees, roll {c['roll_deg']} degrees, level horizon; the camera looks at the vehicle position "
            f"from {c['yaw_deg_from_head_on']} degrees off head-on toward the vehicle's front-left corner.")


OTHER_BRANDS = re.compile(r"(?i)\b(hyundai|infiniti|nissan|volkswagen|vw)\b")


def _negatives(master):
    # A negative that names another brand's design can steer the model toward
    # it, so those entries become one generic instruction.
    own = master["oem"]
    keep = [r for r in master["architecture"]["reject"]
            if not any(m.group(1).lower() not in (own, "vw" if own == "volkswagen" else own) for m in OTHER_BRANDS.finditer(r))]
    if len(keep) < len(master["architecture"]["reject"]):
        keep.append("any other manufacturer's facade design")
    return keep


def plate_prompt(master):
    a, l, b = master["architecture"], master["lighting"], master["building"]
    w, h = master["canvas"]
    return " ".join([
        f"Exterior photograph of a car dealership building of the {a['program']} retail design, {w}x{h} pixels.",
        "Match the architecture of the attached authorized reference exactly: " + "; ".join(a["must_include"]) + ".",
        "Do not show: " + "; ".join(_negatives(master)) + ".",
        f"Building pose: {b['pose']}.",
        f"The sign zone is a flat blank fascia panel with no lettering or logo.",
        f"Horizon at {round(master['horizon_y_fraction'] * 100, 1)} percent of the image height from the top.",
        "An empty, clean paved apron in front of the building where a vehicle will later stand; no vehicles anywhere in the image.",
        f"Light: {l['timeOfDay'].replace('-', ' ')}, sun azimuth {l['sunAzimuthDeg']} degrees, elevation {l['sunElevationDeg']} degrees; sky {l['sky']}.",
        "Nothing that must be read sits in the lower-middle area or the top strip of the frame.",
        _camera(master["camera"]),
        COMMON_RULES,
    ])


def vehicle_prompt(v, image):
    s = image["spec"]
    p = v["printed"]
    title = v["title"].title().replace("Awd", "AWD").replace("Infiniti", "INFINITI").replace("Qx60", "QX60").replace("Luxe", "LUXE")
    steer = s["steering"]
    if steer["outer_deg"] == 0:
        pose = "front wheels pointed straight ahead"
    else:
        pose = (f"front wheels turned for a right turn: the driver-side front wheel at {steer['outer_deg']} degrees and the "
                f"passenger-side front wheel at {round(steer['inner_deg'], 1)} degrees, rear wheels straight, body not rotated")
    w, h = s["canvas"]
    return " ".join([
        f"Place one {title} on the empty apron of the attached dealership photograph, {w}x{h} pixels.",
        f"Exterior paint: {p['exterior'].title()}, exactly as the manufacturer's colour of that name; single-tone body.",
        f"Wheels: {p['wheels']} as fitted to this trim at the factory.",
        "Body, lights, grille, trim and glass exactly as this model year and trim are built; nothing added, removed or restyled; "
        "no licence plate text, no dealer badge, no accessories that are not factory-visible.",
        EMBLEM_INSTRUCTION,
        f"Pose: front three-quarter view showing the front and the driver (left) side, the vehicle body square to the building, with {pose}.",
        "Keep the attached dealership photograph unchanged apart from the vehicle, its contact shadow and its reflections; "
        "the vehicle stands on the same ground plane, lit by the same sun, with a soft contact shadow consistent with that sun.",
        _camera(s["camera"]),
        COMMON_RULES,
    ])


# No prompt may carry a string that looks like an OEM code: the codes printed
# on the two pilot documents, any token mixing capitals and digits, and any
# all-capital token, except the names below that the documents print as words.
FORBIDDEN = re.compile(r"\b(84217|QBE|TC7AAL9AWDAS|S3B|NNB|E09|E10|C03|M92|B10|L11|S55|9417)\b")
CODE_SHAPE = re.compile(r"\b(?=[A-Z0-9]*[A-Z])[A-Z0-9]{2,}\b")
ALLOWED_CAPS = {"AWD", "INFINITI", "LUXE", "QX60", "IREDI", "GDSI"}


def code_like(text):
    return sorted({t for t in CODE_SHAPE.findall(text) if t not in ALLOWED_CAPS} | set(FORBIDDEN.findall(text)))


def build(manifest=None):
    manifest = manifest or build_manifest()
    masters = {m["id"]: m for m in json.loads(PREP.read_text())["5_master_specs"]}
    vehicles = {v["vin"]: v for v in manifest["vehicles"]}
    items = []
    for plate in manifest["plates"]:
        text = plate_prompt(masters[plate["generate"]])
        items.append({"id": plate["id"], "kind": "plate", "oem": plate["oem"], "spec_sha256": plate["spec_sha256"],
                      "quality": QUALITY, "references": [{"role": "approved-oem-reference", "what": "authorized rooftop elevation or signage reference"}],
                      "prompt": text})
    for image in manifest["vehicle_images"]:
        v = vehicles[image["spec"]["vin"]]
        text = vehicle_prompt(v, image)
        items.append({"id": image["id"], "kind": "vehicle", "oem": image["oem"], "spec_sha256": image["spec_sha256"],
                      "quality": QUALITY,
                      "references": [{"role": "approved-plate", "what": image["plate_reference"]
                                      + (" (its certified 3:2 crop)" if image["spec"]["canvas"] == [1920, 1280] else " (4:3 master)")},
                                     {"role": "approved-oem-reference", "what": "optional: approved OEM photograph of this trim and paint", "optional": True}],
                      "prompt": text})
    for it in items:
        it["prompt_chars"] = len(it["prompt"])
        it["prompt_sha256"] = canonical_digest(it["prompt"])
        assert 1 <= it["prompt_chars"] <= 32000
        assert not code_like(it["prompt"]), (it["id"], code_like(it["prompt"]))
        assert not any(m.group(1).lower() not in (it["oem"],) for m in OTHER_BRANDS.finditer(it["prompt"])), it["id"]
    body = {"schema": "mp-pilot-prompts-v1", "version": VERSION, "manifest_sha256": manifest["manifest_sha256"],
            "standing": "frozen for review; no attempt may use a prompt whose digest differs from this file", "items": items}
    return {**body, "prompts_sha256": canonical_digest(body)}


def main(argv=None):
    out = build()
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"prompts_sha256": out["prompts_sha256"], "items": len(out["items"]),
                      "max_chars": max(i["prompt_chars"] for i in out["items"])}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

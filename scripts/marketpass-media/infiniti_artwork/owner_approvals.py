"""The owner approvals the QX60 pilot relies on, and checks that the committed files still agree with them.

The 2027-01-01 words are quoted from the owner's directive as relayed to this work; it is not a posted issue comment. Earlier
approvals are cited by the comment id or dated record the repository already holds. Each check takes the parsed input it judges,
so a planted defect can be shown to fail it.
"""
import re

DIRECTIVE = "owner directive 2027-01-01 (relayed to this task; not a posted issue comment)"
APPROVALS = {
    "camera-height": {"record": "owner final photographic handoff 2026-12-17 22:13; owner directive 2026-12-18; " + DIRECTIVE,
                      "words": "Camera height: 0.65 m."},
    "ground-surface": {"record": "issue 239 comment 7858510008 (2026-12-19), recorded in building_direction.DECISIONS; " + DIRECTIVE,
                       "words": "Dry light-gray concrete. Identical daylight and dusk geometry; lighting changes only."},
    "model-order": {"record": DIRECTIVE, "words": "Prioritize: INFINITI QX60. INFINITI QX65. INFINITI QX80."},
    "private-calibration": {"record": "issue 239 comment 7871693720 condition 4; " + DIRECTIVE,
                            "words": "Private calibration: 2560 x 1440, never customer-facing."},
    "no-transformation": {"record": DIRECTIVE, "words": "No cropping, unauthorized resizing, resampling, stretching or substitution."},
}
CAMERA_HEIGHT_M = 0.65
MODEL_ORDER = ("QX60", "QX65", "QX80")
CALIBRATION_ONLY_PROFILE = "mp-ref02-desktop-hidpi"


def camera_problems(authority_text, scene_contract, calibration_spec, packet_source=""):
    why = []
    if "1.10 m" in packet_source:
        why.append("the virtual scene packet text still states 1.10 m")
    rows = [line for line in authority_text.splitlines() if line.startswith("| MarketPASS Signature |")]
    if len(rows) != 1:
        return ["the camera authority note has no single MarketPASS Signature row"]
    heights = re.findall(r"(\d+\.\d+) m,", rows[0])
    if heights != [f"{CAMERA_HEIGHT_M:.2f}"]:
        why.append(f"the camera authority note states {heights} m, approved {CAMERA_HEIGHT_M} m")
    if scene_contract["cameras"]["marketpass-signature"]["design_targets"]["camera_height_m"] != CAMERA_HEIGHT_M:
        why.append("the scene contract camera height is not the approved one")
    cam = next(c for c in calibration_spec["cameras"] if c["id"] == "mp-locked-straight")
    if cam["design_targets"]["camera_height_m"] != CAMERA_HEIGHT_M:
        why.append("the calibration spec camera height is not the approved one")
    return why


def ground_problems(scene_contract):
    why = []
    for k in ("marketpass-angled-dusk", "marketpass-angled-daylight"):
        surface = scene_contract["backgrounds"][k]["reflection"]["surface"]
        if not surface.startswith("dry light-grey concrete") or "asphalt" in surface:
            why.append(f"{k} ground is not the approved dry light-grey concrete: {surface}")
    return why


def order_problems(order_ranks):
    """order_ranks: {name of the list: {model: rank}}."""
    return [f"{name} does not order {', '.join(MODEL_ORDER)}" for name, ranks in sorted(order_ranks.items())
            if tuple(sorted((m for m in ranks if m in MODEL_ORDER), key=ranks.get)) != MODEL_ORDER]


def destination_problems(destinations):
    return ["a private calibration canvas is proposed as a deliverable destination: " + d for d in destinations
            if d == CALIBRATION_ONLY_PROFILE or d.endswith("2560x1440")]


def price_problems(ceiling_cents, plate_cents, attempts, estimate_cents):
    why = []
    if ceiling_cents != plate_cents * attempts:
        why.append(f"the per-attempt ceiling {ceiling_cents} is no longer {attempts} x the {plate_cents}-cent plate price")
    if not estimate_cents <= ceiling_cents:
        why.append("the 2560x1440 estimate is above the per-attempt ceiling")
    return why

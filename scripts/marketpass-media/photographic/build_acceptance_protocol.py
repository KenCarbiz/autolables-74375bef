"""The real-image acceptance protocol: how each item of the real-render
acceptance checklist is decided for a pilot image, what the automated QC
contributes under the pinned tolerance profile, what the independent reviewer
inspects by eye, the evidence recorded, and who decides what.

It adds no tolerance and changes none: every limit it cites is a named entry of
the pinned image-qc-tolerances-v1.json, and the checklist keeps every owner-approved
version 1 item and adds one in version 2.
"""
import hashlib
import inspect
import json
import re
import sys
from pathlib import Path

import emblem_compositor
import image_qc

HERE = Path(__file__).resolve().parent
CHECKLIST = HERE / "real-render-acceptance-checklist-v2.json"
TOLERANCES = HERE / "image-qc-tolerances-v1.json"
OUT = HERE / "real-render-acceptance-protocol-v1.json"

# checklist item -> (automated checks, what the reviewer does by eye); the
# tolerances each item relies on are read from the checks' own code.
MAP = {
    "vehicle-identity": (["identity"], "compare grille, lamps, bumpers, mirrors, badging positions and body lines with the OEM reference photographs of this trim at 100 percent zoom"),
    "paint-accuracy": (["paint"], "side-by-side with the approved paint reference under the approved lighting; finish (solid, metallic, pearl) as printed"),
    "roof-and-two-tone": (["paint", "region_binding"], "roof is the body colour unless a verified roof paint code says otherwise; no invented contrast roof"),
    "wheel-design": (["steering_ground_plane", "region_binding"], "spoke count, design and finish against the OEM wheel reference for the printed wheel line; tyre sidewall present"),
    "steering-pose": (["steering_ground_plane"], "front wheels match the pose; rears straight; body yaw unchanged"),
    "equipment": ([], "every exterior-visible item against the printed sticker and verified configuration: roof rails, sunroof, mirrors, lamps, exhaust tips; nothing extra"),
    "camera-geometry": (["camera_scale_placement"], "framing and perspective look like the certified camera; no lens distortion beyond the target"),
    "building-perspective": (["building_perspective"], "background is the approved plate of this OEM and version, unchanged apart from the vehicle, its shadow and reflections"),
    "reflections": ([], "full-resolution inspection of body panels and glass: reflections follow curvature, come from the scene, no copied building text"),
    "shadows": (["lighting_shadow"], "contact shadow under all four tyres; direction consistent with the approved sun"),
    "native-dimensions": (["native_dimensions_decode"], "none beyond the automated decode; the reviewer confirms the report"),
    "no-generated-marks": ([], "full-resolution inspection of the whole vehicle: no emblem, badge, logo, lettering or number except the composited authorized artwork; the OEM emblem areas, including the wheel centre caps, are plain before compositing"),
    "composite-integrity": (["composite_consistency", "storage_lineage", "duplicate_historical"], "digests in the report equal the stored bytes; the image is not a copy of any historical artwork"),
}

PROCESS = [
    {"step": 1, "who": "system", "action": "store the provider PNG digest and the verified lossless WebP; decode at the native canvas; register lineage",
     "stop_if": "any digest, decode or lineage mismatch"},
    {"step": 2, "who": "system", "action": "run image_qc.run_qc under the pinned tolerance profile (sha256 recorded in the report)",
     "stop_if": "overall is fail or hold; a hold is never treated as a pass"},
    {"step": 3, "who": "independent reviewer (active grant with artwork-engineering-certification)",
     "action": "answer every checklist item pass or fail using the method below, against the original files; certify with mp_reviewer_certify_artwork, recording the QC report digest, tolerance version and checklist version 2",
     "stop_if": "any item fails; the reviewer never edits the image or the tolerances"},
    {"step": 4, "who": "Ken (owner)", "action": "business decision with mp_owner_decide_artwork; only after step 3 and only for Inventory",
     "stop_if": "Ken rejects; MarketPASS and Customer Room stay blocked regardless"},
]

CANARY = {"applies_to": "the first attempt of each OEM batch (its straight-on plate)",
          "accept_only_if": ["provider answer accepted by parseResponse with a request id",
                             "billed cents at or below half the per-attempt planning price, reconciled against the answer's usage",
                             "steps 1 to 4 completed for the plate before any other attempt of that batch"],
          "on_failure": "stop the batch; report the answer, the bill and the QC report; no further attempt without Ken's renewed authorization"}

REJECTION = {"same_item_retry": "a failed image may be attempted again only within its attempts_allowed and its batch share, with the same frozen prompt and references",
             "prompt_change": "changing a prompt creates a new prompts version that needs reviewer review and Ken's approval before use",
             "never": ["lower a tolerance or skip a checklist item", "edit or retouch a generated image to pass",
                       "use historical artwork as a reference", "promote an image to MarketPASS or Customer Room"]}


# Emblems and model lettering are composited from authorized OEM artwork
# (emblem_compositor), so these items also need its checks to pass.
EMBLEM_ITEMS = {"vehicle-identity", "equipment", "no-generated-marks"}
EMBLEM_CHECKS = ["emblem_artwork_authorized", "emblem_placement_plausible", "emblem_no_generated_marks", "emblem_composite_integrity"]

DERIVED = {"RIM_RATIO_RANGE": ["RIM_RATIO_MIN", "RIM_RATIO_MAX"], "SHADOW_LEN_RATIO": ["SHADOW_LEN_RATIO_MIN", "SHADOW_LEN_RATIO_MAX"]}


def tolerances_used(check_name, names):
    """Tolerance names the check reads, following module-level helpers it calls."""
    seen, todo, used = set(), [dict(image_qc.CHECKS)[check_name].__name__], set()
    while todo:
        fn = todo.pop()
        if fn in seen or not callable(getattr(image_qc, fn, None)):
            continue
        seen.add(fn)
        src = inspect.getsource(getattr(image_qc, fn))
        used |= {n for n in names if re.search(r"\b" + n + r"\b", src)}
        for d, parts in DERIVED.items():
            if re.search(r"\b" + d + r"\b", src):
                used |= set(parts)
        todo += [f for f in re.findall(r"\b([A-Za-z_][A-Za-z0-9_]*)\(", src) if inspect.isfunction(getattr(image_qc, f, None))]
    return used


def sha_file(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def build():
    checklist = json.loads(CHECKLIST.read_text())
    tol = {t["name"] for t in json.loads(TOLERANCES.read_text())["tolerances"]}
    checks = {n for n, _ in image_qc.CHECKS}
    items = []
    for it in checklist["items"]:
        auto, eye = MAP[it["id"]]
        assert set(auto) <= checks, it["id"]
        tols = sorted(set().union(*[tolerances_used(c, tol) for c in auto])) if auto else []
        items.append({"id": it["id"], "requirement": it["requirement"], "evidence": it["evidence"],
                      "automated_checks": auto, "tolerances": tols, "reviewer_method": eye,
                      "emblem_checks": EMBLEM_CHECKS if it["id"] in EMBLEM_ITEMS else [],
                      "decision": "pass only if every listed automated check passed and the reviewer's inspection passes"})
    assert [i["id"] for i in items] == [i["id"] for i in checklist["items"]] and set(MAP) == {i["id"] for i in items}
    unmapped = sorted(checks - {c for a, _ in MAP.values() for c in a})
    covered = set().union(*[set(i["tolerances"]) for i in items])
    return {"schema": "mp-real-render-acceptance-protocol-v1", "checklist_version": checklist["version"],
            "checklist_sha256": sha_file(CHECKLIST), "tolerance_profile_sha256": image_qc.PINNED_PROFILE_SHA256,
            "emblem_tolerance_profile_sha256": emblem_compositor.PINNED_PROFILE_SHA256,
            "emblems": "brand emblems and model lettering are never accepted as generated; they are composited from authorized, licensed OEM artwork and pass the emblem checks",
            "process": PROCESS, "canary": CANARY, "items": items, "rejection": REJECTION,
            "automated_checks_without_checklist_item": unmapped,
            "tolerances_not_cited": sorted(tol - covered),
            "standing": "protocol only; no real image exists yet and none may be generated without Ken's authorization"}


def main():
    out = build()
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"items": len(out["items"]), "unmapped_checks": out["automated_checks_without_checklist_item"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

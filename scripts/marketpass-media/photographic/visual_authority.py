"""Visual design authority bound from the authenticated reference sheets; appearance and composition only.

A binding says which authenticated, registry-pinned image shows an INFINITI vehicle at an INFINITI dealership for
a layout. Its evidence class is visual-direction at most. It never satisfies the original-reference requirement
(the sheets are annotated illustrations) and never certifies a surface. A layout with no INFINITI image stays
unbound and the blocker is stated. Customer Room identity needs distinct registry ids, file digests, canonical
pixel digests and perceptual hashes, so a re-encoded copy cannot pass as a second layout.
"""
import json
from pathlib import Path

import image_fingerprint as FP

HERE = Path(__file__).resolve().parent
CLASS = "visual-direction"
# The lighting a layout's background must have; a binding to a tile with other lighting is refused.
LAYOUT_LIGHTING = {"MP-G01": "dusk", "MP-G02": "daylight", "CR-G01": "dusk", "CR-G02": "daylight", "RI-G01": "daylight", "RI-G02": "daylight"}


def _key(ref):
    return ref["image"] if ref["tile"] == "whole" else f"{ref['image']}#{ref['tile']}"


def _entry(ref, annotations, registry, auth, fps, layout=None):
    reg = {r["id"]: r for r in registry["references"]}[ref["image"]]
    tile = annotations["images"][ref["image"]]["tiles"][ref["tile"]]
    row = next((f for f in auth["files"] if f["registry_id"] == ref["image"]), None)
    problems = []
    if row is None or not row["authenticated"] or row["sha256"] != reg["sha256"]:
        problems.append("image-not-authenticated-against-the-registry")
    if tile["vehicle"] != "infiniti":
        problems.append(f"vehicle-is-{tile['vehicle']}")
    fp = fps.get(_key(ref))
    whole = fps.get(ref["image"])
    if not whole or whole.get("file_sha256") != reg["sha256"]:
        problems.append("image-fingerprint-file-sha256-differs-from-registry")
    if layout and tile.get("lighting") != LAYOUT_LIGHTING.get(layout):
        problems.append(f"lighting-{tile.get('lighting')}-is-not-the-layout-lighting-{LAYOUT_LIGHTING.get(layout)}")
    return {"image": ref["image"], "tile": ref["tile"], "sha256": reg["sha256"], "file": reg["file"], "vehicle": tile["vehicle"],
            "lighting": tile.get("lighting"), "authenticated": not [p for p in problems if p.startswith("image-")], "fingerprint": fp, "problems": problems}


def evaluate(annotations, registry, auth, fingerprints):
    fps = fingerprints.get("images", {})
    out = {}
    for lid, v in annotations["visual_authority"]["layouts"].items():
        if v["primary"] is None:
            out[lid] = {"bound": False, "class": CLASS, "primary": None, "corroborating": [], "blocker": v["blocker"], "problems": ["no-infiniti-reference-supplied"]}
            continue
        p = _entry(v["primary"], annotations, registry, auth, fps, lid)
        out[lid] = {"bound": not p["problems"], "class": CLASS, "primary": p, "problems": p["problems"], "blocker": None,
                    "corroborating": [_entry(c, annotations, registry, auth, fps, lid) for c in v["corroborating"]],
                    "excluded": v["excluded"], "superseded": v.get("superseded", []), "design_target": v.get("design_target")}
    cr = [out[l] for l in ("CR-G01", "CR-G02")]
    same = []
    if all(c["primary"] for c in cr):
        a, b = cr[0]["primary"], cr[1]["primary"]
        if a["image"] == b["image"] and a["tile"] == b["tile"]:
            same.append("same-registry-image-and-region")
        if a["sha256"] == b["sha256"] and a["tile"] == b["tile"]:
            same.append("file-sha256")
        if not (a["fingerprint"] and b["fingerprint"]):
            same.append("fingerprint-missing")
        else:
            same += FP.same_image(a["fingerprint"], b["fingerprint"])
        if a["image"] == b["image"] and a["tile"] != b["tile"] and "fingerprint-missing" not in same:
            same = [s for s in same if s != "file-sha256"]
    out["_customer_room_identity"] = {"distinct": not same, "same": sorted(set(same)),
                                      "rule": "registry id or region, file digest, canonical pixel digest and perceptual hash must all differ"}
    return out


def load():
    ann = json.loads((HERE / "reference-annotations-v1.json").read_text())
    reg = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    auth = json.loads((HERE.parent / "out" / "reference-authentication-v1.json").read_text())
    fps = json.loads((HERE / "reference-fingerprints-v1.json").read_text())
    return ann, reg, auth, fps

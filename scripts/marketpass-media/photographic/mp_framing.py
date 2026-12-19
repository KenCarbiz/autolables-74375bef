"""MarketPASS framing against the dashboard layouts that exist in this
repository (src/components/marketpass/marketpass-layouts/*.css) and the
proposed full-bleed REF-02 profile.

Distinguishes, for every MarketPASS composition:
  - the native artwork canvas (1920x1080, mp-ref02-desktop);
  - the visible hero viewport of each layout (where the canvas is drawn,
    after object-fit and any feathered mask);
  - the vehicle bounding box in canvas and viewport fractions;
  - overlays that sit on the image (gallery arrows, fullscreen control,
    feathered edges) and the proposed REF-02 left information / header /
    controls areas.
Pricing panels in the existing layouts are separate grid columns, not
overlays on the image. The cut-out variant (.cut: no mask, centre-bottom,
full box) and the photo counter are not modelled. Geometry is evaluated at a 1920 px browser viewport;
CSS pixel values are read from the stylesheets named below.
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).parent

CANVAS = (1920, 1080)
LAYOUTS = {
    "overview": {"css": "overview.css .mpo-stage", "stage": (637.4, 435.0), "fit": "contain", "align": "top",
                 "overlays": {"nav_left": [14, 201.5, 46, 233.5], "nav_right": [591.4, 201.5, 623.4, 233.5], "fullscreen": [595.4, 394, 625.4, 424]},
                 "derivation": "wrap 1600 - 2x20 padding; hero 1fr + 368 + 17 gap -> 1175; lead 545fr/110/352fr with 2x8 gaps -> 637.4 wide; aspect 545/372"},
    "advisor": {"css": "advisor.css .mpo-wrap.mpa-wrap (max 1600, padding 16/15) + columns 530fr/499fr/388fr; .mpa-gal padding 5; nav 34 px", "stage": (582.0, 324.8), "fit": "contain", "align": "center",
                "overlays": {"nav_left": [14, 145.4, 48, 179.4], "nav_right": [534.0, 145.4, 568.0, 179.4], "fullscreen": [540.0, 283.8, 570.0, 313.8]},
                "derivation": "1569 x 530/1417 = 587 - 5 gallery padding -> 582 wide; aspect 525/293 (corrected after the third independent review)"},
    "scenic": {"css": "scenic.css .mpsc-page max-width 1448; grid 1fr 346 + 9 gap + 13 padding; .mpsc-photo 52.31% x 315", "stage": (565.0, 315.0), "fit": "contain", "align": "center", "mask_x": 0.12, "mask_y": 0.09,
               "overlays": {}, "derivation": "hero 1448 - 13 - 346 - 9 = 1080; photo box 52.31% -> 565 x 315; 12%/9% feathered mask (corrected after the third independent review)"},
    "intelligence": {"css": "intelligence.css .mpi-page max-width 1448; hero about 1070; .mpi-photo 48.13% x 278", "stage": (515.0, 278.0), "fit": "contain", "align": "center", "mask_x": 0.12, "mask_y": 0.09,
                     "overlays": {}, "derivation": "hero about 1070 (1040 column + 30 negative margin); photo box 48.13% -> 515 x 278; same mask (corrected after the third independent review)"},
    "overview-mobile-390": {"css": "overview.css @media (max-width: 1099px/899px) .mpo-lead 1fr + 96px rail", "stage": (246.0, 167.9), "fit": "contain", "align": "top",
                            "overlays": {"nav_left": [14, 67.9, 46, 99.9], "nav_right": [200, 67.9, 232, 99.9], "fullscreen": [204, 126.9, 234, 156.9]},
                            "derivation": "390 px phone: wrap padding 2x20 -> 350; lead 1fr + 96 px rail + 8 gap -> stage 246 wide; aspect 545/372. The independent mp-ref02-mobile 1280x960 composition has no renderer yet, so phones show the 16:9 desktop master scaled"},
    "ref02-full-bleed (proposed)": {"css": "native-screen-profiles r2 mp-ref02-desktop (no implemented renderer yet)", "stage": CANVAS, "fit": "none", "align": "none",
                                    "overlays": {"left_info": [0, 0, 0.34 * 1920, 1080], "header": [0, 0, 1920, 108], "controls": [0, 972, 1920, 1080]},
                                    "derivation": "proposed safe areas from the composition contract; pricing separate"},
}


def displayed_rect(stage, fit, align):
    sw, sh = stage; cw, ch = CANVAS
    if fit == "none":
        return [0.0, 0.0, float(cw), float(ch)]
    s = min(sw / cw, sh / ch); w, h = cw * s, ch * s
    x0 = (sw - w) / 2
    y0 = 0.0 if align == "top" else (sh - h) / 2
    return [x0, y0, x0 + w, y0 + h]


def overlap(a, b):
    return max(0.0, min(a[2], b[2]) - max(a[0], b[0])) * max(0.0, min(a[3], b[3]) - max(a[1], b[1]))


def analyse(specs):
    out = {"schema": "mp-framing-v1", "canvas": CANVAS, "layouts": {k: {kk: v[kk] for kk in ("css", "stage", "fit", "align", "derivation")} for k, v in LAYOUTS.items()},
           "anchors": {"centered": "vehicle bounding-box centre at x = 0.50 of the native canvas", "right": "vehicle bounding-box centre at x = 0.66 of the native canvas",
                       "vertical": "lens shift sets the horizon so the highest roofline point inside the canvas leaves >= 0.185 of canvas height of sky (0.18 threshold + 0.005 margin)"},
           "compositions": {}}
    for cid, s in specs.items():
        if s["destination"] != "marketpass":
            continue
        m = s["evidence"]["4_reproduced_virtual_scene_parameter"]["measured_on_proof"]
        vb = m["vehicle_bbox_norm"]
        rows = {"canvas": {"vehicle_bbox_norm": vb, "vehicle_width_fraction": round(vb[2] - vb[0], 4), "vehicle_height_fraction": round(vb[3] - vb[1], 4),
                           "vehicle_centre_norm": m["vehicle_centre_norm"], "horizon_norm": m["horizon_norm"], "sky_test": m["sky_test"]}}
        for name, L in LAYOUTS.items():
            r = displayed_rect(L["stage"], L["fit"], L["align"])
            rw, rh = r[2] - r[0], r[3] - r[1]
            box = [r[0] + vb[0] * rw, r[1] + vb[1] * rh, r[0] + vb[2] * rw, r[1] + vb[3] * rh]
            sw, sh = L["stage"]
            collisions = {k: round(overlap(box, o) / ((box[2] - box[0]) * (box[3] - box[1])), 4) for k, o in L["overlays"].items()}
            feather = None
            if "mask_x" in L:
                inner = [r[0] + L["mask_x"] * rw, r[1] + L["mask_y"] * rh, r[2] - L["mask_x"] * rw, r[3] - L["mask_y"] * rh]
                feather = round(1 - overlap(box, inner) / ((box[2] - box[0]) * (box[3] - box[1])), 4)
            rows[name] = {"displayed_canvas_px": [round(v, 1) for v in r], "vehicle_box_px": [round(v, 1) for v in box],
                          "vehicle_width_fraction_of_viewport": round((box[2] - box[0]) / sw, 4), "vehicle_height_fraction_of_viewport": round((box[3] - box[1]) / sh, 4),
                          "overlay_overlap_fraction_of_vehicle": collisions, "vehicle_fraction_in_feathered_edge": feather,
                          "conflicts": [k for k, v in collisions.items() if v > 0] + (["feathered-edge"] if feather and feather > 0.02 else []),
                          "feather_clearance_px": None if "mask_x" not in L else round(min(box[0] - (r[0] + L["mask_x"] * rw), (r[2] - L["mask_x"] * rw) - box[2]), 1)}
        out["compositions"][cid] = rows
    return out


if __name__ == "__main__":
    d = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "out"
    specs = {p.stem.split(".")[0]: json.loads(p.read_text()) for p in sorted(d.glob("*.spec.json"))}
    res = analyse(specs)
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(json.dumps(res, indent=1) + "\n")
    for cid, rows in res["compositions"].items():
        print(cid, rows["canvas"]["vehicle_width_fraction"], {k: (v["vehicle_width_fraction_of_viewport"], v["conflicts"]) for k, v in rows.items() if k != "canvas"})

"""Native 1920x1080 MarketPASS output: alternatives and a quality-proof protocol, for a distinct owner decision. Document only.

The approved MarketPASS desktop destination is 1920x1080 and stays exactly that. The pinned candidate models refuse 1920x1080
under the provider profile's own size rule (1080 is not a multiple of 16), so no candidate can produce it natively today. The
owner's Option A (2560x1440) is private MP-G01 calibration engineering only and never a destination. Calibration Option B
(resampling a 2560x1440 original by 0.75) is held and not authorized. This module lists the alternatives with what each would
need, checks every canvas against the provider rule (checkSize, run through Node), sets out the proofs any chosen method must
pass against the existing quality standards, and asks for one owner decision. It implements no method: nothing is generated,
resampled, cropped or resized anywhere in this lane.
"""
import sys

from common import MEDIA, OUT, digest, load, rel, write

import provider_canvas_compatibility as PC  # noqa: E402

SCHEMA = "mp-infiniti-native-output-alternatives-v1"
ALT_OUT = OUT / "native-output-alternatives-v1.json"
QC_TOLERANCES = MEDIA / "photographic" / "image-qc-tolerances-v1.json"
CHECKLIST = MEDIA / "photographic" / "real-render-acceptance-checklist-v2.json"
DESTINATION = [1920, 1080]
CANVASES = {"destination": [1920, 1080], "calibration-option-a": [2560, 1440], "multiple-of-16-cover": [1920, 1088], "exact-half-scale": [3840, 2160]}

ALTERNATIVES = [
    {"id": "N1-native-provider", "title": "A provider and dated model that accept exactly 1920x1080",
     "method": "generate the background at exactly 1920x1080; the returned size must equal the request (checkSize-equivalent rule)",
     "transformation": "none", "implemented": False,
     "evidence_needed": ["provider documentation that 1920x1080 is accepted natively, retrieved and pinned", "a dated, pinnable model snapshot",
                         "price per image at 1920x1080", "a provider adapter and dispatch review (live dispatch stays locked until separately approved)"],
     "status": "no such provider or model is evidenced in this repository today", "meets_native_rule": None},
    {"id": "N2-deterministic-render", "title": "Deterministic composition pipeline at 1920x1080",
     "method": "model the building direction B massing and facade elements in 3D from the virtual geometry and render natively at 1920x1080 with a "
               "physically based renderer at the locked camera; no generative model, no resample",
     "transformation": "none", "implemented": False,
     "evidence_needed": ["3D material and lighting assets for both lighting states", "renderer choice and licence", "photorealism proof against the checklist",
                         "the same geometry digests as the daylight master"],
     "status": "possible in principle; photorealism unproven; larger engineering effort", "meets_native_rule": True},
    {"id": "N3-generate-1920x1088-crop-8", "title": "Generate 1920x1088 and remove 8 rows",
     "method": "a provider-accepted canvas 8 px taller, cropped to 1920x1080", "transformation": "crop", "implemented": False,
     "evidence_needed": ["owner authorization of a crop transformation", "transformation record in lineage"],
     "status": "a transformation: not authorized; listed for comparison", "meets_native_rule": False},
    {"id": "N4-generate-3840x2160-half", "title": "Generate 3840x2160 and reduce by exactly one half",
     "method": "integer 2:1 reduction (each output pixel from a 2x2 block)", "transformation": "integer-downscale", "implemented": False,
     "evidence_needed": ["owner authorization of a downscale transformation", "the model's support at 3840x2160 (experimental above 2560x1440 for the pinned model)",
                         "higher cost per attempt"],
     "status": "a transformation: not authorized; listed for comparison", "meets_native_rule": False},
    {"id": "N5-calibration-option-b", "title": "Held calibration Option B: resample a 2560x1440 original by 0.75",
     "method": "non-integer resample", "transformation": "resample-0.75", "implemented": False,
     "evidence_needed": ["owner authorization (not given; 'the 0.75 resample is NOT authorized')"],
     "status": "held; not authorized; no implementation or test exists", "meets_native_rule": False},
    {"id": "N6-change-destination", "title": "Change the destination canvas (for example 1920x1088)",
     "method": "alter the approved destination dimensions", "transformation": "none", "implemented": False,
     "evidence_needed": ["a change to an approved dimension, which the owner has directed must be preserved"],
     "status": "rejected: approved dimensions are preserved", "meets_native_rule": None},
]

PROOFS = [
    {"id": "P1-exact-native-size", "check": "the delivered file decodes completely at exactly 1920x1080 in the expected mode", "source": "real-render-acceptance-checklist-v2 native-dimensions"},
    {"id": "P2-lineage-declares-method", "check": "lineage records the generation canvas and every transformation; transformation 'none' unless the owner authorized one",
     "source": "calibration_canvas_authority.classify (any transformation is derived-not-authorized)"},
    {"id": "P3-geometry", "check": "horizon, vanishing points, roofline and facade yaw measured on the output match the virtual records within the reprojection tolerances",
     "source": "out/virtual-layout-calibration-v1.json reprojection checks; infiniti_layout_requirements.TOL"},
    {"id": "P4-fine-detail", "check": "mullions and panel joints show no aliasing, moire or ringing at 100 percent; edge acutance not lower than the native comparison",
     "source": "new proof for this decision; reviewer measures on the glazing and fascia"},
    {"id": "P5-photorealism", "check": "independent photographic inspection of materials, lighting, shadows and reflections", "source": "real-render-acceptance-checklist-v2 background items"},
    {"id": "P6-historical-distinct", "check": "no byte or perceptual match to any of the 716 pinned historical digests", "source": "image_qc duplicate_historical; lineage.refusal"},
    {"id": "P7-side-by-side", "check": "the owner reviews the candidate method beside a native reference of the same scene at 100 percent", "source": "owner decision"},
]


def build(check=PC.node_check):
    answers = iter(check([[m, w, h] for w, h in CANVASES.values() for m in PC.MODELS]))
    rule = {}
    for name, (w, h) in CANVASES.items():
        rule[name] = {"canvas": [w, h], "models": {}}
        for m in PC.MODELS:
            a = next(answers)
            rule[name]["models"][m] = {"ok": a["ok"], "violations": PC.violations(w, h, a["limits"])}
    native_possible = any(v["ok"] for v in rule["destination"]["models"].values())
    body = {"schema": SCHEMA, "issue": 239, "destination": DESTINATION, "destination_unchanged": True,
            "provider_rule": {"source": rel(PC.PROVIDER) + " checkSize", "by_canvas": rule, "destination_native_with_candidates": native_possible},
            "alternatives": ALTERNATIVES, "quality_proof_protocol": PROOFS,
            "standards": {"qc_tolerances": {"file": rel(QC_TOLERANCES)}, "acceptance_checklist": {"file": rel(CHECKLIST),
                          "background_items": [i["id"] for i in load(CHECKLIST)["items"] if i["area"] in ("background", "file", "lighting")]}},
            "recommendation": "N2 (deterministic render) or N1 (a native provider) keep transformation 'none'; N3-N5 are transformations and need their own "
                              "authorization; N6 is rejected. Recommended next step: Ken chooses whether to fund an N1 provider search or an N2 render proof, "
                              "while MP-G01 calibration proceeds on 2560x1440 as calibration only.",
            "owner_decision_requested": {"id": "mp-native-1920x1080-method", "owner": "ken", "choose_one_of": [a["id"] for a in ALTERNATIVES if a["id"] != "N6-change-destination"],
                                         "distinct_from": ["Option A calibration canvas", "prompt acceptance", "spend authorization", "V7"]},
            "implemented": False,
            "standing": "document only; no method implemented, nothing generated or transformed; the destination stays 1920x1080"}
    body["alternatives_sha256"] = digest(body)
    return body


def main(argv=None):
    b = build()
    write(ALT_OUT, b)
    print(f"native 1920x1080: candidates accept it natively: {b['provider_rule']['destination_native_with_candidates']}; {len(b['alternatives'])} alternatives; decision requested")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Test-only synthetic evidence state: clears holds with clearly synthetic
evidence so tests can build admitted plans. Never imported by production code;
the manifest builder refuses synthetic evidence unless a test passes
allow_synthetic=True."""
import hashlib

from pilot_generation_manifest import CONDITION_HOLD, CONDITION_NEW, OEMS, RUNTIME_HOLDS, build as build_manifest
from pilot_prompts import build as build_prompts


def _h(text):
    return hashlib.sha256(text.encode()).hexdigest()


def synthetic_state(items=None, holds=None):
    """Clear every evidence hold of the given items (all items by default),
    or only the given hold prefixes."""
    base = build_manifest()
    cleared = []
    for it in base["plates"] + base["vehicle_images"]:
        if items is not None and it["id"] not in items:
            continue
        for h in it["holds"]:
            pre = h.split(":", 1)[0]
            if pre in RUNTIME_HOLDS or (holds is not None and pre not in holds):
                continue
            cleared.append({"item": it["id"], "hold": pre, "evidence_sha256": _h("synthetic-evidence:" + it["id"] + ":" + pre),
                            "recorded_by": "synthetic-test", "note": CONDITION_NEW if pre == CONDITION_HOLD else "test fixture"})
    return {"schema": "mp-pilot-evidence-state-v1", "standing": "synthetic test state", "cleared": cleared,
            "registered_configurations": {v["vin"]: _h("synthetic-configuration:" + v["vin"]) for v in base["vehicles"]},
            "authorized_references": {o: [_h("synthetic-reference:" + o)] for o in OEMS}}


def synthetic_inputs(items=None, holds=None):
    manifest = build_manifest(synthetic_state(items, holds), allow_synthetic=True)
    return manifest, build_prompts(manifest)

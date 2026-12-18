"""Which native background canvases the candidate image models can produce at their exact size.

The native canvases come from the regeneration calculator (out/infiniti-regeneration-requirement-v1.json, six
background layouts); the size rule is the provider profile's own checkSize (openai-image-provider.mjs), run through
Node so there is one rule. A canvas the model refuses cannot be generated natively: generating larger and cropping or
rescaling is not native composition, and choosing another canvas is an owner design decision, so an incompatible
canvas is reported as a blocker and nothing here changes a specification.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
OUT = HERE / "out" / "provider-canvas-compatibility-v1.json"
PROVIDER = REPO / "services" / "marketpass-generation-providers" / "openai-image-provider.mjs"
MODELS = ("gpt-image-2.5-sunburst-2026-09-08", "gpt-image-2.6-sunburst")


def node_check(pairs):
    src = ("import {checkSize} from " + json.dumps(PROVIDER.as_uri()) + ";"
           "const q=JSON.parse(process.argv[1]);console.log(JSON.stringify(q.map(([m,w,h])=>checkSize(m,w,h))));")
    r = subprocess.run(["node", "--input-type=module", "-e", src, json.dumps(pairs)], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def build(requirement=None, check=node_check):
    req = requirement or json.loads((HERE / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
    cells = []
    for L in req["calculator"]["primary_background_masters"]["layouts"]:
        for c in L["native_background_compositions"]:
            cells.append({"layout": L["layout"], "profile": c["profile"], "canvas": list(c["canvas"])})
    queries = [[m, c["canvas"][0], c["canvas"][1]] for c in cells for m in MODELS]
    answers = iter(check(queries))
    for c in cells:
        c["models"] = {m: next(answers) for m in MODELS}
        c["native_generation_possible"] = any(v["ok"] for v in c["models"].values())
    by_layout = {}
    for c in cells:
        b = by_layout.setdefault(c["layout"], {"compatible_profiles": [], "incompatible_profiles": []})
        (b["compatible_profiles"] if c["native_generation_possible"] else b["incompatible_profiles"]).append(c["profile"])
    return {"schema": "mp-provider-canvas-compatibility-v1", "rule_source": "services/marketpass-generation-providers/openai-image-provider.mjs checkSize",
            "models": list(MODELS), "cells": cells, "by_layout": dict(sorted(by_layout.items())),
            "incompatible": sorted({f"{c['layout']}:{c['profile']}" for c in cells if not c["native_generation_possible"]}),
            "decision_owner": "ken",
            "standing": "a canvas no candidate model accepts cannot be generated natively; the owner chooses among compatible native profiles or keeps the layout held; no specification is changed here"}


if __name__ == "__main__":
    b = build()
    OUT.write_text(json.dumps(b, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"incompatible": b["incompatible"]}, indent=1))

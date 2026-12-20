"""Background plates first, per OEM. Builds the plates-only pilot for one OEM:
its plate items, the prerequisites that hold them and nothing else, and the
batch plan that admits each plate once every one of its holds is cleared.

No vehicle, order guide, paint code or other OEM's evidence can hold a plate:
the test asserts it. A plate is admitted only when the committed evidence state
(pilot-evidence-state-v1.json) leaves it no open holds; an operator cannot
declare a hold cleared here. Today nothing is cleared, so the plan admits
nothing; the what-if shows the plan once the plate prerequisites clear.
"""
import json
import sys
from pathlib import Path

from generation_batch_plan import canonical_digest, plan
from pilot_generation_manifest import AUTHORIZATIONS, PRICE_ESTIMATE, _share, build as build_manifest

HERE = Path(__file__).resolve().parent
OUT = HERE / "out" / "plate-pilot-v1.json"

# Hold prefix -> runbook prerequisite that clears it, and who supplies it.
PREREQUISITES = {
    "architecture-reference-missing": ("P3", "Ken: authorized IREDI (INFINITI) or GDSI 2.0 (Hyundai) elevation, recorded in authorized_references"),
    "camera-calibration-uncertified": ("P5", "independent reviewer certifies the camera targets"),
    "reviewer-not-provisioned": ("P4", "Ken names the reviewer; mp_provision_reviewer grant"),
    "provider-model-not-ready": ("P1/P2", "OpenAI confirms price, custom size and tokens per image; dedicated project with a limit at or below $60"),
    "staging-not-activated": ("P8/P9", "hosted migrations and the live provider change, each under its own authorization"),
    "generation-execution-authorization": ("batch", "Ken authorizes this batch's plan by its plan_sha256"),
}
VEHICLE_OR_CROSS_OEM = ("model-catalog-missing", "paint-code-unverified", "plate-not-yet-approved", "independent-review: reviewer confirms the transcription")


def _price():
    return {"provider": PRICE_ESTIMATE["provider"], "model": PRICE_ESTIMATE["model"],
            "source_sha256": canonical_digest(PRICE_ESTIMATE), "cents_per_attempt": PRICE_ESTIMATE["cents_per_attempt"]}


def prefix(hold):
    return hold.split(":", 1)[0]


def plate_plan(oem, manifest=None, what_if=False):
    """The OEM's plates-only plan from the manifest's open holds; what_if treats
    every plate as ready, for illustration only."""
    m = manifest or build_manifest()
    items = [{"kind": "plate", "id": p["id"], "spec_sha256": p["spec_sha256"],
              "status": "ready" if what_if or not p["open_holds"] else "held"}
             for p in m["plates"] if p["oem"] == oem]
    return plan(items, [_share(a, oem) for a in AUTHORIZATIONS], _price())


def report(oem, manifest=None):
    m = manifest or build_manifest()
    plates = [p for p in m["plates"] if p["oem"] == oem]
    holds = sorted({prefix(h) for p in plates for h in p["holds"]})
    actual = plate_plan(oem, m)
    what_if = plate_plan(oem, m, what_if=True)
    return {"oem": oem, "plates": [p["id"] for p in plates],
            "prerequisites": [{"hold": h, "clears_with": PREREQUISITES[h][0], "supplied_by": PREREQUISITES[h][1]} for h in holds],
            "not_required": ["vehicle configuration (order guides)", "paint codes", "vehicle prompts and emblem artwork",
                             "the other OEM's references or evidence"],
            "plan_now": {"items": len(actual["items"]), "plan_sha256": actual["plan_sha256"], "dispatch_authorized": actual["dispatch_authorized"]},
            "plan_when_prerequisites_clear": {"label": "what-if; not an authorization", "items": [i["id"] for i in what_if["items"]],
                                              "worst_case_cents": what_if["worst_case_cents"], "plan_sha256": what_if["plan_sha256"]},
            "runner": [f"node services/marketpass-generation-providers/pilot-plate-runner.mjs next --oem {oem} --plan <admitted plate plan> --log <log>",
                       f"node services/marketpass-generation-providers/pilot-plate-runner.mjs record --type authorize --oem {oem} --plan <plan> --log <log> --actor Ken",
                       f"node services/marketpass-generation-providers/pilot-plate-runner.mjs send --oem {oem} --plan <plan> --log <log> --out <dir> --references <registry>"]}


def build():
    m = build_manifest()
    body = {"schema": "mp-plate-pilot-v1", "priority": ["infiniti", "hyundai"],
            "standing": "preparation only; nothing admitted, sent or spent",
            "manifest_sha256": m["manifest_sha256"], "oems": {o: report(o, m) for o in ("infiniti", "hyundai")}}
    return {**body, "plate_pilot_sha256": canonical_digest(body)}


def main():
    out = build()
    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, sort_keys=True) + "\n")
    inf = out["oems"]["infiniti"]
    print(json.dumps({"plate_pilot_sha256": out["plate_pilot_sha256"], "infiniti_prerequisites": [p["hold"] for p in inf["prerequisites"]],
                      "infiniti_when_clear": inf["plan_when_prerequisites_clear"]["items"],
                      "worst_case_cents": inf["plan_when_prerequisites_clear"]["worst_case_cents"]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""E4: the first private MarketPASS background calibration runbook (MP-G01, MarketPASS cinematic dusk).

A calibration-only plan built from the existing approved design: the six-layout authority ledger, the MP-G01 virtual
calibration records and the native canvases, with nothing changed. One item, at most three attempts, stored
privately, never delivered, never counted as coverage. The runbook lists the exact preconditions, commands, expected
checks and stop conditions, and the blockers for this first image apart from the full catalog's, each with its owner.
It is printed by the commissioning dry run and refused today; nothing here dispatches, charges or writes outside --out.
"""
import argparse
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE))
import calibration_canvas_authority as CA  # noqa: E402
OUT = HERE / "out" / "mp-g01-calibration-runbook-v1.json"
LAYOUT = "MP-G01"
MAX_ATTEMPTS = 3
REFUSED = 3


def _json(p):
    return json.loads(Path(p).read_text())


def _sha(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def plan(ledger, calibration, canvas, regeneration, pilot, price, authority=None):
    """The calibration-only plan for MP-G01 from committed design and evidence; raises if the design is not there. authority is
    the proposed calibration canvas authority (calibration_canvas_authority.py): the owner's scoped canvas selection and the
    proposed records on that canvas, kept apart from the active records."""
    L = next(x for x in ledger["layouts"] if x["id"] == LAYOUT)
    cal = calibration["layouts"][LAYOUT]
    recs = cal["records"]
    profiles = sorted({r["canvas"]["profile"] for r in recs})
    if len(profiles) != 1:
        raise ValueError("the MP-G01 virtual calibration must name one native canvas")
    cells = [c for c in canvas["cells"] if c["layout"] == LAYOUT]
    pinned = next(c for c in cells if c["profile"] == profiles[0])
    cost = regeneration["calculator"]["generation_attempts_and_projected_cost"]["backgrounds"]
    # The calculator's worst case for one background item is three attempts at the 75-cent plate planning price (225). The plan
    # uses that figure as the ceiling for ONE 2560x1440 attempt (provider-confirmation-v1.json planner_ceiling_cents_per_attempt).
    # It is a planning ceiling, not a price; changing it changes the plan digest the owner authorizes.
    per_item_worst = cost["cents"]["max"] // max(1, cost["items"])
    selected = pilot["price_estimate"]["model"]
    by_model = canvas["by_layout"][LAYOUT]["compatible_profiles_by_model"]
    if selected not in by_model:
        raise ValueError("the selected model has no canvas compatibility record")
    sel = CA.OWNER_CANVAS_SELECTION
    chosen = next((c for c in cells if c["profile"] == sel["profile"]), None)
    proposed = (authority or {}).get("authorities", {}).get("virtual_calibration_canvas") or {}
    comp = L["compositions"]["MP-01"]
    p = comp["parameters"]
    return {
        "layout": LAYOUT, "name": L["name"], "destination": L["destination"], "output_class": "calibration-only", "private": True,
        "items": 1, "max_attempts": MAX_ATTEMPTS,
        "design": {"spec_changes": "none: the frozen approved photographic system is used as it stands",
                   "ledger": {"file": "scripts/marketpass-media/photographic/out/six-layout-authority-v1.json",
                              "sha256": _sha(HERE / "photographic" / "out" / "six-layout-authority-v1.json")},
                   "virtual_records": [{"placement": r["placement"], "record_sha256": r["record_sha256"], "scene_sha256": r["scene_sha256"]} for r in recs],
                   "camera_profile": comp["camera_profile"], "lighting": L["lighting"],
                   "camera": {k: p[k].get("value") for k in ("camera_height_position", "lens_focal_length", "vehicle_yaw_pitch_orientation", "wheel_steering")},
                   "content": "background only: no vehicle, no historical artwork, no dealer name, no fabricated signage"},
        "canvas": {"virtual_calibration_profile": profiles[0], "virtual_calibration_canvas": pinned["canvas"], "selected_model": selected,
                   "provider_accepts_virtual_canvas": pinned["models"][selected]["ok"],
                   "virtual_canvas_violations_by_model": {m: v["violations"] for m, v in pinned["models"].items()},
                   "compatible_native_profiles": by_model[selected], "compatible_native_profiles_by_model": by_model,
                   "decision": "the owner chooses a native MP-G01 profile that the selected model accepts exactly, and the virtual calibration is "
                               "recomputed for it; nothing is generated larger and cropped or rescaled; a profile only another model accepts needs that model",
                   "owner_canvas_selection": {"profile": sel["profile"], "canvas": sel["canvas"], "model": sel["model"], "scope": sel["scope"],
                                              "source": sel["source"], "valid": CA.selection_valid(sel), "is_not": sel["is_not"]},
                   "proposed_calibration_profile": sel["profile"], "proposed_calibration_canvas": chosen["canvas"] if chosen else None,
                   "provider_accepts_proposed_canvas": bool(chosen and chosen["models"][selected]["ok"]),
                   "proposed_record_sha256": proposed.get("record_sha256"), "proposed_records_active": False,
                   "active_records": "the virtual records above stay the active MP-G01 calibration records until the owner adopts the proposed ones",
                   "transformation": CA.TRANSFORMATION},
        "model": {"candidates": [c["model"] for c in pilot["price_estimate"]["candidates"]],
                  "dated_snapshot_available": "gpt-image-2.5-sunburst-2026-09-08 only",
                  "pinning_risk": price["second_retrieval"]["pinning_risk"]},
        "worst_case_cents": per_item_worst * MAX_ATTEMPTS, "planning_cents_per_attempt": per_item_worst,
        "spend_ceiling_cents": 6000,
        "storage": "private lossless WebP plus PNG, digest-verified on readback; never delivered or published",
        "lineage": "no historical ancestor at any depth (mp_generation_lineage_ancestry and the worker's lineage gate); the fingerprint differs from all 716 historical fingerprints",
        "never_satisfies": cal["calibration_render_eligible"]["never_satisfies"],
    }


def load_plan():
    return plan(_json(HERE / "photographic" / "out" / "six-layout-authority-v1.json"), _json(HERE / "out" / "virtual-layout-calibration-v1.json"),
                _json(HERE / "out" / "provider-canvas-compatibility-v1.json"), _json(HERE / "out" / "infiniti-regeneration-requirement-v1.json"),
                _json(HERE / "out" / "pilot-generation-manifest-v1.json"), _json(HERE / "provider-price-evidence-v1.json"),
                _json(CA.OUT) if CA.OUT.exists() else None)


def build(report=None):
    import commissioning_dry_run as D
    r = report if report is not None else D.evaluate()
    step = r["steps"][0]
    return {"schema": "mp-g01-calibration-runbook-v1", "plan": load_plan(),
            "preconditions": step["preconditions"], "commands": step["command"], "expected_checks": step["expected_checks"],
            "stop_conditions": step["stop_conditions"], "blockers": r["blockers"], "ready": step["ready"], "refused": True, "dispatched": False,
            "standing": "runbook only; refused today whatever its preconditions; nothing was sent, charged or written"}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args(argv)
    b = build()
    Path(a.out).write_text(json.dumps(b, indent=1, sort_keys=True) + "\n")
    print(f"{LAYOUT} calibration runbook: ready {b['ready']}; first-image blockers {len(b['blockers']['first_image'])}; REFUSED")
    return REFUSED


if __name__ == "__main__":
    sys.exit(main())

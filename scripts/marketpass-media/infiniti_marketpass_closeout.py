"""Read-only INFINITI MarketPASS closeout projection; never an authorization source."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "photographic"))
import six_layout_authority as SA
import calibration_canvas_authority as CA

SLOTS = {
    "MP-G01": ("dusk", {"MP-01": "centered", "MP-02": "right"}),
    "MP-G02": ("daylight", {"MP-03": "centered", "MP-04": "right"}),
}
TARGET = {"camera_height_m": 0.65, "lens_equivalent_mm": 70,
          "roll_deg": 0, "wheel_steering_deg": 0, "yaw_deg_from_head_on": 38}


def project(ledger, canvas):
    """Accept validated source documents only. No runtime asset or permission claims."""
    cam = ledger["marketpass_camera"]
    target = cam["design_target"]
    if cam["uniform"] is not True or cam["divergences"] or target["problems"]:
        raise ValueError("MarketPASS camera conflict")
    if target["current"]["values"] != TARGET:
        raise ValueError("owner design target changed; review required")
    if not any(v["values"]["camera_height_m"] == 0.61
               and v["superseded_by_values"] == TARGET
               and v["recorded_in_contract_history"] is True
               for v in target["superseded"]):
        raise ValueError("camera supersession history missing")
    auth = canvas["authorities"]
    destinations = auth["approved_destination_canvases"]
    if destinations["changed"] is not False or destinations["marketpass_desktop"]["canvas"] != [1920, 1080]:
        raise ValueError("desktop output specification changed")
    profiles = [p for p in destinations["profiles"] if p["family"] == "marketpass-signature"]
    if len({p["profile"] for p in profiles}) != len(profiles):
        raise ValueError("duplicate destination profile")
    selected = auth["records"]["owner_canvas_selection"]
    if (selected["layout"] != "MP-G01" or selected["canvas"] != [2560, 1440]
            or selected["scope"] != "private-calibration-engineering-only"
            or auth["transformation_policy"]["permitted"] != []
            or auth["virtual_calibration_canvas"]["active"] is not False):
        raise ValueError("calibration scope changed; review required")
    if ledger["generation_authorized"] is not False or canvas["real_dispatch"] is not False:
        raise ValueError("unexpected release state; review required")
    layouts = [row for row in ledger["layouts"] if row["destination"] == "marketpass"]
    if len(layouts) != len(SLOTS) or {row["id"] for row in layouts} != set(SLOTS):
        raise ValueError("unexpected MarketPASS layout set")
    result = []
    for row in sorted(layouts, key=lambda row: row["id"]):
        lighting, expected = SLOTS[row["id"]]
        if row["lighting"] != lighting or set(row["compositions"]) != set(expected):
            raise ValueError("composition identity changed")
        compositions = []
        for cid, placement in expected.items():
            c = row["compositions"][cid]
            if (c["placement"] != placement or c["camera_profile"] != cam["standard"]["id"]
                    or c["steering_profile"] != "signature-straight"):
                raise ValueError("composition geometry changed")
            compositions.append({"id": cid, "placement": placement,
                                 "camera_profile": c["camera_profile"]})
        result.append({"layout": row["id"], "lighting": lighting,
                       "compositions": compositions,
                       "source_status": row["status"],
                       "source_unmet": row["unmet"],
                       "visual_authority": row["visual_authority"],
                       "delivery": "not-evaluated-by-this-projection"})
    return {
        "schema": "mp-infiniti-closeout-review-v1",
        "standing": "read-only development review; no production asset or permission authority",
        "sources": {"ledger_sha256": ledger["ledger_sha256"],
                    "calibration_contract_sha256": canvas["contract_sha256"],
                    "native_registry_sha256": destinations["registry_sha256"]},
        "design_target": target,
        "destination_profiles": profiles,
        "desktop_output": [1920, 1080],
        "private_calibration": {"layout": "MP-G01", "canvas": [2560, 1440],
                                "active": False, "deliverable": False,
                                "counts_toward_coverage": False},
        "layouts": result,
        "out_of_scope": ["inventory", "customer-room", "other-oems"],
        "generation_authorized": False,
        "production_activation_authorized": False,
    }


def build():
    # The authoritative source's own fresh derivation must match the committed ledger.
    committed = json.loads((HERE / "photographic/out/six-layout-authority-v1.json").read_text())
    fresh = SA.derive_ledger()
    if committed != fresh:
        raise ValueError("stale six-layout authority ledger")
    canvas, reasons = CA.load_verified()
    if reasons:
        raise ValueError("invalid calibration contract: " + "; ".join(reasons))
    return project(fresh, canvas)


if __name__ == "__main__":
    print(json.dumps(build(), indent=2, sort_keys=True))

"""Six-layout photographic authority ledger; derived, never promoted.

Ken's six primary background layouts are mapped onto the ten existing
composition specifications (out/*.spec.json). For every layout and every
photographic parameter the ledger reports the strongest evidence class that
actually exists, where it comes from, and why production authority is or is
not established. It writes no new geometry: every value is read from the
registry or the specs, and nothing here measures, certifies or registers.

Evidence classes, weakest to strongest:
  missing < visual-direction < image-space-estimate < proposed-design
  < reproduced-virtual < pinned-reviewed < verified-physical < independently-certified

Production authority needs verified-physical or independently-certified, except
native canvas dimensions, which are authoritative only when they equal the
pinned, reviewed native screen-profile matrix. A value that equals a number
printed on an illustration is flagged so it is never mistaken for a measurement.
"""
import argparse
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-six-layout-photographic-authority-v1"
CLASSES = ["missing", "visual-direction", "image-space-estimate", "proposed-design",
           "reproduced-virtual", "pinned-reviewed", "verified-physical", "independently-certified"]
PRODUCTION = {"verified-physical", "independently-certified"}

# Ken's six layouts (2026-12-17) onto the existing composition IDs.
LAYOUTS = [
    {"id": "MP-G01", "name": "MarketPASS cinematic dusk", "destination": "marketpass", "lighting": "dusk", "compositions": ["MP-01", "MP-02"],
     "vehicle_profiles": {"signature-straight": ["centered", "right"]}},
    {"id": "MP-G02", "name": "MarketPASS daylight", "destination": "marketpass", "lighting": "daylight", "compositions": ["MP-03", "MP-04"],
     "vehicle_profiles": {"signature-straight": ["centered", "right"]}},
    {"id": "RI-G01", "name": "Inventory frontal dealership", "destination": "inventory", "lighting": "neutral-daylight", "compositions": ["RI-01", "RI-02"],
     "vehicle_profiles": {"signature-straight": ["centered"], "sport-turned": ["centered"]}},
    {"id": "RI-G02", "name": "Inventory off-angle dealership", "destination": "inventory", "lighting": "neutral-daylight", "compositions": ["RI-03", "RI-04"],
     "vehicle_profiles": {"signature-straight": ["centered"], "sport-turned": ["centered"]}},
    {"id": "CR-G01", "name": "Customer Room first independent composition", "destination": "customer-room", "lighting": "dusk", "compositions": ["CR-01"],
     "vehicle_profiles": {}},
    {"id": "CR-G02", "name": "Customer Room second independent composition", "destination": "customer-room", "lighting": "daylight", "compositions": ["CR-02"],
     "vehicle_profiles": {}},
]
PARAMETERS = ["camera_height_position", "vehicle_yaw_pitch_orientation", "lens_focal_length", "building_perspective_angle",
              "architectural_proportions", "vehicle_distance_scale", "wheel_steering", "vehicle_placement",
              "horizon_vanishing_points", "ground_plane_geometry", "shadows_reflections", "lighting_seasonal",
              "native_canvas_safe_areas"]
# Owner design decisions on record, by camera profile. Present in the authority
# proposals; they make a value a proposed design, never a measurement.
OWNER_DIRECTIONS = {"mp-locked-straight": "Owner design direction 2026-12-15 11:37: one standardized MarketPASS Signature camera"}


def canonical_digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _cls(name, source, value=None, note=None):
    e = {"class": name, "source": source}
    if value is not None:
        e["value"] = value
    if note:
        e["note"] = note
    return e


def _certified(spec, n):
    """Classes 5 and 6 count only as a record with an evidence digest and a reviewer."""
    rec = spec["evidence"].get(n)
    return isinstance(rec, dict) and len(str(rec.get("evidence_sha256", ""))) == 64 and bool(rec.get("reviewed_by"))


def classify(spec, native, illustrated):
    ev = spec["evidence"]
    prop, rep = ev.get("3_proposed_design_specification") or {}, ev.get("4_reproduced_virtual_scene_parameter") or {}
    cam, bfit = rep.get("camera") or {}, rep.get("building_fit") or {}
    meas = ev.get("2_image_space_measurement") or {}
    out = {}

    def top(base):
        if _certified(spec, "6_independently_approved_photographic_composition"):
            return _cls("independently-certified", "evidence.6")
        if _certified(spec, "5_verified_physical_measurement"):
            return _cls("verified-physical", "evidence.5")
        return base

    def flag(e, key):
        if "value" in e and any(abs(float(e["value"]) - float(v)) < 1e-9 for k, v in illustrated.items()
                                if isinstance(v, (int, float)) and k in key):
            e["matches_illustrated_value"] = True
        return e

    out["camera_height_position"] = top(flag(_cls("proposed-design", "evidence.3.camera_height_m", prop.get("camera_height_m"),
                                                   "virtual design pairing; reproduced distance and shift are fitted estimates"),
                                              ("camera_height_m",))) if prop.get("camera_height_m") is not None else _cls("missing", None)
    out["vehicle_yaw_pitch_orientation"] = top(flag(_cls("proposed-design", "evidence.3.vehicle_yaw_deg", prop.get("vehicle_yaw_deg")),
                                                     ("vehicle_yaw_deg", "facade_recession_deg", "building_perspective_deg", "facade_deg"))) \
        if prop.get("vehicle_yaw_deg") is not None else _cls("missing", None)
    out["lens_focal_length"] = top(flag(_cls("proposed-design", "evidence.3.lens_equivalent_mm", prop.get("lens_equivalent_mm")), ("focal_mm",))) \
        if prop.get("lens_equivalent_mm") is not None else _cls("missing", None)
    out["building_perspective_angle"] = top(_cls("reproduced-virtual", "evidence.4.building_fit", bfit.get("facade_yaw_deg_to_image_plane"),
                                                 "fitted to image-space points marked by eye")) if bfit else _cls("missing", None)
    out["architectural_proportions"] = top(_cls("image-space-estimate", "evidence.4.building_fit.building_height_m", bfit.get("building_height_m"),
                                                "assumed facade height; no survey or architectural drawing")) if bfit else _cls("missing", None)
    out["vehicle_distance_scale"] = top(_cls("reproduced-virtual", "evidence.4.camera.distance_m", cam.get("distance_m"),
                                             "scale from third-party published vehicle dimensions, not OEM data")) if cam else _cls("missing", None)
    steer = prop.get("steering_candidate_deg")
    out["wheel_steering"] = top(flag(_cls("proposed-design", "evidence.3.steering_candidate_deg", steer,
                                          "candidate only; nonzero steering needs verification" if steer else None),
                                     ("wheel_steer_deg",))) if steer is not None else _cls("missing", None)
    out["vehicle_placement"] = _cls("visual-direction", "spec.vehicle_placement", spec.get("vehicle_placement"),
                                    "owner composition choice 2026-12-11; anchors are image-space proposals")
    out["horizon_vanishing_points"] = top(_cls("image-space-estimate", "evidence.2.horizon_y_px", meas.get("horizon_y_px"),
                                               meas.get("method"))) if meas.get("horizon_y_px") is not None else _cls("missing", None)
    out["ground_plane_geometry"] = _cls("proposed-design", "spec.ground_plane", None, spec.get("ground_plane"))
    out["shadows_reflections"] = _cls("missing", None, None, "no shadow, reflection or contact-shadow evidence in any spec")
    out["lighting_seasonal"] = _cls("visual-direction", "spec.lighting_profile", spec.get("lighting_profile"), spec.get("seasonal_profile"))

    prof = native.get(spec.get("native_screen_profile"))
    canvas = list(spec.get("canvas") or [])
    if prof and canvas == [prof["width"], prof["height"]]:
        out["native_canvas_safe_areas"] = _cls("pinned-reviewed", "native-screen-profiles r2", f"{canvas[0]}x{canvas[1]}",
                                               "dimensions pinned; safe areas are proposals")
    else:
        out["native_canvas_safe_areas"] = _cls("missing", "spec.native_screen_profile", spec.get("native_screen_profile"),
                                               "canvas is not a profile in the pinned native matrix")
    return out


def build(specs, registry, native_profiles, contract_sha256):
    native = {p["id"]: p for p in native_profiles}
    meas = {m["id"]: m for m in registry["measurements"] + registry["original_measurements"]}
    layouts, findings = [], []
    for L in LAYOUTS:
        comps = {}
        for cid in L["compositions"]:
            s = specs.get(cid)
            if not s:
                findings.append({"layout": L["id"], "composition": cid, "kind": "missing-specification"})
                continue
            if s.get("destination") != L["destination"]:
                findings.append({"layout": L["id"], "composition": cid, "kind": "cross-destination-specification"})
            if s.get("lighting_profile") != L["lighting"]:
                findings.append({"layout": L["id"], "composition": cid, "kind": "wrong-background-family", "detail": s.get("lighting_profile")})
            ref = s["evidence"]["1_original_approved_visual_reference"]
            m = meas.get(ref.get("measurement_id"), {})
            params = classify(s, native, m.get("illustrated_values") or {})
            profile = "sport-turned" if str(s.get("steering_profile", "")).startswith("sport") else "signature-straight"
            steer = params["wheel_steering"].get("value")
            if profile == "sport-turned" and not steer:
                findings.append({"layout": L["id"], "composition": cid, "kind": "incorrect-wheel-steering", "detail": "sport profile without nonzero steering"})
            if profile == "signature-straight" and steer:
                findings.append({"layout": L["id"], "composition": cid, "kind": "incorrect-wheel-steering", "detail": "signature profile with steering"})
            if profile not in L["vehicle_profiles"] and L["vehicle_profiles"]:
                findings.append({"layout": L["id"], "composition": cid, "kind": "vehicle-profile-not-in-layout", "detail": profile})
            if profile in L["vehicle_profiles"] and s.get("vehicle_placement") not in L["vehicle_profiles"][profile]:
                findings.append({"layout": L["id"], "composition": cid, "kind": "unauthorized-placement", "detail": s.get("vehicle_placement")})
            if m.get("steering") and m["steering"] != ("straight" if profile == "signature-straight" else "turned"):
                findings.append({"layout": L["id"], "composition": cid, "kind": "steering-measured-on-other-profile",
                                 "detail": f"{profile} geometry measured on a {m['steering']}-wheel reference ({m.get('vehicle')})"})
            if params["native_canvas_safe_areas"]["class"] == "missing":
                findings.append({"layout": L["id"], "composition": cid, "kind": "incorrect-native-dimensions", "detail": s.get("native_screen_profile")})
            if L["destination"] == "customer-room" and str(s.get("camera_profile_id", "")).startswith("mp-"):
                findings.append({"layout": L["id"], "composition": cid, "kind": "inherited-marketpass-geometry"})
            if s.get("oem") != "infiniti":
                findings.append({"layout": L["id"], "composition": cid, "kind": "not-infiniti-geometry", "detail": f"specification measured for {s.get('oem')}"})
            comps[cid] = {"camera_profile": s.get("camera_profile_id"), "reference": {"file": ref["reference"], "sha256": ref["sha256"],
                          "kind": ref["kind"], "measurement": ref.get("measurement_id")}, "steering_profile": profile,
                          "placement": s.get("vehicle_placement"), "parameters": params,
                          "owner_direction": OWNER_DIRECTIONS.get(s.get("camera_profile_id"))}
        production = all(p["class"] in PRODUCTION or (k == "native_canvas_safe_areas" and p["class"] == "pinned-reviewed")
                         for c in comps.values() for k, p in c["parameters"].items()) and bool(comps)
        weakest = {k: min((c["parameters"][k]["class"] for c in comps.values()), key=CLASSES.index) for k in PARAMETERS} if comps else {}
        layouts.append({"id": L["id"], "name": L["name"], "destination": L["destination"], "lighting": L["lighting"],
                        "vehicle_profiles": L["vehicle_profiles"], "compositions": comps, "weakest_class_by_parameter": weakest,
                        "production_authority": production, "status": "held" if not production else "certified"})

    # Customer Room layouts must be independent of each other and of MarketPASS.
    cr = [c for L in layouts if L["destination"] == "customer-room" for c in L["compositions"].values()]
    if len(cr) == 2 and (cr[0]["reference"]["sha256"] == cr[1]["reference"]["sha256"] or cr[0]["reference"]["measurement"] == cr[1]["reference"]["measurement"]):
        findings.append({"layout": "CR-G02", "kind": "customer-room-layouts-not-independent",
                         "detail": "CR-01 and CR-02 share one reference image and one measurement"})
    if any("historical" in L["compositions"][c]["reference"]["kind"] or L["compositions"][c]["reference"]["file"].startswith("originals/")
           for L in layouts for c in L["compositions"]):
        findings.append({"kind": "historical-artwork-as-measurement-reference",
                         "detail": "allowed as a measurement reference only; never a generation input or coverage"})
    for L in layouts:
        # Geometry is shared when the same measurement on the same image drives
        # both layouts; tiles of one overview sheet are separate measurements.
        key = lambda c: (c["reference"]["sha256"], c["reference"]["measurement"])
        refs = {key(c) for c in L["compositions"].values()}
        sharing = sorted(M["id"] for M in layouts if M["id"] != L["id"] and refs & {key(c) for c in M["compositions"].values()})
        if sharing:
            findings.append({"layout": L["id"], "kind": "geometry-shared-with-other-layout", "detail": sharing,
                             "owner_direction": next((c["owner_direction"] for c in L["compositions"].values() if c["owner_direction"]), None)})
    body = {"schema": SCHEMA, "governing_contract_sha256": contract_sha256, "layouts": layouts,
            "findings": sorted(findings, key=lambda f: json.dumps(f, sort_keys=True)),
            "production_authority": False if not all(L["production_authority"] for L in layouts) else True,
            "generation_authorized": False, "standing": "derived ledger; nothing measured, certified, registered or generated"}
    body["ledger_sha256"] = canonical_digest(body)
    return body


def load(native_path):
    specs = {json.loads(p.read_text())["composition_id"]: json.loads(p.read_text()) for p in sorted((HERE / "out").glob("*.spec.json"))}
    registry = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    native = json.loads(Path(native_path).read_text())["profiles"] if native_path else \
        json.loads((HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())["profiles"]
    return specs, registry, native


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--native", help="native screen-profile manifest (default: pinned r2 copy)")
    ap.add_argument("--out", default=str(HERE / "out" / "six-layout-authority-v1.json"))
    a = ap.parse_args()
    specs, registry, native = load(a.native)
    ledger = build(specs, registry, native, registry["governing_contract"]["sha256"])
    Path(a.out).write_text(json.dumps(ledger, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"layouts": {L["id"]: L["status"] for L in ledger["layouts"]}, "findings": len(ledger["findings"]),
                      "production_authority": ledger["production_authority"], "ledger_sha256": ledger["ledger_sha256"]}))


if __name__ == "__main__":
    main()

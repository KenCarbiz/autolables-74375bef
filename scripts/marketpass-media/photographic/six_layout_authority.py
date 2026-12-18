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

Readiness is four separate states per layout (see readiness_states.py): planned,
generation_eligible, independently_approved and deliverable. Each has its own
requirements; a state is achieved only when its own requirements and the
preceding state are both achieved. A layout is held until deliverable.
"""
import argparse
import hashlib
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import identity as ID  # noqa: E402
import infiniti_inventory_calibration as F  # noqa: E402
import marketpass_camera_standard as MC  # noqa: E402
import readiness_states as RS  # noqa: E402
from historical_set import load_full_historical  # noqa: E402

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
OWNER_DIRECTIONS = {"mp-locked-straight": MC.owner_direction()}
SCENE_CONTRACT = HERE.parent / "marketpass-virtual-scene-contract-v1.json"


def canonical_digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _cls(name, source, value=None, note=None):
    e = {"class": name, "source": source}
    if value is not None:
        e["value"] = value
    if note:
        e["note"] = note
    return e


def _certified(spec, n, accounts=frozenset(), blocked=frozenset()):
    """Classes 5 and 6 count only as a record with a pinned-looking evidence digest that is not historical or an illustration,
    and reviewer (and measurer) ids that are registered account ids. A display name is never evidence."""
    rec = spec["evidence"].get(n)
    ok = isinstance(rec, dict) and bool(re.fullmatch(r"[0-9a-f]{64}", str(rec.get("evidence_sha256", "")))) \
        and str(rec["evidence_sha256"]) not in blocked and bool(rec.get("reviewed_by")) \
        and ID.is_account_id(rec.get("reviewed_by_id")) and rec["reviewed_by_id"] in accounts
    if ok and n.startswith("5_"):
        ok = ID.is_account_id(rec.get("measured_by_id")) and rec["measured_by_id"] in accounts and rec["measured_by_id"] != rec["reviewed_by_id"]
    return ok


def calibration_valid(spec, accounts, blocked, pinned):
    """An authoritative calibration lifts the historical estimate cap only as a pinned, non-historical record by a registered calibrator."""
    rec = (spec["evidence"].get("authoritative_calibration") or {})
    d = str(rec.get("evidence_sha256", ""))
    return bool(re.fullmatch(r"[0-9a-f]{64}", d)) and d in pinned and d not in blocked and ID.is_account_id(rec.get("calibrated_by_id")) \
        and rec["calibrated_by_id"] in accounts


def classify(spec, native, illustrated, accounts=frozenset(), blocked=frozenset()):
    ev = spec["evidence"]
    prop, rep = ev.get("3_proposed_design_specification") or {}, ev.get("4_reproduced_virtual_scene_parameter") or {}
    cam, bfit = rep.get("camera") or {}, rep.get("building_fit") or {}
    meas = ev.get("2_image_space_measurement") or {}
    out = {}

    def top(base):
        if _certified(spec, "6_independently_approved_photographic_composition", accounts, blocked):
            return _cls("independently-certified", "evidence.6", base.get("value"))
        if _certified(spec, "5_verified_physical_measurement", accounts, blocked):
            return _cls("verified-physical", "evidence.5", base.get("value"))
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
                                                 "fitted to image-space points marked by eye")) if bfit.get("facade_yaw_deg_to_image_plane") is not None else _cls("missing", None)
    out["architectural_proportions"] = top(_cls("image-space-estimate", "evidence.4.building_fit.building_height_m", bfit.get("building_height_m"),
                                                "assumed facade height; no survey or architectural drawing")) if bfit.get("building_height_m") is not None else _cls("missing", None)
    out["vehicle_distance_scale"] = top(_cls("reproduced-virtual", "evidence.4.camera.distance_m", cam.get("distance_m"),
                                             "scale from third-party published vehicle dimensions, not OEM data")) if cam.get("distance_m") is not None else _cls("missing", None)
    steer = prop.get("steering_candidate_deg")
    out["wheel_steering"] = top(flag(_cls("proposed-design", "evidence.3.steering_candidate_deg", steer,
                                          "candidate only; nonzero steering needs verification" if steer else None),
                                     ("wheel_steer_deg",))) if steer is not None else _cls("missing", None)
    out["vehicle_placement"] = top(_cls("visual-direction", "spec.vehicle_placement", spec.get("vehicle_placement"),
                                        "owner composition choice 2026-12-11; anchors are image-space proposals"))
    out["horizon_vanishing_points"] = top(_cls("image-space-estimate", "evidence.2.horizon_y_px", meas.get("horizon_y_px"),
                                               meas.get("method"))) if meas.get("horizon_y_px") is not None else _cls("missing", None)
    out["ground_plane_geometry"] = _cls("proposed-design", "spec.ground_plane", None, spec.get("ground_plane"))
    out["shadows_reflections"] = _cls("missing", None, None, "no shadow, reflection or contact-shadow evidence in any spec")
    out["lighting_seasonal"] = top(_cls("visual-direction", "spec.lighting_profile", spec.get("lighting_profile"), spec.get("seasonal_profile")))

    prof = native.get(spec.get("native_screen_profile"))
    canvas = list(spec.get("canvas") or [])
    if prof and canvas == [prof["width"], prof["height"]]:
        out["native_canvas_safe_areas"] = _cls("pinned-reviewed", "native-screen-profiles r2", f"{canvas[0]}x{canvas[1]}",
                                               "dimensions pinned; safe areas are proposals")
    else:
        out["native_canvas_safe_areas"] = _cls("missing", "spec.native_screen_profile", spec.get("native_screen_profile"),
                                               "canvas is not a profile in the pinned native matrix")
    return out


def registry_digests(registry):
    """(illustration digests, pinned digest -> registry id) from the registry; digests normalised to lowercase."""
    illus = {r["sha256"].lower() for r in registry["references"] if r["file"].lower().endswith(".png")}
    pinned = {r["sha256"].lower(): r["id"] for r in registry["references"]}
    pinned.update({i["sha256"].lower(): i["id"] for i in registry["original_photographic_references"]["items"]})
    return illus, pinned


BORROWABLE = ("camera_height_position", "vehicle_yaw_pitch_orientation", "lens_focal_length", "building_perspective_angle", "architectural_proportions",
              "vehicle_distance_scale", "wheel_steering", "horizon_vanishing_points")


def historical_digests(registry):
    return set(load_full_historical()) | {i["sha256"].lower() for i in registry["original_photographic_references"]["items"]} | \
        {r["sha256"].lower() for r in registry["references"] if "historical" in r["role"]}


def spec_geometry(spec):
    """The Inventory geometry numbers a specification carries, named as the framework parameters."""
    e = spec["evidence"]
    d3, rep_ = e.get("3_proposed_design_specification") or {}, e.get("4_reproduced_virtual_scene_parameter") or {}
    return {"camera_height_m": d3.get("camera_height_m"), "vehicle_yaw_deg": d3.get("vehicle_yaw_deg"), "lens_equivalent_mm": d3.get("lens_equivalent_mm"),
            "front_wheel_steer_deg": d3.get("steering_candidate_deg"), "camera_distance_m": (rep_.get("camera") or {}).get("distance_m"),
            "horizon_y_norm": (spec.get("anchors_normalized") or {}).get("horizon_norm"),
            "vehicle_anchor_norm": (spec.get("anchors_normalized") or {}).get("vehicle_centre_norm"),
            "vehicle_width_norm": (rep_.get("measured_on_proof") or {}).get("vehicle_width_norm"),
            "facade_perspective_deg": (rep_.get("building_fit") or {}).get("facade_yaw_deg_to_image_plane"),
            "facade_vanishing_points_px": (rep_.get("building_fit") or {}).get("vanishing_point_px")}


def _same(a, b):
    """Numbers or lists of numbers equal within 1e-9; anything else (missing, non-numeric) is different."""
    fa, fb = list(F._flat(a)), list(F._flat(b))
    return bool(fa) and len(fa) == len(fb) and all(abs(x - y) <= 1e-9 for x, y in zip(fa, fb))


def _points(m):
    return canonical_digest({k: m.get(k) for k in ("vehicle_points", "building_points", "horizon_y")})


def build(specs, registry, native_profiles, contract_sha256, evidence=None):
    """evidence (optional): surface (per layout), framework (per layout), delivery. Absent evidence is unmet, never assumed."""
    evidence = dict(evidence or {})
    native = {p["id"]: p for p in native_profiles}
    meas = {m["id"]: m for m in registry["measurements"] + registry["original_measurements"]}
    illus, pinned = registry_digests(registry)
    hyundai = F.hyundai_pilot_values()
    accounts = frozenset(evidence.get("accounts") or ())
    hist = historical_digests(registry)
    blocked = frozenset(illus | hist)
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
            params = classify(s, native, m.get("illustrated_values") or {}, accounts, blocked)
            if ((evidence.get("surface") or {}).get(L["id"]) or {}).get("certified") is True:
                for k in ("shadows_reflections", "ground_plane_geometry"):
                    params[k] = _cls("verified-physical", "shadow-reflection-ground-acceptance certified_measurement")
            # The historical cap is applied last, after every promotion, so no later upgrade can lift it.
            if str(ref.get("sha256", "")).strip().lower() in hist and not calibration_valid(s, accounts, blocked, frozenset(pinned)):
                # The cap applies after any promotion: a certification recorded on historical artwork cannot lift an estimate.
                for k in PARAMETERS:
                    if k != "native_canvas_safe_areas" and CLASSES.index(params[k]["class"]) > CLASSES.index("image-space-estimate"):
                        params[k] = dict(params[k], **{"class": "image-space-estimate", "capped_by": "historical-artwork-is-secondary-measurement-evidence"})
            profile = "sport-turned" if str(s.get("steering_profile", "")).startswith("sport") else "signature-straight"
            steer = params["wheel_steering"].get("value")
            if profile == "sport-turned" and steer is not None and not steer:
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
            rd = str(ref.get("sha256", "")).strip().lower()
            if rd in illus:
                findings.append({"layout": L["id"], "composition": cid, "kind": "reference-is-registry-illustration",
                                 "detail": "the approved reference digest is an annotated illustration in the registry, not an original photograph"})
            elif rd in hist:
                findings.append({"layout": L["id"], "composition": cid, "kind": "reference-is-historical-artwork",
                                 "detail": "historical artwork is secondary, measurement-only evidence and can never be the primary reference"})
            elif rd not in pinned:
                findings.append({"layout": L["id"], "composition": cid, "kind": "reference-not-a-pinned-original",
                                 "detail": "the primary reference digest is not pinned in the reference registry"})
            if L["destination"] == "inventory":
                vals = spec_geometry(s)
                hits = sorted(n for n, v in vals.items() if any(F.hyundai_match(n, x, hyundai) is not None
                                                                for x in F._flat(v)))
                if hits or s.get("oem") != "infiniti":
                    for k in BORROWABLE:
                        params[k] = _cls("missing", None, None, "Hyundai pilot; not reused")
                if hits:
                    findings.append({"layout": L["id"], "composition": cid, "kind": "not-infiniti-geometry", "detail": "values equal the Hyundai pilot: " + ",".join(hits)})
                slot = f"inv-infiniti-{'frontal' if L['id'] == 'RI-G01' else 'off-angle'}-{profile}"
                fwv = (((evidence.get("framework") or {}).get(L["id"]) or {}).get("values") or {}).get(slot)
                if fwv is None:
                    findings.append({"layout": L["id"], "composition": cid, "kind": "inventory-geometry-not-from-reviewed-framework",
                                     "detail": f"slot {slot} is not independently reviewed"})
                else:
                    off = sorted(n for n, v in vals.items() if not _same(v, fwv.get(n)))
                    if off:
                        findings.append({"layout": L["id"], "composition": cid, "kind": "inventory-geometry-not-from-reviewed-framework",
                                         "detail": f"specification differs from reviewed slot {slot}: " + ",".join(off)})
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
    crl = [L for L in layouts if L["destination"] == "customer-room"]
    cr = [c for L in crl for c in L["compositions"].values()]
    for L in crl:
        for c in L["compositions"].values():
            if str(c["reference"]["sha256"]).strip().lower() not in pinned:
                findings.append({"layout": L["id"], "kind": "customer-room-reference-not-registry-pinned",
                                 "detail": "the Customer Room reference digest is not pinned in the registry"})
    if len(cr) == 2:
        d = [str(c["reference"]["sha256"]).strip().lower() for c in cr]
        pid = [pinned.get(x) for x in d]
        mp = [meas.get(c["reference"]["measurement"], {}) for c in cr]
        shared = [n for n, same in (("filename", cr[0]["reference"]["file"] == cr[1]["reference"]["file"]),
                                    ("sha256", d[0] == d[1]),
                                    ("registry-id", pid[0] is not None and pid[0] == pid[1]),
                                    ("measurement-record", cr[0]["reference"]["measurement"] == cr[1]["reference"]["measurement"] or _points(mp[0]) == _points(mp[1]))) if same]
        if d[0] == d[1] or cr[0]["reference"]["measurement"] == cr[1]["reference"]["measurement"]:
            findings.append({"layout": "CR-G02", "kind": "customer-room-layouts-not-independent",
                             "detail": "CR-01 and CR-02 share one reference image and one measurement"})
        if shared:
            for lid in ("CR-G01", "CR-G02"):
                findings.append({"layout": lid, "kind": "customer-room-reference-not-distinct", "detail": shared,
                                 "rule": "CR-G01 and CR-G02 each need their own original file, SHA-256 and measurement record"})
    visual = evidence.get("visual") or {}
    ident = visual.get("_customer_room_identity")
    if ident is not None and not ident["distinct"]:
        for lid in ("CR-G01", "CR-G02"):
            findings.append({"layout": lid, "kind": "customer-room-visual-reference-not-distinct", "detail": ident["same"],
                             "rule": ident["rule"]})
    for L in layouts:
        v = visual.get(L["id"])
        prim = (v or {}).get("primary")
        L["visual_authority"] = {"bound": bool(v and v["bound"]), "evidence_class": "visual-direction",
                                 "primary": {k: prim[k] for k in ("image", "tile", "sha256", "vehicle", "lighting")} if prim else None,
                                 "corroborating": [f"{c['image']}#{c['tile']}" for c in (v or {}).get("corroborating", [])],
                                 "blocker": (v or {}).get("blocker") or (None if v else "visual authority not evaluated"),
                                 "superseded": (v or {}).get("superseded", []),
                                 "standing": "appearance and composition only; an annotated illustration never satisfies G7 or surface certification"}
        if L["destination"] == "customer-room":
            import customer_room_design_targets as DT
            t = DT.TARGETS[L["id"]]
            L["design_target"] = {"class": DT.CLASS, "source": DT.SOURCE, "values": {k: v2 for k, v2 in t.items() if k != "visual_reference"}, "visual_reference": t["visual_reference"],
                                  "standing": "design direction for implementation planning; not a measurement and not authorization to generate"}
        if L["id"] == "MP-G01" and prim and prim["image"] == "ref-mp-dusk":
            if any(c["reference"]["measurement"] == "mp-daylight" for c in L["compositions"].values()):
                findings.append({"layout": "MP-G01", "kind": "marketpass-dusk-specification-measured-on-daylight-sheet",
                                 "detail": "MP-01 and MP-02 keep the daylight sheet as their measurement record so the single standardized camera record is unchanged; "
                                           "visual authority is the dusk sheet"})
    import customer_room_design_targets as DT
    mpcam = DT.marketpass_camera(next((s_ for s_ in specs.values() if s_.get("destination") == "marketpass"), {}))
    for cid in sorted(DT.COMPOSITION):
        if cid in specs:
            for prob in DT.spec_problems(cid, specs[cid], mpcam):
                findings.append({"layout": DT.COMPOSITION[cid], "composition": cid, "kind": "customer-room-spec-not-owner-target", "detail": prob})
    for prob in DT.problems(DT.TARGETS, mpcam):
        for lid in ([prob.split(":")[0]] if prob.split(":")[0] in DT.TARGETS else sorted(DT.TARGETS)):
            findings.append({"layout": lid, "kind": "customer-room-design-target-inherits-marketpass-camera", "detail": prob})
    cam = MC.check(specs)
    contract_camera = evidence.get("marketpass_contract_camera")
    if contract_camera is None:
        contract_camera = json.loads(SCENE_CONTRACT.read_text())["cameras"]["marketpass-signature"]
    cam["design_target"] = MC.design_target_lineage(contract_camera)
    for prob in cam["design_target"]["problems"]:
        for lid in ("MP-G01", "MP-G02"):
            findings.append({"layout": lid, "kind": "marketpass-camera-supersession-not-attributed", "detail": prob})
    owner_of = {c: L["id"] for L in layouts for c in L["compositions"]}
    for d in cam["divergences"]:
        for c in ([d["composition"]] if "composition" in d else d.get("compositions", [])):
            findings.append({"layout": owner_of.get(c), "composition": c, "kind": "marketpass-camera-divergence", "detail": {k: v for k, v in d.items() if k not in ("composition", "compositions")}})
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
    findings = sorted(findings, key=lambda f: json.dumps(f, sort_keys=True))
    ev = {**evidence, "camera": cam, "blocked_digests": sorted(blocked)}
    digests = {}
    for L in layouts:
        digests[L["id"]] = {specs[c]["evidence"]["6_independently_approved_photographic_composition"]["evidence_sha256"] for c in L["compositions"]
                            if c in specs and _certified(specs[c], "6_independently_approved_photographic_composition", accounts, blocked)}
    ev["other_layout_approval_digests"] = digests
    for L in layouts:
        reqs = RS.layout_requirements(next(x for x in LAYOUTS if x["id"] == L["id"]), specs, findings, L["weakest_class_by_parameter"], ev)
        L["readiness"] = RS.chain(reqs)
        L["parameter_readiness"] = {k: RS.parameter_state(c) for k, c in L["weakest_class_by_parameter"].items()}
        L["status"] = "certified" if L["production_authority"] and L["readiness"]["deliverable"]["achieved"] else "held"
        first = next((s for s in RS.STATES if not L["readiness"][s]["achieved"]), None)
        L["held_at"] = first
        L["unmet"] = {s: L["readiness"][s]["unmet"] for s in RS.STATES if not L["readiness"][s]["achieved"]}
    catalog = {L["id"]: {st: [r["id"] for r in L["readiness"][st]["requirements"]] for st in RS.STATES} for L in layouts}
    body = {"schema": SCHEMA, "governing_contract_sha256": contract_sha256, "layouts": layouts,
            "requirement_set": {"by_layout": catalog, "digest": canonical_digest(catalog),
                                "rule": "requirement ids are defined in readiness_states.py; a ledger whose set differs from a fresh derivation is refused"},
            "terminology": {"states": RS.STATES, "chain": "deliverable needs independently_approved, which needs generation_eligible, which needs planned",
                            "rule": "each state is evaluated on its own requirements; no state is implied by another state's label or by a recorded approval"},
            "marketpass_camera": cam,
            "evidence_sources": {k: canonical_digest(v) for k, v in sorted(evidence.items())},
            "findings": findings,
            "production_authority": all(L["status"] == "certified" for L in layouts),
            "generation_authorized": False, "standing": "derived ledger; nothing measured, certified, registered or generated"}
    body["ledger_sha256"] = canonical_digest(body)
    return body


def load(native_path):
    specs = {json.loads(p.read_text())["composition_id"]: json.loads(p.read_text()) for p in sorted((HERE / "out").glob("*.spec.json"))}
    registry = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    native = json.loads(Path(native_path).read_text())["profiles"] if native_path else \
        json.loads((HERE.parent / "native-screen-profiles-r2.pinned.json").read_text())["profiles"]
    return specs, registry, native


def load_evidence(registry):
    """Surface acceptance, INFINITI Inventory framework, visual authority and reviewer accounts, from committed files.

    The documents are validated first and the required sets come from code, so an edited document is refused."""
    import surface_acceptance as SA
    import visual_authority as VA
    surface_doc = json.loads((HERE / "shadow-reflection-ground-acceptance-v1.json").read_text())
    fw_doc = json.loads((HERE / "infiniti-inventory-calibration-framework-v1.json").read_text())
    problems = SA.validate_spec(surface_doc) + F.slot_set_problems(fw_doc)
    if problems:
        raise ValueError("evidence documents are invalid: " + "; ".join(problems))
    illus, pinned = registry_digests(registry)
    blocked = frozenset(illus | set(load_full_historical()) | {i["sha256"].lower() for i in registry["original_photographic_references"]["items"]}
                        | {r["sha256"].lower() for r in registry["references"] if "hyundai" in (r["file"] + r["role"]).lower() or "historical" in r["role"]})
    ann, reg, auth, fps = VA.load()
    accounts = ID.load_accounts()
    roles = ID.load_roles()
    nonblocked_pinned = frozenset(pinned) - blocked
    return {"surface": SA.evaluate(surface_doc, frozenset(illus), accounts, nonblocked_pinned, roles),
            "framework": F.evaluate(fw_doc, blocked_digests=blocked, accounts=accounts, pinned=nonblocked_pinned, roles=roles)[0],
            "visual": VA.evaluate(ann, reg, auth, fps), "accounts": sorted(ID.load_accounts()), "roles": ID.load_roles(),
            "_documents": {"surface": surface_doc, "framework": fw_doc, "annotations": ann, "fingerprints": fps}}


def derive_ledger(native_path=None):
    """Re-derive the whole ledger from the committed specifications, registry and evidence documents."""
    specs, registry, native = load(native_path)
    evidence = load_evidence(registry)
    docs = evidence.pop("_documents")
    ledger = build(specs, registry, native, registry["governing_contract"]["sha256"], evidence)
    ledger["evidence_sources"].update({"surface_acceptance_spec_sha256": canonical_digest(docs["surface"]), "inventory_framework_sha256": canonical_digest(docs["framework"]),
                                "reference_annotations_sha256": canonical_digest(docs["annotations"]), "reference_fingerprints_sha256": canonical_digest(docs["fingerprints"])})
    ledger.pop("ledger_sha256", None)
    ledger["ledger_sha256"] = canonical_digest(ledger)
    return ledger


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--native", help="native screen-profile manifest (default: pinned r2 copy)")
    ap.add_argument("--out", default=str(HERE / "out" / "six-layout-authority-v1.json"))
    a = ap.parse_args()
    ledger = derive_ledger(a.native)
    Path(a.out).write_text(json.dumps(ledger, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"layouts": {L["id"]: L["status"] for L in ledger["layouts"]}, "findings": len(ledger["findings"]),
                      "production_authority": ledger["production_authority"], "ledger_sha256": ledger["ledger_sha256"]}))


if __name__ == "__main__":
    main()

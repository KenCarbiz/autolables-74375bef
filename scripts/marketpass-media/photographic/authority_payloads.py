"""Prepare (never submit) the Super Admin proposals for the photographic
authority, and the register of reference exceptions, evidence classes and
unresolved calibration uncertainty.

Nothing here touches a database. The payloads are what a Super Admin would
pass to mp_admin_propose_camera_targets / mp_admin_propose_photo_design; a
different Super Admin must certify each against independent evidence.
"""
import json
import math
import sys
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "out"
sys.path.insert(0, str(HERE))
import geometry as G  # noqa: E402

CONTRACT = {"contractRepository": "KenCarbiz/marketpass-artwork", "contractCommit": "9fa920f588501a066151f4467d9970898c1a6c1a",
            "contractSha256": "6565f821c9d845a8686f59705a39fa870e14a1b9df57bc5e5974e13973201de1"}
BUILDING_SUBJECT = {"marketpass": "infiniti-marketpass-rear-right", "customer-room": "infiniti-customer-room-panoramic",
                    "inventory-frontal": "hyundai-inventory-frontal", "inventory-off-angle": "hyundai-inventory-off-angle"}


def ackermann_inner(outer, wb, tr):
    return math.degrees(math.atan(wb / (wb / math.tan(math.radians(outer)) - tr)))


def build():
    refs = G.load_refs()
    specs = {p.stem.split(".")[0]: json.loads(p.read_text()) for p in sorted(OUT.glob("*.spec.json"))}
    pilot = {p.name.split(".")[0]: json.loads(p.read_text()) for p in sorted((OUT / "hyundai-pilot").glob("*.spec.json"))}
    digests = json.loads((OUT / "proof-digests.json").read_text())
    scene_sha = __import__("hashlib").sha256((HERE.parent / "marketpass-virtual-scene-contract-v1.json").read_bytes()).hexdigest()
    ill = {r["id"]: r["sha256"] for r in refs["references"]}
    orig = {i["id"]: i["sha256"] for i in refs["original_photographic_references"]["items"]}

    import compositions as C
    mt = C.MP_TARGETS
    camera = {"profile": "mp-locked-straight", "expected_revision": 0, "targets": dict(CONTRACT, sceneContractSha256=scene_sha, orientation="driver-side-front-three-quarter-nose-left",
              yawDegFromHeadOn=mt["yaw_deg_from_head_on"], cameraHeightM=mt["camera_height_m"], lensEquivalentMm=mt["lens_equivalent_mm"], rollDeg=mt["roll_deg"],
              wheelSteeringDeg=mt["wheel_steering_deg"]),
              "reason": ("Owner design direction 2026-12-17 22:13: one standardized MarketPASS Signature camera for dusk and daylight; "
                         f"{mt['camera_height_m']} m paired with {mt['lens_equivalent_mm']} mm is a virtual design target (supersedes 0.61 m of 2026-12-15 11:37)"),
              "note": "Customer Room has no camera row in this authority (independent, held); Inventory cameras keep their own revisions and inherit nothing"}

    import customer_room_design_targets as DT
    inv_cams = [{"profile": "hyundai-" + prof, "expected_revision": "current", "targets": dict(CONTRACT, sceneContractSha256=scene_sha, orientation="driver-side-front-three-quarter-nose-left",
                 yawDegFromHeadOn=C.INV_YAW, cameraHeightM=C.INV_HEIGHT, lensEquivalentMm=70, rollDeg=0, wheelSteeringDeg=steer),
                 "reason": "HYUNDAI PILOT ONLY: Inventory common camera fitted on the owner's frontal and off-angle Hyundai pilot references (inventory_readiness.py); 1.24 m paired with 70 mm",
                 "oem_scope": "hyundai-pilot-only", "submittable": False,
                 "note": "independent of MarketPASS and Customer Room; not INFINITI geometry and never certifiable for INFINITI"} for prof, steer in (("ri-signature-straight", 0), ("ri-sport-turned", 15))]
    cr_cams = [{"profile": DT.PROFILES[lid], "targets": {"yawDegFromHeadOn": t["vehicle_yaw_deg"], "cameraHeightM": t["camera_height_m"], "lensEquivalentMm": t["focal_mm"],
                                                         "pitchDeg": t["pitch_deg"], "rollDeg": t["roll_deg"], "wheelSteeringDeg": 0,
                                                         "vehicleFrameWidthPct": t["vehicle_frame_width_pct"]},
                "class": DT.CLASS, "source": DT.SOURCE, "submittable": False,
                "note": "owner visual design target, not a measurement; not submittable: Customer Room is held and the proposed SQL has no per-layout Customer Room camera profile"}
               for lid, t in sorted(DT.TARGETS.items())]

    def bfit(cid):
        return specs[cid]["evidence"]["4_reproduced_virtual_scene_parameter"]["building_fit"]

    buildings = []
    b = bfit("MP-03")
    arch = specs["MP-03"]["evidence"]["4_reproduced_virtual_scene_parameter"]["architecture_reconstruction"]
    mp_spec = {"family": "marketpass-rear-right", "oem": "infiniti", "facadeYawToImagePlaneDeg": b["facade_yaw_deg_to_image_plane"],
               "projectedRooflineDeg": b["projected_roofline_deg"], "heightM": b["building_height_m"], "referenceSha256": ill["ref-mp-daylight"]}
    buildings.append({"subject": BUILDING_SUBJECT["marketpass"], "spec": mp_spec, "submittable": bool(arch["selected_plausible"]),
                      "note": "owner-selected baseline (2026-12-15 13:59): 60 m facade, 8 m showroom; roofline, right corner, entrance, signage and scale reproduced from the illustration; "
                              + arch["inconsistency"],
                      "comparison_heights_m": [r["showroom_height_m"] for r in arch["comparison"]], "plausible_heights_m": [r["showroom_height_m"] for r in arch["comparison"] if r["plausible"]]})
    b = bfit("CR-01")
    buildings.append({"subject": BUILDING_SUBJECT["customer-room"], "submittable": False,
                      "note": "fitted on historical artwork (secondary, measurement-only evidence); never a submittable design value",
                      "spec": {"family": "customer-room-panoramic", "oem": "infiniti", "facadeYawToImagePlaneDeg": b["facade_yaw_deg_to_image_plane"],
                               "projectedRooflineDeg": b["projected_roofline_deg"], "heightM": b["building_height_m"], "referenceSha256": orig["orig-cr-qx60-white-dealership"]}})
    pilot_buildings = []
    for fam, cid in (("inventory-frontal", "RI-01"), ("inventory-off-angle", "RI-03")):
        b = pilot[cid]["evidence"]["4_reproduced_virtual_scene_parameter"]["building_fit"]
        pilot_buildings.append({"subject": BUILDING_SUBJECT[fam], "submittable": False, "oem_scope": "hyundai-pilot-only",
                          "spec": {"family": fam, "oem": "hyundai", "facadeYawToImagePlaneDeg": b["facade_yaw_deg_to_image_plane"] if fam != "inventory-frontal" else 0.0,
                                   "projectedRooflineDeg": b["projected_roofline_deg"] if fam != "inventory-frontal" else 0.0, "heightM": b["building_height_m"],
                                   "referenceSha256": ill["ref-grid-b"]},
                          "note": "illustration-derived; no original Inventory architecture exists in the pinned repository"})

    tuc = refs["vehicles"]["tucson"]
    steering = [{"subject": f"hyundai-tucson-sport-{d}", "lead": d == 15, "compare": d == 20, "submittable": False, "oem_scope": "hyundai-pilot-only",
                 "spec": {"outerDeg": d, "innerDeg": round(ackermann_inner(d, tuc["wheelbase_m"], tuc["track_m"]), 4), "rearDeg": 0,
                          "wheelbaseM": tuc["wheelbase_m"], "trackM": tuc["track_m"]}} for d in (15, 20, 12, 22)]

    def comp_payload(cid, s, profile, steering_subject):
        dest = s["destination"]
        fam = "marketpass" if dest == "marketpass" else "customer-room" if dest == "customer-room" else ("inventory-frontal" if cid in ("RI-01", "RI-02") else "inventory-off-angle")
        return {"cameraProfile": profile, "cameraRevision": 1,
                "buildingSubject": BUILDING_SUBJECT[fam] if dest != "inventory" or s.get("oem") == "hyundai" else "infiniti-" + fam, "buildingRevision": 1,
                "steeringSubject": steering_subject, "steeringRevision": 1 if steering_subject else None,
                "nativeProfile": s["native_screen_profile"], "nativeProfileRevision": 1, "placement": s["vehicle_placement"], "lighting": s["lighting_profile"], "lightingRevision": 1,
                "proofSha256": digests[f"{cid}.png"]}

    comps = []
    for cid, s in specs.items():
        dest = s["destination"]
        if dest == "customer-room":
            match = not DT.spec_problems(cid, s)
            comps.append({"subject": cid, "spec": comp_payload(cid, s, s["camera_profile_id"], None), "submittable": False, "certifiable": False,
                          "matches_owner_targets": match,
                          "note": "not submittable: Customer Room is held" + ("" if match else "; the specification does not match the owner design targets")})
            continue
        if dest == "inventory":
            comps.append({"subject": cid, "spec": comp_payload(cid, s, s["camera_profile_id"], None), "submittable": False, "certifiable": False,
                          "note": "not submittable: no INFINITI Inventory camera, building or steering geometry exists; the Hyundai pilot payloads are in out/hyundai-pilot"})
            continue
        fam = "marketpass" if dest == "marketpass" else "customer-room" if dest == "customer-room" else ("inventory-frontal" if cid in ("RI-01", "RI-02") else "inventory-off-angle")
        payload = {"cameraProfile": "cr-independent" if dest == "customer-room" else s["camera_profile_id"], "cameraRevision": 1,
                   "buildingSubject": BUILDING_SUBJECT[fam], "buildingRevision": 1,
                   "steeringSubject": "hyundai-tucson-sport-15" if cid in ("RI-02", "RI-04") else None, "steeringRevision": 1 if cid in ("RI-02", "RI-04") else None,
                   "nativeProfile": s["native_screen_profile"], "nativeProfileRevision": 1, "placement": s["vehicle_placement"], "lighting": s["lighting_profile"], "lightingRevision": 1,
                   "proofSha256": digests[f"{cid}.png"]}
        comps.append({"subject": cid, "spec": payload, "submittable": False,
                      "certifiable": False, "oem_scope": "hyundai-pilot-only" if dest == "inventory" else None,
                      "note": {"marketpass": "waits for the MarketPASS building (blocked above)", "customer-room": "proposal allowed; certification refused while Customer Room is held",
                               "inventory": "Sport compositions lead with 15 deg; a 20 deg variant is proposed for comparison before final visual approval" if cid in ("RI-02", "RI-04") else ""}[dest],
                      "assumes": "camera, building, steering, lighting and native-profile revision 1 at the time of proposal"})
    lighting = [{"subject": "marketpass-dusk", "spec": {"destination": "marketpass", "timeOfDay": "dusk", "sunAzimuthDeg": 250, "sunElevationDeg": -4, "reflection": 0.18}},
                {"subject": "marketpass-daylight", "spec": {"destination": "marketpass", "timeOfDay": "daylight", "sunAzimuthDeg": 70, "sunElevationDeg": 55, "reflection": 0.05}},
                {"subject": "customer-room-dusk", "spec": {"destination": "customer-room", "timeOfDay": "dusk", "sunAzimuthDeg": 250, "sunElevationDeg": -4, "reflection": 0.18}},
                {"subject": "customer-room-daylight", "spec": {"destination": "customer-room", "timeOfDay": "daylight", "sunAzimuthDeg": 70, "sunElevationDeg": 55, "reflection": 0.05}},
                {"subject": "inventory-neutral-daylight", "spec": {"destination": "inventory", "timeOfDay": "neutral-daylight", "sunAzimuthDeg": 70, "sunElevationDeg": 55, "reflection": 0.05}}]
    native = []
    for cid in ("MP-03", "CR-01", "RI-01", "RI-01@4x3"):
        sp = specs[cid] if "@" not in cid else dict(specs["RI-01"], native_screen_profile="inventory-oem-signature-4x3", canvas=[1920, 1440])
        native.append({"subject": sp["native_screen_profile"], "spec": {"destination": sp["destination"], "width": sp["canvas"][0], "height": sp["canvas"][1],
                       "anchors": {"centered": {"vehicleX": 0.5}, "right": {"vehicleX": 0.66}} if sp["destination"] == "marketpass" else {"placement": {"vehicleX": (sp["anchors_normalized"]["vehicle_centre_norm"] or [0.5])[0]}},
                       "safeAreas": {k: v for k, v in sp["safe_areas_normalized"].items()}}})
    seasons = [{"subject": f"{dest}-{season}", "spec": {"destination": dest, "season": season,
                "climateRule": "winter only where the rooftop climate has seasonal snow (mp_climate_season); never FL, HI, PR, GU, VI, AS, MP" if season == "winter" else "calendar season, rooftop date"}}
               for dest in ("marketpass", "customer-room") for season in ("spring", "summer", "fall", "winter")]
    proposals = {"schema": "mp-photographic-authority-proposals-v1", "submitted": False, "lighting": lighting, "native_profiles": native, "seasons": seasons,
                 "standing": "prepared payloads only; not submitted, not certified, not registered; estimated physical measurements are never registered as verified",
                 "camera_targets": [camera], "customer_room_design_targets": cr_cams, "buildings": buildings, "steering": [], "compositions": comps,
                 "not_proposed": {"ri-signature-straight": "no INFINITI Inventory camera exists", "ri-sport-turned": "no INFINITI Inventory camera or Sport steering angle exists",
                                  "inventory-buildings": "no INFINITI Inventory architecture exists", "steering": "no INFINITI Sport steering angle exists"}}
    pilot_comps = [{"subject": "hyundai-" + cid, "spec": comp_payload(cid, s, "hyundai-" + s["camera_profile_id"], "hyundai-tucson-sport-15" if cid in ("RI-02", "RI-04") else None),
                    "submittable": False, "certifiable": False, "oem_scope": "hyundai-pilot-only"} for cid, s in sorted(pilot.items())]
    proposals["_hyundai_pilot"] = {"schema": "mp-hyundai-pilot-authority-proposals-v1", "submittable": False, "oem_scope": "hyundai-pilot-only",
                                   "standing": "Hyundai pilot values under Hyundai-only profile ids and subjects; never submittable, never INFINITI geometry",
                                   "camera_targets": inv_cams, "buildings": pilot_buildings, "steering": steering, "compositions": pilot_comps}

    cal = json.loads((OUT / "original-calibration-v1.json").read_text())
    hz = json.loads((OUT / "customer-room-horizon-v1.json").read_text())
    mp, cr = cal["families"]["marketpass"], cal["families"]["customer-room"]
    register = {
        "schema": "mp-reference-exceptions-and-uncertainty-v1",
        "evidence_classes": {
            "1_original_approved_visual_reference": "original artwork in KenCarbiz/marketpass-artwork at 48be5ade, digest-checked; never modified, never a generation input",
            "2_image_space_measurement": "by-eye landmarks (two independent markers where available) and detected facade segments",
            "3_proposed_design_specification": "owner design pairings: MarketPASS 38 deg / 0.61 m / 70 mm; Customer Room 28.3 deg / 70 mm with 0.73 m start and 0.82 m alternative (0.82 m selected for approval); Sport 15 deg lead, 20 deg comparison; showroom comparison heights 5-9 m",
            "4_reproduced_virtual_scene_parameter": "virtual cameras, buildings and steering in the ten composition specs",
            "5_verified_physical_measurement": "none exist",
            "6_independently_approved_photographic_composition": "none exist"},
        "reference_exceptions": [
            {"ref": "orig-qx65-luxe-radiant-white", "family": "marketpass", "reason": "individual yaw about 43.5 deg vs family 38 deg; preserved unmodified; future artwork follows the standardized profile"},
            {"ref": "orig-qx80-pure-radiant-white", "family": "marketpass", "reason": "individual yaw about 34.6 deg vs family 38 deg; preserved unmodified; future artwork follows the standardized profile"},
            {"ref": "orig-cr-qx65-white-dealership", "family": "customer-room", "reason": "different building massing (two-facade corner with stone block); vehicle-only evidence"},
            {"ref": "ref-inventory-blueprint (6ba7d286)", "family": "inventory", "reason": "illustration shows the MarketPASS rear-right building; superseded for Inventory"},
            {"ref": "annotated illustrations (all)", "family": "all", "reason": "AI-generated proposals; printed values are illustrative and internally inconsistent; never outrank the originals"}],
        "owner_pairings_on_originals": {
            "marketpass_38deg_0_61m_70mm": {"rms_px": mp["at_owner_38deg_0_61m_70mm"]["rms_px"], "rms_fraction_of_width": mp["at_owner_38deg_0_61m_70mm"]["rms_fraction_of_width"],
                                            "per_reference_rms_px": {r["ref"]: r["rms_px"] for r in mp["at_owner_38deg_0_61m_70mm"]["per_reference"]}},
            "customer_room_28_3deg_0_73m_70mm": {"rms_px": cr["at_owner_28_3deg_0_73m_70mm"]["rms_px"], "rms_fraction_of_width": cr["at_owner_28_3deg_0_73m_70mm"]["rms_fraction_of_width"]}},
        "unresolved_uncertainty": [
            {"item": "camera height vs focal length", "detail": "not separable on any original; MarketPASS: " + mp["proposed_camera_profile"]["height_and_focal"]},
            {"item": "Customer Room horizon", "detail": "facade vanishing-point rows: " + ", ".join(f"{k}: {v['horizon_row_px']} px (90% {v['bootstrap']['row_p05']}-{v['bootstrap']['row_p95']})" for k, v in hz["references"].items()),
             "camera_height_effect_70mm_m": {k: v["height_m"] for k, v in hz["camera_height_effect_70mm"].items()},
             "owner_starting_pairing_within_interval": hz["camera_height_effect_70mm"]["p95"]["height_m"] <= 0.73 <= hz["camera_height_effect_70mm"]["p05"]["height_m"]},
            {"item": "front-passenger contact", "detail": "partly hidden; markers differ by up to about 33 px; it is the main yaw lever"},
            {"item": "MarketPASS building", "detail": "no original building reference available (background candidates and REF-02 held, bytes not received); reconstructed with constrained 5-9 m showroom heights from the illustration; the illustration's base line is not reproducible from a 0.61 m eye height"},
            {"item": "Customer Room camera height", "detail": "0.82 m with a common horizon at row 420 reproduces the QX60 and QX80 originals more closely than 0.73 m (out/customer-room-height-comparison-v1.json); selected for owner approval, not verified"},
            {"item": "vehicle dimensions", "detail": "published third-party values; none verified; +/-10% changes do not alter conclusions"},
            {"item": "Inventory camera", "detail": "calibrated only on annotated illustrations (yaw about 24-26 deg, height about 1.0-1.1 m at 70 mm); no original Inventory artwork with architecture exists"}],
        "independent_reproduction": ["out/independent-reproduction-r2.json"]}
    return proposals, register


if __name__ == "__main__":
    p, r = build()
    hp = p.pop("_hyundai_pilot")
    (OUT / "authority-proposals-v1.json").write_text(json.dumps(p, indent=1) + "\n")
    (OUT / "hyundai-pilot" / "authority-proposals-hyundai-pilot-v1.json").write_text(json.dumps(hp, indent=1) + "\n")
    (OUT / "reference-exceptions-and-uncertainty-v1.json").write_text(json.dumps(r, indent=1) + "\n")
    print(json.dumps(r["owner_pairings_on_originals"], indent=1)); print(json.dumps(r["unresolved_uncertainty"][1], indent=1))

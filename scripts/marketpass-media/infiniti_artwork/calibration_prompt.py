"""MP-G01 private calibration: frozen prompt DRAFT, provenance record and calibration-only runner scope plan; MP-G02 daylight next step.

The draft is built only from the locked camera targets, the building direction B specifications (dusk derived from the daylight
architectural master) and the approved framing of the active virtual calibration records, on the owner's private calibration
canvas (MP-G01, 2560x1440, Option A, calibration engineering only). The architecture paragraph is generated from the master
geometry and is identical in the dusk and daylight drafts; only the lighting paragraph differs.

The draft is UNACCEPTED. It names no brand, prints no lettering and leaves the emblem and wordmark zones blank: the official logo file
is placed after generation (D8 option 1), never generated. Accepting the prompt is Ken's decision and is separate from V5, V6, V7, the
active-record adoption and every spend gate. The dusk and daylight drafts form a matched pair (only the lighting section differs); the
MP-G02 draft uses the same private canvas, proposed pending owner canvas adoption. The runner (calibration_runner.py) is mock-only;
the batch controller is not changed here and the commissioning dry run keeps refusing. Nothing here dispatches, charges or writes
outside out/.
"""
import re
import sys

from common import MEDIA, OUT, canonical, digest, load, rel, sha_file, write

import building_direction as B  # noqa: E402
import calibration_canvas_authority as CA  # noqa: E402
from pilot_prompts import COMMON_RULES, code_like  # noqa: E402

SCHEMA = "mp-infiniti-calibration-prompt-draft-v1"
PROMPT_OUT = OUT / "mp-g01-calibration-prompt-draft-v1.json"
PAIR_OUT = OUT / "mp-g01-g02-matched-pair-v1.json"
PAIR_SCHEMA = "mp-infiniti-matched-prompt-pair-v1"
SECTIONS = ("header", "architecture", "framing", "lighting", "prohibitions", "rules")
LIGHTING_SECTION = "lighting"
MP_G02_CANVAS_STATUS = "owner-selected private calibration canvas (#239 comment 7871614153)"
FREEZE_OUT = OUT / "mp-g01-g02-freeze-candidate-v1.json"
FREEZE_SCHEMA = "mp-infiniti-prompt-freeze-candidate-v1"
FREEZE_STATUS = "accepted in principle; final owner approval pending"
PROMPT_DECISION = {"issue": 239, "comment_id": 7871693720, "quote": "The prompt pair is accepted in principle, subject to Ken's final approval."}
CANVAS_DECISION = {"issue": 239, "comment_id": 7871614153, "canvas": [2560, 1440], "scope": "MP-G02 private calibration canvas only"}
SUPERSEDED_PROMPTS = {"MP-G01": "d2fa82abfd1cac3ccc8e03d84e25fb65bd17eea19207e1c658dc9482adeb898b",
                      "MP-G02": "fecfab4eecd97208e3e4e78a8ab13f444e12415888fc1d1b1520f3ff372c0159"}
SHARED_SPEC_SECTIONS = ("architecture", "framing", "prohibitions")
APRON_STATEMENT = {"dusk": "the same dry light-grey concrete forecourt", "daylight": "the concrete forecourt is dry and light grey"}
LIGHTING_WORDS = frozenset("""a about above after and are around at azimuth band below blank blue canopy cinematic clear concrete crisp daylight deep degrees
diffuse dome downlights dry dusk filling forecourt frame from glass glow grey ground hard horizon in interior is just k light light-grey lights look no
on only open panel plain plane puddles same scene shadows sheen showroom showroom's sky soft softly stay sun sunset the through unlit visible warm wet
with""".split())
WORD = re.compile(r"[A-Za-z][A-Za-z'-]*")
NEGATED_ONLY = frozenset({"wet", "puddles"})
DUSK_DRY_STATEMENT = "no wet look and no puddles"
NUMBER = re.compile(r"\d")
NUMBER_SLOT = re.compile(r"\b\d+(?:\.\d+)? (?:degrees|K)\b")
RUNBOOK = MEDIA / "out" / "mp-g01-calibration-runbook-v1.json"
STATUS = FREEZE_STATUS
BRANDS = re.compile(r"(?i)\b(infiniti|nissan|hyundai|genesis|lexus|acura|volkswagen|vw|toyota|honda|bmw|audi|mercedes|retailer|iredi|marketpass|autolabels|qx\d+)\b")
CALIBRATION_ITEM = {"layout": "MP-G01", "placement": "primary", "profile": CA.CALIBRATION_PROFILE, "canvas": [2560, 1440]}


def _n(v, d=1):
    s = f"{v:.{d}f}"
    return s.rstrip("0").rstrip(".") if "." in s else s


def architecture(geometry):
    """One paragraph describing the master architecture; a function of the geometry alone."""
    m, el = geometry["massing"], geometry["elements"]
    f, g, c, em, wm = el["fascia_band"], el["glazing"], el["canopy"], el["emblem_zone"], el["wordmark_zone"]
    wl, wr = el["wing_left"], el["wing_right"]
    return " ".join([
        f"Architecture: a single-story rectilinear showroom {_n(m['facade_width_m'])} metres long and {_n(m['facade_height_m'])} metres tall with a low flat roof "
        f"and a thin coping, its long front facade receding at {_n(m['facade_yaw_deg_to_image_plane'])} degrees to the image plane with the right end nearer the "
        f"camera, about {_n(m['setback_m'], 0)} metres beyond the empty apron.",
        f"A brushed silver-gray metal-panel fascia band {_n(f['z'][1] - f['z'][0])} metres deep runs the full length under the roof edge.",
        f"Solid silver-gray metal-panel wings close both ends ({_n(wl['s'][1] - wl['s'][0])} metres on the left, {_n(wr['s'][1] - wr['s'][0])} metres on the right); "
        f"between them a full-height showroom of clear glazing with dark bronze-black vertical mullions about {_n(g['mullion_pitch_m'])} metres apart.",
        f"Glass entrance doors sit under a thin warm-toned canopy with a warm wood-look soffit, projecting {_n(c['projection_m'])} metres; warm wood accents and "
        "warm interior lighting are visible through the glass.",
        f"On the right wing a flat blank rectangular panel {_n(em['s'][1] - em['s'][0])} metres wide and {_n(em['z'][1] - em['z'][0])} metres tall, and on the "
        f"fascia above it a flat blank band {_n(wm['s'][1] - wm['s'][0])} metres long, are left completely plain: no letters, no logo, no emblem, no marks.",
        "Restrained low planting beds stand in front of the two solid wings only; nothing else stands in front of the building.",
    ])


FINAL_STATUS = "final owner approval recorded"


def calibration_records_cross_check(records=None):
    """The MP-G01 dusk records must carry camera solutions identical to the MP-G02 daylight master's, placement by placement. It cites
    the camera solutions by digest and the MP-G02 master records, never an MP-G01 record digest, so adopting re-derived MP-G01
    records cannot change it."""
    doc = load(B.CALIBRATION) if records is None else records
    sols = {lid: {r["placement"]: (r["record_sha256"], r["proposed_virtual_design"]["camera_solution"]) for r in doc["layouts"][lid]["records"]}
            for lid in ("MP-G01", "MP-G02")}
    if set(sols["MP-G01"]) != set(sols["MP-G02"]) or any(sols["MP-G01"][pl][1] != sols["MP-G02"][pl][1] for pl in sols["MP-G02"]):
        raise ValueError("the MP-G01 records' camera solutions differ from the MP-G02 master's")
    return {"camera_solution_sha256": {pl: digest(v[1]) for pl, v in sorted(sols["MP-G02"].items())},
            "MP-G02": {pl: v[0] for pl, v in sorted(sols["MP-G02"].items())}}


def lens_shift_authority(geometry, records=None):
    """The vertical lens shift that reconciles pitch 0 with the 55.8 percent horizon, read from the active camera solutions: with pitch 0 the
    horizon is the principal point's row, h/2 + shift_y*h (virtual_calibration_scene.posed_matrices, photographic/geometry.camera_matrices), and
    the scene contract's pitch rule sets framing by vertical lens shift. Refused unless every placement agrees and the arithmetic holds."""
    t, fr, sols = geometry["camera_targets"], geometry["framing"], geometry["camera_solutions"]
    shifts = {round(c["shift_y"], 9) for c in sols.values()}
    if len(shifts) != 1:
        raise ValueError("the placements disagree on the vertical lens shift")
    shift = shifts.pop()
    if any(c["pitch_deg"] != 0.0 or c["roll_deg"] != 0.0 for c in sols.values()) or t["pitch_deg"] != 0.0 or t["roll_deg"] != 0:
        raise ValueError("the camera is not level: pitch and roll must be 0")
    if round(0.5 + shift, 9) != round(fr["horizon_y_norm"], 9):
        raise ValueError(f"horizon {fr['horizon_y_norm']} is not the principal-point row 0.5 + shift_y ({shift})")
    contract = load(B.SCENE_CONTRACT)["cameras"]["marketpass-signature"]
    cross = calibration_records_cross_check(records)
    if cross["MP-G02"] != {pl: r["record_sha256"] for pl, r in geometry["source"]["records"].items()} \
            or cross["camera_solution_sha256"] != {pl: digest(c) for pl, c in sorted(sols.items())}:
        raise ValueError("the geometry's camera solutions are not the active MP-G02 records")
    return {"shift_y": shift, "horizon_y_norm": fr["horizon_y_norm"], "pitch_deg": 0.0, "roll_deg": 0.0,
            "relation": "horizon row = h/2 + shift_y * h at pitch 0 (principal point = canvas centre + shift)",
            "sources": {"camera_solutions": geometry["source"]["records"], "records_file": geometry["source"]["file"],
                        "principal_point": "scripts/marketpass-media/virtual_calibration_scene.py posed_matrices; scripts/marketpass-media/photographic/geometry.py camera_matrices",
                        "pitch_rule": {"file": rel(B.SCENE_CONTRACT), "text": contract["pitch_rule"]},
                        "placement_note": "photographic/marketpass_camera_standard.py treats shift_x/shift_y as placement framing, not camera pose",
                        "camera_solutions_identical": {"records": cross, "check": "MP-G01 dusk and MP-G02 daylight records carry identical camera solutions, "
                                                                                 "placement by placement (calibration_records_cross_check)"}}}


def framing(geometry):
    t, fr = geometry["camera_targets"], geometry["framing"]
    shift = lens_shift_authority(geometry)["shift_y"]
    return " ".join([
        f"Camera: {_n(t['lens_equivalent_mm'])} mm full-frame-equivalent lens at {_n(t['camera_height_m'], 2)} metres above the ground, held level and untilted, "
        f"pitch 0 degrees and roll {_n(t['roll_deg'])} degrees; a vertical perspective-control lens shift moves the principal point {_n(shift * 100)} percent of "
        f"the image height below the frame centre, which places the level horizon at {_n(fr['horizon_y_norm'] * 100)} percent of the image height from the top; "
        "vertical lines stay vertical.",
        f"The camera looks at the empty vehicle position on the apron, {_n(geometry['camera_solutions']['primary']['distance_m'])} metres away, from "
        f"{_n(t['yaw_deg_from_head_on'])} degrees off the head-on axis toward that position's front-left corner, as for a vehicle facing the left of the frame.",
        f"Sky fills about {_n(fr['sky_pct'], 0)} percent of the frame height above the roofline.",
        "The apron from the camera to the building is one uniform, evenly surfaced forecourt: no vehicles, no people, no curbs, no wheel stops, no painted "
        "lines or parking stripes, no cones, poles, flags or signs. The lower middle of the frame, where a vehicle will later be placed, is completely empty.",
    ])


def lighting(spec):
    rec = spec["lighting"]
    if spec["variant"] == "daylight":
        return (f"Light: clear daylight, sun {_n(rec['sun_elevation_deg'])} degrees above the horizon at azimuth {_n(rec['sun_azimuth_deg_vehicle_frame'])} degrees "
                f"in the scene frame, about {rec['colour_temperature_k']['sun']} K, crisp hard shadows on the ground plane, open blue sky; the showroom's warm "
                "interior lights are softly visible through the glass; the concrete forecourt is dry and light grey.")
    k = rec["colour_temperature_k"]
    return (f"Light: cinematic dusk just after sunset, sun {_n(abs(rec['sun_elevation_deg']))} degrees below the horizon, deep blue sky dome around {k['sky']} K, "
            f"warm {k['facade']} K interior glow filling the showroom, warm canopy downlights on, soft diffuse shadows; the same dry light-grey concrete "
            "forecourt with only a soft dusk sheen from the warm light, no wet look and no puddles; the blank panel and band stay unlit and plain.")


def sections(spec, canvas):
    """The prompt as ordered (section, text) pairs; only the lighting section may differ between the dusk and daylight drafts."""
    w, h = canvas
    return [("header", f"Photorealistic exterior photograph of a contemporary luxury automotive showroom, {w}x{h} pixels."),
            ("architecture", architecture(spec["geometry"])), ("framing", framing(spec["geometry"])), ("lighting", lighting(spec)),
            ("prohibitions", "Do not show: " + "; ".join(spec["prohibitions"]) + "."), ("rules", COMMON_RULES)]


def prompt(spec, canvas):
    return " ".join(t for _, t in sections(spec, canvas))


def pair_problems(dusk, daylight, dusk_text=None, daylight_text=None):
    """Reasons two sectioned prompts are not a matched dusk/daylight pair (empty when they are): the same sections in the same order,
    every section except lighting byte-identical, the lighting sections different, and each prompt exactly the join of its sections."""
    why = []
    for name, secs, text in (("dusk", dusk, dusk_text), ("daylight", daylight, daylight_text)):
        if tuple(k for k, _ in secs) != SECTIONS:
            why.append(f"the {name} prompt sections are not {', '.join(SECTIONS)} in that order")
        if text is not None and text != " ".join(t for _, t in secs):
            why.append(f"the {name} prompt text is not exactly the join of its sections")
    a, b = dict(dusk), dict(daylight)
    for k in SECTIONS:
        if k != LIGHTING_SECTION and a.get(k) != b.get(k):
            why.append(f"non-lighting divergence in the {k} section")
    if a.get(LIGHTING_SECTION) == b.get(LIGHTING_SECTION):
        why.append("the lighting sections are identical: not a dusk/daylight pair")
    for name, secs in (("dusk", a), ("daylight", b)):
        light = secs.get(LIGHTING_SECTION) or ""
        extra = sorted({w for w in (x.lower() for x in WORD.findall(light)) if w not in LIGHTING_WORDS})
        if extra:
            why.append(f"the {name} lighting section uses words outside the lighting vocabulary: " + ", ".join(extra))
        if BRANDS.search(light):
            why.append(f"the {name} lighting section names a brand or model")
        if APRON_STATEMENT[name] not in light:
            why.append(f"the {name} lighting section does not state the dry light-grey concrete apron")
        words = [x.lower() for x in WORD.findall(light)]
        loose = sorted({w for i, w in enumerate(words) if w in NEGATED_ONLY and (i == 0 or words[i - 1] != "no")})
        if loose:
            why.append(f"the {name} lighting section uses {', '.join(loose)} without a preceding 'no'")
        if NUMBER.search(NUMBER_SLOT.sub("", light)):
            why.append(f"the {name} lighting section has a number outside the sun, colour-temperature and degree slots")
    if DUSK_DRY_STATEMENT not in (a.get(LIGHTING_SECTION) or ""):
        why.append(f"the dusk lighting section does not say '{DUSK_DRY_STATEMENT}'")
    return why


def pair_manifest(dusk, daylight, dusk_text, daylight_text, canvas, architecture_sha256):
    rows = [{"section": k, "dusk_sha256": digest(dict(dusk)[k]), "daylight_sha256": digest(dict(daylight)[k]),
             "identical": dict(dusk)[k] == dict(daylight)[k]} for k in SECTIONS]
    shared = [[k, t] for k, t in dusk if k != LIGHTING_SECTION]
    body = {"schema": PAIR_SCHEMA, "issue": 239, "canvas": list(canvas), "architecture_sha256": architecture_sha256, "sections": rows,
            "shared_sections_sha256": digest(shared), "dusk": {"layout": "MP-G01", "prompt_sha256": digest(dusk_text)},
            "daylight": {"layout": "MP-G02", "prompt_sha256": digest(daylight_text), "canvas_status": MP_G02_CANVAS_STATUS},
            "only_differing_section": LIGHTING_SECTION, "pair_problems": pair_problems(dusk, daylight, dusk_text, daylight_text),
            "rule": "header, architecture, framing, prohibitions and rules are byte-identical; only the lighting section differs, and it is held to "
                    "an enumerated lighting vocabulary (no geometry, other material or brand words) and must state the dry light-grey concrete apron "
                    "(dusk: 'the same dry light-grey concrete forecourt'; daylight: 'the concrete forecourt is dry and light grey'); 'wet' and 'puddles' "
                    "only right after 'no' and the dusk section says 'no wet look and no puddles'; numbers only in the sun, colour-temperature and "
                    "degree slots; any other divergence is refused",
            "standing": "matched draft pair for Ken's review; both drafts unaccepted; nothing dispatched or approved"}
    body["pair_sha256"] = digest(body)
    return body


def problems(text):
    why = []
    if not 1 <= len(text) <= 32000:
        why.append("prompt length outside 1..32000")
    if code_like(text):
        why.append("code-like tokens: " + ", ".join(code_like(text)))
    if BRANDS.search(text):
        why.append("names a brand, model or lettering: " + BRANDS.search(text).group(0))
    return why


def build_all(spec_body=None):
    body = spec_body or B.build()[0]
    master, dusk = body["master"], body["dusk"]
    pair = B.check_pair(master, dusk)
    if pair:
        raise ValueError("dusk is refused against the daylight master: " + "; ".join(pair))
    stale = [r["placement"] for r in B.records_check() if not r["identical"]]
    if stale:
        raise ValueError("the active MP-G01 records differ from the MP-G02 master records: " + ", ".join(stale))
    if canonical(master["geometry"]) != canonical(B.master_geometry()):
        raise ValueError("the master geometry is not the one derived from the active MP-G02 records")
    for name, spec in (("master", master), ("dusk", dusk)):
        for k, const in (("materials", B.MATERIALS), ("prohibitions", B.PROHIBITIONS), ("process_rules", B.PROCESS_RULES)):
            if canonical(spec.get(k)) != canonical(const):
                raise ValueError(f"the {name} {k} differ from the approved building direction")
    runbook = load(RUNBOOK)
    authority = load(CA.OUT)
    sel = CA.OWNER_CANVAS_SELECTION
    dusk_secs, day_secs = sections(dusk, CALIBRATION_ITEM["canvas"]), sections(master, CALIBRATION_ITEM["canvas"])
    text, day_text = prompt(dusk, CALIBRATION_ITEM["canvas"]), prompt(master, CALIBRATION_ITEM["canvas"])
    for name, spec, secs in (("dusk", dusk, dusk_secs), ("daylight", master, day_secs)):
        if dict(secs)[LIGHTING_SECTION] != lighting(spec):
            raise ValueError(f"the {name} lighting section is not derived from its allowlisted lighting block")
    mismatch = pair_problems(dusk_secs, day_secs, text, day_text)
    if mismatch:
        raise ValueError("the dusk and daylight drafts are not a matched pair: " + "; ".join(mismatch))
    pair = pair_manifest(dusk_secs, day_secs, text, day_text, CALIBRATION_ITEM["canvas"], body["architecture_sha256"])
    freeze = freeze_candidate(dusk_secs, day_secs, text, day_text, body["architecture_sha256"], pair, lens_shift_authority(master["geometry"]))
    hidpi = {r["placement"]: r["record_sha256"] for r in authority["proposed_hidpi_records"]}
    mp_g01 = {
        "item": dict(CALIBRATION_ITEM, output_class="calibration-only", private=True, deliverable=False, counts_toward_coverage=False),
        "status": STATUS, "accepted": False, "accepted_by": None, "accepted_at": None,
        "prompt": text, "prompt_chars": len(text), "prompt_sha256": digest(text), "problems": problems(text),
        "references": [], "reference_policy": "no reference image: the owner's reference rendering is not held and no authorized architectural reference exists; "
                                              "historical artwork is never an input",
        "quality": "high", "model": sel["model"],
    }
    provenance = {
        "derived_from": {
            "building_spec": {"file": rel(B.SPEC_OUT), "spec_sha256": body["spec_sha256"], "architecture_sha256": body["architecture_sha256"],
                              "dusk_geometry_sha256": dusk["geometry_sha256"],
                              "master_geometry_sha256": master["geometry_sha256"], "dusk_derived_from": dusk["derived_from"]},
            "camera_targets": master["geometry"]["camera_targets"],
            "active_desktop_records": master["geometry"]["source"]["records"],
            "proposed_calibration_records": {"file": rel(CA.OUT), "record_sha256": hidpi, "active": False},
            "scene_contract_sha256": sha_file(B.SCENE_CONTRACT), "virtual_calibration_sha256": sha_file(B.CALIBRATION),
            "runbook": {"file": rel(RUNBOOK), "sha256": sha_file(RUNBOOK)},
            "owner": {"canvas_selection": {"pr": sel["source"]["pr"], "comment_id": sel["source"]["comment_id"], "scope": sel["scope"]},
                      **{k: {"comment_id": v["comment_id"]} for k, v in B.OWNER.items()}},
        },
        "resolved_owner_items": [
            {"id": "ground-surface", "resolved_by": {"issue": 239, "comment_id": B.DECISIONS["ground_surface"]["comment_id"]},
             "detail": "dry light-grey concrete apron in both lighting states; dusk adds only a soft sheen; the dusk record's wet-look asphalt is superseded"},
            {"id": "emblem-and-lettering-rights", "resolved_by": {"issue": 239, "comment_id": B.DECISIONS["logo_use"]["comment_id"]},
             "detail": "D8 closed for Harte INFINITI's own marketing (option 1): the prompt keeps the zones blank; the official logo file is placed after "
                       "generation, unedited, white or black, once, no 'Retailer' lettering"},
            {"id": "sign-zone-visibility", "resolved_by": {"issue": 239, "comment_id": B.DECISIONS["sign_zone_visibility"]["comment_id"]},
             "detail": "the vehicle may hide the blank sign zones; the zones stay fully in frame and clear of the UI areas"}],
        "logo_constraints": {k: B.LOGO_APPLICATION[k] for k in ("decision", "scope", "generation", "colours", "retailer_lettering", "branding_instances_in_frame")},
        "not_inputs": ["the owner's reference rendering (referenced, not held)", "any historical MarketPASS artwork", "any IREDI or dealer photograph",
                       "any web-retrieved image"],
        "open_items": [
            {"id": "official-logo-asset", "owner": "ken", "detail": "the official INFINITI logo file, pinned by sha256; until it exists the sign zones stay blank "
                                                                 "and nothing is placed; the prompt never asks for the logo"},
            {"id": "roofline-vs-primary-reference", "owner": "ken", "detail": "the active records derive a 2.67 deg roofline; the daylight sheet prints +10.2 deg "
                                                                            "(non-gating, unresolved annotation reconciliation)"},

            {"id": "placement-scope", "owner": "ken", "detail": "the single calibration item is the MP-G01 centred (primary) composition; the right composition is its own "
                                                               "native composition (lens shift), never a crop, and is not in this item"},
        ],
    }
    gates = [{"id": b["id"], "owner": b["owner"]} for b in runbook["blockers"]["first_image"]]
    runner_scope = {
        "status": "runner scope implemented: the batch controller admits exactly this item and the operator runner verifies a calibration plan "
                  "through the controller; the real-provider path is refused until all six conditions hold together",
        "today": "pilot_batch_controller.calibration_plan admits only this pinned item; the commissioning dry run computes runner-scope from the controller "
                 "and the runner and reads prompt acceptance from the freeze candidate (not yet final); every step is still refused and no provider is called",
        "after_acceptance": {"items": 1, "kind": "plate", "layout": "MP-G01", "placement": "primary", "profile": CA.CALIBRATION_PROFILE, "canvas": [2560, 1440],
                             "model": sel["model"], "max_attempts": runbook["plan"]["max_attempts"],
                             "planning_cents_per_attempt": runbook["plan"]["planning_cents_per_attempt"], "worst_case_cents": runbook["plan"]["worst_case_cents"],
                             "spend_ceiling_cents": runbook["plan"]["spend_ceiling_cents"], "prompt_sha256": mp_g01["prompt_sha256"],
                             "output_class": "calibration-only", "storage": runbook["plan"]["storage"], "lineage": runbook["plan"]["lineage"],
                             "transformation": CA.TRANSFORMATION, "returned_canvas_rule": "the provider output must equal 2560x1440 exactly; any other size is refused"},
        "changes_needed": [],
        "done": ["pilot batch controller: calibration_plan admits exactly this item with the pinned prompt digest; a changed prompt, canvas, model, "
                 "attempts or output class is refused, and the item is its own canary",
                 "pilot-plate-runner.mjs: a calibration plan is verified by the controller against the committed freeze candidate and sent text-only "
                 "at 2560x1440 with calibration-only provenance",
                 "real_provider_refusals: prompt final approval, V7, the three accounts, a seven-day owner authorization of this plan, a confirmed "
                 "provider price and the live switch, all together",
                 "the commissioning dry run computes runner-scope (controller checks plus a behavioural probe of the runner) and reads prompt "
                 "acceptance from the freeze candidate instead of constants",
                 "owner authorization: the runner's authorize event carries the owner account id, plan_sha256, valid_from and valid_until (at most "
                 "seven days); the controller reads the most recent valid one from the verified batch log, in force now, by the registered owner; "
                 "it mirrors the hosted mp_generation_authorize record, which stays authoritative at staging",
                 "final prompt approval is recorded only through record_final_approval with a distinct owner comment",
                 "calibration requests carry destination calibration-private and a calibration-only device profile; accepted calibration originals "
                 "join a persistent exclusion record that registration_refusal reads"],
        "done_mock_only": ["calibration_runner.py: frozen prompt pair, canvas, camera solution and background pair as inputs; mock adapter only",
                           "real calibration-original exclusion at registration: calibration_runner.registration_refusal refuses every stored original's "
                           "digests, with the transitive lineage gate and the pinned historical digest set",
                           "tests: a changed prompt, canvas, camera, background pair, adapter, mode or spend authorization is refused; the stored output stays "
                           "calibration-only"],
        "owner_of_change": "claude (done); the remaining gates are Ken's and external evidence",
        "gates_still_required": gates,
    }
    mp_g02 = {
        "layout": "MP-G02", "variant": "daylight (architectural master)", "status": STATUS, "accepted": False,
        "canvas": list(CALIBRATION_ITEM["canvas"]), "profile": CA.CALIBRATION_PROFILE, "canvas_status": MP_G02_CANVAS_STATUS,
        "output_class": "calibration-only", "private": True,
        "prompt_draft_on_2560x1440": day_text, "prompt_sha256": digest(day_text), "problems": problems(day_text),
        "architecture_identical_to_mp_g01": architecture(master["geometry"]) == architecture(dusk["geometry"]),
        "resolved": [{"id": "mp-g02-calibration-canvas", "resolved_by": CANVAS_DECISION,
                      "detail": "the owner selected 2560x1440 as the MP-G02 private calibration canvas, the same as MP-G01; 1920x1080 and every destination "
                                "size are unchanged (1080 is not a multiple of 16, so 1920x1080 is refused by the provider size rule)"}],
        "blockers": [
                     {"id": "mp-g02-hidpi-records", "owner": "claude", "detail": "the canvas is decided (comment 7871614153): compute MP-G02 records on it from the "
                                                                                 "authoritative scene and prove normalized equivalence with the desktop records"},
                     {"id": "mp-g02-gates", "owner": "ken / external-evidence", "detail": "V5, V6, V7, prompt acceptance and every spend gate, as for MP-G01"}],
        "recommended_order": "calibrate MP-G01 first as engineered (its canvas, records and runbook exist); because dusk takes its geometry from the daylight master, "
                             "the MP-G02 daylight calibration follows on the same geometry and only the light changes",
    }
    out = {"schema": SCHEMA, "issue": 239, "mp_g01": mp_g01, "provenance": provenance, "runner_scope": runner_scope, "mp_g02_next_step": mp_g02,
           "matched_pair": {"file": rel(PAIR_OUT), "pair_sha256": pair["pair_sha256"], "shared_sections_sha256": pair["shared_sections_sha256"]},
           "standing": "prompt pair accepted in principle; final owner approval pending; not frozen; nothing dispatched, charged or approved; live dispatch stays locked"}
    out["draft_sha256"] = digest(out)
    return out, pair, freeze


def freeze_candidate(dusk_secs, day_secs, dusk_text, day_text, architecture_sha256, pair, authority):
    """Both prompts and their shared architectural specification pinned in one freeze candidate; accepted in principle, final approval pending."""
    shared = {k: dict(dusk_secs)[k] for k in SHARED_SPEC_SECTIONS}
    if any(dict(day_secs)[k] != v for k, v in shared.items()):
        raise ValueError("the shared architectural specification differs between the two prompts")
    shared["architecture_sha256"] = architecture_sha256
    prompts = {"MP-G01": {"variant": "dusk", "prompt_sha256": digest(dusk_text), "prompt": dusk_text},
               "MP-G02": {"variant": "daylight", "prompt_sha256": digest(day_text), "prompt": day_text}}
    body = {"schema": FREEZE_SCHEMA, "issue": 239, "status": FREEZE_STATUS, "decision": PROMPT_DECISION, "canvas_decision": CANVAS_DECISION,
            "canvas": list(CALIBRATION_ITEM["canvas"]), "prompts": prompts, "pair_sha256": pair["pair_sha256"],
            "shared_specification": shared, "shared_specification_sha256": digest(shared), "lens_shift_authority": authority,
            "digest_changes": [{"layout": lid, "from": SUPERSEDED_PROMPTS[lid], "to": prompts[lid]["prompt_sha256"],
                                "reason": "owner condition 2 (comment 7871693720): the camera sentence now states a level, untilted camera (pitch 0, roll 0) with "
                                          "a vertical perspective-control lens shift of the principal point that places the level horizon at 55.8 percent; "
                                          "no approved value changed"} for lid in ("MP-G01", "MP-G02")],
            "conditions": [{"id": "building-and-specs", "status": "met: the approved building direction and photographic specifications are unchanged"},
                           {"id": "horizon-vs-pitch", "status": "met in the text: lens shift from the active camera solutions; independent review applies"},
                           {"id": "identical-geometry", "status": "met: header, architecture, framing, prohibitions and rules are byte-identical; only lighting differs"},
                           {"id": "canvas", "status": "met: 2560x1440 private calibration only; destination sizes unchanged"},
                           {"id": "pinning", "status": "met: this freeze candidate pins both prompts and the shared specification"},
                           {"id": "pair-comparison", "status": "open: the pixel pair-geometry check exists and runs on mock outputs only; a real generated pair "
                                                                "needs it and an independent reviewer"},
                           {"id": "branding", "status": "met: no generated lettering or logos; the official logo file is placed afterwards and is not received"}],
            "not_authorized": ["paid generation", "provider dispatch", "hosted migrations", "deployment", "activation", "prompt freeze", "V7",
                               "record adoption"],
            "standing": "freeze candidate for Ken's final approval; not frozen; nothing dispatched or charged"}
    body["freeze_candidate_sha256"] = digest(body)
    return body


FREEZE_IN_QUOTE = re.compile(r"freeze candidate sha256 ([0-9a-f]{64})")
HEX64 = re.compile(r"(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])")


def record_final_approval(freeze, approval, approved_freeze_sha256):
    """The generator path for Ken's final approval of the frozen pair: a new freeze with the final status and his approval citation, resealed.
    The in-principle acceptance (comment 7871693720) never counts; a distinct owner comment on #239 is required. The freeze digest Ken
    approved must equal this candidate's own digest, both as given and as named in his quote; any other 64-hex value in the quote must be
    one of this candidate's prompt, shared-specification or freeze digests."""
    if not isinstance(approval, dict) or set(approval) != {"issue", "comment_id", "quote"} or approval["issue"] != 239:
        raise ValueError("final approval needs exactly issue 239, the owner's comment id and its quoted text")
    cid = approval["comment_id"]
    if not isinstance(cid, int) or isinstance(cid, bool) or cid <= 0 or cid in (PROMPT_DECISION["comment_id"], CANVAS_DECISION["comment_id"]):
        raise ValueError("final approval needs a distinct owner comment, not the in-principle acceptance or the canvas decision")
    if not isinstance(approval["quote"], str) or not approval["quote"].strip():
        raise ValueError("final approval needs the owner's quoted text")
    if freeze.get("status") != FREEZE_STATUS or freeze.get("freeze_candidate_sha256") != digest({k: v for k, v in freeze.items() if k != "freeze_candidate_sha256"}):
        raise ValueError("final approval is recorded only on an intact freeze candidate awaiting it")
    own = freeze["freeze_candidate_sha256"]
    if approved_freeze_sha256 != own:
        raise ValueError(f"the approved freeze digest {str(approved_freeze_sha256)[:12]} is not this candidate's {own[:12]}")
    named = FREEZE_IN_QUOTE.findall(approval["quote"])
    if not named or any(x != own for x in named):
        raise ValueError("the quote must name this candidate's freeze digest as 'freeze candidate sha256 <digest>'")
    known = {own, freeze["shared_specification_sha256"]} | {p["prompt_sha256"] for p in freeze["prompts"].values()}
    stray = sorted(set(HEX64.findall(approval["quote"])) - known)
    if stray:
        raise ValueError("the quote names digests this candidate does not carry: " + ", ".join(x[:12] for x in stray))
    body = {k: v for k, v in freeze.items() if k != "freeze_candidate_sha256"}
    body.update(status=FINAL_STATUS, final_approval=dict(approval),
                not_authorized=[x for x in freeze["not_authorized"] if x != "prompt freeze"],
                standing="frozen by Ken's final approval; nothing dispatched or charged; every other gate still applies")
    body["freeze_candidate_sha256"] = digest(body)
    return body


def build(spec_body=None):
    return build_all(spec_body)[0]


def main(argv=None):
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--final-approval-comment", type=int, help="Ken's final-approval comment id on #239 (only once he has given it)")
    ap.add_argument("--final-approval-quote")
    ap.add_argument("--approved-freeze-sha256", help="the freeze candidate digest Ken's comment approves")
    a = ap.parse_args(argv)
    d, pair, freeze = build_all()
    if a.final_approval_comment is not None:
        freeze = record_final_approval(freeze, {"issue": 239, "comment_id": a.final_approval_comment, "quote": a.final_approval_quote or ""},
                                       a.approved_freeze_sha256)
    write(PROMPT_OUT, d)
    write(PAIR_OUT, pair)
    write(FREEZE_OUT, freeze)
    print(f"MP-G01 calibration prompt draft {d['mp_g01']['prompt_sha256'][:12]} ({d['mp_g01']['prompt_chars']} chars), {STATUS}; problems {d['mp_g01']['problems']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

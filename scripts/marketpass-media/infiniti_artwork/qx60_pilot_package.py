"""QX60 MarketPASS pilot: the smallest batch plan and the owner approval package (issue #239, owner directive 2027-01-01).

Every value is read from a committed file, or is prose whose file and line are looked up at build time (a marker that is gone
raises). What no committed file establishes is written as "unverified: needs <evidence>". Preparation only: nothing here
generates, calls a provider, spends, migrates, activates or authorizes.

    python3 qx60_pilot_package.py          # write the three outputs
    python3 qx60_pilot_package.py --check  # exit 1 if a committed output differs from a fresh build
"""
import argparse
import json
import sys

from common import EVIDENCE, MEDIA, OUT, REPO, digest, dump, load, rel, sha_file, write

SCHEMA = "mp-infiniti-qx60-marketpass-pilot-batch-v1"
JSON_OUT = OUT / "qx60-marketpass-pilot-batch-v1.json"
MD_OUT = OUT / "qx60-marketpass-pilot-batch-v1.md"
PACKAGE_OUT = OUT / "qx60-marketpass-owner-approval-package-v1.md"
STATUS = "prepared for owner review; nothing generated, authorized or spent"

PILOT_SERIAL = "346379"
ALTERNATE_SERIAL = "332112"
FREEZE = OUT / "mp-g01-g02-freeze-candidate-v1.json"
# The commit that last changed the freeze candidate, and the file's bytes there. A changed file is refused until both are re-read.
FREEZE_COMMIT = "08098064215269ab6d9bcb146027c8531f11dbf6"
FREEZE_FILE_SHA256 = "ee8711ee523086b0b220951d3731f0d1307b7a2c2f9ed96000bbbb77bdfce03b"

SRC = {
    "configuration_batch": OUT / "configuration-batch-v1.json",
    "stickers": EVIDENCE / "sticker-evidence-v1.json",
    "freeze": FREEZE,
    "prompt_packet": OUT / "final-prompt-acceptance-packet-v1.json",
    "hidpi_records": OUT / "mp-g02-hidpi-calibration-records-v1.json",
    "virtual_calibration": MEDIA / "out" / "virtual-layout-calibration-v1.json",
    "calibration_runbook": MEDIA / "out" / "mp-g01-calibration-runbook-v1.json",
    "authorization_checklist": OUT / "first-image-authorization-checklist-v1.json",
    "camera_spec": MEDIA / "camera-calibration-spec-v1.json",
    "composition_contract": MEDIA / "composition-contract-v1.json",
    "native_profiles": MEDIA / "native-screen-profiles-r2.pinned.json",
    "price_evidence": MEDIA / "provider-price-evidence-v1.json",
    "pilot_state": MEDIA / "pilot-evidence-state-v1.json",
    "dimensions_package": MEDIA / "infiniti_methodology" / "qx60-346379-evidence-package-v1.json",
    "output_methodology": MEDIA / "infiniti_methodology" / "production-output-methodology-v1.json",
    "logo_receipt": MEDIA / "infiniti_methodology" / "official-logo-receipt-v1.json",
    "architecture_references": EVIDENCE / "architecture-references-v1.json",
    "photo_intake": EVIDENCE / "photo-evidence-intake-v1.json",
    "trim_candidates": EVIDENCE / "trim-appearance-candidates-v1.json",
}


def at(path, marker):
    """file:line of the first line holding marker; a missing marker is an error, so a cited line cannot silently go stale."""
    p = REPO / path
    for n, line in enumerate(p.read_text().splitlines(), 1):
        if marker in line:
            return f"{path}:{n}"
    raise ValueError(f"cited text not found in {path}: {marker}")


def unverified(need):
    return {"value": f"unverified: needs {need}", "status": "unverified"}


def read(value, status, source):
    return {"value": value, "status": status, "source": source}


def _record(stickers, serial):
    hits = [r for r in stickers["owner_held"] if r["structural_reading"]["serial"] == serial]
    if len(hits) != 1:
        raise ValueError(f"expected one owner-held record with serial {serial}")
    return hits[0]


def _row(batch, serial):
    hits = [r for r in batch["rows"] if r["vin"].endswith(serial)]
    if len(hits) != 1:
        raise ValueError(f"expected one configuration row for serial {serial}")
    return hits[0]


def configuration(src):
    rec, row = _record(src["stickers"], PILOT_SERIAL), _row(src["configuration_batch"], PILOT_SERIAL)
    if not row["eligible"]:
        raise ValueError("the pilot configuration is no longer an eligible candidate")
    p, s, key = rec["printed"], rec["structural_reading"], row["appearance_key"]
    copy = f"owner-held INFINITI informational sticker copy, sha256 {rec['document_sha256']}, transcribed in {rel(SRC['stickers'])} (unreviewed)"
    printed = "printed on the sticker copy; not independently reviewed"
    return {
        "id": "qx60-autograph-xkj",
        "appearance_key_sha256": row["appearance_key_sha256"],
        "serial_suffix": PILOT_SERIAL,
        "evidence_record": {"file": rel(SRC["stickers"]), "document_sha256": rec["document_sha256"], "document_committed": False},
        "model_year": read(p["title_year"], printed, copy),
        "trim": read(p["trim"], printed, copy),
        "drivetrain": read(p["drivetrain"], printed, copy),
        "model_code": read(s["model_code"], "read by position; meaning needs the order guide", copy),
        "paint_code": read(s["paint_code"], "read by position; meaning needs the order guide", copy),
        "exterior_printed": read(p["exterior"], printed, copy),
        "roof": unverified("the 2027 QX60 order guide entry for XKJ, or the physical vehicle (the copy prints no roof colour)"),
        "wheel_code": unverified("the 2027 QX60 order guide or a wheel code label (the copy prints no wheel code)"),
        "wheel_candidate": read(key["wheel"], "web-read trim descriptor; exact design unpinned; not bound to this vehicle",
                                f"{rel(SRC['trim_candidates'])} claim {row['trim_mapping_claims']['wheel']}"),
        "appearance_options": read(key["appearance_options"], printed, copy),
        "stock_at_pilot_rooftop": unverified("Ken's DMS or on-lot confirmation recorded on #239 (the only rooftop listing is third-party and its page was not read)"),
        "condition_new": unverified("a dealer inventory record showing the unit as new (a sticker does not show this)"),
        "configuration_registration": unverified(f"a registered configuration digest in {rel(SRC['pilot_state'])} (none is registered)"),
    }


def outputs(src):
    freeze, hidpi, virtual = src["freeze"], src["hidpi_records"], src["virtual_calibration"]
    comps = {c["code"]: c for c in src["composition_contract"]["compositions"]}
    profiles = {p["id"]: p for p in src["native_profiles"]["profiles"]}
    desktop, calib = profiles["mp-ref02-desktop"], profiles["mp-ref02-desktop-hidpi"]
    records = {lid: {r["placement"]: r["record_sha256"] for r in virtual["layouts"][lid]["records"]} for lid in ("MP-G01", "MP-G02")}
    out = []
    for lid, lighting in (("MP-G01", "dusk"), ("MP-G02", "daylight")):
        planned = lid == src["calibration_runbook"]["plan"]["layout"]
        out.append({"id": f"cal-{lid.lower()}-center", "class": "private-calibration", "customer_facing": False,
                    "canvas": [calib["width"], calib["height"]], "content": "empty showroom, no vehicle", "background_layout": lid,
                    "lighting": lighting, "placement": "center",
                    "calibration_record_sha256": hidpi["proposed_records"][lid]["primary"], "record_state": "proposed, not adopted",
                    "prompt_sha256": freeze["prompts"][lid]["prompt_sha256"],
                    "send_path": "calibration plan exists; refused today" if planned else
                                 "unverified: needs a calibration plan and controller support (the controller pins MP-G01 only)"})
    for code, lid in (("MP-03", "MP-G02"), ("MP-04", "MP-G02"), ("MP-01", "MP-G01"), ("MP-02", "MP-G01")):
        c = comps[code]
        lighting = {"daylight": "daylight", "cinematic": "dusk"}[c["scene"]]
        anchor = {"centered": ("center", "primary"), "right": ("right", "right")}[c["anchor"]]
        common = {"class": "native-marketpass", "canvas": [desktop["width"], desktop["height"]], "composition": code,
                  "background_layout": lid, "lighting": lighting, "placement": anchor[0],
                  "calibration_record_sha256": records[lid][anchor[1]], "record_state": "active virtual record, not certified",
                  "send_path": "unverified: needs an owner-chosen native 1920x1080 method (1080 is not a multiple of 16)"}
        out.append(dict(common, id=f"background-{code.lower()}", content="empty showroom, no vehicle",
                        prompt_sha256="unverified: needs a reviewed and approved native prompt or render specification"))
        out.append(dict(common, id=f"hero-{code.lower()}", content="pilot QX60 on the approved background",
                        prompt_sha256="unverified: needs a MarketPASS vehicle prompt or render specification (none is committed)"))
    # Order of operations: calibration, then daylight (backgrounds, vehicle), then dusk.
    rank = {"private-calibration": 0, ("daylight", "background"): 1, ("daylight", "hero"): 2, ("dusk", "background"): 3, ("dusk", "hero"): 4}
    return sorted(out, key=lambda o: (rank["private-calibration"] if o["class"] == "private-calibration"
                                      else rank[(o["lighting"], o["id"].split("-")[0])], o["id"]))


def counts(items, attempts):
    cal = [o for o in items if o["class"] == "private-calibration"]
    native = [o for o in items if o["class"] == "native-marketpass"]
    return {
        "private_calibration_2560x1440": len(cal), "native_backgrounds_1920x1080": sum(o["id"].startswith("background-") for o in native),
        "native_heroes_1920x1080": sum(o["id"].startswith("hero-") for o in native), "outputs": len(items),
        "max_attempts_per_output": attempts,
        "max_paid_renders_today_path": len(cal) * attempts,
        "max_paid_renders_if_every_output_used_a_paid_provider": len(items) * attempts,
        "paid_renders_permitted_now": 0,
        "assumptions": "the recorded MP-G01 cap of three attempts applied to every output, and one paid render per output; "
                       "a deterministic native render would add no paid renders",
    }


ORDER = [
    ("0", "prerequisites", [], ["evidence for the pilot configuration (table below)", "three distinct registered accounts",
                                "provider project, confirmed price and hard cap", "hosted migrations applied with generation disabled",
                                "reviewed live-switch commit"]),
    ("1", "private calibration: dusk MP-G01, then daylight MP-G02 (2560x1440)", ["cal-mp-g01-center", "cal-mp-g02-center"],
     ["record adoption", "final prompt approval", "V5, V6 and V7", "seven-day authorization of the exact plan",
      "per image: reviewer certifies, cost day reconciles, Ken approves", "pair geometry check on the two real images"]),
    ("2", "daylight backgrounds (1920x1080)", ["background-mp-03", "background-mp-04"],
     ["calibration accepted", "native method chosen and approved", "certify, reconcile, approve each image"]),
    ("3", "daylight vehicle (1920x1080)", ["hero-mp-03", "hero-mp-04"],
     ["approved daylight background", "registered verified configuration", "OEM reference rights", "emblem handling decided",
      "its own authorization if anything is paid"]),
    ("4", "dusk backgrounds (1920x1080)", ["background-mp-01", "background-mp-02"],
     ["daylight batch approved", "same geometry records as daylight; lighting only", "certify, reconcile, approve each image"]),
    ("5", "dusk vehicle (1920x1080)", ["hero-mp-01", "hero-mp-02"], ["approved dusk background", "same gates as step 3"]),
]


def locks():
    gen = "services/marketpass-generation-providers/openai-image-provider.mjs"
    worker = "services/marketpass-media-storage/generation-worker.mjs"
    return [
        {"lock": "REAL_DISPATCH_ENABLED = false", "enforced_at": [at(gen, "export const REAL_DISPATCH_ENABLED = false"),
            at("services/marketpass-media-storage/generation-provider-adapter.mjs", "export const REAL_DISPATCH_ENABLED = false")]},
        {"lock": "worker accepts only a registered mock provider", "enforced_at": [at(worker, "only a mock provider is accepted")]},
        {"lock": "mp_generation_control.mode may only be disabled or mock (migration)", "enforced_at": [
            at("supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql", "CHECK (mode IN ('disabled','mock'))")]},
        {"lock": "batch controller REAL_PROVIDER_CONDITIONS (six, together)", "enforced_at": [
            at("scripts/marketpass-media/pilot_batch_controller.py", "REAL_PROVIDER_CONDITIONS = (")]},
        {"lock": "authorization window of at most seven days (controller)", "enforced_at": [
            at("scripts/marketpass-media/pilot_batch_controller.py", "MAX_AUTHORIZATION_DAYS = 7")]},
        {"lock": "cleared holds must name committed evidence", "enforced_at": [
            at("scripts/marketpass-media/pilot_generation_manifest.py", "def load_state(")]},
    ]


def costs(src):
    plan = src["calibration_runbook"]["plan"]
    pilot = at("scripts/marketpass-media/pilot_generation_manifest.py", '"cents_per_attempt": {"plate": 75, "vehicle": 80}')
    return {
        "locks": locks(),
        "external_cap": "an OpenAI project spending limit at or below $60 (prerequisite P2); an account setting, not enforced by this repository",
        "recorded_figures": [
            {"what": "MP-G01 calibration plan worst case (planning estimate)", "cents": plan["worst_case_cents"],
             "source": rel(SRC["calibration_runbook"])},
            {"what": "pilot spend ceiling carried by that runbook", "cents": plan["spend_ceiling_cents"], "source": rel(SRC["calibration_runbook"])},
            {"what": "per attempt in the 2026-12-15 Inventory pilot estimate: plate 75, vehicle 80 (other canvases)", "cents": None, "source": pilot},
        ],
        "not_recorded": ["a cost for the MP-G02 calibration image", "a cost for any native 1920x1080 MarketPASS output",
                         "an owner-confirmed provider price at 2560x1440"],
        "separate_approvals": ["seven-day authorization of each exact plan", "spend ceiling for this MarketPASS batch",
                               "provider project, key and hard cap", "live-switch commit", "hosted migrations (through Lovable)"],
    }


def photo_summary(intake, exterior):
    """The owner reads this cell, so it is counts and plain words drawn from the intake, never the records themselves."""
    seen = intake["observations"]
    if not all("reduced previews, not the originals" in o["basis"] for o in seen):
        raise ValueError("the photo intake reading basis changed: rewrite the photo intake wording")
    model = [o for o in seen if o["model"]["value"] == "QX60"]
    badged = [o for o in model if o["grade"]["value"] == "AUTOGRAPH"]
    packs = {o["id"].split("-")[0] for o in badged}
    if packs != {"P1"} or not any("one green two-tone vehicle" in o["grade"].get("pack_context", "") for o in model):
        raise ValueError("the Autograph photographs changed: rewrite the photo intake wording")
    return (f"{len(seen)} intake photographs, {len(model)} of the QX60. None establishes this configuration ({exterior}): the only QX60 frames "
            f"with an Autograph badge are {len(badged)} rear detail shots ({', '.join(o['id'] for o in badged)}) from a set the record describes "
            "as one green two-tone vehicle, with no VIN or label. All were read from reduced previews, not the originals. "
            f"Review only, never a generation input or reference. Recorded in {rel(SRC['photo_intake'])}")


def evidence_table(src):
    rec = _record(src["stickers"], PILOT_SERIAL)
    alt = _record(src["stickers"], ALTERNATE_SERIAL)
    dims, logo = src["dimensions_package"], src["logo_receipt"]
    brochure = "d75bd105ac65f39b8e76b0da43891faf93119ba9891883b328fefd550de528fa"
    if brochure not in json.dumps(dims):
        raise ValueError("the dimension package no longer cites the recorded brochure digest")
    black = next(f for f in logo["files"] if f["id"] == "primary-black-png")
    if src["photo_intake"]["use"] != {"background": False, "generation_input": False, "production_imagery": False, "reference_image": False}:
        raise ValueError("the photo intake use rule changed")
    rows = [
        ("Window label for the pilot VIN", f"owner-held DBS informational copy, printed 'Not actual Monroney Label'; sha256 {rec['document_sha256']}; bytes not committed",
         "independent review of the transcription against the original, or an original Monroney label"),
        ("Window label for the alternate VIN", f"intake file committed, received 2026-12-15, sha256 {alt['document_sha256']}; bytes not committed",
         "independent review; not used unless Ken switches configuration"),
        ("2027 QX60 order guide (model, paint, roof, wheel, option codes)", "not held", "the order guide, pinned by sha256"),
        ("2027 QX60 brochure", f"read visually, 127 pages, sha256 {brochure}; bytes not committed; dimensions only, not bound to a trim",
         "commit or approve a private hash-verified original; bind the trim"),
        ("OEM dimensions (gate V5)", "wheelbase, length, width, height and track read; front overhang has no printed source; tyre radius is derived",
         "one OEM document printing all seven values, or a reviewed V5 gate change"),
        ("Wheel design", "a web-read descriptor only; no part number, code or pinned photograph", "order guide or an authorized exact-configuration image"),
        ("Exterior reference image of this configuration, with rights", "none: audit-manifest OEM images are side profiles with rights_verified false and no XKJ Autograph image",
         "an authorized front three-quarter image of this exact configuration with written usage rights"),
        ("Owner photo intake", photo_summary(src["photo_intake"], rec["printed"]["exterior"]),
         "nothing; it cannot serve as a reference"),
        ("Dealership architecture rights", f"the selected design is a generic virtual building ({src['architecture_references']['selected_direction']['id']}); no licensed elevation is held",
         "confirmation that the design is generic and replicates no rooftop (independent review)"),
        ("INFINITI emblem and wordmark permission", f"owner decision 7865331244, Harte INFINITI's own marketing only; logo file received (primary black sha256 {black['sha256']}), not committed",
         "placement after generation is not implemented; white variant and lockup cropping undecided; no written INFINITI permission held"),
        ("INFINITI Digital Program imagery standards", "closed as owner-accepted risk (comment 7859667817); the quoted rules bar non-INFINITI CGI and vehicle edits; no legal conclusion",
         "counsel or INFINITI confirmation, if Ken wants the risk removed"),
        ("Generation provider terms", "not reviewed (production-output methodology)", "terms review before any paid output is used"),
    ]
    return [{"item": a, "held": b, "missing": c} for a, b, c in rows]


def conflicts(src):
    auth = "services/marketpass-media-storage/CAMERA-AUTHORITY.md"
    std = "scripts/marketpass-media/photographic/marketpass_camera_standard.py"
    scene = "scripts/marketpass-media/marketpass-virtual-scene-contract-v1.json"
    book = "scripts/marketpass-media/mp_g01_calibration_runbook.py"
    batch = "scripts/marketpass-media/infiniti_artwork/configuration_batch.py"
    plan = src["calibration_runbook"]["plan"]
    return [
        {"id": "camera-height", "text": "Three MarketPASS camera heights are on file: 1.10 m (Ken, 2026-12-15, stale authority note), "
         "0.61 m (Ken 2026-12-15 11:37, recorded as superseded) and 0.65 m (2026-12-17 and 18, and the 2027-01-01 directive). This package uses 0.65 m.",
         "where": [at(auth, "1.10 m, 70 mm"), at(std, '"camera_height_m": 0.61'), at(std, '"camera_height_m": 0.65')]},
        {"id": "ground-surface", "text": "The virtual scene contract still describes dusk ground as dry dark asphalt; the directive and the frozen prompts say dry light-grey concrete. The re-derived records are proposed, not adopted.",
         "where": [at(scene, "dry dark asphalt"), at("scripts/marketpass-media/infiniti_artwork/building_direction.py", "one uniform dry light-grey concrete apron")]},
        {"id": "model-order", "text": "The committed configuration batch orders QX60, QX80, QX65; the 2027-01-01 directive orders QX60, QX65, QX80. This package follows the directive.",
         "where": [at(batch, '"order": "QX60 first, then QX80, then QX65"')]},
        {"id": "lighting-order", "text": "Calibration starts with MP-G01, which is dusk, and the controller pins it. The directive's order (calibration, daylight, dusk) is applied to native outputs only.",
         "where": [at("scripts/marketpass-media/pilot_batch_controller.py", 'CALIBRATION_LAYOUT = "MP-G01"')]},
        {"id": "per-attempt-price", "text": f"The MP-G01 runbook records {plan['planning_cents_per_attempt']} cents per attempt and {plan['worst_case_cents']} for three. "
         "That per-attempt figure is the regeneration calculator's three-attempt cost per item; the calculator and the pilot manifest record 75 cents per plate attempt. The higher figure is conservative; neither is confirmed.",
         "where": [at(book, "per_item_worst = cost"), at("scripts/marketpass-media/pilot_generation_manifest.py", '"plate": 75, "vehicle": 80')]},
        {"id": "pilot-vehicle", "text": "The 2026-12-15 frozen pilot is Inventory only and uses serial 332112; the 2026-12-19 MarketPASS proposal names 346379 first. This package takes 346379.",
         "where": [at("scripts/marketpass-media/pilot_generation_manifest.py", "QX60_INTAKE = "),
                   at("scripts/marketpass-media/infiniti_artwork/commissioning_package.py", "346379")]},
        {"id": "stock-rooftop", "text": "Third-party listings place 332112 at another INFINITI dealer and 346379 at George Harte INFINITI; neither page was read. The stock snapshot records no rooftop.",
         "where": [at(batch, "places 5N1AL1F83VC332112 at Kelly INFINITI")]},
        {"id": "hidpi-canvas", "text": "2560x1440 is the private calibration canvas, never customer-facing; the native profile matrix also lists a 2560x1440 destination profile (mp-ref02-desktop-hidpi). A calibration image must never fill that destination slot.",
         "where": [at("scripts/marketpass-media/calibration_canvas_authority.py", 'CALIBRATION_ONLY = "calibration-only"')]},
    ]


GAPS = [
    "No MarketPASS vehicle prompt or render specification exists; the frozen pair draws empty showrooms.",
    "The frozen pair describes the center framing only; there is no prompt for a right-placement background.",
    "No method produces native 1920x1080; resampling a 2560x1440 original (calibration Option B) stays held.",
    "MP-G02 daylight calibration has a frozen prompt and canvas but no plan or controller path.",
    "No physical calibration measurement is recorded; all calibration records are virtual geometry.",
]

APPROVALS = [
    ("A1", "Record adoption", "Adopt the dry-concrete and 2560x1440 calibration records (statement below)."),
    ("A2", "Prompts", "Final approval of the frozen MP-G01/MP-G02 pair, after A1 (statement below)."),
    ("A3", "Calibration render (V7)", "Authorize the MP-G01 scene digests for one private candidate (statement below; it names the center and right scenes, the prompt draws center only)."),
    ("A4", "Pilot configuration and stock", "Confirm serial 346379 (or choose 332112), that it is on the Harte lot and that it is new."),
    ("A5", "Accounts and reviewer", "Name three different people's accounts: owner, independent reviewer, generator."),
    ("A6", "Provider, price and spend", "Confirm price in your own account, set the project hard cap, and state the spend ceiling for this batch."),
    ("A7", "Staging and live switch", "Approve the hosted migration operation, then the reviewed live-switch commit, each separately."),
    ("A8", "First-generation authorization", "Authorize the rebuilt calibration plan by its plan_sha256 for seven days or less. This is last."),
    ("A9", "Calibration acceptance", "After generation, reviewer certification and cost reconciliation: approve or reject each exact image."),
    ("A10", "Native method", "Choose how 1920x1080 is produced (options below)."),
    ("A11", "Emblem and logo handling", "Decide white logo variant and lockup cropping, or keep sign zones blank for the pilot."),
    ("A12", "Activation", "Approve any deployment and any MarketPASS activation, each separately, after the images are approved."),
]


def build():
    if sha_file(FREEZE) != FREEZE_FILE_SHA256:
        raise ValueError("the freeze candidate changed: re-read it and update FREEZE_COMMIT and FREEZE_FILE_SHA256")
    src = {k: load(p) for k, p in SRC.items()}
    for lid, p in src["freeze"]["prompts"].items():
        if digest(p["prompt"]) != p["prompt_sha256"]:
            raise ValueError(f"{lid}: prompt text does not match its digest")
    attempts = src["calibration_runbook"]["plan"]["max_attempts"]
    items = outputs(src)
    alt, alt_row = _record(src["stickers"], ALTERNATE_SERIAL), _row(src["configuration_batch"], ALTERNATE_SERIAL)
    body = {
        "schema": SCHEMA, "issue": 239, "status": STATUS,
        "pilot": {"oem": "INFINITI", "model": "QX60", "rooftop": "Harte INFINITI", "destination": "marketpass", "next_models": ["QX65", "QX80"]},
        "configurations": [configuration(src)],
        "not_selected": [{"serial_suffix": ALTERNATE_SERIAL, "appearance_key_sha256": alt_row["appearance_key_sha256"],
                          "trim": alt["printed"]["trim"], "paint_code": alt["structural_reading"]["paint_code"],
                          "reason": "one configuration is the smallest batch; the MarketPASS pilot proposal names 346379 first"}],
        "backgrounds": ["daylight", "dusk"], "placements": ["center", "right"],
        "outputs": items, "render_counts": counts(items, attempts),
        "order_of_operations": [{"step": n, "name": name, "outputs": o, "gates": g} for n, name, o, g in ORDER],
        "cost_controls": costs(src), "evidence_and_licensing": evidence_table(src), "conflicts": conflicts(src), "gaps": GAPS,
        "fallback_rule": "used and CPO vehicles keep their own VIN photography; when exact matching fails, an authorized honest fallback; never another vehicle's artwork",
        "rooftop_authority": "Super Admin controls platform artwork authority; a rooftop chooses only among permitted preferences",
        "source_sha256": {rel(p): sha_file(p) for _, p in sorted(SRC.items())},
        "standing": "plan only; it authorizes nothing and no file here is read by a dispatch path",
    }
    listed = [i for s in body["order_of_operations"] for i in s["outputs"]]
    if sorted(listed) != sorted(o["id"] for o in items):
        raise ValueError("every output belongs to exactly one step")
    body["manifest_sha256"] = digest(body)
    return body


def _table(head, rows):
    cell = lambda v: str(v).replace("|", "/")
    return ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + ["| " + " | ".join(map(cell, r)) + " |" for r in rows]


def _config_rows(c):
    keys = ("model_year", "trim", "drivetrain", "model_code", "paint_code", "exterior_printed", "roof", "wheel_code", "wheel_candidate",
            "appearance_options", "stock_at_pilot_rooftop", "condition_new", "configuration_registration")
    return [(k.replace("_", " "), ", ".join(c[k]["value"]) if isinstance(c[k]["value"], list) else c[k]["value"], c[k]["status"]) for k in keys]


def markdown(b):
    r = b["render_counts"]
    c = b["configurations"][0]
    out = ["# QX60 MarketPASS pilot batch", "", f"Status: {b['status']}. Generated by `infiniti_artwork/qx60_pilot_package.py`; do not edit.", "",
           "## Batch at a glance", "",
           f"- 1 configuration (serial ending {c['serial_suffix']}), 2 lightings, 2 placements.",
           f"- {r['private_calibration_2560x1440']} private calibration images at 2560x1440; {r['native_backgrounds_1920x1080']} backgrounds and "
           f"{r['native_heroes_1920x1080']} vehicle images at 1920x1080. {r['outputs']} outputs.",
           f"- Paid renders permitted now: {r['paid_renders_permitted_now']}. Most on the path that has prompts: {r['max_paid_renders_today_path']}. "
           f"Upper bound if every output were a paid provider render: {r['max_paid_renders_if_every_output_used_a_paid_provider']}.",
           f"- Assumption: {r['assumptions']}.", "",
           "## Configuration", ""] + _table(("Field", "Value", "Status"), _config_rows(c))
    out += ["", f"Evidence: `{c['evidence_record']['file']}`, document sha256 `{c['evidence_record']['document_sha256']}` (document not committed).", "",
            "Not selected: " + "; ".join(f"serial ending {n['serial_suffix']} ({n['trim']}, {n['paint_code']}): {n['reason']}" for n in b["not_selected"]) + ".",
            "", "## Outputs", ""]
    out += _table(("Output", "Class", "Canvas", "Lighting", "Placement", "Record", "Send path"),
                  [(o["id"], o["class"], "x".join(map(str, o["canvas"])), o["lighting"], o["placement"], o["calibration_record_sha256"][:12],
                    o["send_path"]) for o in b["outputs"]])
    out += ["", "## Order and gates", ""]
    for s in b["order_of_operations"]:
        out += [f"{s['step']}. {s['name']}. Gates: {'; '.join(s['gates'])}."]
    k = b["cost_controls"]
    out += ["", "## Cost controls", "", "Locks in this repository:", ""]
    out += [f"- {x['lock']}: " + ", ".join(f"`{w}`" for w in x["enforced_at"]) for x in k["locks"]]
    out += ["", f"External cap: {k['external_cap']}.", "", "Recorded figures:", ""]
    out += [f"- {x['what']}" + ("" if x["cents"] is None else f": {x['cents']} cents") + f" (`{x['source']}`)" for x in k["recorded_figures"]]
    out += ["", "Not recorded: " + "; ".join(k["not_recorded"]) + ".", "", "Approved separately: " + "; ".join(k["separate_approvals"]) + ".", "",
            f"Manifest digest `{b['manifest_sha256']}`.", ""]
    return "\n".join(out)


def package(b, src):
    freeze, packet, hidpi = src["freeze"], src["prompt_packet"], src["hidpi_records"]
    say = packet["approval_language"]
    for lid, p in freeze["prompts"].items():
        if p["prompt_sha256"] not in say["final_prompt_approval"]:
            raise ValueError("the approval statement does not name the frozen prompt digests")
    profiles = src["native_profiles"]["profiles"]
    spec = "scripts/marketpass-media/camera-calibration-spec-v1.json"
    building = "scripts/marketpass-media/infiniti_artwork/building_direction.py"
    native = rel(SRC["native_profiles"])
    specification = [
        ("Native desktop", "1920x1080", at(native, "mp-ref02-desktop")),
        ("Private calibration, never customer-facing", "2560x1440", at("scripts/marketpass-media/calibration_canvas_authority.py", 'CALIBRATION_PROFILE = "mp-ref02-desktop-hidpi"')),
        ("Camera height", "0.65 m", at(spec, '"camera_height_m": 0.65')),
        ("Focal length", "70 mm", at(spec, '"lens_equivalent_mm": 70')),
        ("Vehicle angle", "38 degrees", at(spec, '"yaw_deg_from_head_on": 38')),
        ("Wheels", "straight (0 degrees)", at(spec, '"wheel_steering_deg": 0')),
        ("Architecture", "contemporary luxury dealership (building direction B)", at(rel(SRC["architecture_references"]), "building-direction-b-contemporary-luxury")),
        ("Ground", "dry light-grey concrete", at(building, "one uniform dry light-grey concrete apron")),
        ("Daylight and dusk", "identical geometry; lighting only", at(rel(SRC["freeze"]), "identical-geometry")),
        ("Placements", "center and right", at(rel(SRC["composition_contract"]), '"anchor": "right"')),
        ("Transformation", "none: no crop, resize, resample, stretch or substitution", at("scripts/marketpass-media/calibration_canvas_authority.py", 'TRANSFORMATION = "none"')),
    ]
    out = ["# QX60 MarketPASS pilot: owner approval package", "",
           f"Status: {b['status']}. Signing or reading this page authorizes nothing by itself; each approval is a separate act, listed at the end.",
           "Generated by `infiniti_artwork/qx60_pilot_package.py`; do not edit.", "",
           "## What you are being asked to approve", "",
           f"One 2027 QX60 AUTOGRAPH (serial ending {PILOT_SERIAL}) at Harte INFINITI, MarketPASS only: two private calibration images, then daylight, "
           f"then dusk, each center and right. Detail: `{rel(MD_OUT)}`.", "",
           "## Photographic specification", ""] + _table(("Item", "Value", "Recorded in"), specification)
    out += ["", "Every recorded MarketPASS output size is kept (candidates, none approved in the native matrix):", ""]
    out += _table(("Profile", "Size"), [(p["id"], f"{p['width']}x{p['height']}") for p in profiles if p["family"] == "marketpass-signature"])
    out += ["", "The pilot renders the 1920x1080 profile only. Other sizes stay unrendered.", "",
            "## Frozen prompt pair (empty showroom, private calibration)", "",
            f"Quoted from `{rel(FREEZE)}` at commit `{FREEZE_COMMIT}`. State: {freeze['status']}.",
            f"Freeze candidate digest `{freeze['freeze_candidate_sha256']}`. Each prompt digest is over the JSON-encoded string.", ""]
    for lid in ("MP-G01", "MP-G02"):
        p = freeze["prompts"][lid]
        out += [f"### {lid} ({'dusk' if lid == 'MP-G01' else 'daylight'}), sha256 `{p['prompt_sha256']}`", "", "```", p["prompt"], "```", ""]
    out += ["## Calibration records", "",
            "All are virtual geometry. No physical measurement is recorded and none is certified "
            "(`services/marketpass-media-storage/CAMERA-CALIBRATION-EVIDENCE-PACKET.md`).", ""]
    rows = []
    for lid in ("MP-G01", "MP-G02"):
        for pl in ("primary", "right"):
            rows.append((lid, "center" if pl == "primary" else "right", hidpi["active_records"][lid][pl], hidpi["proposed_records"][lid][pl]))
    out += _table(("Layout", "Placement", "Active 1920x1080 record", "Proposed 2560x1440 record"), rows)
    out += ["", f"Source: `{rel(SRC['hidpi_records'])}`. The re-derived 1920x1080 MP-G01 records on dry concrete are named in statement A1.", "",
            "Gates not met for the calibration render: " + "; ".join(hidpi["calibration_gate"]["unmet"]) + ".", "",
            "## Native 1920x1080 method: options on file, no decision recorded", ""]
    out += _table(("Option", "What it is", "State"), [
        ("O1 native provider", "a provider that accepts exactly 1920x1080", "none documented for the pinned model; 1080 is not a multiple of 16"),
        ("O1b Runway", "SDK lists 1920:1080", "delivered size unverified; prompts exceed its length limit; no camera control found"),
        ("O2a proof renderer", "the repository's numpy renderer", "exact geometry, not photorealistic"),
        ("O2b physically based render", "for example Blender Cycles at the locked camera", "recommended as a no-spend prototype; not started, not approved"),
        ("Crop or downscale", "generate larger, then transform", "excluded by the no-transformation rule"),
    ])
    out += ["", f"Source: `{rel(MEDIA / 'infiniti_methodology' / 'production-output-methodology-v1.md')}`; the recommendation is not a decision.", "",
            "## OEM evidence and licensing", ""]
    out += _table(("Item", "Held", "Missing"), [(e["item"], e["held"], e["missing"]) for e in b["evidence_and_licensing"]])
    out += ["", "## Open conflicts", ""]
    out += [f"- {x['text']} ({', '.join('`' + w + '`' for w in x['where'])})" for x in b["conflicts"]]
    out += ["", "## Open gaps", ""] + [f"- {g}" for g in b["gaps"]]
    out += ["", "## Fallback and authority", "", f"- {b['fallback_rule'][0].upper() + b['fallback_rule'][1:]}.", f"- {b['rooftop_authority']}.",
            "- Historical generated vehicle images are not reused or recovered; historical fingerprints are kept only to exclude them.", "",
            "## Statements to post on #239 (A1 to A3), each as its own comment", "",
            "Copied from the current final prompt acceptance packet. If any digest changes first, regenerate and use the new text.", "",
            "A1:", "", "> " + say["record_adoption"], "", "A2:", "", "> " + say["final_prompt_approval"], "", "A3:", "", "> " + say["v7"], "",
            "## Approval checklist", ""]
    out += [f"- [ ] **{i} {name}.** {what}" for i, name, what in APPROVALS]
    out += ["", "Owner signature: ______________________   Date: ______________", "",
            f"Batch manifest digest `{b['manifest_sha256']}`.", ""]
    return "\n".join(out)


def render():
    b = build()
    return {JSON_OUT: dump(b), MD_OUT: markdown(b), PACKAGE_OUT: package(b, {k: load(p) for k, p in SRC.items()})}


def stale(files):
    return [rel(p) for p, text in files.items() if not p.exists() or p.read_text() != text]


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="compare only; exit 1 if a committed output is stale")
    a = ap.parse_args(argv)
    files = render()
    if a.check:
        old = stale(files)
        print("qx60 pilot package: " + ("stale: " + ", ".join(old) if old else "committed outputs are current"))
        return 1 if old else 0
    for p, text in files.items():
        write(p, text)
    print("qx60 pilot package written: " + STATUS)
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""QX60 MarketPASS pilot: the batch plan, the owner's decision page and its appendix (issue #239).

Every value is read from a committed file, or is prose whose file and line are looked up at build time (a marker that is gone
raises). What no committed file establishes is written as "unverified: needs <evidence>". Preparation only: nothing here
generates, calls a provider, spends, migrates, activates or authorizes.

    python3 qx60_pilot_package.py          # write the outputs
    python3 qx60_pilot_package.py --check  # exit 1 if a committed output differs from a fresh build
"""
import argparse
import json
import sys

from common import EVIDENCE, MEDIA, OUT, REPO, digest, dump, load, rel, sha_file, write

import native_render_proof as NRP  # noqa: E402
import o2b_scene as O2B  # noqa: E402
import owner_approvals as OA  # noqa: E402
import qx60_candidate_prompts as QP  # noqa: E402

SCHEMA = "mp-infiniti-qx60-marketpass-pilot-batch-v2"
JSON_OUT = OUT / "qx60-marketpass-pilot-batch-v1.json"
MD_OUT = OUT / "qx60-marketpass-pilot-batch-v1.md"
PACKAGE_OUT = OUT / "qx60-marketpass-owner-approval-package-v1.md"
APPENDIX_OUT = OUT / "qx60-marketpass-owner-appendix-v1.md"
STATUS = "prepared for owner review; nothing generated, authorized or spent"

SERIALS = QP.SERIALS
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
    "candidate_prompts": QP.JSON_OUT,
    "building_spec": QP.B.SPEC_OUT,
    "scene_contract": MEDIA / "marketpass-virtual-scene-contract-v1.json",
    "provider_confirmation": MEDIA / "provider-confirmation-v1.json",
    "regeneration": MEDIA / "out" / "infiniti-regeneration-requirement-v1.json",
    "o2b_manifest": OUT / "o2b-proof-manifest-v1.json",
    "web_log": OUT / "qx60-web-fetch-log-v1.json",
    "dimension_draft": EVIDENCE / "qx60-dimension-intake-draft-v2.json",
    "trim_candidates": EVIDENCE / "trim-appearance-candidates-v1.json",
}


def unvin(text):
    """A committed file name carries a full VIN; the outputs name it by its serial only."""
    return text.replace("5N1AL1F83VC", "*")


def at(path, marker):
    """file:line of the first line holding marker; a missing marker is an error, so a cited line cannot silently go stale."""
    p = REPO / path
    for n, line in enumerate(p.read_text().splitlines(), 1):
        if marker in line:
            return unvin(f"{path}:{n}")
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


def configuration(src, key):
    serial = SERIALS[key]
    rec, row = _record(src["stickers"], serial), _row(src["configuration_batch"], serial)
    if not row["eligible"]:
        raise ValueError("a pilot configuration is no longer an eligible candidate")
    p, s, ak = rec["printed"], rec["structural_reading"], row["appearance_key"]
    copy = f"owner-held INFINITI informational sticker copy, sha256 {rec['document_sha256']}, transcribed in {rel(SRC['stickers'])} (unreviewed)"
    printed = "printed on the sticker copy; not independently reviewed"
    return {
        "id": key, "serial_suffix": serial, "appearance_key_sha256": row["appearance_key_sha256"],
        "evidence_record": {"file": rel(SRC["stickers"]), "document_sha256": rec["document_sha256"], "document_committed": False},
        "model_year": read(p["title_year"], printed, copy),
        "model_code": read(s["model_code"], "read by position; meaning needs the order guide", copy),
        "trim": read(p["trim"], printed, copy),
        "drivetrain": read(p["drivetrain"], printed, copy),
        "paint_code": read(s["paint_code"], "read by position; meaning needs the order guide", copy),
        "paint_name": (read(p["exterior"], printed, copy) if p["exterior"].replace(" ", "").isalpha()
                       else unverified(f"the order guide name for {s['paint_code']} (the copy prints only '{p['exterior']}')")),
        "roof": unverified(f"the 2027 QX60 order guide entry for {s['paint_code']}, or the physical vehicle (the copy prints no roof colour)"),
        "wheel_code": unverified("the 2027 QX60 order guide or a wheel code label (the copy prints no wheel code)"),
        "wheel_design": unverified("the order guide and an authorized image of the wheel"),
        "wheel_candidate": read(ak["wheel"], "web-read trim descriptor; exact design unpinned; not bound to this vehicle",
                                f"{rel(SRC['trim_candidates'])} claim {row['trim_mapping_claims']['wheel']}"),
        "appearance_options": read(ak["appearance_options"], printed, copy),
        "stock_at_pilot_rooftop": unverified("Ken's DMS or on-lot confirmation (no rooftop-level stock record is committed)"),
        "condition_new": unverified("a dealer inventory record showing the unit as new (a sticker does not show this)"),
        "configuration_registration": unverified(f"a registered configuration digest in {rel(SRC['pilot_state'])} (none is registered)"),
    }


def outputs(src):
    freeze, hidpi, virtual = src["freeze"], src["hidpi_records"], src["virtual_calibration"]
    comps = {c["code"]: c for c in src["composition_contract"]["compositions"]}
    profiles = {p["id"]: p for p in src["native_profiles"]["profiles"]}
    desktop, calib = profiles["mp-ref02-desktop"], profiles[OA.CALIBRATION_ONLY_PROFILE]
    prompts = {i["id"]: i["prompt_sha256"] for i in src["candidate_prompts"]["items"]}
    records = {lid: {r["placement"]: r["record_sha256"] for r in virtual["layouts"][lid]["records"]} for lid in ("MP-G01", "MP-G02")}
    out = []
    for lid, lighting in (("MP-G01", "dusk"), ("MP-G02", "daylight")):
        planned = lid == src["calibration_runbook"]["plan"]["layout"]
        out.append({"id": f"cal-{lid.lower()}-center", "class": "private-calibration", "customer_facing": False,
                    "canvas": [calib["width"], calib["height"]], "content": "empty showroom, no vehicle", "background_layout": lid,
                    "lighting": lighting, "placement": "center",
                    "calibration_record_sha256": hidpi["proposed_records"][lid]["primary"], "record_state": "proposed, not adopted",
                    "prompt_state": "frozen candidate; final approval pending", "prompt_sha256": freeze["prompts"][lid]["prompt_sha256"],
                    "send_path": "calibration plan exists; refused today" if planned else
                                 "unverified: needs a calibration plan and controller support (the controller pins MP-G01 only)"})
    for code in ("MP-03", "MP-04", "MP-01", "MP-02"):
        c = comps[code]
        lighting = {"daylight": "daylight", "cinematic": "dusk"}[c["scene"]]
        placement, record_key = {"centered": ("center", "primary"), "right": ("right", "right")}[c["anchor"]]
        lid = {"daylight": "MP-G02", "dusk": "MP-G01"}[lighting]
        common = {"class": "native-marketpass", "canvas": [desktop["width"], desktop["height"]], "composition": code,
                  "background_layout": lid, "lighting": lighting, "placement": placement,
                  "calibration_record_sha256": records[lid][record_key], "record_state": "active virtual record, not certified",
                  "prompt_state": QP.STATUS,
                  "send_path": "unverified: needs an owner-chosen native 1920x1080 method (1080 is not a multiple of 16)"}
        out.append(dict(common, id=f"background-{code.lower()}", content="empty showroom, no vehicle",
                        prompt_sha256=prompts[f"background-{lighting}-{placement}"]))
        out.append(dict(common, id=f"hero-{code.lower()}", content="pilot QX60 on the approved background; configuration not chosen",
                        prompt_sha256={k: prompts[f"vehicle-{k.lower()}-{lighting}-{placement}"] for k in SERIALS}))
    # Daylight is the architectural master, so native work runs daylight first. The order of the two calibration images is open.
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
    ("1", "private calibration, dusk MP-G01 and daylight MP-G02 (2560x1440); their order is an open decision", ["cal-mp-g01-center", "cal-mp-g02-center"],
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


def itemized(src, items):
    """One row per output. A price appears only where the repository records one; nothing is guessed."""
    attempts = src["calibration_runbook"]["plan"]["max_attempts"]
    conf = "scripts/marketpass-media/provider-confirmation-v1.json"
    cost = src["provider_confirmation"]["cost_comparison"]
    estimate = cost["repository_estimate_cents_per_2560x1440_attempt"]["value"]
    ceiling = cost["planner_ceiling_cents_per_attempt"]["value"]
    rows = []
    for o in items:
        paid = o["class"] == "private-calibration"
        rows.append({"output": o["id"], "attempts_allowed": attempts,
                     "estimate_cents_per_attempt": estimate if paid else "price not recorded",
                     "ceiling_cents_per_attempt": ceiling if paid else "price not recorded",
                     "estimate_subtotal_cents": estimate * attempts if paid else "price not recorded",
                     "ceiling_subtotal_cents": ceiling * attempts if paid else "price not recorded"})
    priced = [r for r in rows if r["estimate_cents_per_attempt"] != "price not recorded"]
    unpriced = len(rows) - len(priced)
    e, c = sum(r["estimate_subtotal_cents"] for r in priced), sum(r["ceiling_subtotal_cents"] for r in priced)
    return {"rows": rows, "recorded_estimate_subtotal_cents": e, "recorded_ceiling_subtotal_cents": c, "unpriced_items": unpriced,
            "total": f"recorded subtotal {c} cents at the ceiling ({e} cents at the estimate) + {unpriced} unpriced items",
            "price_sources": [at(conf, '"repository_estimate_cents_per_2560x1440_attempt"'), at(conf, '"planner_ceiling_cents_per_attempt"')],
            "standing": "planning figures built on a proxy, not a provider quote; the calibration plan covers MP-G01 only, and the same "
                        "canvas figures are applied to MP-G02"}


def gates():
    ctl, runner = "scripts/marketpass-media/pilot_batch_controller.py", "services/marketpass-generation-providers/openai-image-provider.mjs"
    mig = "supabase/migrations/20261214100000_marketpass_generation_jobs_disabled.sql"
    book = "scripts/marketpass-media/PILOT-FIRST-GENERATION-RUNBOOK.md"
    rows = [
        ("REAL_DISPATCH_ENABLED = false", [at(runner, "export const REAL_DISPATCH_ENABLED = false"),
            at("services/marketpass-media-storage/generation-provider-adapter.mjs", "export const REAL_DISPATCH_ENABLED = false")],
         "reviewed live-switch commit (decision: live switch)"),
        ("worker accepts only a mock provider", [at("services/marketpass-media-storage/generation-worker.mjs", "only a mock provider is accepted")],
         "reviewed live-switch commit"),
        ("mp_generation_control.mode is disabled or mock", [at(mig, "CHECK (mode IN ('disabled','mock'))")], "a further migration (decision: hosted staging)"),
        ("REAL_PROVIDER_CONDITIONS, six together", [at(ctl, "REAL_PROVIDER_CONDITIONS = (")], "prompt approval, V7, accounts, authorization, price, live switch"),
        ("MAX_AUTHORIZATION_DAYS = 7", [at(ctl, "MAX_AUTHORIZATION_DAYS = 7")], "first-generation authorization"),
        ("cleared holds need committed evidence", [at("scripts/marketpass-media/pilot_generation_manifest.py", "def load_state(")],
         "the owner-supplied documents"),
        ("spend ceiling 6000 cents (recorded for the Inventory pilot)", [at("scripts/marketpass-media/mp_g01_calibration_runbook.py", '"spend_ceiling_cents": 6000')],
         "spend ceiling for this batch"),
        ("provider project hard budget (account setting, not enforced here)", [at(book, "spending limit at or below $60")], "provider account setup"),
    ]
    return [{"lock": a, "where": b, "opened_by": c} for a, b, c in rows]


def native_method():
    proof = NRP.run()
    return {
        "options": [
            {"id": "O1", "what": "a provider that returns exactly 1920x1080", "bytes": "the provider's PNG or WebP, 1920x1080, unchanged",
             "state": "not available: no such size is documented for the pinned model, and 1080 is not a multiple of 16"},
            {"id": "O1b", "what": "Runway, whose SDK lists 1920:1080", "bytes": "unknown: delivered pixel size unverified",
             "state": "needs one paid call to settle; prompts exceed its length limit; no camera control found"},
            {"id": "O2a", "what": "the repository's flat renderer", "bytes": "a PNG encoded from a 1920x1080 canvas drawn once",
             "state": "size and geometry proven below; flat colours only, not a usable picture"},
            {"id": "O2b", "what": "physically based 3D render (Blender Cycles) at the locked camera",
             "bytes": "an 8-bit PNG written by the renderer at 1920x1080", "state": "prototype built and measured (below); not reviewed as a picture"},
            {"id": "crop or downscale", "what": "generate larger, then transform", "bytes": "transformed pixels", "state": "excluded by your no-transformation rule"},
        ],
        "proof": {"script": "scripts/marketpass-media/infiniti_artwork/native_render_proof.py", "checks": proof["checks"], "passed": proof["passed"],
                  "horizon_y_px": proof["horizon_y_px"], "right_shift_px": proof["right_shift_px"], "not_shown": proof["not_shown"]},
        "recommended": "O2b",
        "recommendation": "Recommended: O2b for the backgrounds. The choice is yours.",
        "left_to_settle": ["an independent reviewer passes the daylight and dusk background against the photographic checklist",
                           "you accept or reject the look (materials and planting are prototype quality)"],
    }


def o2b_evidence(src):
    m = src["o2b_manifest"]
    problems = O2B.manifest_problems(m)
    if problems:
        raise ValueError("the recorded render run is not usable: " + "; ".join(problems))
    problems = O2B.transform_problems((MEDIA / "infiniti_artwork" / "o2b_render.py").read_text())
    repeat = m.get("repeat_run", {})
    if not repeat or not all(v["image_identical"] and v["geometry_pass_identical"] for v in repeat.values()):
        problems.append("no repeat run with identical bytes is recorded")
    if problems:
        raise ValueError("the render cannot be cited: " + "; ".join(problems))
    frames = m["frames"]
    calibration = m["calibration_frames"]
    r = m["renderer"]
    return {
        "repeated_frames": len(repeat),
        "renderer": f"{r['engine']} {r['version']}, CPU, {r['samples']} samples, seed {r['seed']}, {r['threads']} threads, {r['denoiser']}",
        "manifest": rel(SRC["o2b_manifest"]), "manifest_sha256": m["manifest_sha256"], "images_committed": False,
        "mean_render_seconds": round(sum(f["render_seconds"] for f in frames.values()) / len(frames)),
        "worst_camera_error_px": max(f["camera_error_px"] for f in frames.values()),
        "lowest_object_agreement": min(f["numpy_raster_agreement"] for f in frames.values()),
        "apron_mean_rgb": {k: frames[f"{k}-center-empty"]["apron_mean_rgb"] for k in ("daylight", "dusk")},
        "frames": [{"name": n, "sha256": f["sha256"], "geometry_pass_sha256": f["geometry_pass_sha256"], "seconds": f["render_seconds"]}
                   for n, f in sorted(frames.items())],
        "calibration_frames": [{"name": n, "sha256": f["sha256"], "geometry_pass_sha256": f["geometry_pass_sha256"], "seconds": f["render_seconds"]}
                               for n, f in sorted(calibration.items())],
        "framing_departure": (f"to keep the whole building inside both placements, this prototype sets it {m['modelling_choices']['building_setback_m']:g} m back "
                              f"and {abs(m['modelling_choices']['building_lateral_offset_m']):g} m to the left; the building specification records 101.996 m and 2 m. "
                              "The massing, the camera and the vehicle angle are unchanged. You have not approved the move"),
        "not_proven": ["the picture has had no independent or owner review", "a vehicle: the block is a placeholder with no design",
                       "straight wheels: the block has none", "the same bytes on another machine or library version",
                       "that the materials match any real surface", "lamp strengths and exposure, which are prototype choices"],
    }


VEHICLE_METHODS = [
    {"id": "V1", "name": "Manufacturer-authorized 3D data, rendered in the O2b scene",
     "inputs": "INFINITI 3D or configurator data for the exact model year, trim, wheel and paint", "who_authorizes": "INFINITI, in writing",
     "guarantees": "exact shape and options if the data matches this build; paint only as good as the supplied material definition",
     "cannot": "be started or priced without INFINITI's answer", "cost_class": "licence, not recorded", "no_spend_start": "only the written request",
     "verify": "option by option against the window label and order guide codes; independent review"},
    {"id": "V2", "name": "Licensed third-party 3D model, rendered in the O2b scene", "inputs": "a bought model of the exact year and trim",
     "who_authorizes": "the model's vendor for the file and INFINITI for the design and marks",
     "guarantees": "nothing about exact trim, wheel or paint until checked", "cannot": "promise an exact configuration; a model licence is not a brand licence",
     "cost_class": "purchase, not recorded", "no_spend_start": "no", "verify": "as V1, and reject on any difference"},
    {"id": "V3", "name": "Photograph the actual vehicle at Harte and place it in the rendered scene",
     "inputs": "the vehicle; a camera at 0.65 m height, 70 mm equivalent, 38 degrees, straight wheels, at the scene's distance",
     "who_authorizes": "the dealership, for its own vehicle and photographs",
     "guarantees": "trim, paint, wheels and options are the vehicle's own", "cannot": "show any other configuration; matching dusk needs a second "
     "shoot or a lighting treatment that is not yet designed", "cost_class": "staff time and a camera; no software or licence purchase identified",
     "no_spend_start": "yes, if the dealership has a suitable camera", "verify": "label and VIN check of the photographed vehicle; outline compared "
     "with the block pass at the locked camera; independent review"},
    {"id": "V4", "name": "Paid generative model guided by an authorized reference", "inputs": "a rights-cleared reference image and a provider",
     "who_authorizes": "the reference's rights holder, the provider's terms, and your spend approval",
     "guarantees": "none: exact trim, wheel and paint can only be checked afterwards", "cannot": "return exactly 1920x1080 from the pinned model",
     "cost_class": "per attempt, not recorded for this size", "no_spend_start": "no", "verify": "as V1, with rejection expected"},
]
VEHICLE_RECOMMENDATION = {
    "method": "V3", "also": "ask INFINITI for V1 in parallel, for configurations that are not on the lot",
    "open_rule": "a camera records more pixels than 1920x1080; bringing the original to size is a resampling that your no-transformation rule "
                 "forbids unless you allow it (a camera's own 1920x1080 mode is the other route, at lower quality)"}


def dimension_facts(src):
    d = src["dimensions_package"]["sections"]["dimensions"]
    doc = d["document"]
    gaps = {g["id"]: g for g in d["v5_gaps"]}
    rows = []
    for field in ("wheelbase_m", "length_m", "width_m", "height_m", "track_m"):
        x = d["brochure_printed"][field]
        rows.append({"fact": f"V5 {field}", "held": f"{x['value_m']} m, printed {x['printed_text']} on {x['page']}", "file": rel(SRC["dimensions_package"]),
                     "digest": doc["sha256"], "date": src["dimensions_package"]["prepared"], "review": x["review"],
                     "supply": "the brochure bytes to commit (or approve a private verified original), and a registered reviewer"})
    rows.append({"fact": "V5 front_overhang_m", "held": "no printed source; owner-adopted non-OEM proxy (comment 7859667817) cannot satisfy V5",
                 "file": rel(SRC["dimensions_package"]), "digest": "none", "date": src["dimensions_package"]["prepared"], "review": "not held",
                 "supply": "an INFINITI dimensional drawing or specification sheet for the 2027 QX60, or the measured same-VIN protocol"})
    rows.append({"fact": "V5 tyre_radius_m", "held": f"{d['tyre_radius_m']['value_m']} m derived from {d['tyre_radius_m']['derived_from']}, not printed",
                 "file": rel(SRC["dimensions_package"]), "digest": doc["sha256"], "date": src["dimensions_package"]["prepared"], "review": "derived",
                 "supply": "a measured loaded radius, the tyre maker's data for the fitted tyre, or your decision to accept the derived value"})
    if set(gaps) < {"front_overhang_m", "tyre_radius_m"}:
        raise ValueError("the V5 gaps changed: rewrite the dimension rows")
    return rows


def evidence_facts(src):
    """Every fact a pilot configuration must show, with what is held and the document that closes it."""
    draft = load(QP.EVIDENCE.parent / "infiniti-2027-qx60-5N1AL1F83VC332112.intake.json")
    rows = []
    for key, serial in SERIALS.items():
        rec = _record(src["stickers"], serial)
        cfg = configuration(src, key)
        date = draft["received"] if serial == "332112" else "issue 176 transcription 2026-12-13; re-read " + src["dimensions_package"]["prepared"]
        label = f"an original Monroney label or the original copy for independent review"
        guide = "the 2027 QX60 order guide, pinned by sha256"
        supply = {"model_year": label, "model_code": guide, "trim": label, "drivetrain": label, "paint_code": guide,
                  "paint_name": guide, "roof": guide + ", or a photograph of the vehicle", "wheel_code": guide + ", or the wheel code label",
                  "wheel_design": "an authorized image of the wheel on this configuration", "appearance_options": label}
        for field, need in supply.items():
            v = cfg[field]
            held = v["status"] != "unverified"
            candidate = "none"
            if field == "wheel_design":
                claim = cfg["wheel_candidate"]
                trim = next(t for t in src["trim_candidates"]["trims"] if (t["model"], t["trim"]) == ("QX60", rec["printed"]["trim"]))
                candidate = f"{claim['value']} (public web source, unreviewed: {trim['wheel']['source']})"
            if field in ("roof", "paint_name") and serial == "346379":
                candidate = "Radiant White/Black Roof (provider decode in the hosted snapshot of 2026-12-15; not an OEM document)"
            value = ", ".join(v["value"]) if isinstance(v["value"], list) else v["value"]
            rows.append({"configuration": key, "fact": field.replace("_", " "), "held": value if held else "not held",
                         "candidate_not_evidence": candidate, "file": rel(SRC["stickers"]) if held else "none", "digest": rec["document_sha256"] if held else "none",
                         "date": date if held else "none", "review": "independent review required" if held else "not held", "supply": need})
        rows.append({"configuration": key, "fact": "authorized exterior reference image", "held": "not held", "file": "none", "digest": "none",
                     "date": "none", "review": "not held", "candidate_not_evidence": "none", "supply": "a front three-quarter image of this exact configuration with written usage rights"})
    return rows


def other_evidence(src):
    logo = src["logo_receipt"]
    black = next(f for f in logo["files"] if f["id"] == "primary-black-png")
    return [
        {"item": "Owner photo intake", "held": photo_summary(src["photo_intake"]), "missing": "nothing; it cannot serve as a reference"},
        {"item": "Dealership architecture", "held": "a generic virtual building (direction B); no licensed elevation", "missing": "independent check that it copies no rooftop"},
        {"item": "INFINITI emblem and wordmark", "held": f"your decision 7865331244 (Harte INFINITI's own marketing); black logo file, sha256 {black['sha256']}, not committed",
         "missing": "placement step not built; white variant and cropping undecided; no written INFINITI permission"},
        {"item": "INFINITI imagery standards", "held": "closed as your accepted risk (7859667817); the quoted rules bar non-INFINITI CGI; no legal conclusion",
         "missing": "counsel or INFINITI confirmation, if you want the risk removed"},
        {"item": "Provider terms", "held": "not reviewed", "missing": "terms review before any paid output is used"},
    ]


def photo_summary(intake):
    """Counts and plain words drawn from the intake, never the records themselves."""
    if intake["use"] != {"background": False, "generation_input": False, "production_imagery": False, "reference_image": False}:
        raise ValueError("the photo intake use rule changed")
    seen = intake["observations"]
    if not all("reduced previews, not the originals" in o["basis"] for o in seen):
        raise ValueError("the photo intake reading basis changed: rewrite the photo intake wording")
    model = [o for o in seen if o["model"]["value"] == "QX60"]
    badged = [o for o in model if o["grade"]["value"] == "AUTOGRAPH"]
    if {o["id"].split("-")[0] for o in badged} != {"P1"} or not any("one green two-tone vehicle" in o["grade"].get("pack_context", "") for o in model):
        raise ValueError("the Autograph photographs changed: rewrite the photo intake wording")
    return (f"{len(seen)} intake photographs, {len(model)} of the QX60. None establishes either pilot configuration: the only QX60 frames with an "
            f"Autograph badge are {len(badged)} rear detail shots ({', '.join(o['id'] for o in badged)}) from a set the record describes as one green "
            "two-tone vehicle, with no VIN or label. All were read from reduced previews, not the originals. Review only, never a generation "
            f"input or reference. Recorded in {rel(SRC['photo_intake'])}")


def destinations(src):
    return [p["id"] for p in src["native_profiles"]["profiles"] if p["family"] == "marketpass-signature" and p["id"] != OA.CALIBRATION_ONLY_PROFILE]


def retirement():
    m = "scripts/marketpass-media/"
    return {"profile": OA.CALIBRATION_ONLY_PROFILE, "state": "proposed retirement as a destination; nothing deleted or changed",
            "still_listed_in": [at(m + "native-screen-profiles-r2.pinned.json", '"mp-ref02-desktop-hidpi"'),
                                at(m + "composition-contract-v1.json", '"mp-ref02-desktop-hidpi"'),
                                at("supabase/migrations/20261211105500_marketpass_approved_compositions.sql", "mp-ref02-desktop-hidpi"),
                                at("supabase/migrations/20261214110000_marketpass_generation_lifecycle.sql", "mp-ref02-desktop-hidpi")],
            "keeps": "the private calibration canvas of the same size"}


def resolutions(src):
    """Each conflict: what it was (file and line before), the approval relied on, what changed and what is left."""
    m = "scripts/marketpass-media/"
    plan = src["calibration_runbook"]["plan"]
    ap = OA.APPROVALS
    def row(i, before, approval, changed, left, now):
        return {"id": i, "before": before, "approval": ap[approval]["record"] if approval else "no explicit owner approval",
                "approved_words": ap[approval]["words"] if approval else "", "changed": changed, "left_for_owner": left, "now": now}
    return [
        row("camera-height", "services/marketpass-media-storage/CAMERA-AUTHORITY.md:9 said 1.10 m; scripts/marketpass-media/marketpass_virtual_scene.py:15, 402 and 417 said 1.10 m",
            "camera-height", "both now say 0.65 m (the script reads it from the scene contract); geometry code unchanged", "nothing",
            [at("services/marketpass-media-storage/CAMERA-AUTHORITY.md", "0.65 m, 70 mm")]),
        row("ground-surface", m + "marketpass-virtual-scene-contract-v1.json:197 said 'dry dark asphalt' for dusk",
            "ground-surface", "contract text now says dry light-grey concrete; four digest pins regenerated; calibration records and prompts unchanged",
            "the active MP-G01 records still carry 'wet-look dark asphalt' until you adopt the re-derived records",
            [at(m + "marketpass-virtual-scene-contract-v1.json", "dry light-grey concrete with a soft dusk sheen"),
             at(m + "photographic/virtual_layout_calibration.py", '"wet-look dark asphalt" if dusk')]),
        row("model-order", m + "infiniti_artwork/configuration_batch.py:27 and :99, evidence_intake.py:109 ordered QX60, QX80, QX65",
            "model-order", "both now order QX60, QX65, QX80; their outputs regenerated", "nothing",
            [at(m + "infiniti_artwork/configuration_batch.py", "ORDER = {"), at(m + "infiniti_artwork/evidence_intake.py", "PRIORITY = {")]),
        row("pilot-vehicle", m + "evidence/infiniti-2027-qx60-*332112.intake.json:21 records your 15 December selection for the Inventory pilot; "
            "a later MarketPASS proposal you have not accepted names serial 346379 first", None,
            "no configuration is chosen; prompts and evidence cover both", "which vehicle",
            [at(m + "evidence/infiniti-2027-qx60-5N1AL1F83VC332112.intake.json", '"pilot_vehicle"'),
             at(m + "infiniti_artwork/commissioning_package.py", "346379")]),
        row("lighting-order", "the controller can send only MP-G01 (dusk); your records make daylight the architectural master (7857090326) and approve the MP-G02 "
            "calibration canvas (7871614153), but set no calibration order", None,
            "native work is planned daylight first, following the daylight master", "which calibration image goes first",
            [at(m + "pilot_batch_controller.py", 'CALIBRATION_LAYOUT = "MP-G01"'), at(m + "infiniti_artwork/building_direction.py", '"daylight_master"')]),
        row("per-attempt-price", m + f"mp_g01_calibration_runbook.py:46 takes the 3-attempt cost of one item ({plan['planning_cents_per_attempt']} = 3 x 75) "
            "as the price of one attempt", None,
            "comment corrected; the figure is kept as the recorded per-attempt ceiling. 75 is the Inventory plate price at 1920x1440; the recorded "
            "estimate for 2560x1440 is 87, so 75 would be too low. Changing 225 would change the calibration plan digest", "nothing unless you want a lower ceiling",
            [at(m + "mp_g01_calibration_runbook.py", "not a price; changing it"), at(m + "provider-confirmation-v1.json", '"planner_ceiling_cents_per_attempt"')]),
        row("private-calibration", "the previous package listed mp-ref02-desktop-hidpi (2560x1440) among output sizes", "private-calibration",
            "the package proposes no 2560x1440 destination", "whether to retire the destination profile",
            [at(m + "calibration_canvas_authority.py", 'CALIBRATION_ONLY = "calibration-only"')]),
    ]


GAPS = [
    "Vehicle picture: no approved method yet. Blocked by your choice of method (D5) and, for a photograph, the size rule (D6).",
    "Vehicle facts: blocked by the 2027 QX60 order guide, an authorized exterior image and an independent check of the window label.",
    "Background picture: rendered, not reviewed. Blocked by the lack of an independent reviewer account (D10).",
    "Paid calibration: blocked by prompt approval, record adoption, V7, accounts, a confirmed price and the live switch.",
    "Gate V5: blocked by a front overhang source and a tyre radius.",
    "Official INFINITI pages and the provider's price page could not be read from this environment.",
]

SUPPLY = [
    "The 2027 QX60 order guide, and the model specification and exterior pages saved as files.",
    "An authorized front three-quarter image of the chosen vehicle, with written usage rights.",
    "The original window label (or original copy) for an independent reviewer.",
    "Confirmation from the DMS or lot that the vehicle is at Harte and is new.",
    "A front overhang source and a tyre radius (drawing, specification sheet or measurement).",
    "Your provider account: confirmed price and a hard project budget.",
]

DECISIONS = [
    ("D1", "Pilot vehicle", "A (serial 332112, LUXE, Radiant White) or B (serial 346379, Autograph, two-tone)"),
    ("D2", "Adopt the dry-concrete calibration records (appendix statement A1)", "yes or no"),
    ("D3", "Use O2b for the 1920x1080 backgrounds", "yes or no"),
    ("D4", "Keep the two paid calibration images as well", "keep (then D11 applies) or drop"),
    ("D5", "Vehicle method", "V3 photograph, V1 INFINITI data, or both"),
    ("D6", "For a photograph, allow one resampling of the camera original to 1920x1080", "allow, camera's own 1920x1080 mode, or neither"),
    ("D7", "Retire the 2560x1440 destination profile mp-ref02-desktop-hidpi", "yes or no"),
    ("D8", "Keep the sign zones blank for the pilot", "yes or no"),
    ("D9", "Account holder for generation (not you, not the reviewer)", "a name"),
    ("D10", "Independent reviewer (not you)", "a name"),
    ("D11", "Only if calibration is kept: approve its prompt pair (statement A2) after D2", "yes or no"),
    ("D12", "Only if calibration is kept: which image first", "dusk (sendable today) or daylight (needs a controller change)"),
    ("D13", "Only if calibration is kept: spend ceiling (recorded $13.50)", "$13.50 or another amount"),
]
LATER = [
    ("L1", "Accept the background picture after independent review", "yes or no"),
    ("L2", "Calibration scene V7, hosted migration, live switch and generation authorization, each separately", "yes or no"),
    ("L3", "Any deployment or MarketPASS activation", "yes or no"),
]


def build():
    if sha_file(FREEZE) != FREEZE_FILE_SHA256:
        raise ValueError("the freeze candidate changed: re-read it and update FREEZE_COMMIT and FREEZE_FILE_SHA256")
    src = {k: load(p) for k, p in SRC.items()}
    for lid, p in src["freeze"]["prompts"].items():
        if digest(p["prompt"]) != p["prompt_sha256"]:
            raise ValueError(f"{lid}: prompt text does not match its digest")
    for i in src["candidate_prompts"]["items"]:
        if digest(i["prompt"]) != i["prompt_sha256"]:
            raise ValueError(f"{i['id']}: prompt text does not match its digest")
    problems = OA.destination_problems(destinations(src))
    if problems:
        raise ValueError("; ".join(problems))
    attempts = src["calibration_runbook"]["plan"]["max_attempts"]
    items = outputs(src)
    body = {
        "schema": SCHEMA, "issue": 239, "status": STATUS,
        "pilot": {"oem": "INFINITI", "model": "QX60", "rooftop": "Harte INFINITI", "destination": "marketpass", "next_models": ["QX65", "QX80"],
                  "configuration": "owner decision D1"},
        "configurations": [configuration(src, k) for k in SERIALS],
        "backgrounds": ["daylight", "dusk"], "placements": ["center", "right"],
        "outputs": items, "render_counts": counts(items, attempts),
        "order_of_operations": [{"step": n, "name": name, "outputs": o, "gates": g} for n, name, o, g in ORDER],
        "costs": itemized(src, items), "spend_gates": gates(), "native_method": native_method(), "o2b": o2b_evidence(src),
        "vehicle_methods": VEHICLE_METHODS, "vehicle_recommendation": VEHICLE_RECOMMENDATION, "web_sources": src["web_log"]["attempts"],
        "evidence": evidence_facts(src), "dimensions": dimension_facts(src), "other_evidence": other_evidence(src),
        "conflict_resolutions": resolutions(src), "owner_approvals": OA.APPROVALS, "destinations": destinations(src),
        "proposed_retirement": retirement(), "gaps": GAPS,
        "decisions": [{"id": i, "question": q, "answer": a} for i, q, a in DECISIONS + LATER],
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


def _money(cents):
    return f"${cents / 100:.2f}"


def markdown(b):
    """The batch summary: the long tables."""
    r, costs = b["render_counts"], b["costs"]
    out = ["# QX60 MarketPASS pilot batch", "", f"Status: {b['status']}. Generated by `infiniti_artwork/qx60_pilot_package.py`; do not edit.", "",
           "## Batch at a glance", "",
           f"- One vehicle (not yet chosen), 2 lightings, 2 placements: {r['outputs']} outputs.",
           f"- {r['private_calibration_2560x1440']} private calibration images at 2560x1440; {r['native_backgrounds_1920x1080']} backgrounds and "
           f"{r['native_heroes_1920x1080']} vehicle images at 1920x1080.",
           f"- Paid renders permitted now: {r['paid_renders_permitted_now']}. Most on the calibration path: {r['max_paid_renders_today_path']}. "
           f"Upper bound if every output were a paid render: {r['max_paid_renders_if_every_output_used_a_paid_provider']} (assumption: {r['assumptions']}).",
           "", "## Outputs", ""]
    sha = lambda v: v[:12] if isinstance(v, str) else " / ".join(f"{k} {x[:12]}" for k, x in v.items())
    out += _table(("Output", "Canvas", "Lighting", "Placement", "Record", "Prompt", "Send path"),
                  [(o["id"], "x".join(map(str, o["canvas"])), o["lighting"], o["placement"], o["calibration_record_sha256"][:12],
                    sha(o["prompt_sha256"]), o["send_path"]) for o in b["outputs"]])
    out += ["", "## Order and gates", ""] + [f"{s['step']}. {s['name']}. Gates: {'; '.join(s['gates'])}." for s in b["order_of_operations"]]
    out += ["", "## Itemized generation cost", ""]
    money = lambda v: _money(v) if isinstance(v, int) else v
    out += _table(("Output", "Attempts", "Estimate per attempt", "Ceiling per attempt", "Estimate subtotal", "Ceiling subtotal"),
                  [(x["output"], x["attempts_allowed"], money(x["estimate_cents_per_attempt"]), money(x["ceiling_cents_per_attempt"]),
                    money(x["estimate_subtotal_cents"]), money(x["ceiling_subtotal_cents"])) for x in costs["rows"]])
    out += ["", f"Total: recorded subtotal {_money(costs['recorded_ceiling_subtotal_cents'])} at the ceiling "
            f"({_money(costs['recorded_estimate_subtotal_cents'])} at the estimate) + {costs['unpriced_items']} unpriced items.",
            f"Price sources: {', '.join('`' + w + '`' for w in costs['price_sources'])}. {costs['standing'][0].upper() + costs['standing'][1:]}.", "",
            "## Spend gates and caps", ""]
    out += _table(("Lock", "Where", "Opened by"), [(g["lock"], " ".join(f"`{w}`" for w in g["where"]), g["opened_by"]) for g in b["spend_gates"]])
    out += ["", "## Vehicle configuration evidence", ""]
    out += _table(("Vehicle", "Fact", "Held", "Candidate, not evidence", "Digest", "Date", "Review", "Document to supply"),
                  [(e["configuration"], e["fact"], e["held"], e["candidate_not_evidence"], e["digest"][:12], e["date"], e["review"], e["supply"])
                   for e in b["evidence"]])
    out += ["", f"Held facts are recorded in `{rel(SRC['stickers'])}`.", "", "## Gate V5 dimensions (2027 QX60)", ""]
    out += _table(("Dimension", "Held", "Digest", "Date", "Review", "Document to supply"),
                  [(e["fact"], e["held"], e["digest"][:12], e["date"], e["review"], e["supply"]) for e in b["dimensions"]])
    out += ["", f"Recorded in `{rel(SRC['dimensions_package'])}`.", "", "## Other evidence and rights", ""]
    out += _table(("Item", "Held", "Missing"), [(e["item"], e["held"], e["missing"]) for e in b["other_evidence"]])
    out += ["", "## Public web sources tried", ""]
    out += _table(("Address", "Time (UTC)", "Result"), [(w["url"], w["retrieved_utc"], w["result"]) for w in b["web_sources"]])
    out += ["", f"Manifest digest `{b['manifest_sha256']}`.", ""]
    return "\n".join(out)


def appendix(b, src):
    freeze, hidpi, say = src["freeze"], src["hidpi_records"], src["prompt_packet"]["approval_language"]
    for lid, p in freeze["prompts"].items():
        if p["prompt_sha256"] not in say["final_prompt_approval"]:
            raise ValueError("the approval statement does not name the frozen prompt digests")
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
        ("Architecture", "contemporary luxury dealership (direction B)", at(rel(SRC["architecture_references"]), "building-direction-b-contemporary-luxury")),
        ("Ground", "dry light-grey concrete", at(building, "one uniform dry light-grey concrete apron")),
        ("Daylight and dusk", "identical geometry; lighting only", at(rel(SRC["freeze"]), "identical-geometry")),
        ("Transformation", "none", at("scripts/marketpass-media/calibration_canvas_authority.py", 'TRANSFORMATION = "none"')),
    ]
    out = ["# QX60 MarketPASS pilot: appendix", "", "Generated by `infiniti_artwork/qx60_pilot_package.py`; do not edit. Nothing here authorizes anything.", "",
           "## What only you can supply", ""] + [f"- {x}" for x in SUPPLY] + ["",
           "## Settled from your earlier approvals", "", "- Camera 0.65 m, 70 mm, 38 degrees, straight wheels.",
           "- Daylight and dusk ground: dry light-grey concrete; the old dusk records still need your adoption (D2).",
           "- Model order: QX60, QX65, QX80. 2560x1440 is calibration only.", f"- {b['fallback_rule'][0].upper() + b['fallback_rule'][1:]}.", "",
           "## Photographic specification", ""] + _table(("Item", "Value", "Recorded in"), specification)
    sizes = {p["id"]: f"{p['width']}x{p['height']}" for p in src["native_profiles"]["profiles"]}
    out += ["", "Destination sizes kept (candidates; the pilot renders 1920x1080 only):", ""] + _table(("Profile", "Size"), [(d, sizes[d]) for d in b["destinations"]])
    ret = b["proposed_retirement"]
    out += ["", f"Proposed retirement: `{ret['profile']}` as a destination. Still listed in " + ", ".join(f"`{w}`" for w in ret["still_listed_in"]) + ".", "",
            "## Conflicts", ""]
    for x in b["conflict_resolutions"]:
        words = f" (\"{x['approved_words']}\")" if x["approved_words"] else ""
        out += [f"### {x['id']}", "", f"- Before: {x['before']}.", f"- Approval: {x['approval']}{words}.", f"- Change: {x['changed']}.",
                f"- Left for you: {x['left_for_owner']}.", "- Now: " + ", ".join(f"`{w}`" for w in x["now"]) + ".", ""]
    n = b["native_method"]
    out += ["## Native 1920x1080 method", ""] + _table(("Option", "What", "What it would deliver", "State"),
                                                       [(o["id"], o["what"], o["bytes"], o["state"]) for o in n["options"]])
    p = n["proof"]
    o = b["o2b"]
    out += ["", f"O2a flat proof (`{p['script']}`): " + "; ".join(f"{k.replace('_', ' ')}: {'passed' if v else 'FAILED'}" for k, v in p["checks"].items()) + ".", "",
            "### O2b prototype", "", f"{o['renderer']}. Run `infiniti_artwork/o2b_render.py` by hand; CI does not render. Record: `{o['manifest']}`. "
            "The images are not committed.", "",
            f"Camera check against the repository pinhole: at most {o['worst_camera_error_px']} px. Objects matching the repository's own rasterizer: "
            f"at least {o['lowest_object_agreement'] * 100:.3f} percent of pixels. Mean apron colour (RGB): daylight {tuple(o['apron_mean_rgb']['daylight'])}, "
            f"dusk {tuple(o['apron_mean_rgb']['dusk'])}.", ""]
    out += _table(("Frame", "Image sha256", "Geometry pass sha256", "Seconds"),
                  [(f["name"], f["sha256"][:16], f["geometry_pass_sha256"][:16], f["seconds"]) for f in o["frames"]])
    out += ["", "Private calibration at 2560x1440, never customer-facing, each rendered at that size:", ""]
    out += _table(("Frame", "Image sha256", "Geometry pass sha256", "Seconds"),
                  [(f["name"], f["sha256"][:16], f["geometry_pass_sha256"][:16], f["seconds"]) for f in o["calibration_frames"]])
    out += ["", f"Framing: {o['framing_departure']}."]
    out += ["", "Not proven: " + "; ".join(o["not_proven"]) + ".", "",
            f"{n['recommendation']} Left to settle: {'; '.join(n['left_to_settle'])}.", "",
            "## Photorealistic vehicle: options", ""]
    out += _table(("Option", "Needs", "Who authorizes", "Can guarantee", "Cannot", "Cost class", "No-spend start", "Checked by"),
                  [(f"{v['id']} {v['name']}", v["inputs"], v["who_authorizes"], v["guarantees"], v["cannot"], v["cost_class"], v["no_spend_start"],
                    v["verify"]) for v in b["vehicle_methods"]])
    rec = b["vehicle_recommendation"]
    out += ["", f"Recommended: {rec['method']}; {rec['also']}. Open rule: {rec['open_rule']}. No option uses another vehicle's artwork or an old generated image.", "",
            "## Statements to post on #239, each as its own comment", "",
            "Copied from the current final prompt acceptance packet. If a digest changes, regenerate first.", "",
            "A1 (record adoption):", "", "> " + say["record_adoption"], "", "A2 (prompts):", "", "> " + say["final_prompt_approval"], "",
            "A3 (V7):", "", "> " + say["v7"], "",
            "## Calibration records", "", "All are virtual geometry; none is measured or certified.", ""]
    out += _table(("Layout", "Placement", "Active 1920x1080", "Proposed 2560x1440"),
                  [(lid, "center" if pl == "primary" else "right", hidpi["active_records"][lid][pl], hidpi["proposed_records"][lid][pl])
                   for lid in ("MP-G01", "MP-G02") for pl in ("primary", "right")])
    out += ["", "Gates not met for the calibration render: " + "; ".join(hidpi["calibration_gate"]["unmet"]) + ".", "",
            "## Frozen calibration prompt pair", "",
            f"Quoted from `{rel(FREEZE)}` at commit `{FREEZE_COMMIT}`. State: {freeze['status']}.", ""]
    for lid in ("MP-G01", "MP-G02"):
        q = freeze["prompts"][lid]
        out += [f"### {lid} ({'dusk' if lid == 'MP-G01' else 'daylight'}), sha256 `{q['prompt_sha256']}`", "", "```", q["prompt"], "```", ""]
    cp = src["candidate_prompts"]
    out += ["## Candidate native prompts (not frozen, not approved)", "",
            f"From `{rel(SRC['candidate_prompts'])}`. Vehicle A is serial 332112, vehicle B serial 346379.", "",
            "Placeholders that block freezing:", ""]
    out += _table(("Placeholder", "Filled by"), list(cp["placeholders"].items()))
    for i in cp["items"]:
        blocks = "; ".join(i["freeze_refusals"]) or "none recorded; still needs review and approval"
        out += ["", f"### {i['id']}, sha256 `{i['prompt_sha256']}`", "", f"Blocks freezing: {blocks}.", "", "```", i["prompt"], "```"]
    out += [""]
    return "\n".join(out)


def package(b):
    """The owner's page: one page, ending with only the decisions."""
    o, rec = b["o2b"], b["vehicle_recommendation"]
    money = _money(b["costs"]["recorded_ceiling_subtotal_cents"])
    out = ["# QX60 MarketPASS pilot: your decisions", "",
           f"Status: {b['status']}. One 2027 QX60 at Harte INFINITI, daylight and dusk, center and right, 1920x1080.", "",
           "## Proven now", "",
           "- The dealership background renders at exactly 1920x1080 with your camera (0.65 m, 70 mm, 38 degrees), nothing cropped or resized.",
           "- Daylight and dusk have identical geometry; only light changes. Right placement is a lens shift of the center one.",
           "- A plain block of QX60 size stands in for the vehicle. No vehicle design is drawn, and wheels are not shown.",
           f"- Proof: `{o['manifest']}` (digests of {len(o['frames'])} frames and {len(o['calibration_frames'])} private 2560x1440 calibration frames; images are not committed). {o['repeated_frames']} frames rendered again here gave the same bytes.",
           f"- Framing: {o['framing_departure']}.", "",
           "## Blocked, and by what", ""] + [f"- {g}" for g in b["gaps"]]
    out += ["", "## Recommended", "",
            f"- Backgrounds: O2b, the 3D render above (about {o['mean_render_seconds']} seconds a frame, no provider charge).",
            f"- Vehicle: {rec['method']}, photograph the actual vehicle at Harte; {rec['also']}.",
            f"- Paid calibration, if kept: up to {money} for two images (planning figure, not a quote). No other price is recorded.", "",
            f"Detail: `{rel(APPENDIX_OUT)}` and `{rel(MD_OUT)}`. Batch digest `{b['manifest_sha256'][:12]}`.", "",
            "## Decisions", "", "Now:", ""]
    out += [f"- [ ] **{i}** {q}: {a}." for i, q, a in DECISIONS]
    out += ["", "Later, each when reached:", ""] + [f"- [ ] **{i}** {q}: {a}." for i, q, a in LATER]
    out += [""]
    return "\n".join(out)


def render():
    b = build()
    src = {k: load(p) for k, p in SRC.items()}
    return {JSON_OUT: dump(b), MD_OUT: markdown(b), PACKAGE_OUT: package(b), APPENDIX_OUT: appendix(b, src)}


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

"""Acceptance packet for the first private INFINITI MarketPASS QX60 candidate (mock-only), with the evidence closure of its two VINs.

The closure table keeps four questions apart for each VIN: (a) VIN identity from the owner-held OEM informational copies (#176);
(b) exact stock and rooftop, which only third-party listings and the 2026-12-15 snapshot speak to; (c) paint, option and wheel codes
and the status of each; (d) what the V5 dimension gate needs against the owner-adopted QX60 proxy, which stays non-OEM. 5N1AL1HZ6VC346379
ranks first (listed at a Harte group store, so its label can be printed from the Harte DMS); 5N1AL1F83VC332112 stays second with its
rooftop caveat. Neither VIN is dropped or changed. The packet lists the prompt pair, canvas, camera, background pair, the mock run and
QC, the cost estimate and the approvals still required, each with why it blocks. Nothing here is approved, certified or dispatched.
"""
import sys

from common import EVIDENCE, OUT, digest, load, rel, write

import building_direction as B  # noqa: E402
import calibration_canvas_authority as CA  # noqa: E402
import calibration_prompt as CP  # noqa: E402
import configuration_batch as CB  # noqa: E402
import evidence_intake as EI  # noqa: E402
import first_candidate_qc as FQ  # noqa: E402

SCHEMA = "mp-infiniti-first-candidate-acceptance-packet-v1"
PACKET_OUT = OUT / "first-candidate-acceptance-packet-v1.json"
PACKET_MD = OUT / "first-candidate-acceptance-packet-v1.md"
DRAFT = EVIDENCE / "qx60-dimension-intake-draft-v2.json"
PRIMARY, SECONDARY = "5N1AL1HZ6VC346379", "5N1AL1F83VC332112"
RANK = {PRIMARY: ("primary", "listed at George Harte INFINITI, a Harte group store: its original label can be printed from the Harte DMS (D2)"),
        SECONDARY: ("secondary", "rooftop caveat: the third-party listing places it at Kelly INFINITI, not a Harte store, although the owner-held copy "
                                 "prints HARTE INFINITI, INC.; current rooftop must be confirmed before it is used")}
LISTING = "P4-G5-01"
PAINT_NOTES = {"XKJ": "two-tone: public candidates read XKJ as Black Obsidian roof on Radiant White (KH3 + QBE); printed '2T RAD WHT'; unconfirmed",
               "QBE": "Radiant White (printed 'RADIANT WHITE'); unconfirmed against an order guide"}
KIND = {"ken": "owner", "external-evidence": "external evidence", "claude": "claude engineering"}
EXTRA = ["official-logo-file"]


def transcription_basis(sticker):
    t = sticker["transcription"]
    src = t["source"]
    if src.get("repository"):
        return f"main transcription: {src['path']} at commit {src['commit'][:8]} ({src['repository']}); {t['method']}"
    return (f"no main transcription: a separate owner upload (document {sticker['document_sha256'][:8]}, held by the owner, not committed) with a "
            f"{t['method']}; intake {src['path']}")


def closure_row(vin, sticker, row, listing, draft):
    p, s = sticker["printed"], sticker["structural_reading"]
    rank, why = RANK[vin]
    proxy = {f["field"]: f for f in draft["facts"] if f["field"] in ("front_overhang", "rear_overhang")}
    return {
        "vin": vin, "rank": rank, "rank_reason": why,
        "model": p["model"], "trim": p["trim"], "drivetrain": p["drivetrain"], "revision": sticker["revision_label"],
        "a_vin_identity": {"evidence": sticker["evidence_class"], "document_held_by": sticker["document_held_by"], "document_sha256": sticker["document_sha256"],
                           "model_line_printed": p["model_line"], "dealer_printed": p["dealer_printed"], "transcription": sticker["transcription"]["method"],
                           "reviewed_by": sticker["transcription"]["reviewed_by"],
                           "status": "owner-held copy identifies the VIN (candidate); the transcription still needs an independent reviewer"},
        "b_stock_and_rooftop": {"snapshot": row["in_stock_evidence"], "third_party_listing": {"record": listing["id"], "retrieved": listing["retrieved"],
                                                                                              "reading": next(x.strip() for x in listing["quoted_value"].split(";") if vin in x),
                                                                                              "source_type": listing["source_type"]},
                                "exact_stock_confirmed": False,
                                "status": "not confirmed: the snapshot records no rooftop and the listing is third-party (dealer page 403, not bypassed); "
                                          "re-confirm stock and rooftop on the day"},
        "c_codes": {"transcription_basis": transcription_basis(sticker), "model_code": {"value": s["model_code"], "status": "structural reading; meaning needs the 2027 order guide (D3)"},
                    "paint_code": {"value": s["paint_code"], "printed": p["exterior"], "note": PAINT_NOTES[s["paint_code"]],
                                   "in_trim_displayed_list": not any("paint" in m for m in row["missing"]),
                                   "claim": row["trim_mapping_claims"]["paint"], "status": "candidate; the listing's paint is unconfirmed (no Monroney read)"},
                    "interior_code": {"value": s["interior_code"], "printed": p["interior"], "status": "structural reading; candidate"},
                    "option_codes_printed": p["option_codes"], "appearance_options": row["appearance_key"]["appearance_options"],
                    "wheel": {"descriptor": row["appearance_key"]["wheel"], "claim": row["trim_mapping_claims"]["wheel"],
                              "status": "trim-level descriptor only; exact design unpinned (no 2027 EPC part number, D5; no pinned photograph)"}},
        "d_v5_dimensions": {"gate_needs": draft["v5_blockers"], "can_satisfy_v5": draft["can_satisfy_v5"],
                            "owner_adopted_proxy": {k: {"value_mm": v["value_mm"], "status": v["status"], "standing": v["owner_adoption"]["standing"],
                                                        "comment_id": v["owner_adoption"]["comment_id"]} for k, v in sorted(proxy.items())},
                            "configuration_binding": f"{p['trim']} with {row['appearance_key']['wheel']} (trim-level; not bound to an exact wheel design)",
                            "status": "open: the proxy is owner-adopted and non-OEM; it never satisfies V5"},
    }


def closure_problems(rows):
    why = []
    if [r["vin"] for r in rows] != [PRIMARY, SECONDARY]:
        why.append("the closure must keep both QX60 VINs, primary 5N1AL1HZ6VC346379 then secondary 5N1AL1F83VC332112")
    for r in rows:
        for k in ("a_vin_identity", "b_stock_and_rooftop", "c_codes", "d_v5_dimensions"):
            if not isinstance(r.get(k), dict):
                why.append(f"{r.get('vin')}: section {k} missing")
        if r.get("b_stock_and_rooftop", {}).get("exact_stock_confirmed") is not False:
            why.append(f"{r.get('vin')}: exact stock is claimed without a confirmation")
        d = r.get("d_v5_dimensions", {})
        if d.get("can_satisfy_v5") is not False:
            why.append(f"{r.get('vin')}: the owner-adopted proxy is presented as satisfying V5")
        if any("not OEM" not in x.get("standing", "") for x in d.get("owner_adopted_proxy", {}).values()) or not d.get("owner_adopted_proxy"):
            why.append(f"{r.get('vin')}: the owner-adopted proxy lost its non-OEM standing")
    if rows and rows[-1].get("vin") == SECONDARY and "rooftop caveat" not in rows[-1].get("rank_reason", ""):
        why.append("the secondary VIN lost its rooftop caveat")
    return why


def evidence_closure():
    docs = EI.load_all()
    stickers = {r["vin"]: r for r in docs["stickers"]["owner_held"]}
    batch = {r["vin"]: r for r in CB.build()["rows"]}
    listing = next(r for r in docs["pass4"]["records"] if r["id"] == LISTING)
    draft = load(DRAFT)
    rows = [closure_row(v, stickers[v], batch[v], listing, draft) for v in (PRIMARY, SECONDARY)]
    why = closure_problems(rows)
    if why:
        raise ValueError("; ".join(why))
    return rows


def approvals(pair, cost, draft, runbook, freeze):
    """Everything still required before a real run: every first-image blocker of the MP-G01 runbook (the same list runner_scope.gates_still_required
    carries), plus the MP-G02 canvas and the official logo file. Owners are the runbook's; Claude-owned items are Claude's engineering."""
    w = cost["worst_case_cents"]
    why = {
        "mp-g01-prompt-accepted": "the pair is accepted in principle (#239 comment 7871693720) but final owner approval of the freeze-candidate digests "
                                  f"{freeze['prompts']['MP-G01']['prompt_sha256'][:12]} (MP-G01) and {freeze['prompts']['MP-G02']['prompt_sha256'][:12]} (MP-G02) "
                                  "is pending; no provider may receive the prompts until then (pair digest "
                                  f"{pair['pair_sha256'][:12]}",
        "calibration-V7-owner-authorization-for-a-private-calibration-candidate":
            "V7 is the owner's authorization of these scene digests for a private calibration candidate; it clears that one calibration gate. Even with V7 "
            "and prompt acceptance, non-mock runs stay locked in this build until the runner scope, spend authorization, accounts and the live switch "
            "are in place",
        "owner-authorization": f"no owner authorization (mp_generation_authorize, seven days at most) covers this plan; the pair's worst case is {w} cents "
                               "at a provider-unconfirmed price; the mock runner refuses any spend authorization",
        "live-provider-change": "REAL_DISPATCH_ENABLED is false and the worker accepts only a mock provider; going live needs a reviewed code change "
                                "and written authorization (P9)",
        "calibration-V5-oem-dimensions-from-pinned-evidence": "the gate needs one pinned OEM document printing every dimension; the owner-adopted QX60 "
                                                              "proxy is non-OEM and cannot satisfy it (supply the document or decide a gate change)",
        "provider-project": "a dedicated OpenAI project with a spending limit at or below $60 and project-scoped keys (P2) is not in place",
        "staging": "the hosted migrations, applied with generation mode disabled under their own authorization (P8), are not applied",
        "runner-scope": "Claude, after prompt acceptance: " + "; ".join(draft["runner_scope"]["changes_needed"]),
        "official-logo-file": "the sign zones stay blank until the official INFINITI logo file is supplied and pinned by sha256 (D8 option 1)",
    }
    rows = [{"id": b["id"], "owner": b["owner"], "kind": KIND[b["owner"]], "why_it_blocks": why.get(b["id"], b["blocking"]),
             "source": "mp-g01-calibration-runbook-v1.json blockers.first_image", "status": "required"} for b in runbook["blockers"]["first_image"]]
    rows += [{"id": k, "owner": "ken", "kind": "owner", "why_it_blocks": why[k], "source": "this packet", "status": "required"} for k in EXTRA]
    return rows


def build():
    pair, draft, freeze = load(CP.PAIR_OUT), load(CP.PROMPT_OUT), load(CP.FREEZE_OUT)
    qc = load(FQ.RUN_OUT)
    run = qc["run"]
    rows = evidence_closure()
    body = {
        "schema": SCHEMA, "issue": 239, "candidate": {"primary_vin": PRIMARY, "secondary_vin": SECONDARY, "model": "QX60"},
        "prompt_pair": {"file": rel(CP.PAIR_OUT), "pair_sha256": pair["pair_sha256"], "shared_sections_sha256": pair["shared_sections_sha256"],
                        "dusk_mp_g01_prompt_sha256": pair["dusk"]["prompt_sha256"], "daylight_mp_g02_prompt_sha256": pair["daylight"]["prompt_sha256"],
                        "only_differing_section": pair["only_differing_section"], "status": draft["mp_g01"]["status"],
                        "freeze_candidate": {"file": rel(CP.FREEZE_OUT), "freeze_candidate_sha256": freeze["freeze_candidate_sha256"], "status": freeze["status"],
                                             "shared_specification_sha256": freeze["shared_specification_sha256"], "digest_changes": freeze["digest_changes"]}},
        "canvas": {"canvas": run["inputs"]["canvas"], "profile": CA.CALIBRATION_PROFILE, "scope": "private calibration only, owner Option A",
                   "mp_g02": pair["daylight"]["canvas_status"], "destination_canvases": "unchanged (1920x1080 desktop and every pinned destination size)",
                   "transformation": CA.TRANSFORMATION},
        "camera": {"targets": load(B.SPEC_OUT)["master"]["geometry"]["camera_targets"], "solution": run["inputs"]["camera_solution"]},
        "background_pair": run["inputs"]["background_pair"],
        "mock_run": {"file": rel(FQ.RUN_OUT), "run_sha256": run["run_sha256"], "mode": run["mode"],
                     "outputs": [{k: o[k] for k in ("layout", "variant", "size", "canonical_pixel_sha256", "readback_pixels_equal")} for o in run["outputs"]]},
        "qc": {"qc_sha256": qc["qc_sha256"], "automated": qc["automated_qc"], "overall": qc["overall"],
               "by_variant": {k: {"registration": v["registration"]["status"], "sign_zones": v["sign_zones"]["status"], "photorealism": v["photorealism"]["status"]}
                              for k, v in qc["qc"].items()},
               "exclusion": qc["exclusion"]["status"], "matched_pair_pixels_identical": qc["matched_pair_pixels"]["identical"],
               "bad_fixtures_rejected": {k: v["rejected"] for k, v in qc["bad_fixtures"].items()},
               "pair_geometry": {"status": qc["pair_geometry"]["status"], "independent_reviewer_must_confirm": True,
                                 "bad_fixtures_rejected": {k: v["rejected"] for k, v in qc["pair_geometry"]["bad_fixtures"].items()}}},
        "evidence_closure": rows,
        "cost_estimate": {k: run["cost"][k] for k in ("items", "attempts_planned", "planning_cents_per_attempt", "expected_cents", "worst_case_cents",
                                                     "spend_ceiling_cents", "price_status", "real_spend_cents")},
        "approvals_required": approvals(pair, run["cost"], draft, load(CP.RUNBOOK), freeze),
        "resolved_owner_decisions": [{"id": "mp-g02-canvas", "resolved_by": CP.CANVAS_DECISION},
                                     {"id": "prompt-pair-in-principle", "resolved_by": {k: CP.PROMPT_DECISION[k] for k in ("issue", "comment_id")},
                                      "detail": "accepted in principle with conditions; final owner approval of the freeze candidate is still required"}],
        "satisfies_real_gates": False, "mock_only": True,
        "standing": "mock-only acceptance packet for a private calibration candidate; not certified; satisfies_real_gates false; nothing approved, "
                    "dispatched, charged or stored outside a temporary directory",
    }
    body["packet_sha256"] = digest(body)
    return body


def markdown(b):
    cost = b["cost_estimate"]
    lines = ["# First private INFINITI MarketPASS QX60 candidate (mock-only)", "",
             "Standing: mock-only, not certified, satisfies_real_gates false. Nothing was dispatched, charged or approved.", "",
             f"- Prompt pair `{b['prompt_pair']['pair_sha256'][:12]}`: MP-G01 dusk `{b['prompt_pair']['dusk_mp_g01_prompt_sha256'][:12]}`, "
             f"MP-G02 daylight `{b['prompt_pair']['daylight_mp_g02_prompt_sha256'][:12]}`; only the lighting section differs; {b['prompt_pair']['status']}.",
             f"- Canvas {b['canvas']['canvas'][0]}x{b['canvas']['canvas'][1]} ({b['canvas']['scope']}); MP-G02 {b['canvas']['mp_g02']}; destination sizes unchanged.",
             "- Camera 0.65 m, 70 mm, 38 deg, pitch 0, roll 0, straight wheels; background pair: MP-G02 daylight master and its derived MP-G01 dusk.",
             f"- Mock run `{b['mock_run']['run_sha256'][:12]}`; QC automated {b['qc']['automated']}; overall {b['qc']['overall'].split(':')[0]} "
             "(photorealism needs the independent reviewer); every bad fixture rejected.",
             f"- Cost estimate: {cost['items']} items, {cost['attempts_planned']} attempts planned, worst case {cost['worst_case_cents']} cents "
             f"(ceiling {cost['spend_ceiling_cents']}); provider-unconfirmed; real spend {cost['real_spend_cents']}.", "",
             "## Evidence closure", "", "| VIN | Rank | (a) Identity | (b) Stock / rooftop | (c) Paint / wheel | (d) V5 |", "|---|---|---|---|---|---|"]
    for r in b["evidence_closure"]:
        c = r["c_codes"]
        ident = ("separate owner upload, unreviewed machine transcription (no main transcription)" if c["transcription_basis"].startswith("no main")
                 else "owner-held copy, main transcription unreviewed")
        lines.append(f"| {r['vin']} | {r['rank']} | {ident} | {r['b_stock_and_rooftop']['third_party_listing']['reading'].split(' (')[0]}; "
                     f"not confirmed | {c['paint_code']['value']} candidate; {c['wheel']['descriptor']}, design unpinned | proxy non-OEM; V5 open |")
    lines += ["", "## Required before a real run", ""]
    who = {"owner": "Ken", "external evidence": "external evidence", "claude engineering": "Claude"}
    lines += [f"- {a['id']} ({who[a['kind']]}): {a['why_it_blocks']}" for a in b["approvals_required"]]
    return "\n".join(lines) + "\n"


def main(argv=None):
    b = build()
    write(PACKET_OUT, b)
    write(PACKET_MD, markdown(b))
    print(f"first candidate packet {b['packet_sha256'][:12]}: primary {PRIMARY}, secondary {SECONDARY}; {len(b['approvals_required'])} approvals required")
    return 0


if __name__ == "__main__":
    sys.exit(main())

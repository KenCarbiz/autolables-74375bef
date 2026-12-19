"""(a) The smallest complete first-image commissioning package and (b) a separate INFINITI / one QX60 / one rooftop pilot readiness
contract proposal (issue #239). Both are generated from the first-image checklist, the calibration plan, the readiness report and the
dry run; neither authorizes, dispatches, migrates, deploys or activates anything. The first calibration item is an empty MP-G01
showroom background, never a QX60 deliverable. (b) is a proposal for Ken to decide; it weakens no gate.
"""
import sys

from common import MEDIA, OUT, digest, load, rel, sha_file, write

import first_image_checklist as FC  # noqa: E402
import hidpi_pair_records as HP  # noqa: E402
import prompt_acceptance_packet as PA  # noqa: E402
import pilot_batch_controller as PBC  # noqa: E402

PKG_JSON = OUT / "first-image-commissioning-package-v1.json"
PKG_MD = OUT / "first-image-commissioning-package-v1.md"
PILOT_JSON = OUT / "qx60-harte-pilot-readiness-proposal-v1.json"
PILOT_MD = OUT / "qx60-harte-pilot-readiness-proposal-v1.md"
RUNNER = FC.RUNNER
PLAN, LOG, PRIVATE = FC.PLAN, FC.LOG, "<private dir>"
READINESS = MEDIA / "out" / "generation-readiness-report-v1.json"
PROVIDER = MEDIA / "provider-confirmation-v1.json"
METHODOLOGY = MEDIA / "infiniti_methodology"
CITED = {"v5_methodology": METHODOLOGY / "v5-methodology-proposal-v1.json", "physical_measurement_protocol": METHODOLOGY / "physical-measurement-protocol-v1.md",
         "production_output_methodology": METHODOLOGY / "production-output-methodology-v1.json",
         "qx60_346379_evidence_package": METHODOLOGY / "qx60-346379-evidence-package-v1.json", "official_logo_receipt": METHODOLOGY / "official-logo-receipt-v1.json"}


def cited():
    """#253's evidence package and methodology proposals, cited by path and digest (never edited here)."""
    return {k: {"file": rel(p), "sha256": sha_file(p)} for k, p in sorted(CITED.items())}


OWNER_INPUTS = {
    "window_sticker_346379": {"vin": "5N1AL1HZ6VC346379", "sha256": "1bbcf39785c975bb0b73e6687bc4d63736e2e044f1231eb0e4bf621638a1cf27",
                              "fact": "the PDF Ken uploaded is the same document as the owner-held copy already transcribed (sticker-evidence-v1.json); "
                                      "an INFINITI DBS informational reprint printed 'Not actual Monroney Label'",
                              "owner_note": "Ken's standing note: DBS reprints are real OEM stickers and the disclaimer does not disqualify them",
                              "evidence_record": "infiniti_methodology/qx60-346379-evidence-package-v1.json (#253); cited here, not duplicated"},
    "official_logo_files": {"held": "privately, never committed", "status": "received (raster); a white version with transparency or vector is preferred",
                            "files": [{"name": "primary black PNG", "pixels": [936, 364], "alpha": True,
                                       "sha256": "9f4b7fb09cbe0a6dc7e94741a665f2dea93283ee7d109315595b095169a1f901"},
                                      {"name": "horizontal white-on-black JPG", "pixels": [1600, 1131], "alpha": False,
                                       "sha256": "58dd3757238a0cf0dde5f5828189135d833334699d58d7d6789ed2a204c78954"},
                                      {"name": "colour palette PNG", "sha256": "a93b77cc1308e6a73f63ffb4e0c8d34f0baae99e1de332da4224473e303a8cee",
                                       "palette": {"INFINITI Blue": "#020B24", "Gold": "#B0A591", "White": "#FFFFFF"}}],
                            "placement": "post-generation only; not implemented", "receipt": "infiniti_methodology/official-logo-receipt-v1.json (#253)"},
}
REVOCATION = ("an emergency stop is the revocation path: the controller reads the most recent VALID authorization for the plan, so recording a "
              "narrower or later authorization does not revoke an earlier one that is still in force; only an emergency stop (or the window "
              "ending) stops sends, and resuming needs a resume event plus a clean reconciliation after the last attempt")


def package(checklist, plan, freeze, records):
    a = checklist["sections"]["a_first_private_calibration_image"]
    return {
        "schema": "mp-infiniti-first-image-commissioning-package-v1", "issue": 239, "status": "package only; nothing authorized",
        "item": {"id": plan["items"][0]["id"], "kind": "private MP-G01 empty-showroom calibration background (no vehicle; never a QX60 deliverable)",
                 "attempts_allowed": plan["items"][0]["attempts_allowed"], "cents_per_attempt": plan["items"][0]["cents_per_attempt"],
                 "worst_case_cents": plan["worst_case_cents"], "worst_case_usd": f"${plan['worst_case_cents'] / 100:.2f}",
                 "price_status": "planning estimate, provider-unconfirmed; not authorization", "canvas": [2560, 1440],
                 "plan_sha256": plan["plan_sha256"], "plan_rule": "the plan digest regenerates after final prompt approval; authorize the rebuilt plan only"},
        "prompts": {lid: freeze["prompts"][lid]["prompt_sha256"] for lid in ("MP-G01", "MP-G02")},
        "proposed_records": records["proposed_records"],
        "authorization": {"max_days": PBC.MAX_AUTHORIZATION_DAYS, "hosted_record": "mp_generation_authorize (authoritative at staging)",
                          "mirror": "batch-log authorize event with owner account id, plan_sha256, valid_from, valid_until",
                          "command": f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type authorize --actor <owner account id> "
                                     "--valid-from <ISO-8601 with offset> --valid-until <at most seven days later>"},
        "accounts": {"rule": "three distinct registered active accounts: owner, independent reviewer, generator",
                     "procedure": FC.ACCOUNT_CMD},
        "provider_project": {"rule": "restricted dedicated OpenAI project: hard cap, model allow-list (the pinned model only), restricted key",
                             "checklist": {"file": rel(PROVIDER), "key": "owner_dashboard_checklist", "sha256": sha_file(PROVIDER)}},
        "real_provider_conditions": list(PBC.REAL_PROVIDER_CONDITIONS),
        "independent_verification": ["V6: a registered reviewer reproduces the adopted calibration record digests from the authoritative scene",
                                     "after the send: the reviewer measures geometry (horizon 55.8 percent, roofline, facade, canopy, sign zones) and "
                                     "photorealism, then certifies the exact image digest; the owner decides after certification by another actor"],
        "emergency_stop": {"command": f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type emergency-stop --actor <owner account id> "
                                      "--reason \"<reason>\"",
                           "verify": f"{RUNNER} next --oem infiniti --plan {PLAN} --log {LOG} returns action stop with the emergency-stop reason; "
                                     f"{RUNNER} verify-log --oem infiniti --log {LOG} prints OK",
                           "works_while_a_send_holds_the_lock": "yes: the stop is written to <log>.STOP first and blocks every send until it is chained",
                           "revocation": REVOCATION,
                           "resume": [f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type resume --actor <owner account id>",
                                      f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type reconciled --actor <owner account id> "
                                      "--day <YYYY-MM-DD> --findings '[]'"]},
        "cost_reconciliation": {"command": f"{RUNNER} record --oem infiniti --plan {PLAN} --log {LOG} --type reconciled --actor <owner account id> "
                                           "--day <YYYY-MM-DD> --findings '[]'",
                                "source": "the OpenAI Costs API day buckets (openai-costs.mjs, read-only) compared with reconcileDaily from "
                                          "openai-image-provider.mjs; any finding stops the batch"},
        "rollback": [
            {"order": 1, "who": "owner", "action": "emergency stop (command above)", "verify": "next returns stop"},
            {"order": 2, "who": "Claude, by reviewed commit under Ken's authorization", "action": "revert the P9 live-switch commit so "
             "REAL_DISPATCH_ENABLED is false in openai-image-provider.mjs and generation-provider-adapter.mjs",
             "verify": "python3 scripts/marketpass-media/commissioning_dry_run.py --step 1 reports live-provider-change unmet"},
            {"order": 3, "who": "Ken", "action": "in the OpenAI dashboard, revoke the project key and set the project budget to $0",
             "verify": "a dashboard screenshot attached to #239; any later request fails with an authentication or spend-limit error"},
            {"order": 4, "who": "owner", "action": "reconcile every day with an attempt (command above)", "verify": "no findings, or the findings recorded"},
            {"order": 5, "who": "operator", "action": "keep every output private; confirm the exclusion record names each calibration output",
             "verify": f"MARKETPASS_CALIBRATION_DIR={PRIVATE} makes registration_refusal refuse every calibration output digest; "
                       "calibration_runner.calibration_dir_problems returns []"},
            {"order": 6, "who": "Ken, through Lovable", "action": "staging rollback, only if needed, as its own approved operation (never part of this package)",
             "verify": "pg_catalog and the GitHub API, not a narrative"},
        ],
        "never_delivered": {"rule": "calibration assets and every descendant are never delivered, registered, published or counted",
                            "enforced_by": ["calibration-private destination and calibration-only device profile on the request",
                                            "the exclusion record, mandatory wherever calibration outputs exist (runner refuses a send; "
                                            "registration_refusal refuses every digest) and the transitive lineage gate"],
                            "exclusion_rules": ["the entry is written before any calibration image byte, so a crash never leaves an unlisted image",
                                                "every image file in the directory tree must be listed, with or without provenance; a refused "
                                                "attempt's billed PNG is listed too",
                                                "a provenance that is not a JSON object refuses the directory",
                                                "the record beside the outputs is always read; a second named record only adds digests",
                                                "the runner checks its own --out only: every calibration send uses the same private --out, and "
                                                "registration runs with MARKETPASS_CALIBRATION_DIR set to it"]},
        "first_image_requirements": [{"id": r["id"], "owner": r["owner"], "what_clears_it": r["what_clears_it"]} for r in a],
        "procedure": {"file": rel(FC.JSON_OUT), "steps": len(checklist["first_image_procedure"])},
        "owner_inputs": OWNER_INPUTS,
        "cited_methodology": cited(),
    }


# Tier (b) of the checklist, classified for a MarketPASS-only QX60 pilot at one rooftop. A row may need its pilot-sized part (MarketPASS,
# QX60, Harte INFINITI) while the rest of it stays a full-catalog gate.
PILOT_NEEDS = {
    "candidate-stored": "first-image acceptance", "reviewer-grant": "first-image acceptance", "charged-day": "first-image acceptance",
    "costs-reader": "first-image acceptance", "certified": "first-image acceptance", "reconciled": "first-image acceptance",
    "owner-account": "first-image acceptance", "calibration-accepted": "first-image acceptance",
    "MP-G01-first-background-permitted": "MarketPASS dusk master", "MP-G02-first-background-permitted": "MarketPASS daylight master",
    "approved-plate": "the owner-approved MarketPASS master under the QX60", "verified-configuration": "one QX60 VIN (5N1AL1HZ6VC346379 first)",
    "catalog-pinned": "the 2027 QX60 order guide only", "emblem-licence": "QX60 badges and lettering rendered to OEM exact match; the official "
    "logo files are received (raster) for post-generation sign placement, which is not implemented",
    "batch-authorization": "its own seven-day authorization for the pilot batch", "S2-reviewer-generator-owner-accounts-provisioned": "accounts",
    "S4-owner-spend-authorization": "spend authorization", "S5-provider-price-confirmed": "confirmed price",
    "L-G1-every-photographic-parameter-at-production-authority": "for MP-G01 and MP-G02 only",
    "L-G5-shadow-reflection-ground-plane-certified": "for MP-G01 and MP-G02 only",
    "L-G7-primary-reference-is-a-pinned-non-historical-original": "for MP-G01 and MP-G02 only",
    "C2-verified-configuration-per-model": "QX60 only", "C3-model-catalogs-pinned": "QX60 only", "C4-emblem-licence": "as emblem-licence",
    "C5-every-layout-deliverable": "MarketPASS at Harte INFINITI only: independent approval and destination activation by Ken",
    "C11-reviewer-grant-covers-every-certification-scope": "the scopes the pilot uses",
}
NOT_FOR_PILOT = {
    "RI-G01-first-background-permitted": "Inventory (locked)", "RI-G02-first-background-permitted": "Inventory (locked)",
    "CR-G01-first-background-permitted": "Customer Room (locked)", "CR-G02-first-background-permitted": "Customer Room (locked)",
    "customer-room-sql-profiles": "Customer Room (locked)", "C9-customer-room-per-layout-camera-profile-in-sql": "Customer Room (locked)",
    "steering-authority": "Sport steering; the pilot uses straight wheels", "C10-oem-scoped-steering-calibration-authority": "Sport steering",
    "L-G2-native-dimensions-pinned": "Customer Room layouts", "L-G3-geometry-measured-for-this-oem": "Inventory layouts",
    "L-G4-steering-measured-on-matching-profile": "Inventory layouts", "L-G8-infiniti-inventory-calibration-slots-reviewed": "Inventory",
    "L-G9-authenticated-infiniti-visual-authority-bound": "Inventory", "L-G10-distinct-measurement-evidence": "Customer Room",
    "full-catalog-permitted": "full catalog", "verified-configurations": "every model revision (QX65, QX80)",
    "C1-every-layout-generation-eligible": "all six layouts", "C6-completed-coverage-computed-from-approved-outputs": "catalog coverage",
    "C12-historical-bytes-on-a-pinned-ref": "historical bytes; the pilot uses no historical artwork and the 716 fingerprints already gate it",
    "C7-master-visual-authority-sheet": "the all-layout visual authority sheet (ChatGPT); MarketPASS uses the six-layout ledger",
    "C8-super-admin-coverage-integration": "catalog coverage in Super Admin (ChatGPT)",
}


def pilot_proposal(checklist, readiness):
    a = checklist["sections"]["a_first_private_calibration_image"]
    b = checklist["sections"]["b_full_catalog"]
    unknown = sorted(r["id"] for r in b if r["id"] not in PILOT_NEEDS and r["id"] not in NOT_FOR_PILOT)
    if unknown:
        raise ValueError("unclassified tier (b) rows: " + ", ".join(unknown))
    twice = sorted(set(PILOT_NEEDS) & set(NOT_FOR_PILOT))
    ids = [r["id"] for r in b]
    if twice or len(ids) != len(set(ids)):
        raise ValueError("tier (b) rows classified twice: " + ", ".join(twice or sorted({i for i in ids if ids.count(i) > 1})))
    mp_layout_blockers = {L: sorted(r["id"] for r in readiness["layouts"][L]["first_background_generation"]["requirements"] if r["status"] != "satisfied")
                          for L in ("MP-G01", "MP-G02")}
    return {
        "schema": "mp-infiniti-qx60-harte-pilot-readiness-proposal-v1", "issue": 239, "status": "proposal; Ken decides",
        "scope": {"oem": "INFINITI", "model": "2027 QX60 (one VIN)", "rooftop": "Harte INFINITI", "destination": "MarketPASS only",
                  "first_calibration": "the first calibration plan is an empty MP-G01 showroom background, not a QX60 deliverable"},
        "unchanged": ["authorization (seven days, owner, exact plan)", "provenance and the transitive historical lineage gate",
                      "independent image certification by a reviewer who is neither generator nor owner", "OEM exact match of the vehicle",
                      "destination activation by Ken", "Inventory and Customer Room stay locked and are never activated by this pilot"],
        "first_image_requirements": [{"id": r["id"], "owner": r["owner"]} for r in a],
        "pilot_prerequisites": [{"id": r["id"], "owner": r["owner"], "pilot_needs": PILOT_NEEDS[r["id"]], "step": r.get("step")} for r in b if r["id"] in PILOT_NEEDS]
        + [{"id": "v5-qx60-dimensions", "owner": "external-evidence", "pilot_needs": "QX60 dimension evidence under the proposed V5 methodology "
                                                                                  "(infiniti_methodology/v5-methodology-proposal-v1.json and the physical "
                                                                                  "measurement protocol, #253); an owner decision before any gate change"},
           {"id": "production-output-1920x1080", "owner": "ken", "pilot_needs": "an exact-native 1920x1080 output method chosen from "
                                                                                "infiniti_methodology/production-output-methodology-v1.json (#253); Option B "
                                                                                "resample stays held"},
           {"id": "official-logo-placement", "owner": "claude", "pilot_needs": "post-generation placement of the official logo; files received (raster), "
                                                                                 "white with transparency or vector preferred; not implemented"}],
        "not_blocking_the_pilot": [{"id": r["id"], "owner": r["owner"], "why": NOT_FOR_PILOT[r["id"]]} for r in b if r["id"] in NOT_FOR_PILOT],
        "marketpass_layout_blockers_today": mp_layout_blockers,
        "owner_inputs": OWNER_INPUTS,
        "cited_methodology": cited(),
        "decision_for_ken": "adopt this pilot scope (MarketPASS, one QX60, Harte INFINITI) as the launch contract, or keep the full-catalog gate",
    }


def build():
    checklist, freeze, records = load(FC.JSON_OUT), load(PA.CP.FREEZE_OUT), load(HP.JSON_OUT)
    plan = PBC.calibration_plan("infiniti", *PBC.committed_calibration_inputs())
    pkg = package(checklist, plan, freeze, records)
    pkg["package_sha256"] = digest(pkg)
    pilot = pilot_proposal(checklist, load(READINESS))
    pilot["proposal_sha256"] = digest(pilot)
    return pkg, pilot


def package_md(p):
    i = p["item"]
    out = ["# First-image commissioning package (MP-G01 private calibration)", "", f"Status: {p['status']}.", "",
           f"- Item `{i['id']}`: {i['kind']}; at most {i['attempts_allowed']} attempts; worst case {i['worst_case_usd']} ({i['price_status']}); "
           f"plan `{i['plan_sha256'][:12]}` ({i['plan_rule']}).",
           f"- Authorization: at most {p['authorization']['max_days']} days; {p['authorization']['hosted_record']}, mirrored by the {p['authorization']['mirror']}.",
           f"- Accounts: {p['accounts']['rule']} (`{p['accounts']['procedure']}`).",
           f"- Provider: {p['provider_project']['rule']} ({p['provider_project']['checklist']['file']} {p['provider_project']['checklist']['key']}).",
           f"- Real-provider conditions, all together: {', '.join(p['real_provider_conditions'])}.", "", "## Emergency stop", "",
           f"`{p['emergency_stop']['command']}`", "", f"Verify: {p['emergency_stop']['verify']}.", "", f"Revocation: {p['emergency_stop']['revocation']}.", "",
           "Resume: " + " then ".join(f"`{c}`" for c in p["emergency_stop"]["resume"]), "", "## Rollback", ""]
    out += [f"{r['order']}. **{r['who']}**: {r['action']}. Verify: {r['verify']}." for r in p["rollback"]]
    out += ["", f"Never delivered: {p['never_delivered']['rule']}.", "", "## First-image requirements (11)", ""]
    out += [f"- {r['id']} ({r['owner']}): {r['what_clears_it']}" for r in p["first_image_requirements"]]
    lg = p["owner_inputs"]["official_logo_files"]
    out += ["", f"Official logo files: {lg['status']}; placement {lg['placement']}.", "", f"Package digest `{p['package_sha256'][:12]}`.", ""]
    return "\n".join(out)


def pilot_md(p):
    out = ["# INFINITI QX60 pilot at Harte INFINITI: readiness contract proposal", "", f"Status: {p['status']}. {p['scope']['first_calibration'][0].upper() + p['scope']['first_calibration'][1:]}.", "",
           "Unchanged: " + "; ".join(p["unchanged"]) + ".", "", f"## First-image requirements ({len(p['first_image_requirements'])})", ""]
    out += [f"- {r['id']} ({r['owner']})" for r in p["first_image_requirements"]]
    out += ["", f"## Pilot-specific prerequisites ({len(p['pilot_prerequisites'])})", ""]
    out += [f"- {r['id']} ({r['owner']}): {r['pilot_needs']}" for r in p["pilot_prerequisites"]]
    out += ["", f"## Full-catalog gates that would not block this pilot ({len(p['not_blocking_the_pilot'])})", ""]
    out += [f"- {r['id']} ({r['owner']}): {r['why']}" for r in p["not_blocking_the_pilot"]]
    out += ["", f"Decision for Ken: {p['decision_for_ken']}.", "", f"Proposal digest `{p['proposal_sha256'][:12]}`.", ""]
    return "\n".join(out)


def main(argv=None):
    pkg, pilot = build()
    write(PKG_JSON, pkg)
    write(PKG_MD, package_md(pkg))
    write(PILOT_JSON, pilot)
    write(PILOT_MD, pilot_md(pilot))
    print(f"commissioning package {pkg['package_sha256'][:12]}; pilot proposal {pilot['proposal_sha256'][:12]} "
          f"({len(pilot['pilot_prerequisites'])} pilot prerequisites, {len(pilot['not_blocking_the_pilot'])} not blocking)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

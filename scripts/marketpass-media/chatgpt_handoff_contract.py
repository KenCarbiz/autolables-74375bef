"""ChatGPT handoff contract for MarketPASS integration; derived from committed files, never asserted.

Writes out/chatgpt-handoff-contract-v1.json (machine contract) and out/chatgpt-handoff-v1.md (the same contract for a
reader). Every digest, field list, line number and diff is read from the repository at build time, so a test can
re-derive the contract and refuse a stale copy. Nothing here applies SQL, merges branches or authorizes anything.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE / "photographic"))
import customer_room_design_targets as DT  # noqa: E402
import generation_readiness_report as GR  # noqa: E402

SCHEMA = "mp-chatgpt-handoff-contract-v1"
OUT_JSON = HERE / "out" / "chatgpt-handoff-contract-v1.json"
OUT_MD = HERE / "out" / "chatgpt-handoff-v1.md"
BASE_BRANCH = "chatgpt/marketpass-final-consolidated-20261214"
BASE_PR, STACK = 199, [{"pr": 232, "branch": "claude/marketpass-six-layout-authority-20261217"},
                       {"pr": 233, "branch": "claude/marketpass-photographic-closeout-20261217"}]
STEERING_REF = REPO / "supabase" / "proposed" / "chatgpt-reference" / "20261218100000_marketpass_oem_steering_calibration.reference.sql"
STEERING_TEST = REPO / "supabase" / "tests" / "marketpass_steering_reference" / "10_reference.sql"
STEERING_RUNNER = REPO / "scripts" / "test-marketpass-chatgpt-reference-sql.sh"
CR_REF = REPO / "supabase" / "proposed" / "chatgpt-reference" / "20261218110000_marketpass_customer_room_camera_profiles.reference.sql"
CR_TEST = REPO / "supabase" / "tests" / "marketpass_customer_room_reference" / "10_reference.sql"
LIBRARY_TESTS = REPO / "supabase" / "tests" / "marketpass_artwork_library"
PHOTO_SQL = REPO / "supabase" / "proposed" / "20261215220000_marketpass_photographic_design_authority.sql"
SUITE95 = REPO / "supabase" / "tests" / "marketpass_artwork_library" / "95_single_owner_policy.sql"
RUNNERS = ["scripts/test-marketpass-artwork-library.sh", "scripts/test-marketpass-media-contracts.sh"]
# Base commits the runner edits are measured against: the #199 branch head this stack was built on.
BASE_COMMIT = "65a0fe14"

INTERFACES = [
    {"file": "scripts/marketpass-media/photographic/out/six-layout-authority-v1.json", "digest_field": "ledger_sha256",
     "consumer": ["master-visual-authority-sheet", "super-admin-regeneration-coverage"],
     "fields": {"layouts[].id": "MP-G01..CR-G02", "layouts[].status": "held|certified", "layouts[].held_at": "first readiness state not achieved",
                "layouts[].readiness.{planned,generation_eligible,independently_approved,deliverable}": "{achieved, requirements[{id, met, detail}], unmet}",
                "layouts[].unmet": "state -> unmet requirement ids", "layouts[].visual_authority": "{bound, primary{image,tile,sha256,vehicle,lighting}, corroborating, superseded, blocker}",
                "layouts[].design_target": "Customer Room owner design target (class visual-design-target)",
                "layouts[].compositions.<id>.camera_profile": "camera profile id", "layouts[].compositions.<id>.owner_direction": "attributed owner direction",
                "marketpass_camera.standard": "{id, digest, reference_composition}", "marketpass_camera.design_target": "{current{values,sources}, superseded[], problems[]}",
                "findings[]": "{layout, kind, detail}", "production_authority": "boolean", "generation_authorized": "always false"},
     "rule": "accept only a ledger equal to a fresh derivation (six_layout_authority.derive_ledger); never trust a recomputed digest alone"},
    {"file": "scripts/marketpass-media/out/generation-readiness-report-v1.json", "digest_field": "report_sha256",
     "consumer": ["master-visual-authority-sheet", "super-admin-regeneration-coverage"],
     "fields": {"layouts.<id>.first_background_generation": "{permitted, blocked_by[], requirements[{id, status, owner, blocking}]}",
                "layouts.<id>.virtual_calibration_render_eligible": "boolean (never counts toward generation)",
                "full_catalog": "{permitted, blocked_by[], requirements[]}", "blockers_by_owner": "{claude, chatgpt, external-evidence, ken}",
                "historical_fingerprint_coverage": "{required, computed, bytes_not_received, fail_closed}", "generation_authorized": "always false"},
     "rule": "generation is permitted for a scope only when every requirement of that scope is satisfied"},
    {"file": "scripts/marketpass-media/out/infiniti-regeneration-requirement-v1.json", "digest_field": "manifest_sha256",
     "consumer": ["super-admin-regeneration-coverage"],
     "fields": {"calculator.scope.by_production_revision[]": "{model, model_year, production_revision, catalog_sha256, verified{...}, unverifiable_candidates{...}, pending_vins, combinations, missing_evidence}",
                "calculator.primary_background_masters": "{count, layouts[{layout, family, destination, state, native_background_compositions[{profile, canvas}]}], native_background_compositions}",
                "calculator.per_verified_configuration": "{vehicle_masters{min,max,...}, transparent_vehicle_layers, destination_compositions, native_screen_renditions}",
                "calculator.seasonal_and_placement_variations": "{defined, approved, rule}", "calculator.retry_assumptions": "{min_attempts_per_item, max_attempts_per_item, rules}",
                "calculator.generation_attempts_and_projected_cost": "{price{...,evidence,formula}, backgrounds, per_verified_configuration, verified_catalog_today{configurations, attempts, cents, usd}, standing}",
                "calculator.pilot_ceiling": "{ceiling_cents, standing}", "calculator.independent_approval_requirements": "counts per item class",
                "calculator.historical_assets": "{records, bytes_available, bytes_never_received, fingerprinted, fingerprints_required, fail_closed}",
                "completed_coverage": "{count, configurations, accepted_outputs_by_vin, refused_claims, ledger_verified}",
                "layouts[]": "per-layout state and unmet requirements", "missing_evidence[]": "{kind, ...}"},
     "rule": "coverage is computed from approved outputs only; a projected cost is never authorized spend"},
    {"file": "scripts/marketpass-media/out/virtual-layout-calibration-v1.json", "digest_field": "evidence_sha256",
     "consumer": ["master-visual-authority-sheet"],
     "fields": {"layouts.<id>.records[]": "deterministic virtual scenes (record_sha256)", "layouts.<id>.calibration_render_eligible": "{calibration_render_eligible, requirements, unmet, output_class}",
                "isolation_findings[]": "cross-destination camera inheritance findings"},
     "rule": "a private calibration candidate only; never generation eligibility, approval, delivery or coverage"},
    {"file": "scripts/marketpass-media/out/infiniti-layout-requirements-v1.json", "digest_field": None, "consumer": ["master-visual-authority-sheet"],
     "fields": {"layouts.<id>.<parameter>": "{requirement, acceptance, target values with class}"}, "rule": "values only from owner targets or authenticated references"},
    {"file": "scripts/marketpass-media/provider-price-evidence-v1.json", "digest_field": None, "consumer": ["super-admin-regeneration-coverage"],
     "fields": {"status": "web-retrieved, owner confirmation required", "retrievals[]": "{url, retrieved, facts}", "cost_formula": "string"},
     "rule": "display as unconfirmed; never as a quote or authorization"},
]


def sha256_file(p):
    return hashlib.sha256(Path(p).read_bytes()).hexdigest()


def rel(p):
    return str(Path(p).relative_to(REPO))


def canonical_digest(v):
    return hashlib.sha256(json.dumps(v, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def steering_contract():
    sql = STEERING_REF.read_text()
    tables = GR.steering_tables(sql)
    fns = sorted(set(re.findall(r"'(public\.mp_oem_steering_calibration_[a-z_]+\([a-z,]*\))'", sql)))
    return {"status": "reference for ChatGPT adoption; ChatGPT owns",
            "reference_sql": {"file": rel(STEERING_REF), "sha256": sha256_file(STEERING_REF)},
            "scratch_tests": {"sql": rel(STEERING_TEST), "runner": rel(STEERING_RUNNER), "postgres": [16, 17]},
            "table": {name: cols for name, cols in tables.items()},
            "scope_columns": {s: next(c for c in next(iter(tables.values())) if c == s or c.startswith(s + "_")) for s in GR.STEERING_SCOPE},
            "functions": fns,
            "rules": ["one row per (oem, vehicle_configuration_sha256, photographic_profile, calibration_revision); values write-once",
                      "proposed by a Super Admin, reviewed by an independent reviewer with an active camera-calibration-certification grant against the pinned evidence digest, approved by an owner; three distinct accounts",
                      "only an approved row whose reviewer is still independent and active is effective; anything else returns no row (fail closed)",
                      "a design target (the owner's INFINITI Sport 18 deg) is carried for comparison and never returned as a value",
                      "a new revision supersedes the approved one only when it is itself approved; the old values are kept"],
            "must_not": ["add 18 deg (or any value) to the global Sport list o NOT IN (12,15,20,22) in " + rel(PHOTO_SQL),
                         "edit any base SQL file to adopt this; adopt it as a new proposed migration owned by ChatGPT"],
            "readiness_requirement": "C10-oem-scoped-steering-calibration-authority",
            "adoption_check": "generation_readiness_report.sql_steering_scoped: an adopted supabase/proposed/*.sql (not marked as a reference) creating the table with every scope column",
            "global_list_unchanged": "o NOT IN (12,15,20,22)" in PHOTO_SQL.read_text()}


def customer_room_contract():
    sql = PHOTO_SQL.read_text()
    lines = [i + 1 for i, line in enumerate(sql.splitlines()) if "cr-independent" in line]
    profiles = {}
    for lid, cid, pid in (("CR-G01", "CR-01", "cr-g01-dusk"), ("CR-G02", "CR-02", "cr-g02-daylight")):
        t = DT.TARGETS[lid]
        profiles[pid] = {"layout": lid, "composition": cid, "lighting": t["lighting"], "class": DT.CLASS, "source": DT.SOURCE,
                         "design_targets": {k: t[k] for k in ("camera_height_m", "focal_mm", "vehicle_yaw_deg", "pitch_deg", "roll_deg",
                                                              "vehicle_frame_width_pct", "vehicle_frame_width_tolerance_pct", "vehicle_frame_width_profile")}}
    suites = []
    for f in sorted(LIBRARY_TESTS.glob("*.sql")):
        hits = [i + 1 for i, line in enumerate(f.read_text().splitlines()) if "cr-independent" in line]
        if hits:
            suites.append({"file": rel(f), "lines": hits})
    crsql = CR_REF.read_text()
    return {"requirement": "C9-customer-room-per-layout-camera-profile-in-sql", "owner": "chatgpt",
            "status": "reference for ChatGPT adoption; ChatGPT owns",
            "reference_sql": {"file": rel(CR_REF), "sha256": sha256_file(CR_REF)},
            "scratch_tests": {"sql": rel(CR_TEST), "runner": rel(STEERING_RUNNER), "postgres": [16, 17]},
            "reference_objects": {"camera_profiles": sorted(set(re.findall(r"\('(cr-g0[12]-[a-z]+)','cinematic'", crsql))),
                                  "table": "public.mp_customer_room_camera_targets", "wrapped_function": "public.mp_photo_design_validate(text,text,jsonb)",
                                  "base_renamed_to": "public.mp_photo_design_validate_cr_base(text,text,jsonb)"},
            "suites_to_update_on_adoption": suites,
            "profiles": profiles, "pitch_convention": DT.PITCH_CONVENTION,
            "camera_dependency": {"CR-01": "cr-g01-dusk", "CR-02": "cr-g02-daylight",
                                  "rules": ["each Customer Room composition binds to its own layout camera profile; never mp-locked-straight or an Inventory profile",
                                            "the two Customer Room profiles never share a camera record",
                                            "each native profile is framed and distanced on its own; nothing is cropped, stretched or resized from another",
                                            "the values are design targets; certification needs measured virtual geometry and independent approval"]},
            "current_sql": {"file": rel(PHOTO_SQL), "lines_requiring_cr_independent": lines,
                            "change": "in a new proposed migration (ChatGPT owns), accept cr-g01-dusk for CR-01 and cr-g02-daylight for CR-02, retire cr-independent for both, "
                                      "and apply the calibrated-profile check (no cr-independent exemption) to the two new profiles"},
            "adoption_check": "generation_readiness_report.sql_has_cr_profiles"}


def suite95_contract():
    text = SUITE95.read_text().splitlines()
    lines = [i + 1 for i, line in enumerate(text) if re.search(r"interval '+30 days'+", line)]
    return {"file": rel(SUITE95), "owner": "chatgpt", "thirty_day_interval_lines": lines,
            "conflict": "the seven-day authorization policy (20261217100000 hardening) stores a thirty-day authorization frozen, so the owner's $40 vehicle budget assertion fails",
            "required_change": "replace each interval '30 days' authorization window with a window of at most seven days (the runner proves six days passes every assertion)",
            "proof": "scripts/test-marketpass-artwork-library.sh with MP_WITH_POLICY_HARDENING=1 asserts the conflict and runs a six-day copy to completion"}


def base_available():
    return subprocess.run(["git", "-C", str(REPO), "cat-file", "-e", BASE_COMMIT + "^{commit}"], capture_output=True).returncode == 0


def runner_edits():
    out = []
    for f in RUNNERS:
        diff = subprocess.run(["git", "-C", str(REPO), "diff", BASE_COMMIT, "--", f], capture_output=True, text=True, check=True).stdout
        out.append({"file": f, "base_commit": BASE_COMMIT, "head_file_sha256": sha256_file(REPO / f), "diff_sha256": hashlib.sha256(diff.encode()).hexdigest(),
                    "added_lines": sum(1 for line in diff.splitlines() if line.startswith("+") and not line.startswith("+++")),
                    "removed_lines": sum(1 for line in diff.splitlines() if line.startswith("-") and not line.startswith("---")),
                    "diff": diff})
    return out


def interfaces():
    rows = []
    for i in INTERFACES:
        p = REPO / i["file"]
        doc = json.loads(p.read_text())
        rows.append({**i, "schema": doc.get("schema"), "file_sha256": sha256_file(p),
                     "embedded_digest": doc.get(i["digest_field"]) if i["digest_field"] else None, "top_level_keys": sorted(doc)})
    return rows


def build():
    body = {
        "schema": SCHEMA, "standing": "handoff contract; nothing here is adopted, applied, merged, certified or authorized",
        "oem_steering_calibration_authority": steering_contract(),
        "customer_room_camera_profiles": customer_room_contract(),
        "suite_95_thirty_day_intervals": suite95_contract(),
        "base_runner_edits": runner_edits(),
        "backend_interfaces": {"master_visual_authority_sheet": "C7 (ChatGPT): reads the files whose consumer includes master-visual-authority-sheet",
                               "super_admin_regeneration_coverage": "C8 (ChatGPT): reads the files whose consumer includes super-admin-regeneration-coverage",
                               "files": interfaces()},
        "integration": {"base": {"pr": BASE_PR, "branch": BASE_BRANCH}, "stack": STACK,
                        "order": ["merge #232 into the #199 branch (it is based on the #199 head; fast-forward)",
                                  "merge #233 into the #199 branch after #232 (it is based on #232; fast-forward)",
                                  "adopt the OEM steering calibration authority as a new ChatGPT proposed migration (C10)",
                                  "add the Customer Room per-layout camera profiles to SQL in a new proposed migration (C9)",
                                  "shorten suite 95 authorizations to seven days or less, then drop the documented-conflict branch in the library runner",
                                  "build the master visual authority sheet (C7) and Super Admin regeneration coverage (C8) on the backend interfaces",
                                  "re-run every certification at the integrated head: Python, Node, typecheck, unit tests, build, PostgreSQL 16 and 17 suites, browser"],
                        "dependencies": {"C9": ["#232", "#233"], "C10": ["#233"], "suite-95": ["20261217100000 hardening (#233)"], "C7": ["#233"], "C8": ["#233", "C10", "C9"]},
                        "trial_merge": {"method": "git merge-tree --write-tree origin/" + BASE_BRANCH + " <head>, and a no-commit merge in a scratch worktree; never pushed",
                                        "result": "recorded in the PR body for each head"}},
        "generation_authorized": False}
    body["contract_sha256"] = canonical_digest(body)
    return body


def markdown(c):
    s, cr, q = c["oem_steering_calibration_authority"], c["customer_room_camera_profiles"], c["suite_95_thirty_day_intervals"]
    L = ["# ChatGPT handoff: MarketPASS integration contract", "",
         "Machine contract: `scripts/marketpass-media/out/chatgpt-handoff-contract-v1.json` (contract_sha256 `" + c["contract_sha256"] + "`). "
         "Generated by `chatgpt_handoff_contract.py`; a test refuses a stale copy. Nothing here is adopted, applied, certified or authorized.", "",
         "## (a) OEM-scoped steering calibration authority (C10)", "",
         f"Status: {s['status']}. Reference SQL `{s['reference_sql']['file']}` (sha256 `{s['reference_sql']['sha256']}`), scratch tests "
         f"`{s['scratch_tests']['runner']}` on PostgreSQL 16 and 17.", "",
         "Table `" + next(iter(s["table"])) + "` columns: " + ", ".join(f"`{x}`" for x in next(iter(s["table"].values()))) + ".", "",
         "Scope columns: " + ", ".join(f"{k} -> `{v}`" for k, v in s["scope_columns"].items()) + ".", "",
         "Functions: " + ", ".join(f"`{f}`" for f in s["functions"]) + ".", ""]
    L += [f"- {r}" for r in s["rules"]] + [""] + [f"- Do not {m}" for m in s["must_not"]] + [""]
    L += ["## (b) Customer Room per-layout camera profiles and camera dependency (C9)", "",
          "| Profile | Layout | Composition | Lighting | Height m | Focal mm | Yaw deg | Pitch deg (+ up) | Roll | Mobile width |",
          "|---|---|---|---|---|---|---|---|---|---|"]
    for pid, p in cr["profiles"].items():
        t = p["design_targets"]
        L.append(f"| `{pid}` | {p['layout']} | {p['composition']} | {p['lighting']} | {t['camera_height_m']} | {t['focal_mm']} | {t['vehicle_yaw_deg']} | "
                 f"{t['pitch_deg']} | {t['roll_deg']} | {t['vehicle_frame_width_pct']}% +/-{t['vehicle_frame_width_tolerance_pct']} ({t['vehicle_frame_width_profile']}) |")
    L += ["", f"Class: {DT.CLASS} (design targets, not measurements). Pitch: {cr['pitch_convention']['rule']}.", ""]
    L += [f"- {r}" for r in cr["camera_dependency"]["rules"]]
    L += ["", f"Status: {cr['status']}. Reference SQL `{cr['reference_sql']['file']}` (sha256 `{cr['reference_sql']['sha256']}`), scratch tests "
          f"`{cr['scratch_tests']['sql']}` through `{cr['scratch_tests']['runner']}` on PostgreSQL 16 and 17. It adds the profiles "
          f"{', '.join('`' + x + '`' for x in cr['reference_objects']['camera_profiles'])} (uncalibrated), the write-once table `{cr['reference_objects']['table']}`, "
          f"and wraps `{cr['reference_objects']['wrapped_function']}` (base renamed to `{cr['reference_objects']['base_renamed_to']}`).", "",
          f"Current SQL `{cr['current_sql']['file']}` requires `cr-independent` at lines {cr['current_sql']['lines_requiring_cr_independent']}. "
          f"Change: {cr['current_sql']['change']}.", "",
          "Suites that propose Customer Room compositions with `cr-independent` and must move to the per-layout profiles on adoption: "
          + "; ".join(f"`{x['file']}` lines {x['lines']}" for x in cr["suites_to_update_on_adoption"]) + ".", "",
          "## (c) Suite 95 thirty-day intervals", "",
          f"`{q['file']}` lines {q['thirty_day_interval_lines']}. Conflict: {q['conflict']}. Required: {q['required_change']}. Proof: {q['proof']}.", "",
          "## (d) Additive edits to the two base runner scripts", ""]
    for r in c["base_runner_edits"]:
        L += [f"`{r['file']}` against {r['base_commit']}: +{r['added_lines']} -{r['removed_lines']} (diff sha256 `{r['diff_sha256']}`)", "", "```diff", r["diff"].rstrip(), "```", ""]
    L += ["## (e) Backend interfaces for the master visual authority sheet (C7) and Super Admin regeneration coverage (C8)", ""]
    for f in c["backend_interfaces"]["files"]:
        L += [f"### `{f['file']}`", "", f"Schema `{f['schema']}`; file sha256 `{f['file_sha256']}`"
              + (f"; embedded `{f['digest_field']}` `{f['embedded_digest']}`" if f["digest_field"] else "") + f"; consumers: {', '.join(f['consumer'])}.", "",
              "| Field | Meaning |", "|---|---|"] + [f"| `{k}` | {v} |" for k, v in f["fields"].items()] + ["", f"Rule: {f['rule']}.", ""]
    g = c["integration"]
    L += ["## (f) Integration order and dependencies", "", f"Base: #{g['base']['pr']} `{g['base']['branch']}`; stack: "
          + ", ".join(f"#{x['pr']} `{x['branch']}`" for x in g["stack"]) + ".", ""]
    L += [f"{i + 1}. {o}" for i, o in enumerate(g["order"])]
    L += ["", "Dependencies: " + "; ".join(f"{k} after {', '.join(v)}" for k, v in g["dependencies"].items()) + ".", "",
          f"Trial merge: {g['trial_merge']['method']}; {g['trial_merge']['result']}.", ""]
    return "\n".join(L) + "\n"


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--check", action="store_true", help="exit 1 if the committed contract differs from a fresh build")
    a = ap.parse_args()
    c = build()
    md = markdown(c)
    if a.check:
        same = json.loads(OUT_JSON.read_text()) == json.loads(json.dumps(c)) and OUT_MD.read_text() == md
        print("contract current" if same else "contract stale")
        return 0 if same else 1
    OUT_JSON.write_text(json.dumps(c, indent=1, sort_keys=True) + "\n")
    OUT_MD.write_text(md)
    print(json.dumps({"contract_sha256": c["contract_sha256"], "files": [rel(OUT_JSON), rel(OUT_MD)]}))
    return 0


if __name__ == "__main__":
    sys.exit(main())

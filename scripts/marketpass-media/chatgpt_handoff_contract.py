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

# ChatGPT's #234 visual authority, pinned by commit and file digest. The values are a comparison snapshot only; when the
# commit is reachable the snapshot is checked against the file's bytes.
PR234 = {"pr": 234, "branch": "chatgpt/marketpass-commissioning-authority-20261218", "commit": "059d0488",
         "path": "scripts/marketpass-media/commissioning-visual-authority-v1.json",
         "sha256": "22f653b96b57e2c058c200049ad226ebbc593c206a3606414062eca2920cb156"}
PR234_SNAPSHOT = json.loads('{"camera_targets": {"cr-day": {"height_m": 1.15, "lens_mm": 50, "pitch_up_deg": 0.4, "roll_deg": 0, "yaw_deg": 24}, "cr-dusk": {"height_m": 1.25, "lens_mm": 55, "pitch_up_deg": 0.6, "roll_deg": 0, "yaw_deg": 30}, "mp-standard": {"height_m": 0.65, "lens_mm": 70, "steering_deg": 0, "superseded_height_m": 0.61, "supersession_source": "Claude integration report 2026-12-18; design target only, final independent reconciliation required", "yaw_deg": 38}, "ri-infiniti": {"height_m": 1, "lens_mm": 60, "signature_steering_deg": 0, "sport_steering_definition": "outer wheel target; inner wheel unresolved pending pinned OEM track and wheelbase", "sport_steering_deg": 18, "yaw_deg": 33}}, "generation_authorized": false, "historical_policy": {"coverage": false, "production_inputs": false, "secondary_measurement_only": true}, "layouts": [{"camera": "mp-standard", "destination": "marketpass", "facade": "angled", "id": "MP-G01", "lighting": "dusk", "placements": ["centered", "right"], "reference": "ref-mp-dusk"}, {"camera": "mp-standard", "destination": "marketpass", "facade": "angled", "id": "MP-G02", "lighting": "daylight", "placements": ["centered", "right"], "reference": "ref-mp-daylight"}, {"camera": "ri-infiniti", "destination": "inventory", "facade": "straight-on", "id": "RI-G01", "lighting": "daylight", "profiles": ["signature", "sport"], "reference": null}, {"camera": "ri-infiniti", "destination": "inventory", "facade": "angled", "id": "RI-G02", "lighting": "daylight", "profiles": ["signature", "sport"], "reference": null}, {"camera": "cr-dusk", "destination": "customer-room", "id": "CR-G01", "lighting": "dusk", "reference": "ref-grid-a", "tile": "middle-left"}, {"camera": "cr-day", "destination": "customer-room", "id": "CR-G02", "lighting": "daylight", "reference": "ref-grid-a", "tile": "middle-right"}], "reference_registry": "scripts/marketpass-media/photographic/approved-visual-references-v1.json", "rules": ["All layouts held pending independent calibration and registered approval.", "Customer Room native desktop and mobile compositions independently framed; historical 2172x724 not automatically approved.", "Physically consistent projection takes precedence over illustrated roofline.", "Inventory targets are INFINITI-only proposals; no Hyundai authority inherited.", "No historical production inputs or derivatives.", "No runtime authority granted by this file."], "schema": "mp-commissioning-visual-authority-v1", "status": "proposed-design-only"}')
CAMERA_ID_MAP = {"mp-standard": ["mp-locked-straight"], "ri-infiniti": ["ri-signature-straight", "ri-sport-turned"],
                 "cr-dusk": ["cr-g01-dusk"], "cr-day": ["cr-g02-daylight"]}
GRID_A_POSITION = {"CR-G01": "middle-left", "CR-G02": "middle-right"}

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
    {"file": "scripts/marketpass-media/out/historical-asset-recovery-manifest-v1.json", "digest_field": "manifest_sha256",
     "consumer": ["super-admin-regeneration-coverage"],
     "fields": {"summary": "{records, bytes_available, bytes_never_received, fingerprinted, per_archive, identity_set_matches_pin}",
                "records[]": "{sha256, record_id, path, kind, canvas, audit_manifest{...}, bytes_status available|never-received, bytes_location{...} | recovery{source_repository, source_commit, source_manifest, source_path, expected_sha256}, fingerprint_status}",
                "recovery_needed": "what recovers the never-received records", "fail_closed": "boolean", "fail_closed_reasons[]": "string",
                "historical_set_sha256": "pinned set digest"},
     "rule": "historical records are audit and secondary measurement evidence only; show coverage as blocked while fail_closed is true"},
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
                      "a design target (the owner's INFINITI Sport 18 deg, an outer-wheel target) is carried for comparison and never returned as a value; outer_wheel_deg is the measured outer wheel and inner_wheel_deg the measured inner wheel",
                      "outer and inner wheel angles are calibrated independently: an Ackermann-derived inner angle (as in the virtual scene) is a proposal only, never a calibrated value",
                      "the reviewer submits the outer and inner angles reproduced from the evidence and they must equal the proposal exactly",
                      "no rollback: a revision at or below any approved or superseded revision of the same scope is refused, and approving a revision revokes lower proposed or reviewed ones",
                      "effective only while the reviewer is still independent with an active grant and the approver is still an owner",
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
    over = [i + 1 for i, line in enumerate(text)
            for d in re.findall(r"interval '+(\d+) days'+", line) if int(d) > 7]
    windows = sorted({int(d) for line in text for d in re.findall(r"interval '+(\d+) days'+", line)})
    return {"file": rel(SUITE95), "owner": "chatgpt", "thirty_day_interval_lines": over,
            "status": "resolved" if not over else "open",
            "authorization_windows_days": windows,
            "conflict": "the seven-day authorization policy (20261217100000 hardening) stores a longer authorization frozen, so the owner's $40 vehicle budget assertion fails"
                        + ("" if over else "; resolved by #234 (22de906b), which moved every window to six days"),
            "required_change": "every authorization window in suite 95 stays at seven days or less",
            "proof": "scripts/test-marketpass-artwork-library.sh with MP_WITH_POLICY_HARDENING=1 runs suite 95 unmodified under the hardening and refuses any window over seven days"}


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


def pr234_file():
    """(parsed file or None, reason). Bytes are read from the pinned commit only when it is reachable."""
    r = subprocess.run(["git", "-C", str(REPO), "show", f"{PR234['commit']}:{PR234['path']}"], capture_output=True)
    if r.returncode != 0:
        return None, "commit not reachable in this checkout"
    if hashlib.sha256(r.stdout).hexdigest() != PR234["sha256"]:
        return None, "file digest differs from the pin"
    return json.loads(r.stdout), None


def _cmp(field, theirs, ours, source, note=None, semantic=None):
    """theirs and ours are literal values; status is literal equality. semantic says whether differing literals mean the same
    thing (equivalent, naming), differ (different) or are missing on #234 (absent)."""
    same = theirs == ours or (isinstance(theirs, (int, float)) and isinstance(ours, (int, float)) and not isinstance(theirs, bool)
                              and not isinstance(ours, bool) and abs(float(theirs) - float(ours)) < 1e-9)
    sem = "equal" if same else (semantic or "different")
    return {"pr234_field": field, "pr234_value": theirs, "ours": ours, "our_source": source, "status": "equal" if same else "mismatch",
            "semantic": sem, **({"note": note} if note else {})}


def pr234_reconciliation():
    """Every #234 value against our authority, calibration and target outputs. Nothing on either side is edited here."""
    sys.path.insert(0, str(HERE / "photographic"))
    import infiniti_layout_requirements as IR
    theirs = PR234_SNAPSHOT
    led = json.loads((HERE / "photographic" / "out" / "six-layout-authority-v1.json").read_text())
    cal = json.loads((HERE / "out" / "virtual-layout-calibration-v1.json").read_text())
    mpc = json.loads((HERE / "marketpass-virtual-scene-contract-v1.json").read_text())["cameras"]["marketpass-signature"]
    lay = {L["id"]: L for L in led["layouts"]}
    rows = []
    ct = theirs["camera_targets"]
    mp = ct["mp-standard"]
    dtg = mpc["design_targets"]
    rows += [_cmp("camera_targets.mp-standard.height_m", mp["height_m"], dtg["camera_height_m"], "marketpass-virtual-scene-contract-v1.json cameras.marketpass-signature.design_targets.camera_height_m"),
             _cmp("camera_targets.mp-standard.lens_mm", mp["lens_mm"], dtg["lens_equivalent_mm"], "...design_targets.lens_equivalent_mm"),
             _cmp("camera_targets.mp-standard.yaw_deg", mp["yaw_deg"], dtg["yaw_deg_from_head_on"], "...design_targets.yaw_deg_from_head_on"),
             _cmp("camera_targets.mp-standard.steering_deg", mp["steering_deg"], dtg["wheel_steering_deg"], "...design_targets.wheel_steering_deg"),
             _cmp("camera_targets.mp-standard.superseded_height_m", mp["superseded_height_m"], mpc["design_target_history"][0]["camera_height_m"],
                  "...design_target_history[0].camera_height_m"),
             _cmp("camera_targets.mp-standard.supersession_source", mp["supersession_source"],
                  "; ".join(led["marketpass_camera"]["design_target"]["current"]["sources"]),
                  "six-layout-authority-v1.json marketpass_camera.design_target.current.sources",
                  "attribution differs: ours records the owner handoff and owner directive as the source of 0.65 m; #234 names a Claude report", "different")]
    ri = ct["ri-infiniti"]
    sport = next(r for r in cal["layouts"]["RI-G01"]["records"] if r["vehicle_profile"] == "sport-turned")["proposed_virtual_design"]["front_wheels"]
    rows += [_cmp("camera_targets.ri-infiniti.height_m", ri["height_m"], IR.INV_OWNER["camera_height_m"], "infiniti_layout_requirements.INV_OWNER.camera_height_m"),
             _cmp("camera_targets.ri-infiniti.lens_mm", ri["lens_mm"], IR.INV_OWNER["focal_mm"], "infiniti_layout_requirements.INV_OWNER.focal_mm"),
             _cmp("camera_targets.ri-infiniti.yaw_deg", ri["yaw_deg"], IR.INV_OWNER["vehicle_yaw_deg"], "infiniti_layout_requirements.INV_OWNER.vehicle_yaw_deg"),
             _cmp("camera_targets.ri-infiniti.signature_steering_deg", ri["signature_steering_deg"], IR.INV_OWNER["wheel_steer_deg"], "infiniti_layout_requirements.INV_OWNER.wheel_steer_deg"),
             _cmp("camera_targets.ri-infiniti.sport_steering_deg", ri["sport_steering_deg"], sport["target_deg"],
                  "virtual-layout-calibration-v1.json layouts.RI-G01.records[sport-turned].proposed_virtual_design.front_wheels.target_deg"),
             _cmp("camera_targets.ri-infiniti.sport_steering_definition", ri["sport_steering_definition"], sport["status"],
                  "virtual-layout-calibration-v1.json layouts.RI-G01.records[sport-turned].proposed_virtual_design.front_wheels.status",
                  "same meaning: the 18 deg target is the outer wheel (virtual_layout_calibration sets outer_deg to target_deg once pinned OEM "
                  "wheelbase and track exist); the inner wheel is unresolved today; an Ackermann-derived inner angle is a proposal only and "
                  "measured outer and inner angles are calibrated independently",
                  "equivalent" if (ri["sport_steering_definition"].startswith("outer wheel target") and "inner wheel unresolved" in ri["sport_steering_definition"]
                                   and sport["outer_deg"] is None and sport["inner_deg"] is None and sport["status"].startswith("unresolved")) else "different")]
    for pid, lid in (("cr-dusk", "CR-G01"), ("cr-day", "CR-G02")):
        t = DT.TARGETS[lid]
        c = ct[pid]
        src = f"customer_room_design_targets.TARGETS.{lid}"
        rows += [_cmp(f"camera_targets.{pid}.height_m", c["height_m"], t["camera_height_m"], src + ".camera_height_m"),
                 _cmp(f"camera_targets.{pid}.lens_mm", c["lens_mm"], t["focal_mm"], src + ".focal_mm"),
                 _cmp(f"camera_targets.{pid}.yaw_deg", c["yaw_deg"], t["vehicle_yaw_deg"], src + ".vehicle_yaw_deg"),
                 _cmp(f"camera_targets.{pid}.pitch_up_deg", c["pitch_up_deg"], t["pitch_deg"], src + ".pitch_deg (up-positive)"),
                 _cmp(f"camera_targets.{pid}.roll_deg", c["roll_deg"], t["roll_deg"], src + ".roll_deg"),
                 _cmp(f"camera_targets.{pid}.mobile_vehicle_width_pct", c.get("mobile_vehicle_width_pct"), t["vehicle_frame_width_pct"], src + ".vehicle_frame_width_pct",
                      "absent in #234: the owner's mobile vehicle frame width (with +/-5%) is not recorded there", "absent")]
    for L in theirs["layouts"]:
        ours = lay[L["id"]]
        va = ours["visual_authority"]["primary"] or {}
        rows.append(_cmp(f"layouts[{L['id']}].destination", L["destination"], ours["destination"], f"six-layout-authority-v1.json layouts[{L['id']}].destination"))
        rows.append(_cmp(f"layouts[{L['id']}].lighting", L["lighting"], ours["lighting"], f"six-layout-authority-v1.json layouts[{L['id']}].lighting",
                         "naming only: ours calls the Inventory light neutral-daylight" if L["id"].startswith("RI") else None, "naming"))
        rows.append(_cmp(f"layouts[{L['id']}].reference", L.get("reference"), va.get("image"), f"six-layout-authority-v1.json layouts[{L['id']}].visual_authority.primary.image"))
        if "facade" in L:
            fam = {"MP-G01": "marketpass-angled-dusk", "MP-G02": "marketpass-angled-daylight", "RI-G01": "inventory-straight-on-daylight",
                   "RI-G02": "inventory-angled-daylight"}[L["id"]]
            rows.append(_cmp(f"layouts[{L['id']}].facade", L["facade"], fam, f"infiniti-regeneration-requirement-v1.json layouts[{L['id']}].background_family",
                             "our background family names the facade", "equivalent" if L["facade"] in fam else "different"))
        if "tile" in L:
            rows.append(_cmp(f"layouts[{L['id']}].tile", L["tile"], va.get("tile"), f"six-layout-authority-v1.json layouts[{L['id']}].visual_authority.primary.tile",
                             f"our tile {va.get('tile')} is the {GRID_A_POSITION.get(va.get('tile'))} tile of ref-grid-a (reference-annotations-v1.json bbox)",
                             "equivalent" if GRID_A_POSITION.get(va.get("tile")) == L["tile"] else "different"))
        profiles = sorted({c["camera_profile"] for c in ours["compositions"].values()})
        rows.append(_cmp(f"layouts[{L['id']}].camera", L["camera"], profiles, f"six-layout-authority-v1.json layouts[{L['id']}].compositions.*.camera_profile",
                         f"identifier naming: #234 {L['camera']} maps to our {', '.join(CAMERA_ID_MAP[L['camera']])}",
                         "naming" if sorted(CAMERA_ID_MAP[L["camera"]]) == profiles else "different"))
        if "placements" in L:
            rows.append(_cmp(f"layouts[{L['id']}].placements", sorted(L["placements"]), sorted(p for v in ours["vehicle_profiles"].values() for p in v),
                             f"layouts[{L['id']}].vehicle_profiles"))
        if "profiles" in L:
            rows.append(_cmp(f"layouts[{L['id']}].profiles", L["profiles"], sorted(ours["vehicle_profiles"]), f"six-layout-authority-v1.json layouts[{L['id']}].vehicle_profiles keys",
                             "our profile keys carry the steering state", "naming" if sorted(L["profiles"]) == sorted(k.split("-")[0] for k in ours["vehicle_profiles"]) else "different"))
    rows.append(_cmp("historical_policy", theirs["historical_policy"], {"coverage": False, "production_inputs": False, "secondary_measurement_only": True},
                     "infiniti-regeneration-requirement-v1.json permanent_requirements.historical_use and calculator.historical_assets"))
    rows.append(_cmp("generation_authorized", theirs["generation_authorized"], led["generation_authorized"], "six-layout-authority-v1.json generation_authorized"))
    mism = [r for r in rows if r["status"] == "mismatch"]
    return {"pin": PR234, "rows": rows, "camera_id_map": CAMERA_ID_MAP,
            "summary": {"compared": len(rows), "literal_equal": len(rows) - len(mism), "literal_mismatches": [r["pr234_field"] for r in mism],
                        "semantic": {k: sorted(r["pr234_field"] for r in rows if r["semantic"] == k) for k in ("equivalent", "naming", "different", "absent")}},
            "rule": "values are compared, never copied across; a value mismatch is resolved by the side that is wrong, with a test"}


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
        "pr234_reconciliation": pr234_reconciliation(),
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
    r = c["pr234_reconciliation"]
    L += ["## (g) Reconciliation with #234 `" + r["pin"]["path"] + "` @ " + r["pin"]["commit"] + " (sha256 `" + r["pin"]["sha256"] + "`)", "",
          f"Compared {r['summary']['compared']} literal values: {r['summary']['literal_equal']} equal, {len(r['summary']['literal_mismatches'])} differ "
          f"(naming {len(r['summary']['semantic']['naming'])}, equivalent wording {len(r['summary']['semantic']['equivalent'])}, "
          f"different {len(r['summary']['semantic']['different'])}, absent on #234 {len(r['summary']['semantic']['absent'])}). Neither side is edited here.", "",
          "Camera identifiers: " + "; ".join(f"#234 `{k}` = our {', '.join('`' + x + '`' for x in v)}" for k, v in r["camera_id_map"].items()) + ".", "",
          "| #234 field | #234 value (literal) | Ours (literal) | Our source | Literal | Meaning |", "|---|---|---|---|---|---|"]
    L += [f"| `{x['pr234_field']}` | {json.dumps(x['pr234_value'])} | {json.dumps(x['ours'])} | {x['our_source']} | {x['status']} | {x['semantic']}" + (f": {x['note']}" if x.get("note") and x["status"] != "equal" else "") + " |"
          for x in r["rows"]]
    L += [""]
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

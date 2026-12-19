"""Offline Super Admin review projection, never a runtime delivery or permission source."""
import json

import infiniti_marketpass_closeout as C
import infiniti_regeneration_manifest as M
import generation_readiness_report as R

HERE = C.HERE


def _normalized(value):
    return json.loads(json.dumps(value))


def _read(name):
    return json.loads((HERE / "out" / name).read_text())


def project(master, manifest, readiness):
    """Consume independently refreshed review documents, not client input."""
    if (manifest["oem"] != "infiniti" or manifest["generation_authorized"] is not False
            or manifest["paid_dispatch"] is not False or manifest["historical_artwork_eligible"] is not False
            or readiness["generation_authorized"] is not False):
        raise ValueError("unexpected authority state")
    if (master["generation_authorized"] is not False
            or master["production_activation_authorized"] is not False
            or master["private_calibration"]["counts_toward_coverage"] is not False):
        raise ValueError("unexpected master authority state")
    history = manifest["historical_assets"]
    fp = readiness["historical_fingerprint_coverage"]
    if (history["eligible_for_coverage"] is not False or history["production_eligible"] != 0
            or fp["required"] != history["records"]
            or fp["computed"] != history["fingerprint_coverage"]["computed"]):
        raise ValueError("historical coverage source mismatch")
    layouts = []
    for row in master["layouts"]:
        lid = row["layout"]
        src = readiness["layouts"][lid]
        if src["virtual_calibration_counts_toward_generation"] is not False:
            raise ValueError("calibration must not count")
        gate = src["first_background_generation"]
        requirements = gate["requirements"]
        ids = [r["id"] for r in requirements]
        if not ids or len(set(ids)) != len(ids) or any(r["status"] not in ("blocked", "satisfied") for r in requirements):
            raise ValueError("invalid requirement set")
        blocked = [r for r in requirements if r["status"] == "blocked"]
        if gate["blocked_by"] != [r["id"] for r in blocked] or gate["permitted"] is not (not blocked):
            raise ValueError("inconsistent background gate")
        layouts.append({"id": lid, "lighting": row["lighting"],
                        "source_status": row["source_status"],
                        "blocked_requirements": blocked,
                        "production_background_ready": None,
                        "production_output_count": None})
    completed = manifest["completed_coverage"]
    if completed["ledger_verified"] is not True:
        raise ValueError("unverified source ledger")
    return {
        "schema": "mp-infiniti-admin-review-v1",
        "scope": {"oem": "infiniti", "destination": "marketpass", "mode": "offline-review"},
        "sources": {**master["sources"], "manifest_sha256": manifest["manifest_sha256"],
                    "readiness_sha256": readiness["report_sha256"]},
        "layouts": layouts,
        "first_private_candidate": readiness["blocker_separation"]["first_image"],
        "catalog_snapshot_all_destinations": {
            "registered_configuration_count": len(manifest["verified_configurations"]),
            "pending_configuration_count": len(manifest["pending_configurations"]),
            "completed_configuration_count": completed["count"],
            "standing": "all-destination offline manifest; not current rooftop inventory or MarketPASS-only coverage"},
        "marketpass_live_coverage": None,
        "historical_audit": {"records": history["records"], "fingerprinted": fp["computed"],
                             "eligible_for_coverage": False},
        "runtime_authority_connected": False,
        "generation_authorized": False,
        "production_activation_authorized": False,
    }


def build():
    master = C.build()
    manifest = _read("infiniti-regeneration-requirement-v1.json")
    vins, hist = M.load_guards()
    fresh = M.build(*M.load(), provider_only_vins=vins, historical_digests=hist,
                    fresh_ledger=M.rederive_ledger())
    if manifest != _normalized(fresh):
        raise ValueError("stale regeneration manifest")
    readiness = _read("generation-readiness-report-v1.json")
    if readiness != _normalized(R.build()):
        raise ValueError("stale generation readiness report")
    return project(master, manifest, readiness)


if __name__ == "__main__":
    print(json.dumps(build(), indent=2, sort_keys=True))

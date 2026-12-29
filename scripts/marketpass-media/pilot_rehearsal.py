"""Zero-cost synthetic rehearsal of the whole MarketPASS artwork lifecycle.

Fully offline: synthetic evidence, a mock provider that is a local object, nothing outside
a temporary directory, no database, no spend. Every OEM code is a SYN- placeholder and no
manufacturer mapping is asserted. The stages reuse the real modules (oem_configuration_evidence,
generation_batch_plan, photographic.image_qc) and the QC fixture builder; the rehearsal only adds
the glue the real modules do not own: authorization, certification and approval records, a
content-addressed store and the destination gate.

run() returns a JSON transcript with one step per stage, each {step, status, digests, detail}, and
a transcript digest that is identical on every run.
"""
import copy
import hashlib
import json
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(HERE / "photographic"))
import image_qc as Q  # noqa: E402
import test_image_qc as FIX  # noqa: E402  fixture builder only
from generation_batch_plan import canonical_digest, plan, reconcile  # noqa: E402
from oem_configuration_evidence import load_scope, resolve_identity  # noqa: E402
from test_oem_configuration_evidence import TODAY, bundle, catalog, scope_with  # noqa: E402

SCHEMA = "mp-pilot-rehearsal-transcript-v1"
OWNER, REVIEWER, GENERATOR = "synthetic-owner", "synthetic-reviewer", "synthetic-generator"
AUTH_SCHEMA = "mp-rehearsal-owner-authorization-v1"
CERT_SCHEMA = "mp-rehearsal-engineering-certification-v1"
APPROVAL_SCHEMA = "mp-rehearsal-owner-artwork-approval-v1"
PRICE = {"provider": "synthetic", "model": "synthetic-1", "source_sha256": "a" * 64, "cents_per_attempt": {"plate": 6, "vehicle": 9}}
PLATE_AUTH = {"id": "auth-plates", "kind": "plate", "max_total_cents": 2000, "max_per_attempt_cents": 500,
              "max_attempts_per_item": 3, "max_attempts_total": 12, "max_items": 4}
VEHICLE_AUTH = {"id": "auth-vehicles", "kind": "vehicle", "max_total_cents": 4000, "max_per_attempt_cents": 500,
                "max_attempts_per_item": 3, "max_attempts_total": 24, "max_items": 8}
DESTINATIONS = ("inventory", "marketpass", "customer-room")
UNLOCKED = {"inventory"}
TRANSIENT_ITEM, DUPLICATE_ITEM = "veh-2", "veh-5"


class Transient(Exception):
    pass


class Invalid(Exception):
    pass


def sha(data):
    return hashlib.sha256(data).hexdigest()


# What each stage actually exercises. "shipped" stages run the production
# modules; "rehearsal-model" stages run small stand-ins written here, whose real
# authority is the database (PG harness tests 95 and 96 for authorization,
# certification and approval; 80 for destinations; 20 to 22 for the charge
# ledger) or the storage adapter, so this rehearsal does not certify them.
IMPLEMENTATION = {
    "oem-evidence": "shipped: oem_configuration_evidence.resolve_identity",
    "manifest-batch-plan": "shipped: generation_batch_plan.plan",
    "owner-authorization": "rehearsal-model (authority: PG tests 95, 96)",
    "mock-generation": "rehearsal-model (mock provider and ledger; authority: PG tests 20 to 22, provider adapter tests)",
    "settlement": "shipped: generation_batch_plan.reconcile",
    "quality-inspection": "shipped: photographic.image_qc.run_qc on synthetic fixtures",
    "independent-review": "rehearsal-model (authority: PG test 96)",
    "storage": "rehearsal-model (content-addressed temp store; authority: storage adapter tests)",
    "destination-eligibility": "rehearsal-model (authority: PG test 80)",
}


def step(name, status, digests, detail):
    return {"step": name, "status": status, "implementation": IMPLEMENTATION[name], "digests": digests, "detail": detail}


def validate_authorization(rec, batch):
    keys = {"schema", "plan_sha256", "owner_id", "reviewer_id", "decision"}
    if not isinstance(rec, dict) or set(rec) != keys or rec["schema"] != AUTH_SCHEMA:
        raise Invalid("authorization shape")
    if rec["plan_sha256"] != batch["plan_sha256"]:
        raise Invalid("authorization is for another plan")
    if rec["owner_id"] != OWNER or rec["reviewer_id"] == rec["owner_id"]:
        raise Invalid("owner and reviewer must be different people and the owner must own the plan")
    if rec["decision"] != "authorize":
        raise Invalid("decision")
    return rec


def validate_certification(rec, qc_report_sha256):
    keys = {"schema", "reviewer_id", "owner_id", "generator_id", "qc_report_sha256", "decision"}
    if not isinstance(rec, dict) or set(rec) != keys or rec["schema"] != CERT_SCHEMA:
        raise Invalid("certification shape")
    if rec["reviewer_id"] in (rec["owner_id"], rec["generator_id"], OWNER, GENERATOR):
        raise Invalid("certifier must be neither the owner nor the generator")
    if rec["owner_id"] != OWNER or rec["generator_id"] != GENERATOR:
        raise Invalid("certification names the wrong owner or generator")
    if rec["qc_report_sha256"] != qc_report_sha256 or rec["decision"] != "certified":
        raise Invalid("certification is not bound to this QC report")
    return rec


def validate_owner_approval(rec, certification_sha256, asset_digests):
    keys = {"schema", "owner_id", "certification_sha256", "approved_composite_sha256", "decision"}
    if not isinstance(rec, dict) or set(rec) != keys or rec["schema"] != APPROVAL_SCHEMA:
        raise Invalid("approval shape")
    if rec["owner_id"] != OWNER:
        raise Invalid("only the owner approves artwork")
    if rec["certification_sha256"] != certification_sha256:
        raise Invalid("approval is not bound to the certification")
    if sorted(rec["approved_composite_sha256"]) != sorted(asset_digests) or rec["decision"] != "approved":
        raise Invalid("approval does not match the certified set")
    return rec


def rejects(fn, *args):
    try:
        fn(*args)
    except Invalid as e:
        return str(e)
    raise AssertionError("record was accepted")


class MockProvider:
    """A local object standing in for the provider; it has no network."""

    def __init__(self, transient_keys):
        self.pending_failures = set(transient_keys)
        self.calls = []

    def dispatch(self, key):
        self.calls.append(key)
        if key in self.pending_failures:
            self.pending_failures.discard(key)
            raise Transient(key)
        return {"dispatch_key": key, "job": sha(key.encode())}


class Ledger:
    def __init__(self):
        self.rows = {}
        self.duplicates_ignored = 0

    def settle(self, key, cents, via):
        if key in self.rows:
            self.duplicates_ignored += 1
            return False
        self.rows[key] = {"dispatch_key": key, "cents": cents, "settled_via": via}
        return True


class Store:
    def __init__(self, root):
        self.root = Path(root)

    def path(self, digest):
        return self.root / digest[:2] / digest

    def put(self, data):
        digest = sha(data)
        p = self.path(digest)
        p.parent.mkdir(parents=True, exist_ok=True)
        if not p.exists():
            p.write_bytes(data)
        return digest

    def verify(self, digest):
        p = self.path(digest)
        return p.is_file() and sha(p.read_bytes()) == digest


def _pinned_historical():
    sys.path.insert(0, str(Path(__file__).resolve().parent / "photographic"))
    from historical_set import load_full_historical
    return load_full_historical()


def destination_decision(asset, destination):
    # The origin label is not trusted alone: a digest in the pinned 716-record historical set is refused whatever it claims.
    if asset["origin"] != "new" or str(asset.get("composite_sha256", "")).strip().lower() in _pinned_historical():
        return {"eligible": False, "reason": "historical-not-new-asset"}
    if asset["state"] != "approved":
        return {"eligible": False, "reason": asset["state"]}
    if destination not in DESTINATIONS:
        return {"eligible": False, "reason": "destination-unknown"}
    if destination not in UNLOCKED:
        return {"eligible": False, "reason": "destination-locked"}
    return {"eligible": True, "reason": "approved"}


def stage_oem():
    cat = catalog()
    b = bundle()
    pinned = resolve_identity(b, TODAY, [cat], scope_with(cat))
    unpinned = resolve_identity(b, TODAY, [cat], load_scope())
    if not pinned["verified"] or unpinned["verified"] or unpinned["reason"] != "model-catalog-missing":
        raise AssertionError("OEM evidence rehearsal")
    return step("oem-evidence", "ok", {"bundle_sha256": canonical_digest(b), "catalog_sha256": canonical_digest(cat),
                                       "identity_sha256": canonical_digest(pinned["identity"])},
                {"pinned": {"verified": True, "reason": pinned["reason"]}, "unpinned": {"verified": False, "reason": unpinned["reason"]},
                 "codes": "SYN- placeholders only; no real manufacturer code is asserted"}), pinned


def stage_plan(identity_sha):
    items = [{"kind": "plate", "id": "plate-%d" % i, "spec_sha256": canonical_digest(["plate-spec", i]), "status": "ready"} for i in range(4)]
    items += [{"kind": "vehicle", "id": "veh-%d" % i, "spec_sha256": canonical_digest(["vehicle-spec", identity_sha, i]), "status": "ready"} for i in range(8)]
    batch = plan(items, [PLATE_AUTH, VEHICLE_AUTH], PRICE)
    if len(batch["items"]) != 12 or batch["excluded"] or batch["dispatch_authorized"] is not False:
        raise AssertionError("batch plan")
    return step("manifest-batch-plan", "ok", {"manifest_sha256": canonical_digest(items), "plan_sha256": batch["plan_sha256"]},
                {"plates": 4, "vehicles": 8, "attempts": {k: v["attempts"] for k, v in sorted(batch["totals"].items())},
                 "worst_case_cents": batch["worst_case_cents"], "dispatch_authorized": batch["dispatch_authorized"]}), batch


def stage_authorization(batch):
    rec = {"schema": AUTH_SCHEMA, "plan_sha256": batch["plan_sha256"], "owner_id": OWNER, "reviewer_id": REVIEWER, "decision": "authorize"}
    validate_authorization(rec, batch)
    negatives = {
        "self-review": rejects(validate_authorization, dict(rec, reviewer_id=OWNER), batch),
        "other-plan": rejects(validate_authorization, dict(rec, plan_sha256="0" * 64), batch),
    }
    if batch["dispatch_authorized"] is not False:
        raise AssertionError("plan must stay unauthorized")
    return step("owner-authorization", "ok", {"authorization_sha256": canonical_digest(rec), "plan_sha256": rec["plan_sha256"]},
                {"references_only_plan_digest": sorted(rec) == sorted(["schema", "plan_sha256", "owner_id", "reviewer_id", "decision"]),
                 "plan_dispatch_authorized": batch["dispatch_authorized"], "rejected": negatives}), rec


def stage_generation(batch, tmp):
    fx = FIX.Fixture(Path(tmp) / "gen")
    (Path(tmp) / "gen").mkdir()
    provider = MockProvider({next(it for it in batch["items"] if it["id"] == TRANSIENT_ITEM)["dispatch_keys"][0]})
    ledger, dispatch_log, retries, responses = Ledger(), [], [], {}
    plates = {}
    for it in batch["items"]:
        for n, key in enumerate(it["dispatch_keys"], 1):
            dispatch_log.append({"item": it["id"], "attempt": n, "dispatch_key": key})
            try:
                resp = provider.dispatch(key)
            except Transient:
                ledger.settle(key, 0, "release")
                retries.append({"item": it["id"], "failed_attempt": n, "retried_as": n + 1})
                continue
            responses[it["id"]] = resp
            ledger.settle(key, it["cents_per_attempt"], "completion")
            if it["id"] == DUPLICATE_ITEM:
                ledger.settle(key, it["cents_per_attempt"], "completion")
            break
        else:
            raise AssertionError("attempt budget exhausted for " + it["id"])
    for k in range(4):
        img = fx.plate.copy()
        img.putpixel((0, 0), (170 + k, 200, 235))
        plates[k] = img
    cases = {}
    for i in range(8):
        cases["veh-%d" % i] = fx.make(paint=(30, 80, 160 + i), plate=plates[i % 4])
    defect = fx.make(paint=(160, 40, 30))
    if len(responses) != 12 or len(retries) != 1 or ledger.duplicates_ignored != 1:
        raise AssertionError("generation")
    settlements = sorted(ledger.rows.values(), key=lambda r: r["dispatch_key"])
    return step("mock-generation", "ok", {"dispatch_log_sha256": canonical_digest(dispatch_log), "settlements_sha256": canonical_digest(settlements)},
                {"dispatches": len(dispatch_log), "completed_items": len(responses), "transient_failures_retried": retries,
                 "duplicate_responses_ignored": ledger.duplicates_ignored, "charged_cents": sum(r["cents"] for r in settlements),
                 "unique_charge_keys": len(ledger.rows), "mock_provider_only": True}), cases, defect, settlements, plates


def stage_settlement(batch, settlements):
    clean = reconcile(batch, settlements)
    if clean["status"] != "reconciled":
        raise AssertionError("reconcile")
    dup = reconcile(batch, settlements + [dict(next(s for s in settlements if s["cents"] > 0))])
    if dup["status"] != "findings" or not any(f["finding"] == "settled-twice" for f in dup["findings"]):
        raise AssertionError("duplicate charge was not found")
    return step("settlement", "ok", {"reconciliation_sha256": canonical_digest(clean), "injected_duplicate_sha256": canonical_digest(dup)},
                {"status": clean["status"], "actual_cents": clean["actual_cents"], "expected_cents": clean["expected_cents"],
                 "injected_duplicate": {"status": dup["status"], "findings": sorted({f["finding"] for f in dup["findings"]})}})


def stage_qc(cases, defect):
    reports = {k: Q.run_qc(c) for k, c in sorted(cases.items())}
    bad = Q.run_qc(defect)
    passed = sorted(k for k, r in reports.items() if r["overall"] == "pass")
    if len(passed) != 8 or bad["overall"] != "fail":
        raise AssertionError("quality inspection")
    digests = {k: canonical_digest(r) for k, r in sorted(reports.items())}
    qc_sha = canonical_digest({"passed": digests, "defective_control": canonical_digest(bad)})
    return step("quality-inspection", "ok", {"qc_report_sha256": qc_sha, "defective_report_sha256": canonical_digest(bad)},
                {"passed": passed, "failed_excluded": [{"id": "veh-defect-control", "failing_checks": bad["failing_checks"]}],
                 "tolerance_profile": Q._tol_report()}), qc_sha, reports, bad


def stage_review(qc_sha, passed):
    cert = {"schema": CERT_SCHEMA, "reviewer_id": REVIEWER, "owner_id": OWNER, "generator_id": GENERATOR, "qc_report_sha256": qc_sha, "decision": "certified"}
    validate_certification(cert, qc_sha)
    cert_sha = canonical_digest(cert)
    approval = {"schema": APPROVAL_SCHEMA, "owner_id": OWNER, "certification_sha256": cert_sha,
                "approved_composite_sha256": sorted(passed), "decision": "approved"}
    validate_owner_approval(approval, cert_sha, passed)
    rejected = {
        "owner-certifies": rejects(validate_certification, dict(cert, reviewer_id=OWNER), qc_sha),
        "generator-certifies": rejects(validate_certification, dict(cert, reviewer_id=GENERATOR), qc_sha),
        "owner-approval-as-certification": rejects(validate_certification, approval, qc_sha),
        "reviewer-approves-artwork": rejects(validate_owner_approval, dict(approval, owner_id=REVIEWER), cert_sha, passed),
        "certification-as-approval": rejects(validate_owner_approval, cert, cert_sha, passed),
    }
    return step("independent-review", "ok", {"certification_sha256": cert_sha, "approval_sha256": canonical_digest(approval)},
                {"certified_by": REVIEWER, "approved_by": OWNER, "rejected": rejected}), cert, approval


def stage_storage(tmp, cases, defect, plates, reports, bad):
    store = Store(Path(tmp) / "objects")
    lineage, approved = {}, {}
    for vid, case in sorted(cases.items()):
        stored = {role: store.put(Path(p).read_bytes()) for role, p in sorted(case["files"].items())}
        if stored != case["asset_digests"]:
            raise AssertionError("stored digests differ from the QC digests")
        lineage[stored["composite"]] = {"plate": stored["plate"], "vehicle_layer": stored["vehicle_layer"],
                                        "shadow_layer": stored["shadow_layer"], "source": stored["source"], "item": vid}
        if case["lineage"] != {"plate_sha256": stored["plate"], "vehicle_layer_sha256": stored["vehicle_layer"], "source_sha256": stored["source"]}:
            raise AssertionError("lineage")
        approved[vid] = stored["composite"]
    defect_composite = store.put(Path(defect["files"]["composite"]).read_bytes())
    objects = sorted({d for l in lineage.values() for k, d in l.items() if k != "item"} | set(lineage) | {defect_composite})
    if not all(store.verify(d) for d in objects):
        raise AssertionError("stored object failed re-read verification")
    for comp, l in lineage.items():
        if not all(store.verify(l[r]) for r in ("plate", "vehicle_layer", "shadow_layer", "source")):
            raise AssertionError("lineage object missing")
    return step("storage", "ok", {"objects_sha256": canonical_digest(objects), "lineage_sha256": canonical_digest(lineage)},
                {"objects": len(objects), "all_digests_reverified": True, "lineage_composites": len(lineage),
                 "content_addressed": True}), approved, defect_composite


def stage_destinations(approved, defect_composite):
    assets = [{"id": vid, "composite_sha256": d, "origin": "new", "state": "approved"} for vid, d in sorted(approved.items())]
    assets.append({"id": "veh-defect-control", "composite_sha256": defect_composite, "origin": "new", "state": "qc-failed"})
    assets.append({"id": "historical-1", "composite_sha256": sha(b"synthetic historical artwork"), "origin": "historical", "state": "approved"})
    table = {}
    for dest in DESTINATIONS:
        rows = [dict(destination_decision(a, dest), id=a["id"]) for a in assets]
        table[dest] = {"eligible": sorted(r["id"] for r in rows if r["eligible"]),
                       "blocked": {r["id"]: r["reason"] for r in rows if not r["eligible"]}}
    if len(table["inventory"]["eligible"]) != 8 or table["marketpass"]["eligible"] or table["customer-room"]["eligible"]:
        raise AssertionError("destination gate")
    return step("destination-eligibility", "ok", {"assets_sha256": canonical_digest(assets), "decision_sha256": canonical_digest(table)},
                {"inventory_eligible": len(table["inventory"]["eligible"]),
                 "marketpass_eligible": 0, "customer_room_eligible": 0,
                 "marketpass_reasons": sorted(set(table["marketpass"]["blocked"].values())),
                 "historical": table["inventory"]["blocked"]["historical-1"],
                 "defective": table["inventory"]["blocked"]["veh-defect-control"]}), table


def run():
    steps = []
    with tempfile.TemporaryDirectory(prefix="mp-rehearsal-") as tmp:
        s, ident = stage_oem()
        steps.append(s)
        s, batch = stage_plan(canonical_digest(ident["identity"]))
        steps.append(s)
        s, auth = stage_authorization(batch)
        steps.append(s)
        s, cases, defect, settlements, plates = stage_generation(batch, tmp)
        steps.append(s)
        steps.append(stage_settlement(batch, settlements))
        s, qc_sha, reports, bad = stage_qc(cases, defect)
        steps.append(s)
        approved_ids = {vid: c["asset_digests"]["composite"] for vid, c in cases.items()}
        s, cert, approval = stage_review(qc_sha, list(approved_ids.values()))
        steps.append(s)
        s, approved, defect_composite = stage_storage(tmp, cases, defect, plates, reports, bad)
        steps.append(s)
        s, table = stage_destinations(approved, defect_composite)
        steps.append(s)
    summary = {"vehicles_generated": len(cases), "vehicles_passed_qc": sum(1 for r in reports.values() if r["overall"] == "pass"),
               "defective_excluded": int(bad["overall"] != "pass"), "approved": len(approved),
               "inventory_eligible": len(table["inventory"]["eligible"]),
               "marketpass_eligible": len(table.get("marketpass", {}).get("eligible", [])),
               "customer_room_eligible": len(table.get("customer-room", {}).get("eligible", [])),
               "dispatch_authorized": batch["dispatch_authorized"], "real_spend_cents": 0,
               "plan_admission": "every item marked ready for the rehearsal; the real pilot manifest admits none",
               "shipped_stages": sorted(k for k, v in IMPLEMENTATION.items() if v.startswith("shipped")),
               "rehearsal_model_stages": sorted(k for k, v in IMPLEMENTATION.items() if v.startswith("rehearsal-model"))}
    body = {"schema": SCHEMA, "steps": steps, "summary": summary}
    return {**body, "transcript_sha256": canonical_digest(body)}


if __name__ == "__main__":
    print(json.dumps(run(), indent=1, sort_keys=True))

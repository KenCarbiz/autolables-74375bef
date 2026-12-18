"""Complete INFINITI regeneration requirement, from scratch; fail closed.

Totals what rebuilding the whole INFINITI catalog requires, joining what exists:
  - background-generation-manifest.mjs --full (native cells and held expansions);
  - per-VIN OEM document intakes (evidence/*.intake.json); a configuration
    counts only when its intake says configuration_registered is true;
  - the six-layout authority ledger (photographic/out/six-layout-authority-v1.json);
  - the pilot provider price estimate (estimate, unconfirmed).

Vehicle configurations are never expanded from catalog lists or provider
decodes. Hosted provider-decoded VINs appear only as a labelled demand ceiling.
Historical artwork never counts as coverage. Nothing is authorized, dispatched,
written to storage or spent; the $60 pilot ceiling does not cover this.

Completed coverage is computed, not asserted. A claimed output counts only when
its VIN has a registered configuration backed by an OEM document, no open hold and
a pinned model catalog; its layout is deliverable in a ledger that re-verifies; the
output is generated (never historical, never a provider decode) and carries an
independent approval. Every refused claim is listed with its reasons.
"""
import argparse
import hashlib
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

from oem_configuration_evidence import canonical_digest

sys.path.insert(0, str(Path(__file__).resolve().parent / "photographic"))
import identity as ID  # noqa: E402
import image_fingerprint as FP  # noqa: E402
import lineage as LG  # noqa: E402
import readiness_states as RS  # noqa: E402

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-infiniti-regeneration-requirement-v1"
FAMILY_OF = {"MP-G01": "marketpass-angled-dusk", "MP-G02": "marketpass-angled-daylight", "RI-G01": "inventory-straight-on-daylight",
             "RI-G02": "inventory-angled-daylight", "CR-G01": "customer-room-premium-dusk", "CR-G02": "customer-room-premium-daylight"}
MODELS = ["QX60", "QX65", "QX80"]
PILOT_CEILING_CENTS = 6000
MAX_ATTEMPTS = 3
# Vehicle masters per configuration: one per distinct camera and steering.
# MarketPASS dusk and daylight share the owner's standardized camera; the
# Inventory signature and sport profiles share a camera but differ in steering.
VEHICLE_MASTERS = [
    {"id": "marketpass-signature-straight", "destination": "marketpass", "camera": "mp-locked-straight", "steering": "straight",
     "compositions": ["MP-01", "MP-02", "MP-03", "MP-04"]},
    {"id": "inventory-signature-straight", "destination": "inventory", "camera": "ri-signature-straight", "steering": "straight",
     "compositions": ["RI-01", "RI-03"]},
    {"id": "inventory-sport-turned", "destination": "inventory", "camera": "ri-sport-turned", "steering": "turned",
     "compositions": ["RI-02", "RI-04"]},
    {"id": "customer-room-cr-g01-dusk", "destination": "customer-room", "camera": "cr-g01-dusk", "steering": "straight",
     "compositions": ["CR-01"], "held": "customer-room-camera-profile-not-in-sql"},
    {"id": "customer-room-cr-g02-daylight", "destination": "customer-room", "camera": "cr-g02-daylight", "steering": "straight",
     "compositions": ["CR-02"], "held": "customer-room-camera-profile-not-in-sql"},
]
# Retry assumptions for the attempt bounds. There is no seed, no idempotency key and no lookup of a request by our key
# (openai-image-provider.mjs CAPABILITIES), so every retry is a new billed request and an uncertain attempt is never
# retried blind. A refused or moderated answer counts against the item's attempts. Expected attempts are not modelled.
RETRY_ASSUMPTIONS = {"min_attempts_per_item": 1, "max_attempts_per_item": MAX_ATTEMPTS,
                     "rules": ["every attempt is a new billed provider request (no seed, idempotency key or lookup)",
                               "a refused, moderated or failed-QC answer counts against the item's attempts",
                               "an uncertain attempt waits for the daily cost reconciliation and is never retried blind",
                               "the canary (first attempt of a batch) must bill at most half its planning price or the batch stops",
                               "an item that uses all its attempts is not generated again without a new owner authorization"]}
PRICE_EVIDENCE = HERE / "provider-price-evidence-v1.json"
CANDIDATES = HERE / "oem-model-code-candidates-v1.json"
CATALOG_INTAKE = HERE / "infiniti-2027-catalog-intake-v1.json"


def _norm(x):
    return " ".join(str(x or "").casefold().split())


SHA64 = re.compile(r"[0-9a-f]{64}")


def verify_ledger(ledger, fresh=None):
    """Check the ledger against itself and against a fresh derivation from the specifications and evidence.

    Internal consistency alone is not trusted: a ledger whose requirements are all edited to met, with the flags and
    digest recomputed, is consistent. It is accepted only when it equals `fresh`; without `fresh` it is never accepted."""
    why = []
    if fresh is None:
        why.append("ledger-not-rederived")
    elif json.loads(json.dumps(ledger, sort_keys=True)) != json.loads(json.dumps(fresh, sort_keys=True)):
        differing = sorted(L.get("id") for L in ledger.get("layouts", []) if L not in fresh.get("layouts", []))
        why.append("ledger-differs-from-fresh-derivation:" + ",".join(map(str, differing)))
    body = {k: v for k, v in ledger.items() if k != "ledger_sha256"}
    if canonical_digest(body) != ledger.get("ledger_sha256"):
        why.append("ledger-digest-mismatch")
    deliverable = set()
    for L in ledger.get("layouts", []):
        rd = L.get("readiness")
        if not isinstance(rd, dict) or set(rd) != set(RS.STATES):
            if L.get("status") == "certified":
                why.append(f"{L.get('id')}:certified-without-readiness-states")
            continue
        prev, ok = True, True
        for s in RS.STATES:
            st = rd[s]
            own = bool(st.get("requirements")) and all(r.get("met") is True for r in st["requirements"])
            achieved = own and prev
            if st.get("achieved") is not achieved:
                why.append(f"{L.get('id')}:{s}:achieved-flag-disagrees-with-requirements")
            prev = achieved
            ok = ok and achieved
        if L.get("status") == "certified" and not ok:
            why.append(f"{L.get('id')}:certified-but-a-state-is-unmet")
        if ok and L.get("status") == "certified":
            deliverable.add(L["id"])
    return (not why), why, ({} if why else deliverable)


CALIBRATION_ONLY = frozenset({"calibration-only", "virtual-calibration", "private-calibration-candidate"})


def historical_fingerprint_coverage(historical_fingerprints, hist):
    """(fingerprints to compare against, number of pinned historical digests that have a complete fingerprint).

    Only a mapping keyed by historical digest can show coverage; a bare list compares but covers nothing."""
    keys = ("canonical_pixel_sha256", "dhash64")
    ok = lambda f: isinstance(f, dict) and all(isinstance(f.get(k), str) and f[k] for k in keys)
    if isinstance(historical_fingerprints, dict):
        fps = {_norm(k): f for k, f in historical_fingerprints.items() if ok(f)}
        return list(fps.values()), len(set(fps) & hist)
    return [f for f in (historical_fingerprints or ()) if ok(f)], 0


def pinned_reference_digests(historical):
    """Owner-supplied references that may root a lineage: registry digests that are not historical artwork."""
    reg = json.loads((HERE / "photographic" / "approved-visual-references-v1.json").read_text())
    return {r["sha256"].lower() for r in reg["references"]} - {_norm(h) for h in historical} - {i["sha256"].lower() for i in reg["original_photographic_references"]["items"]}


def count_completed(outputs, verified, catalog_pinned, deliverable_layouts, layout_ids, historical_digests, provider_only_vins,
                    accounts=frozenset(), lineage_graph=None, historical_fingerprints=(), stored=None, historical_required=0,
                    historical_fingerprints_required=0, registry_digests=None):
    """Accept or refuse each claimed output; a configuration is complete only with an accepted output on every layout.

    Digests must be raw lowercase 64-hex and are compared to historical digests after normalisation. A digest may back
    one (vin, layout) only. The generator, the independent reviewer and the owner approval must be three different
    registered account ids (display names are ignored). Every output carries file, canonical pixel and perceptual
    fingerprints; one that duplicates another claim, at any layout or VIN, or any historical fingerprint, is refused.
    Lineage must be recorded and must not reach historical artwork at any depth.

    stored maps an output digest to its server record (fingerprint, kind, origin). Fingerprints, kind and origin are read from
    that record, never from the claim; a claim that disagrees with its record, or has none, is refused.

    historical_fingerprints maps each pinned historical digest to its fingerprint computed from the stored bytes. Coverage is
    complete only when every one of historical_fingerprints_required digests has one; otherwise nothing counts (fail closed),
    because a re-encoded historical picture could not be recognised. A calibration-only output never counts."""
    hist = {_norm(h) for h in historical_digests}
    outputs = list(outputs or [])
    uses = Counter(o.get("sha256") for o in outputs if isinstance(o.get("sha256"), str))
    stored = stored if isinstance(stored, dict) else None
    rec_of = lambda o: (stored or {}).get(o.get("sha256")) if isinstance(o.get("sha256"), str) else None
    fps = [(rec_of(o) or {}).get("fingerprint") for o in outputs]
    hist_fps, covered = historical_fingerprint_coverage(historical_fingerprints, hist)
    # The supplied set must contain the whole pinned set (count and set digest verified by load_full_historical), not just match its size.
    try:
        pinned_ok = historical_required <= 0 or load_full_historical() <= hist
    except ValueError:
        pinned_ok = False
    accepted, refused, seen = {}, [], set()
    for o in outputs:
        why = []
        if len(hist) < historical_required or not pinned_ok:
            why.append("historical-digest-set-incomplete")
        if covered < historical_fingerprints_required:
            why.append("historical-fingerprint-coverage-incomplete")
        vin, layout = o.get("vin"), o.get("layout")
        raw = o.get("sha256")
        if vin not in verified:
            why.append("configuration-not-verified")
        if vin in provider_only_vins:
            why.append("provider-decoded-vin-is-not-oem-evidence")
        if vin in verified and not catalog_pinned.get(vin):
            why.append("model-catalog-not-pinned")
        if not isinstance(raw, str) or not SHA64.fullmatch(raw):
            why.append("output-sha256-missing-or-not-lowercase-64-hex")
        elif uses[raw] > 1:
            why.append("output-sha256-reused-across-claims")
        rec = rec_of(o)
        if rec is None:
            why.append("no-server-record-for-output")
            rec = {}
        elif any(k in o and o[k] != rec.get(k) for k in ("fingerprint", "kind", "origin")):
            why.append("claim-disagrees-with-server-record")
        if rec.get("kind") != "generated" or rec.get("origin") == "historical" or _norm(raw) in hist:
            why.append("historical-or-non-generated-asset")
        # The server record must say calibration_only false explicitly; a record without the flag is not trusted as production.
        flagged = rec.get("calibration_only") is not False or o.get("calibration_only") is True
        if flagged or CALIBRATION_ONLY & {rec.get("purpose"), rec.get("origin"), o.get("purpose"), o.get("origin")}:
            why.append("calibration-only-output-never-counts")
        if layout not in deliverable_layouts:
            why.append("layout-not-deliverable")
        rv = o.get("review") or {}
        if rv.get("status") != "independently_approved":
            why.append("output-not-independently-approved")
        else:
            ids = [o.get("generated_by_id"), rv.get("reviewer_id"), o.get("owner_approval_id")]
            if not all(ID.is_account_id(i) and i in accounts for i in ids):
                why.append("generator-reviewer-owner-account-ids-missing-or-unregistered")
            elif len(set(ids)) != 3:
                why.append("generator-reviewer-owner-not-three-distinct-accounts")
        fp = rec.get("fingerprint") or {}
        if not all(isinstance(fp.get(k), str) for k in ("file_sha256", "canonical_pixel_sha256", "dhash64")) or fp.get("file_sha256") != raw:
            why.append("output-fingerprint-missing-or-inconsistent")
        else:
            for other, ofp in zip(outputs, fps):
                if other is not o and isinstance(ofp, dict) and ofp.get("dhash64") and FP.same_image(fp, ofp):
                    why.append("output-duplicates-another-claim")
                    break
            if any(FP.same_image(fp, h) for h in hist_fps):
                why.append("output-duplicates-historical-artwork")
        if lineage_graph is None:
            why.append("lineage-not-supplied")
        elif isinstance(raw, str):
            receipts = {r["provider_receipt_sha256"]: dg for dg, r in (stored or {}).items() if isinstance(r, dict) and r.get("provider_receipt_sha256")}
            lr = LG.refusal(raw, lineage_graph, hist, registry=registry_digests, receipts=receipts)
            if lr:
                why.append(lr.split(":")[0])
        if (vin, layout) in seen:
            why.append("duplicate-claim")
        seen.add((vin, layout))
        if why:
            refused.append({"vin": vin, "layout": layout, "reasons": sorted(set(why))})
        else:
            accepted.setdefault(vin, set()).add(layout)
    complete = sorted(v for v, ls in accepted.items() if ls >= set(layout_ids))
    return complete, {v: sorted(ls) for v, ls in sorted(accepted.items())}, refused


def build(background, intakes, ledger, price, demand, model_scope, outputs=None, provider_only_vins=None, historical_digests=None, fresh_ledger=None,
          accounts=None, lineage_graph=None, historical_fingerprints=None, stored=None, historical_fingerprints_required=None, registry_digests=None):
    base = [c for c in background["base"] if c["oem"] == "infiniti"]
    exp = [c for c in background["expansions"] if c["oem"] == "infiniti"]
    families = sorted({c["family"] for c in base})
    held_dest = {"customer-room"}
    cells_by_dest = Counter(c["destination"] for c in base)
    profiles_by_dest = {d: sorted({c["deviceProfile"] for c in base if c["destination"] == d}) for d in cells_by_dest}

    def exp_kind(c):
        i = c["id"].split("#", 1)[1] if "#" in c["id"] else ""
        return i.split(":", 1)[0] or "other"

    expansions = Counter(f"{c['destination']}/{exp_kind(c)}" for c in exp)

    backgrounds = [{"family": f, "destination": next(c["destination"] for c in base if c["family"] == f),
                    "native_cells": sum(1 for c in base if c["family"] == f),
                    "held": sorted(set(background["holds"]) | ({"customer-room-design-pending"} if f.startswith("customer-room") else set()))}
                   for f in families]

    configs, pending = [], []
    for i in intakes:
        t = i.get("transcription") or {}
        st = i.get("status") or {}
        vin = t.get("vin")
        model = (t.get("title") or "").split()[2] if t.get("title") else None
        doc = i.get("document") or {}
        entry = {"vin": vin, "model": model, "document_sha256": doc.get("sha256"), "title": t.get("title")}
        oem_doc = str(doc.get("classification", "")).startswith("oem-") and bool(doc.get("sha256"))
        pinned = any(m["oem"] == "infiniti" and m["model"] == model and m.get("catalog_sha256") for m in model_scope)
        holds = list(st.get("holds") or [])
        if not oem_doc:
            holds.append("provider-decode-is-not-oem-evidence")
        verified_ok = st.get("configuration_registered") is True and not holds
        entry["readiness"] = RS.chain({
            "planned": [RS.req("C1-oem-document-recorded", oem_doc)],
            "generation_eligible": [RS.req("C2-registered-without-open-holds", verified_ok), RS.req("C3-model-catalog-pinned", pinned)],
            "independently_approved": [RS.req("C4-independent-review-of-transcription", verified_ok and not any("independent-review" in h for h in holds))],
            "deliverable": [RS.req("C5-approved-outputs-on-every-layout", False, "completed coverage is computed from approved outputs")]})
        entry["catalog_pinned"] = pinned
        if verified_ok:
            configs.append(entry)
        else:
            pending.append({**entry, "holds": holds or ["not-registered"]})

    per_config = {
        "vehicle_masters": [m["id"] for m in VEHICLE_MASTERS if "held" not in m],
        "transparent_layers": [m["id"] + ":alpha" for m in VEHICLE_MASTERS if "held" not in m],
        "compositions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d and "held" not in m)
                         for d in ("marketpass", "inventory")},
        "native_renditions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d and "held" not in m)
                              * len(profiles_by_dest.get(d, [])) for d in ("marketpass", "inventory")},
        "held_customer_room": {"vehicle_masters": sum(1 for m in VEHICLE_MASTERS if m["destination"] == "customer-room"),
                               "transparent_layers": sum(1 for m in VEHICLE_MASTERS if m["destination"] == "customer-room"),
                               "compositions": sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == "customer-room"),
                               "native_renditions": sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == "customer-room")
                               * len(profiles_by_dest.get("customer-room", []))},
    }
    plate_c, veh_c = price["cents_per_attempt"]["plate"], price["cents_per_attempt"]["vehicle"]
    servable_bg = [b for b in backgrounds if b["destination"] not in held_dest]

    def cost(n_configs):
        vm = n_configs * len(per_config["vehicle_masters"])
        return {"background_masters": len(servable_bg), "vehicle_masters": vm,
                "attempts": {"min": len(servable_bg) + vm, "max": MAX_ATTEMPTS * (len(servable_bg) + vm)},
                "cents": {"min": len(servable_bg) * plate_c + vm * veh_c,
                          "max": MAX_ATTEMPTS * (len(servable_bg) * plate_c + vm * veh_c)}}

    verified = cost(len(configs))
    ceiling = None
    if demand:
        vins = demand.get("provider_decoded_vins") or 0
        ceiling = {"basis": "hosted provider-decoded QX60 VINs (not OEM evidence; upper bound only, never configurations)",
                   "vins": vins, "if_each_vin_were_a_distinct_verified_configuration": cost(vins)}
        ceiling["exceeds_pilot_ceiling"] = ceiling["if_each_vin_were_a_distinct_verified_configuration"]["cents"]["min"] > PILOT_CEILING_CENTS

    ledger_ok, ledger_why, deliverable = verify_ledger(ledger, fresh_ledger)
    layouts = {L["id"]: ("certified" if L["id"] in deliverable else "held") for L in ledger["layouts"]}
    verified_vins = {c["vin"] for c in configs}
    pinned_records = json.loads((HERE / "artwork-repository-pin.json").read_text())["expected_records"]
    if historical_fingerprints is None:
        historical_fingerprints = load_historical_fingerprints()
    fp_required = pinned_records if historical_fingerprints_required is None else historical_fingerprints_required
    complete, accepted_by_vin, refused_claims = count_completed(
        outputs, verified_vins, {c["vin"]: c["catalog_pinned"] for c in configs}, deliverable, [L["id"] for L in ledger["layouts"]],
        set(historical_digests or ()), set(provider_only_vins or ()) - verified_vins,
        frozenset(ID.load_accounts() if accounts is None else accounts), lineage_graph, historical_fingerprints, stored,
        pinned_records, fp_required, registry_digests if registry_digests is not None else pinned_reference_digests(set(historical_digests or ())))
    fp_covered = historical_fingerprint_coverage(historical_fingerprints, {_norm(h) for h in (historical_digests or ())})[1]
    missing = []
    for m in model_scope:
        if m["oem"] == "infiniti" and m["catalog_sha256"] is None:
            missing.append({"kind": "oem-order-guide-or-dealer-data-feed", "model": f"{m['model_year']} {m['model']}",
                            "production_revision": m.get("production_revision")})
    for p in pending:
        missing.append({"kind": "per-vin-registration", "vin": p["vin"], "holds": p["holds"]})
    if not configs:
        missing.append({"kind": "window-sticker-or-build-record", "detail": "no INFINITI VIN has a registered configuration"})
    for lid, st in layouts.items():
        if st != "certified":
            missing.append({"kind": "photographic-certification", "layout": lid})
    for c in configs + pending:
        if not c["catalog_pinned"]:
            missing.append({"kind": "model-catalog-for-configuration", "vin": c["vin"], "model": c["model"]})
    if any(f["kind"] in ("not-infiniti-geometry", "inventory-geometry-not-from-reviewed-framework") for f in ledger["findings"]):
        missing.append({"kind": "infiniti-inventory-geometry", "detail": "Inventory specifications are measured for the Hyundai pilot; INFINITI uses the classic native family"})
    for L in ledger["layouts"]:
        v = L.get("visual_authority") or {}
        if not v.get("bound"):
            missing.append({"kind": "infiniti-visual-reference", "layout": L["id"], "detail": v.get("blocker")})
    illus = sorted({f["layout"] for f in ledger["findings"] if f["kind"] == "reference-is-registry-illustration"})
    if illus:
        missing.append({"kind": "original-photograph-or-measured-scene", "layouts": illus,
                        "detail": "the bound references are annotated design illustrations; an original photograph or measured scene is needed for measurement and surface certification"})
    missing.append({"kind": "emblem-licence", "detail": "authorized INFINITI emblem and model-lettering artwork for the approved compositing mechanism"})
    missing.append({"kind": "provider-price-confirmation", "detail": price.get("basis")})
    if fp_covered < fp_required:
        missing.append({"kind": "historical-fingerprint-coverage", "detail": f"{fp_covered} of {fp_required} historical assets fingerprinted from stored bytes; "
                        "every pinned digest needs digest-matched bytes and a fingerprint from them; coverage fails closed"})

    pin = json.loads((HERE / "artwork-repository-pin.json").read_text())
    cells = {b["family"]: b["native_cells"] for b in backgrounds}
    six = [{"id": L["id"], "name": L["name"], "destination": L["destination"], "background_family": FAMILY_OF[L["id"]], "native_cells": cells.get(FAMILY_OF[L["id"]]),
            "visual_authority": L.get("visual_authority"), "state": layouts[L["id"]], "held_at": L.get("held_at"),
            "unmet_requirements": {st: v for st, v in (L.get("unmet") or {}).items()}} for L in ledger["layouts"]]
    body = {"schema": SCHEMA, "oem": "infiniti", "models": MODELS,
            "layouts": six,
            "permanent_requirements": {
                "background_layouts": {"marketpass": 2, "inventory": 2, "customer-room": 2},
                "artwork": "completely new INFINITI vehicle and dealership artwork; every pixel generated new",
                "historical_artwork_reuse": 0,
                "historical_assets_preserved": pin["expected_records"],
                "historical_use": "secondary measurement-only evidence; never a generation input, master, cutout, background, derivative source or coverage; lineage is checked transitively",
                "native_device_specifications": "exact native profile per destination from the pinned native screen-profile matrix; no cropping or rescaling substitutes",
                "oem_configuration_intelligence": "a configuration counts only when verified against an OEM document with an independently reviewed transcription and a pinned model catalog",
                "independent_approval": "photographic and quality approval by three distinct registered account ids: generator, independent reviewer, owner",
                "coverage": "computed from approved outputs only; never asserted"},
            "historical_assets": {"repository": pin["repository"], "commit": pin["commit"], "manifest_sha256": pin["manifest_sha256"], "records": pin["expected_records"],
                                  "uploaded_remote_verified": pin["uploaded_remote_verified"], "held_bytes_not_received": pin["held_bytes_not_received"],
                                  "held_split_scope": pin.get("held_bytes_not_received_scope"), "held_split_superseded_by": pin.get("superseded_by"),
                                  "approved": pin["approved"], "production_eligible": pin["production_eligible"], "preserved": True, "eligible_for_coverage": False,
                                  "fingerprint_coverage": {"required": fp_required, "computed": fp_covered, "complete": fp_covered >= fp_required,
                                                           "rule": "fingerprints are computed from stored bytes and decoded pixels for every pinned historical digest; "
                                                                   "while any is missing, coverage fails closed"}},
            "sources": {"background_manifest_sha256": background["manifestSha256"], "ledger_sha256": ledger["ledger_sha256"]},
            "completed_coverage": {"count": len(complete), "configurations": complete, "accepted_outputs_by_vin": accepted_by_vin,
                                   "refused_claims": refused_claims, "ledger_verified": ledger_ok, "ledger_refusals": ledger_why,
                                   "rule": "historical artwork, derivatives, backgrounds, cutouts, provider decodes and unapproved configurations never count; "
                                           "a configuration is complete only with an independently approved generated output on every deliverable layout"},
            "background_masters": backgrounds,
            "native_cells_by_destination": dict(sorted(cells_by_dest.items())),
            "native_profiles_by_destination": profiles_by_dest,
            "held_expansions": dict(sorted(expansions.items())),
            "vehicle_master_kinds": VEHICLE_MASTERS,
            "per_verified_configuration": per_config,
            "verified_configurations": configs, "pending_configurations": pending,
            "estimate_for_verified": verified, "demand_ceiling": ceiling,
            "price_basis": {"cents_per_attempt": price["cents_per_attempt"], "basis": price.get("basis"), "max_attempts_per_item": MAX_ATTEMPTS},
            "six_layouts": layouts, "missing_evidence": missing,
            "generation_authorized": False, "paid_dispatch": False, "historical_artwork_eligible": False,
            "pilot_ceiling_cents": PILOT_CEILING_CENTS,
            "standing": "requirement calculation only; nothing generated, dispatched or spent"}
    body["calculator"] = calculator(base, exp, layouts, configs, pending, model_scope, price, pin, fp_covered, fp_required, missing)
    body["manifest_sha256"] = canonical_digest(body)
    return body


def _usd(cents):
    return round(cents / 100, 2)


def catalog_scope(model_scope, configs, pending):
    """Per production revision: what is verified (from a pinned catalog or a registered configuration) and what exists only as
    unverified candidates. Combinations are never computed from candidates: the order guide decides which are orderable."""
    cand = next((o for o in json.loads(CANDIDATES.read_text())["oems"] if o["oem"] == "infiniti"), {"model_codes": [], "paints": [], "options": []})
    intake = {m["model"]: m for m in json.loads(CATALOG_INTAKE.read_text())["models"]}
    rows = []
    for m in [x for x in model_scope if x["oem"] == "infiniti"]:
        codes = [c for c in cand["model_codes"] if c["model"] == m["model"] and str(c.get("production_revision")) == str(m["production_revision"])]
        pinned = bool(m.get("catalog_sha256"))
        verified_cfg = [c["vin"] for c in configs if c["model"] == m["model"]]
        pub = intake.get(m["model"], {})
        rows.append({
            "model": m["model"], "model_year": m["model_year"], "production_revision": m["production_revision"], "catalog_sha256": m.get("catalog_sha256"),
            "verified": {"catalog_pinned": pinned, "trims": 0 if not pinned else None, "paints": 0 if not pinned else None, "wheels": 0 if not pinned else None,
                         "exterior_packages": 0 if not pinned else None, "configurations": len(verified_cfg), "configuration_vins": verified_cfg},
            "unverifiable_candidates": {
                "model_codes": [{"code": c["code"], "trim": c["trim"], "drivetrain": c["drivetrain"], "status": c["status"]} for c in codes],
                "trim_names": sorted({c["trim"] for c in codes}),
                "public_paint_names": pub.get("public_paints", []) if m["production_revision"] == str(m["model_year"]) else [],
                "status": "researched candidates and public names only; never a catalog entry, configuration or generation identity"},
            "pending_vins": [{"vin": p["vin"], "holds": p["holds"]} for p in pending if p["model"] == m["model"]],
            "combinations": {"count": None, "rule": "not computed: orderable trim, paint, wheel and package combinations come only from the pinned order guide"},
            "missing_evidence": ([] if pinned else ["oem-order-guide-or-dealer-data-feed for " + f"{m['model_year']} {m['model']} revision {m['production_revision']}"])
                                + ([] if verified_cfg else ["window-sticker-or-build-record with an independently reviewed transcription"])})
    shared = {"paint_candidates": len(cand.get("paints", [])), "option_candidates": len(cand.get("options", [])),
              "status": "researched candidates shared across models; model, trim and revision eligibility not established"}
    totals = {"production_revisions": len(rows), "catalogs_pinned": sum(r["verified"]["catalog_pinned"] for r in rows),
              "verified_configurations": sum(r["verified"]["configurations"] for r in rows),
              "unverifiable_model_code_candidates": sum(len(r["unverifiable_candidates"]["model_codes"]) for r in rows),
              "pending_vins": sum(len(r["pending_vins"]) for r in rows)}
    return rows, shared, totals


def calculator(base, exp, layouts, configs, pending, model_scope, price, pin, fp_covered, fp_required, missing):
    """The full INFINITI regeneration breakdown for planning. Every count is derived from the manifests and evidence; costs are
    projections at the unconfirmed planning price and never authorized spend."""
    ev = json.loads(PRICE_EVIDENCE.read_text())
    plate_c, veh_c = price["cents_per_attempt"]["plate"], price["cents_per_attempt"]["vehicle"]
    fam_layout = {v: k for k, v in FAMILY_OF.items()}
    profiles = {d: sorted({c["deviceProfile"] for c in base if c["destination"] == d}) for d in sorted({c["destination"] for c in base})}
    primary = []
    for fam in sorted({c["family"] for c in base}):
        cells = sorted((c for c in base if c["family"] == fam), key=lambda c: c["deviceProfile"])
        lid = fam_layout.get(fam)
        primary.append({"layout": lid, "family": fam, "destination": cells[0]["destination"], "state": layouts.get(lid, "held"),
                        "native_background_compositions": [{"profile": c["deviceProfile"], "canvas": [c["width"], c["height"]]} for c in cells]})
    bg_native = sum(len(b["native_background_compositions"]) for b in primary)
    cr_profiles = len(profiles.get("customer-room", []))
    servable = [m for m in VEHICLE_MASTERS if "held" not in m]
    cr = [m for m in VEHICLE_MASTERS if m["destination"] == "customer-room"]
    per_cfg = {
        "vehicle_masters": {"marketpass_and_inventory": len(servable),
                            "customer_room": {"min": len(cr), "max": len(cr) * cr_profiles,
                                              "basis": "one per Customer Room camera profile (cr-g01-dusk, cr-g02-daylight); up to one per native profile because the "
                                                       "owner handoff calibrates framing and distance independently for each native profile"},
                            "min": len(servable) + len(cr), "max": len(servable) + len(cr) * cr_profiles},
        "transparent_vehicle_layers": {"min": len(servable) + len(cr), "max": len(servable) + len(cr) * cr_profiles,
                                       "rule": "one per vehicle master, derived from it; no provider call is assumed"},
        "destination_compositions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d) for d in ("marketpass", "inventory", "customer-room")},
        "native_screen_renditions": {d: sum(len(m["compositions"]) for m in VEHICLE_MASTERS if m["destination"] == d) * len(profiles.get(d, []))
                                     for d in ("marketpass", "inventory", "customer-room")},
    }
    variations = {}
    for c in exp:
        kind = c["id"].split("#", 1)[1].split(":", 1)[0] if "#" in c["id"] else "other"
        variations.setdefault(f"{c['destination']}/{kind}", 0)
        variations[f"{c['destination']}/{kind}"] += 1
    variations = {"defined": dict(sorted(variations.items())), "approved": 0,
                  "rule": "seasonal, placement and device-profile variations are held expansions; none is approved, so none enters the projection. "
                          "Each one, once approved, is its own native background generation (no crop or rescale)."}
    n_var = sum(variations["defined"].values())

    def bounds(items, cents):
        return {"items": items, "attempts": {"min": items, "max": items * MAX_ATTEMPTS},
                "cents": {"min": items * cents, "max": items * cents * MAX_ATTEMPTS}}
    backgrounds = bounds(bg_native, plate_c)
    vehicle_min, vehicle_max = bounds(per_cfg["vehicle_masters"]["min"], veh_c), bounds(per_cfg["vehicle_masters"]["max"], veh_c)
    per_config_cost = {"attempts": {"min": vehicle_min["attempts"]["min"], "max": vehicle_max["attempts"]["max"]},
                       "cents": {"min": vehicle_min["cents"]["min"], "max": vehicle_max["cents"]["max"]}}
    n_cfg = len(configs)
    verified_total = {"configurations": n_cfg,
                      "attempts": {"min": backgrounds["attempts"]["min"] + n_cfg * per_config_cost["attempts"]["min"],
                                   "max": backgrounds["attempts"]["max"] + n_cfg * per_config_cost["attempts"]["max"]},
                      "cents": {"min": backgrounds["cents"]["min"] + n_cfg * per_config_cost["cents"]["min"],
                                "max": backgrounds["cents"]["max"] + n_cfg * per_config_cost["cents"]["max"]}}
    verified_total["usd"] = {k: _usd(v) for k, v in verified_total["cents"].items()}
    approvals = {"per_item": "an engineering certification by a registered independent reviewer and an owner approval, by three distinct registered account ids "
                             "(generator, reviewer, owner); a lapsed reviewer grant voids the certification",
                 "background_native_compositions": bg_native, "vehicle_masters_per_configuration": per_cfg["vehicle_masters"],
                 "transparent_layers_per_configuration": per_cfg["transparent_vehicle_layers"],
                 "destination_compositions_per_configuration": sum(per_cfg["destination_compositions"].values()),
                 "layout_certifications": sorted(layouts), "catalog_transcription_reviews": sum(1 for m in model_scope if m["oem"] == "infiniti"),
                 "per_vin_transcription_reviews": n_cfg + len(pending)}
    rows, shared, totals = catalog_scope(model_scope, configs, pending)
    pilot = {"ceiling_cents": PILOT_CEILING_CENTS, "standing": "a spending cap for the pilot only; not dispatch authorization and not an authorization of this projection",
             "background_projection_exceeds_ceiling_at_max": backgrounds["cents"]["max"] > PILOT_CEILING_CENTS}
    return {
        "schema": "mp-infiniti-regeneration-calculator-v1",
        "scope": {"oem": "infiniti", "order": ["2027 QX60", "2027 QX65", "2027 QX80", "2027.5 QX80"], "by_production_revision": rows,
                  "shared_candidates": shared, "totals": totals},
        "primary_background_masters": {"count": len(primary), "layouts": primary,
                                       "native_background_compositions": bg_native,
                                       "rule": "six new primary background masters, one per layout; every native profile is its own composition"},
        "per_verified_configuration": per_cfg,
        "seasonal_and_placement_variations": variations, "variations_defined_total": n_var,
        "retry_assumptions": RETRY_ASSUMPTIONS,
        "generation_attempts_and_projected_cost": {
            "price": {"plate_cents_per_attempt": plate_c, "vehicle_cents_per_attempt": veh_c, "basis": price.get("basis"),
                      "evidence": {"file": str(PRICE_EVIDENCE.relative_to(HERE.parents[1])), "status": ev["status"],
                                   "retrieved": sorted({r["retrieved"] for r in ev["retrievals"]}), "urls": [r["url"] for r in ev["retrievals"]]},
                      "formula": ev["cost_formula"]},
            "backgrounds": backgrounds, "per_verified_configuration": per_config_cost,
            "verified_catalog_today": verified_total,
            "if_all_defined_variations_were_approved": bounds(n_var, plate_c),
            "standing": "planning projection at an unconfirmed price; not authorized spend, not a quote, nothing dispatched"},
        "pilot_ceiling": pilot,
        "independent_approval_requirements": approvals,
        "historical_assets": {"records": pin["expected_records"], "bytes_available": pin["uploaded_remote_verified"],
                              "bytes_never_received": pin["held_bytes_not_received"],
                              "split_consistent": pin["uploaded_remote_verified"] + pin["held_bytes_not_received"] == pin["expected_records"],
                              "fingerprinted": fp_covered, "fingerprints_required": fp_required, "preserved": True, "eligible_as_input_or_coverage": False,
                              "fail_closed": fp_covered < fp_required or pin["uploaded_remote_verified"] + pin["held_bytes_not_received"] != pin["expected_records"],
                              "rule": "every record is preserved for audit and is secondary measurement-only evidence; while any identity or provenance is incomplete "
                                      "coverage fails closed"},
        "missing_evidence": sorted({m["kind"] for m in missing}),
        "generation_authorized": False, "paid_dispatch": False}


def load():
    bg = json.loads(subprocess.run(["node", str(HERE / "background-generation-manifest.mjs"), "--full"],
                                   capture_output=True, text=True, check=True).stdout)
    intakes = [json.loads(p.read_text()) for p in sorted((HERE / "evidence").glob("infiniti-*.intake.json"))]
    for i in intakes:
        for k in ("transcription", "status", "derived_without_catalog", "cross_check_against_hosted_provider_decode"):
            if isinstance(i.get(k), str):
                i[k] = json.loads(i[k])
    ledger = json.loads((HERE / "photographic" / "out" / "six-layout-authority-v1.json").read_text())
    price = json.loads((HERE / "out" / "pilot-generation-manifest-v1.json").read_text())["price_estimate"]
    snap = json.loads((HERE / "photographic" / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    scope = json.loads((HERE / "oem-configuration-scope-v1.json").read_text())["models"]
    return bg, intakes, ledger, price, snap["by_model"].get("infiniti-2027-QX60"), scope


from historical_set import HISTORICAL_SET_SHA, load_full_historical, load_historical_fingerprints  # noqa: E402


def load_guards():
    """Provider-decoded VINs and every historical digest (all pinned records plus the registry); used only to refuse coverage claims."""
    snap = json.loads((HERE / "photographic" / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    vins = {c["vin"] for m in snap["by_model"].values() for c in m.get("pilot_candidates", [])}
    reg = json.loads((HERE / "photographic" / "approved-visual-references-v1.json").read_text())
    hist = set(load_full_historical()) | {i["sha256"].lower() for i in reg["original_photographic_references"]["items"]} | \
        {r["sha256"].lower() for r in reg["references"] if "historical" in r["role"]}
    return vins, hist


def rederive_ledger():
    sys.path.insert(0, str(HERE / "photographic"))
    import six_layout_authority as S
    return S.derive_ledger()


def rebuild_ledger_digest():
    """The committed ledger must equal a fresh derivation from the specifications, or it is not trusted."""
    return rederive_ledger()["ledger_sha256"]


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE / "out" / "infiniti-regeneration-requirement-v1.json"))
    a = ap.parse_args()
    inputs = load()
    fresh = rederive_ledger()
    if fresh["ledger_sha256"] != inputs[2]["ledger_sha256"]:
        sys.exit("committed six-layout ledger differs from a fresh derivation; regenerate it first")
    vins, hist = load_guards()
    m = build(*inputs, provider_only_vins=vins, historical_digests=hist, fresh_ledger=fresh)
    Path(a.out).write_text(json.dumps(m, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"verified_configurations": len(m["verified_configurations"]), "pending": len(m["pending_configurations"]),
                      "estimate_for_verified": m["estimate_for_verified"], "demand_ceiling": m["demand_ceiling"],
                      "missing_evidence": len(m["missing_evidence"]), "manifest_sha256": m["manifest_sha256"]}, indent=1))


if __name__ == "__main__":
    sys.exit(main())

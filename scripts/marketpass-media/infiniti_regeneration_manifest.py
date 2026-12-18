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
import json
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

from oem_configuration_evidence import canonical_digest

sys.path.insert(0, str(Path(__file__).resolve().parent / "photographic"))
import readiness_states as RS  # noqa: E402

HERE = Path(__file__).resolve().parent
SCHEMA = "mp-infiniti-regeneration-requirement-v1"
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
    {"id": "customer-room-independent", "destination": "customer-room", "camera": "cr-independent", "steering": "straight",
     "compositions": ["CR-01", "CR-02"], "held": "customer-room-design-pending"},
]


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


def count_completed(outputs, verified, catalog_pinned, deliverable_layouts, layout_ids, historical_digests, provider_only_vins):
    """Accept or refuse each claimed output; a configuration is complete only with an accepted output on every layout.

    Digests must be raw lowercase 64-hex and are compared to historical digests after normalisation. A digest may back
    one (vin, layout) only, and the generating party must differ from the reviewer."""
    hist = {_norm(h) for h in historical_digests}
    outputs = list(outputs or [])
    uses = Counter(o.get("sha256") for o in outputs if isinstance(o.get("sha256"), str))
    accepted, refused, seen = {}, [], set()
    for o in outputs:
        why = []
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
        if o.get("kind") != "generated" or o.get("origin") == "historical" or _norm(raw) in hist:
            why.append("historical-or-non-generated-asset")
        if layout not in deliverable_layouts:
            why.append("layout-not-deliverable")
        rv = o.get("review") or {}
        if rv.get("status") != "independently_approved" or not _norm(rv.get("reviewer")):
            why.append("output-not-independently-approved")
        elif not _norm(o.get("generated_by")):
            why.append("generator-not-recorded")
        elif _norm(o.get("generated_by")) == _norm(rv.get("reviewer")):
            why.append("reviewer-is-the-generator")
        if (vin, layout) in seen:
            why.append("duplicate-claim")
        seen.add((vin, layout))
        if why:
            refused.append({"vin": vin, "layout": layout, "reasons": sorted(set(why))})
        else:
            accepted.setdefault(vin, set()).add(layout)
    complete = sorted(v for v, ls in accepted.items() if ls >= set(layout_ids))
    return complete, {v: sorted(ls) for v, ls in sorted(accepted.items())}, refused


def build(background, intakes, ledger, price, demand, model_scope, outputs=None, provider_only_vins=None, historical_digests=None, fresh_ledger=None):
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
        "held_customer_room": {"vehicle_masters": 1, "transparent_layers": 1, "compositions": 2,
                               "native_renditions": 2 * len(profiles_by_dest.get("customer-room", []))},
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
    complete, accepted_by_vin, refused_claims = count_completed(
        outputs, verified_vins, {c["vin"]: c["catalog_pinned"] for c in configs}, deliverable, [L["id"] for L in ledger["layouts"]],
        set(historical_digests or ()), set(provider_only_vins or ()) - verified_vins)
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
    if any(f["kind"] == "not-infiniti-geometry" for f in ledger["findings"]):
        missing.append({"kind": "infiniti-inventory-geometry", "detail": "Inventory specifications are measured for the Hyundai pilot; INFINITI uses the classic native family"})
    missing.append({"kind": "emblem-licence", "detail": "authorized INFINITI emblem and model-lettering artwork for the approved compositing mechanism"})
    missing.append({"kind": "provider-price-confirmation", "detail": price.get("basis")})

    body = {"schema": SCHEMA, "oem": "infiniti", "models": MODELS,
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
    body["manifest_sha256"] = canonical_digest(body)
    return body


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


def load_guards():
    """Provider-decoded VINs and historical digests known in the repository; used only to refuse coverage claims."""
    snap = json.loads((HERE / "photographic" / "hosted-oem-evidence-snapshot-2026-12-15.json").read_text())
    vins = {c["vin"] for m in snap["by_model"].values() for c in m.get("pilot_candidates", [])}
    reg = json.loads((HERE / "photographic" / "approved-visual-references-v1.json").read_text())
    hist = {i["sha256"] for i in reg["original_photographic_references"]["items"]} | {r["sha256"] for r in reg["references"] if "historical" in r["role"]}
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

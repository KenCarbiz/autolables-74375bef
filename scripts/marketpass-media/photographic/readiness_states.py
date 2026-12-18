"""Four separate readiness states for a layout, evaluated independently.

  planned                 the layout is specified and traceable
  generation_eligible     every photographic requirement for generation is met
  independently_approved  recorded independent approval of the photographic evidence
  deliverable             approved output exists and the destination is activated

Each state has its own requirements, each evaluated on its own evidence. A state
is achieved only when its own requirements are met AND the preceding state is
achieved: deliverable needs independently_approved, which needs
generation_eligible, which needs planned. No label implies another state, and a
recorded approval never makes an ineligible layout deliverable.
"""
import re

STATES = ["planned", "generation_eligible", "independently_approved", "deliverable"]
PREREQUISITE = {"planned": None, "generation_eligible": "planned", "independently_approved": "generation_eligible",
                "deliverable": "independently_approved"}
import identity as ID  # noqa: E402

SHA = re.compile(r"[0-9a-f]{64}")
# Findings that describe a fact about the evidence and do not block a state.
INFORMATIONAL = {"historical-artwork-as-measurement-reference", "marketpass-dusk-specification-measured-on-daylight-sheet"}
PRODUCTION = {"verified-physical", "independently-certified"}


def req(rid, met, detail=None):
    r = {"id": rid, "met": bool(met)}
    if detail is not None:
        r["detail"] = detail
    return r


def chain(requirements):
    """requirements: {state: [req, ...]} -> per-state evaluation with the prerequisite chain."""
    out = {}
    for s in STATES:
        reqs = requirements.get(s) or []
        own = bool(reqs) and all(r["met"] for r in reqs)
        pre = PREREQUISITE[s]
        pre_ok = True if pre is None else out[pre]["achieved"]
        unmet = [r["id"] for r in reqs if not r["met"]]
        if not pre_ok:
            unmet.append(f"prerequisite:{pre}")
        out[s] = {"requirements": reqs, "requirements_met": own, "prerequisite": pre, "prerequisite_achieved": pre_ok,
                  "achieved": own and pre_ok, "unmet": unmet}
    return out


def parameter_state(cls):
    """Per-parameter states from the weakest evidence class; deliverable is layout-level only."""
    planned = cls != "missing"
    eligible = planned and (cls in PRODUCTION or cls == "pinned-reviewed")
    approved = eligible and cls == "independently-certified"
    return {"planned": planned, "generation_eligible": eligible, "independently_approved": approved,
            "deliverable": False, "deliverable_note": "evaluated at layout level only"}


def _cert(spec, n, accounts=frozenset(), blocked=frozenset()):
    """A certification record counts only with a non-blocked digest and registered account ids."""
    rec = (spec.get("evidence") or {}).get(n)
    ok = isinstance(rec, dict) and SHA.fullmatch(str(rec.get("evidence_sha256", ""))) and rec["evidence_sha256"] not in blocked and rec.get("reviewed_by") \
        and ID.is_account_id(rec.get("reviewed_by_id")) and rec["reviewed_by_id"] in accounts
    if ok and n.startswith("5_"):
        ok = ID.is_account_id(rec.get("measured_by_id")) and rec["measured_by_id"] in accounts
    return rec if ok else None


def accepted_outputs(delivery, layout, accounts):
    """Outputs for a layout whose generator, independent reviewer and owner approval are three different registered account ids."""
    good = []
    listed = ((delivery or {}).get("approved_outputs") or {}).get(layout)
    for o in listed if isinstance(listed, list) else []:
        if not isinstance(o, dict):
            continue
        ids = [o.get("generated_by_id"), (o.get("review") or {}).get("reviewer_id"), o.get("owner_approval_id")]
        if (o.get("review") or {}).get("status") == "independently_approved" and ID.separated(ids, accounts) and len(set(ids)) == 3 \
                and SHA.fullmatch(str(o.get("sha256", ""))):
            good.append(o)
    return good


CR_MEASUREMENT_KINDS = {"customer-room-layouts-not-independent", "customer-room-reference-not-distinct", "customer-room-reference-not-registry-pinned"}
CR_VISUAL_KINDS = {"customer-room-visual-reference-not-distinct"}
CR_KINDS = CR_MEASUREMENT_KINDS | CR_VISUAL_KINDS
REFERENCE_KINDS = {"reference-is-registry-illustration", "reference-is-historical-artwork", "reference-not-a-pinned-original"}


def norm(s):
    return " ".join(str(s or "").casefold().split())


def layout_requirements(L, specs, findings, weakest, evidence):
    """Requirements per state for one layout. evidence supplies surface, framework, camera, delivery; None means absent."""
    ev = evidence or {}
    mine = [f for f in findings if f.get("layout") == L["id"]]
    kinds = {f["kind"] for f in mine}
    comps = [c for c in L["compositions"]]
    sp = {c: specs.get(c) for c in comps}
    present = all(sp[c] for c in comps) and bool(comps)
    planned = [
        req("P1-specifications-present", present, None if present else "missing: " + ",".join(c for c in comps if not sp[c])),
        req("P2-destination-and-background-family", not ({"cross-destination-specification", "wrong-background-family"} & kinds)),
        req("P3-original-reference-recorded-and-pinned", present and "reference-not-a-pinned-original" not in kinds and all(
            sp[c]["evidence"]["1_original_approved_visual_reference"].get("reference")
            and SHA.fullmatch(str(sp[c]["evidence"]["1_original_approved_visual_reference"].get("sha256", ""))) for c in comps)),
        req("P4-placement-and-steering-profile-authorized", not ({"unauthorized-placement", "incorrect-wheel-steering", "vehicle-profile-not-in-layout"} & kinds)),
    ]
    below = sorted(k for k, c in weakest.items() if c not in PRODUCTION and not (k == "native_canvas_safe_areas" and c == "pinned-reviewed"))
    surface = (ev.get("surface") or {}).get(L["id"]) or {}
    fw = (ev.get("framework") or {}).get(L["id"])
    cam = ev.get("camera")
    elig = [
        req("G1-every-photographic-parameter-at-production-authority", not below, "below production authority: " + ",".join(below) if below else None),
        req("G2-native-dimensions-pinned", "incorrect-native-dimensions" not in kinds),
        req("G3-geometry-measured-for-this-oem", not ({"not-infiniti-geometry", "inventory-geometry-not-from-reviewed-framework"} & kinds)),
        req("G4-steering-measured-on-matching-profile", "steering-measured-on-other-profile" not in kinds),
        req("G5-shadow-reflection-ground-plane-certified", surface.get("certified") is True,
            None if surface.get("certified") is True else "unmet: " + ",".join(surface.get("unmet", ["no acceptance record"]))),
        req("G6-destination-isolation", not ({"inherited-marketpass-geometry", "customer-room-design-target-inherits-marketpass-camera", "customer-room-spec-not-owner-target"} & kinds)),
        req("G7-primary-reference-is-a-pinned-non-historical-original", present and not (REFERENCE_KINDS & kinds),
            "the primary reference digest must be a pinned original that is neither an annotated illustration nor historical artwork"),
    ]
    vis = (ev.get("visual") or {}).get(L["id"])
    elig.append(req("G9-authenticated-infiniti-visual-authority-bound", bool(vis) and vis.get("bound") is True,
                    None if vis and vis.get("bound") else ((vis or {}).get("blocker") or "no authenticated INFINITI visual reference bound")))
    if L["destination"] == "customer-room":
        distinct = not (CR_VISUAL_KINDS & kinds) and bool(vis and vis.get("bound")) if "visual" in ev else not (CR_KINDS & kinds)
        elig.append(req("G8-distinct-original-reference-evidence", distinct,
                        "registry id, file digest, canonical pixel digest and perceptual hash must each differ from the other Customer Room layout"))
        elig.append(req("G10-distinct-measurement-evidence", not (CR_MEASUREMENT_KINDS & kinds),
                        "measurement record and the reference it was marked on must each differ from the other Customer Room layout"))
    if L["destination"] == "inventory":
        ok = bool(fw) and fw.get("independently_reviewed") is True
        elig.append(req("G8-infiniti-inventory-calibration-slots-reviewed", ok,
                        None if ok else "unmet slots: " + ",".join((fw or {}).get("unreviewed", ["framework not evaluated"]))))
    if L["destination"] == "marketpass":
        ok = bool(cam) and cam.get("uniform") is True
        elig.append(req("G8-single-standardized-marketpass-camera", ok,
                        None if ok else "divergences: " + str(len((cam or {}).get("divergences", ["not evaluated"])))))
    accounts = frozenset(ev.get("accounts") or ())
    blocked = frozenset(ev.get("blocked_digests") or ())
    certs6 = {c: _cert(sp[c], "6_independently_approved_photographic_composition", accounts, blocked) if sp[c] else None for c in comps}
    certs5 = {c: _cert(sp[c], "5_verified_physical_measurement", accounts, blocked) if sp[c] else None for c in comps}
    roles = ev.get("roles") or {}
    approved_all = present and all(certs6.values()) and all(
        ID.separated([certs6[c]["reviewed_by_id"]], accounts) for c in comps)
    separate = approved_all and all(
        certs5[c] and ID.separated([certs5[c]["measured_by_id"], certs5[c]["reviewed_by_id"], certs6[c]["reviewed_by_id"]], accounts) for c in comps)
    others = {x for M in ev.get("other_layout_approval_digests", {}).items() if M[0] != L["id"] for x in M[1]}
    mine_d = {certs6[c]["evidence_sha256"] for c in comps if certs6[c]}
    parties = ID.separated([roles.get("generator_id"), roles.get("owner_approval_id")], accounts) and all(
        certs6[c] and ID.separated([roles["generator_id"], certs6[c]["reviewed_by_id"], roles["owner_approval_id"]], accounts)
        and (not certs5[c] or not ({certs5[c]["measured_by_id"], certs5[c]["reviewed_by_id"]} & {roles["generator_id"], roles["owner_approval_id"]}))
        for c in comps) if present else False
    approval = [
        req("A1-recorded-approval-with-digest-and-reviewer-per-composition", approved_all),
        req("A5-generator-reviewer-owner-three-distinct-registered-accounts", bool(parties),
            "the generator, the independent reviewer and the owner approval must be three different registered account ids"),
        req("A2-approver-separate-from-measurer", separate),
        req("A3-approval-evidence-not-shared-with-another-layout", approved_all and not (mine_d & others)),
    ]
    if L["destination"] == "customer-room":
        approval.append(req("A4-own-reference-and-measurement-not-shared",
                            not (CR_KINDS & kinds)))
    delivery = ev.get("delivery") or {}
    blocking = sorted({f["kind"] for f in mine if f["kind"] not in INFORMATIONAL and not (f["kind"] == "geometry-shared-with-other-layout" and f.get("owner_direction"))})
    deliver = [
        req("D1-reviewed-generated-output-exists", bool(accepted_outputs(delivery, L["id"], accounts)),
            "an accepted output needs a generator, an independent reviewer and an owner approval that are three different registered account ids"),
        req("D2-destination-activation-recorded", bool((delivery.get("activation") or {}).get(L["destination"]))),
        req("D3-no-blocking-finding", not blocking, ",".join(blocking) if blocking else None),
    ]
    return {"planned": planned, "generation_eligible": elig, "independently_approved": approval, "deliverable": deliver}

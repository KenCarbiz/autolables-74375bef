"""Shadow, reflection and ground-plane acceptance specification for the six layouts.

Two kinds of entry are kept apart:
  proposed              a target or criterion with its rationale and source. Never
                        counts toward approval, never reaches the ledger as evidence.
  certified_measurement a value measured on an original reference, with the original
                        filename, its SHA-256, the measurer, a different independent
                        reviewer and a date. Empty until someone supplies them.

This module invents no number: numeric proposals are copied from the existing
composition specifications and carry that source. Everything else is a
qualitative criterion plus the measurement that has to be made.
"""
import argparse
import datetime
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import identity as ID  # noqa: E402
SCHEMA = "mp-surface-acceptance-spec-v1"
SHA = re.compile(r"[0-9a-f]{64}")
ASPECTS = ("shadow", "reflection", "ground_plane")
LAYOUT_IDS = ["MP-G01", "MP-G02", "RI-G01", "RI-G02", "CR-G01", "CR-G02"]
# Parameter ids every layout must have certified, by aspect. tyre_contact is per vehicle profile.
COMMON = {
    "shadow": [("contact_shadow_under_every_tyre", "A contact shadow is present under every visible tyre and is darkest at the contact patch."),
               ("shadow_direction_matches_lighting", "Cast-shadow direction agrees with the lighting profile and with the building shadows."),
               ("shadow_softness_matches_lighting", "Penumbra width agrees with the lighting profile (hard in clear daylight, diffuse at dusk).")],
    "reflection": [("body_reflection_matches_environment", "Paint reflections show the surrounding scene, not a studio."),
                   ("glass_reflection_horizon_consistent", "Glass reflections place the horizon where the ground plane does."),
                   ("ground_reflection_matches_surface", "Reflection on the ground is present only if the surface is reflective, and then at a consistent strength.")],
    "ground_plane": [("ground_plane_shared_by_vehicle_and_building", "One ground plane (z = 0) carries the vehicle and the building."),
                     ("horizon_at_camera_eye_level", "The horizon sits at the camera eye level."),
                     ("surface_texture_perspective_scale", "Ground texture and markings recede with the same perspective as the camera.")],
}
TYRE = ("tyre_contact_points_aligned_to_ground_plane", "Tyre contact points lie on the ground plane for this vehicle profile.")
MEASURER = {"shadow": "Measure shadow direction, softness and contact darkness on the original reference.",
            "reflection": "Measure reflection content and strength on the original reference.",
            "ground_plane": "Measure horizon height, contact points and texture recession on the original reference."}


def required(layout):
    ids = []
    for aspect in ASPECTS:
        for pid, _ in COMMON[aspect]:
            ids.append((aspect, pid))
    profiles = sorted(layout["vehicle_profiles"]) or ["single"]
    for p in profiles:
        ids.append(("ground_plane", f"{TYRE[0]}:{p}"))
    return ids


def canonical_required():
    """Required parameter ids per layout, derived in code from the six layout definitions, never from the document."""
    import six_layout_authority as S
    return {L["id"]: [pid for _, pid in required(L)] for L in S.LAYOUTS}


def norm(s):
    return " ".join(str(s or "").casefold().split())


def _numbers(spec):
    a = spec.get("anchors_normalized") or {}
    return {"horizon_norm": a.get("horizon_norm"), "ground_plane_definition": spec.get("ground_plane"),
            "lighting_profile": spec.get("lighting_profile")}


def build(layouts, specs):
    out = {"schema": SCHEMA, "revision": "2026-12-17-r1",
           "standing": "specification only; proposed entries are not evidence; no certified measurement has been supplied",
           "certified_measurement_rule": ["id", "value", "original_reference_filename", "original_reference_sha256", "measurer", "independent_reviewer", "date"],
           "layouts": {}}
    for L in layouts:
        proposed, req_ids = [], required(L)
        comp = specs.get(L["compositions"][0]) or {}
        nums = _numbers(comp)
        desc = {pid: d for a in ASPECTS for pid, d in COMMON[a]}
        for aspect, pid in req_ids:
            base = pid.split(":")[0]
            e = {"id": pid, "aspect": aspect, "criterion": desc.get(base, TYRE[1]),
                 "rationale": f"Required for {L['id']} ({L['lighting']}) so the vehicle and background read as one photograph.",
                 "source": "spec.ground_plane" if aspect == "ground_plane" else "layout lighting profile",
                 "measurement_required": {"what": MEASURER[aspect], "from": "an approved original reference for this layout", "by": "named measurer; separate independent reviewer"}}
            if pid == "horizon_at_camera_eye_level":
                if L["destination"] == "inventory":
                    e["proposed_value"] = None
                    e["proposed_value_source"] = "Hyundai pilot; not reused"
                else:
                    e["proposed_value"] = nums["horizon_norm"]
                    e["proposed_value_source"] = f"out/{L['compositions'][0]}.spec.json anchors_normalized.horizon_norm (image-space proposal, not measured)"
            if pid == "ground_plane_shared_by_vehicle_and_building":
                e["proposed_value"] = nums["ground_plane_definition"]
                e["proposed_value_source"] = f"out/{L['compositions'][0]}.spec.json ground_plane"
            proposed.append(e)
        out["layouts"][L["id"]] = {"required_parameters": [pid for _, pid in req_ids], "proposed": proposed, "certified_measurement": []}
    return out


def _valid_date(s):
    try:
        datetime.date.fromisoformat(str(s))
        return True
    except ValueError:
        return False


def validate_certified(entry, required_ids, illustration_digests=frozenset(), accounts=frozenset(), pinned=frozenset(), roles=None):
    """Return the list of reasons this certified_measurement entry is refused; empty means accepted."""
    why = []
    if not isinstance(entry, dict):
        return ["entry-not-an-object"]
    if entry.get("id") not in required_ids:
        why.append("id-not-a-required-parameter")
    if entry.get("value") in (None, "", [], {}):
        why.append("value-missing")
    if not str(entry.get("original_reference_filename") or "").strip():
        why.append("original-reference-filename-missing")
    d = str(entry.get("original_reference_sha256") or "")
    if not SHA.fullmatch(d):
        why.append("original-reference-sha256-missing-or-malformed")
    elif d in illustration_digests:
        why.append("reference-is-an-annotated-illustration-not-an-original")
    elif d not in pinned:
        why.append("reference-digest-not-a-pinned-original")
    mid, rid = entry.get("measurer_id"), entry.get("independent_reviewer_id")
    if not (ID.is_account_id(mid) and mid in accounts):
        why.append("measurer-account-id-missing-or-unregistered")
    if not (ID.is_account_id(rid) and rid in accounts):
        why.append("reviewer-account-id-missing-or-unregistered")
    elif rid == mid:
        why.append("reviewer-is-the-measurer")
    if {mid, rid} & party_ids(roles):
        why.append("measurer-or-reviewer-is-the-generator-or-owner")
    if not str(entry.get("measurer") or "").strip():
        why.append("measurer-missing")
    rv = norm(entry.get("independent_reviewer"))
    if not rv:
        why.append("independent-reviewer-missing")
    elif rv == norm(entry.get("measurer")):
        why.append("reviewer-is-the-measurer")
    if not _valid_date(entry.get("date")):
        why.append("date-missing-or-not-iso")
    if "proposed_value" in entry or "proposed" in str(entry.get("status", "")).lower():
        why.append("proposed-value-in-certified-entry")
    return why


def party_ids(roles):
    """Registered generator and owner-approval account ids; neither may measure or review the evidence it relies on."""
    return {v for v in ((roles or {}).get("generator_id"), (roles or {}).get("owner_approval_id")) if ID.is_account_id(v)}


def evaluate(spec, illustration_digests=frozenset(), accounts=frozenset(), pinned=frozenset(), roles=None):
    """Per layout: which required parameters are certified. Proposed entries never count.

    The required ids come from canonical_required(); a document that edits, drops or adds a layout or a
    required parameter cannot make a layout certifiable."""
    res = {}
    canon = canonical_required()
    docs = spec.get("layouts") or {}
    for lid, ids in canon.items():
        body = docs.get(lid) or {}
        req_ids = set(ids)
        accepted, refused = set(), []
        for e in body.get("certified_measurement") or []:
            why = validate_certified(e, req_ids, illustration_digests, accounts, pinned, roles)
            if why:
                refused.append({"id": (e or {}).get("id") if isinstance(e, dict) else None, "reasons": why})
            else:
                accepted.add(e["id"])
        unmet = sorted(req_ids - accepted)
        mismatch = sorted(set(body.get("required_parameters") or []) ^ req_ids)
        res[lid] = {"certified": not unmet and not mismatch and lid in docs, "unmet": unmet, "refused": refused,
                    "required_set_differs_from_code": mismatch,
                    "proposed_entries_counted": 0, "certified_entries": len(accepted)}
    return res


def validate_spec(spec):
    """Structural validation of the whole specification; returns a list of problems."""
    bad = []
    if spec.get("schema") != SCHEMA:
        bad.append("schema")
    lay = spec.get("layouts") or {}
    canon = canonical_required()
    if sorted(lay) != sorted(LAYOUT_IDS) or sorted(canon) != sorted(LAYOUT_IDS):
        bad.append("layouts-not-the-six")
    for lid, body in lay.items():
        ids = set(body.get("required_parameters") or [])
        if not ids:
            bad.append(f"{lid}:no-required-parameters")
        if lid in canon and ids != set(canon[lid]):
            bad.append(f"{lid}:required-parameters-differ-from-code")
        got = {e.get("id") for e in body.get("proposed") or []}
        if got != ids:
            bad.append(f"{lid}:proposed-does-not-cover-required")
        for e in body.get("proposed") or []:
            if e.get("aspect") not in ASPECTS or not e.get("rationale") or not e.get("source"):
                bad.append(f"{lid}:{e.get('id')}:proposed-needs-aspect-rationale-source")
            if any(k in e for k in ("original_reference_sha256", "independent_reviewer", "measurer")):
                bad.append(f"{lid}:{e.get('id')}:certification-field-on-proposed-entry")
    return bad


def load_registry_illustrations():
    reg = json.loads((HERE / "approved-visual-references-v1.json").read_text())
    return frozenset(r["sha256"] for r in reg["references"] if r["file"].lower().endswith(".png"))


def main():
    sys.path.insert(0, str(HERE))
    import six_layout_authority as S
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", default=str(HERE / "shadow-reflection-ground-acceptance-v1.json"))
    a = ap.parse_args()
    specs, _, _ = S.load(None)
    doc = build(S.LAYOUTS, specs)
    Path(a.out).write_text(json.dumps(doc, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"layouts": len(doc["layouts"]), "problems": validate_spec(doc),
                      "certified": {k: v["certified"] for k, v in evaluate(doc).items()}}))


if __name__ == "__main__":
    main()

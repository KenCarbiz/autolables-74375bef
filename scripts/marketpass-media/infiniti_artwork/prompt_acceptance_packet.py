"""Final prompt acceptance packet for Ken (issue #239): both full frozen prompts, the proof that only lighting differs, the proposed
2560x1440 calibration record digests, the independent review requirements, and the exact approval language for final prompt approval,
record adoption and V7. Status stays pending; nothing here is an acceptance, an adoption or an authorization.
"""
import sys

from common import OUT, digest, load, rel, write

import building_direction as B  # noqa: E402
import calibration_prompt as CP  # noqa: E402
import hidpi_pair_records as HP  # noqa: E402

SCHEMA = "mp-infiniti-final-prompt-acceptance-packet-v1"
JSON_OUT = OUT / "final-prompt-acceptance-packet-v1.json"
MD_OUT = OUT / "final-prompt-acceptance-packet-v1.md"
STATUS = "pending Ken's final approval; nothing accepted, adopted or authorized"
DIGEST_DEFINITION = ("each prompt sha256 is the SHA-256 of the prompt encoded as a JSON string (json.dumps with ensure_ascii=True, so it includes "
                     "the surrounding quotes and escapes non-ASCII), not of the raw text")
RECOMPUTE = ("python3 -c \"import hashlib, json; f = json.load(open('scripts/marketpass-media/out/infiniti-artwork/mp-g01-g02-freeze-candidate-v1.json')); "
             "[print(k, hashlib.sha256(json.dumps(v['prompt'], ensure_ascii=True).encode('ascii')).hexdigest()) for k, v in sorted(f['prompts'].items())]\"")


def split_on_lighting(freeze, spec):
    """Each frozen prompt is exactly shared-prefix + its lighting section + shared-suffix, with the lighting sections recomputed from the
    building spec; raises otherwise."""
    canvas = freeze["canvas"]
    out = {}
    for lid, key in (("MP-G01", "dusk"), ("MP-G02", "master")):
        secs = CP.sections(spec[key], canvas)
        names = [n for n, _ in secs]
        i = names.index("lighting")
        pre, light, post = " ".join(t for _, t in secs[:i]), dict(secs)["lighting"], " ".join(t for _, t in secs[i + 1:])
        text = freeze["prompts"][lid]["prompt"]
        if text != f"{pre} {light} {post}":
            raise ValueError(f"{lid}: the frozen prompt is not its sections joined")
        out[lid] = {"prefix": pre, "lighting": light, "suffix": post}
    if out["MP-G01"]["prefix"] != out["MP-G02"]["prefix"] or out["MP-G01"]["suffix"] != out["MP-G02"]["suffix"]:
        raise ValueError("the text before or after the lighting section differs between the two prompts")
    if out["MP-G01"]["lighting"] == out["MP-G02"]["lighting"]:
        raise ValueError("the lighting sections do not differ")
    return {"prefix_sha256": digest(out["MP-G01"]["prefix"]), "prefix_chars": len(out["MP-G01"]["prefix"]),
            "suffix_sha256": digest(out["MP-G01"]["suffix"]), "suffix_chars": len(out["MP-G01"]["suffix"]),
            "lighting_sha256": {lid: digest(v["lighting"]) for lid, v in out.items()},
            "lighting_text": {lid: v["lighting"] for lid, v in out.items()},
            "result": "identical text before and after the lighting section; only the lighting section differs"}


def approval_language(freeze, pair_doc):
    p, a, sc = freeze["prompts"], pair_doc["proposed_records"], pair_doc["proposed_scenes"]
    return {
        "final_prompt_approval": (
            "Final prompt approval (#239): I give final approval to the frozen MarketPASS prompt pair for private calibration only: MP-G01 dusk "
            f"sha256 {p['MP-G01']['prompt_sha256']} and MP-G02 daylight sha256 {p['MP-G02']['prompt_sha256']} (SHA-256 of each prompt encoded "
            "as a JSON string), shared specification sha256 "
            f"{freeze['shared_specification_sha256']}, freeze candidate sha256 {freeze['freeze_candidate_sha256']}. This is not authorization for "
            "generation, spend, provider dispatch, hosted migration, deployment or activation."),
        "record_adoption": (
            "Record adoption (#239): I adopt these re-derived and proposed calibration records, all with the dry light-grey concrete apron "
            "(comment 7858510008), as the active calibration records: MP-G01 1920x1080 primary "
            f"{a['MP-G01-desktop']['primary']} and right {a['MP-G01-desktop']['right']}; MP-G01 2560x1440 primary {a['MP-G01']['primary']} and "
            f"right {a['MP-G01']['right']}; MP-G02 2560x1440 primary {a['MP-G02']['primary']} and right {a['MP-G02']['right']}. The MP-G02 "
            "1920x1080 records and every destination canvas stay unchanged. This is not V7, spend, generation or production authorization."),
        "v7": (
            "V7 (#239): As the registry owner I authorize the MP-G01 2560x1440 scene digests primary "
            f"{sc['MP-G01']['primary']} (record {a['MP-G01']['primary']}) and right {sc['MP-G01']['right']} (record "
            f"{a['MP-G01']['right']}) for one private calibration candidate only. This is not authorization for spend, dispatch, deployment, "
            "activation or any deliverable."),
        "how_to_post": ["post each statement as its own new comment on #239, word for word; the in-principle comment 7871693720 never counts",
                        "posting order: (1) record adoption; (2) a reviewed commit re-points the active records if needed, which does not change "
                        "the freeze digest; (3) final prompt approval naming the current freeze digest; (4) the approval is recorded through "
                        "calibration_prompt.py --final-approval-comment <id> --final-approval-quote <text> --approved-freeze-sha256 <digest> by "
                        "reviewed commit, which refuses any freeze digest but the candidate's own, and the calibration plan is rebuilt; (5) V7 and "
                        "the remaining gates; (6) Ken authorizes the rebuilt plan last",
                        "every statement names the digests above; if any digest changes before a statement is posted, regenerate this packet and "
                        "post the regenerated statement",
                        "V7 is recorded under Ken's registered owner account once accounts exist; the comment is the decision it cites",
                        "the adoption statement names the re-derived MP-G01 records (dry concrete); the active MP-G01 desktop records "
                        "f8a86c99... and a9e07045... stay active until it is posted and recorded, and no record is re-pointed before then",
                        f"prompt digests: {DIGEST_DEFINITION}; recompute with: {RECOMPUTE}"],
    }


def build():
    freeze, pair, spec, records = load(CP.FREEZE_OUT), load(CP.PAIR_OUT), load(B.SPEC_OUT), load(HP.JSON_OUT)
    proof = split_on_lighting(freeze, spec)
    body = {
        "digest_definition": DIGEST_DEFINITION, "recompute_command": RECOMPUTE,
        "schema": SCHEMA, "issue": 239, "status": STATUS, "accepted": False, "adopted": False, "v7": None,
        "prompts": {lid: {"variant": freeze["prompts"][lid]["variant"], "prompt_sha256": freeze["prompts"][lid]["prompt_sha256"],
                          "chars": len(freeze["prompts"][lid]["prompt"]), "prompt": freeze["prompts"][lid]["prompt"]} for lid in ("MP-G01", "MP-G02")},
        "freeze_candidate": {"file": rel(CP.FREEZE_OUT), "freeze_candidate_sha256": freeze["freeze_candidate_sha256"], "status": freeze["status"],
                             "shared_specification_sha256": freeze["shared_specification_sha256"], "in_principle_decision": freeze["decision"]},
        "architecture_identical_proof": {"string_split": proof, "sections": pair["sections"], "pair_problems": pair["pair_problems"],
                                         "pair_sha256": pair["pair_sha256"], "shared_sections_sha256": pair["shared_sections_sha256"],
                                         "only_differing_section": pair["only_differing_section"],
                                         "camera_records_identical": all(x["camera_solution_identical"] and x["building_identical"]
                                                                         for x in records["hidpi_pair_identity"])},
        "lens_shift": {k: freeze["lens_shift_authority"][k] for k in ("shift_y", "horizon_y_norm", "pitch_deg", "roll_deg", "relation")},
        "proposed_calibration_records": {"file": rel(HP.JSON_OUT), "hidpi_pair_sha256": records["hidpi_pair_sha256"],
                                         "proposed": records["proposed_records"], "proposed_scenes": records["proposed_scenes"],
                                         "active_desktop": records["active_records"],
                                         "mp_g01_ground_transition": records["mp_g01_ground_transition"]["records"],
                                         "status": records["status"], "engineering": records["engineering"]},
        "independent_review_requirements": [
            "a registered reviewer who is neither the generator nor the owner recomputes both prompt digests from the committed freeze candidate; "
            f"{DIGEST_DEFINITION}; command: {RECOMPUTE}",
            "the reviewer confirms the text before and after the lighting section is identical and the lighting sections stay in the allowed vocabulary",
            "the reviewer reproduces the adopted calibration records from the authoritative scene (V6) and confirms camera 0.65 m, 70 mm, 38 deg, "
            "pitch 0, roll 0, straight wheels, horizon 55.8 percent (shift_y +0.058), 56 percent primary vehicle width",
            "after generation, the reviewer measures the real MP-G01/MP-G02 pair with the pair-geometry check (horizon, roofline, facade ends, mullions, "
            "canopy and sign zones within tolerance) and certifies the exact image digests; no tolerance is lowered",
            "the reviewer confirms no generated lettering or logo; the official logo is placed after generation only",
        ],
        "approval_language": approval_language(freeze, records),
        "standing": "owner review packet only; the status stays pending until Ken posts the statements; nothing is fabricated or recorded here",
    }
    body["packet_sha256"] = digest(body)
    return body


def markdown(b):
    a = b["approval_language"]
    out = ["# MarketPASS final prompt acceptance packet (pending)", "", f"Status: {b['status']}.", "",
           "## Prompts", ""]
    for lid, p in b["prompts"].items():
        out += [f"### {lid} ({p['variant']}), sha256 `{p['prompt_sha256']}`", "", "```", p["prompt"], "```", ""]
    s = b["architecture_identical_proof"]["string_split"]
    out += ["## Only lighting differs", "",
            f"- Shared text before the lighting section: {s['prefix_chars']} chars, sha256 `{s['prefix_sha256']}`.",
            f"- Shared text after it: {s['suffix_chars']} chars, sha256 `{s['suffix_sha256']}`.",
            f"- Lighting sections: MP-G01 `{s['lighting_sha256']['MP-G01'][:12]}`, MP-G02 `{s['lighting_sha256']['MP-G02'][:12]}`.",
            f"- Pair `{b['architecture_identical_proof']['pair_sha256'][:12]}`: problems {b['architecture_identical_proof']['pair_problems'] or 'none'}; "
            f"camera and building identical in the records: {b['architecture_identical_proof']['camera_records_identical']}.", "",
            "## Proposed 2560x1440 calibration records (inactive)", ""]
    act = b["proposed_calibration_records"]["active_desktop"]
    for lid, by in b["proposed_calibration_records"]["proposed"].items():
        for pl, d in by.items():
            out.append(f"- {lid} {pl}: `{d}` (active 1920x1080 record today `{act[lid.replace('-desktop', '')][pl]}`)")
    out += ["", "MP-G01 old to new (ground decision 7858510008; geometry, camera and reprojection unchanged):", "",
            "| Record | Previous | Re-derived | Geometry unchanged |", "|---|---|---|---|"]
    out += [f"| MP-G01 {t['canvas']} {t['placement']} | `{t['previous'][:12]}` | `{t['rederived'][:12]}` | {t['unchanged']} |"
            for t in b["proposed_calibration_records"]["mp_g01_ground_transition"]]
    out += ["", "## Independent review requirements", ""] + [f"- {r}" for r in b["independent_review_requirements"]]
    out += ["", "## Exact statements for Ken to post (each as its own comment on #239)", "",
            "Final prompt approval:", "", "> " + a["final_prompt_approval"], "", "Record adoption:", "", "> " + a["record_adoption"], "",
            "V7:", "", "> " + a["v7"], ""] + [f"- {x}" for x in a["how_to_post"]] + ["", f"Packet digest `{b['packet_sha256'][:12]}`.", ""]
    return "\n".join(out)


def main(argv=None):
    b = build()
    write(JSON_OUT, b)
    write(MD_OUT, markdown(b))
    print(f"final prompt acceptance packet {b['packet_sha256'][:12]}: {STATUS}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

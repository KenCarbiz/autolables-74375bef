"""Re-check the two pilot vehicles' OEM evidence with what is available now.

Offline checks (run anywhere, CI included): VIN check digit and model-year
code against the printed title, the printed price arithmetic, the structural
reading of the INFINITI MDL/OPT strings, and agreement between each intake and
the third-party decodes it records. Document checks (only where the original
PDF is supplied, since originals are not committed): the file digest matches
the intake, and for the Hyundai label, whose PDF has a text layer, a fresh
parse of the document agrees with every transcribed field.

Nothing here can set or confirm a code that no OEM document prints. What
stays open is listed per vehicle as external evidence still needed.
"""
import argparse
import hashlib
import json
import sys
from decimal import Decimal
from pathlib import Path

from generation_batch_plan import canonical_digest
from oem_sticker_decoder import parse_hyundai, parse_infiniti, text_from_pdf, vin_check_digit, vin_model_year

HERE = Path(__file__).resolve().parent
INTAKES = {"qx60": HERE / "evidence" / "infiniti-2027-qx60-5N1AL1F83VC332112.intake.json",
           "tucson": HERE / "evidence" / "hyundai-2026-tucson-5NMJECDE8TH818500.intake.json"}
OUT = HERE / "out" / "pilot-evidence-validation-v1.json"

# Public sources searched on 2026-12-16 for the two open questions. None is an
# OEM document that prints a code; they are recorded so the search is not
# repeated and nothing from them is promoted to a code.
SEARCHED = {
    "qx60": [{"source": "infinitiusa.com 2027 QX60 exterior page", "finding": "lists premium paints with a footnote, no option codes or prices"},
             {"source": "dealer listing of another 2027 QX60 LUXE AWD Radiant White/Graphite (Cars.com via DealerRater)",
              "finding": "MSRP $62,540, equal to this sticker's total, consistent with the $900 premium paint line; third-party, not an OEM document"}],
    "tucson": [{"source": "hyundaiusa.com and third-party colour guides", "finding": "name Phantom Black for the 2026 Tucson without an OEM paint code"},
               {"source": "touch-up paint retailers", "finding": "list 9417 and S3 for Phantom Black; retailer numbers and aliases, not OEM codes"}],
}


def _d(x):
    return Decimal(str(x))


def _vin_checks(vin, title_year):
    return {"check_digit": vin_check_digit(vin) == vin[8], "model_year_code_matches_title": vin_model_year(vin) == title_year}


def check_qx60(intake):
    t, derived = intake["transcription"], intake["derived_without_catalog"]
    year = int(t["title"].split()[0])
    total = _d(t["msrp_base_usd"]) + sum(_d(o["usd"]) for o in t["options"]) + _d(t["destination_usd"])
    # The DBS print has no text layer, so the transcribed cells are re-read with
    # the same parser that reads text-layer prints, cell by cell.
    cells = "\t".join([t["title"], "VIN: " + t["vin"], "MDL: " + t["mdl"], "OPT: " + t["opt"],
                       "EXT: " + t["ext"], "INT: " + t["int"]]) + "\n"
    parsed = parse_infiniti(cells)
    structural = {"parser_problems": parsed["problems"],
                  "model_code": parsed["model_code"] == derived["mdl_parts"]["model_code_candidate"],
                  "serial_is_vin_tail": parsed["serial"] == t["vin"][-6:] == derived["mdl_parts"]["serial"],
                  "paint_code": parsed["paint_code"] == derived["mdl_parts"]["paint_code_candidate"],
                  "option_tokens": parsed["option_tokens"] == derived["opt_tokens"],
                  "premium_paint_option_in_opt": "E09" in (parsed["option_tokens"] or []) and any(o["name"] == "PREMIUM PAINT" for o in t["options"])}
    return {"vin": {**_vin_checks(t["vin"], year)},
            "price_arithmetic": {"computed_total": str(total), "printed_total": str(_d(t["total_usd"])), "adds_up": total == _d(t["total_usd"])},
            "structural_reading": structural,
            "third_party": {"agrees": intake["cross_check_against_hosted_provider_decode"]["agrees"],
                            "disagrees": intake["cross_check_against_hosted_provider_decode"]["disagrees"],
                            "standing": "the OEM print governs; a third-party decode never sets a code"}}


def check_tucson(intake):
    t = intake["transcription"]
    year = int(t["title"].split()[0])
    total = _d(t["msrp_base_usd"]) + sum(_d(o["usd"]) for o in t["added_features"]) + _d(t["freight_usd"])
    neo = intake["third_party_decodes"][0]
    return {"vin": {**_vin_checks(t["vin"], year), "model_year_code": t["vin"][9] == t["vin_model_year_char"]},
            "price_arithmetic": {"computed_total": str(total), "printed_total": str(_d(t["total_usd"])), "adds_up": total == _d(t["total_usd"])},
            "paint": {"printed_name": t["ext"], "printed_code": None,
                      "third_party": {"code": neo["code"], "name": neo["name"], "confidence": neo["confidence"],
                                      "name_matches_print": neo["name"].upper() == t["ext"]},
                      "standing": "unverified: no OEM document for this VIN prints a paint code"}}


def recheck_document(key, intake, path):
    data = Path(path).read_bytes()
    out = {"digest_matches_intake": hashlib.sha256(data).hexdigest() == intake["document"]["sha256"],
           "bytes_match_intake": len(data) == intake["document"]["bytes"]}
    if key == "tucson":
        t = intake["transcription"]
        p = parse_hyundai(text_from_pdf(path))
        fields = {"vin": p["vin"] == t["vin"], "model": p["model_code"] == t["model"],
                  "exterior": p["exterior_name"] == t["ext"], "interior": p["interior_name"] == t["int_seat"],
                  "port_of_entry": p["port_of_entry"] == t["port_of_entry"],
                  "added_features": [(a["name"], _d(a["usd"])) for a in p["added_features"]]
                  == [(a["name"], _d(a["usd"])) for a in t["added_features"]],
                  "base": p["pricing"] is not None and _d(p["pricing"]["base_msrp"]) == _d(t["msrp_base_usd"]),
                  "freight": p["pricing"] is not None and _d(p["pricing"]["freight"]) == _d(t["freight_usd"]),
                  "total": p["pricing"] is not None and _d(p["pricing"]["total"]) == _d(t["total_usd"])}
        out.update(fresh_parse_problems=p["problems"], fresh_parse_agrees=fields)
    else:
        out["fresh_parse"] = "not possible: image-only DBS print; the transcription is re-read structurally offline"
    return out


STILL_NEEDED = {
    "qx60": ["2027 QX60 order guide: meanings of 84217, QBE, G, C03, M92, B10, E09, L11, S55 and the wheel and powertrain codes",
             "the order guide or an INFINITI price list to settle E09 ($900 printed) against the hosted decode's E10 ($695)",
             "independent reviewer confirms the transcription against the original PDF"],
    "tucson": ["driver door-jamb paint label photo of 5NMJECDE8TH818500 (or the Hyundai build record) for the OEM paint code",
               "2026 Tucson order guide: TC7AAL9AWDAS, paint, interior, wheel and powertrain codes",
               "independent reviewer confirms the transcription against the original PDF"],
}


def offline():
    intakes = {k: json.loads(p.read_text()) for k, p in INTAKES.items()}
    body = {"schema": "mp-pilot-evidence-validation-v1", "checked": "2026-12-16",
            "vehicles": {"qx60": check_qx60(intakes["qx60"]), "tucson": check_tucson(intakes["tucson"])},
            "public_sources_searched": SEARCHED, "external_evidence_still_needed": STILL_NEEDED,
            "intake_sha256": {k: canonical_digest(v) for k, v in intakes.items()}}
    return {**body, "offline_sha256": canonical_digest(body)}


def failures(report):
    bad = []
    for key, v in report["vehicles"].items():
        if not all(v["vin"].values()):
            bad.append(key + ": vin")
        if not v["price_arithmetic"]["adds_up"]:
            bad.append(key + ": price arithmetic")
    s = report["vehicles"]["qx60"]["structural_reading"]
    if s["parser_problems"] or not all(x for k, x in s.items() if k != "parser_problems"):
        bad.append("qx60: structural reading")
    return bad


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--qx60-pdf")
    ap.add_argument("--tucson-pdf")
    a = ap.parse_args(argv)
    report = {"offline": offline(), "document_recheck": {}}
    intakes = {k: json.loads(p.read_text()) for k, p in INTAKES.items()}
    for key, path in (("qx60", a.qx60_pdf), ("tucson", a.tucson_pdf)):
        if path:
            report["document_recheck"][key] = recheck_document(key, intakes[key], path)
    bad = failures(report["offline"])
    for key, r in report["document_recheck"].items():
        if not r["digest_matches_intake"] or not r["bytes_match_intake"]:
            bad.append(key + ": document digest")
        if r.get("fresh_parse_problems") or not all(r.get("fresh_parse_agrees", {"x": True}).values()):
            bad.append(key + ": fresh parse")
    OUT.parent.mkdir(exist_ok=True)
    if report["document_recheck"]:
        OUT.write_text(json.dumps(report, indent=1, sort_keys=True) + "\n")
    print(json.dumps({"offline_sha256": report["offline"]["offline_sha256"], "documents": sorted(report["document_recheck"]),
                      "failures": bad}))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())

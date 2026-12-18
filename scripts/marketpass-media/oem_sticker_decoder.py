"""Read the identity block of an OEM window sticker (INFINITI DBS print or
Hyundai Motor America label) from its text, check it against the VIN, and
reconcile it with the research candidate registry.

Only values the label prints are returned and identifiers are kept verbatim.
The INFINITI DBS identity block "MDL: <model>-<serial> <paint>-<trim>" is an
observed layout: its serial is checked against the last six VIN characters on
every label, and a label that does not match the layout is reported, not
guessed. Hyundai MODEL fields are never split. Malformed or conflicting
printing is reported as a problem rather than repaired. Candidate matches are
agreement or conflict only and never upgrade a candidate: certification stays
with the reviewed order-guide catalog in oem_configuration_evidence.
"""
import html
import json
import re
import subprocess
import sys
from decimal import Decimal
from pathlib import Path

from oem_configuration_evidence import vin_check_digit, vin_model_year

CANDIDATES = Path(__file__).with_name("oem-model-code-candidates-v1.json")
VIN_RE = re.compile(r"\bVIN:?[ \t]*([A-HJ-NPR-Z0-9]{17})\b")
MONEY = r"\$[ ]*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)\.[0-9]{2})"
CAPS = r"([A-Z0-9][A-Z0-9 /&.-]*?)"
CELL_END = r"(?=\t|\n|$)"
WORD = re.compile(r'<word xMin="([0-9.]+)" yMin="([0-9.]+)" xMax="([0-9.]+)" yMax="([0-9.]+)">([^<]*)</word>')


def lines_from_words(words, row_tolerance=3.0, cell_gap=20.0):
    """Rebuild printed rows from word boxes (x0, y0, x1, y1, text): words whose
    vertical centres are within row_tolerance points share a row; a horizontal
    gap wider than cell_gap starts a new tab-separated cell. A label and the
    value printed beside it therefore land on one row, in adjacent cells."""
    rows = []
    for w in sorted(words, key=lambda w: ((w[1] + w[3]) / 2, w[0])):
        yc = (w[1] + w[3]) / 2
        if rows and abs(rows[-1][0] - yc) <= row_tolerance:
            rows[-1][1].append(w)
        else:
            rows.append([yc, [w]])
    out = []
    for _, ws in rows:
        ws.sort(key=lambda w: w[0])
        line, prev = "", None
        for w in ws:
            line += ("" if prev is None else "\t" if w[0] - prev > cell_gap else " ") + w[4]
            prev = w[2]
        out.append(line)
    return "\n".join(out)


def text_from_pdf(path):
    """Row text of a PDF with a text layer (Hyundai labels). Image-only prints
    (INFINITI DBS) have none and are transcribed instead."""
    raw = subprocess.run(["pdftotext", "-bbox", str(path), "-"], check=True, capture_output=True, text=True).stdout
    words = [(float(a), float(b), float(c), float(d), html.unescape(t)) for a, b, c, d, t in WORD.findall(raw)]
    if not words:
        raise ValueError("no text layer: transcribe the label")
    return lines_from_words(words)


def _money(s):
    return Decimal(s.replace(",", ""))


def _one(name, pattern, text, problems, flags=0):
    found = {m.group(1).strip() if m.lastindex == 1 else tuple(g.strip() for g in m.groups())
             for m in re.finditer(pattern, text, flags)}
    if len(found) > 1:
        problems.append("conflicting-" + name)
        return None
    return next(iter(found), None)


def _vin(text, problems):
    vins = {m.group(1) for m in VIN_RE.finditer(text)}
    if len(vins) != 1:
        problems.append("vin-missing" if not vins else "vin-conflict")
        return None
    vin = vins.pop()
    if vin_check_digit(vin) != vin[8]:
        problems.append("vin-check-digit")
    try:
        vin_model_year(vin)
    except ValueError:
        problems.append("vin-year-code")
        return None
    return vin


def parse_infiniti(text):
    problems = []
    vin = _vin(text, problems)
    # DBS prints each label and its value in one cell, so a value never comes from another cell.
    title = _one("title", r"\b(20[0-9]{2}(?:\.5)?) INFINITI (QX[0-9]{2}) ([A-Z]+) (AWD|FWD|4WD|2WD)" + CELL_END, text, problems)
    mdl = _one("mdl", r"MDL:[ ]*([0-9]{5})-([0-9]{6}) ([A-Z0-9]{3})-([A-Z0-9]{1,2})" + CELL_END, text, problems)
    opt = _one("opt", r"OPT:[ ]*([A-Z0-9-]+)" + CELL_END, text, problems)
    ext = _one("ext", r"EXT:[ ]*([A-Z][A-Z /]*?)[ ]*" + CELL_END, text, problems)
    interior = _one("int", r"INT:[ ]*([A-Z][A-Z /]*?)[ ]*" + CELL_END, text, problems)
    out = {"oem": "infiniti", "vin": vin, "title": None, "model_code": None, "serial": None, "paint_code": None,
           "interior_code": None, "exterior_name": ext, "interior_name": interior, "option_string": opt,
           "option_tokens": None, "midyear_marker": bool(re.search(r"MID-?YEAR CHANGE", text)), "problems": problems}
    if title is None:
        problems.append("title-missing")
    else:
        out["title"] = {"model_year": title[0], "model": title[1], "trim": title[2], "drivetrain": title[3]}
        if vin and vin_model_year(vin) != int(title[0][:4]):
            problems.append("vin-year-mismatch")
    if mdl is None:
        problems.append("mdl-missing")
    else:
        out.update(model_code=mdl[0], serial=mdl[1], paint_code=mdl[2], interior_code=mdl[3])
        if vin and vin[-6:] != mdl[1]:
            problems.append("mdl-serial-not-vin")
    if opt is not None:
        prefix, _, body = opt.rpartition("-")
        tokens = [body[i:i + 3] for i in range(0, len(body), 3)]
        if not body or len(body) % 3 or not all(re.fullmatch(r"[A-Z][0-9]{2}", t) for t in tokens):
            problems.append("option-string-unparsed")
        else:
            out["option_tokens"] = tokens
            out["option_prefix"] = prefix or None
    return out


def parse_hyundai(text):
    problems = []
    vin = _vin(text, problems)
    # A Hyundai value sits in the cell after its label and is printed in capitals;
    # the neighbouring rating and equipment columns are mixed case, so an empty
    # value cannot borrow them. A MODEL field always mixes letters and digits.
    title = _one("title", r"(?:^|\t)(20[0-9]{2}) ([A-Z0-9][A-Z0-9 ]*?) (AWD|FWD|RWD)" + CELL_END, text, problems, re.M)
    model = _one("model", r"\bMODEL:[ \t]*((?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,20})" + CELL_END, text, problems)
    ext = _one("exterior", r"EXTERIOR COLOR:[ \t]*" + CAPS + "[ ]*" + CELL_END, text, problems)
    interior = _one("interior", r"INTERIOR/SEAT COLOR:[ \t]*" + CAPS + "[ ]*" + CELL_END, text, problems)
    port = _one("port", r"PORT OF ENTRY:[ \t]*([A-Z]{2})" + CELL_END, text, problems)
    base = _one("base-msrp", r"Manufacturer's Suggested Retail Price:[ \t]*" + MONEY + CELL_END, text, problems)
    freight = _one("freight", r"Inland Freight & Handling ?:[ \t]*" + MONEY + CELL_END, text, problems)
    total = _one("total", r"Total Price ?:[ \t]*" + MONEY + CELL_END, text, problems)
    # Priced accessories are read only between the ADDED FEATURES heading and the freight line.
    start, end = text.find("ADDED FEATURES:"), text.find("Inland Freight")
    block = text[start:end] if 0 <= start < end else ""
    added = [(m.group(1).strip(), _money(m.group(2)))
             for m in re.finditer(r"(?:^|\t)\*([^\t\n$]+?)[ \t]+" + MONEY + CELL_END, block, re.M)]
    if start < 0 and re.search(r"(?:^|\t)\*[^\t\n$]+?[ \t]+" + MONEY, text, re.M):
        problems.append("added-features-heading-missing")
    out = {"oem": "hyundai", "vin": vin, "title": None, "model_code": model, "exterior_name": ext, "interior_name": interior,
           "port_of_entry": port, "added_features": [{"name": n, "usd": str(p)} for n, p in added],
           "pricing": None, "problems": problems}
    if title is None:
        problems.append("title-missing")
    else:
        out["title"] = {"model_year": title[0], "name": title[1], "drivetrain": title[2]}
        if vin and vin_model_year(vin) != int(title[0]):
            problems.append("vin-year-mismatch")
    if model is None:
        problems.append("model-field-missing")
    if None in (base, freight, total):
        problems.append("pricing-incomplete")
    else:
        b, f, t = _money(base), _money(freight), _money(total)
        out["pricing"] = {"base_msrp": str(b), "freight": str(f), "total": str(t)}
        if b + sum(p for _, p in added) + f != t:
            problems.append("pricing-does-not-add-up")
    return out


RESEARCH_STATUSES = {"researched-candidate", "oem-evidence-received"}
SCOPES = {"us-research", "unverified", "international-only"}


def load_candidates(path=CANDIDATES):
    """The research registry, validated so that no entry can claim more than
    research standing: no certification, no U.S. production authorization."""
    d = json.loads(Path(path).read_text())
    if d.get("schema") != "mp-oem-model-code-candidates-v1" or d.get("certified") is not False or d.get("production_eligible") is not False:
        raise ValueError("candidate registry invalid")
    out = {}
    for o in d["oems"]:
        if o["oem"] in out:
            raise ValueError("duplicate oem")
        codes = [e["code"] for e in o["model_codes"]]
        if len(codes) != len(set(codes)) or any(e["status"] not in RESEARCH_STATUSES for e in o["model_codes"]):
            raise ValueError("model code entries beyond research standing or duplicated")
        paints = [p["code"] for p in o.get("paints", [])]
        if len(paints) != len(set(paints)):
            raise ValueError("duplicate paint code")
        for p in o.get("paints", []):
            if p.get("status", "researched-candidate") not in RESEARCH_STATUSES:
                raise ValueError("paint beyond research standing: " + p["code"])
            if o["oem"] == "hyundai":
                if p["us_production_authorized"] is not False or p["market_scope"] not in SCOPES or p["trim_eligibility"] != "unestablished":
                    raise ValueError("paint authorization claimed: " + p["code"])
                if (p["paint_kind"] == "two-tone-combination") != isinstance(p["roof_treatment"], dict):
                    raise ValueError("two-tone roof treatment: " + p["code"])
        out[o["oem"]] = o
    return out


def reconcile(decoded, candidates):
    """Agreement or conflict per field against the research candidates."""
    reg = candidates.get(decoded["oem"])
    result = {"model_code": "no-candidate", "fields": {}, "paint": None, "options": [], "status": None}
    hits = [e for e in reg["model_codes"] if e["code"] == decoded["model_code"]] if reg else []
    if hits:
        e = hits[0]
        result["model_code"] = e["status"]
        t = decoded["title"] or {}
        if decoded["oem"] == "infiniti":
            pairs = {"model": (t.get("model"), e["model"]), "trim": (t.get("trim"), e["trim"]),
                     "drivetrain": (t.get("drivetrain"), e["drivetrain"])}
        else:
            name = " ".join((t.get("name") or "").casefold().split())
            pairs = {"title": (name, " ".join((e["model_family"] + " " + e["trim"]).casefold().split())),
                     "drivetrain": (t.get("drivetrain"), e["drivetrain"])}
        for k, (printed, cand) in pairs.items():
            result["fields"][k] = "not-in-candidate" if cand is None else ("agrees" if printed == cand else "conflict")
        if t.get("model_year") and e["legal_model_year"] != int(t["model_year"][:4]):
            result["fields"]["model_year"] = "conflict"
    if decoded["oem"] == "infiniti" and decoded.get("paint_code") and reg:
        p = [x for x in reg["paints"] if x["code"] == decoded["paint_code"]]
        if not p:
            result["paint"] = "no-candidate"
        else:
            result["paint"] = "agrees" if (decoded["exterior_name"] or "").casefold() == p[0]["name"].casefold() else "conflict"
    if decoded.get("option_tokens") and reg:
        known = {o["code"]: o["observed_description"] for o in reg.get("options", [])}
        result["options"] = [{"code": c, "candidate_description": known.get(c)} for c in decoded["option_tokens"]]
    conflict = any(v == "conflict" for v in result["fields"].values()) or result["paint"] == "conflict"
    result["status"] = "evidence-problem" if decoded["problems"] else "conflict-hold" if conflict else "consistent-unverified"
    return result


def paint_eligibility(candidates, oem, model_family, trim, paint_code):
    """Research view for reviewers. Never makes a paint eligible for generation:
    only a reviewed order-guide catalog listing the code for the trim does."""
    reg = candidates.get(oem) or {}
    p = next((x for x in reg.get("paints", []) if x["code"] == paint_code), None)
    if p is None:
        status = "unknown-code"
    elif p.get("market_scope") == "international-only":
        status = "international-only"
    elif p.get("market_scope") == "unverified":
        status = "unverified-code"
    elif model_family in p.get("model_family_candidates", []):
        status = "research-candidate-for-family"
    else:
        status = "not-listed-for-family"
    return {"oem": oem, "model_family": model_family, "trim": trim, "paint_code": paint_code, "status": status,
            "trim_eligibility": "unestablished", "eligible_for_generation": False}


def printed_claims(decoded, source_id):
    """Bundle claims for oem_configuration_evidence: only what the label prints.
    A Hyundai label prints no paint, trim or model split, so none is claimed. A
    title year printed as a half year (2027.5) is claimed as that production
    revision; a bare MID-YEAR CHANGE marker is reported for review, never
    turned into a revision claim."""
    if decoded["problems"]:
        raise ValueError("label has problems: " + ", ".join(decoded["problems"]))
    t = decoded["title"]
    claims = [("oem", decoded["oem"], "make"), ("model_year", int(t["model_year"][:4]), "title"),
              ("drivetrain", t["drivetrain"], "title")]
    if t["model_year"].endswith(".5"):
        claims.append(("production_revision", t["model_year"], "title"))
    if decoded["oem"] == "infiniti":
        claims += [("model", t["model"], "title"), ("trim", t["trim"], "title"),
                   ("oem_configuration_code", decoded["model_code"], "MDL"), ("paint_code", decoded["paint_code"], "MDL")]
    else:
        claims += [("oem_configuration_code", decoded["model_code"], "MODEL")]
    return [{"field": f, "value": v, "source": source_id, "locator": "window-sticker:" + loc} for f, v, loc in claims]


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 2 or argv[0] not in ("infiniti", "hyundai"):
        print("usage: oem_sticker_decoder.py infiniti|hyundai <label.pdf or transcribed label.txt>", file=sys.stderr)
        return 2
    text = text_from_pdf(argv[1]) if argv[1].lower().endswith(".pdf") else Path(argv[1]).read_text()
    decoded = (parse_infiniti if argv[0] == "infiniti" else parse_hyundai)(text)
    print(json.dumps({"decoded": decoded, "reconciliation": reconcile(decoded, load_candidates())}, indent=1, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""Checker for provider-confirmation-v1.json: the web-verified OpenAI facts must agree with the repository's own provider rules.

Reads the evidence file, refuses any key or secret shape, refuses any claim of authorization, requires every source to be
an official OpenAI documentation URL, and recomputes the size checks and the per-attempt estimate through the provider
profile (Node) so the recorded facts cannot drift from the code. It makes no network call and never reads a credential.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
EVIDENCE = HERE / "provider-confirmation-v1.json"
PRICE_EVIDENCE = HERE / "provider-price-evidence-v1.json"
PROVIDER = REPO / "services" / "marketpass-generation-providers" / "openai-image-provider.mjs"
STATUS = "web-verified, owner confirmation in his OpenAI account still required"
HOSTS = ("https://developers.openai.com/", "https://help.openai.com/", "https://platform.openai.com/")
SECRET = re.compile(r"sk-[A-Za-z0-9_-]{16,}|sk-proj-|Bearer\s+[A-Za-z0-9._-]{20,}|org-[A-Za-z0-9]{16,}|proj_[A-Za-z0-9]{16,}|OPENAI_API_KEY\s*[=:]\s*\S|api[_-]?key[\"']?\s*[:=]\s*[\"'][A-Za-z0-9_-]{20,}[\"']", re.I)


def node(queries):
    """Run every query [expression, argument] through the provider profile in one Node process; the expression sees P and a."""
    src = ("import * as P from " + json.dumps(PROVIDER.as_uri()) + ";const q=JSON.parse(process.argv[1]);"
           "console.log(JSON.stringify(q.map(([e,a])=>new Function('P','a','return ('+e+')')(P,a))));")
    r = subprocess.run(["node", "--input-type=module", "-e", src, json.dumps(queries)], capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def check(doc=None, price_evidence=None, runner=node):
    d = json.loads(EVIDENCE.read_text()) if doc is None else doc
    pe = json.loads(PRICE_EVIDENCE.read_text()) if price_evidence is None else price_evidence
    problems = []
    if d.get("schema") != "mp-provider-confirmation-v1":
        problems.append("schema")
    if d.get("status") != STATUS:
        problems.append("status must be exactly: " + STATUS)
    if d.get("authorizes_spend") is not False or d.get("authorizes_dispatch") is not False:
        problems.append("the file must not authorize spend or dispatch")
    if SECRET.search(json.dumps(d)):
        problems.append("a key, secret or account identifier shape appears in the file")
    ids = set()
    for s in d.get("sources", []):
        ids.add(s.get("id"))
        if not str(s.get("url", "")).startswith(HOSTS):
            problems.append("source is not an official OpenAI documentation URL: " + str(s.get("url")))
    for sec in ("pricing_usd_per_million_tokens", "size_rules", "quality", "rate_limits", "project_controls"):
        for ref in d.get(sec, {}).get("source", []):
            if ref not in ids:
                problems.append(f"{sec} cites an unlisted source {ref}")
    std = d["pricing_usd_per_million_tokens"]["standard"]
    rates = ("image_input", "image_cached_input", "image_output", "text_input", "text_cached_input")
    prior = next(r for r in pe["retrievals"] if r["url"].endswith("/pricing"))["facts"]["standard"]
    if {k: std[k] for k in rates} != {k: prior[k] for k in rates}:
        problems.append("recorded standard rates differ from provider-price-evidence-v1.json")
    sr, ce = d["size_rules"], d["cost_comparison"]
    est = ce["repository_estimate_cents_per_2560x1440_attempt"]
    models = ("gpt-image-2.5-sunburst-2026-09-08", "gpt-image-2.6-sunburst")
    q = [["P.PRICE_BASIS", None], ["P.MODELS['gpt-image-2.6-sunburst']", None],
         ["P.estimateMaxCents('gpt-image-2.5-sunburst-2026-09-08',2560,1440,1,'high',32000)", None]]
    sizes = [(c, m, *map(int, c["size"].split("x"))) for c in sr["checks"] for m in models]
    q += [["P.checkSize(a[0],a[1],a[2]).ok", [m, w, h]] for _, m, w, h in sizes]
    sens = list(est["reference_count_sensitivity_cents"].items())
    q += [["P.estimateMaxCents('gpt-image-2.5-sunburst-2026-09-08',2560,1440,a,'high',32000)", int(r)] for r, _ in sens]
    ans = runner(q)
    basis, lim, got_est = ans[0], ans[1], ans[2]
    if (std["image_input"], std["image_output"], std["text_input"]) != (basis["imageInputUsdPerMillionTokens"], basis["imageOutputUsdPerMillionTokens"], basis["textInputUsdPerMillionTokens"]):
        problems.append("recorded standard rates differ from the provider profile's PRICE_BASIS")
    for (c, m, w, h), got in zip(sizes, ans[3:3 + len(sizes)]):
        if got is not c[m]:
            problems.append(f"{c['size']} on {m}: recorded {c[m]} but the provider profile says {got}")
    if (lim["multiple"], lim["maxEdge"], lim["minPixels"], lim["maxPixels"], lim["maxRatio"]) != (sr["edge_multiple"], sr["max_edge_px"], sr["min_pixels"], sr["max_pixels"], 3):
        problems.append("recorded size limits differ from the provider profile")
    if got_est != est["value"]:
        problems.append(f"recorded estimate is {est['value']} cents but the code gives {got_est}")
    for (r, cents), got in zip(sens, ans[3 + len(sizes):]):
        if got != cents:
            problems.append(f"sensitivity for {r} references is {cents} but the code gives {got}")
    ceil = ce["planner_ceiling_cents_per_attempt"]
    if ceil["equals_output_tokens_at_30_usd_per_million"] != round(ceil["value"] / 100 / std["image_output"] * 1e6):
        problems.append("the 225-cent ceiling's token equivalent is wrong")
    if not d.get("owner_dashboard_checklist") or not d.get("still_unconfirmed"):
        problems.append("the owner checklist and the unconfirmed list are required")
    if any(m.get("dated_snapshot_documented") is not (m is d["models"]["gpt-image-2.5-sunburst-2026-09-08"]) for m in [d["models"]["gpt-image-2.5-sunburst-2026-09-08"], d["models"]["gpt-image-2.6-sunburst"]]):
        problems.append("only the 2.5 snapshot may be recorded as dated")
    return problems


if __name__ == "__main__":
    p = check()
    print(json.dumps({"problems": p}, indent=1))
    sys.exit(1 if p else 0)

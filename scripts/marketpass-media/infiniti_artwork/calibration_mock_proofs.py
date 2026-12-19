"""Mock-only proofs for the first MP-G01 calibration image: private registration, photorealism QC, original-digest exclusion and
cost reconciliation, run through the existing machinery on synthetic fixtures; the exclusion uses the runner's registration gate.

Every image here is a synthetic gradient made in memory and labelled synthetic; every actor, receipt and price is synthetic.
The proofs reuse the real modules: the commissioning dry run's batch-log verifier and calibration progress, the calibration canvas
authority's classifier and canvas admission, image_qc's duplicate-historical check, the pinned historical digest set with the
transitive lineage gate, and the generation batch planner and reconciler. Nothing is dispatched, charged, stored outside a temporary
directory or written outside out/. A synthetic proof never satisfies a real gate.
"""
import hashlib
import io
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from common import OUT, canonical, digest, write

import calibration_canvas_authority as CA  # noqa: E402
import calibration_runner as CR  # noqa: E402
import commissioning_dry_run as D  # noqa: E402
import generation_batch_plan as GP  # noqa: E402
import image_qc as Q  # noqa: E402
import lineage as LN  # noqa: E402
from historical_set import load_full_historical  # noqa: E402

SCHEMA = "mp-infiniti-calibration-mock-proofs-v1"
PROOFS_OUT = OUT / "calibration-mock-proofs-v1.json"
CANVAS = (2560, 1440)
ITEM = "mp-g01-calibration-primary"
OWNER, REVIEWER, GENERATOR = "synthetic-owner", "synthetic-reviewer", "synthetic-generator"
DAY = "2026-12-18"
PLANNING_CENTS = 225
WORST_CASE_CENTS = 675


def synthetic_image(seed, size=CANVAS):
    """A deterministic synthetic gradient (pure numpy, encoder-independent pixels); never artwork."""
    w, h = size
    y, x = np.mgrid[0:h, 0:w]
    rng = np.random.default_rng(seed)
    a = rng.integers(0, 255, 3)
    arr = np.stack([(x * 255 // w + a[0]) % 256, (y * 255 // h + a[1]) % 256, ((x + y) * 255 // (w + h) + a[2]) % 256], axis=-1).astype(np.uint8)
    return Image.fromarray(arr)


def encode(im, fmt):
    b = io.BytesIO()
    im.save(b, fmt, lossless=True) if fmt == "WEBP" else im.save(b, fmt)
    return b.getvalue()


def sha(b):
    return hashlib.sha256(b).hexdigest()


def log_entry(seq, prev, actor, event, at):
    body = {"seq": seq, "at": at, "actor": actor, "event": event, "prev_sha256": prev}
    return dict(body, sha256=hashlib.sha256(canonical(body).encode("ascii")).hexdigest())


def chain(events):
    prev, out = D.ZERO, []
    for i, (actor, ev) in enumerate(events, 1):
        e = log_entry(i, prev, actor, ev, f"{DAY}T12:{i:02d}:00Z")
        prev = e["sha256"]
        out.append(e)
    return "\n".join(canonical(e) for e in out) + "\n"


def pixels(im):
    """Digest of the decoded RGB pixels: the fixture identity, independent of encoder versions."""
    return sha(im.convert("RGB").tobytes())


def registration_proof(img, webp_png_equal, size):
    log = chain([(OWNER, {"type": "authorize", "item": ITEM, "synthetic": True}),
                 (GENERATOR, {"type": "attempt", "item": ITEM, "attempt": 1, "outcome": "accepted", "image": img, "day": DAY,
                              "canvas": list(CANVAS), "output_class": "calibration-only", "synthetic": True}),
                 (REVIEWER, {"type": "certified", "item": ITEM, "image": img, "synthetic": True}),
                 (OWNER, {"type": "reconciled", "day": DAY, "findings": [], "synthetic": True})])
    progress = D.calibration_progress(D.parse_log(log))
    lines = log.strip().split("\n")
    tampered = lines[1].replace('"attempt":1', '"attempt":2')
    try:
        D.parse_log("\n".join([lines[0], tampered] + lines[2:]) + "\n")
        tamper = "accepted"
    except ValueError as e:
        tamper = "refused: " + str(e)
    readback = {"webp_pixels_equal_png_pixels": webp_png_equal, "size": size}
    cls = CA.classify({"output_class": "calibration-only", "canvas": list(CANVAS), "canvas_authority": "virtual-calibration"})
    disguised = CA.classify({"canvas_authority": "provider-generation", "canvas": list(CANVAS), "destination_profile": "mp-ref02-desktop-hidpi",
                             "calibration_only": False, "owner_approval": True, "independent_certification": True})
    names = {"stored": "stored", "certified": "synthetic_review_event_logged", "reconciled": "reconciled", "approved": "synthetic_owner_event_logged"}
    return {"stored_privately": progress["stored"], "log_progress": {names[k]: progress[k] for k in names},
            "image_pixel_sha256": img, "readback": readback, "tampered_log": tamper,
            "classification": cls, "calibration_canvas_as_destination": disguised,
            "canvas_admission": {"exact": CA.admit_provider_canvas(list(CANVAS), list(CANVAS)), "mismatch": CA.admit_provider_canvas(list(CANVAS), [1920, 1080])},
            "transformation_request": CA.admit_transformation({"method": "resample-0.75"}),
            "holds": progress["stored"] and not progress["approved"] and readback["webp_pixels_equal_png_pixels"] and tamper.startswith("refused")
            and cls["deliverable"] is False and cls["counts_toward_coverage"] is False and disguised["destination_asset"] is False
            and CA.admit_provider_canvas(list(CANVAS), [1920, 1080])["admitted"] is False}


def qc_proof(tmp, candidate_png, historical_like_png, other_png):
    paths = {}
    for n, b in (("candidate.png", candidate_png), ("historical-like.png", historical_like_png), ("other.png", other_png)):
        paths[n] = Path(tmp) / n
        paths[n].write_bytes(b)
    def ph(p):
        with Image.open(p) as im:
            return Q.phash(im)
    base = {"spec": {"native_width": CANVAS[0], "native_height": CANVAS[1]}, "files": {"composite": str(paths["candidate.png"])}}
    distinct = Q.run_check(dict(base, historical_phashes=[ph(paths["other.png"])]), "duplicate_historical")
    near = Q.run_check(dict(base, historical_phashes=[ph(paths["historical-like.png"])]), "duplicate_historical")
    exact = Q.run_check(dict(base, historical_phashes=[ph(paths["other.png"])], historical_sha256=[sha(paths["candidate.png"].read_bytes())]), "duplicate_historical")
    missing = Q.run_check(dict(base), "duplicate_historical")
    human = [{"id": i, "status": "pending-independent-reviewer", "automated": False}
             for i in ("building-perspective", "reflections", "shadows", "native-dimensions", "no-generated-marks")]
    with Image.open(paths["candidate.png"]) as im:
        size_ok = im.size == CANVAS
    return {"automated": {"distinct_from_historical": distinct["status"], "near_duplicate": near["status"], "byte_identical": exact["status"],
                          "no_historical_hashes": missing["status"], "exact_native_size": size_ok},
            "human_photorealism_items": human,
            "overall": "hold: photorealism needs the independent reviewer; automated checks never pass it",
            "holds": distinct["status"] == "pass" and near["status"] == "fail" and exact["status"] == "fail" and missing["status"] == "hold" and size_ok}


def exclusion_proof(candidate_sha):
    hist = load_full_historical()
    receipt = digest({"synthetic-receipt": candidate_sha})
    clean = {candidate_sha: {"origin": "original-provider-generation", "provider_receipt_sha256": receipt}}
    a_hist = sorted(hist)[0]
    derived = {candidate_sha: {"derived_from": [a_hist]}}
    exclusions = {"calibration_only_originals": [candidate_sha], "rule": "a calibration original's digests are never registered as a destination asset",
                  "implementation": "calibration_runner.registration_refusal: the calibration-original exclusion with the pinned historical digest set "
                                    "and the transitive lineage gate"}

    child = digest({"synthetic-resample-0.75-of": candidate_sha})
    descendant = dict(clean, **{child: {"derived_from": [candidate_sha], "transformation": "resample-0.75"}})

    def refusal(d, graph=None, receipts=None):
        return CR.registration_refusal(d, exclusions["calibration_only_originals"], graph, receipts, historical=hist)

    def admissible(d, graph=None, receipts=None):
        return refusal(d, graph, receipts) is None
    child_refusal = refusal(child, descendant, {receipt: candidate_sha})
    return {"historical_set_size": len(hist), "candidate_in_historical_set": candidate_sha in hist,
            "lineage_clean": LN.refusal(candidate_sha, clean, hist, receipts={receipt: candidate_sha}),
            "lineage_without_receipt": LN.refusal(candidate_sha, clean, hist),
            "lineage_from_historical": LN.refusal(candidate_sha, derived, hist),
            "calibration_original_exclusions": exclusions,
            "destination_registration_of_calibration_original": "refused" if not admissible(candidate_sha) else "admitted",
            "descendant_of_calibration_original": {"case": "a resample-0.75 child of the receipted calibration original", "refusal": child_refusal},
            "holds": len(hist) == 716 and candidate_sha not in hist and LN.refusal(candidate_sha, clean, hist, receipts={receipt: candidate_sha}) is None
            and LN.refusal(candidate_sha, clean, hist) is not None and str(LN.refusal(candidate_sha, derived, hist)).startswith("lineage-reaches-historical-artwork")
            and not admissible(candidate_sha) and not admissible(child, descendant, {receipt: candidate_sha})}


def cost_proof(spec_sha256):
    price = {"provider": "synthetic", "model": "synthetic-1", "source_sha256": digest("synthetic-price"), "cents_per_attempt": {"plate": PLANNING_CENTS, "vehicle": 1}}
    auth = {"id": "synthetic-mp-g01-calibration", "kind": "plate", "max_total_cents": WORST_CASE_CENTS, "max_per_attempt_cents": PLANNING_CENTS,
            "max_attempts_per_item": 3, "max_attempts_total": 3, "max_items": 1}
    batch = GP.plan([{"kind": "plate", "id": ITEM, "spec_sha256": spec_sha256, "status": "ready"}], [auth], price)
    keys = batch["items"][0]["dispatch_keys"]
    cases = {"one_attempt_within_estimate": [{"dispatch_key": keys[0], "cents": 180, "settled_via": "completion"}],
             "above_estimate": [{"dispatch_key": keys[0], "cents": PLANNING_CENTS + 40, "settled_via": "completion"}],
             "unplanned_charge": [{"dispatch_key": digest("not-planned"), "cents": 50, "settled_via": "completion"}],
             "settled_twice": [{"dispatch_key": keys[0], "cents": 100, "settled_via": "completion"}, {"dispatch_key": keys[0], "cents": 100, "settled_via": "release"}]}
    results = {k: GP.reconcile(batch, v) for k, v in cases.items()}
    return {"plan_sha256": batch["plan_sha256"], "worst_case_cents": batch["worst_case_cents"], "attempts": len(keys),
            "within_runbook_worst_case": batch["worst_case_cents"] <= WORST_CASE_CENTS,
            "results": {k: {"status": r["status"], "findings": sorted({f["finding"] for f in r["findings"]}), "actual_cents": r["actual_cents"]} for k, r in results.items()},
            "holds": results["one_attempt_within_estimate"]["status"] == "reconciled" and all(results[k]["status"] == "findings" for k in cases if k != "one_attempt_within_estimate")}


def build(spec_sha256=None):
    if spec_sha256 is None:
        from common import load
        import calibration_prompt as CP
        spec_sha256 = load(CP.PROMPT_OUT)["mp_g01"]["prompt_sha256"]
    cand = synthetic_image(1)
    webp, png = encode(cand, "WEBP"), encode(cand, "PNG")
    dw, dp = Image.open(io.BytesIO(webp)), Image.open(io.BytesIO(png))
    img = pixels(cand)
    near = cand.copy()
    ImageDraw.Draw(near).rectangle([0, 1400, 40, 1439], fill=(0, 0, 0))
    other = synthetic_image(7).transpose(Image.Transpose.FLIP_LEFT_RIGHT).rotate(180)
    with tempfile.TemporaryDirectory() as tmp:
        qc = qc_proof(tmp, png, encode(near, "PNG"), encode(other, "PNG"))
    body = {"schema": SCHEMA, "issue": 239, "fixtures": "synthetic gradients made in memory; no artwork, no provider, no network, no spend",
            "item": {"id": ITEM, "layout": "MP-G01", "placement": "primary", "canvas": list(CANVAS), "prompt_sha256": spec_sha256, "output_class": "calibration-only"},
            "private_registration": registration_proof(img, pixels(dw) == pixels(dp) == img, list(dw.size)), "photorealism_qc": qc,
            "original_digest_exclusion": exclusion_proof(img), "cost_reconciliation": cost_proof(spec_sha256),
            "satisfies_real_gates": False, "standing": "mock-only proofs; synthetic fixtures never satisfy a real gate, never count as coverage and are never stored"}
    body["all_hold"] = all(body[k]["holds"] for k in ("private_registration", "photorealism_qc", "original_digest_exclusion", "cost_reconciliation"))
    body["proofs_sha256"] = digest(body)
    return body


def main(argv=None):
    b = build()
    write(PROOFS_OUT, b)
    print(f"MP-G01 mock proofs: all hold {b['all_hold']}; " + ", ".join(f"{k} {b[k]['holds']}" for k in ("private_registration", "photorealism_qc", "original_digest_exclusion", "cost_reconciliation")))
    return 0 if b["all_hold"] else 1


if __name__ == "__main__":
    sys.exit(main())

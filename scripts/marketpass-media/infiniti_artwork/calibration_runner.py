"""Mock-only calibration runner for the first INFINITI MarketPASS QX60 candidate: the matched MP-G01 dusk / MP-G02 daylight pair on the
owner's private 2560x1440 calibration canvas.

Inputs are frozen: the matched prompt pair digests, the canvas, the camera solution and the background pair (the daylight master and
its derived dusk). The runner accepts only an adapter made by mock_adapter() in this module (a label of "mock" on any other object is
not trusted), refuses a live switch, refuses any spend authorization, refuses a non-mock mode (prompt acceptance and V7 are checked
first, and even then non-mock runs stay locked in this build), and refuses any input that differs from the frozen one. Each original
is admitted only at exactly the requested canvas, classified calibration-only, stored privately as PNG and lossless WebP in a
caller-given directory and read back pixel-equal, and its digests enter the calibration-original exclusion that registration_refusal
applies with the transitive lineage gate and the pinned historical digest set. Cost runs through the existing batch planner and
reconciler on the runbook's planning price, shown as provider-unconfirmed; the mock settles synthetic cents and spends nothing.

The mock provider draws flat synthetic geometry from the approved virtual scene, deterministically from the request; it is never
artwork, never a provider output and never satisfies a real gate. Nothing here dispatches, charges, publishes or writes outside the
caller's private directory and out/.
"""
import io
import json
import os
import re
import sys
import tempfile
import weakref
from pathlib import Path

import numpy as np
from PIL import Image

from common import MEDIA, canonical, digest, load, rel, sha_file

import building_direction as B  # noqa: E402
import calibration_canvas_authority as CA  # noqa: E402
import calibration_prompt as CP  # noqa: E402
import generation_batch_plan as GP  # noqa: E402
import image_fingerprint as F  # noqa: E402
import lineage as LN  # noqa: E402
from historical_set import load_full_historical, load_historical_fingerprints  # noqa: E402

SCHEMA = "mp-infiniti-calibration-runner-v1"
CANVAS = [2560, 1440]
PLACEMENT = "primary"
MODES = ("mock", "calibration")
PRICE_EVIDENCE = MEDIA / "provider-price-evidence-v1.json"
RUNBOOK = CP.RUNBOOK
VARIANTS = (("dusk", "MP-G01"), ("daylight", "MP-G02"))
ZONE_COLOUR = {"daylight": {"emblem_zone": "#d6d8dc", "wordmark_zone": "#d2d5da"}, "dusk": {"emblem_zone": "#4a4e55", "wordmark_zone": "#464a51"}}
VEHICLE_MARKER = (251, 251, 247)
SKIP_ROLES = {"hero_clear_zone", "vehicle_envelope"}
MULLION_HALF_PX = 1.5


class Refused(ValueError):
    pass


# ---- the mock provider adapter: the only adapter this runner accepts

_MOCKS = weakref.WeakSet()


class MockAdapter:
    __slots__ = ("kind", "live", "__weakref__")

    def __init__(self):
        self.kind, self.live = "mock", False

    def generate(self, request):
        """A deterministic synthetic image of the approved geometry for the request; synthetic cents, nothing charged."""
        spec = request["spec"]
        im = render(spec["geometry"], request["camera_solution"], spec["variant"], request["canvas"])
        return {"image": im, "synthetic_cents": request["planning_cents"], "real_cents": 0,
                "receipt_sha256": digest({"mock-receipt": request["dispatch_key"], "pixels": pixel_sha(im)})}


def mock_adapter():
    a = MockAdapter()
    _MOCKS.add(a)
    return a


def is_mock(adapter):
    return isinstance(adapter, MockAdapter) and adapter in _MOCKS and adapter.kind == "mock" and adapter.live is False


# ---- deterministic synthetic rendering (numpy rasterization at pixel centres; encoder-independent pixels)

def _rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def fill(a, poly, colour):
    h, w = a.shape[:2]
    P = np.asarray(poly, float)
    x0, x1 = max(0, int(np.floor(P[:, 0].min()))), min(w, int(np.ceil(P[:, 0].max())) + 1)
    y0, y1 = max(0, int(np.floor(P[:, 1].min()))), min(h, int(np.ceil(P[:, 1].max())) + 1)
    if x0 >= x1 or y0 >= y1:
        return
    py, px = np.mgrid[y0:y1, x0:x1].astype(float) + 0.5
    inside = np.zeros(py.shape, bool)
    for i in range(len(P)):
        (xi, yi), (xj, yj) = P[i], P[(i + 1) % len(P)]
        if yi != yj:
            inside ^= ((yi > py) != (yj > py)) & (px < (xj - xi) * (py - yi) / (yj - yi) + xi)
    a[y0:y1, x0:x1][inside] = colour


def colours(kind):
    pal = dict(B.PALETTE[kind], **ZONE_COLOUR[kind])
    return {k: _rgb(v) for k, v in pal.items()}


def render(geometry, camera, kind, canvas):
    w, h = canvas
    g = dict(geometry, camera_solutions={"_": camera})
    col = colours(kind)
    a = np.zeros((h, w, 3), np.uint8)
    import virtual_layout_calibration as VL
    y0, y1 = VL.horizon_row(camera, w, h, 0.0), VL.horizon_row(camera, w, h, float(w))
    fill(a, [[0, 0], [w, 0], [w, y1], [0, y0]], col["sky"])
    fill(a, [[0, y0], [w, y1], [w, h], [0, h]], col["ground"])
    for p in B.primitives(g, "_", [w, h]):
        if p["role"] in ("sky", "ground"):
            continue
        if "poly" in p and p["role"] not in SKIP_ROLES:
            fill(a, p["poly"], col[p["role"]])
        elif p["role"] == "mullion":
            (x0, y0), (x1, y1) = p["line"]
            fill(a, [[x0 - MULLION_HALF_PX, y0], [x0 + MULLION_HALF_PX, y0], [x1 + MULLION_HALF_PX, y1], [x1 - MULLION_HALF_PX, y1]], col["mullion"])
    return Image.fromarray(a)


def place_vehicle(image, camera, dims):
    """QC-only placement proof: the vehicle silhouette (hull of its posed body points) drawn over a copy of the plate."""
    import virtual_calibration_scene as V
    import virtual_layout_calibration as VL
    from marketpass_virtual_scene import hull
    w, h = image.size
    a = np.array(image)
    fill(a, hull(V.posed_project(camera, VL.body(VL.vehicle_points_posed(dims)), w, h)), VEHICLE_MARKER)
    return Image.fromarray(a)


def pixel_sha(im):
    return F.canonical_pixel_sha256(im)


# ---- frozen inputs

def locked_targets():
    """The locked MarketPASS camera targets, read from the scene contract (never from a spec)."""
    t = load(B.SCENE_CONTRACT)["cameras"]["marketpass-signature"]["design_targets"]
    return {"azimuth_deg": float(t["yaw_deg_from_head_on"]), "camera_height_m": float(t["camera_height_m"]), "focal_mm": float(t["lens_equivalent_mm"]),
            "pitch_deg": 0.0, "roll_deg": float(t["roll_deg"]), "wheel_steering_deg": float(t["wheel_steering_deg"])}


def camera_problems(camera):
    t = locked_targets()
    if not isinstance(camera, dict):
        return ["camera solution missing"]
    why = [f"camera {k} {camera.get(k)!r} differs from the locked {t[k]}" for k in ("azimuth_deg", "camera_height_m", "focal_mm", "pitch_deg", "roll_deg")
           if camera.get(k) != t[k]]
    if t["wheel_steering_deg"] != 0.0:
        why.append("the locked targets no longer have straight wheels")
    return why


def freeze_problems(freeze, pair, architecture_sha256):
    """The runner accepts only prompts pinned in the freeze candidate, and only while the candidate is intact and names this spec."""
    why = []
    if not isinstance(freeze, dict) or freeze.get("freeze_candidate_sha256") != digest({k: v for k, v in freeze.items() if k != "freeze_candidate_sha256"}):
        return ["the freeze candidate does not hash to its freeze_candidate_sha256"]
    fa = freeze.get("final_approval")
    if freeze.get("status") == CP.FINAL_STATUS:
        if not isinstance(fa, dict) or fa.get("issue") != 239 or fa.get("comment_id") in (CP.PROMPT_DECISION["comment_id"], CP.CANVAS_DECISION["comment_id"]) \
                or not isinstance(fa.get("comment_id"), int) or isinstance(fa.get("comment_id"), bool):
            why.append("an approved freeze candidate cites a distinct owner final-approval comment")
    elif freeze.get("status") != CP.FREEZE_STATUS or "final_approval" in freeze:
        why.append(f"the freeze candidate status is not '{CP.FREEZE_STATUS}' or '{CP.FINAL_STATUS}'")
    pinned = {p.get("prompt_sha256") for p in (freeze.get("prompts") or {}).values()}
    for name, key in (("dusk", "dusk"), ("daylight", "daylight")):
        if pair[key]["prompt_sha256"] not in pinned:
            why.append(f"the {name} prompt digest is not pinned in the freeze candidate")
    if (freeze.get("shared_specification") or {}).get("architecture_sha256") != architecture_sha256 or freeze.get("pair_sha256") != pair.get("pair_sha256"):
        why.append("the freeze candidate does not name this spec and matched pair")
    return why


def frozen_inputs(spec=None, draft=None, pair=None, freeze=None):
    """The frozen inputs, always from the committed building spec; a caller-supplied spec is only compared, never used."""
    committed = load(B.SPEC_OUT)
    why = []
    if spec is not None and canonical(spec) != canonical(committed):
        why.append("the supplied spec differs from the committed building direction spec")
    spec = committed
    draft = draft or load(CP.PROMPT_OUT)
    pair = pair or load(CP.PAIR_OUT)
    if digest({k: v for k, v in spec.items() if k != "spec_sha256"}) != spec.get("spec_sha256"):
        why.append("the committed spec does not hash to its spec_sha256")
    if draft["provenance"]["derived_from"]["building_spec"]["spec_sha256"] != spec.get("spec_sha256"):
        why.append("the prompt draft was not derived from the committed spec")
    if B.architecture_digest(spec) != spec.get("architecture_sha256"):
        why.append("the committed spec does not hash to its architecture_sha256")
    if pair.get("architecture_sha256") != spec.get("architecture_sha256") \
            or pair.get("architecture_sha256") != draft["provenance"]["derived_from"]["building_spec"]["architecture_sha256"]:
        why.append("the spec, the prompt draft and the matched pair manifest do not name the same architecture_sha256")
    master = canonical(B.master_geometry())
    if canonical(spec["master"]["geometry"]) != master or canonical(spec["dusk"]["geometry"]) != master:
        why.append("the spec geometry is not the master geometry derived from the active records")
    if draft["mp_g01"]["prompt_sha256"] != pair["dusk"]["prompt_sha256"] or draft["mp_g02_next_step"]["prompt_sha256"] != pair["daylight"]["prompt_sha256"]:
        why.append("the prompt draft and the matched pair manifest disagree")
    if pair["pair_problems"]:
        why.append("the matched pair manifest records problems: " + "; ".join(pair["pair_problems"]))
    why += camera_problems(spec["master"]["geometry"]["camera_solutions"][PLACEMENT])
    why += freeze_problems(freeze if freeze is not None else load(CP.FREEZE_OUT), pair, spec.get("architecture_sha256"))
    if why:
        raise Refused("; ".join(why))
    return {"prompt_pair": {"pair_sha256": pair["pair_sha256"], "dusk_prompt_sha256": pair["dusk"]["prompt_sha256"],
                            "daylight_prompt_sha256": pair["daylight"]["prompt_sha256"]},
            "canvas": list(CANVAS), "placement": PLACEMENT, "camera_solution": spec["master"]["geometry"]["camera_solutions"][PLACEMENT],
            "background_pair": {"daylight": {"layout": spec["master"]["layout"], "geometry_sha256": spec["master"]["geometry_sha256"]},
                                "dusk": {"layout": spec["dusk"]["layout"], "geometry_sha256": spec["dusk"]["geometry_sha256"],
                                         "derived_from": spec["dusk"]["derived_from"]},
                                "spec_sha256": spec["spec_sha256"]}}


def input_problems(inputs, frozen):
    why = []
    if not isinstance(inputs, dict):
        return ["inputs missing"]
    pp = inputs.get("prompt_pair")
    if not isinstance(pp, dict) or not all(pp.get(k) for k in ("pair_sha256", "dusk_prompt_sha256", "daylight_prompt_sha256")):
        why.append("prompt digest missing: the frozen prompt pair is a required input in every mode")
    for k in sorted(frozen):
        if canonical(inputs.get(k)) != canonical(frozen[k]):
            why.append(f"{k} differs from the frozen input")
    extra = sorted(set(inputs) - set(frozen))
    if extra:
        why.append("unexpected inputs: " + ", ".join(extra))
    return why


def run_refusals(inputs, adapter, frozen, mode="mock", spend_authorization=None, prompt_accepted=False, v7_granted=False):
    why = []
    if mode not in MODES:
        why.append(f"unknown mode {mode!r}")
    if not is_mock(adapter):
        why.append("live provider or non-mock adapter refused: only an adapter made by mock_adapter() is accepted")
    if getattr(adapter, "live", False) is not False:
        why.append("the live provider switch is refused")
    if spend_authorization is not None:
        why.append("a spend authorization is never used by this runner: mock runs spend nothing and real spend is gated elsewhere")
    if mode != "mock":
        if prompt_accepted is not True:
            why.append("the prompt pair is not accepted by the owner")
        if v7_granted is not True:
            why.append("V7 owner authorization for a private calibration candidate is not granted")
        why.append("non-mock calibration runs are locked in this build")
    if isinstance(inputs, dict):
        why += camera_problems(inputs.get("camera_solution"))
    return why + input_problems(inputs, frozen)


# ---- cost: the existing batch planner and reconciler on the runbook planning price (provider-unconfirmed)

def price_and_envelope():
    plan = load(RUNBOOK)["plan"]
    cents, attempts = plan["planning_cents_per_attempt"], plan["max_attempts"]
    price = {"provider": "openai-planning-estimate-unconfirmed", "model": CA.MODEL, "source_sha256": sha_file(PRICE_EVIDENCE),
             "cents_per_attempt": {"plate": cents, "vehicle": cents}}
    envelope = {"id": "mock-planning-envelope-not-spend", "kind": "plate", "max_total_cents": cents * attempts * len(VARIANTS),
                "max_per_attempt_cents": cents, "max_attempts_per_item": attempts, "max_attempts_total": attempts * len(VARIANTS), "max_items": len(VARIANTS)}
    return price, envelope, plan


def item_id(kind, lid):
    return f"first-candidate-{lid.lower()}-{kind}-{PLACEMENT}"


def cost_plan(frozen):
    price, envelope, plan = price_and_envelope()
    items = [{"kind": "plate", "id": item_id(kind, lid),
              "spec_sha256": frozen["prompt_pair"][f"{kind}_prompt_sha256"], "status": "ready"} for kind, lid in VARIANTS]
    batch = GP.plan(items, [envelope], price)
    return batch, plan


# ---- the calibration-original exclusion at registration

def ancestors(d, graph):
    """Every digest reachable from d through derived_from / source / inputs / lineage, cycles tolerated."""
    seen, stack = set(), [LN.norm(d)]
    while stack:
        n = stack.pop()
        for p in LN.parents((graph or {}).get(n) or {}):
            p = LN.norm(p)
            if p not in seen:
                seen.add(p)
                stack.append(p)
    return seen


def historical_pixel_digests(historical=None):
    return frozenset(f["canonical_pixel_sha256"] for f in load_historical_fingerprints(pinned=historical).values())


EXCLUSION_RECORD_SCHEMA = "mp-calibration-original-exclusions-v1"
EXCLUSION_RECORD_ENV = "MARKETPASS_CALIBRATION_EXCLUSIONS"
EXCLUSION_RECORD_FILE = "calibration-original-exclusions.json"
CALIBRATION_DIR_ENV = "MARKETPASS_CALIBRATION_DIR"


IMAGE_SUFFIXES = (".png", ".webp")


def calibration_dir_problems(directory):
    """Wherever calibration outputs exist, the exclusion record must exist beside them and name every one of them: every calibration
    provenance's WebP and PNG digests, and the bytes of every image file in the directory tree (an image written before its provenance,
    a refused attempt's billed PNG). A non-object provenance is refused, never skipped."""
    d = Path(directory)
    links = sorted(str(Path(root, n).relative_to(d)) for root, dirs, files in os.walk(d) for n in dirs + files if Path(root, n).is_symlink())
    if links:
        return ["symlinks are not allowed in a calibration directory: " + ", ".join(links)]
    cal, images = [], []
    for p in sorted(d.rglob("*.provenance.json")):
        try:
            doc = json.loads(p.read_text())
        except (OSError, ValueError):
            return [f"{p.name}: unreadable provenance"]
        if not isinstance(doc, dict):
            return [f"{p.name}: provenance is not an object"]
        if doc.get("kind") == "calibration":
            cal.append(doc)
    for p in sorted(x for x in d.rglob("*") if x.is_file() and x.suffix.lower() in IMAGE_SUFFIXES):
        images.append((p.name, sha_file(p)))
    if not cal and not images:
        return []
    try:
        listed = set(load_exclusion_record(d / EXCLUSION_RECORD_FILE))
    except (OSError, ValueError):
        return ["calibration outputs exist but their exclusion record is missing or unreadable"]
    why = [f"calibration output {str(c.get('webp_sha256'))[:12]} is not in the exclusion record" for c in cal
           if not {c.get("webp_sha256"), c.get("provider_png_sha256")} <= listed]
    why += [f"image {name} ({sha[:12]}) is not in the exclusion record" for name, sha in images if sha not in listed]
    return why


def load_exclusion_record(path):
    """The digests the operator runner recorded for every calibration original (calibration-original-exclusions.json): accepted
    attempts with both digests, refused attempts with their billed PNG digest."""
    doc = json.loads(Path(path).read_text())
    if not isinstance(doc, dict) or doc.get("schema") != EXCLUSION_RECORD_SCHEMA or not isinstance(doc.get("entries"), list):
        raise ValueError("calibration exclusion record is malformed")
    out = []
    for e in doc["entries"]:
        if not isinstance(e, dict):
            raise ValueError("calibration exclusion record entry is not an object")
        keys = ("provider_png_sha256",) if e.get("refused") is True and e.get("webp_sha256") is None else ("webp_sha256", "provider_png_sha256")
        for k in keys:
            if not re.fullmatch(r"[0-9a-f]{64}", str(e.get(k, ""))):
                raise ValueError("calibration exclusion record entry lacks " + k)
            out.append(e[k])
    return out


def registration_refusal(digest_, exclusions, graph=None, receipts=None, historical=None, historical_pixels=None, exclusion_record=None,
                         calibration_dir=None):
    """Why a digest may not be registered as a destination asset (None when this gate does not refuse it). A calibration original
    (given, or in the runner's persistent exclusion records: the one beside the outputs in calibration_dir or $MARKETPASS_CALIBRATION_DIR,
    always read, plus exclusion_record or $MARKETPASS_CALIBRATION_EXCLUSIONS; a second record adds digests, never replaces them) or anything
    derived from one at any depth, a pinned historical file digest or canonical pixel digest, and anything whose lineage reaches
    historical artwork (or is unrecorded) is refused. An exclusion record that is named but unreadable refuses everything, and so does
    a calibration output directory (calibration_dir or $MARKETPASS_CALIBRATION_DIR) whose exclusion record does not name every output."""
    d = LN.norm(digest_)
    cdir = calibration_dir if calibration_dir is not None else os.environ.get(CALIBRATION_DIR_ENV)
    if cdir:
        why = calibration_dir_problems(cdir)
        if why:
            return "calibration-exclusion-record-incomplete: " + "; ".join(why)
    named = exclusion_record if exclusion_record is not None else os.environ.get(EXCLUSION_RECORD_ENV)
    beside = Path(cdir) / EXCLUSION_RECORD_FILE if cdir and (Path(cdir) / EXCLUSION_RECORD_FILE).exists() else None
    recorded = []
    for record in [x for x in (beside, named) if x]:
        try:
            recorded += load_exclusion_record(record)
        except (OSError, ValueError):
            return "calibration-exclusion-record-unreadable: the persistent calibration exclusion record cannot be read"
    ex = {LN.norm(x) for x in list(exclusions) + recorded}
    if d in ex:
        return "calibration-original: a calibration original's digests are never registered as a destination asset"
    hit = sorted(ancestors(d, graph) & ex)
    if hit:
        return "calibration-original-lineage: derived from calibration original " + hit[0][:12]
    hist = load_full_historical() if historical is None else historical
    if d in hist:
        return "historical-digest: pinned historical artwork is never registered"
    if d in (historical_pixel_digests(hist) if historical_pixels is None else historical_pixels):
        return "historical-pixels: the canonical pixels of pinned historical artwork are never registered"
    return LN.refusal(d, graph or {}, hist, receipts=receipts)


def store_private(directory, name, im):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    out = {}
    for fmt, ext in (("PNG", "png"), ("WEBP", "webp")):
        b = io.BytesIO()
        im.save(b, fmt, lossless=True) if fmt == "WEBP" else im.save(b, fmt)
        p = directory / f"{name}.{ext}"
        p.write_bytes(b.getvalue())
        with Image.open(p) as back:
            out[ext] = {"file_sha256": sha_file(p), "readback_pixels_equal": pixel_sha(back.convert("RGB")) == pixel_sha(im)}
    return out


def run(inputs, adapter, store_dir, mode="mock", spend_authorization=None, prompt_accepted=False, v7_granted=False, spec=None):
    """Run the matched pair once through the mock adapter. Returns the run record and the images (in memory, for QC)."""
    frozen = frozen_inputs(spec)
    spec = load(B.SPEC_OUT)
    why = run_refusals(inputs, adapter, frozen, mode, spend_authorization, prompt_accepted, v7_granted)
    if why:
        raise Refused("; ".join(why))
    batch, plan = cost_plan(frozen)
    hist = load_full_historical()
    hist_px = historical_pixel_digests(hist)
    outputs, images, settlements, exclusions, file_digests = [], {}, [], [], []
    specs = {"daylight": spec["master"], "dusk": spec["dusk"]}
    by_id = {it["id"]: it for it in batch["items"]}
    for kind, lid in VARIANTS:
        item = by_id[item_id(kind, lid)]
        key = item["dispatch_keys"][0]
        req = {"dispatch_key": key, "layout": lid, "spec": specs[kind], "camera_solution": inputs["camera_solution"], "canvas": inputs["canvas"],
               "planning_cents": item["cents_per_attempt"], "model": CA.MODEL}
        res = adapter.generate(req)
        im = res["image"]
        admission = CA.admit_provider_canvas(inputs["canvas"], list(im.size))
        if not admission["admitted"]:
            raise Refused(f"{lid}: " + admission["reason"])
        cls = CA.classify({"output_class": "calibration-only", "canvas": list(im.size), "canvas_authority": "virtual-calibration"})
        px = pixel_sha(im)
        stored = store_private(store_dir, f"{lid.lower()}-{kind}-{PLACEMENT}", im)
        exclusions.append(px)
        file_digests += [stored[e]["file_sha256"] for e in ("png", "webp")]
        settlements.append({"dispatch_key": key, "cents": res["synthetic_cents"], "settled_via": "completion"})
        images[kind] = im
        if any(stored[e]["file_sha256"] in hist for e in ("png", "webp")) or px in hist_px:
            raise Refused(f"{lid}: the output matches pinned historical artwork")
        outputs.append({"layout": lid, "variant": kind, "placement": PLACEMENT,
                        **({"canvas_status": CP.MP_G02_CANVAS_STATUS} if lid == "MP-G02" else {}), "item": item["id"], "dispatch_key": key, "size": list(im.size),
                        "canonical_pixel_sha256": px, "admission": admission, "classification": cls,
                        "readback_pixels_equal": all(stored[e]["readback_pixels_equal"] for e in ("png", "webp")),
                        "file_digests_in_historical_set": any(stored[e]["file_sha256"] in hist for e in ("png", "webp")),
                        "pixels_in_historical_fingerprints": px in hist_px, "mock_receipt_sha256": res["receipt_sha256"], "real_cents": res["real_cents"]})
    rec = GP.reconcile(batch, settlements)
    record = {"schema": SCHEMA, "issue": 239, "mode": mode, "adapter": "mock (mock_adapter(); the only adapter accepted)", "inputs": inputs,
              "outputs": outputs, "calibration_original_exclusions": {"canonical_pixel_sha256": sorted(exclusions),
                                                                       "file_sha256": "recomputed at run time from the private copies; encoder-dependent, so not committed",
                                                                       "gate": "calibration_runner.registration_refusal"},
              "cost": {"plan_sha256": batch["plan_sha256"], "items": len(batch["items"]), "attempts_planned": sum(i["attempts_allowed"] for i in batch["items"]),
                       "planning_cents_per_attempt": plan["planning_cents_per_attempt"], "expected_cents": sum(i["expected_cents"] for i in batch["items"]),
                       "worst_case_cents": batch["worst_case_cents"], "spend_ceiling_cents": plan["spend_ceiling_cents"],
                       "within_spend_ceiling": batch["worst_case_cents"] <= plan["spend_ceiling_cents"],
                       "price_status": "provider-unconfirmed planning estimate (runbook planning price; provider-price-evidence-v1.json is web-retrieved and "
                                       "needs owner confirmation)", "price_evidence": {"file": rel(PRICE_EVIDENCE), "sha256": sha_file(PRICE_EVIDENCE)},
                       "reconciliation": {"status": rec["status"], "findings": rec["findings"], "synthetic_settled_cents": rec["actual_cents"]},
                       "real_spend_cents": sum(o["real_cents"] for o in outputs), "dispatch_authorized": batch["dispatch_authorized"],
                       "spend_authorization": None},
              "satisfies_real_gates": False,
              "standing": "mock-only run: synthetic geometry drawn by the mock adapter; never artwork, never a provider output, never stored outside the "
                          "caller's private directory, never registered, never counted"}
    record["run_sha256"] = digest(record)
    return record, images, file_digests


def main(argv=None):
    with tempfile.TemporaryDirectory() as tmp:
        rec, _, _ = run(frozen_inputs(), mock_adapter(), tmp)
    print(f"mock calibration run {rec['run_sha256'][:12]}: {len(rec['outputs'])} outputs, reconciliation {rec['cost']['reconciliation']['status']}, "
          f"worst case {rec['cost']['worst_case_cents']} cents (provider-unconfirmed), real spend {rec['cost']['real_spend_cents']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

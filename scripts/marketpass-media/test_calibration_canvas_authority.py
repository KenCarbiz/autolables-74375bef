"""Acceptance tests for the proposed MP-G01 calibration canvas authority (Option A, private calibration engineering only).

Synthetic virtual geometry and mock-only checks: no provider call, no image generation, no transformation, no database."""
import copy
import contextlib
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
sys.path.insert(0, str(HERE / "photographic"))
sys.path.insert(0, str(HERE))
import calibration_canvas_authority as CA  # noqa: E402
import commissioning_dry_run as D  # noqa: E402
import customer_room_design_targets as DT  # noqa: E402
import generation_readiness_report as GR  # noqa: E402
import infiniti_layout_requirements as IR  # noqa: E402
import lineage as LN  # noqa: E402
import mp_g01_calibration_runbook as RB  # noqa: E402
import provider_canvas_compatibility as PC  # noqa: E402
import virtual_layout_calibration as VL  # noqa: E402
from test_commissioning_dry_run import all_met  # noqa: E402

PROVIDER = (REPO / "services" / "marketpass-generation-providers" / "openai-image-provider.mjs").as_uri()
ADAPTER = (REPO / "services" / "marketpass-media-storage" / "generation-provider-adapter.mjs").as_uri()
GATE = (REPO / "services" / "marketpass-media-storage" / "historical-digest-gate.mjs").as_uri()
FIXTURES = (REPO / "services" / "marketpass-media-storage" / "lineage-test-fixtures.mjs").as_uri()
DELIVERY = (REPO / "services" / "marketpass-media-storage" / "destination-delivery.mjs").as_uri()
CONTRACT = REPO / "scripts" / "marketpass-media" / "composition-contract-v1.json"

# Every approved destination dimension as pinned before this proposal (native-screen-profiles-r2.pinned.json).
DESTINATIONS = {"mp-layered-desktop": [1920, 1280], "mp-ref02-desktop": [1920, 1080], "mp-ref02-desktop-hidpi": [2560, 1440],
                "mp-ref02-tablet": [1600, 1200], "mp-ref02-mobile": [1280, 960], "mp-ref02-ultrawide": [3440, 1440],
                "inventory-oem-classic-3x2": [1920, 1280], "inventory-oem-classic-4x3": [1920, 1440], "inventory-oem-classic-square": [1280, 1280],
                "inventory-oem-signature-3x2": [1920, 1280], "inventory-oem-signature-4x3": [1920, 1440], "inventory-oem-signature-square": [1280, 1280],
                "cr-desktop-wide": [1920, 382], "cr-desktop": [1536, 382], "cr-tablet": [1536, 486], "cr-mobile": [780, 576], "cr-showroom": [3440, 1440]}
PROFILES_SHA256 = "a71ab184efeb48085f079043f1c503e809e59d0a34769742bfdac4f2f601faca"
SPEC_CANVASES = {"MP-01": [1920, 1080], "MP-02": [1920, 1080], "MP-03": [1920, 1080], "MP-04": [1920, 1080], "RI-01": [1920, 1280], "RI-02": [1920, 1280],
                 "RI-03": [1920, 1280], "RI-04": [1920, 1280], "CR-01": [2172, 724], "CR-02": [2172, 724]}
# The committed virtual calibration (every existing record and digest) before this proposal.
VIRTUAL_CALIBRATION_SHA256 = "abdeda01860681ae8963e716e6c71333a528bb1517e8b8c27af3f85b51ea1701"
RULE_LIMITS = {"multiple": 16, "maxEdge": 3840, "maxRatio": 3, "minPixels": 655360, "maxPixels": 8294400, "productionMaxPixels": 2560 * 1440}
COMMITTED = json.loads(CA.OUT.read_text())


def node(src):
    r = subprocess.run(["node", "--input-type=module", "-e", src], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise AssertionError(r.stderr)
    return json.loads(r.stdout)


def prepared(w, h, model=CA.MODEL):
    return {"idempotencyKey": "synthetic-calibration-key-0001", "requestSha": "a" * 64,
            "body": {"model": model, "width": w, "height": h, "maxChargeCents": 6000}}


class Fresh(unittest.TestCase):
    def test_committed_contract_and_fixtures_are_a_fresh_derivation(self):
        body, fx = CA.build()
        self.assertEqual(COMMITTED, json.loads(json.dumps(body)))
        for name, text in fx.items():
            self.assertEqual((CA.FIXTURES / name).read_text(), text, name)
            self.assertEqual(hashlib.sha256(text.encode()).hexdigest(), COMMITTED["fixtures"]["sha256"][name])
        self.assertEqual(sorted(p.name for p in CA.FIXTURES.iterdir()), sorted(fx))

    def test_the_dry_run_and_runbook_need_only_the_standard_library(self):
        for script, args in (("commissioning_dry_run.py", ["--step", "1"]), ("mp_g01_calibration_runbook.py", ["--out", "/dev/null"])):
            env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP")}
            r = subprocess.run([sys.executable, "-S", script, *args], cwd=HERE, env=env, capture_output=True, text=True, timeout=300)
            self.assertEqual(r.returncode, 3, script + ": " + r.stderr[-400:])
            self.assertIn("REFUSED", r.stdout)

    def test_nothing_is_certified_ready_or_dispatched(self):
        self.assertEqual((COMMITTED["status"], COMMITTED["certified"], COMMITTED["generation_ready"], COMMITTED["real_dispatch"]), ("proposed", False, False, False))
        rec = COMMITTED["authorities"]["records"]
        self.assertTrue(CA.selection_valid(rec["owner_canvas_selection"]))
        self.assertEqual(rec["owner_canvas_selection"]["source"]["comment_id"], 7851920582)
        for k in ("owner_calibration_authorization_v7", "independent_certification", "independent_reproduction_v6", "spend_authorization", "prompt_acceptance"):
            self.assertIsNone(rec[k], k)


class Acceptance(unittest.TestCase):
    def test_01_every_original_destination_dimension_remains_unchanged(self):
        self.assertEqual(hashlib.sha256(CA.PROFILES.read_bytes()).hexdigest(), PROFILES_SHA256)
        self.assertEqual({p["id"]: [p["width"], p["height"]] for p in CA.pinned_profiles()}, DESTINATIONS)
        dest = COMMITTED["authorities"]["approved_destination_canvases"]
        self.assertEqual({p["profile"]: p["canvas"] for p in dest["profiles"]}, DESTINATIONS)
        self.assertEqual({p["profile"]: p["canvas"] for p in CA.destination_canvases()}, DESTINATIONS)
        self.assertEqual((dest["marketpass_desktop"], dest["changed"], dest["registry_sha256"]),
                         ({"profile": "mp-ref02-desktop", "canvas": [1920, 1080]}, False, PROFILES_SHA256))
        for cid, canvas in SPEC_CANVASES.items():
            self.assertEqual(json.loads((HERE / "photographic" / "out" / f"{cid}.spec.json").read_text())["canvas"], canvas, cid)
        req = json.loads((HERE / "out" / "infiniti-regeneration-requirement-v1.json").read_text())
        for L in req["calculator"]["primary_background_masters"]["layouts"]:
            for c in L["native_background_compositions"]:
                self.assertEqual(c["canvas"], DESTINATIONS[c["profile"]], (L["layout"], c["profile"]))
        self.assertEqual(json.loads(CONTRACT.read_text())["device_profiles"]["by_family"]["cinematic"],
                         ["mp-ref02-desktop", "mp-ref02-desktop-hidpi", "mp-ref02-tablet", "mp-ref02-mobile", "mp-ref02-ultrawide"])
        self.assertEqual(COMMITTED["before_after"]["after"]["destination_canvas"], [1920, 1080])

    def test_02_both_candidate_models_still_refuse_1920x1080_natively(self):
        got = PC.node_check([[m, 1920, 1080] for m in CA.CANDIDATE_MODELS])
        self.assertEqual([(g["ok"], g["reason"]) for g in got], [(False, "edge-not-multiple-of-16")] * len(CA.CANDIDATE_MODELS))
        built = node("import {buildRequest} from " + json.dumps(PROVIDER) + ";const p=" + json.dumps(prepared(1920, 1080)) + ";const out=[];"
                     "for(const m of " + json.dumps(list(CA.CANDIDATE_MODELS)) + "){try{buildRequest({...p,body:{...p.body,model:m}},"
                     "{model:m,quality:'high',prompt:'synthetic',references:[]});out.push('built')}catch(e){out.push(e.name+':'+e.message)}}"
                     "console.log(JSON.stringify(out));")
        self.assertEqual(built, ["RangeError:edge-not-multiple-of-16"] * len(CA.CANDIDATE_MODELS))
        rows = [r for r in COMMITTED["provider_compatibility"] if r["canvas"] == [1920, 1080]]
        self.assertEqual(sorted((r["model"], r["ok"]) for r in rows), sorted((m, False) for m in CA.CANDIDATE_MODELS))
        self.assertEqual((COMMITTED["before_after"]["before"]["provider_accepts"], COMMITTED["before_after"]["before"]["provider_reason"]),
                         (False, "edge-not-multiple-of-16"))

    def test_03_pinned_2_5_model_accepts_2560x1440_under_the_existing_rules(self):
        got = node("import {checkSize,MODELS,buildRequest} from " + json.dumps(PROVIDER) + ";const m=" + json.dumps(CA.MODEL) + ";"
                   "const r=buildRequest(" + json.dumps(prepared(2560, 1440)) + ",{model:m,quality:'high',prompt:'synthetic',references:[]});"
                   "const {status,note,qualities,customSizesDocumented,pricePublished,...lim}=MODELS[m];"
                   "console.log(JSON.stringify({ok:checkSize(m,2560,1440),ultra:checkSize(m,3440,1440),lim,size:r.fields.size,model:r.fields.model}));")
        self.assertEqual(got["ok"], {"ok": True, "reason": None})
        self.assertEqual(got["lim"], RULE_LIMITS, "the provider size rule is unchanged, not loosened")
        self.assertEqual(got["ultra"]["reason"], "experimental-size-for-model", "the rule still refuses what it refused before")
        self.assertEqual((got["size"], got["model"]), ("2560x1440", CA.MODEL))
        pg = COMMITTED["authorities"]["provider_generation_canvas"]
        self.assertEqual((pg["profile"], pg["canvas"], pg["model"], pg["accepted_by_pinned_model"]), (CA.CALIBRATION_PROFILE, [2560, 1440], CA.MODEL, True))
        self.assertEqual(COMMITTED["authorities"]["virtual_calibration_canvas"]["canvas"], pg["canvas"], "provider canvas equals the calibration canvas exactly")

    def test_04_proposed_calibration_geometry_matches_the_desktop_normalized_geometry(self):
        hidpi = CA.hidpi_records()
        self.assertEqual(hidpi, COMMITTED["proposed_hidpi_records"])
        self.assertEqual([(r["placement"], r["canvas"]["profile"], r["canvas"]["width"], r["canvas"]["height"]) for r in hidpi],
                         [("primary", "mp-ref02-desktop-hidpi", 2560, 1440), ("right", "mp-ref02-desktop-hidpi", 2560, 1440)])
        desktop = json.loads((HERE / "out" / "virtual-layout-calibration-v1.json").read_text())["layouts"]["MP-G01"]["records"]
        for d in desktop:
            h = next(x for x in hidpi if x["placement"] == d["placement"])
            e = CA.equivalence(d, h)
            self.assertTrue(e["equivalent"], [c for c in e["checks"] if not c["pass"]])
            self.assertTrue(all(c["pass"] for c in CA.target_checks(h)), CA.target_checks(h))
            self.assertNotEqual(d["record_sha256"], h["record_sha256"], "proposed records sit alongside, never replacing the desktop records")
        prim = {c["id"]: c for c in CA.target_checks(hidpi[0])}
        for k, want in (("camera_height_m", 0.65), ("focal_mm", 70.0), ("vehicle_yaw_deg", 38.0), ("facade_yaw_deg", 38.0), ("frame_width_pct", 56.0),
                        ("horizon_y_norm", 0.558), ("pitch_deg", 0.0), ("roll_deg", 0.0), ("wheel_steer_deg", 0.0)):
            self.assertEqual(prim[k]["target"], want, k)
            self.assertAlmostEqual(prim[k]["derived"], want, delta=prim[k]["tolerance"], msg=k)
        self.assertTrue(prim["aspect-16-9"]["pass"])
        gate = VL.calibration_render_eligible("MP-G01", hidpi, isolation=COMMITTED["isolation_findings_with_hidpi"], canvas_profile=CA.CALIBRATION_PROFILE)
        met = {r["id"].split("-")[0]: r["met"] for r in gate["requirements"]}
        self.assertTrue(all(met[k] for k in ("V0", "V1", "V2", "V3", "V4", "V8")), gate["unmet"])
        self.assertEqual(sorted(k for k, v in met.items() if not v), ["V5", "V6", "V7"])
        self.assertEqual(COMMITTED["isolation_findings_with_hidpi"], [])
        tablet = VL.scene("MP-G01", "primary", "signature-straight", canvas_override=VL.pinned_canvas("mp-ref02-tablet"))
        self.assertFalse(CA.equivalence(desktop[0], tablet)["equivalent"], "a canvas of another aspect is not equivalent")

    def test_05_native_and_calibration_outputs_are_never_classified_as_destination_assets(self):
        approvals = {"owner_approval": True, "independent_certification": True}
        cal = CA.classify({"canvas_authority": "virtual-calibration", "canvas": [2560, 1440], "destination_profile": "mp-ref02-desktop-hidpi", **approvals})
        self.assertEqual((cal["class"], cal["destination_asset"]), ("calibration-only", False))
        flagged = CA.classify({"canvas_authority": "provider-generation", "output_class": "calibration-only", "canvas": [2560, 1440],
                               "destination_profile": "mp-ref02-desktop-hidpi", **approvals})
        self.assertEqual((flagged["class"], flagged["destination_asset"]), ("calibration-only", False))
        for profile in ("mp-ref02-desktop", "mp-ref02-desktop-hidpi"):
            nat = CA.classify({"canvas_authority": "provider-generation", "canvas": [2560, 1440], "destination_profile": profile, **approvals})
            self.assertEqual((nat["class"], nat["destination_asset"], nat["deliverable"]), ("provider-native-original", False, False), profile)
        vc = COMMITTED["authorities"]["virtual_calibration_canvas"]
        self.assertEqual((vc["active"], vc["status"]), (False, "proposed"))
        got = node("import {createDestinationResolver} from " + json.dumps(DELIVERY) + ";import {syntheticHistoricalGate} from " + json.dumps(FIXTURES) + ";"
                   "import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';const h=s=>createHash('sha256').update(s).digest('hex');"
                   "const R=createDestinationResolver(JSON.parse(readFileSync(" + json.dumps(str(CONTRACT)) + ",'utf8')),syntheticHistoricalGate(),{registry:new Set(),receipts:new Map()});"
                   "const id=n=>'b0000000-0000-4000-8000-'+String(n).padStart(12,'0');const p=R.plan.marketpass;const v=p.versions[0];"
                   "const q={destination:'marketpass',backgroundVersion:v,compositionCode:p.codes[v][0],deviceProfile:'mp-ref02-desktop-hidpi'};"
                   "const A=h('calibration-candidate'),receipts=new Map([[h('r'),A]]);"
                   "const R2=createDestinationResolver(JSON.parse(readFileSync(" + json.dumps(str(CONTRACT)) + ",'utf8')),syntheticHistoricalGate(),{registry:new Set(),receipts});"
                   "const asset={tenant:id(1),store:id(2),stay:id(3),vin:'5N1DL1GS9PC374214',family:p.family,pack:p.pack,compositionCode:q.compositionCode,"
                   "deviceProfile:q.deviceProfile,backgroundVersion:v,sha256:A,backgroundSha:A,sourceSha:null,lineage:[],ancestry:{[A]:[]},"
                   "rootAttestations:{[A]:{origin:'original-provider-generation',providerReceiptSha256:h('r')}},calibrationOnly:true,approved:true,current:true,"
                   "approvedBy:id(20),intakeBy:id(21),approvalRevision:'a1',rightsCurrent:true,verifiedBytes:true,sourceKind:'factory',appearanceVerified:true,configurationSha:h('c')};"
                   "const a={verified:true,current:true,tenant:id(1),store:id(2),stay:id(3),vin:'5N1DL1GS9PC374214',condition:'new',inStock:true,custodyVerified:true,"
                   "subscribed:true,destinations:{marketpass:true},configurationSha:h('c'),revisions:{platform:'1',rooftop:'2',preferences:'3',configuration:'4',policy:'5',season:'6',head:'7'},"
                   "policy:{revision:'p1',factoryAllowed:true},head:{versionId:id(10),revision:'7',action:'assign',retired:false,asset},fallbacks:{}};"
                   "const x=R2.resolve(q,a);const y=R2.resolve(q,{...a,head:{...a.head,asset:{...asset,calibrationOnly:false}}});"
                   "console.log(JSON.stringify({cal:[x.kind,x.reason],control:[y.kind,y.reason]}));")
        self.assertEqual(got["cal"], ["missing", "calibration-only"], "a calibration candidate on the HiDPI MarketPASS slot is never delivered")
        self.assertEqual(got["control"], ["eligible", "approved"], "the same synthetic asset without the calibration flag reaches eligibility (control)")

    def test_06_a_calibration_only_candidate_never_becomes_deliverable_or_counts_toward_coverage(self):
        for o in ({"output_class": "calibration-only"}, {"canvas_authority": "virtual-calibration"}, {"plan_scope": "calibration"},
                  {"output_class": "calibration-only", "owner_approval": True, "independent_certification": True, "destination_profile": "mp-ref02-desktop-hidpi"}):
            c = CA.classify(o)
            self.assertEqual((c["deliverable"], c["counts_toward_coverage"], c["destination_asset"]), (False, False, False), o)
        plan = RB.load_plan()
        self.assertEqual(plan["output_class"], "calibration-only")
        self.assertTrue({"deliverable", "destination-delivery", "completed-coverage", "generation_eligible"} <= set(plan["never_satisfies"]))
        self.assertFalse(plan["canvas"]["proposed_records_active"])
        rd = GR.build()
        self.assertFalse(rd["layouts"]["MP-G01"]["virtual_calibration_counts_toward_generation"])
        self.assertFalse(GR.generation_permitted(rd, "MP-G01"))
        self.assertFalse(GR.generation_permitted(rd))
        cov = {r["id"]: r for r in rd["full_catalog"]["requirements"]}["C6-completed-coverage-computed-from-approved-outputs"]
        self.assertEqual(cov["status"], "blocked", "Option A engineering adds no coverage")

    def test_07_a_mismatched_provider_response_is_rejected_never_resized(self):
        got = node("import {buildRequest,parseResponse} from " + json.dumps(PROVIDER) + ";import {deflateSync} from 'node:zlib';"
                   "const crc=(b)=>{let c,t=[];for(let n=0;n<256;n++){c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}"
                   "let x=0xffffffff;for(const v of b)x=t[(x^v)&255]^(x>>>8);return (x^0xffffffff)>>>0};"
                   "const chunk=(ty,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(ty),d]);const c=Buffer.alloc(4);c.writeUInt32BE(crc(td));return Buffer.concat([l,td,c])};"
                   "const png=(w,h)=>{const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=2;"
                   "const raw=Buffer.alloc((w*3+1)*h);return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ih),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])};"
                   "const req=buildRequest(" + json.dumps(prepared(2560, 1440)) + ",{model:" + json.dumps(CA.MODEL) + ",quality:'high',prompt:'synthetic',references:[]});"
                   "const usage={output_tokens:1000,input_tokens:20,input_tokens_details:{image_tokens:0,text_tokens:20}};"
                   "const ans=(w,h)=>parseResponse(req,{status:200,headers:{'x-request-id':'req_synthetic'},body:{data:[{b64_json:png(w,h).toString('base64')}],usage}});"
                   "console.log(JSON.stringify([[1920,1080],[2560,1439],[2559,1440],[2560,1440]].map(([w,h])=>{const r=ans(w,h);return [r.accepted,r.outcome,'imageSha256' in r]})));")
        self.assertEqual(got[:3], [[False, "wrong-dimensions-or-format", False]] * 3)
        self.assertEqual(got[3], [True, "completed", True], "control: the exact requested canvas is accepted")
        for f in sorted((REPO / "services" / "marketpass-generation-providers").glob("*.mjs")):
            if f.name.startswith("test-"):
                continue
            src = f.read_text()
            for word in (".resize(", ".extract(", ".extend(", "fit:"):
                self.assertNotIn(word, src, f"{f.name} must never resize, crop or pad a provider image")
        self.assertEqual(CA.admit_provider_canvas([2560, 1440], [1920, 1080]), {"admitted": False, "action": "reject", "resized": False,
                                                                              "reason": "provider output differs from the requested native canvas"})
        self.assertTrue(CA.admit_provider_canvas([2560, 1440], [2560, 1440])["admitted"])

    def test_08_any_transformation_is_rejected_because_the_policy_is_native_only(self):
        tp = COMMITTED["authorities"]["transformation_policy"]
        self.assertEqual((tp["policy"], tp["transformation"], tp["permitted"]), ("native-only", "none", []))
        self.assertEqual([(x["id"], x["status"], x["implementation"], x["tests"]) for x in tp["held"]],
                         [("option-b-uniform-resample", "not-authorized", "none", "none")])
        for method in ("uniform-scale-0.75", "crop", "pad", "nonuniform-scale", "auto-reframe", "none-but-approved"):
            for approved in (False, True):
                self.assertFalse(CA.admit_transformation({"method": method, "approved": approved, "owner_approval": approved})["admitted"], (method, approved))
        self.assertFalse(CA.classify({"canvas_authority": "provider-generation", "transformation": "uniform-scale-0.75", "canvas": [1920, 1080],
                                      "destination_profile": "mp-ref02-desktop", "owner_approval": True, "independent_certification": True})["destination_asset"])
        src = (HERE / "calibration_canvas_authority.py").read_text()
        hit = re.search(r"\.resize\(|Image\.open|LANCZOS|BICUBIC|\.thumbnail\(|sharp\(|def (resample|downscale|scale_image|transform)", src)
        self.assertIsNone(hit, "no transformation is implemented")
        self.assertEqual(RB.load_plan()["canvas"]["transformation"], "none")

    def test_09_historical_exclusions_remain_effective_at_every_lineage_depth(self):
        got = node("import {lineageReachesHistorical} from " + json.dumps(GATE) + ";import {syntheticHistoricalGate} from " + json.dumps(FIXTURES) + ";"
                   "import {createHash} from 'node:crypto';const h=s=>createHash('sha256').update(String(s)).digest('hex');const H=h('synthetic-historical-record');"
                   "const g=syntheticHistoricalGate([H]);const out=[];for(let d=0;d<=66;d++){const ch=Array.from({length:d},(_,i)=>h('n'+d+':'+i));const nodes=[...ch,H];"
                   "const par=x=>{const i=nodes.indexOf(x);return i<0?null:i+1<nodes.length?[nodes[i+1]]:[]};"
                   "const r=lineageReachesHistorical(g,[nodes[0]],par,{rootAttested:()=>true});"
                   "const clean=lineageReachesHistorical(g,[ch[0]??h('root')],x=>{const i=ch.indexOf(x);return i<0?[]:i+1<ch.length?[ch[i+1]]:[]},{rootAttested:()=>true});"
                   "out.push([d,r.clean,r.reason??null,clean.clean])}console.log(JSON.stringify(out));")
        for d, clean, reason, control in got:
            self.assertFalse(clean, d)
            self.assertEqual(reason, "lineage-reaches-historical-artwork" if d <= 65 else "lineage-too-deep", d)
            if d <= 65:
                self.assertTrue(control, f"control chain of depth {d} without the historical ancestor is clean")
        hist = hashlib.sha256(b"historical").hexdigest()
        for depth in range(0, 40):
            chain = [hashlib.sha256(f"c{depth}:{i}".encode()).hexdigest() for i in range(depth)] + [hist]
            graph = {chain[i]: {"derived_from": [chain[i + 1]]} for i in range(len(chain) - 1)}
            self.assertTrue(str(LN.refusal(chain[0], graph, {hist}, allow_synthetic=True)).startswith("lineage-reaches-historical-artwork"), depth)
        plan = RB.load_plan()
        self.assertIn("no historical ancestor at any depth", plan["lineage"])
        self.assertIn("no historical artwork", plan["design"]["content"])

    def test_10_inventory_and_customer_room_geometry_and_policies_are_unaffected(self):
        cal_file = HERE / "out" / "virtual-layout-calibration-v1.json"
        self.assertEqual(hashlib.sha256(cal_file.read_bytes()).hexdigest(), VIRTUAL_CALIBRATION_SHA256)
        cal = json.loads(cal_file.read_text())
        self.assertEqual(COMMITTED["preserved_records"], {L: [{"placement": r["placement"], "vehicle_profile": r["vehicle_profile"],
                                                                "canvas": [r["canvas"]["width"], r["canvas"]["height"]], "record_sha256": r["record_sha256"]}
                                                               for r in x["records"]] for L, x in sorted(cal["layouts"].items())})
        for lid in ("RI-G01", "RI-G02", "CR-G01", "CR-G02"):
            for r in cal["layouts"][lid]["records"]:
                self.assertEqual(VL.scene(lid, r["placement"], r["vehicle_profile"]), r, (lid, r["placement"], r["vehicle_profile"]))
        self.assertEqual(json.loads(PC.OUT.read_text()), json.loads(json.dumps(PC.build())))
        self.assertEqual((IR.INV_OWNER["camera_height_m"], IR.INV_OWNER["focal_mm"], IR.INV_OWNER["vehicle_yaw_deg"], IR.INV_OWNER["sport_steer_deg"]), (1.0, 60.0, 33.0, 18.0))
        cr = COMMITTED["customer_room"]
        self.assertTrue(cr["status"].startswith("held; documentation-only"))
        self.assertTrue(cr["destination_dimensions_unchanged"])
        for row in cr["alternatives"]:
            self.assertEqual(row["destination_canvas"], DESTINATIONS[row["profile"]])
            self.assertFalse(row["operation_authorized"])
            self.assertTrue(all(not v["ok"] for v in row["destination_canvas_provider_rule"].values()), row["profile"])
        self.assertEqual([(r["profile"], r["working_canvas"]) for r in cr["alternatives"]],
                         [("cr-desktop", [1536, 512]), ("cr-desktop-wide", [1920, 640]), ("cr-tablet", [1536, 512]), ("cr-mobile", [1040, 768])])
        ca = cr["camera_authority"]
        self.assertFalse(ca["inherits_marketpass"])
        self.assertEqual((ca["CR-G01"]["lighting"], ca["CR-G02"]["lighting"]), ("dusk", "daylight"))
        self.assertNotEqual({k: ca["CR-G01"][k] for k in DT.CAMERA_KEYS}, {k: ca["CR-G02"][k] for k in DT.CAMERA_KEYS})
        mp = {"camera_height_m": IR.MP_OWNER["camera_height_m"], "focal_mm": IR.MP_OWNER["focal_mm"], "vehicle_yaw_deg": IR.MP_OWNER["vehicle_yaw_deg"], "pitch_deg": IR.MP_OWNER["pitch_deg"]}
        self.assertEqual(DT.problems({lid: {k: ca[lid][k] for k in DT.CAMERA_KEYS} for lid in ("CR-G01", "CR-G02")}, mp), [])
        held = node("import {createDestinationResolver} from " + json.dumps(DELIVERY) + ";import {syntheticHistoricalGate} from " + json.dumps(FIXTURES) + ";"
                    "import {readFileSync} from 'node:fs';const R=createDestinationResolver(JSON.parse(readFileSync(" + json.dumps(str(CONTRACT)) + ",'utf8')),syntheticHistoricalGate());"
                    "console.log(JSON.stringify(R.resolve({destination:'customer-room'},{})));")
        self.assertEqual((held["kind"], held["reason"]), ("held", "customer-room-compositions-not-pinned"))

    def test_11_real_dispatch_remains_impossible(self):
        got = node("import * as P from " + json.dumps(PROVIDER) + ";import * as A from " + json.dumps(ADAPTER) + ";let thrown=null;"
                   "try{P.dispatch()}catch(e){thrown=e.message}console.log(JSON.stringify({p:P.REAL_DISPATCH_ENABLED,a:A.REAL_DISPATCH_ENABLED,thrown}));")
        self.assertEqual(got, {"p": False, "a": False, "thrown": "OpenAI real dispatch is disabled in this build"})
        self.assertFalse(D.load_state()["real_dispatch_enabled"])
        self.assertFalse(COMMITTED["real_dispatch"])
        self.assertFalse(COMMITTED["cost_projection"]["spend_authorized"])
        r = D.evaluate(all_met(D.load_state()))
        self.assertEqual((r["refused"], r["dispatched"]), (True, False))
        self.assertTrue(all(x["dispatched"] is False for x in r["steps"]))
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(D.main(["--step", "1"]), D.REFUSED)

    def test_12_the_commissioning_runbook_stays_blocked_until_every_authorization_and_evidence_record_exists(self):
        state = D.load_state()
        self.assertEqual(state["calibration_canvas_choice"], CA.CALIBRATION_PROFILE, "the owner's scoped Option A selection is recorded")
        step = D.evaluate(state)["steps"][0]
        pre = {p["id"]: p for p in step["preconditions"]}
        self.assertFalse(step["ready"])
        self.assertTrue(pre["calibration-canvas"]["met"] and pre["calibration-canvas-owner-selection"]["met"] and pre["calibration-canvas-engineering"]["met"])
        must = {"calibration-gate", "calibration-V5-oem-dimensions-from-pinned-evidence",
                "calibration-V6-virtual-geometry-reproduced-by-a-registered-reviewer-not-the-author",
                "calibration-V7-owner-authorization-for-a-private-calibration-candidate", "calibration-canvas-records-active", "mp-g01-prompt-accepted",
                "accounts", "provider-price", "provider-project", "staging", "live-provider-change", "owner-authorization"}
        self.assertTrue(must <= set(step["unmet"]), must - set(step["unmet"]))
        self.assertTrue(pre["runner-scope"]["met"], "runner scope is computed from the controller and the runner")
        full = all_met(state)
        self.assertTrue(D.evaluate(full)["steps"][0]["ready"], "control: with every record present the step is ready (and still refused)")
        single = {"calibration-canvas-records-active": lambda s: s.update(calibration_records_profile=["mp-ref02-desktop"]),
                  "mp-g01-prompt-accepted": lambda s: s.update(mp_g01_prompt_accepted=False),
                  "owner-authorization": lambda s: s.update(owner_spend_authorization=None),
                  "runner-scope": lambda s: s.update(calibration_runner_scope=False),
                  "calibration-canvas-engineering": lambda s: s.update(calibration_canvas_engineering=False),
                  "calibration-canvas-owner-selection": lambda s: s.update(calibration_canvas_selection=dict(s["calibration_canvas_selection"], scope="production")),
                  "calibration-canvas": lambda s: s.update(calibration_canvas_choice=None)}
        for pid, unset in single.items():
            s = copy.deepcopy(full)
            unset(s)
            st = D.evaluate(s)["steps"][0]
            self.assertFalse(st["ready"], pid)
            self.assertIn(pid, st["unmet"], pid)
        sel = state["calibration_canvas_selection"]
        for bad in (dict(sel, scope="production-transformation"), dict(sel, profile="mp-ref02-desktop"), dict(sel, is_not=[]),
                    dict(sel, model="gpt-image-2.6-sunburst"), dict(sel, source=dict(sel["source"], comment_id=1)), None):
            self.assertFalse(CA.selection_valid(bad), bad)
        self.assertIn("V7-owner-authorization-for-a-private-calibration-candidate", sel["is_not"])
        self.assertIn("calibration-canvas-records-active", {b["id"] for b in D.evaluate(state)["blockers"]["first_image"]})
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(RB.main(["--out", "/dev/null"]), RB.REFUSED)


class ReviewFixes(unittest.TestCase):
    def test_the_gate_refuses_any_canvas_but_the_specification_canvas_or_the_owner_selection(self):
        def v3(lid, profile):
            recs = [VL.scene(lid, pl, pr, canvas_override=VL.pinned_canvas(profile)) for pl, pr in VL.VARIANTS[lid]]
            g = VL.calibration_render_eligible(lid, recs, canvas_profile=profile)
            return {r["id"]: r["met"] for r in g["requirements"]}["V3-native-canvas-pinned"]
        for profile in ("mp-ref02-ultrawide", "mp-ref02-tablet", "inventory-oem-signature-4x3", "cr-mobile"):
            self.assertFalse(v3("MP-G01", profile), profile)
        self.assertTrue(v3("MP-G02", CA.CALIBRATION_PROFILE), "the owner's MP-G02 selection (comment 7871614153) is recorded")
        with mock.patch.object(CA, "OWNER_CANVAS_SELECTIONS", {"MP-G01": CA.OWNER_CANVAS_SELECTION}):
            self.assertFalse(v3("MP-G02", CA.CALIBRATION_PROFILE), "without its own scoped selection MP-G02 is refused")
        bad = dict(CA.OWNER_CANVAS_SELECTION_MP_G02, model="gpt-image-2.6-sunburst")
        with mock.patch.object(CA, "OWNER_CANVAS_SELECTIONS", {"MP-G01": CA.OWNER_CANVAS_SELECTION, "MP-G02": bad}):
            self.assertFalse(v3("MP-G02", CA.CALIBRATION_PROFILE), "a selection that differs from its pinned record is refused")
        self.assertTrue(v3("MP-G01", CA.CALIBRATION_PROFILE), "the owner-selected HiDPI canvas is accepted")
        self.assertEqual(VL.allowed_calibration_profiles("MP-G01"), frozenset({"mp-ref02-desktop", CA.CALIBRATION_PROFILE}))
        self.assertEqual(VL.allowed_calibration_profiles("MP-G02"), frozenset({"mp-ref02-desktop", CA.CALIBRATION_PROFILE}))
        self.assertNotIn(CA.CALIBRATION_PROFILE, VL.allowed_calibration_profiles("CR-G01"))

    def test_selections_are_keyed_by_their_own_layout(self):
        g1, g2 = CA.OWNER_CANVAS_SELECTION, CA.OWNER_CANVAS_SELECTION_MP_G02
        with mock.patch.object(CA, "OWNER_CANVAS_SELECTIONS", {"MP-G01": g1, "CR-G01": g2, "MP-G02": g1}):
            self.assertNotIn(CA.CALIBRATION_PROFILE, VL.allowed_calibration_profiles("CR-G01"), "a record filed under another layout is refused")
            self.assertNotIn(CA.CALIBRATION_PROFILE, VL.allowed_calibration_profiles("MP-G02"), "the MP-G01 record never admits MP-G02")
        self.assertEqual([c["comment_id"] for c in g2["corroborated_by"]], [7871693720, 7874155368])

    def test_each_selection_is_checked_against_its_own_pinned_record_and_source(self):
        g2 = CA.OWNER_CANVAS_SELECTION_MP_G02
        self.assertTrue(CA.selection_valid(g2, "MP-G02"))
        self.assertFalse(CA.selection_valid(g2), "the MP-G02 record is not the MP-G01 selection")
        self.assertFalse(CA.selection_valid(CA.OWNER_CANVAS_SELECTION, "MP-G02"))
        self.assertIsNone(g2["model"], "the decision names no model")
        self.assertEqual((g2["source"]["comment_id"], g2["quote"]), (7871614153, "number 2 approved"))
        self.assertTrue({"record-adoption", "prompt-acceptance", "V7-owner-authorization-for-a-private-calibration-candidate"} <= set(g2["is_not"]))
        for bad in (dict(g2, model=CA.MODEL), dict(g2, scope="production"), dict(g2, source=dict(g2["source"], comment_id=1)), dict(g2, is_not=[]),
                    dict(g2, canvas=[1920, 1080]), dict(g2, layout="MP-G01")):
            self.assertFalse(CA.selection_valid(bad, "MP-G02"), bad)
        self.assertFalse(CA.selection_valid(g2, "CR-G01"))
        doc = CA.load()
        self.assertEqual(CA.verify(doc), [])
        edited = json.loads(json.dumps(doc))
        edited["authorities"]["records"]["owner_canvas_selection_mp_g02"]["quote"] = "approved"
        edited["contract_sha256"] = CA._canonical_sha({k: v for k, v in edited.items() if k != "contract_sha256"})
        self.assertIn("MP-G02 owner canvas selection record or its digest", CA.verify(edited))

    def test_classify_needs_an_explicit_false_calibration_flag_and_approvals_that_are_exactly_true(self):
        real = CA.destination_canvases
        patched = lambda: [dict(p, approved=True, production_eligible=True) if p["profile"] == CA.CALIBRATION_PROFILE else p for p in real()]  # noqa: E731
        base = {"canvas_authority": "provider-generation", "canvas": [2560, 1440], "destination_profile": CA.CALIBRATION_PROFILE}
        with mock.patch.object(CA, "destination_canvases", patched):
            self.assertFalse(CA.classify(dict(base, owner_approval=True, independent_certification=True))["destination_asset"], "unflagged output")
            self.assertFalse(CA.classify(dict(base, calibration_only=False, owner_approval="yes", independent_certification=1))["destination_asset"])
            self.assertFalse(CA.classify(dict(base, calibration_only=None, owner_approval=True, independent_certification=True))["destination_asset"])
            self.assertTrue(CA.classify(dict(base, calibration_only=False, owner_approval=True, independent_certification=True))["destination_asset"],
                            "control: an explicit non-calibration output with exact approvals on an approved profile")
        self.assertFalse(CA.classify(dict(base, calibration_only=False, owner_approval=True, independent_certification=True))["destination_asset"],
                         "the real matrix approves no destination profile")

    def test_the_dry_run_fails_closed_on_a_stale_or_edited_contract(self):
        def state_with(doc):
            with tempfile.TemporaryDirectory() as d:
                f = Path(d) / "contract.json"
                if doc is not None:
                    f.write_text(json.dumps(doc))
                with mock.patch.object(CA, "OUT", f):
                    s = D.load_state()
            return s
        ok = state_with(copy.deepcopy(COMMITTED))
        self.assertEqual((ok["calibration_canvas_choice"], ok["calibration_canvas_engineering"], ok["calibration_canvas_contract_problems"]),
                         (CA.CALIBRATION_PROFILE, True, []), "control: the committed contract verifies")
        edited = copy.deepcopy(COMMITTED)
        edited["proposed_hidpi_records"][0]["derived_virtual_geometry"]["horizon_y_norm"] = 0.6
        rehashed = copy.deepcopy(edited)
        rehashed["contract_sha256"] = CA._canonical_sha({k: v for k, v in rehashed.items() if k != "contract_sha256"})
        reselected = copy.deepcopy(COMMITTED)
        reselected["authorities"]["records"]["owner_canvas_selection"]["quote"] = "edited"
        reselected["contract_sha256"] = CA._canonical_sha({k: v for k, v in reselected.items() if k != "contract_sha256"})
        for name, doc, reason in (("edited", edited, "contract digest"), ("rehashed", rehashed, "does not hash to its digest"),
                                  ("reselected", reselected, "owner canvas selection"), ("missing", None, "no calibration canvas authority contract")):
            s = state_with(doc)
            self.assertIsNone(s["calibration_canvas_choice"], name)
            self.assertFalse(s["calibration_canvas_engineering"], name)
            self.assertTrue(any(reason in w for w in s["calibration_canvas_contract_problems"]), (name, s["calibration_canvas_contract_problems"]))
            unmet = set(D.evaluate(s)["steps"][0]["unmet"])
            self.assertTrue({"calibration-canvas", "calibration-canvas-owner-selection", "calibration-canvas-engineering"} <= unmet, name)


if __name__ == "__main__":
    unittest.main()

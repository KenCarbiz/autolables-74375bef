"""2027 evidence intake: candidates keep their sources and raw readings, conflicts are preserved, nothing is verified, V5 stays held."""
import copy
import hashlib
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import evidence_intake as EI
from common import MEDIA, claims, load


class Intake(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.docs = EI.load_all()
        cls.body = EI.build()

    def test_committed_queue_is_a_fresh_derivation(self):
        self.assertEqual(load(EI.QUEUE_OUT), json.loads(json.dumps(self.body)))

    def test_nothing_is_verified(self):
        c = self.body["counts"]
        self.assertEqual((c["verified"], c["certified"]), (0, 0))
        self.assertGreater(c["candidate_records"], 100)
        for d in self.docs.values():
            self.assertEqual(claims(d), [])
        self.assertTrue(claims({"x": {"verified": True}}))

    def test_conflicts_keep_every_raw_reading(self):
        conf = {c["id"]: [r["value"] for r in c["readings"]] for c in self.docs["conflicts"]["conflicts"] + self.docs["conflicts"]["resolved_by_owner"]}
        self.assertTrue({"KCN", "KNC"} <= set(conf["kcn-vs-knc"]))
        self.assertTrue({"YCT", "VCT-G", "VCT-N"} <= set(conf["yct-vs-vct"]))
        self.assertTrue({"B4317", "84317"} <= set(conf["b4317-vs-84317"]))
        self.assertTrue({"198.5 in", "199.2 in"} <= set(conf["qx65-length"]))
        self.assertEqual(set(conf["revisions-distinct"]), {"2027", "2027.5", "2027 (QX65 title)", "2027 MID-YEAR CHANGE"})
        self.assertNotIn("qx80-luxe-upholstery", conf)
        self.assertIn("qx80-luxe-upholstery", {c["id"] for c in self.docs["conflicts"]["running_changes"]})
        bad = copy.deepcopy(self.docs["conflicts"])
        bad["conflicts"][0]["resolved_value"] = "KNC"
        self.assertTrue(EI.check_conflicts(bad))
        self.assertTrue(all(len(c["readings"]) >= 2 for c in self.docs["conflicts"]["conflicts"]))
        bad = copy.deepcopy(self.docs["conflicts"])
        bad["conflicts"][0]["readings"] = bad["conflicts"][0]["readings"][:1]
        self.assertTrue(any("two or more" in w for w in EI.check_conflicts(bad)))
        for text in ("hold RCJ as the page reading", "provider decodes are wrong on model code"):
            bad = copy.deepcopy(self.docs["conflicts"])
            bad["conflicts"][0]["resolution"] = text
            self.assertTrue(any("preference" in w for w in EI.check_conflicts(bad)), text)
        self.assertIn("qx65-sport-alt-text", {n["id"] for n in self.docs["conflicts"]["basis_notes"]})
        self.assertIn("PURE (provider-decoded grade", json.dumps(next(c for c in self.docs["conflicts"]["conflicts"] if c["id"] == "qx60-pure")))

    def test_every_reading_keeps_its_evidence_count(self):
        conf = {c["id"]: c for c in self.docs["conflicts"]["conflicts"] + self.docs["conflicts"]["resolved_by_owner"]}
        counts = lambda cid: [(r["value"], r["evidence_count"]) for r in conf[cid]["readings"]]  # noqa: E731
        self.assertIn(("KCN", 18), counts("kcn-vs-knc"))
        self.assertIn(("KNC", 1), counts("kcn-vs-knc"))
        self.assertIn(("84317", 35), counts("b4317-vs-84317"))
        self.assertIn(("B4317", 1), counts("b4317-vs-84317"))
        self.assertIn(("YCT", 6), counts("yct-vs-vct"))
        self.assertTrue({"VCT-G", "VCT-N"} <= {v for v, _ in counts("yct-vs-vct")})
        self.assertEqual(sorted(counts("qx65-length")), [("198.5 in", 4), ("198.9 in", 3), ("199.2 in", 1)])
        self.assertIn("Owner's Manual", conf["qx65-length"]["note"])
        ad = counts("qx60-approach-departure")
        self.assertEqual(sum(n for v, n in ad if v.startswith("14.7 / 21.1")), 4)
        self.assertEqual(sum(n for v, n in ad if v.startswith("15 / 22.5")), 3)
        self.assertIn("not a decision", conf["qx60-approach-departure"]["research_pass_4_explanation"])
        self.assertIn(("machined sport-design", 1), counts("qx65-sport-wheel"))
        self.assertIn("contradicts itself", conf["qx65-sport-wheel"]["note"])
        rev = dict(counts("revisions-distinct"))
        self.assertEqual((rev["2027.5"], rev["2027"], rev["2027 (QX65 title)"]), (49, 46, 84))
        self.assertIn("2027 MID-YEAR CHANGE", rev)
        self.assertIn("qx60-approach-departure", conf)
        self.assertTrue(all("not a decision" in c.get("research_pass_3_confidence", "not a decision") for c in conf.values()))
        bad = copy.deepcopy(self.docs["conflicts"])
        del bad["conflicts"][0]["readings"][0]["evidence_count"]
        self.assertTrue(any("evidence count" in w for w in EI.check_conflicts(bad)))
        self.assertEqual(self.body["queue"][0]["priority"], 1)
        self.assertTrue(all("evidence_counts" in q for q in self.body["queue"] if q["kind"] == "conflict"))

    def test_research_pass_3_is_extracted_records_only(self):
        p3 = self.docs["pass3"]
        self.assertEqual(len(p3["records"]), 52)
        self.assertTrue(all(r["read_method"] in EI.READ_METHODS and r["url"] and r["retrieved"] and r["quoted_value"] for r in p3["records"]))
        self.assertEqual(p3["label_counts"]["code_readings"], {"KCN": 18, "KNC": 0, "84317": 35, "B4317": 0, "YCT": 6, "VCT": 0})
        self.assertEqual([p.name for p in EI.EVIDENCE.rglob("*") if p.suffix.lower() in (".pdf", ".png", ".jpg", ".jpeg", ".webp", ".tif")], [])
        bad = copy.deepcopy(p3)
        bad["records"][0]["read_method"] = "unknown"
        self.assertTrue(EI.check_pass3(bad))
        bad = copy.deepcopy(p3)
        bad["records"][0]["url"] = ""
        self.assertTrue(EI.check_pass3(bad))
        bad = copy.deepcopy(p3)
        bad["records"][0]["status"] = "verified"
        self.assertTrue(EI.check_pass3(bad))
        with tempfile.TemporaryDirectory() as tmp:
            bad = copy.deepcopy(p3)
            bad["records"][0]["read_method"] = "unknown"
            path = Path(tmp) / "pass3.json"
            path.write_text(json.dumps(bad))
            with mock.patch.object(EI, "PASS3", path):
                with self.assertRaises(ValueError):
                    EI.load_all()
        dims = {f["field"]: f for f in self.docs["dimensions"]["facts"]}
        self.assertIn("G1-01", dims["wheelbase"]["research_pass_3"]["records"])
        self.assertEqual(dims["rear_track"]["value_m"], 1.69926)
        self.assertEqual(dims["front_overhang"]["status"], EI.ADOPTED_STATUS)
        self.assertFalse(self.docs["dimensions"]["can_satisfy_v5"])
        req = {d["id"]: d["status"] for d in self.body["document_requests"]}
        self.assertIn("owner-adopted Pathfinder proxy", req["D4"])
        self.assertIn("original Monroneys", req["D2"])
        self.assertTrue(req["D8"].startswith("closed by owner decision (comment 7865331244"))
        self.assertIn("no legal conclusion", self.docs["architecture"]["emblem_and_lettering"]["standing"])

    def test_platform_twin_evidence_is_never_qx60_dimension_evidence(self):
        p4 = self.docs["pass4"]
        self.assertEqual(EI.platform_twin_ids(p4, {}), {"P4-G1-01", "P4-G1-02"})
        twins = EI.platform_twin_ids(p4, self.docs["pass5"])
        self.assertEqual(twins, {"P4-G1-01", "P4-G1-02"} | {r["id"] for r in self.docs["pass5"]["records"]})
        self.assertEqual(EI.check_pass4(p4), [])
        dims = copy.deepcopy(self.docs["dimensions"])
        self.assertEqual(EI.check_dimensions(dims, twins), [])
        for fact in ({"field": "front_overhang_proxy", "value_in": 38.7, "value_m": 38.7 * 0.0254, "status": "candidate", "review": EI.REVIEW, "sources": [{"ref": "P4-G1-01"}]},
                     {"field": "rear_overhang_proxy", "value_in": 44.4, "value_m": 44.4 * 0.0254, "status": "candidate", "review": EI.REVIEW, "note": "from the Pathfinder test"}):
            bad = copy.deepcopy(dims)
            bad["facts"].append(fact)
            self.assertTrue(any("platform-twin evidence is never QX60" in w for w in EI.check_dimensions(bad, twins)), fact["field"])
        bad = copy.deepcopy(dims)
        bad["platform_twin_proxies"][0]["may_feed"] = ["V5"]
        self.assertTrue(any("never feeds V5" in w for w in EI.check_dimensions(bad, twins)))
        bad = copy.deepcopy(dims)
        bad["platform_twin_proxies"][0].pop("owner_adoption")
        self.assertTrue(any("feeds nothing without the owner adoption" in w for w in EI.check_dimensions(bad, twins)))
        bad = copy.deepcopy(dims)
        bad["platform_twin_proxies"][0]["may_feed"] = ["the all-model worst-case envelope"]
        self.assertTrue(any("never feeds" in w for w in EI.check_dimensions(bad, twins)))
        forged = copy.deepcopy(dims)
        for x in forged["facts"]:
            if x["field"] in ("front_overhang", "rear_overhang"):
                x["owner_adoption"] = dict(x["owner_adoption"], comment_id=1)
        self.assertTrue(any("owner adoption" in w for w in EI.check_dimensions(forged, twins)), "a forged citation is not an adoption")
        bad = copy.deepcopy(dims)
        next(x for x in bad["facts"] if x["field"] == "ground_clearance")["status"] = EI.ADOPTED_STATUS
        self.assertTrue(any("ground_clearance: an owner-adopted proxy carries the owner adoption record" in w for w in EI.check_dimensions(bad, twins)))
        bad = copy.deepcopy(p4)
        next(r for r in bad["records"] if r["id"] == "P4-G1-01")["may_feed"] = ["the worst-case vehicle envelope"]
        self.assertTrue(EI.check_pass4(bad))
        bad = copy.deepcopy(p4)
        next(r for r in bad["records"] if r["id"] == "P4-G1-02").pop("evidence_class")
        self.assertTrue(any("classed as platform-twin" in w for w in EI.check_pass4(bad)))
        with tempfile.TemporaryDirectory() as tmp:
            bad = copy.deepcopy(dims)
            bad["facts"].append({"field": "front_overhang_proxy", "value_in": None, "value_m": None, "status": "candidate", "review": EI.REVIEW, "refs": ["P4-G1-01"]})
            path = Path(tmp) / "dims.json"
            path.write_text(json.dumps(bad))
            with mock.patch.object(EI, "DIMENSIONS", path):
                with self.assertRaises(ValueError):
                    EI.load_all()
            bad = copy.deepcopy(p4)
            next(r for r in bad["records"] if r["id"] == "P4-G1-01")["may_feed"] = ["V5"]
            path = Path(tmp) / "pass4.json"
            path.write_text(json.dumps(bad))
            with mock.patch.object(EI, "PASS4", path):
                with self.assertRaises(ValueError):
                    EI.load_all()
        self.assertEqual(self.docs["dimensions"]["derived_combined_overhang_in"]["QX60"], 83.8)
        self.assertEqual((p4["derived_combined_overhang_in"]["QX65"]["value"], p4["derived_combined_overhang_in"]["QX80"]["value"]), (84.3, 90.1))
        px = self.docs["dimensions"]["platform_twin_proxies"][0]
        self.assertIn("7859671657", px["body_change_note"])
        self.assertIn("2026", px["body_change_note"])
        self.assertIn("unmeasured", px["body_change_note"])

    def test_imagery_standard_is_an_owner_accepted_risk(self):
        c = next(x for x in self.docs["architecture"]["compliance_items"] if x["id"] == "infiniti-digital-program-imagery-standard")
        self.assertEqual((c["status"], c["closed_by"]["comment_id"], c["linked_to"], c["legal_conclusion"]), ("owner-accepted-risk", 7859667817, "D8", None))
        self.assertEqual(c["source"]["date"], "2025-04-03")
        self.assertTrue(any("only appear once in the background or frame" in q for q in c["quotes"]))
        self.assertTrue(any("No non-INFINITI provided CGI imagery is acceptable" in q for q in c["quotes"]))
        self.assertNotIn("infiniti-digital-program-imagery-standard", {x["id"] for x in self.body["owner_review_items"]})
        self.assertIn("infiniti-digital-program-imagery-standard", {x["id"] for x in self.body["owner_accepted_risks"]})
        self.assertIn("Harte INFINITI", dict((d["id"], d["status"]) for d in self.body["document_requests"])["D8"])
        for k, v in (("status", "resolved"), ("legal_conclusion", "permitted"), ("linked_to", None), ("quotes", [])):
            bad = copy.deepcopy(self.docs["architecture"])
            bad["compliance_items"][0][k] = v
            self.assertTrue(EI.check_compliance(bad), k)
        bad = copy.deepcopy(self.docs["architecture"])
        bad["compliance_items"][0]["closed_by"]["comment_id"] = 1
        self.assertTrue(EI.check_compliance(bad), "closing needs the recorded owner acceptance")

    def test_owner_resolved_conflicts_cite_the_decisions_and_keep_readings(self):
        res = {c["id"]: c for c in self.docs["conflicts"]["resolved_by_owner"]}
        self.assertEqual({k: v["owner_resolution"]["comment_id"] for k, v in res.items()}, {"qx60-approach-departure": 7859671657, "qx65-length": 7859676133})
        self.assertEqual(sorted((r["value"], r["evidence_count"], r["owner_status"]) for r in res["qx65-length"]["readings"]),
                         [("198.5 in", 4, "adopted"), ("198.9 in", 3, "kept: with-plate-bracket basis"), ("199.2 in", 1, "kept: single source, not adopted")])
        self.assertIn("body style", res["qx60-approach-departure"]["owner_resolution"]["basis"])
        self.assertEqual(len(res["qx60-approach-departure"]["readings"]), 4)
        self.assertNotIn("qx65-length", {c["id"] for c in self.docs["conflicts"]["conflicts"]})
        f = {x["field"]: x for x in self.docs["dimensions"]["facts"]}
        self.assertEqual(f["approach_departure_deg"]["owner_resolution"]["values"]["departure_without_tow_hitch_deg"], 22.6)
        for mutate in (lambda c: c["owner_resolution"].update(comment_id=1), lambda c: c.update(readings=c["readings"][:1])):
            bad = copy.deepcopy(self.docs["conflicts"])
            mutate(bad["resolved_by_owner"][0])
            self.assertTrue(EI.check_conflicts(bad))
        self.assertIn("owner-adopted-proxy:qx60-overhang", {q["id"] for q in self.body["queue"]})

    def test_d8_is_closed_for_harte_only(self):
        el = self.docs["architecture"]["emblem_and_lettering"]
        d = el["owner_decision"]
        self.assertEqual((d["comment_id"], d["option"], d["scope"], d["legal_conclusion"]), (7865331244, 1, "Harte INFINITI's own marketing only", None))
        self.assertTrue(any("pinned by sha256" in c for c in d["constraints"]))
        self.assertTrue(any("another dealer needs a separate decision" in c for c in d["constraints"]))

    def test_research_pass_5_corroborates_the_proxy_without_changing_it(self):
        p5 = self.docs["pass5"]
        self.assertEqual(len(p5["records"]), 31)
        self.assertEqual(EI.check_pass5(p5), [])
        rsov = [r for r in p5["records"] if "RSOV" in r["topic"]]
        self.assertEqual(len(rsov), 2)
        self.assertTrue(all("needs review" in r["interpretation"] and EI.SHA.fullmatch(r["document_sha256"]) for r in rsov))
        px = self.docs["dimensions"]["platform_twin_proxies"][0]["corroboration_research_pass_5"]
        self.assertEqual([x["report"] for x in px["rear_axle_to_rear_surface_mm"]], ["v14088R001", "v14089R001"])
        self.assertEqual(px["rear_axle_to_rear_surface_mm"][0]["sha256"], "6b6e32f2a75a60eb50bf66d52937ebb2cbce9ce7c9bc5acf76314a3ca6cc24d1")
        self.assertEqual(px["adopted_values_unchanged"], {"front_mm": 982.0, "rear_mm": 1146.52})
        self.assertEqual(px["adopted_rear_minus_measured_pathfinder_rear_mm"], 19.52)
        f = {x["field"]: x for x in self.docs["dimensions"]["facts"]}
        self.assertEqual((f["front_overhang"]["value_mm"], f["rear_overhang"]["value_mm"]), (982.0, 1146.52))
        for k, v in (("evidence_class", "qx60"), ("document_sha256", "abc"), ("interpretation", "")):
            bad = copy.deepcopy(p5)
            rec = next(r for r in bad["records"] if "RSOV" in r["topic"])
            rec[k] = v
            self.assertTrue(EI.check_pass5(bad), k)
        bad = copy.deepcopy(p5)
        bad["records"][0]["may_feed"] = ["QX60 angles"]
        self.assertTrue(EI.check_pass5(bad))
        with tempfile.TemporaryDirectory() as tmp:
            bad = copy.deepcopy(p5)
            bad["records"][0]["evidence_class"] = "qx60"
            path = Path(tmp) / "pass5.json"
            path.write_text(json.dumps(bad))
            with mock.patch.object(EI, "PASS5", path):
                with self.assertRaises(ValueError):
                    EI.load_all()

    def test_pathfinder_angles_never_replace_qx60_angles(self):
        d = self.docs["dimensions"]
        cmp = d["platform_twin_comparison"]
        self.assertIn("same platform, different body", cmp["classification"])
        self.assertEqual(cmp["same"], {"wheelbase_in": 114.2, "track_front_in": 66.9, "track_rear_in": 66.9})
        self.assertEqual(cmp["differ"]["angles_deg"]["pathfinder"], {"approach": 15.6, "departure": 20.9, "breakover": 15.6})
        self.assertIn("pathfinder_rock_creek", cmp)
        f = {x["field"]: x for x in d["facts"]}
        self.assertEqual(f["approach_departure_deg"]["owner_resolution"]["values"]["approach_deg"], 14.7)
        bad = copy.deepcopy(d)
        v = next(x for x in bad["facts"] if x["field"] == "approach_departure_deg")["owner_resolution"]["values"]
        v.update(approach_deg=15.6, departure_deg=20.9, breakover_deg=15.6)
        self.assertIn("the Pathfinder angles never replace the QX60 angles", EI.check_dimensions(bad))
        bad = copy.deepcopy(d)
        bad["platform_twin_comparison"]["classification"] = "same car"
        self.assertTrue(EI.check_dimensions(bad))
        self.assertFalse(d["can_satisfy_v5"])

    def test_revisions_stay_distinct(self):
        labels = {r["vin"]: r["revision_label"] for r in self.docs["stickers"]["owner_held"]}
        self.assertEqual(labels["JN8AZ3DB4V9470496"], "2027.5")
        self.assertEqual(labels["5N1AC0EX8VC610764"], "2027 MID-YEAR CHANGE")
        self.assertEqual(labels["5N1AL1F83VC332112"], "2027")
        bad = copy.deepcopy(self.docs["stickers"])
        next(r for r in bad["owner_held"] if r["vin"] == "JN8AZ3DB4V9470496")["revision_label"] = "2027"
        self.assertTrue(any("revision label" in w for w in EI.check_stickers(bad)))

    def test_owner_held_copies_are_vin_identity_only(self):
        for r in self.docs["stickers"]["owner_held"]:
            self.assertIn("VIN identity only", r["use"])
            self.assertIsNone(r["transcription"]["reviewed_by"])
        bad = copy.deepcopy(self.docs["stickers"])
        bad["owner_held"][0]["structural_reading"]["paint_code"] = "QBE"
        self.assertTrue(any("structural reading" in w for w in EI.check_stickers(bad)))
        bad = copy.deepcopy(self.docs["stickers"])
        bad["owner_held"][0]["use"] = "dimension certification"
        self.assertTrue(EI.check_stickers(bad))
        self.assertTrue(all(r["independent_reread"]["result"] == "not verifiable" for r in self.docs["stickers"]["web_indexed"]))

    def test_candidates_are_reviewable_and_never_verified(self):
        bad = copy.deepcopy(self.docs["candidates"])
        bad["candidates"][0]["status"] = "evidence-verified"
        self.assertTrue(EI.check_candidates(bad))
        bad = copy.deepcopy(self.docs["candidates"])
        bad["candidates"][0]["independent_reread"]["claim"] = "60-99"
        self.assertTrue(any("not in the re-read" in w for w in EI.check_candidates(bad)))
        bad = copy.deepcopy(self.docs["candidates"])
        bad["candidates"][0]["independent_reread"]["result"] = "verified"
        self.assertTrue(any("never recorded as verification" in w for w in EI.check_candidates(bad)))

    def test_qx60_dimension_draft_cannot_satisfy_v5_and_never_splits_overhang(self):
        d = self.docs["dimensions"]
        self.assertFalse(d["can_satisfy_v5"])
        f = {x["field"]: x for x in d["facts"]}
        self.assertEqual((f["wheelbase"]["value_m"], f["front_track"]["value_m"], f["body_width"]["value_m"], f["overall_length"]["value_m"], f["overall_height"]["value_m"]),
                         (2.90068, 1.69926, 1.9812, 5.0292, 1.77038))
        self.assertEqual(d["tyres"]["standard"]["value"], "P255/50HR20")
        self.assertEqual(d["tyres"]["nominal_unloaded_radius_m"]["P255/50R20"], 0.3815)
        self.assertEqual((f["front_overhang"]["status"], f["front_overhang"]["owner_adoption"]["comment_id"]), (EI.ADOPTED_STATUS, 7859667817))
        self.assertEqual((f["front_overhang"]["value_mm"], f["rear_overhang"]["value_mm"]), (982.0, 1146.52))
        self.assertAlmostEqual(f["front_overhang"]["value_m"] + f["rear_overhang"]["value_m"], f["total_overhang"]["value_m"], places=5)
        self.assertEqual(f["wheelbase"]["independent_reread"]["result"].split(":")[0], "not verifiable")
        for k, v in (("can_satisfy_v5", True),):
            self.assertTrue(EI.check_dimensions(dict(d, **{k: v})))
        bad = copy.deepcopy(d)
        next(x for x in bad["facts"] if x["field"] == "front_overhang").update(status="candidate", value_in=41.9, value_m=41.9 * 0.0254)
        self.assertIn("the overhang is never split except by the recorded owner adoption", EI.check_dimensions(bad))
        bad = copy.deepcopy(d)
        next(x for x in bad["facts"] if x["field"] == "rear_overhang").pop("owner_adoption")
        self.assertTrue(any("never split" in w or "owner adoption record" in w for w in EI.check_dimensions(bad)))
        bad = copy.deepcopy(d)
        next(x for x in bad["facts"] if x["field"] == "rear_overhang").update(value_m=1.2, value_in=1.2 / 0.0254)
        self.assertIn("the adopted front and rear overhangs must add up to the published total", EI.check_dimensions(bad))
        self.assertNotIn("oem-dimensions", str(EI.DIMENSIONS))
        self.assertEqual(list((MEDIA / "evidence" / "oem-dimensions").glob("*infiniti-2027*")), [])

    def test_queue_puts_qx60_first_and_names_document_requests(self):
        q = self.body["queue"]
        self.assertEqual([x["priority"] for x in q], sorted(x["priority"] for x in q))
        first = [x["model"] for x in q if x["priority"] == 1 and x["model"]]
        self.assertTrue(first and set(first) == {"QX60"})
        self.assertEqual({d["id"] for d in self.body["document_requests"]}, {f"D{i}" for i in range(1, 9)})
        self.assertIn("Harte INFINITI DMS", json.dumps(self.body["document_requests"]))


class FirstCandidateClosure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import first_candidate_packet as FP
        cls.FP = FP
        cls.rows = FP.evidence_closure()

    def test_both_vins_are_kept_ranked_and_unchanged(self):
        FP = self.FP
        self.assertEqual([(r["vin"], r["rank"]) for r in self.rows], [("5N1AL1HZ6VC346379", "primary"), ("5N1AL1F83VC332112", "secondary")])
        self.assertIn("Harte DMS", self.rows[0]["rank_reason"])
        self.assertIn("rooftop caveat", self.rows[1]["rank_reason"])
        self.assertIn("Kelly INFINITI", self.rows[1]["rank_reason"])
        self.assertEqual(FP.closure_problems(self.rows), [])

    def test_the_four_questions_stay_separate(self):
        a, b = self.rows
        self.assertEqual((a["c_codes"]["paint_code"]["value"], b["c_codes"]["paint_code"]["value"]), ("XKJ", "QBE"))
        for r in self.rows:
            self.assertEqual(r["a_vin_identity"]["evidence"], "owner-held-oem-informational-copy")
            self.assertIsNone(r["a_vin_identity"]["reviewed_by"])
            self.assertFalse(r["b_stock_and_rooftop"]["exact_stock_confirmed"])
            self.assertEqual(r["b_stock_and_rooftop"]["third_party_listing"]["record"], "P4-G5-01")
            self.assertIn(r["vin"], r["b_stock_and_rooftop"]["third_party_listing"]["reading"])
            self.assertEqual(r["b_stock_and_rooftop"]["snapshot"]["captured"], "2026-12-15T19:40Z")
            self.assertIn("unpinned", r["c_codes"]["wheel"]["status"])
            d = r["d_v5_dimensions"]
            self.assertFalse(d["can_satisfy_v5"])
            self.assertEqual({k: v["value_mm"] for k, v in d["owner_adopted_proxy"].items()}, {"front_overhang": 982.0, "rear_overhang": 1146.52})
            self.assertTrue(all("not OEM" in v["standing"] for v in d["owner_adopted_proxy"].values()))
        self.assertIn("George Harte INFINITI", a["b_stock_and_rooftop"]["third_party_listing"]["reading"])

    def test_closure_refuses_dropped_or_reordered_vins_claimed_stock_and_proxies_turned_oem(self):
        FP = self.FP
        self.assertTrue(FP.closure_problems(self.rows[:1]))
        self.assertTrue(FP.closure_problems(list(reversed(self.rows))))
        for path, value in ((("b_stock_and_rooftop", "exact_stock_confirmed"), True), (("d_v5_dimensions", "can_satisfy_v5"), True)):
            bad = copy.deepcopy(self.rows)
            bad[0][path[0]][path[1]] = value
            self.assertTrue(FP.closure_problems(bad), path)
        bad = copy.deepcopy(self.rows)
        bad[1]["d_v5_dimensions"]["owner_adopted_proxy"]["front_overhang"]["standing"] = "OEM"
        self.assertTrue(FP.closure_problems(bad))
        bad = copy.deepcopy(self.rows)
        bad[1]["rank_reason"] = "secondary"
        self.assertIn("the secondary VIN lost its rooftop caveat", FP.closure_problems(bad))
        bad = copy.deepcopy(self.rows)
        del bad[0]["c_codes"]
        self.assertTrue(FP.closure_problems(bad))
        with mock.patch.object(FP, "closure_problems", return_value=["x"]):
            with self.assertRaises(ValueError):
                FP.evidence_closure()


class PhotoEvidence(unittest.TestCase):
    RASTER = (".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif", ".tif", ".tiff", ".bmp", ".avif")

    @classmethod
    def setUpClass(cls):
        cls.doc = load(EI.PHOTOS)
        cls.codes = EI.paint_codes(EI.load_all())

    def problems(self, doc):
        return EI.check_photos(doc, self.codes)

    def test_no_image_files_are_committed(self):
        import hashlib
        import subprocess
        from common import OUT, REPO
        for d in (EI.EVIDENCE.parent, OUT):
            found = [str(p) for p in d.rglob("*") if p.suffix.lower() in self.RASTER]
            self.assertEqual(found, [], d)
        tracked = subprocess.run(["git", "ls-files", "-z"], cwd=REPO, capture_output=True, check=True).stdout.decode().split("\0")
        images = [t for t in tracked if t.lower().endswith(self.RASTER)]
        self.assertGreater(len(images), 0)
        banned = {e["owner_recorded_sha256"] for e in self.doc["entries"]} | {r["sha256"] for r in self.doc["source"]["review_derivatives_not_committed"]}
        names = {e["member"] for e in self.doc["entries"] if "QX" in e["member"]} | {r["name"] for r in self.doc["source"]["review_derivatives_not_committed"]}
        for t in images:
            p = REPO / t
            self.assertNotIn(Path(t).name, names, t)
            if p.exists():
                self.assertNotIn(hashlib.sha256(p.read_bytes()).hexdigest(), banned, t)

    def test_committed_photo_intake_is_clean_and_queued(self):
        self.assertEqual(self.problems(self.doc), [])
        self.assertEqual((len(self.doc["packs"]), len(self.doc["entries"]), len(self.doc["observations"])), (7, 141, 141))
        q = {i["id"] for i in EI.build()["queue"]}
        self.assertTrue({"photo:" + c["id"] for c in self.doc["correlations"]} | {"photo:originals"} <= q)
        self.assertTrue(all(c["closes"] is None for c in self.doc["correlations"]))
        self.assertEqual(self.doc["contradictions_with_pinned_sources"]["found"], [])

    def test_load_all_refuses_a_bad_photo_intake(self):
        bad = copy.deepcopy(self.doc)
        bad["originals"]["packs"]["P4"] = {"status": "held"}
        real = EI.load
        with mock.patch.object(EI, "load", lambda p: bad if p == EI.PHOTOS else real(p)):
            with self.assertRaises(ValueError):
                EI.load_all()

    def test_every_observation_carries_a_basis(self):
        for k in ("basis",):
            bad = copy.deepcopy(self.doc)
            del bad["observations"][3][k]
            self.assertIn("lacks a basis", " ".join(self.problems(bad)))
        for k in ("model", "grade"):
            bad = copy.deepcopy(self.doc)
            bad["observations"][3][k]["basis"] = ""
            self.assertIn("lacks a basis", " ".join(self.problems(bad)), k)
        self.assertTrue(all(o["basis"] and o["model"]["basis"] and o["grade"]["basis"] for o in self.doc["observations"]))

    def test_grade_needs_a_visible_badge_or_a_naming_source(self):
        by = {o["id"]: o for o in self.doc["observations"]}
        self.assertEqual(by["P1-04"]["grade"]["value"], "AUTOGRAPH")
        self.assertEqual(by["P3-07"]["grade"]["value"], "SPORT")
        self.assertEqual(by["P6-12"]["grade"]["value"], "AUTOGRAPH")
        for i in ("P1-11", "P1-12", "P5-27", "P6-18", "P6-03"):
            self.assertIsNone(by[i]["grade"]["value"], i)
        for i, g in (("P1-11", "AUTOGRAPH"), ("P5-27", "SPORT"), ("P6-18", "SPORT")):
            bad = copy.deepcopy(self.doc)
            o = next(x for x in bad["observations"] if x["id"] == i)
            o["grade"] = {"value": g, "basis": "badge visible in this frame: Autograph", "status": "observed"}
            self.assertIn("badge basis that does not map to this grade and model", " ".join(self.problems(bad)), i)
        bad = copy.deepcopy(self.doc)
        next(x for x in bad["observations"] if x["id"] == "P1-11")["grade"]["status"] = "observed"
        self.assertIn("not marked unobserved", " ".join(self.problems(bad)))

    def test_no_paint_code_dimension_or_part_id_from_a_photo(self):
        for change in (lambda o: o.update(notes="green paint KAD"), lambda o: o.update(notes="wheel 20 in"), lambda o: o.update(notes="width 1981 mm"),
                       lambda o: o.update(notes="part 40300-6SA0A")):
            bad = copy.deepcopy(self.doc)
            change(next(x for x in bad["observations"] if x["id"] == "P1-08"))
            self.assertIn("derives a paint code, dimension or part ID", " ".join(self.problems(bad)))
        for change in (lambda o: o.update(paint_code="unknown"), lambda o: o.update(epc=None)):
            bad = copy.deepcopy(self.doc)
            change(next(x for x in bad["observations"] if x["id"] == "P1-08"))
            self.assertIn("uses a forbidden key", " ".join(self.problems(bad)))
        bad = copy.deepcopy(self.doc)
        bad["correlations"][0]["observed"] += " (QBE)"
        self.assertIn("derives a paint code, dimension or part ID", " ".join(self.problems(bad)))

    def test_originals_are_not_held_and_photos_are_never_inputs(self):
        self.assertEqual(self.doc["originals"]["status"], "partially held privately: P1, P2, P3 and P7 verified; P4, P5 and P6 not held")
        self.assertEqual({k for k, v in self.doc["originals"]["packs"].items() if v == {"status": "not held"}}, {"P4", "P5", "P6"})
        for k, v in (("status", "held"), ("status", "not held; owner to supply 7 ZIPs; verify member sha256 on receipt")):
            bad = copy.deepcopy(self.doc)
            bad["originals"][k] = v
            self.assertIn("photo originals status must be", " ".join(self.problems(bad)), k)
        bad = copy.deepcopy(self.doc)
        bad["use"]["reference_image"] = True
        self.assertIn("never be a generation input", " ".join(self.problems(bad)))
        bad = copy.deepcopy(self.doc)
        bad["entries"][0]["description"] = "press caption"
        self.assertIn("fields other than the listed metadata", " ".join(self.problems(bad)))
        bad = copy.deepcopy(self.doc)
        bad["correlations"][1]["closes"] = "qx60-sport-wheel"
        self.assertIn("close nothing", " ".join(self.problems(bad)))




class PhotoContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docs = EI.load_all()
        cls.doc = docs["photos"]
        cls.codes = EI.paint_codes(docs)
        cls.refs = EI.photo_refs(docs)

    def check(self, doc):
        return " | ".join(EI.check_photos(doc, self.codes, self.refs))

    def refused(self, change, expect):
        bad = copy.deepcopy(self.doc)
        change(bad)
        problems = self.check(bad)
        self.assertIn(expect, problems)
        return problems

    def accepted(self, change):
        ok = copy.deepcopy(self.doc)
        change(ok)
        self.assertEqual(self.check(ok), "")

    @staticmethod
    def obs(doc, i):
        return next(o for o in doc["observations"] if o["id"] == i)

    @staticmethod
    def entry(doc, i):
        return next(e for e in doc["entries"] if e["id"] == i)

    def test_valid_controls(self):
        self.assertEqual(self.check(self.doc), "")
        by = {o["id"]: o for o in self.doc["observations"]}
        self.assertEqual([(by[i]["grade"]["value"], by[i]["grade"]["basis"]) for i in ("P1-01", "P3-07", "P6-12", "P3-03", "P3-01")],
                         [("AUTOGRAPH", "badge visible in this frame: Autograph"), ("SPORT", "badge visible in this frame: QX60 SPORT"),
                          ("AUTOGRAPH", "badge visible in this frame: Autograph"), ("SPORT", "member file name names the SPORT grade"),
                          ("SPORT", "archive name names the SPORT grade")])
        self.assertEqual(set(self.doc["use"]), EI.PHOTO_USE_KEYS)
        self.assertIn("observational evidence for review only", self.doc["use_rule"])
        self.accepted(lambda d: self.obs(d, "P1-08").update(notes="two-tone with a dark roof"))
        self.accepted(lambda d: self.obs(d, "P3-07")["grade"].update(basis="badge visible in this frame: QX60 SPORT (partly legible)"))

    def test_badge_basis_is_bound_to_the_grade_model_and_visible_text(self):
        msg = "badge basis that does not map to this grade and model"
        self.refused(lambda d: self.obs(d, "P1-01")["grade"].update(value="SPORT"), msg)
        self.refused(lambda d: self.obs(d, "P5-27")["grade"].update(value="SPORT", basis="badge visible in this frame: ", status="observed"), msg)
        self.refused(lambda d: self.obs(d, "P1-11")["grade"].update(value="AUTOGRAPH", basis="badge visible in this frame: BRIDGESTONE", status="observed"), msg)
        self.refused(lambda d: self.obs(d, "P1-02")["grade"].update(value="AUTOGRAPH", basis="badge visible in this frame: INFINITI", status="observed"), msg)
        self.refused(lambda d: self.obs(d, "P1-08")["grade"].update(value="AUTOGRAPH", basis="badge visible in this frame: Autograph", status="observed"), msg)

        def qx60_badge_on_qx65(d):
            o = self.obs(d, "P5-30")
            o["badge_text_visible"].append("QX60 SPORT")
            o["grade"] = {"value": "SPORT", "basis": "badge visible in this frame: QX60 SPORT", "status": "observed"}
        self.refused(qx60_badge_on_qx65, msg)
        with mock.patch.dict(EI.PHOTO_BADGES, {"autograph sport": ("AUTOGRAPH", {"QX60"})}):
            def remapped(d):
                o = self.obs(d, "P1-01")
                o["badge_text_visible"].append("Autograph Sport")
                o["grade"] = {"value": "SPORT", "basis": "badge visible in this frame: Autograph Sport", "status": "observed"}
            self.refused(remapped, msg)

    def test_grade_enum_and_name_bases_are_exact(self):
        self.refused(lambda d: self.obs(d, "P3-03")["grade"].update(value="PORT"), "outside the closed QX60 enum")
        self.refused(lambda d: self.obs(d, "P3-03")["grade"].update(value="", basis="member file name names the  grade"), "outside the closed QX60 enum")
        self.refused(lambda d: self.obs(d, "P3-01")["grade"].update(value="QX60", basis="archive name names the QX60 grade"), "outside the closed QX60 enum")
        self.refused(lambda d: self.obs(d, "P4-01")["grade"].update(value="PURE", basis="member file name names the PURE grade", status="observed"),
                     "outside the closed QX65 enum")
        self.refused(lambda d: self.obs(d, "P1-08")["grade"].update(value="SPORT", basis="member file name names the SPORT grade", status="observed"),
                     "member file name that does not name this model and grade")
        self.refused(lambda d: self.entry(d, "P3-03").update(member="2027 INFINITI QX60 TRANSPORT-9.jpg"), "member file name that does not name this model and grade")
        self.refused(lambda d: self.obs(d, "P3-03")["grade"].update(basis="member file name names the SPORT grade (and more)"), "a grade basis other than")

        def archive(d):
            for e in d["entries"]:
                if e["pack"] == "P3":
                    e["archive"] = "2027-infiniti-qx60-transport-grade - Photos.zip"
            next(p for p in d["packs"] if p["id"] == "P3")["archive"] = "2027-infiniti-qx60-transport-grade - Photos.zip"
        self.refused(archive, "an archive name that does not name this model and grade")

    def test_model_consistency(self):
        self.refused(lambda d: self.obs(d, "P1-01")["model"].update(value="QX65"), "a model its member file name does not name")
        self.refused(lambda d: self.obs(d, "P1-01")["model"].update(basis="archive name"), "a model its archive name does not name")
        self.refused(lambda d: self.obs(d, "P1-01")["model"].update(value="QX70"), "a model outside")
        self.refused(lambda d: self.obs(d, "P1-01")["model"].update(basis="looks like one"), "a model basis other than")

    def test_no_paint_code_dimension_tyre_size_or_part_id_anywhere(self):
        msg = "derives a paint code, dimension or part ID"
        for text in ("kad roof", "qbe", "20-in wheel", "20-inch wheel", '20" wheel', "20\u2033 wheel", "20\u201d wheel", "5 metres", "2 meters", "255/50R20", "P255/50HR20",
                     "403006SA0A", "40300\u20136SA0A", "\uff4b\uff41\uff44 roof", "20\uff49\uff4e wheel", "40300-6sa0a", "40300-6SA", "\uff14\uff10\uff13\uff10\uff10-6SA0A"):
            self.refused(lambda d: self.obs(d, "P1-08").update(notes="x " + text), msg)
        for where in (lambda d: d["gaps"][0].update(need="paint KAD"), lambda d: d["correlations"][0]["against"]["refs"].append("trim:QX60:AUTOGRAPH 20 in"),
                      lambda d: d["source"].update(handoff_rules="20 in"), lambda d: d["never_inferred"].append("qbe"),
                      lambda d: d["correlations"][0].update(note="20 in"), lambda d: d["contradictions_with_pinned_sources"].update(basis="KAD")):
            self.refused(where, msg)
        for key in ("Paint_Code", "EPC", "Dimensions"):
            self.refused(lambda d: self.obs(d, "P1-08").update({key: "x"}), "uses a forbidden key")
        self.accepted(lambda d: self.entry(d, "P1-01").update(copyright="\u00a9 2026 INFINITI"))

    def test_closed_key_sets(self):
        self.refused(lambda d: self.obs(d, "P1-08").update(caption="press caption"), "photo observation P1-08 keys are not exactly")
        self.refused(lambda d: self.obs(d, "P1-08")["grade"].update(source="x"), "photo observation P1-08 grade keys are not exactly")
        self.refused(lambda d: d.update(gps="41.7,-72.6"), "photo document keys are not exactly")
        self.refused(lambda d: d["originals"].update(path="/private/zips"), "photo originals keys are not exactly")
        self.refused(lambda d: d["source"].update(caption="x"), "photo source keys are not exactly")
        self.refused(lambda d: d["packs"][0].update(bytes=1), "photo pack P1 keys are not exactly")
        self.refused(lambda d: d["correlations"][0].update(status="closed"), "photo correlation qx60-autograph-wheel keys are not exactly")
        self.refused(lambda d: d["correlations"][0]["against"].update(value="x"), "against keys are not exactly")
        self.refused(lambda d: d["gaps"][0].update(status="closed"), "photo gap photo-originals keys are not exactly")

    def test_use_must_be_exactly_four_false_flags(self):
        msg = "must never be a generation input"
        self.refused(lambda d: d.update(use={"rule": "x"}), msg)
        self.refused(lambda d: d["use"].pop("background"), msg)
        self.refused(lambda d: d["use"].update(rule="x"), msg)
        self.refused(lambda d: d["use"].update(background=0), msg)
        self.refused(lambda d: d["use"].update(production_imagery=True), msg)

    def test_entries_are_locked_to_the_owner_inventory(self):
        msg = "differ from the locked owner inventory"
        self.assertEqual(self.doc["source"]["entries_lock_sha256"], EI.PHOTO_INVENTORY_LOCK)
        self.refused(lambda d: self.entry(d, "P1-04").update(owner_recorded_sha256="0" * 64), msg)
        self.refused(lambda d: self.entry(d, "P1-04").update(width=100), msg)
        self.refused(lambda d: self.entry(d, "P5-01").update(duplicate_of=None), msg)
        self.refused(lambda d: d["source"].update(entries_lock_sha256="0" * 64), msg)

    def test_ids_are_unique_and_entries_match_observations_one_to_one(self):
        self.refused(lambda d: d["packs"].append(dict(d["packs"][0])), "duplicate photo pack ids")
        self.refused(lambda d: d["entries"].append(dict(d["entries"][0])), "duplicate photo entry ids")
        self.refused(lambda d: d["observations"].append(copy.deepcopy(d["observations"][0])), "duplicate photo observation ids")
        self.refused(lambda d: d["observations"].append(copy.deepcopy(d["observations"][0])), "exactly one observation")
        self.refused(lambda d: d["observations"].pop(), "exactly one observation")
        self.refused(lambda d: d["observations"].append(dict(copy.deepcopy(d["observations"][0]), id="P1-99")), "exactly one observation")

    def test_packs_archives_counts_and_dimensions(self):
        self.refused(lambda d: self.entry(d, "P1-01").update(pack="P2"), "does not match its pack and archive")
        self.refused(lambda d: self.entry(d, "P1-01").update(archive="other.zip"), "does not match its pack and archive")
        self.refused(lambda d: d["packs"][0].update(entries=20), "photo pack P1 counts do not match")
        self.refused(lambda d: next(p for p in d["packs"] if p["id"] == "P5").update(unique=40), "photo pack P5 counts do not match")
        for v in (0, -1, True, 1.5, "100", None):
            self.refused(lambda d: self.entry(d, "P1-01").update(width=v), "not positive integers")

    def test_duplicates_are_canonical_and_digest_equal(self):
        msg = "which is missing, itself, a different digest or not canonical"
        self.refused(lambda d: self.entry(d, "P5-01").update(duplicate_of="P9-01"), msg)
        self.refused(lambda d: self.entry(d, "P4-01").update(duplicate_of="P4-01"), msg)
        self.refused(lambda d: self.entry(d, "P5-01").update(duplicate_of="P4-02"), msg)
        self.refused(lambda d: self.entry(d, "P4-01").update(duplicate_of="P5-01"), "photo entry P4-01 duplicates P5-01")
        self.refused(lambda d: self.obs(d, "P5-01").update(same_as="P4-02"), "same_as does not match")
        self.refused(lambda d: self.obs(d, "P4-01").update(same_as="P5-01"), "same_as does not match")

    def test_correlations_ids_photos_refs_and_counts(self):
        self.refused(lambda d: d["correlations"].append(copy.deepcopy(d["correlations"][0])), "duplicate photo correlation ids")
        bad_ref = "invalid id or references a photo"
        for change in ({"id": "Bad_ID"}, {"photos": ["P9-99"]}, {"photos": ["P4-*"]}, {"photos": []}, {"photos": ["P1-11", "P1-11"]}):
            self.refused(lambda d: d["correlations"][0].update(change), bad_ref)
        self.refused(lambda d: d["correlations"][0]["against"].update(refs=["trim:QX60:TOURING"]), "does not exist")
        self.refused(lambda d: d["correlations"][0]["against"].update(refs=[]), "does not exist")
        msg = "non-negative integer counts tied to its photos"
        for change in ({"undetermined": True}, {"conflicting": -1}, {"undetermined": 2.0}, {"undetermined": 1}, {"undetermined": 3}, {"guessed": 0},
                       {"markers_observed": 0}):
            self.refused(lambda d: d["correlations"][0]["counts"].update(change), msg)
        self.refused(lambda d: d["correlations"][0].update(counts={}), msg)
        self.refused(lambda d: d["correlations"][0].update(count_rule="anything"), msg)
        self.refused(lambda d: d["correlations"][0].update(closes="qx60-sport-wheel"), msg)
        mid = next(c for c in self.doc["correlations"] if c["id"] == "qx65-mid-year-markers")
        self.refused(lambda d: next(c for c in d["correlations"] if c["id"] == "qx65-mid-year-markers")["counts"].update(markers_observed=len(mid["photos"]) + 1), msg)
        self.assertTrue(all("*" not in p for c in self.doc["correlations"] for p in c["photos"]))
        self.assertEqual(len(mid["photos"]), 59)

    def test_wheel_counts_are_consistent_with_grade_observation(self):
        c = {x["id"]: x for x in self.doc["correlations"]}
        by = {o["id"]: o for o in self.doc["observations"]}
        for cid in ("qx60-autograph-wheel", "qx60-sport-wheel", "qx65-wheel", "qx80-dark-wheel"):
            unobserved = [p for p in c[cid]["photos"] if by[p]["grade"]["value"] is None]
            counted = sum(v for k, v in c[cid]["counts"].items() if k != "undetermined")
            self.assertEqual(c[cid]["counts"].get("undetermined", 0), len(unobserved), cid)
            self.assertEqual(counted + len(unobserved), len(c[cid]["photos"]), cid)
        self.assertEqual(c["qx60-autograph-wheel"]["counts"], {"appearance_consistent": 0, "conflicting": 0, "undetermined": 2})
        self.assertEqual(c["qx60-sport-wheel"]["counts"], {"appearance_consistent": 0, "conflicting": 0, "possible_conflict": 1})
        self.assertIn("legible on the review sheet", c["tyres"]["observed"])
        self.assertIn("re-encoded", self.doc["source"]["exclusion_limit"])

    def test_load_all_resolves_correlation_refs(self):
        bad = copy.deepcopy(self.doc)
        bad["correlations"][0]["against"]["refs"] = ["trim:QX60:TOURING"]
        real = EI.load
        with mock.patch.object(EI, "load", lambda p: bad if p == EI.PHOTOS else real(p)):
            with self.assertRaises(ValueError) as cm:
                EI.load_all()
        self.assertIn("does not exist", str(cm.exception))

    def test_photo_observations_are_counted_apart_from_candidate_records(self):
        counts = EI.build()["counts"]
        self.assertNotIn("photo_observations", counts["candidate_records_by_kind"])
        self.assertEqual(counts["candidate_records"], sum(counts["candidate_records_by_kind"].values()))
        self.assertEqual(counts["photo_evidence"]["observations"], 141)

    def test_lane_holds_no_binary_or_archive_files(self):
        import subprocess
        from common import OUT, REPO
        lane = [EI.EVIDENCE, OUT]
        files = [(p, p.read_bytes()) for d in lane for p in d.rglob("*") if p.is_file()]
        tracked = subprocess.run(["git", "ls-files", "-z", "--"] + [str(d.relative_to(REPO)) for d in lane], cwd=REPO, capture_output=True, check=True)
        for t in (x for x in tracked.stdout.decode().split("\0") if x):
            files.append((REPO / t, subprocess.run(["git", "show", ":" + t], cwd=REPO, capture_output=True, check=True).stdout))
        self.assertGreater(len(files), 20)
        self.assertEqual(EI.lane_file_problems(files), [])
        with tempfile.TemporaryDirectory() as tmp:
            t = Path(tmp)
            (t / "renamed.json").write_bytes(b"\xff\xd8\xff\xe0" + b"JFIF" + bytes(64))
            (t / "noext").write_bytes(b"PK\x03\x04" + bytes(32))
            (t / "originals.zip").write_bytes(b"PK\x03\x04" + bytes(32))
            (t / "latin.md").write_bytes(b"caf\xe9")
            (t / "ok.json").write_text("{}")
            problems = " | ".join(EI.lane_file_problems([(p, p.read_bytes()) for p in t.iterdir()]))
        for name in ("renamed.json: binary", "noext: suffix (none)", "noext: binary", "originals.zip: suffix .zip", "latin.md: not UTF-8"):
            self.assertIn(name, problems)
        self.assertNotIn("ok.json", problems)


class PhotoHardening(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docs = EI.load_all()
        cls.doc = docs["photos"]
        cls.codes = EI.paint_codes(docs)
        cls.refs = EI.photo_refs(docs)

    def check(self, doc):
        return " | ".join(EI.check_photos(doc, self.codes, self.refs))

    def refused(self, change, expect):
        bad = copy.deepcopy(self.doc)
        change(bad)
        self.assertIn(expect, self.check(bad))

    @staticmethod
    def obs(doc, i):
        return next(o for o in doc["observations"] if o["id"] == i)

    @staticmethod
    def cor(doc, i):
        return next(c for c in doc["correlations"] if c["id"] == i)

    def test_control(self):
        self.assertEqual(self.check(self.doc), "")
        self.assertEqual(self.doc["source"]["observations_lock_sha256"], EI.PHOTO_OBSERVATION_LOCK)
        self.assertEqual(self.doc["originals"]["storage_rule"], EI.PHOTO_STORAGE_RULE)
        self.assertEqual({c["id"]: c["count_rule"] for c in self.doc["correlations"]}, EI.PHOTO_CORRELATION_RULES)

    def test_l1_remaining_fields_are_closed_and_typed(self):
        con = "contradictions_with_pinned_sources"
        self.refused(lambda d: d[con].update(extra="x"), "contradictions_with_pinned_sources keys are not exactly")
        self.refused(lambda d: d[con].update(found="none"), "must be {found: [text], basis: text}")
        self.refused(lambda d: d[con].update(found=[1]), "must be {found: [text], basis: text}")
        self.refused(lambda d: d[con].update(basis=""), "must be {found: [text], basis: text}")
        self.refused(lambda d: d["source"]["review_derivatives_not_committed"][0].update(path="/x"), "review_derivatives_not_committed must list")
        self.refused(lambda d: d["source"]["review_derivatives_not_committed"][0].update(name=3), "review_derivatives_not_committed must list")
        self.refused(lambda d: d["source"].update(review_derivatives_not_committed=[]), "review_derivatives_not_committed must list")
        self.refused(lambda d: d["source"]["review_derivatives_not_committed"][0].update(sha256="x"), "digests must be sha256")
        for k, v in (("count_semantics", ["x"]), ("count_semantics", " "), ("use_rule", {"generation_input": True}), ("use_rule", "")):
            self.refused(lambda d: d.update({k: v}), f"photo {k} must be non-empty text")
        self.refused(lambda d: d["originals"].update(storage_rule="originals may be used as references"), "storage_rule must stay")

    def test_l2_skip_is_scoped_to_entry_fields_and_digests_are_validated(self):
        self.assertTrue(EI.photo_derivation_problems({"gaps": [{"member": "KAD 20 in"}]}, {"KAD"}))
        self.assertTrue(EI.photo_derivation_problems({"correlations": [{"archive": "20 in"}]}, set()))
        self.assertTrue(EI.photo_derivation_problems({"source": {"sha256": "KAD"}}, {"KAD"}))
        self.assertEqual(EI.photo_derivation_problems({"entries": [{"member": "QX60 KAD 20 in.jpg", "owner_recorded_sha256": "x"}],
                                                       "packs": [{"archive": "on-sale-from-85590 - Photos.zip"}]}, {"KAD"}), [])
        for k in ("inventory_sha256", "entries_lock_sha256", "observations_lock_sha256"):
            self.refused(lambda d: d["source"].update({k: "KAD"}), "digests must be sha256")

    def test_l3_format_characters_are_stripped(self):
        msg = "derives a paint code, dimension or part ID"
        for text in ("K\u200bAD roof", "q\u200cbe", "20\u200d in wheel", "40300\u2060-6SA0A", "\ufeffKAD"):
            self.refused(lambda d: self.obs(d, "P1-08").update(notes=text), msg)

    def test_l4_observation_readings_are_locked(self):
        msg = "differ from the locked review"

        def self_consistent(d):
            o = self.obs(d, "P1-08")
            o["badge_text_visible"].append("Autograph")
            o["grade"] = {"value": "AUTOGRAPH", "basis": "badge visible in this frame: Autograph", "status": "observed"}
        self.refused(self_consistent, msg)
        self.refused(lambda d: self.obs(d, "P1-08")["badge_text_visible"].append("QX60"), msg)
        self.refused(lambda d: d["source"].update(observations_lock_sha256="0" * 64), msg)

    def test_l5_markers_pinned_and_count_rules_cannot_be_swapped(self):
        self.refused(lambda d: self.cor(d, "qx65-mid-year-markers")["counts"].update(markers_observed=1), "counts stay {'markers_observed': 0}")

        def swap(d):
            c = self.cor(d, "tyres")
            c["count_rule"] = "markers among photos"
            c["counts"] = {"markers_observed": 0}
        self.refused(swap, "count rule other than its pinned one")
        self.refused(lambda d: self.cor(d, "qx65-mid-year-markers").update(count_rule="one bucket per photo"), "count rule other than its pinned one")

        def renamed(d):
            self.cor(d, "tyres")["id"] = "tyres-2"
        self.refused(renamed, "count rule other than its pinned one")


class PhotoLockExtensions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docs = EI.load_all()
        cls.doc = docs["photos"]
        cls.codes = EI.paint_codes(docs)
        cls.refs = EI.photo_refs(docs)

    def refused(self, change, expect):
        bad = copy.deepcopy(self.doc)
        change(bad)
        self.assertIn(expect, " | ".join(EI.check_photos(bad, self.codes, self.refs)))

    @staticmethod
    def obs(doc, i):
        return next(o for o in doc["observations"] if o["id"] == i)

    def test_control(self):
        self.assertEqual(EI.check_photos(self.doc, self.codes, self.refs), [])
        self.assertEqual({p["id"]: p["archive"] for p in self.doc["packs"]}, EI.PHOTO_ARCHIVES)
        self.assertEqual((self.doc["source"]["entries_lock_sha256"], self.doc["source"]["observations_lock_sha256"]),
                         (EI.PHOTO_INVENTORY_LOCK, EI.PHOTO_OBSERVATION_LOCK))

    def test_archive_names_are_pinned(self):
        msg = "differ from the pinned seven archives"

        def rename(d):
            for x in d["entries"] + d["packs"]:
                if x.get("pack", x.get("id")) == "P1":
                    x["archive"] = "2027-infiniti-qx60-exterior-v2 - Photos.zip"
        self.refused(rename, msg)
        self.refused(lambda d: d["packs"].pop(), msg)

    def test_member_names_are_in_the_entries_lock(self):
        self.refused(lambda d: d["entries"][0].update(member="2027 INFINITI QX60-99999.jpg"), "differ from the locked owner inventory")

    def test_view_wheel_and_model_basis_are_in_the_observation_lock(self):
        msg = "differ from the locked review"
        self.refused(lambda d: self.obs(d, "P1-08").update(view="exterior side profile"), msg)
        self.refused(lambda d: self.obs(d, "P1-08").update(wheel_visible=False), msg)
        self.refused(lambda d: self.obs(d, "P3-01")["model"].update(basis="member file name"), msg)

    def test_correlation_ids_must_equal_the_pinned_set(self):
        msg = "photo correlation ids differ from the pinned set"
        self.refused(lambda d: d["correlations"].pop(), msg)

        def renamed(d):
            next(c for c in d["correlations"] if c["id"] == "tyres")["id"] = "tyres-2"
        self.refused(renamed, msg)

    def test_default_ignorable_code_points_are_stripped(self):
        msg = "derives a paint code, dimension or part ID"
        for text in ("K\u034fAD", "K\u3164AD", "K\u115fAD", "K\ufe0fAD", "K\u180bAD", "K\U000e0041AD", "20\u034f in"):
            self.refused(lambda d: self.obs(d, "P1-08").update(notes=text), msg)


class PhotoOriginalsHeld(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        docs = EI.load_all()
        cls.doc = docs["photos"]
        cls.codes = EI.paint_codes(docs)
        cls.refs = EI.photo_refs(docs)

    def refused(self, change, expect):
        bad = copy.deepcopy(self.doc)
        change(bad)
        self.assertIn(expect, " | ".join(EI.check_photos(bad, self.codes, self.refs)))

    @staticmethod
    def rr(doc, i):
        return next(r for r in doc["original_rereads"] if r["id"] == i)

    def test_control_four_packs_held_with_verified_members(self):
        self.assertEqual(EI.check_photos(self.doc, self.codes, self.refs), [])
        packs = self.doc["originals"]["packs"]
        self.assertEqual({k: v["archive_sha256"] for k, v in packs.items() if "archive_sha256" in v}, EI.PHOTO_HELD_ARCHIVES)
        self.assertEqual({k: v["members_verified"] for k, v in packs.items() if "members_verified" in v}, {"P1": 19, "P2": 23, "P3": 21, "P7": 1})
        self.assertTrue(all(v["status"] == EI.PHOTO_HELD for k, v in packs.items() if k in EI.PHOTO_HELD_ARCHIVES))
        self.assertTrue(all(v is False for v in self.doc["use"].values()))

    def test_pack_statuses_are_exact(self):
        self.refused(lambda d: d["originals"]["packs"]["P5"].update(status="held privately"), "P5 is not held and must say only that")
        self.refused(lambda d: d["originals"]["packs"]["P1"].update(archive_sha256="0" * 64), "P1 must be held with its pinned archive digest")
        self.refused(lambda d: d["originals"]["packs"]["P2"].update(members_verified=22), "P2 must be held with its pinned archive digest")
        self.refused(lambda d: d["originals"]["packs"]["P3"].update(status="not held"), "P3 must be held")
        self.refused(lambda d: d["originals"]["packs"].pop("P6"), "a status for each of the seven packs")
        self.refused(lambda d: d["originals"].update(held=True), "originals keys are not exactly")

    def test_rereads_are_observations_from_held_originals(self):
        self.refused(lambda d: self.rr(d, "P3-03-rim-lip").update(photo="P5-27"), "whose original is not held")
        self.refused(lambda d: self.rr(d, "P3-03-rim-lip").update(observation=""), "lacks a basis, observation or standing")
        self.refused(lambda d: self.rr(d, "P3-03-rim-lip").update(finish="machined"), "keys are not exactly")
        self.refused(lambda d: self.rr(d, "P1-12-sidewall").update(standing="V5 evidence"), "sidewall text must be plain marking text")
        self.refused(lambda d: self.rr(d, "P1-12-sidewall").update(sidewall_text="255/50R20 <script>"), "sidewall text must be plain marking text")
        self.refused(lambda d: d["original_rereads"].append(dict(d["original_rereads"][0])), "duplicate photo original_rereads ids")
        self.refused(lambda d: d.update(original_rereads={}), "must be a list")
        rim = self.rr(self.doc, "P3-03-rim-lip")
        self.assertIn("lathe-turned", rim["observation"])
        self.assertIn("stays open", rim["standing"])
        sport = next(c for c in self.doc["correlations"] if c["id"] == "qx60-sport-wheel")
        self.assertEqual(sport["counts"], {"appearance_consistent": 0, "conflicting": 0, "possible_conflict": 1})
        self.assertEqual(self.rr(self.doc, "P7-01-vs-P5-28")["standing"], "open")

    def test_the_sidewall_exemption_is_scoped_to_sidewall_text(self):
        msg = "derives a paint code, dimension or part ID"
        self.refused(lambda d: self.rr(d, "P3-03-rim-lip").update(observation="rim 255/50R20"), msg)
        self.refused(lambda d: next(c for c in d["correlations"] if c["id"] == "tyres").update(note="255/50R20"), msg)
        self.refused(lambda d: self.rr(d, "P1-12-sidewall").update(sidewall_text="KAD 255/50R20"), msg)
        self.refused(lambda d: self.rr(d, "P1-12-sidewall").update(sidewall_text="40300-6SA0A"), msg)
        self.assertEqual(EI.photo_derivation_problems({"original_rereads": [{"sidewall_text": "255/50R20 105H M+S"}]}, set()), [])

    def test_mid_year_markers_stay_pinned_while_p4_and_p5_are_not_held(self):
        self.refused(lambda d: next(c for c in d["correlations"] if c["id"] == "qx65-mid-year-markers")["counts"].update(markers_observed=1),
                     "counts stay {'markers_observed': 0}")

if __name__ == "__main__":
    unittest.main()


class OemDocumentPin(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = EI.load_all()["dimensions"]

    def refused(self, change, expect):
        bad = copy.deepcopy(self.doc)
        change(bad["oem_document_pin"])
        self.assertIn(expect, " | ".join(EI.check_oem_pin(bad)))

    def test_control_five_printed_two_not_printed(self):
        self.assertEqual(EI.check_oem_pin(self.doc), [])
        pin = self.doc["oem_document_pin"]
        self.assertEqual((pin["sha256"], pin["url"], pin["bytes_committed"]), (EI.OEM_PIN_SHA256, EI.OEM_PIN_URL, False))
        self.assertEqual({k: v["value_in"] for k, v in pin["printed"].items()},
                         {"wheelbase_m": 114.2, "length_m": 198.0, "width_m": 78.0, "height_m": 69.7, "track_m": 66.9})
        self.assertEqual(set(pin["not_printed"]), {"front_overhang_m", "tyre_radius_m"})
        self.assertEqual(claims(pin), [])

    def test_v5_dimension_names_match_the_gate(self):
        import virtual_layout_calibration as VL
        self.assertEqual(tuple(EI.V5_DIMENSIONS), tuple(VL.OEM_DIMENSIONS))

    def test_the_brochure_bytes_are_not_committed(self):
        hits = [p for p in (MEDIA.parents[1]).rglob("*.pdf") if ".git" not in p.parts and "node_modules" not in p.parts
                and hashlib.sha256(p.read_bytes()).hexdigest() == EI.OEM_PIN_SHA256]
        self.assertEqual(hits, [])

    def test_refusals(self):
        self.refused(lambda p: p.update(sha256="0" * 64), "pinned digest and OEM URL")
        self.refused(lambda p: p.update(url=EI.OEM_PIN_URL.replace("infinitiusa.com", "example.com")), "pinned digest and OEM URL")
        self.refused(lambda p: p.update(bytes_committed=True), "bytes are not committed")
        self.refused(lambda p: p.update(status="verified"), "candidate and independent review")
        self.refused(lambda p: p.update(extra=1), "oem_document_pin: keys")
        self.refused(lambda p: p["printed"].update(front_overhang_m={"value_in": 38.661417, "value_m": 0.982, "printed": "38.7\"", "location": "p73 EXTERIOR DIMENSIONS, side"}),
                     "front overhang and tyre radius are not")
        self.refused(lambda p: p["not_printed"].pop("tyre_radius_m"), "front overhang and tyre radius are not")
        self.refused(lambda p: p["printed"]["wheelbase_m"].update(value_m=2.9), "exact conversion")
        self.refused(lambda p: p["printed"]["length_m"].update(printed="198"), "printed text and page location")
        self.refused(lambda p: p["printed"]["height_m"].update(location="spec page"), "printed text and page location")
        self.refused(lambda p: p["printed"]["track_m"].update(value_in=67.0, value_m=67.0 * 0.0254, printed="67.0\""), "disagrees with the front_track candidate")
        bad = copy.deepcopy(self.doc)
        bad.pop("oem_document_pin")
        self.assertTrue(EI.check_oem_pin(bad))

    def test_load_all_refuses_a_bad_pin(self):
        bad = copy.deepcopy(self.doc)
        bad["oem_document_pin"]["bytes_committed"] = True
        real = EI.load

        def fake(p):
            return bad if Path(p) == EI.DIMENSIONS else real(p)
        with mock.patch.object(EI, "load", fake):
            with self.assertRaisesRegex(ValueError, "bytes are not committed"):
                EI.load_all()

    def test_v5_gate_trial_reports_the_exact_gap(self):
        t = EI.v5_gate_trial(self.doc)
        self.assertFalse(t["real_directory"]["passes"])
        self.assertEqual(t["real_directory"]["reasons"], ["no pinned OEM dimension intake (scripts/marketpass-media/evidence/oem-dimensions/*.intake.json)"])
        self.assertFalse(t["trial_from_brochure_pin"]["passes"])
        self.assertEqual(t["trial_from_brochure_pin"]["reasons"], [
            "document path must name a git-tracked file inside the repository",
            "front_overhang_m: positive value, printed text and location required",
            "tyre_radius_m: positive value, printed text and location required",
            "transcription needs a registered reviewer who is neither the generator nor the owner"])
        self.assertEqual(list((MEDIA / "evidence" / "oem-dimensions").glob("*")) if (MEDIA / "evidence" / "oem-dimensions").exists() else [], [])

    def test_trial_uses_the_real_gate(self):
        import virtual_layout_calibration as VL
        with mock.patch.object(VL, "load_oem_dimension_intake", return_value=({"x": 1.0}, [])):
            t = EI.v5_gate_trial(self.doc)
        self.assertTrue(t["trial_from_brochure_pin"]["passes"])
        self.assertTrue(t["real_directory"]["passes"])

    def test_the_reviewer_is_asked_to_check_the_transcription(self):
        q = {x["id"]: x for x in EI.build()["queue"]}
        self.assertIn("qx60-oem-pin:transcription", q)
        self.assertEqual(q["qx60-oem-pin:transcription"]["priority"], 1)

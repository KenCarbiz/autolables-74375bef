"""Batch planning and cost reconciliation on synthetic items. The two
authorizations mirror the owner-approved pilot limits ($20 for four plates with
at most 12 attempts, $40 for eight vehicle images); prices are placeholders."""
import copy
import random
import unittest

from generation_batch_plan import plan, reconcile

SRC = "a" * 64
PRICE = {"provider": "synthetic", "model": "synthetic-1", "source_sha256": SRC, "cents_per_attempt": {"plate": 6, "vehicle": 9}}
PLATES = {"id": "auth-plates", "kind": "plate", "max_total_cents": 2000, "max_per_attempt_cents": 500,
          "max_attempts_per_item": 3, "max_attempts_total": 12, "max_items": 4}
VEHICLES = {"id": "auth-vehicles", "kind": "vehicle", "max_total_cents": 4000, "max_per_attempt_cents": 500,
            "max_attempts_per_item": 3, "max_attempts_total": 24, "max_items": 8}


def items(n_plates=4, n_vehicles=8, status="ready"):
    out = [{"kind": "plate", "id": "plate-%d" % i, "spec_sha256": "%064x" % (i + 1), "status": status} for i in range(n_plates)]
    out += [{"kind": "vehicle", "id": "veh-%d" % i, "spec_sha256": "%064x" % (100 + i), "status": status} for i in range(n_vehicles)]
    return out


class Planning(unittest.TestCase):
    def test_pilot_plan_fits_both_authorizations_and_is_deterministic(self):
        p = plan(items(), [PLATES, VEHICLES], PRICE)
        self.assertEqual(len(p["items"]), 12)
        self.assertEqual(p["totals"]["plate"]["worst_case_cents"], 4 * 3 * 6)
        self.assertEqual(p["totals"]["vehicle"]["worst_case_cents"], 8 * 3 * 9)
        self.assertEqual(p["totals"]["plate"]["attempts"], 12)
        self.assertFalse(p["dispatch_authorized"])
        shuffled = items()
        random.Random(7).shuffle(shuffled)
        q = plan(shuffled, [VEHICLES, PLATES], PRICE)
        self.assertEqual(p["plan_sha256"], q["plan_sha256"])
        keys = [k for it in p["items"] for k in it["dispatch_keys"]]
        self.assertEqual(len(keys), len(set(keys)))

    def test_any_input_change_changes_the_plan(self):
        base = plan(items(), [PLATES, VEHICLES], PRICE)["plan_sha256"]
        changed = items()
        changed[0]["spec_sha256"] = "f" * 64
        self.assertNotEqual(plan(changed, [PLATES, VEHICLES], PRICE)["plan_sha256"], base)
        price = copy.deepcopy(PRICE)
        price["cents_per_attempt"]["vehicle"] = 10
        self.assertNotEqual(plan(items(), [PLATES, VEHICLES], price)["plan_sha256"], base)

    def test_held_items_and_kinds_without_authorization_are_excluded(self):
        its = items(status="held")
        p = plan(its, [PLATES, VEHICLES], PRICE)
        self.assertEqual(p["items"], [])
        self.assertTrue(all(e["reason"] == "not-ready:held" for e in p["excluded"]))
        p = plan(items(), [PLATES], PRICE)
        self.assertEqual({e["reason"] for e in p["excluded"]}, {"no-authorization-for-kind"})
        self.assertEqual(len(p["items"]), 4)

    def test_ceiling_item_cap_and_attempt_cap_defer_in_a_fixed_order(self):
        tight = dict(PLATES, max_total_cents=40)
        p = plan(items(n_vehicles=0), [tight], PRICE)
        self.assertEqual([it["id"] for it in p["items"]], ["plate-0", "plate-1"])
        self.assertEqual({e["reason"] for e in p["excluded"]}, {"deferred-ceiling"})
        p = plan(items(n_plates=6, n_vehicles=0), [PLATES], PRICE)
        self.assertEqual(len(p["items"]), 4)
        p = plan(items(n_vehicles=0), [dict(PLATES, max_attempts_total=7)], PRICE)
        self.assertEqual([it["attempts_allowed"] for it in p["items"]], [3, 3, 1])
        self.assertEqual(p["excluded"], [{"kind": "plate", "id": "plate-3", "reason": "deferred-attempt-cap"}])

    def test_price_above_the_per_attempt_cap_admits_nothing(self):
        p = plan(items(), [PLATES, dict(VEHICLES, max_per_attempt_cents=8)], PRICE)
        self.assertEqual({it["kind"] for it in p["items"]}, {"plate"})
        self.assertEqual({e["reason"] for e in p["excluded"]}, {"price-above-per-attempt-cap"})

    def test_malformed_inputs_are_rejected(self):
        bad = [lambda: plan(items() + items()[:1], [PLATES], PRICE),
               lambda: plan(items(), [PLATES, dict(PLATES, id="x")], PRICE),
               lambda: plan(items(), [dict(PLATES, max_total_cents=0)], PRICE),
               lambda: plan(items(), [PLATES], dict(PRICE, source_sha256="nope")),
               lambda: plan(items(), [PLATES], dict(PRICE, cents_per_attempt={"plate": 6})),
               lambda: plan(items(), [dict(PLATES, max_items=1.5)], PRICE),
               lambda: plan(items(), [dict(PLATES, max_total_cents=2 ** 53)], PRICE),
               lambda: plan([dict(items()[0], id=5), dict(items()[1], id="5")], [PLATES], PRICE)]
        for f in bad:
            with self.assertRaises(ValueError):
                f()


class Reconciliation(unittest.TestCase):
    def setUp(self):
        self.p = plan(items(), [PLATES, VEHICLES], PRICE)

    def settle(self, item_index, attempt, cents=None, via="completion"):
        it = self.p["items"][item_index]
        return {"dispatch_key": it["dispatch_keys"][attempt - 1], "cents": it["cents_per_attempt"] if cents is None else cents, "settled_via": via}

    def test_exact_settlement_reconciles(self):
        rows = [self.settle(i, 1) for i in range(12)] + [self.settle(5, 2, via="release")]
        r = reconcile(self.p, rows)
        self.assertEqual(r["status"], "reconciled", r["findings"])
        self.assertEqual(r["actual_cents"], 4 * 6 + 8 * 9 + 9)
        self.assertEqual(r["expected_cents"], 4 * 6 + 8 * 9)

    def test_overcharge_unplanned_duplicate_and_bad_rows_are_findings(self):
        rows = [self.settle(0, 1, cents=7), {"dispatch_key": "0" * 64, "cents": 50, "settled_via": "completion"},
                self.settle(1, 1), self.settle(1, 1), {"dispatch_key": "x", "cents": -1, "settled_via": "completion"},
                {"dispatch_key": "y", "cents": 1}]
        r = reconcile(self.p, rows)
        found = [f["finding"] for f in r["findings"]]
        self.assertEqual(sorted(found), sorted(["above-estimated-price", "unplanned-charge", "settled-twice",
                                                "settlement-cents", "settlement-shape"]))
        self.assertEqual(r["actual_cents"], 7 + 50 + 6 + 6)  # rows 0 and 1 are plates at 6 cents

    def test_duplicate_settlements_count_toward_worst_case_and_ceiling(self):
        tight = plan(items(n_vehicles=0), [dict(PLATES, max_total_cents=18)], PRICE)
        key = tight["items"][0]["dispatch_keys"][0]
        r = reconcile(tight, [{"dispatch_key": key, "cents": 6, "settled_via": "completion"}] * 4)
        self.assertEqual(r["actual_cents"], 24)
        found = {f["finding"] for f in r["findings"]}
        self.assertTrue({"settled-twice", "item-above-worst-case", "authorization-ceiling-exceeded"} <= found)

    def test_unhashable_keys_and_forged_plans_are_handled(self):
        r = reconcile(self.p, [{"dispatch_key": ["x"], "cents": 1, "settled_via": "completion"}])
        self.assertEqual([f["finding"] for f in r["findings"]], ["settlement-shape"])
        for mutate in (lambda b: b.update(dispatch_authorized=True), lambda b: b.pop("totals"),
                       lambda b: b["items"][0]["dispatch_keys"].__setitem__(0, "0" * 64)):
            forged = copy.deepcopy(self.p)
            mutate(forged)
            body = {k: v for k, v in forged.items() if k != "plan_sha256"}
            from generation_batch_plan import canonical_digest
            forged["plan_sha256"] = canonical_digest(body)
            with self.assertRaises(ValueError):
                reconcile(forged, [])

    def test_item_above_worst_case_and_ceiling_breach(self):
        tight = plan(items(n_vehicles=0), [dict(PLATES, max_total_cents=18)], PRICE)
        it = tight["items"][0]
        rows = [{"dispatch_key": k, "cents": 6, "settled_via": "completion"} for k in it["dispatch_keys"]]
        self.assertEqual(reconcile(tight, rows)["status"], "reconciled")
        rows[0]["cents"] = 7
        found = {f["finding"] for f in reconcile(tight, rows)["findings"]}
        self.assertTrue({"above-estimated-price", "item-above-worst-case", "authorization-ceiling-exceeded"} <= found)

    def test_an_edited_plan_is_refused(self):
        edited = copy.deepcopy(self.p)
        edited["items"][0]["cents_per_attempt"] = 500
        with self.assertRaises(ValueError):
            reconcile(edited, [])


if __name__ == "__main__":
    unittest.main()
